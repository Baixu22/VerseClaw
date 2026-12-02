import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useDelayedVisibility } from '@/components/loading/use-delayed-visibility';
import { useShallow } from 'zustand/shallow';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Globe2,
  History,
  Play,
  RefreshCw,
  ShieldCheck,
  TerminalSquare,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { MessageSquare } from '@/components/icons/codex-icons';
import {
  SettingsButton,
  SettingsSegmented,
  SettingsSelect,
  WorkspaceSettingsSurface,
} from '@/components/settings/primitives';
import { cn } from '@/lib/utils';
import {
  isInboxItemActionable,
  useInboxStore,
  type InboxItem,
  type InboxSource,
} from '@/stores/inbox';
import type { RemoteTaskPreview } from '@shared/types/remote-tasks';

type InboxView = 'actionable' | 'history';
type SourceFilter = 'all' | InboxSource;

const SOURCE_FILTERS: SourceFilter[] = ['all', 'permission', 'remote-task', 'browser-task'];

function parseSource(value: string | null): SourceFilter {
  return SOURCE_FILTERS.includes(value as SourceFilter) ? (value as SourceFilter) : 'all';
}

function sourceIcon(source: InboxSource) {
  if (source === 'permission') return <ShieldCheck className="size-3.5" />;
  if (source === 'remote-task') return <MessageSquare className="size-3.5" />;
  if (source === 'operator') return <TerminalSquare className="size-3.5" />;
  return <Globe2 className="size-3.5" />;
}

function statusKey(item: InboxItem): string {
  if (item.source === 'permission') return `status.permission.${item.status}`;
  if (item.source === 'remote-task') return `status.remoteTask.${item.status}`;
  if (item.source === 'operator') return `status.operator.${item.status}`;
  return 'status.browserTask.waitingApproval';
}

function riskPillTone(risk: InboxItem['risk']): string {
  // `external-write` sits with the red group, not with `write`: it is the class
  // outside the ClawX write journal, so it has no undo at all.
  if (risk === 'dangerous' || risk === 'destructive' || risk === 'external-write') {
    return 'is-bad';
  }
  if (risk === 'write' || risk === 'network') {
    return 'is-warn';
  }
  return 'is-idle';
}

function statusPillTone(item: InboxItem): string {
  if (isInboxItemActionable(item)) return 'is-warn';
  if (item.status === 'failed' || item.status === 'denied' || item.status === 'rejected') return 'is-bad';
  return 'is-idle';
}

