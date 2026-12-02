// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TaskTracePanel } from "@/components/task-ledger/TaskTracePanel";
import type { TaskTraceReport } from "@shared/task-system/trace";
import type { TaskId } from "@shared/types/identity-scope";
import labels from "@shared/i18n/locales/en/taskLedger.json";

const mock = vi.hoisted(() => ({ trace: vi.fn() }));
vi.mock("@/lib/host-api", () => ({ hostApi: { taskLedger: { trace: mock.trace } } }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    i18n: { language: "en" },
    t: (key: string, values?: Record<string, unknown>) => {
      const source = key
        .split(".")
        .reduce(
          (value, part) =>
            value && typeof value === "object"
              ? (value as Record<string, unknown>)[part]
              : undefined,
          labels as unknown,
        );
      return typeof source === "string"
        ? source.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values?.[name] ?? ""))
        : key;
    },
  }),
}));

function report(id = "task-a"): TaskTraceReport {
  return {
    schemaVersion: 1,
    authorityId: "authority-a",
    generatedAt: 1,
    status: "current",
    task: {
      contract: {
        taskNodeId: id as TaskId,
        objective: `Result ${id}`,
        target: "result.txt",
        constraints: [],
        acceptance: [],
        origin: { source: "host", requestId: "request" },
        domain: "authority-a",
        revision: 1,
        digest: "a".repeat(64),
        state: "done",
        createdAt: 1,
        updatedAt: 1,
      },
      claim: null,
      checkpoint: null,
      pendingOperations: 0,
    },
    ancestors: [],
    revisions: [],
    claims: [],
    runs: [],
    operations: [],
    delegations: [],
    candidates: [],
    checks: [],
    costs: {
      scope: "task-subtree",
      state: "unknown",
      totalUsd: null,
      knownSubtotalUsd: 0,
      totalTokens: null,
      knownTokens: 0,
      calls: 0,
      unknownCalls: 0,
      duplicateObservations: 0,
      records: [],
    },
    phases: {
      queue: { durationMs: null, intervals: [] },
      execution: { durationMs: null, intervals: [] },
      verification: { durationMs: null, intervals: [] },
      recovery: { durationMs: null, intervals: [] },
    },
    cleanup: [],
    diagnostics: [],
    events: [],
  };
}
async function openReport() {
  const details = screen.getByTestId("task-trace-panel") as HTMLDetailsElement;
  await act(async () => {
    details.open = true;
    fireEvent(details, new Event("toggle"));
  });
}
beforeEach(() => mock.trace.mockReset());

describe("task report UI", () => {
  it('labels historical context and unknown transport without presenting projection as actual usage', async () => {
    const data = report();
    const context = { schema: 1 as const, callId: 'call-1', requestId: 'request-1', runId: 'run-1', sessionKey: 'session-1',
      attemptIndex: 0, modelCallIndex: 0, projectionDigest: 'a'.repeat(64), budgetDigest: 'b'.repeat(64), wireDigests: [], backend: null,
      budget: { unit: 'characters' as const, limit: 1000, requested: 700, applied: 500, remaining: 500 },
      workingView: null, sources: [], omittedSources: 0 };
    data.costs.records = [{ call: { callId: 'call-1', runId: 'run-1', model: 'fixture', provider: 'local',
      credential: { taskNodeId: data.task.contract.taskNodeId, sessionKey: 'session-1' as never, generation: 'gen-1', epoch: 1 },
      taskRevision: 0, sourceDigest: 'old', startedAt: 1, actorRole: 'assigned' }, run: null, state: 'unknown', context,
      usage: { terminal: 'incomplete', usage: null, costUsd: null, priceVersion: null, endedAt: 2, toolCallIdHashes: [] } }];
    mock.trace.mockResolvedValue({ success: true, report: data });
    render(<TaskTracePanel workspaceId="workspace-a" taskNodeId="task-a" defaultOpen />);
    await waitFor(() => expect(screen.getByTestId('task-trace-context-call')).toHaveTextContent('Historical revision'));
    expect(screen.getByTestId('task-trace-context-call')).toHaveTextContent('Transport unknown');
    expect(screen.getByTestId('task-trace-context-call')).toHaveTextContent('Tokens: Unknown');
    expect(screen.getByTestId('task-trace-context-call')).not.toHaveTextContent('Transport observed');
  });

  it("reads on expansion, preserves unknown amounts and avoids duplicate reads on collapse", async () => {
    mock.trace.mockResolvedValue({ success: true, report: report() });
    render(
      <TaskTracePanel
        workspaceId="workspace-a"
        taskNodeId="task-a"
        revision={1}
        digest={"a".repeat(64)}
      />,
    );
    expect(mock.trace).not.toHaveBeenCalled();
    await openReport();
    await waitFor(() => expect(screen.getByTestId("task-trace-cost")).toHaveTextContent("Unknown"));
    expect(mock.trace).toHaveBeenCalledWith({
      workspaceId: "workspace-a",
      taskNodeId: "task-a",
      revision: 1,
      digest: "a".repeat(64),
    });
    const details = screen.getByTestId("task-trace-panel") as HTMLDetailsElement;
    await act(async () => {
      details.open = false;
      fireEvent(details, new Event("toggle"));
      details.open = true;
      fireEvent(details, new Event("toggle"));
    });
    expect(mock.trace).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("task-trace-cost")).not.toHaveTextContent("USD 0");
  });
  it("discards delayed replies after changing the task scope", async () => {
    let settle!: (value: { success: boolean; report: TaskTraceReport }) => void;
    mock.trace
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            settle = resolve;
          }),
      )
      .mockResolvedValueOnce({ success: true, report: report("task-b") });
    const view = render(
      <TaskTracePanel workspaceId="workspace-a" taskNodeId="task-a" defaultOpen />,
    );
    await waitFor(() => expect(mock.trace).toHaveBeenCalledTimes(1));
    view.rerender(<TaskTracePanel workspaceId="workspace-b" taskNodeId="task-b" defaultOpen />);
    await waitFor(() => expect(screen.getByTestId('task-trace-panel')).toHaveAttribute('aria-label', 'Result task-b'));
    await act(async () => settle({ success: true, report: report() }));
    expect(screen.getByTestId('task-trace-panel')).not.toHaveAttribute('aria-label', 'Result task-a');
    expect(screen.getByTestId('task-trace-panel')).toHaveAttribute('aria-label', 'Result task-b');
  });
  it("rejects a mismatched report identity and allows an explicit retry", async () => {
    mock.trace
      .mockResolvedValueOnce({ success: true, report: report("foreign-task") })
      .mockResolvedValueOnce({ success: true, report: report() });
    render(<TaskTracePanel workspaceId="workspace-a" taskNodeId="task-a" defaultOpen />);
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(labels.trace.unavailable),
    );
    expect(screen.getByTestId('task-trace-panel')).not.toHaveAttribute('aria-label', 'Result foreign-task');
    fireEvent.click(screen.getByRole("button", { name: labels.actions.refresh }));
    await waitFor(() => expect(screen.getByTestId('task-trace-panel')).toHaveAttribute('aria-label', 'Result task-a'));
  });
});
