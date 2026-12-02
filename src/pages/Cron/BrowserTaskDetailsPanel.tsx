import { Check, CircleStop, RefreshCw, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { SettingsButton, SettingsCard } from '@/components/settings/primitives';
import { ScheduledRowFrame } from '@/components/loading/DataListFrames';
import { cn } from '@/lib/utils';
import type { BrowserScheduledAction, BrowserScheduledItem } from '@/stores/scheduled';
import { CronBrowserTaskIcon, CronCloseIcon } from './cron-icons';

const statusStyles: Record<BrowserScheduledItem['task']['status'], string> = {
  queued: 'text-[var(--sp-text-secondary)]',
  running: 'text-blue-600 dark:text-blue-400',
  'waiting-approval': 'text-amber-700 dark:text-amber-400',
  interrupted: 'text-amber-700 dark:text-amber-400',
  paused: 'text-amber-700 dark:text-amber-400',
  completed: 'text-emerald-700 dark:text-emerald-400',
  failed: 'text-red-600 dark:text-red-400',
  cancelled: 'text-[var(--sp-text-placeholder)]',
};

const statusPillTone: Record<BrowserScheduledItem['task']['status'], string> = {
  queued: 'is-idle',
  running: 'is-idle',
  'waiting-approval': 'is-warn',
  interrupted: 'is-warn',
  paused: 'is-warn',
  completed: 'is-ok',
  failed: 'is-bad',
  cancelled: 'is-idle',
};

export function BrowserTaskRow({
  item,
  selected,
  onSelect,
}: {
  item: BrowserScheduledItem;
  selected: boolean;
  onSelect: () => void;
}) {
  const { t } = useTranslation(['cron', 'browser']);
  const task = item.task;
  return (
    <ScheduledRowFrame
      role="button"
      tabIndex={0}
      data-testid={`browser-task-card-${task.id}`}
      className={cn(
        'rounded-none px-4 py-3',
        selected ? 'bg-[var(--sp-fill-5)]' : 'hover:bg-[var(--sp-hover-bg)]',
      )}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onSelect();
        }
      }}
      icon={(
        <span className={statusStyles[task.status]}>
          <CronBrowserTaskIcon />
        </span>
      )}
      title={(
        <>
          <span className="min-w-0 truncate text-[13px] font-medium leading-5 text-[var(--sp-text)]">{task.name}</span>
          <span className={cn('shrink-0 text-xs leading-5', statusStyles[task.status])}>
            {t(`browser:status.${task.status}`)}
          </span>
        </>
      )}
      detail={task.objective}
      meta={<span className="font-mono">{task.url}</span>}
      actions={(
        <span className="sp-row-badge shrink-0">
          {t('cron:scheduled.browserSource')}
        </span>
      )}
    />
  );
}

function DetailRow({ label, value, testId }: { label: string; value: string; testId?: string }) {
  return (
    <div
      data-testid={testId}
      className="grid min-h-10 grid-cols-[minmax(7rem,0.72fr)_minmax(0,1.28fr)] items-center gap-4 px-4 py-2 text-[13px]"
    >
      <span className="text-xs text-[var(--sp-text-secondary)]">{label}</span>
      <span className="min-w-0 break-words text-right text-[var(--sp-text)]">{value}</span>
    </div>
  );
}

