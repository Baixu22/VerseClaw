import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { stripTitleHeading } from '@/lib/knowledge-review-items';
import { cn } from '@/lib/utils';
import { KnowledgeChip } from './components/KnowledgeChip';
import { KnowledgeDetailLayout, KnowledgeDetailNotice, KnowledgeDetailSection, DETAIL_GHOST_CLASS, DETAIL_PRIMARY_CLASS, DETAIL_LABEL_CLASS } from './components/KnowledgeDetailLayout';
import { useDetailTimeFormatter } from './components/knowledge-detail-utils';
import { KnowledgePropertyList, type KnowledgePropertyItem } from './components/KnowledgePropertyList';
import { KnowledgeSourceChange } from './KnowledgeSourceChange';
import {
  INBOX_SCORE_DIMENSIONS,
  inboxEvidenceCount,
  inboxKnownLabel,
  inboxMetadataNumber,
  inboxMetadataString,
  inboxOverallScore,
  inboxReason,
  inboxRecommendation,
  inboxScorePercent,
  inboxSensitivity,
  inboxSourceDisplays,
  inboxSourceKindLabel,
  inboxTokenCost,
  inboxTriage,
} from './knowledge-model';
import { useKnowledgeWorkspace } from './use-knowledge-workspace';

/** Inbox item detail, opened from the review queue. */
export function KnowledgeInboxDetail() {
  const {
    t, running, keReviewQueueEnabled, drafts, selectedInboxItem: item, openReviewItem, promoteInboxItem,
    dismissInboxItem, busy,
  } = useKnowledgeWorkspace();
  const formatTime = useDetailTimeFormatter();
  const keNotice = keReviewQueueEnabled === false ? (
    <KnowledgeDetailNotice tone="warning" data-testid="knowledge-inbox-ke-unavailable">{t('inbox.keUnavailable')}</KnowledgeDetailNotice>
  ) : null;

  if (!item) {
    return (
      <KnowledgeDetailLayout title={t('inbox.noSelection')} meta={[t('reviewQueue.kinds.inbox')]} notices={keNotice} data-testid="knowledge-inbox">
        <p className="text-meta text-muted-foreground">{t('inbox.noSelectionHint')}</p>
      </KnowledgeDetailLayout>
    );
  }

  const triage = inboxTriage(item);
  const reason = inboxReason(item);
  const score = inboxOverallScore(item);
  const warnings = item.warnings ?? [];
  const sensitivity = inboxSensitivity(item);
  const tokenCost = inboxTokenCost(item);
  const sources = inboxSourceDisplays(item);
  const captureKey = inboxMetadataString(item, 'captureKey');
  const tick = inboxMetadataNumber(item, 'tick');
  const known = (namespace: 'status' | 'temporality' | 'outcomes', value: string) => t(inboxKnownLabel(namespace, value) || 'inbox.notAvailable');
  const scoreParts = INBOX_SCORE_DIMENSIONS.map((dimension) => [dimension, inboxScorePercent(item, dimension)] as const);
  const triageDetails = Boolean(triage.duplicateOf || (triage.conflictWith ?? []).length > 0 || (triage.suggestedEdits ?? []).length > 0);

  const properties: KnowledgePropertyItem[] = [
    { key: 'origin', label: t('inbox.originLabel'), value: t(`inbox.kinds.${item.kind}`, { defaultValue: item.kind }) },
    { key: 'type', label: t('draft.typeLabel'), value: t(`types.${item.type}`) },
    { key: 'recommendation', label: t('inbox.recommendationLabel'), value: <span>{t(`inbox.recommendations.${inboxRecommendation(item)}`)}</span> },
    { key: 'evidence', label: t('inbox.evidenceLabel'), value: <span>{t('inbox.evidenceCount', { count: inboxEvidenceCount(item) })}</span> },
    ...(keReviewQueueEnabled === true ? [{
      key: 'sensitivity',
      label: t('inbox.sensitivityTitle'),
      value: (
        <span className={cn(sensitivity === 'secret' && 'text-red-700 dark:text-red-400', sensitivity === 'secret_adjacent' && 'text-yellow-700 dark:text-yellow-400')}>
          {t(`inbox.sensitivity.${sensitivity}`)}
        </span>
      ),
      'data-testid': 'knowledge-inbox-sensitivity',
    }] : []),
    ...(keReviewQueueEnabled === true && tokenCost != null ? [{
      key: 'tokens', label: t('inbox.tokenCostLabel'), value: t('inbox.tokenCost', { tokens: tokenCost }), 'data-testid': 'knowledge-inbox-token-cost',
    }] : []),
    ...(inboxMetadataString(item, 'missionId') ? [{
      key: 'mission', label: t('inbox.missionId'), value: <span className="break-all font-mono text-xs">{inboxMetadataString(item, 'missionId')}</span>,
    }] : []),
    ...(tick != null ? [{ key: 'tick', label: t('inbox.tick'), value: t('inbox.tickValue', { tick }) }] : []),
    ...(inboxMetadataString(item, 'outcome') ? [{ key: 'outcome', label: t('inbox.outcome'), value: known('outcomes', inboxMetadataString(item, 'outcome')) }] : []),
    ...(inboxMetadataString(item, 'temporality') ? [{
      key: 'temporality', label: t('inbox.temporalityLabel'), value: known('temporality', inboxMetadataString(item, 'temporality')),
    }] : []),
    { key: 'updated', label: t('detail.updated'), value: formatTime(item.updatedAt) },
  ];

  return (
    <KnowledgeDetailLayout
      title={item.title}
      meta={[
        t('reviewQueue.kinds.inbox'),
        known('status', item.status),
        <KnowledgeChip key="triage" tone={triage.action === 'needs-decision' ? 'warning' : 'neutral'} className="text-meta" data-testid="knowledge-inbox-triage-detail">
          {t(`inbox.triage.actions.${triage.action}`)}
        </KnowledgeChip>,
      ]}
      metaTestId="knowledge-inbox-meta"
      primary={(
        <Button type="button" className={DETAIL_PRIMARY_CLASS} onClick={() => void promoteInboxItem(item)} disabled={busy} data-testid="knowledge-inbox-promote">
          {running === `promoteInbox:${item.id}` ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin motion-reduce:animate-none" /> : null}
          {t('inbox.promote')}
        </Button>
      )}
      secondary={(
        <Button type="button" variant="ghost" className={DETAIL_GHOST_CLASS} onClick={() => void dismissInboxItem(item)} disabled={busy} data-testid="knowledge-inbox-dismiss">
          {t('inbox.dismiss')}
        </Button>
      )}
      isCurrentItem={(entry) => entry.kind === 'inbox' && entry.id === item.id}
      notices={keNotice || warnings.length > 0 ? (
        <>
          {keNotice}
          {warnings.length > 0 ? (
            <div className="grid gap-1" data-testid="knowledge-inbox-warnings">
              {warnings.map((warning) => <KnowledgeDetailNotice key={warning} tone="warning">{warning}</KnowledgeDetailNotice>)}
            </div>
          ) : null}
        </>
      ) : null}
      data-testid="knowledge-inbox"
      rootAttributes={{ 'data-triage': triage.action }}
      aside={(
        <div className="space-y-6" data-testid="knowledge-inbox-context">
          <KnowledgePropertyList layout="stacked" items={properties} className="grid-cols-2 gap-x-8 sm:grid-cols-3 xl:grid-cols-1" />
          {sources.length > 0 ? (
            <div className="grid gap-2" data-testid="knowledge-inbox-sources">
              <div className={DETAIL_LABEL_CLASS}>{t('inbox.sources')}</div>
              {sources.map((ref) => (
                <div key={ref.id} className="min-w-0 text-meta" data-testid="knowledge-inbox-source">
                  <div className="flex min-w-0 items-baseline gap-1.5">
                    <span className="shrink-0 text-muted-foreground">{t(inboxSourceKindLabel(ref.kind))}</span>
                    <span className="min-w-0 truncate text-foreground">{ref.label ?? ref.path ?? ref.id}</span>
                  </div>
                  {ref.path || ref.id ? <div className="mt-0.5 truncate font-mono text-2xs text-muted-foreground">{ref.path ?? ref.id}</div> : null}
                </div>
              ))}
            </div>
          ) : null}
          {captureKey ? (
            <details className="group text-xs" data-testid="knowledge-inbox-audit">
              <summary className="cursor-pointer select-none text-muted-foreground transition-colors hover:text-foreground motion-reduce:transition-none">{t('inbox.auditDetails')}</summary>
              <div className="mt-2 min-w-0 break-all font-mono text-2xs leading-4 text-muted-foreground">
                <span className="font-sans">{t('inbox.captureKey')}: </span>{captureKey}
              </div>
            </details>
          ) : null}
          <KnowledgeDetailNotice data-testid="knowledge-inbox-boundary">{t('inbox.boundary')}</KnowledgeDetailNotice>
        </div>
      )}
    >
      <div className="knowledge-prose prose max-w-none break-words" data-testid="knowledge-inbox-body">
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{stripTitleHeading(item.body, item.title)}</ReactMarkdown>
      </div>
      <KnowledgeDetailSection
        divided
        title={t('inbox.triage.title')}
        facts={(
          <>
            <span>{t('inbox.triage.confidence', { confidence: Math.round(triage.confidence * 100) })}</span>
            {score != null ? <span>{t('inbox.score', { score: Math.round(score * 100) })}</span> : null}
          </>
        )}
        data-testid="knowledge-inbox-recommendation"
      >
        {reason ? <p className="text-meta leading-6 text-foreground/80">{reason}</p> : null}
        {scoreParts.some(([, percent]) => percent != null) ? (
          <p className="mt-2 flex flex-wrap items-center gap-x-1.5 text-meta tabular-nums text-muted-foreground" data-testid="knowledge-inbox-scores">
            {scoreParts.map(([dimension, percent], index) => (
              <span key={dimension} className="inline-flex items-center gap-1.5">
                {index > 0 ? <span aria-hidden="true">·</span> : null}
                <span>{t(`inbox.scoreDimensions.${dimension}`)}</span>
                <span className="text-foreground/85">{percent == null ? t('inbox.notAvailable') : t('inbox.percentValue', { percent })}</span>
              </span>
            ))}
          </p>
        ) : null}
        {triageDetails ? (
          <dl className="mt-3 grid gap-1.5 text-meta" data-testid="knowledge-inbox-triage-details">
            {triage.duplicateOf ? (
              <div className="flex min-w-0 gap-2"><dt className="shrink-0 text-muted-foreground">{t('inbox.triage.duplicateOf')}</dt><dd className="min-w-0 truncate font-mono text-xs leading-5">{triage.duplicateOf}</dd></div>
            ) : null}
            {(triage.conflictWith ?? []).length > 0 ? (
              <div className="flex min-w-0 gap-2"><dt className="shrink-0 text-muted-foreground">{t('inbox.triage.conflictWith')}</dt><dd className="min-w-0 break-all font-mono text-xs leading-5">{(triage.conflictWith ?? []).join(', ')}</dd></div>
            ) : null}
            {(triage.suggestedEdits ?? []).length > 0 ? (
              <div className="grid gap-1">
                <dt className="text-muted-foreground">{t('inbox.triage.suggestedEdits')}</dt>
                <dd><ul className="list-disc space-y-0.5 pl-5 text-foreground/80">{(triage.suggestedEdits ?? []).map((edit) => <li key={edit}>{edit}</li>)}</ul></dd>
              </div>
            ) : null}
          </dl>
        ) : null}
      </KnowledgeDetailSection>
      <KnowledgeSourceChange key={item.id} item={item} drafts={drafts} onOpenDraft={(id) => openReviewItem({ kind: 'draft', id })} />
    </KnowledgeDetailLayout>
  );
}
