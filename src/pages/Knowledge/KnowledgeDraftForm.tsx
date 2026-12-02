import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import type { KnowledgeDraftType } from '@/lib/host-api';
import { cn } from '@/lib/utils';
import { DETAIL_GHOST_CLASS, DETAIL_LABEL_CLASS, DETAIL_PRIMARY_CLASS, KnowledgeDetailLayout } from './components/KnowledgeDetailLayout';
import { KnowledgeTextMenu } from './components/KnowledgeTextMenu';
import { KNOWLEDGE_TYPES } from './knowledge-model';
import { useKnowledgeWorkspace } from './use-knowledge-workspace';

const FIELD_CLASS = 'h-9 rounded-[var(--radius-md)] border-0 bg-foreground/[0.045] px-3 text-meta shadow-none placeholder:text-muted-foreground/65 focus-visible:bg-surface-modal focus-visible:ring-1 focus-visible:ring-foreground/20 focus-visible:ring-offset-0';
const DRAFT_STATUSES = ['draft', 'steward_reviewed', 'approved'] as const;

/** Draft form opened by "Add to drafts" in the editor: one quiet column at the editor's width. */
export function KnowledgeDraftForm() {
  const {
    t, running, draftTitle, setDraftTitle, draftBody, setDraftBody, draftSources, setDraftSources,
    draftType, setDraftType, draftTags, setDraftTags, draftCounts, applyDraft, askSteward, busy,
  } = useKnowledgeWorkspace();
  const ready = Boolean(draftTitle.trim() && draftBody.trim());

  return (
    <KnowledgeDetailLayout
      title={draftTitle.trim() || t('draft.newDraft')}
      meta={DRAFT_STATUSES.map((status) => `${t(`draft.status.${status}`)} ${draftCounts[status] ?? 0}`)}
      metaTestId="knowledge-draft-counts"
      primary={(
        <Button type="button" className={DETAIL_PRIMARY_CLASS} onClick={() => void applyDraft()} disabled={busy || !ready || !draftSources.trim()} data-testid="knowledge-draft-apply">
          {running === 'createDraft' ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin motion-reduce:animate-none" /> : null}
          {t('draft.create')}
        </Button>
      )}
      secondary={(
        <Button type="button" variant="ghost" className={DETAIL_GHOST_CLASS} onClick={() => void askSteward(null)} disabled={busy || !ready} data-testid="knowledge-draft-ask-steward">
          {t('draft.askSteward')}
        </Button>
      )}
      data-testid="knowledge-draft-inbox"
    >
      <form className="grid gap-5" onSubmit={(event) => event.preventDefault()}>
        <label className="grid gap-1.5">
          <span className={DETAIL_LABEL_CLASS}>{t('draft.titleLabel')}</span>
          <Input value={draftTitle} onChange={(event) => setDraftTitle(event.target.value)} className={FIELD_CLASS} data-testid="knowledge-draft-title" />
        </label>
        <div className="grid gap-1.5">
          <span className={DETAIL_LABEL_CLASS}>{t('draft.typeLabel')}</span>
          <KnowledgeTextMenu<KnowledgeDraftType>
            value={draftType}
            onChange={setDraftType}
            aria-label={t('draft.typeLabel')}
            className="-ml-1.5 w-fit"
            options={KNOWLEDGE_TYPES.map((type) => ({ value: type, label: t(`types.${type}`), 'data-testid': `knowledge-draft-type-${type}` }))}
            data-testid="knowledge-draft-type"
          />
        </div>
        <label className="grid gap-1.5">
          <span className={DETAIL_LABEL_CLASS}>{t('draft.sourcesLabel')}</span>
          <Textarea value={draftSources} onChange={(event) => setDraftSources(event.target.value)} rows={3} className={cn(FIELD_CLASS, 'h-auto min-h-0 py-2 font-mono text-xs leading-5')} data-testid="knowledge-draft-sources" />
        </label>
        <label className="grid gap-1.5">
          <span className={DETAIL_LABEL_CLASS}>{t('draft.tagsLabel')}</span>
          <Input value={draftTags} onChange={(event) => setDraftTags(event.target.value)} className={FIELD_CLASS} data-testid="knowledge-draft-tags" />
        </label>
        <label className="grid gap-1.5">
          <span className={DETAIL_LABEL_CLASS}>{t('draft.bodyLabel')}</span>
          <Textarea value={draftBody} onChange={(event) => setDraftBody(event.target.value)} rows={14} className={cn(FIELD_CLASS, 'h-auto py-3 font-mono text-[14px] leading-[26px]')} data-testid="knowledge-draft-body" />
        </label>
      </form>
    </KnowledgeDetailLayout>
  );
}
