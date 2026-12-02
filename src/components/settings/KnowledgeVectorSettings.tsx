import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  SettingsButton,
  SettingsRow,
  SettingsSection,
  SettingsStackRow,
} from "@/components/settings/primitives";
import { hostApi } from "@/lib/host-api";
import type { KnowledgeVectorStatus, KnowledgeVectorStatusResult } from "@shared/knowledge/vector";

export function KnowledgeVectorSettings() {
  const { t } = useTranslation("settings");
  const [backend, setBackend] = useState<"sqlite-flat" | "lancedb-ann">("sqlite-flat");
  const [status, setStatus] = useState<KnowledgeVectorStatus>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const edited = useRef(false);
  useEffect(() => {
    let active = true,
      pending = false;
    const poll = async () => {
      if (pending) return;
      pending = true;
      try {
        const result = await hostApi.knowledge.vectorStatus();
        if (active) {
          if (result.success && result.vector) {
            setStatus(result.vector);
            if (!edited.current && result.vector.requestedBackend)
              setBackend(result.vector.requestedBackend);
          } else setStatus(undefined);
        }
      } catch {
        if (active) setStatus(undefined);
      } finally {
        pending = false;
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 2500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);
  const run = async (operation: () => Promise<KnowledgeVectorStatusResult>) => {
    setBusy(true);
    try {
      const result = await operation();
      if (result.success && result.vector) {
        setStatus(result.vector);
        setError(undefined);
        edited.current = false;
      } else setError(result.error || t("vector.failed"));
    } catch {
      setError(t("vector.failed"));
    } finally {
      setBusy(false);
    }
  };
  const currentState = status?.status ?? "unavailable";
  const pillTone = currentState === "ready" ? "is-ok" : currentState === "unavailable" ? "is-bad" : "is-idle";

  return (
    <SettingsSection
      testId="knowledge-vector-settings"
      title={t("vector.title")}
      description={t("vector.description")}
      action={(
        <span
          data-testid="vector-status"
          data-state={currentState}
          aria-live="polite"
          className={`sp-state-pill ${pillTone}`}
        >
          <span className="sp-state-dot" />
          {t("vector.status")}: {t(`vector.states.${currentState}`)}
          {status?.generation
            ? ` · ${t(status.effectiveBackend === "lancedb-ann" ? "vector.ann" : "vector.portable")} · ${status.generation.rowCount}`
            : ""}
        </span>
      )}
    >
      <SettingsRow
        title={t("vector.backend")}
        control={(
          <select
            aria-label={t("vector.backend")}
            data-testid="vector-backend"
            className="sp-native-select"
            value={backend}
            disabled={busy || !status || status.indexing}
            onChange={(event) => {
              edited.current = true;
              setBackend(event.target.value as typeof backend);
            }}
          >
            <option value="sqlite-flat">{t("vector.portable")}</option>
            <option value="lancedb-ann">{t("vector.ann")}</option>
          </select>
        )}
      />
      <SettingsStackRow>
        <div className="sp-row-cluster sp-row-cluster--start">
          <SettingsButton
            variant="primary"
            testId="vector-configure"
            disabled={busy || !status || status.indexing}
            onClick={() => void run(() => hostApi.knowledge.vectorConfigure({ backend }))}
          >
            {t("vector.configure")}
          </SettingsButton>
          <SettingsButton
            testId="vector-rebuild"
            disabled={busy || !status?.generation || status.indexing}
            onClick={() => void run(() => hostApi.knowledge.vectorRebuild())}
          >
            {t("vector.rebuild")}
          </SettingsButton>
          <SettingsButton
            testId="vector-optimize"
            disabled={busy || !status?.generation || status.indexing}
            onClick={() => void run(() => hostApi.knowledge.vectorOptimize())}
          >
            {t("vector.optimize")}
          </SettingsButton>
          <SettingsButton
            variant="danger"
            testId="vector-disable"
            disabled={busy || !status || status.status === "disabled"}
            onClick={() => void run(() => hostApi.knowledge.vectorDisable())}
          >
            {t("vector.disable")}
          </SettingsButton>
        </div>
        {status?.requestedBackend === "lancedb-ann" && !status.capability.available && (
          <p
            data-testid="vector-capability"
            role="status"
            className="text-xs text-amber-700 dark:text-amber-300"
          >
            {t("vector.nativeUnavailable")}
          </p>
        )}
        {(error || (status?.reason && status.status !== "ready")) && (
          <p role="alert" className="text-xs text-red-700 dark:text-red-300">
            {error || t("vector.failed")}
          </p>
        )}
      </SettingsStackRow>
    </SettingsSection>
  );
}
