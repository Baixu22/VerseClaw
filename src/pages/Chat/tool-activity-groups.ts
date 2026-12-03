import type { RawMessage } from '@/stores/chat';
import type { GeneratedFile } from '@/lib/generated-files';
import type { RunCodeDiffSurface, RunTerminalSurface } from '@/components/tool-ui/run-surfaces';
import { extractText, extractToolUse, isInternalProcessNarration } from './message-utils';
import type { UserRunCard, UserRunStatus } from './execution-projection';
import type { TaskStep } from './task-visualization';
import { deriveTaskSteps } from './task-visualization';
import { isPlanToolName } from './run-surface-promotion';
import { isToolResultRole } from '@/stores/chat/helpers';

export type ToolActivityKind = 'read' | 'write' | 'edit' | 'search' | 'web' | 'command' | 'other';
export type ToolActivityIconId = ToolActivityKind | 'folder' | 'code' | 'image' | 'pdf' | 'table' | 'config'
  | 'browser-click' | 'browser-screenshot' | 'browser-scroll' | 'git' | 'git-diff' | 'git-commit' | 'git-merge'
  | 'test' | 'build' | 'package' | 'network' | 'database' | 'memory' | 'agent' | 'plan'
  | 'generate-image' | 'presentation' | 'download' | 'upload' | 'archive' | 'delete';
export type ToolActivityEntry = { id: string; name: string; kind: ToolActivityKind; iconId?: ToolActivityIconId; target?: string; running: boolean; order: number };
export type ToolActivityGroupModel = {
  id: string;
  runKey: string;
  anchorIndex: number;
  agentLabel: string;
  status: UserRunStatus;
  steps: TaskStep[];
  terminals: RunTerminalSurface[];
  files: GeneratedFile[];
  diffs: RunCodeDiffSurface[];
  entries: ToolActivityEntry[];
  current?: ToolActivityEntry;
  failedEntry?: ToolActivityEntry;
  isCurrent?: boolean;
  pendingResult?: boolean;
  traceId?: UserRunCard['traceId'];
  codingRunView?: UserRunCard['codingRunView'];
};

export function inferToolActivityKind(name: string): ToolActivityKind {
  const tool = name.toLowerCase();
  if (/(search|grep|find|lookup)/.test(tool)) return 'search';
  if (/(web_fetch|browse|fetch_url|open_url|navigate|visit)/.test(tool)) return 'web';
  if (/(edit|patch|replace|modify)/.test(tool)) return 'edit';
  if (/(write|create_file|save_file)/.test(tool)) return 'write';
  if (/(read|view_file|file_view|open_file|list_files|file_list|file_stat|file_hash|list_dir|directory_list|glob)/.test(tool)) return 'read';
  if (/(exec|bash|shell|command|terminal|process|run)/.test(tool)) return 'command';
  return 'other';
}

export function toolActivityTarget(step: Pick<TaskStep, 'target' | 'inputDetail' | 'detail'>): string | undefined {
  if (step.target) return step.target.replace(/\s+/g, ' ').trim();
  const text = step.inputDetail ?? step.detail;
  if (!text) return undefined;
  try {
    const input = JSON.parse(text) as Record<string, unknown> | null;
    if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
    return ['file_path', 'filePath', 'path', 'command', 'cmd', 'pattern', 'query', 'url', 'title']
      .map(key => input[key])
      .find((value): value is string => typeof value === 'string' && value.trim().length > 0)
      ?.replace(/\s+/g, ' ').trim();
  } catch {
    return text.replace(/\s+/g, ' ').trim();
  }
}

export function toolActivityKind(step: Pick<TaskStep, 'label' | 'inputDetail' | 'detail'>): ToolActivityKind {
  const kind = inferToolActivityKind(step.label);
  if (kind === 'web' && /browser|browse/i.test(step.label)) {
    try {
      const input = JSON.parse(step.inputDetail ?? step.detail ?? '{}');
      if (input?.action === 'search') return 'search';
    } catch { /* Keep the named tool's category when its arguments are partial. */ }
  }
  return kind;
}