export function BrowserTaskDetailsPanel({
  item,
  busy,
  onClose,
  onAction,
}: {
  item: BrowserScheduledItem;
  busy: boolean;
  onClose: () => void;
  onAction: (action: BrowserScheduledAction) => void;
}) {
  const { t } = useTranslation(['cron', 'browser']);
  const task = item.task;
  const successCriterion = task.successCriteria
    ? `${t(`browser:criteria.${task.successCriteria.kind}`)}: ${task.successCriteria.value}`
    : task.successCondition || t('cron:workbench.notSet');
  const actions = new Set(item.actions);

  return (
    <aside
      data-testid="browser-task-detail-panel"
      className="sp-detail-drawer absolute inset-y-0 right-0 z-20 w-full max-w-none shadow-2xl lg:static lg:z-auto lg:w-[min(42vw,34rem)] lg:min-w-[21rem] lg:max-w-lg lg:shadow-none"
    >
      <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-[var(--sp-hairline)] px-4">
        <span className={cn('sp-state-pill', statusPillTone[task.status])}>
          <span className="sp-state-dot" aria-hidden="true" />
          {t(`browser:status.${task.status}`)}
        </span>
        <button
          type="button"
          className="sp-icon-btn"
          onClick={onClose}
          aria-label={t('cron:workbench.closeDetails')}
          title={t('cron:workbench.closeDetails')}
          data-testid="scheduled-detail-back"
        >
          <CronCloseIcon />
        </button>
      </div>

      <div className="codex-settings-page__scroll flex-1 space-y-5 px-5 py-5">
        <div>
          <h2 className="break-words text-base font-medium leading-6 text-[var(--sp-text)]">{task.name}</h2>
          <p className="mt-1.5 break-words text-[13px] leading-5 text-[var(--sp-text-secondary)]">{task.objective}</p>
        </div>

        <SettingsCard>
          <DetailRow label={t('browser:approval.target')} value={task.url} testId="browser-detail-target" />
          <DetailRow label={t('browser:approval.domains')} value={task.allowedDomains.join(', ') || t('cron:workbench.notSet')} testId="browser-detail-domains" />
          <DetailRow label={t('browser:tasks.profile')} value={task.profile} testId="browser-detail-profile" />
          <DetailRow label={t('browser:approval.mode')} value={t(`browser:modes.${task.mode}`)} testId="browser-detail-mode" />
          <DetailRow label={t('browser:approval.scope')} value={task.permissionScope.map((scope) => t(`browser:permissionScope.${scope}`)).join(', ')} testId="browser-detail-scope" />
          <DetailRow label={t('browser:approval.success')} value={successCriterion} testId="browser-detail-success" />
          <DetailRow label={t('cron:scheduled.updatedAt')} value={new Date(task.updatedAt).toLocaleString()} />
        </SettingsCard>

        <section>
          <h3 className="mb-2 px-0.5 text-xs font-medium text-[var(--sp-text-secondary)]">{t('browser:tasks.steps')}</h3>
          <SettingsCard>
            <ol className="sp-card-list" data-testid="browser-detail-steps">
              {task.steps.map((step, index) => (
                <li key={step.id} className="grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-start gap-2.5 px-4 py-2.5 text-[13px]">
                  <span className="font-mono text-xs text-[var(--sp-text-placeholder)]">{index + 1}</span>
                  <span className="min-w-0">
                    <span className="block text-[var(--sp-text)]">{t(`browser:stepActions.${step.action}`)}</span>
                    <span className="block truncate font-mono text-xs text-[var(--sp-text-secondary)]">{step.url ?? step.selector}</span>
                    {step.error ? <span className="mt-1 block text-xs text-red-600 dark:text-red-400">{step.error}</span> : null}
                  </span>
                  <span className={cn(
                    'text-xs',
                    step.status === 'passed'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : step.status === 'failed'
                        ? 'text-red-600 dark:text-red-400'
                        : step.status === 'running'
                          ? 'text-blue-600 dark:text-blue-400'
                          : 'text-[var(--sp-text-secondary)]',
                  )}>
                    {t(`browser:stepStatus.${step.status}`)}
                  </span>
                </li>
              ))}
            </ol>
          </SettingsCard>
        </section>

        {task.verification ? (
          <section className="rounded-[var(--sp-radius-row)] border border-[var(--sp-hairline)] bg-[var(--sp-fill-3)] px-3.5 py-2.5" data-testid="browser-detail-verification">
            <h3 className="text-[13px] font-medium text-[var(--sp-text)]">{t(`browser:verification.${task.verification.status}`)}</h3>
            <p className="mt-0.5 font-mono text-[11px] text-[var(--sp-text-placeholder)]">{task.verification.reasonCode}</p>
            <p className="mt-1 break-words text-xs leading-5 text-[var(--sp-text-secondary)]">{task.verification.message}</p>
          </section>
        ) : null}

        {task.statusExplain || task.error ? (
          <p className="break-words text-xs text-red-600 dark:text-red-400" data-testid="browser-detail-error">
            {task.statusExplain || task.error} {task.errorCode ? `[${task.errorCode}]` : ''}
          </p>
        ) : null}
      </div>

      {item.actions.length > 0 ? (
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--sp-hairline)] px-4 py-3">
          {actions.has('reject') ? (
            <SettingsButton disabled={busy} onClick={() => onAction('reject')}>
              <X className="mr-1.5" aria-hidden="true" />
              {t('browser:actions.reject')}
            </SettingsButton>
          ) : null}
          {actions.has('cancel') ? (
            <SettingsButton disabled={busy} onClick={() => onAction('cancel')}>
              <CircleStop className="mr-1.5" aria-hidden="true" />
              {t('browser:actions.cancel')}
            </SettingsButton>
          ) : null}
          {actions.has('retry') ? (
            <SettingsButton variant="primary" disabled={busy} onClick={() => onAction('retry')}>
              <RefreshCw className="mr-1.5" aria-hidden="true" />
              {t('browser:actions.retry')}
            </SettingsButton>
          ) : null}
          {actions.has('approve-and-run') ? (
            <SettingsButton variant="primary" disabled={busy} onClick={() => onAction('approve-and-run')} testId="browser-detail-approve">
              <Check className="mr-1.5" aria-hidden="true" />
              {t('browser:actions.approve')}
            </SettingsButton>
          ) : null}
        </div>
      ) : null}
    </aside>
  );
}
