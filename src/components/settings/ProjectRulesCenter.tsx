import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  FolderOpen,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type {
  ProjectRulesContextPreviewItem,
  ProjectRulesIssue,
  ProjectRulesSnapshotResult,
} from '@shared/host-api/contract';
import { Badge } from '@/components/ui/badge';
import { SettingsButton, SettingsSection, SettingsStackRow } from '@/components/settings/primitives';
import { hostApi } from '@/lib/host-api';
import { toUserMessage } from '@/lib/error-message';
import { cn } from '@/lib/utils';

function issueTone(issue: ProjectRulesIssue): string {
  if (issue.severity === 'error') return 'border-red-500/20 bg-red-500/10 text-red-700 dark:text-red-300';
  if (issue.severity === 'warning') return 'border-amber-500/20 bg-amber-500/10 text-amber-900 dark:text-amber-200';
  return 'border-blue-500/20 bg-blue-500/10 text-blue-800 dark:text-blue-200';
}

function statusTone(status: string): string {
  if (status === 'present' || status === 'included') return 'text-green-700 dark:text-green-400';
  if (status === 'missing' || status === 'empty' || status === 'tooLarge') return 'text-amber-700 dark:text-amber-400';
  if (status === 'unreadable') return 'text-red-700 dark:text-red-400';
  return 'text-muted-foreground';
}

function contextStatusVariant(status: ProjectRulesContextPreviewItem['status']) {
  return status === 'included' ? 'secondary' : 'outline';
}

