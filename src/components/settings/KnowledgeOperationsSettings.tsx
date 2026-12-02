import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import {
  SettingsButton,
  SettingsInput,
  SettingsRow,
  SettingsSection,
  SettingsStackRow,
} from "@/components/settings/primitives";
import { hostApi } from "@/lib/host-api";
import { useWorkspacesStore } from "@/stores/workspaces";
import { KnowledgeOperationsDiagnostics } from './KnowledgeOperationsDiagnostics';
import {
  PROJECT_RAG_DEFAULTS,
  type ProjectRagConfigInput,
  type ProjectRagConfigV2,
  type RetrievalCapabilitySnapshotV1,
  type KnowledgeIndexResult,
} from "@shared/knowledge/operations";

const configKey = (value: ProjectRagConfigV2) =>
  JSON.stringify([value.profile, value.answerMode, value.maxStorageBytes]);

export function KnowledgeOperationsSettings() {
  const { t } = useTranslation("settings");
  const workspaceId = useWorkspacesStore((state) => state.activeWorkspaceId);
  const sessionKey = useWorkspacesStore((state) => state.activeWorkspace?.activeSessionKey);
  const [snapshot, setSnapshot] = useState<RetrievalCapabilitySnapshotV1>();
  const [form, setForm] = useState<ProjectRagConfigInput>(PROJECT_RAG_DEFAULTS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const edited = useRef(false);
  const pendingConfig = useRef<ProjectRagConfigV2 | undefined>(undefined);
  const epoch = useRef(0);
  const statusVersion = useRef(0);
  useEffect(() => {
    const token = ++epoch.current;
    let pending = false;
    setSnapshot(undefined);
    setError(false);
    setBusy(false);
    edited.current = false;
    pendingConfig.current = undefined;
    setRestarting(false);
    const refresh = async () => {
      if (pending) return;
      pending = true;
      const version = statusVersion.current;
      try {
        const result = await hostApi.knowledge.operationsStatus();
        if (epoch.current !== token || statusVersion.current !== version) return;
        if (
          !result.success ||
          !result.operations ||
          (workspaceId && result.operations.owner.workspaceId !== workspaceId) ||
          (sessionKey && result.operations.owner.sessionKey && result.operations.owner.sessionKey !== sessionKey)
        ) {
          setSnapshot(undefined);
          setError(true);
          return;
        }
        const next = result.operations;
        if (pendingConfig.current && configKey(next.config) !== configKey(pendingConfig.current)) return;
        setSnapshot(next);
        setError(false);
        if (pendingConfig.current && configKey(next.config) === configKey(pendingConfig.current)) {
          pendingConfig.current = undefined;
          edited.current = false;
          setRestarting(false);
        }
        if (!edited.current)
          setForm({
            profile: next.config.profile,
            answerMode: next.config.answerMode,
            maxStorageBytes: next.config.maxStorageBytes,
          });
      } catch {
        if (epoch.current === token && statusVersion.current === version) {
          setSnapshot(undefined);
          setError(true);
        }
      } finally {
        pending = false;
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 2000);
    return () => {
      epoch.current = token + 1;
      window.clearInterval(timer);
    };
  }, [workspaceId, sessionKey]);

  const run = async (operation: () => Promise<KnowledgeIndexResult>) => {
    const token = epoch.current;
    statusVersion.current += 1;
    setBusy(true);
    try {
      const result = await operation();
      if (epoch.current !== token) return;
      setError(!result.success);
      if (result.success) {
        const next = await hostApi.knowledge.operationsStatus();
        if (epoch.current === token) {
          const valid = next.success && next.operations
            && (!workspaceId || next.operations.owner.workspaceId === workspaceId)
            && (!sessionKey || !next.operations.owner.sessionKey || next.operations.owner.sessionKey === sessionKey);
          setSnapshot(valid ? next.operations : undefined);
          setError(!valid);
        }
      }
    } catch {
      if (epoch.current === token) setError(true);
    } finally {
      if (epoch.current === token) setBusy(false);
    }
  };
  const save = async () => {
    const token = epoch.current;
    statusVersion.current += 1;
    setBusy(true);
    try {
      const result = await hostApi.knowledge.operationsConfigure(form);
      if (epoch.current !== token) return;
      setError(!result.success);
      if (result.success && result.config) {
        statusVersion.current += 1;
        pendingConfig.current = result.config;
        edited.current = true;
        setRestarting(true);
        setSnapshot(undefined);
      }
    } catch {
      if (epoch.current === token) setError(true);
    } finally {
      if (epoch.current === token) setBusy(false);
    }
  };
  const change = (value: ProjectRagConfigInput) => {
    edited.current = true;
    setForm((current) => ({ ...current, ...value }));
  };
  const index = snapshot?.index;
  const enabled = index && !["disabled", "stopped", "unavailable"].includes(index.status);
  const blocked = busy || restarting || !snapshot;
  const currentState = snapshot?.status ?? "unavailable";
  const pillTone = currentState === "ready" ? "is-ok" : currentState === "unavailable" ? "is-bad" : "is-idle";

  return (
    <SettingsSection
      testId="knowledge-operations-settings"
      title={t("operations.title")}
      description={(
        <>
          {t("operations.description")}{" "}
          <Link className="sp-inline-link" to="/knowledge">
            {t("operations.sources")}
          </Link>
        </>
      )}
      action={(
        <span
          data-testid="operations-status"
          data-state={currentState}
          aria-live="polite"
          className={`sp-state-pill ${pillTone}`}
        >
          <span className="sp-state-dot" />
          {t("operations.status")}: {t(`operations.states.${currentState}`)}
        </span>
      )}
    >
      <SettingsRow
        title={(
          <span data-testid="operations-owner" data-owner={snapshot?.owner.workspaceId}>
            {t("operations.owner")}
          </span>
        )}
        control={(
          <SettingsButton variant="primary" testId="operations-save" disabled={blocked} onClick={() => void save()}>
            {t("operations.save")}
          </SettingsButton>
        )}
      />

      <SettingsRow
        title={t("operations.profile")}
        control={(
          <select
            data-testid="operations-profile"
            aria-label={t("operations.profile")}
            className="sp-native-select"
            value={form.profile}
            disabled={blocked}
            onChange={(event) =>
              change({ profile: event.target.value as ProjectRagConfigInput["profile"] })
            }
          >
            {(["local", "quality", "research"] as const).map((profile) => (
              <option key={profile} value={profile}>
                {t(`operations.profiles.${profile}`)}
              </option>
            ))}
          </select>
        )}
      />

      <SettingsRow
        title={t("operations.answerMode")}
        control={(
          <select
            data-testid="operations-answer-mode"
            aria-label={t("operations.answerMode")}
            className="sp-native-select"
            value={form.answerMode}
            disabled={blocked}
            onChange={(event) =>
              change({ answerMode: event.target.value as ProjectRagConfigInput["answerMode"] })
            }
          >
            <option value="strict">{t("operations.answers.strict")}</option>
            <option value="open">{t("operations.answers.open")}</option>
          </select>
        )}
      />

      <SettingsRow
        title={t("operations.storageBudget")}
        control={(
          <SettingsInput
            testId="operations-storage-budget"
            ariaLabel={t("operations.storageBudget")}
            type="number"
            value={String((form.maxStorageBytes ?? PROJECT_RAG_DEFAULTS.maxStorageBytes) / 1024 ** 2)}
            disabled={blocked}
            onChange={(value) => change({ maxStorageBytes: Number(value) * 1024 ** 2 })}
          />
        )}
      />

      <SettingsStackRow>
        <div className="space-y-3">
          {snapshot?.reasons.map((reason) => (
            <p key={reason} className="text-xs text-amber-700 dark:text-amber-400">
              {t(`operations.reasons.${reason}`)}
            </p>
          ))}
          {snapshot && <KnowledgeOperationsDiagnostics key={JSON.stringify(snapshot.owner)} snapshot={snapshot} />}
          <div className="sp-row-cluster sp-row-cluster--start">
            <SettingsButton
              variant="primary"
              testId="index-enable"
              disabled={blocked || !!enabled}
              onClick={() => void run(hostApi.knowledge.indexEnable)}
            >
              {t("operations.enable")}
            </SettingsButton>
            <SettingsButton
              testId="index-pause"
              disabled={blocked || !enabled || index?.status === "paused"}
              onClick={() => void run(hostApi.knowledge.indexPause)}
            >
              {t("operations.pause")}
            </SettingsButton>
            <SettingsButton
              testId="index-resume"
              disabled={blocked || index?.status !== "paused"}
              onClick={() => void run(hostApi.knowledge.indexResume)}
            >
              {t("operations.resume")}
            </SettingsButton>
            <SettingsButton
              testId="index-rebuild"
              disabled={blocked || !enabled || index?.status === "paused"}
              onClick={() => void run(hostApi.knowledge.indexRebuild)}
            >
              {t("operations.rebuild")}
            </SettingsButton>
            <SettingsButton
              testId="index-reconcile"
              disabled={blocked || !enabled}
              onClick={() => void run(hostApi.knowledge.indexReconcile)}
            >
              {t("operations.reconcile")}
            </SettingsButton>
            <SettingsButton
              testId="index-cleanup"
              disabled={blocked || !enabled || index?.status === "paused"}
              onClick={() => void run(hostApi.knowledge.indexCleanup)}
            >
              {t("operations.cleanup")}
            </SettingsButton>
            <SettingsButton
              variant="danger"
              testId="index-disable"
              disabled={blocked || !enabled}
              onClick={() => void run(hostApi.knowledge.indexDisable)}
            >
              {t("operations.disable")}
            </SettingsButton>
          </div>
          {index && (
            <dl className="sp-diag-summary">
              <div className="sp-diag-chip">
                <dt className="sp-diag-chip-label">{t("operations.generations")}</dt>
                <dd data-testid="index-generations" className="sp-diag-chip-value">
                  {index.sources.filter((source) => source.eligible && source.activeGeneration).length}
                </dd>
              </div>
              <div className="sp-diag-chip">
                <dt className="sp-diag-chip-label">{t("operations.lag")}</dt>
                <dd data-testid="index-lag" className="sp-diag-chip-value">{index.lagCount}</dd>
              </div>
              <div className="sp-diag-chip">
                <dt className="sp-diag-chip-label">{t("operations.deleted")}</dt>
                <dd data-testid="index-deleted" className="sp-diag-chip-value">{index.logicalDeletedCount}</dd>
              </div>
              <div className="sp-diag-chip">
                <dt className="sp-diag-chip-label">{t("operations.cleanupPending")}</dt>
                <dd data-testid="index-cleanup-pending" className="sp-diag-chip-value">{index.cleanupPendingGenerations}</dd>
              </div>
              <div className="sp-diag-chip">
                <dt className="sp-diag-chip-label">{t("operations.storageUsed")}</dt>
                <dd data-testid="index-storage" className="sp-diag-chip-value">
                  {typeof index.storage.bytes === "number"
                    ? (index.storage.bytes / 1024 ** 2).toFixed(2)
                    : t("operations.states.unavailable")}
                </dd>
              </div>
            </dl>
          )}
          {restarting && (
            <p role="status" className="text-xs text-muted-foreground">
              {t("operations.restarting")}
            </p>
          )}
          {error && (
            <p role="alert" className="text-xs text-red-700 dark:text-red-300">
              {t("operations.failed")}
            </p>
          )}
        </div>
      </SettingsStackRow>
    </SettingsSection>
  );
}