export function toolActivityIconId(step: Pick<TaskStep, 'label' | 'inputDetail' | 'detail' | 'target'>): ToolActivityIconId {
  const name = step.label.toLowerCase().replace(/[\s.:-]+/g, '_');
  const kind = toolActivityKind(step);
  const target = toolActivityTarget(step) ?? '';
  let action = '';
  try {
    const input = JSON.parse(step.inputDetail ?? step.detail ?? '{}');
    if (typeof input?.action === 'string') action = input.action.toLowerCase();
  } catch { /* The named tool and captured target still identify partial arguments. */ }
  if (/(image_generate|generate_image|imagegen)/.test(name)) return 'generate-image';
  if (/(browser|browse|playwright|puppeteer|cua)/.test(name)) {
    const browserAction = `${name}_${action}`;
    if (/screenshot|capture_screen|snapshot_image/.test(browserAction)) return 'browser-screenshot';
    if (/click|tap|type|fill|press/.test(browserAction)) return 'browser-click';
    if (/scroll/.test(browserAction)) return 'browser-scroll';
    if (/search/.test(browserAction)) return 'search';
    return 'web';
  }
  if (kind === 'command' || /git|versegit/.test(name)) {
    const command = `${name} ${target}`;
    if (/\bgit(?:\.exe)?\b|versegit|git_/.test(command)) {
      if (/\bdiff\b|git_diff|compare/.test(command)) return 'git-diff';
      if (/\bcommit\b|git_commit/.test(command)) return 'git-commit';
      if (/\bmerge\b|\brebase\b|git_merge/.test(command)) return 'git-merge';
      return 'git';
    }
    if (/\b(vitest|jest|pytest|playwright|mocha)\b|\b(pnpm|npm|yarn|bun)(?:\.cmd)?\s+(run\s+)?(test|typecheck|lint|check)\b/i.test(target)) return 'test';
    if (/\b(pnpm|npm|yarn|bun|cargo|dotnet)(?:\.cmd)?\s+(run\s+)?build\b|\b(vite\s+build|webpack|cmake|make)\b/i.test(target)) return 'build';
    if (/\b(pnpm|npm|yarn|bun|pip|uv|cargo)(?:\.cmd)?\s+(install|add|update|remove|uninstall)\b/i.test(target)) return 'package';
  }
  if (/memory|recall|remember/.test(name)) return 'memory';
  if (/sql|database|sqlite|postgres|query_db/.test(name)) return 'database';
  if (/subagent|sessions_spawn|spawn_agent|delegate|handoff/.test(name)) return 'agent';
  if (/update_plan|todo|task_ledger/.test(name)) return 'plan';
  if (/http_request|api_request|network|rpc|connect/.test(name)) return 'network';
  if (/download/.test(name)) return 'download';
  if (/upload/.test(name)) return 'upload';
  if (/archive|compress|unzip|extract_zip/.test(name)) return 'archive';
  if (/delete_file|remove_file|file_delete/.test(name)) return 'delete';
  if (/directory|folder|list_files|file_list|list_dir|glob|list_tree/.test(name)) return 'folder';
  if (kind === 'read' || kind === 'write' || kind === 'edit') {
    const path = target.toLowerCase().split(/[?#]/)[0];
    if (/\.(png|jpe?g|gif|webp|svg|ico|avif)$/.test(path)) return 'image';
    if (/\.pdf$/.test(path)) return 'pdf';
    if (/\.(xlsx?|csv|tsv|ods)$/.test(path)) return 'table';
    if (/\.(pptx?|odp)$/.test(path)) return 'presentation';
    if (/\.(json|ya?ml|toml|ini|env)$/.test(path)) return 'config';
    if (/\.(tsx?|jsx?|mjs|cjs|py|rs|go|c|cpp|h|java|css|html|vue|sh|ps1)$/.test(path)) return 'code';
  }
  return kind;
}

function timestamp(value: unknown): number | undefined {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) && n > 0 ? n < 1e12 ? n * 1000 : n : undefined;
}

/** Display groups use the call's slot; late results keep that call's group. */
export function buildToolActivityGroups(
  card: UserRunCard,
  messages: RawMessage[],
  files: GeneratedFile[] = [],
  diffs: RunCodeDiffSurface[] = [],
  excludedToolIds: ReadonlySet<string> = new Set(),
  disclosureKey: string = card.runKey,
): ToolActivityGroupModel[] {
  const callAnchors = new Map<string, number>();
  const callOrders = new Map<string, number>();
  const rawResults = new Map<string, string>();
  const textAnchors: { index: number; ts?: number }[] = [];
  const unmatched = card.steps.filter(step => step.kind === 'tool');
  let anchor = card.triggerIndex;
  for (let index = card.triggerIndex + 1; index <= Math.min(card.segmentEnd, messages.length - 1); index++) {
    const message = messages[index];
    const tools = extractToolUse(message);
    const resultText = message.details ?? message.content;
    if (isToolResultRole(message.role) && message.toolCallId && typeof resultText === 'string') rawResults.set(message.toolCallId, resultText);
    for (const result of message._toolResults ?? []) if (result.toolCallId && typeof result.result === 'string') rawResults.set(result.toolCallId, result.result);
    if (message.role === 'assistant' && !isInternalProcessNarration(extractText(message))
      && (card.active || index !== card.replyIndex || tools.length > 0)) {
      anchor = index;
      textAnchors.push({ index, ts: timestamp(message.timestamp) });
    }
    for (const tool of tools) {
      const id = tool.id || unmatched.find(step => step.label === tool.name && !callAnchors.has(step.id))?.id;
      if (id) { callAnchors.set(id, anchor); callOrders.set(id, callOrders.size); }
    }
  }

  const historySteps = deriveTaskSteps({ messages: messages.slice(card.triggerIndex + 1, card.segmentEnd + 1), streamingMessage: null, streamingTools: [] });
  const currentById = new Map(card.steps.map(step => [step.id, step]));
  const terminalCalls = new Set(card.surfaces.terminals.map(terminal => terminal.toolCallId).filter(Boolean));
  const retained = historySteps.filter(step => {
    const callId = step.id.startsWith('tool-result-') ? step.id.slice(12) : step.id;
    return (step.kind === 'tool' || step.id.startsWith('tool-result-'))
      && !currentById.has(step.id) && !terminalCalls.has(callId) && !isPlanToolName(step.label)
      && !card.surfaces.promotedStepIds.has(callId) && !excludedToolIds.has(callId);
  });
  const historyById = new Map(historySteps.filter(step => step.kind === 'tool').map(step => [step.id, step]));
  const steps = [...retained, ...card.steps.filter(step => !excludedToolIds.has(step.id)
    && !excludedToolIds.has(step.id.startsWith('tool-result-') ? step.id.slice(12) : step.id))
    .map(step => historyById.has(step.id) && step.kind === 'tool'
      ? { ...step, inputDetail: historyById.get(step.id)!.detail ?? step.inputDetail } : step)]
    .map(step => step.id.startsWith('tool-result-') && rawResults.has(step.id.slice(12))
      ? { ...step, detail: rawResults.get(step.id.slice(12)) } : step);
  const orderFor = (id: string, fallback: number) => (callOrders.get(id.startsWith('tool-result-') ? id.slice(12) : id) ?? callOrders.size + fallback)
    + (id.startsWith('tool-result-') ? .25 : 0);
  const groups = new Map<number, ToolActivityGroupModel>();
  const timeline = [
    ...steps.filter(step => step.kind !== 'message').map((step, index) => ({ step, order: orderFor(step.id, step.eventOrder ?? index) + (step.id.startsWith('tool-result-') ? 0.5 : 0) })),
    ...card.surfaces.terminals.map((terminal, index) => ({ terminal, order: orderFor(terminal.toolCallId ?? terminal.id, terminal.eventOrder ?? steps.length + index) })),
  ].sort((a, b) => a.order - b.order);
  let previousAnchor = card.triggerIndex;
  const groupFor = (index: number) => {
    let group = groups.get(index);
    if (!group) {
      group = { id: `${disclosureKey}:activity:${index - card.triggerIndex}`, runKey: card.runKey, anchorIndex: index, agentLabel: card.agentLabel,
        status: 'completed', steps: [], terminals: [], files: [], diffs: [], entries: [] };
      groups.set(index, group);
    }
    return group;
  };
  const entryAnchors = new Map<string, number>();
  // Register calls first so a result arriving earlier in the stored array can still join its owner.
  for (const item of timeline) {
    const step = 'step' in item ? item.step : undefined;
    const terminal = 'terminal' in item ? item.terminal : undefined;
    const id = terminal?.toolCallId ?? terminal?.id ?? step?.id;
    if (step?.kind === 'tool' || terminal) {
      const at = timestamp(step?.startedAt ?? terminal?.startedAt);
      const index = (id ? callAnchors.get(id) : undefined)
        ?? (at != null ? textAnchors.findLast(row => row.ts != null && row.ts <= at)?.index : undefined)
        ?? anchor;
      if (id) entryAnchors.set(id, index);
    }
  }
  for (const item of timeline) {
    const step = 'step' in item ? item.step : undefined;
    const terminal = 'terminal' in item ? item.terminal : undefined;
    const id = step?.id ?? terminal!.id;
    const callId = terminal?.toolCallId ?? (id.startsWith('tool-result-') ? id.slice(12) : id);
    const index = entryAnchors.get(callId) ?? callAnchors.get(callId)
      ?? (step?.parentId ? entryAnchors.get(step.parentId) : undefined)
      ?? (step?.kind === 'system' ? previousAnchor : anchor);
    const group = groupFor(index);
    if (step) group.steps.push({ ...step, eventOrder: item.order }); else group.terminals.push({ ...terminal!, eventOrder: item.order });
    if (step?.kind === 'tool' || terminal || (step?.kind === 'system' && !id.startsWith('tool-result-'))) {
      group.entries.push({ id: callId, name: terminal?.command ?? step!.label,
        kind: terminal ? 'command' : toolActivityKind(step!),
        iconId: terminal ? toolActivityIconId({ label: 'exec_command', target: terminal.command }) : toolActivityIconId(step!),
        target: terminal?.command ?? toolActivityTarget(step!),
        running: card.active && card.status === 'running' && (terminal?.status === 'running' || step?.status === 'running'),
        order: step?.eventOrder ?? terminal?.eventOrder ?? item.order });
      previousAnchor = index;
    }
  }
  const result = [...groups.values()].sort((a, b) => a.anchorIndex - b.anchorIndex);
  for (const group of result) {
    const results = new Map(group.steps.filter(step => step.id.startsWith('tool-result-')).map(step => [step.id.slice(12), step]));
    group.steps = group.steps.map(step => step.kind === 'tool' && results.has(step.id)
      ? { ...step, status: results.get(step.id)!.status } : step);
    for (const entry of group.entries) if (results.has(entry.id)) entry.running = false;
    group.current = group.entries.findLast(entry => entry.running);
    const failedIds = new Set([
      ...group.steps.filter(step => step.status === 'error').map(step => step.id.replace(/^tool-result-/, '')),
      ...group.terminals.filter(terminal => terminal.status === 'failed').map(terminal => terminal.toolCallId ?? terminal.id),
    ]);
    group.failedEntry = group.entries.findLast(entry => failedIds.has(entry.id));
    group.status = group.current ? 'running' : failedIds.size ? 'error' : 'completed';
    group.pendingResult = !card.active && (group.steps.some(step => step.status === 'running') || group.terminals.some(terminal => terminal.status === 'running'));
    if (card.status === 'error' && group.pendingResult) group.status = 'error';
    if (card.status === 'aborted' && group.pendingResult) group.status = 'aborted';
    if (!group.entries.length) group.entries.push({ id: group.id, name: group.steps[0]?.label ?? '', kind: 'other', running: false, order: 0 });
  }
  const currentGroup = result.filter(group => group.current).sort((a, b) => a.current!.order - b.current!.order).at(-1);
  if (currentGroup) currentGroup.isCurrent = true;
  const lastGroup = result.at(-1);
  if (lastGroup) { lastGroup.traceId = card.traceId; lastGroup.codingRunView = card.codingRunView; }
  return attachToolActivityArtifacts(result, files, diffs);
}

export function attachToolActivityArtifacts(groups: ToolActivityGroupModel[], files: GeneratedFile[], diffs: RunCodeDiffSurface[]): ToolActivityGroupModel[] {
  const result = groups.map(group => ({ ...group, files: [] as GeneratedFile[], diffs: [] as RunCodeDiffSurface[] }));
  const pathKey = (value: string) => value.replace(/\\/g, '/').toLowerCase();
  const fileOwner = (path: string) => result.findLast(group => group.entries.some(entry => entry.target && (
    pathKey(path) === pathKey(entry.target) || pathKey(path).endsWith(`/${pathKey(entry.target)}`)
  ))) ?? result.at(-1);
  for (const file of files) fileOwner(file.filePath)?.files.push(file);
  for (const diff of diffs) fileOwner(diff.filePath)?.diffs.push(diff);
  return result;
}

export type SessionSendPhase = 'accepted' | 'queued' | 'delivered' | 'replied' | 'rejected' | 'expired' | 'unknown';
export type SessionSendPurpose = 'finding' | 'status' | 'request' | 'handoff' | 'result';
export type SessionSendReceipt = {
  phase: SessionSendPhase;
  id?: string;
  purpose?: SessionSendPurpose;
  targetSessionKey?: string;
  body?: string;
  replyPreview?: string;
  reason?: string;
};

const SESSION_SEND_PHASES = new Set<string>(['accepted', 'queued', 'delivered', 'replied', 'rejected', 'expired', 'unknown']);
const SESSION_SEND_PURPOSES = new Set<string>(['finding', 'status', 'request', 'handoff', 'result']);

function readTargetKeyFromObject(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const key = record.sessionKey ?? record.key;
  return typeof key === 'string' && key.trim() ? key.trim() : undefined;
}

export function extractSessionSendReceipt(step: TaskStep, result?: TaskStep): SessionSendReceipt | null {
  if (step.label.trim().toLowerCase() !== 'sessions_send') return null;
  const findReceipt = (value: unknown, depth = 0): SessionSendReceipt | null => {
    if (depth > 5 || !value) return null;
    if (typeof value === 'string') {
      if (!value.includes('SessionCollaborationReceipt/v1')) return null;
      try {
        return findReceipt(JSON.parse(value), depth + 1);
      } catch {
        return null;
      }
    }
    if (typeof value !== 'object') return null;
    if (Array.isArray(value)) {
      for (const item of value) {
        const found = findReceipt(item, depth + 1);
        if (found) return found;
      }
      return null;
    }
    const record = value as Record<string, unknown>;
    if (record.schemaVersion === 'SessionCollaborationReceipt/v1'
      && typeof record.phase === 'string' && SESSION_SEND_PHASES.has(record.phase)) {
      const message = record.message && typeof record.message === 'object' ? record.message as Record<string, unknown> : undefined;
      const reply = record.reply && typeof record.reply === 'object' ? record.reply as Record<string, unknown> : undefined;
      const targetSessionKey = readTargetKeyFromObject(message?.target);
      const rawPurpose = typeof message?.purpose === 'string' && SESSION_SEND_PURPOSES.has(message.purpose)
        ? (message.purpose as SessionSendPurpose)
        : undefined;
      const body = typeof message?.message === 'string' && message.message.trim() ? message.message.trim() : undefined;
      const replyPreview = typeof reply?.text === 'string' && reply.text.trim() ? reply.text.trim() : undefined;
      const reason = typeof record.reason === 'string' && record.reason.trim() ? record.reason.trim() : undefined;
      return {
        phase: record.phase as SessionSendPhase,
        ...(typeof message?.id === 'string' && message.id.trim() ? { id: message.id.trim() } : {}),
        ...(rawPurpose ? { purpose: rawPurpose } : {}),
        ...(targetSessionKey ? { targetSessionKey } : {}),
        ...(body ? { body } : {}),
        ...(replyPreview ? { replyPreview } : {}),
        ...(reason ? { reason } : {}),
      };
    }
    for (const nested of Object.values(record)) {
      const found = findReceipt(nested, depth + 1);
      if (found) return found;
    }
    return null;
  };
  for (const value of [result?.detail, result?.outputDetail, step.outputDetail]) {
    if (typeof value !== 'string') continue;
    try {
      const receipt = findReceipt(JSON.parse(value));
      if (receipt) return receipt;
    } catch { /* A call without a structured delivery receipt keeps its generic tool row. */ }
  }
  return null;
}

export function resolveSessionsSendTarget(step: TaskStep, receipt?: SessionSendReceipt | null): string | undefined {
  const formatTarget = (raw: string): string => {
    const agent = raw.match(/^agent:([^:]+):/);
    return agent ? `@${agent[1]}` : raw;
  };
  if (receipt?.targetSessionKey) return formatTarget(receipt.targetSessionKey);
  try {
    const input = JSON.parse(step.inputDetail ?? step.detail ?? '{}') as Record<string, unknown>;
    const raw = [input.to, input.sessionKey, input.target, input.key]
      .map((candidate) => readTargetKeyFromObject(candidate))
      .find((value): value is string => Boolean(value));
    return raw ? formatTarget(raw) : undefined;
  } catch {
    return undefined;
  }
}

export function readSessionsSendInputBody(step: TaskStep): string | undefined {
  try {
    const input = JSON.parse(step.inputDetail ?? step.detail ?? '{}') as Record<string, unknown>;
    const body = [input.message, input.content, input.text].find((value): value is string => typeof value === 'string' && value.trim().length > 0);
    return body?.trim();
  } catch {
    return undefined;
  }
}

export type SessionSpawnChildInfo = {
  childSessionKey: string;
  label?: string;
  role?: string;
  task?: string;
  status?: 'accepted' | 'waiting' | 'error' | 'running';
};

export function extractSessionSpawnChild(step: TaskStep, result?: TaskStep): SessionSpawnChildInfo | null {
  if (step.label.trim().toLowerCase() !== 'sessions_spawn') return null;
  const findSpawn = (value: unknown, depth = 0): SessionSpawnChildInfo | null => {
    if (depth > 5 || !value) return null;
    if (typeof value === 'string') {
      if (!value.includes('childSessionKey')) return null;
      try {
        return findSpawn(JSON.parse(value), depth + 1);
      } catch {
        return null;
      }
    }
    if (typeof value !== 'object') return null;
    if (Array.isArray(value)) {
      for (const item of value) {
        const found = findSpawn(item, depth + 1);
        if (found) return found;
      }
      return null;
    }
    const record = value as Record<string, unknown>;
    if (typeof record.childSessionKey === 'string' && record.childSessionKey.trim()) {
      const rawStatus = typeof record.status === 'string' ? record.status.trim().toLowerCase() : '';
      const rawRunState = typeof record.runState === 'string' ? record.runState.trim().toLowerCase() : '';
      const combined = `${rawStatus} ${rawRunState}`.trim();
      const status: SessionSpawnChildInfo['status'] = /\b(fail|failed|error|reject|rejected|timeout|forbidden|denied)\b/.test(combined)
        ? 'error'
        : /\b(wait|waiting|pending|approval|awaiting_input)\b/.test(combined)
          ? 'waiting'
          : /\b(running|in_progress|in-progress|active)\b/.test(rawRunState || rawStatus)
            ? 'running'
            : /\b(accepted|queued|submitted|scheduled)\b/.test(combined)
              ? 'accepted'
              : undefined;
      return {
        childSessionKey: record.childSessionKey.trim(),
        ...(typeof record.label === 'string' && record.label.trim() ? { label: record.label.trim() } : {}),
        ...(typeof record.role === 'string' && record.role.trim() ? { role: record.role.trim() } : {}),
        ...(typeof record.task === 'string' && record.task.trim() ? { task: record.task.trim() } : {}),
        ...(status ? { status } : {}),
      };
    }
    for (const nested of Object.values(record)) {
      const found = findSpawn(nested, depth + 1);
      if (found) return found;
    }
    return null;
  };
  let found: SessionSpawnChildInfo | null = null;
  for (const value of [result?.detail, result?.outputDetail, step.outputDetail]) {
    if (typeof value !== 'string') continue;
    try {
      found = findSpawn(JSON.parse(value));
      if (found) break;
    } catch { /* Non-JSON or rejected spawn calls retain generic tool row. */ }
  }
  if (!found) return null;
  try {
    const input = JSON.parse(step.inputDetail ?? '{}') as Record<string, unknown>;
    return {
      ...found,
      label: found.label ?? (typeof input.label === 'string' && input.label.trim() ? input.label.trim() : undefined),
      role: found.role ?? (typeof input.role === 'string' && input.role.trim() ? input.role.trim() : undefined),
      task: found.task ?? (typeof input.task === 'string' && input.task.trim() ? input.task.trim() : undefined),
    };
  } catch {
    return found;
  }
}