export function ProjectRulesCenter() {
  const { t } = useTranslation('settings');
  const [snapshot, setSnapshot] = useState<ProjectRulesSnapshotResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setSnapshot(await hostApi.projectRules.snapshot());
    } catch (error) {
      toast.error(t('projectRules.toast.loadFailed', { error: toUserMessage(error) }));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const createTemplate = async () => {
    setCreating(true);
    try {
      const result = await hostApi.projectRules.createAgentsTemplate();
      setSnapshot(result);
      toast.success(result.templateCreated
        ? t('projectRules.toast.created')
        : t('projectRules.toast.alreadyPresent'));
    } catch (error) {
      toast.error(t('projectRules.toast.createFailed', { error: toUserMessage(error) }));
    } finally {
      setCreating(false);
    }
  };

  const issueCounts = useMemo(() => {
    const issues = snapshot?.issues ?? [];
    return {
      errors: issues.filter((issue) => issue.severity === 'error').length,
      warnings: issues.filter((issue) => issue.severity === 'warning').length,
      info: issues.filter((issue) => issue.severity === 'info').length,
    };
  }, [snapshot]);

  const healthLabel = issueCounts.errors > 0
    ? t('projectRules.health.errors', { count: issueCounts.errors })
    : issueCounts.warnings > 0
      ? t('projectRules.health.warnings', { count: issueCounts.warnings })
      : t('projectRules.health.ready');

  return (
    <SettingsSection
      testId="settings-project-rules-center"
      title={(
        <span className="sp-row-title-line">
          <FileText />
          {t('projectRules.title')}
          <span className={cn('sp-state-pill', issueCounts.errors > 0 ? 'is-bad' : issueCounts.warnings > 0 ? 'is-idle' : 'is-ok')}>
            <span className="sp-state-dot" />
            {healthLabel}
          </span>
        </span>
      )}
      description={(
        <>
          {t('projectRules.description')}
          <span className="sp-row-mono">{snapshot?.workspace?.rootPath ?? t('projectRules.noWorkspace')}</span>
        </>
      )}
      action={(
        <div className="sp-row-cluster">
          <SettingsButton
            onClick={() => void refresh()}
            disabled={loading}
            testId="project-rules-refresh"
          >
            <RefreshCw className={cn(loading && 'animate-spin')} />
            {t('projectRules.actions.refresh')}
          </SettingsButton>
          {snapshot?.agentsFile?.exists === false && (
            <SettingsButton
              variant="primary"
              onClick={() => void createTemplate()}
              disabled={creating}
              testId="project-rules-create-agents"
            >
              <Plus />
              {creating ? t('projectRules.actions.creating') : t('projectRules.actions.createAgents')}
            </SettingsButton>
          )}
        </div>
      )}
    >
      <SettingsStackRow>
      <div className="grid gap-2.5 md:grid-cols-3">
        <div className="sp-diag-chip">
          <p className="sp-diag-chip-label">{t('projectRules.agentsFile')}</p>
          <p className={cn('mt-1 text-sm font-medium', statusTone(snapshot?.agentsFile?.status ?? 'missing'))}>
            {t(`projectRules.status.${snapshot?.agentsFile?.status ?? 'missing'}`)}
          </p>
        </div>
        <div className="sp-diag-chip">
          <p className="sp-diag-chip-label">{t('projectRules.ruleFileCount')}</p>
          <p className="mt-1 text-sm font-medium text-foreground tabular-nums">
            {snapshot?.ruleFiles.length ?? 0}
          </p>
        </div>
        <div className="sp-diag-chip">
          <p className="sp-diag-chip-label">{t('projectRules.validation')}</p>
          <p className="mt-1 text-sm font-medium text-foreground">
            {t('projectRules.issueSummary', issueCounts)}
          </p>
        </div>
      </div>

      {snapshot?.agentsFile?.exists === false && (
        <div
          data-testid="project-rules-missing"
          className="sp-banner"
        >
          {t('projectRules.missingAgents')}
        </div>
      )}

      {snapshot?.agentsFile?.content != null && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <p className="text-[13px] font-medium text-foreground">{t('projectRules.previewTitle')}</p>
            <span className="truncate font-mono text-tiny text-muted-foreground">
              {snapshot.agentsFile.relativePath}
            </span>
          </div>
          <pre
            data-testid="project-rules-agents-preview"
            className="sp-log-pre max-h-56"
          >
            {snapshot.agentsFile.content || t('projectRules.emptyPreview')}
          </pre>
        </div>
      )}

      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <FolderOpen className="h-3.5 w-3.5 text-muted-foreground" />
          <p className="text-[13px] font-medium text-foreground">{t('projectRules.localRulesTitle')}</p>
        </div>
        {snapshot?.ruleFiles.length ? (
          <div className="grid gap-1.5">
            {snapshot.ruleFiles.map((file) => (
              <div
                key={file.relativePath}
                data-testid="project-rules-file"
                className="flex items-center justify-between gap-3 rounded-[10px] border border-[var(--sp-hairline)] bg-[var(--sp-fill-3)] px-3 py-2"
              >
                <span className="min-w-0 truncate font-mono text-xs text-foreground">{file.relativePath}</span>
                <span className={cn('shrink-0 text-tiny font-medium', statusTone(file.status))}>
                  {t(`projectRules.status.${file.status}`)}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="rounded-[10px] border border-[var(--sp-hairline)] bg-[var(--sp-fill-3)] px-3 py-2 text-xs text-muted-foreground">
            {t('projectRules.noLocalRules')}
          </p>
        )}
      </div>

      <div data-testid="project-rules-context-preview" className="space-y-2">
        <p className="text-[13px] font-medium text-foreground">{t('projectRules.contextPreviewTitle')}</p>
        <div className="grid gap-1.5">
          {(snapshot?.contextPreview.items ?? []).map((item) => (
            <div
              key={item.id}
              className="rounded-[10px] border border-[var(--sp-hairline)] bg-[var(--sp-fill-3)] p-3"
            >
              <div className="flex items-center justify-between gap-3">
                <p className="text-[13px] font-medium text-foreground">{t(`projectRules.context.${item.id}.title`)}</p>
                <Badge variant={contextStatusVariant(item.status)} className="rounded-full">
                  {t(`projectRules.contextStatus.${item.status}`)}
                </Badge>
              </div>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                {t(`projectRules.context.${item.id}.description`, { count: item.fileCount ?? 0 })}
              </p>
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center gap-2">
          {issueCounts.errors || issueCounts.warnings ? (
            <AlertTriangle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-300" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5 text-green-600 dark:text-green-400" />
          )}
          <p className="text-[13px] font-medium text-foreground">{t('projectRules.issuesTitle')}</p>
        </div>
        {snapshot?.issues.length ? (
          <div className="space-y-2">
            {snapshot.issues.map((item, index) => (
              <div
                key={`${item.id}-${item.path ?? index}`}
                data-testid="project-rules-issue"
                className={cn('rounded-[10px] border p-3 text-sm', issueTone(item))}
              >
                <p className="font-medium">
                  {t(`projectRules.issues.${item.id}.title`, { defaultValue: item.id, ...(item.params ?? {}) })}
                </p>
                <p className="mt-1 text-xs leading-5 opacity-90">
                  {t(`projectRules.issues.${item.id}.description`, {
                    defaultValue: item.path ?? item.id,
                    path: item.path,
                    relatedPaths: item.relatedPaths?.join(', '),
                    ...(item.params ?? {}),
                  })}
                </p>
              </div>
            ))}
          </div>
        ) : (
          <p className="rounded-[10px] border border-green-500/20 bg-green-500/10 px-3 py-2 text-xs text-green-700 dark:text-green-300">
            {t('projectRules.noIssues')}
          </p>
        )}
      </div>
      </SettingsStackRow>
    </SettingsSection>
  );
}
