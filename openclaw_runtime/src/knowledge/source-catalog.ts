import { createHash, randomUUID } from "node:crypto";
import { setImmediate as nextTurn } from "node:timers/promises";
import type { CatalogCandidate, CatalogPage, CatalogPageRequest } from "../../../shared/knowledge/catalog.js";

export type SourceCatalogPager<T, Scope> = ReturnType<typeof createSourceCatalogPager<T, Scope>>;

/** The snapshot holds owner-local IDs and version stamps. Only admitted rows leave the owner. */
export function createSourceCatalogPager<T, Scope>(options: {
  scopeKey: (scope: Scope) => string;
  enumerate: (scope: Scope, step: () => Promise<void>) => Promise<CatalogCandidate[]>;
  version: (id: string, scope: Scope) => Promise<string | null>;
  read: (candidate: CatalogCandidate, scope: Scope) => Promise<T | null>;
  // A stamped Wiki file owns its policy up to the retention deadline. Business rows also depend on member owners.
  validUntil?: (item: T) => number;
  assertCurrent?: (scope: Scope) => Promise<void>;
}) {
  type Verified = { candidate: CatalogCandidate; digest: string; validUntil?: number };
  type Position = { rows: CatalogCandidate[]; offset: number; returned: Verified[]; next: Map<string, string> };
  type Result = { page: CatalogPage<T>; verified: Verified[] };
  type Cursor = { scopeKey: string; expiresAt: number } & (
    | { position: Position }
    | { preparing: true; traversed: number; result?: Result; failed?: boolean }
  );
  const cursors = new Map<string, Cursor>();
  const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
  const restart = (reason: CatalogPage<T>["reason"]): CatalogPage<T> => ({
    status: "restart-required", reason, items: [], coverage: { returned: 0, traversed: 0 },
  });
  const bounded = (value: number | undefined, fallback: number, max: number) => {
    if (value === undefined) return fallback;
    if (!Number.isSafeInteger(value) || value < 1 || value > max) throw Error("Invalid catalog read budget");
    return value;
  };
  function retain(id: string, state: Cursor) {
    cursors.set(id, state);
    while (cursors.size > 128) cursors.delete(cursors.keys().next().value!);
  }
  const preparing = (cursor: string, traversed: number): CatalogPage<T> => ({
    status: "preparing", cursor, items: [], coverage: { returned: 0, traversed },
  });

  async function list(request: CatalogPageRequest, scope: Scope): Promise<CatalogPage<T>> {
    const pageSize = bounded(request.pageSize, 25, 50);
    const scanBudget = bounded(request.scanBudget, 100, 200);
    const key = options.scopeKey(scope);
    for (const [id, cursor] of cursors) if (cursor.expiresAt <= Date.now()) cursors.delete(id);
    const saved = request.cursor ? cursors.get(request.cursor) : undefined;
    if (request.cursor && !saved) return restart("cursor-expired");
    if (saved && saved.scopeKey !== key) return restart("scope-changed");
    await options.assertCurrent?.(scope);
    const matches = async (entry: Verified) => {
      if (await options.version(entry.candidate.id, scope) !== entry.candidate.revision) return false;
      return entry.validUntil !== undefined
        ? Date.now() < entry.validUntil
        : hash(await options.read(entry.candidate, scope)) === entry.digest;
    };
    if (saved && "preparing" in saved) {
      if (saved.failed) throw Error("Catalog unavailable");
      if (!saved.result) return preparing(request.cursor!, saved.traversed);
      for (const entry of saved.result.verified) if (!await matches(entry)) return restart("catalog-changed");
      await options.assertCurrent?.(scope);
      return options.scopeKey(scope) === key ? saved.result.page : restart("scope-changed");
    }
    const expiresAt = saved?.expiresAt ?? Date.now() + 300_000;
    const position = saved?.position;
    const traversed = position?.returned.length ?? 0;
    const pendingId = randomUUID();
    const job: Extract<Cursor, { preparing: true }> = { scopeKey: key, expiresAt, traversed, preparing: true };
    let defer!: (page: CatalogPage<T>) => void;
    const pending = new Promise<CatalogPage<T>>(resolve => { defer = resolve; });
    let steps = 0;
    let deferred = false;
    async function step() {
      if (++steps > scanBudget) {
        if (!deferred) {
          deferred = true;
          retain(pendingId, job);
          defer(preparing(pendingId, traversed));
        }
        await nextTurn();
        steps = 1;
      }
      if (Date.now() >= expiresAt || (deferred && !cursors.has(pendingId))) throw Error("Catalog expired");
    }
    async function collect(): Promise<Result> {
      const changed = (): Result => ({ page: restart("catalog-changed"), verified: [] });
      const state = position ?? {
        rows: (await options.enumerate(scope, step)).toSorted((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
        returned: [], offset: 0, next: new Map<string, string>(),
      };
      if (!position && new Set(state.rows.map(row => row.id)).size !== state.rows.length) throw Error("Duplicate catalog identity");
      for (const entry of state.returned) {
        await step();
        if (!await matches(entry)) return changed();
      }
      const items: T[] = [];
      const verified: Verified[] = [];
      let offset = state.offset;
      // Look ahead to one visible row so denied rows cannot alter the page count.
      while (offset < state.rows.length) {
        await step();
        const row = state.rows[offset];
        const item = await options.read(row, scope);
        if (item !== null) {
          if (await options.version(row.id, scope) !== row.revision) return changed();
          if (items.length === Math.min(pageSize, scanBudget)) break;
          items.push(item);
          verified.push({ candidate: row, digest: hash(item), validUntil: options.validUntil?.(item) });
        }
        offset++;
      }
      for (const entry of verified) {
        await step();
        if (!await matches(entry)) return changed();
      }
      await options.assertCurrent?.(scope);
      if (options.scopeKey(scope) !== key) return { page: restart("scope-changed"), verified: [] };
      const total = traversed + items.length;
      const coverage = { returned: items.length, traversed: total };
      if (offset === state.rows.length) return { page: { status: "complete", items, coverage: { ...coverage, total } }, verified };
      const requestKey = JSON.stringify([pageSize, scanBudget]);
      const cursor = state.next.get(requestKey) ?? randomUUID();
      state.next.set(requestKey, cursor);
      retain(cursor, { scopeKey: key, expiresAt, position: { rows: state.rows, offset, returned: [...state.returned, ...verified], next: new Map() } });
      return { page: { status: "partial", items, coverage, cursor, reason: pageSize <= scanBudget ? "page-limit" : "scan-budget" }, verified };
    }
    const completed = collect().then(result => { job.result = result; return result.page; }, error => {
      job.failed = true;
      throw error;
    });
    return Promise.race([completed, pending]);
  }
  return { list };
}