function formatTime(value: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

function permissionTitle(item: InboxItem, t: ReturnType<typeof useTranslation>['t']): string {
  return item.source === 'permission' && item.risk === 'external-write'
    ? t('externalWrite.title')
    : item.title;
}

function permissionSummary(item: InboxItem, t: ReturnType<typeof useTranslation>['t']): string | undefined {
  return item.source === 'permission' && item.risk === 'external-write'
    ? t('externalWrite.summary')
    : item.summary;
}

export function Inbox() {
  const { t, i18n } = useTranslation('inbox');
  const [searchParams, setSearchParams] = useSearchParams();
  const [view, setView] = useState<InboxView>('actionable');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [isDesktopSplit, setIsDesktopSplit] = useState(() => (
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 1024px)').matches
      : true
  ));
  const [remotePreviewState, setRemotePreviewState] = useState<{
    key: string | null;
    preview: RemoteTaskPreview | null;
    loading: boolean;
  }>({ key: null, preview: null, loading: false });
  const source = parseSource(searchParams.get('source'));
  const {
    items,
    loading,
    loaded,
    busyKey,
    sourceErrors,
    lastUpdatedAt,
    refresh,
    decidePermission,
    actOnRemoteTask,
    actOnBrowserTask,
    decideOperator,
    previewRemoteTask,
  } = useInboxStore(useShallow((state) => ({
    items: state.items,
    loading: state.loading,
    loaded: state.loaded,
    busyKey: state.busyKey,
    sourceErrors: state.sourceErrors,
    lastUpdatedAt: state.lastUpdatedAt,
    refresh: state.refresh,
    decidePermission: state.decidePermission,
    actOnRemoteTask: state.actOnRemoteTask,
    actOnBrowserTask: state.actOnBrowserTask,
    decideOperator: state.decideOperator,
    previewRemoteTask: state.previewRemoteTask,
  })));

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia('(min-width: 1024px)');
    const sync = () => setIsDesktopSplit(media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);

  const sourceScopedItems = useMemo(
    () => items.filter((item) => source === 'all' || item.source === source),
    [items, source],
  );

  const actionableCount = useMemo(
    () => sourceScopedItems.filter(isInboxItemActionable).length,
    [sourceScopedItems],
  );

  const historyCount = sourceScopedItems.length - actionableCount;

  const filteredItems = useMemo(
    () => sourceScopedItems.filter((item) => (
      view === 'actionable' ? isInboxItemActionable(item) : !isInboxItemActionable(item)
    )),
    [sourceScopedItems, view],
  );

  const selectedItem = useMemo(
    () => filteredItems.find((item) => item.key === selectedKey) ?? null,
    [filteredItems, selectedKey],
  );

  // On desktop split viewports (>= 1024px), auto-focus the first available item
  // so the detail column never sits empty while actionable requests wait.
  // Narrow viewports keep `selectedItem` null until tapped so list-first navigation works.
  const activeItem = selectedItem ?? (isDesktopSplit ? (filteredItems[0] ?? null) : null);

  useEffect(() => {
    if (activeItem?.source !== 'remote-task') return;
    let cancelled = false;
    previewRemoteTask(activeItem.id)
      .then((preview) => {
        if (!cancelled) setRemotePreviewState({ key: activeItem.key, preview, loading: false });
      })
      .catch(() => {
        if (!cancelled) setRemotePreviewState({ key: activeItem.key, preview: null, loading: false });
      });
    return () => { cancelled = true; };
  }, [previewRemoteTask, activeItem?.id, activeItem?.key, activeItem?.source]);

  const remotePreview = activeItem?.source === 'remote-task' && remotePreviewState.key === activeItem.key
    ? remotePreviewState.preview
    : null;
  const previewLoading = activeItem?.source === 'remote-task' && remotePreviewState.key !== activeItem.key;

  const setSource = (nextSource: SourceFilter) => {
    const next = new URLSearchParams(searchParams);
    if (nextSource === 'all') next.delete('source');
    else next.set('source', nextSource);
    setSearchParams(next, { replace: true });
    setSelectedKey(null);
  };

  const runAction = async (item: InboxItem, action: string) => {
    try {
      if (item.source === 'permission') {
        await decidePermission(item.id, action === 'approve' ? 'approved' : 'denied');
      } else if (item.source === 'remote-task') {
        await actOnRemoteTask(item.id, action as 'approve' | 'reject' | 'execute');
      } else if (item.source === 'operator') {
        await decideOperator(item.id, action as 'approve' | 'deny');
      } else {
        await actOnBrowserTask(item.id, action as 'approve-and-run' | 'reject');
      }
      toast.success(t(`toast.${action}`));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const sourceErrorEntries = Object.entries(sourceErrors) as Array<[InboxSource, string]>;
  const sourceOptions = useMemo(
    () => SOURCE_FILTERS.map((filterValue) => ({
      value: filterValue,
      label: t(`filters.source.${filterValue}`),
    })),
    [t],
  );

  return (
    <WorkspaceSettingsSurface
      testId="inbox-page"
      title={t('title')}
      description={t('description')}
      width="wide"
      fillHeight
      compactIntro
      actions={(
        <SettingsButton
          ariaLabel={t('actions.refresh')}
          disabled={loading}
          onClick={() => void refresh()}
          testId="inbox-refresh"
        >
          <RefreshCw className={cn(loading && 'animate-spin motion-reduce:animate-none')} aria-hidden="true" />
          {t('common:actions.refresh', 'Refresh')}
        </SettingsButton>
      )}
    >
      <div className="codex-workspace-toolbar shrink-0">
        <SettingsSegmented
          value={view}
          onChange={(nextView) => {
            setView(nextView);
            setSelectedKey(null);
          }}
          ariaLabel={t('filters.view')}
          options={[
            {
              value: 'actionable',
              testId: 'inbox-view-actionable',
              label: (
                <>
                  <span>{t('filters.actionable')}</span>
                  <span className="sp-segmented-count">{actionableCount}</span>
                </>
              ),
            },
            {
              value: 'history',
              testId: 'inbox-view-history',
              label: (
                <>
                  <span>{t('filters.history')}</span>
                  <span className="sp-segmented-count">{historyCount}</span>
                </>
              ),
            },
          ]}
        />

        <div className="sp-row-cluster">
          {lastUpdatedAt ? (
            <span className="hidden text-xs text-[var(--sp-text-secondary)] sm:inline">
              {t('updated', { time: formatTime(lastUpdatedAt, i18n.language) })}
            </span>
          ) : null}
          <SettingsSelect
            value={source}
            options={sourceOptions}
            ariaLabel={t('filters.view')}
            testId="inbox-source-filter"
            onChange={(nextValue) => setSource(nextValue as SourceFilter)}
          />
        </div>
      </div>

      {sourceErrorEntries.length > 0 ? (
        <div className="sp-banner !mt-0 mb-3 shrink-0" data-testid="inbox-source-errors">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-medium">{t('partialError.title')}</p>
              {sourceErrorEntries.map(([errorSource, message]) => (
                <p key={errorSource}>{t(`source.${errorSource}`)}: {message}</p>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      <div className="sp-split-card grid min-h-[340px] flex-1 lg:grid-cols-[minmax(280px,336px)_minmax(0,1fr)]">
        <section
          aria-label={t('list.label')}
          data-testid="inbox-list"
          className={cn(
            'min-h-0 flex-col overflow-y-auto border-[color:var(--sp-hairline)] lg:border-r',
            selectedItem ? 'hidden lg:flex' : 'flex',
          )}
        >
          {!loaded && loading ? (
            <InboxListLoading />
          ) : filteredItems.length === 0 ? (
            <div className="flex min-h-60 flex-1 flex-col items-center justify-center px-6 py-10 text-center">
              <span className="flex size-9 items-center justify-center rounded-[var(--sp-radius-row)] border border-[var(--sp-hairline)] bg-[var(--sp-fill-3)] text-[var(--sp-text-secondary)]">
                {view === 'actionable' ? <CheckCircle2 className="size-4" /> : <History className="size-4" />}
              </span>
              <p className="mt-3 text-[13px] font-medium text-[var(--sp-text)]">{t(`empty.${view}.title`)}</p>
              <p className="mt-1 max-w-xs text-xs leading-5 text-[var(--sp-text-secondary)]">{t(`empty.${view}.description`)}</p>
            </div>
          ) : (
            <div className="sp-card-list">
              {filteredItems.map((item) => {
                const isActiveRow = activeItem?.key === item.key;
                const isHighRisk = item.risk === 'dangerous' || item.risk === 'destructive' || item.risk === 'external-write';
                return (
                  <button
                    key={item.key}
                    type="button"
                    data-testid={`inbox-item-${item.key}`}
                    className={cn(
                      'relative flex min-h-[74px] w-full gap-3 px-4 py-3 text-left transition-colors duration-120 hover:bg-[var(--sp-hover-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none',
                      isActiveRow && 'bg-[var(--sp-fill-5)]',
                    )}
                    onClick={() => setSelectedKey(item.key)}
                  >
                    <span
                      className={cn(
                        'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-[10px] border',
                        isHighRisk && isInboxItemActionable(item)
                          ? 'border-red-500/20 bg-red-500/10 text-red-600 dark:text-red-400'
                          : 'border-[var(--sp-hairline)] bg-[var(--sp-fill-3)] text-[var(--sp-text-secondary)]',
                      )}
                    >
                      {sourceIcon(item.source)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-start justify-between gap-2">
                        <span className="truncate text-[13px] font-medium leading-5 text-[var(--sp-text)]">
                          {permissionTitle(item, t)}
                        </span>
                        <span className="shrink-0 text-[11px] leading-5 text-[var(--sp-text-placeholder)]">
                          {formatTime(item.timestamp, i18n.language)}
                        </span>
                      </span>
                      <span className="mt-0.5 line-clamp-2 text-xs leading-4 text-[var(--sp-text-secondary)]">
                        {permissionSummary(item, t) || t(`source.${item.source}`)}
                      </span>
                      <span className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--sp-text-placeholder)]">
                        <span>{t(`source.${item.source}`)}</span>
                        <span aria-hidden="true">·</span>
                        <span className={cn(isInboxItemActionable(item) && 'text-amber-700 dark:text-amber-400')}>
                          {t(statusKey(item))}
                        </span>
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <section
          aria-label={t('detail.label')}
          data-testid="inbox-detail"
          className={cn(
            'min-h-0 flex-col overflow-y-auto',
            selectedItem ? 'flex' : 'hidden lg:flex',
          )}
        >
          {activeItem ? (
            <InboxDetail
              item={activeItem}
              remotePreview={remotePreview}
              previewLoading={previewLoading}
              busy={busyKey === activeItem.key}
              locale={i18n.language}
              onBack={() => setSelectedKey(null)}
              onAction={(action) => void runAction(activeItem, action)}
            />
          ) : (
            <div className="flex min-h-60 flex-1 items-center justify-center px-6 text-center text-[13px] text-[var(--sp-text-secondary)]">
              {filteredItems.length === 0 ? t(`empty.${view}.description`) : t('detail.select')}
            </div>
          )}
        </section>
      </div>
    </WorkspaceSettingsSurface>
  );
}

function InboxListLoading() {
  const visible = useDelayedVisibility(true, 200);
  return (
    <div
      className={cn('sp-card-list min-h-[228px] transition-opacity duration-150 motion-reduce:transition-none', !visible && 'opacity-0')}
      aria-hidden="true"
      data-testid="inbox-list-loading"
    >
      {visible ? [0, 1, 2].map((index) => (
        <div key={index} className="flex min-h-[74px] gap-3 px-4 py-3">
          <LoadingBar className="size-7 shrink-0 rounded-[10px]" />
          <div className="flex-1 space-y-2">
            <LoadingBar className="h-3.5 w-2/3" />
            <LoadingBar className="h-3 w-full" />
            <LoadingBar className="h-3 w-1/3" />
          </div>
        </div>
      )) : null}
    </div>
  );
}

function LoadingBar({ className }: { className?: string }) {
  return <div className={cn('rounded bg-[var(--sp-fill-10)]', className)} />;
}

function InboxDetail({
  item,
  remotePreview,
  previewLoading,
  busy,
  locale,
  onBack,
  onAction,
}: {
  item: InboxItem;
  remotePreview: RemoteTaskPreview | null;
  previewLoading: boolean;
  busy: boolean;
  locale: string;
  onBack: () => void;
  onAction: (action: string) => void;
}) {
  const { t } = useTranslation('inbox');
  const sourceDetail = item.source === 'permission'
    ? t(`permissionSource.${item.approval.source}`)
    : item.source === 'remote-task'
      ? t(`remoteSource.${item.task.source}`)
      : item.source === 'operator'
        ? t('source.operator')
        : item.task.profile;

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col px-5 py-5 sm:px-6">
      <div className="border-b border-[var(--sp-hairline)] pb-4">
        <div className="mb-2.5 lg:hidden">
          <SettingsButton onClick={onBack} testId="inbox-detail-back">
            <ArrowLeft className="mr-1.5" aria-hidden="true" />
            {t('actions.back')}
          </SettingsButton>
        </div>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--sp-text-secondary)]">
              {sourceIcon(item.source)}
              <span>{t(`source.${item.source}`)}</span>
              <span aria-hidden="true">/</span>
              <span>{sourceDetail}</span>
              <span aria-hidden="true">·</span>
              <span>{formatTime(item.timestamp, locale)}</span>
            </div>
            <h2 className="mt-2 break-words text-[15px] font-medium leading-6 text-[var(--sp-text)]">
              {permissionTitle(item, t)}
            </h2>
            {permissionSummary(item, t) ? (
              <p className="mt-1 break-words font-mono text-xs leading-5 text-[var(--sp-text-secondary)]">
                {permissionSummary(item, t)}
              </p>
            ) : null}
          </div>
          <div className="sp-row-cluster shrink-0">
            <span className={cn('sp-state-pill', riskPillTone(item.risk))}>
              {t(`risk.${item.risk}`)}
            </span>
            <span className={cn('sp-state-pill', statusPillTone(item))}>
              <span className="sp-state-dot" aria-hidden="true" />
              {t(statusKey(item))}
            </span>
          </div>
        </div>
      </div>

      <div className="mt-4 space-y-4">
        <section>
          <h3 className="mb-2 text-xs font-medium text-[var(--sp-text-secondary)]">{t('evidence.title')}</h3>
          {item.evidence.length > 0 ? (
            <dl className="sp-subcard sp-card-list">
              {item.evidence.map((entry, index) => (
                <div
                  key={`${entry.kind}-${index}`}
                  className="grid gap-1 px-4 py-2.5 sm:grid-cols-[116px_minmax(0,1fr)] sm:gap-4"
                >
                  <dt className="text-xs text-[var(--sp-text-secondary)]">{t(`evidence.${entry.kind}`)}</dt>
                  <dd className="whitespace-pre-wrap break-words font-mono text-xs leading-5 text-[var(--sp-text)]">
                    {entry.value}
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="sp-subcard px-4 py-3 text-xs text-[var(--sp-text-secondary)]">
              {t('evidence.empty')}
            </p>
          )}
        </section>

        {item.source === 'permission' && item.risk === 'external-write' ? (
          <section className="sp-banner !my-0">
            {t('externalWrite.warning')}
          </section>
        ) : null}

        {item.source === 'remote-task' && (previewLoading || remotePreview?.changes.length) ? (
          <section>
            <h3 className="mb-2 text-xs font-medium text-[var(--sp-text-secondary)]">{t('preview.title')}</h3>
            {previewLoading ? (
              <div className="space-y-2">
                <LoadingBar className="h-4 w-1/3" />
                <LoadingBar className="h-12 w-full" />
              </div>
            ) : (
              <dl className="sp-subcard sp-card-list">
                {remotePreview?.changes.map((change) => (
                  <div
                    key={change.key}
                    className="grid gap-1 px-4 py-2.5 sm:grid-cols-[116px_minmax(0,1fr)] sm:gap-4"
                  >
                    <dt className="text-xs text-[var(--sp-text-secondary)]">{change.key}</dt>
                    <dd className="text-xs leading-5">
                      <span className="text-[var(--sp-text-secondary)]">
                        {t('preview.before')}: {JSON.stringify(change.before)}
                      </span>
                      <span className="block text-[var(--sp-text)]">
                        {t('preview.after')}: {JSON.stringify(change.after)}
                      </span>
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </section>
        ) : null}

        {item.source === 'permission' && isInboxItemActionable(item) ? (
          <p className="sp-banner info !my-0">
            {t('permissionRetryNote')}
          </p>
        ) : null}

        {item.actions.length > 0 ? (
          <div
            className="flex flex-wrap items-center justify-end gap-2 pt-2"
            data-testid="inbox-detail-actions"
          >
            {item.actions.map((action, index) => (
              <SettingsButton
                key={action}
                variant={index === 0 ? 'primary' : 'secondary'}
                disabled={busy}
                testId={`inbox-action-${action}`}
                onClick={() => onAction(action)}
              >
                {action === 'execute' ? (
                  <Play aria-hidden="true" />
                ) : action === 'approve' || action === 'approve-and-run' ? (
                  <Check aria-hidden="true" />
                ) : (
                  <X aria-hidden="true" />
                )}
                {t(`actions.${action}`)}
              </SettingsButton>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
