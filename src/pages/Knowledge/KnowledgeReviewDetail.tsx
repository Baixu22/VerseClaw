import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { History, Loader2, Wrench, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { stripTitleHeading } from '@/lib/knowledge-review-items';
import { asRecord } from './knowledge-view-utils';
import { KnowledgeChip } from './components/KnowledgeChip';
import {
  DETAIL_GHOST_CLASS, DETAIL_PRIMARY_CLASS, KnowledgeDetailLayout, KnowledgeDetailNotice, KnowledgeDetailSection,
} from './components/KnowledgeDetailLayout';
import { afterMenuClose, useDetailTimeFormatter } from './components/knowledge-detail-utils';
import type { KnowledgeOverflowMenuItem } from './components/KnowledgeOverflowMenu';
import { KnowledgePropertyList, type KnowledgePropertyItem } from './components/KnowledgePropertyList';
import { useKnowledgeWorkspace } from './use-knowledge-workspace';

/**
 * Draft review, opened from the review queue. One primary at a time: prepare the proposal,
 * then approve and apply it. The page lifecycle form lives in a sheet (`KnowledgeLifecycleSheet`).
 */
export function KnowledgeReviewDetail({ onOpenLifecycle }: { onOpenLifecycle: () => void }) {
  const {
    t, running, drafts, stewardReview, stewardConfig, setShowStewardConfig, selectedDraft: draft,
    selectedProposal: proposal, openReviewItem, selectedBundle, askSteward, prepareDraftProposal, reviewAndApply,
    rejectDraft, busy,
  } = useKnowledgeWorkspace();
  const formatTime = useDetailTimeFormatter();
  const canApply = Boolean(selectedBundle && draft && proposal && proposal.draftId === draft.id);
  const stewardQueue = drafts.filter((entry) => entry.status === 'steward_reviewed');
  const title = draft?.title ?? (proposal ? proposal.reason || proposal.id : t('review.emptyTitle'));
  const diff = proposal?.diff?.trim() ?? '';
  const showDiff = Boolean(diff) && diff !== (draft?.body ?? '').trim();
  const material = asRecord(draft?.metadata?.material);

  let primary;
  if (proposal) {
    primary = (
      <Button type="button" className={DETAIL_PRIMARY_CLASS} onClick={() => void reviewAndApply()} disabled={busy || !canApply} data-testid="knowledge-review-apply">
        {running === 'applyReviewedChange' ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin motion-reduce:animate-none" /> : null}
        {t('review.approveAndApply')}
      </Button>
    );
  } else if (draft) {
    primary = (
      <Button type="button" className={DETAIL_PRIMARY_CLASS} onClick={() => void prepareDraftProposal()} disabled={busy} data-testid="knowledge-review-prepare">
        {t('review.prepareProposal')}
      </Button>
    );
  } else {
    primary = (
      <Button type="button" className={DETAIL_PRIMARY_CLASS} onClick={onOpenLifecycle} data-testid="knowledge-lifecycle-open">
        {t('review.lifecycleOpen')}
      </Button>
    );
  }

  const overflow: KnowledgeOverflowMenuItem[] = [
    ...(draft ? [{ key: 'reject', label: t('review.reject'), icon: X, onSelect: () => void rejectDraft(), disabled: busy, destructive: true, 'data-testid': 'knowledge-review-reject' }] : []),
    { key: 'steward', label: t('review.steward.configure'), icon: Wrench, onSelect: afterMenuClose(() => setShowStewardConfig(true)), 'data-testid': 'knowledge-steward-configure' },
    ...(draft || proposal ? [{ key: 'lifecycle', label: t('review.lifecycleOpen'), icon: History, onSelect: afterMenuClose(onOpenLifecycle), 'data-testid': 'knowledge-lifecycle-open' }] : []),
  ];

  const properties: KnowledgePropertyItem[] = [
    ...(draft ? [{ key: 'type', label: t('draft.typeLabel'), value: t(`types.${draft.type}`) }] : []),
    ...(draft || proposal ? [{
      key: 'proposal',
      label: t('review.proposalLabel'),
      value: proposal ? `${t(`review.proposalStatus.${proposal.status}`)} · ${t(`lifecycle.operation.${proposal.operation}`, { defaultValue: proposal.operation })}` : t('review.proposalStatus.none'),
    }] : []),
    ...((proposal?.targetPageIds ?? []).length > 0 ? [{
      key: 'targets', label: t('review.targetsLabel'), value: <span className="break-all font-mono text-xs">{(proposal?.targetPageIds ?? []).join(', ')}</span>,
    }] : []),
    ...(proposal?.expectedRevision !== undefined ? [{
      key: 'revision', label: t('lifecycle.expectedRevision'), value: <span className="font-mono text-xs">{proposal.expectedRevision}</span>, 'data-testid': 'knowledge-lifecycle-expected-revision',
    }, {
      key: 'idempotency', label: t('lifecycle.idempotencyKey'), value: <span className="break-all font-mono text-xs">{proposal.idempotencyKey ?? '-'}</span>,
    }] : []),
    ...(draft && (draft.sourceRefs.length > 0 || draft.sourceIds.length > 0) ? [{
      key: 'sources',
      label: t('inbox.sources'),
      value: (
        <span className="grid gap-0.5">
          {(draft.sourceRefs.length > 0 ? draft.sourceRefs.map((ref) => ref.label ?? ref.path ?? ref.id) : draft.sourceIds).map((source) => (
            <span key={source} className="break-all">{source}</span>
          ))}
        </span>
      ),
    }] : []),
    ...(draft && draft.tags.length > 0 ? [{ key: 'tags', label: t('draft.tagsLabel'), value: draft.tags.join(', ') }] : []),
    ...(draft || proposal ? [{ key: 'updated', label: t('detail.updated'), value: formatTime(draft?.updatedAt ?? proposal?.updatedAt) }] : []),
  ];

  return (
    <KnowledgeDetailLayout
      title={title}
      meta={[
        draft ? t('reviewQueue.kinds.draft') : proposal ? t('reviewQueue.kinds.proposal') : null,
        draft ? t(`draft.status.${draft.status}`) : null,
        draft || proposal ? (
          <KnowledgeChip key="proposal" tone={proposal?.status === 'proposed' ? 'warning' : 'neutral'} className="text-meta">
            {t(`review.proposalStatus.${proposal?.status ?? 'none'}`)}
          </KnowledgeChip>
        ) : null,
      ]}
      primary={primary}
      secondary={draft ? (
        <Button type="button" variant="ghost" className={DETAIL_GHOST_CLASS} onClick={() => void askSteward(draft)} disabled={busy} data-testid="knowledge-steward-review">
          {running === 'stewardReview' ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin motion-reduce:animate-none" /> : null}
          {t('draft.askSteward')}
        </Button>
      ) : null}
      overflow={overflow}
      isCurrentItem={(item) => (item.kind === 'draft' && item.id === draft?.id) || (item.kind === 'proposal' && item.id === proposal?.id)}
      data-testid="knowledge-review"
      aside={draft || proposal ? (
        <>
          <KnowledgePropertyList layout="stacked" items={properties} className="grid-cols-2 gap-x-8 sm:grid-cols-3 xl:grid-cols-1" />
          <KnowledgeDetailNotice>{t('review.confirmationBoundary')}</KnowledgeDetailNotice>
        </>
      ) : null}
    >
      {draft ? (
        <div className="knowledge-prose prose max-w-none break-words" data-testid="knowledge-review-body">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{stripTitleHeading(draft.body, draft.title)}</ReactMarkdown>
        </div>
      ) : proposal ? (
        <p className="text-meta leading-6 text-foreground/80">{proposal.reason}</p>
      ) : (
        <p className="text-meta text-muted-foreground">{t('review.emptyHint')}</p>
      )}
      {material ? (
        <details className="text-xs" data-testid="material-original">
          <summary className="cursor-pointer">{t('material.original')}</summary>
          <p className="break-all font-mono">{String(material.sourceId)} · {String(material.sourceVersion)}</p>
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap">
            {typeof material.original === 'string' ? material.original : JSON.stringify(material.original, null, 2)}
          </pre>
        </details>
      ) : null}
      {showDiff ? (
        <KnowledgeDetailSection divided title={t('review.diffTitle')} data-testid="knowledge-review-diff">
          <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words font-mono text-xs leading-5 text-foreground/80">{diff}</pre>
        </KnowledgeDetailSection>
      ) : null}
      {draft ? (
        <KnowledgeDetailSection
          divided={!showDiff}
          title={t('review.steward.section')}
          facts={stewardReview ? <span>{t('review.steward.classifiedAs', { type: t(`types.${stewardReview.type}`) })}</span> : null}
          data-testid="knowledge-steward-review-result"
        >
          {stewardReview ? (
            <div className="grid gap-2 text-meta leading-6 text-foreground/80">
              {stewardConfig?.activeRole ? (
                <p className="text-muted-foreground">
                  {t('review.steward.variant')}: <span className="text-foreground/80">{stewardConfig.activeRole.displayName ?? stewardConfig.activeRole.roleId}</span>
                  {' · '}{stewardConfig.activeRole.classification === 'semantic' ? t('review.steward.semantic') : t('review.steward.heuristic')}
                </p>
              ) : null}
              {stewardReview.warnings.map((warning, index) => <KnowledgeDetailNotice key={index} tone="warning">{warning}</KnowledgeDetailNotice>)}
              {stewardReview.notes ? <p className="whitespace-pre-wrap">{stewardReview.notes}</p> : null}
            </div>
          ) : (
            <p className="text-meta text-muted-foreground">{t('review.steward.noReview')}</p>
          )}
        </KnowledgeDetailSection>
      ) : null}
      <KnowledgeDetailSection divided={!draft && !showDiff} title={t('review.steward.queue')} data-testid="knowledge-steward-queue">
        {stewardQueue.length > 0 ? (
          <ul className="-mx-2 grid">
            {stewardQueue.map((entry) => (
              <li key={entry.id}>
                <button
                  type="button"
                  className="flex h-8 w-full items-center justify-between gap-3 rounded-[var(--radius-sm)] px-2 text-left text-meta transition-colors duration-150 hover:bg-foreground/[0.04] motion-reduce:transition-none"
                  onClick={() => openReviewItem({ kind: 'draft', id: entry.id })}
                  aria-current={entry.id === draft?.id ? 'true' : undefined}
                >
                  <span className="min-w-0 truncate text-foreground/85">{entry.title}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{t(`types.${entry.type}`)}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-meta text-muted-foreground">{t('review.steward.queueEmpty')}</p>
        )}
      </KnowledgeDetailSection>
    </KnowledgeDetailLayout>
  );
}
