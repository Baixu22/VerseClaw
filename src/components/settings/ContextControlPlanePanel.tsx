import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { SettingsButton, SettingsSection, SettingsStackRow } from "@/components/settings/primitives";
import { toUserMessage } from "@/lib/error-message";
import { hostApi } from "@/lib/host-api";
import { cn } from "@/lib/utils";
import {
  projectStage6DiffFromReports,
  projectStage6ReplayInputFromReports,
  simulateStage6Policy,
  type Stage6PolicyCandidate,
  type Stage6PolicySimulation,
  type Stage6ReplayInputProjection,
} from "@shared/types/context-control-plane/stage6-control-plane-explain";

type Snapshot = {
  status: Awaited<ReturnType<typeof hostApi.localControlPlane.status>>["status"];
  contextReports: Awaited<ReturnType<typeof hostApi.localControlPlane.reports>>["reports"];
  evidenceReports: Awaited<ReturnType<typeof hostApi.localControlPlane.reports>>["reports"];
  correlations: Awaited<ReturnType<typeof hostApi.localControlPlane.correlations>>["correlations"];
};

type ReportProjection = ReturnType<typeof projectStage6DiffFromReports>;

const DRY_RUN_RULE = "stage6-local-dry-run:v1";
const DRY_RUN_DIGEST = `sha256:${"0".repeat(64)}`;

const STAGE6_REASON_I18N_KEYS: Record<string, string> = {
  "selected-by-plan": "selectedByPlan",
  "selected-by-report": "selectedByReport",
  "report-summary": "reportSummary",
  "protected-section": "protectedSection",
  "context.truncated_or_omitted": "contextTruncatedOrOmitted",
  "protected-rule": "protectedRule",
  "budget-allow": "budgetAllow",
  "protected-over-budget": "protectedOverBudget",
  "budget-drop": "budgetDrop",
  "duplicate": "duplicate",
  "budget-truncate": "budgetTruncate",
  "flag-off": "flagOff",
  "kill-switch": "killSwitch",
  "stale": "stale",
  "sensitivity": "sensitivity",
  "policy-denied": "policyDenied",
};

const STAGE6_DECISION_I18N_KEYS: Record<string, string> = {
  allow: "allow",
  drop: "drop",
};

function stage6ReasonTranslationKey(reason: string): string {
  return STAGE6_REASON_I18N_KEYS[reason] ?? "unknown";
}

function stage6DecisionTranslationKey(decision: string): string {
  return STAGE6_DECISION_I18N_KEYS[decision] ?? "unknown";
}

function candidatesForDiff(projection: ReportProjection): Stage6PolicyCandidate[] {
  const entries = projection.entries.slice(0, 50);
  const candidates: Stage6PolicyCandidate[] = [];
  for (const entry of entries) {
    if (entry.status === "selected") {
      candidates.push({
        refId: entry.id,
        priority: entry.reason === "protected-section" ? "critical" : "normal",
        units: 1,
        protectedFlag: entry.reason === "protected-section",
      });
    } else {
      candidates.push({ refId: entry.id, priority: "optional", units: 1, protectedFlag: false });
    }
  }
  return candidates;
}

export function ContextControlPlanePanel() {
  const { t } = useTranslation("settings");
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [simulation, setSimulation] = useState<Stage6PolicySimulation | null>(null);
  const [replay, setReplay] = useState<Stage6ReplayInputProjection | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [status, context, evidence, correlations] = await Promise.all([
        hostApi.localControlPlane.status(),
        hostApi.localControlPlane.reports({ kind: "context", limit: 50 }),
        hostApi.localControlPlane.reports({ kind: "evidence", limit: 50 }),
        hostApi.localControlPlane.correlations({ groupBy: "evidence" }),
      ]);
      setSnapshot({
        status: status.status,
        contextReports: context.reports,
        evidenceReports: evidence.reports,
        correlations: correlations.correlations,
      });
      setSimulation(null);
      setReplay(null);
    } catch (error) {
      toast.error(t("developer.contextControlPlane.loadFailed", { error: toUserMessage(error) || String(error) }));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const diff = useMemo<ReportProjection>(() => {
    const reports = [
      ...(snapshot?.contextReports ?? []),
      ...(snapshot?.evidenceReports ?? []),
    ];
    return projectStage6DiffFromReports(reports);
  }, [snapshot]);

  const enabledKinds = useMemo(() => {
    const flags = snapshot?.status.flags;
    if (!flags) return [];
    return (Object.entries(flags) as Array<[string, boolean]>)
      .filter(([, enabled]) => enabled)
      .map(([kind]) => kind);
  }, [snapshot]);

  const reasonText = useCallback((reason: string) => {
    return t(`developer.contextControlPlane.reasons.${stage6ReasonTranslationKey(reason)}`);
  }, [t]);

  const decisionText = useCallback((decision: string) => {
    return t(`developer.contextControlPlane.decisions.${stage6DecisionTranslationKey(decision)}`);
  }, [t]);

  const runSimulation = useCallback(() => {
    const result = simulateStage6Policy({
      policy: {
        ruleId: DRY_RUN_RULE,
        policyDigest: DRY_RUN_DIGEST,
        protectPriorities: ["critical", "constraint", "evidence"],
        budgetUnits: diff.selectedCount,
      },
      candidates: candidatesForDiff(diff),
    });
    setSimulation(result.ok ? result.simulation : null);
  }, [diff]);

  const runReplay = useCallback(() => {
    const reports = [
      ...(snapshot?.contextReports ?? []),
      ...(snapshot?.evidenceReports ?? []),
    ];
    setReplay(projectStage6ReplayInputFromReports({ reports }));
  }, [snapshot]);

  const reportCount = (snapshot?.contextReports?.length ?? 0) + (snapshot?.evidenceReports?.length ?? 0);
  const correlationCount = snapshot?.correlations?.groups?.length ?? 0;

  return (
    <SettingsSection
      testId="settings-context-control-plane-panel"
      title={t("developer.contextControlPlane.title")}
      description={t("developer.contextControlPlane.description")}
      action={(
        <SettingsButton
          onClick={() => void load()}
          disabled={loading}
          testId="settings-ccp-refresh"
        >
          <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
          {loading ? t("common:status.loading") : t("common:actions.refresh")}
        </SettingsButton>
      )}
    >
      <SettingsStackRow>
        <div className="space-y-4">
          <div className="sp-kpi-grid">
            <div className="sp-kpi-card" data-testid="settings-ccp-reports">
              <span className="sp-kpi-label uppercase">{t("developer.contextControlPlane.reports")}</span>
              <span className="sp-kpi-value">{reportCount}</span>
            </div>
            <div className="sp-kpi-card" data-testid="settings-ccp-correlations">
              <span className="sp-kpi-label uppercase">{t("developer.contextControlPlane.correlations")}</span>
              <span className="sp-kpi-value">{correlationCount}</span>
            </div>
            <div className="sp-kpi-card" data-testid="settings-ccp-status">
              <span className="sp-kpi-label uppercase">{t("developer.contextControlPlane.enabledKinds")}</span>
              <span className="sp-kpi-value sp-kpi-value--compact">
                {enabledKinds.length > 0 ? enabledKinds.join(", ") : t("developer.contextControlPlane.defaultOff")}
              </span>
            </div>
          </div>

          <div className="grid gap-3 lg:grid-cols-2">
            <section className="rounded-[var(--radius-lg)] border border-[var(--sp-hairline)] bg-[var(--sp-fill-3)] p-3.5" data-testid="settings-ccp-diff">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-medium text-foreground">{t("developer.contextControlPlane.diff")}</span>
                <div className="flex gap-1.5">
                  <Badge variant="secondary" className="rounded-full px-2 py-0.5">
                    {t("developer.contextControlPlane.selectedCount", { count: diff.selectedCount })}
                  </Badge>
                  <Badge variant="secondary" className="rounded-full px-2 py-0.5">
                    {t("developer.contextControlPlane.omittedCount", { count: diff.omittedCount })}
                  </Badge>
                </div>
              </div>
              {diff.entries.length === 0 ? (
                <p className="mt-2.5 text-meta text-muted-foreground">{t("developer.contextControlPlane.noReports")}</p>
              ) : (
                <ul className="mt-3 max-h-64 space-y-2 overflow-auto">
                  {diff.entries.map((entry) => (
                    <li key={entry.id} className="flex items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--sp-hairline)] bg-[var(--sp-card-bg)] px-3 py-2">
                      <div className="min-w-0">
                        <p className="truncate font-mono text-tiny text-foreground/80">{entry.refId}</p>
                        <p className="truncate text-tiny text-muted-foreground">
                          {entry.status === "selected"
                            ? t("developer.contextControlPlane.includedBecause", { reason: reasonText(entry.reason) })
                            : t("developer.contextControlPlane.omittedBecause", { reason: reasonText(entry.reason) })}
                        </p>
                      </div>
                      <Badge
                        variant="secondary"
                        className={cn(
                          "shrink-0 rounded-full px-2 py-0.5",
                          entry.status === "selected"
                            ? "border-emerald-500/20 text-emerald-700 dark:text-emerald-400"
                            : "border-amber-500/30 text-amber-700 dark:text-amber-400",
                        )}
                      >
                        {entry.status === "selected"
                          ? t("developer.contextControlPlane.selected")
                          : t("developer.contextControlPlane.omitted")}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="rounded-[var(--radius-lg)] border border-[var(--sp-hairline)] bg-[var(--sp-fill-3)] p-3.5" data-testid="settings-ccp-simulate">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-[13px] font-medium text-foreground">{t("developer.contextControlPlane.simulation")}</span>
                  <p className="mt-1 text-tiny text-muted-foreground">{t("developer.contextControlPlane.simulationDesc")}</p>
                </div>
                <SettingsButton
                  onClick={runSimulation}
                  disabled={diff.entries.length === 0}
                  testId="settings-ccp-run-simulation"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  {t("developer.contextControlPlane.runSimulation")}
                </SettingsButton>
              </div>
              {simulation ? (
                <div className="mt-3" data-testid="settings-ccp-simulation-result">
                  <div className="flex flex-wrap gap-1.5">
                    <Badge variant="secondary" className="rounded-full px-2 py-0.5">
                      {t("developer.contextControlPlane.dryRun")}
                    </Badge>
                    <Badge variant="secondary" className="rounded-full px-2 py-0.5">
                      {t("developer.contextControlPlane.sideEffects", { count: simulation.sideEffects })}
                    </Badge>
                    <Badge variant="secondary" className="rounded-full px-2 py-0.5">
                      {t("developer.contextControlPlane.usedUnits", { used: simulation.usedUnits, budget: simulation.budgetUnits })}
                    </Badge>
                  </div>
                  <ul className="mt-3 max-h-40 space-y-1 overflow-auto">
                    {simulation.decisions.map((decision) => (
                      <li key={decision.refId} className="flex items-center justify-between gap-2 text-tiny">
                        <span className="truncate font-mono text-foreground/80">{decision.refId}</span>
                        <span className={decision.decision === "allow" ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400"}>
                          {decisionText(decision.decision)} · {reasonText(decision.reason)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </section>
          </div>

          <section className="rounded-[var(--radius-lg)] border border-[var(--sp-hairline)] bg-[var(--sp-fill-3)] p-3.5" data-testid="settings-ccp-replay">
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="text-[13px] font-medium text-foreground">{t("developer.contextControlPlane.replay")}</span>
                <p className="mt-1 text-tiny text-muted-foreground">{t("developer.contextControlPlane.replayDesc")}</p>
              </div>
              <SettingsButton
                onClick={runReplay}
                disabled={reportCount === 0}
                testId="settings-ccp-build-replay"
              >
                {t("developer.contextControlPlane.buildReplayInput")}
              </SettingsButton>
            </div>
            {replay ? (
              <div className="mt-3 grid gap-2 text-tiny sm:grid-cols-2" data-testid="settings-ccp-replay-result">
                <p>
                  {t("developer.contextControlPlane.reportIds")}:{" "}
                  <span className="font-mono text-foreground/80">{replay.reportIds.join(", ") || "-"}</span>
                </p>
                <p>
                  {t("developer.contextControlPlane.evidenceRefs")}:{" "}
                  <span className="font-mono text-foreground/80">
                    {replay.evidenceRefs.map((ref) => `${ref.type}:${ref.ref}`).join(", ") || "-"}
                  </span>
                </p>
                <p>
                  {t("developer.contextControlPlane.effectsReplayed")}:{" "}
                  <span className="font-semibold">{String(replay.effectsReplayed)}</span>
                </p>
                <p>
                  {t("developer.contextControlPlane.rawPayloadIncluded")}:{" "}
                  <span className="font-semibold">{String(replay.rawPayloadIncluded)}</span>
                </p>
              </div>
            ) : null}
          </section>
        </div>
      </SettingsStackRow>
    </SettingsSection>
  );
}
