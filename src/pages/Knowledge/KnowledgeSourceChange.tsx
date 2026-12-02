import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { hostApi, type KnowledgeDraft, type KnowledgeInboxItem } from '@/lib/host-api';
import { cn } from '@/lib/utils';
import { DETAIL_LABEL_CLASS, KnowledgeDetailSection } from './components/KnowledgeDetailSection';

/** One side of the before / after comparison: a gray label and the text under a left hairline. */
function ChangeText({ label, muted, children }: { label: string; muted?: boolean; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className={cn(DETAIL_LABEL_CLASS, 'mb-1.5')}>{label}</div>
      <pre className={cn(
        'knowledge-scroll max-h-48 overflow-auto whitespace-pre-wrap break-words border-l border-[var(--color-border)] pl-3 font-mono text-2xs leading-5',
        muted ? 'text-muted-foreground' : 'text-foreground/85',
      )}
      >
        {children}
      </pre>
    </div>
  );
}

export function KnowledgeSourceChange({ item, drafts, onOpenDraft }: {
  item: KnowledgeInboxItem;
  drafts: KnowledgeDraft[];
  onOpenDraft: (id: string) => void;
}) {
  const { t } = useTranslation('knowledge');
  const [previous, setPrevious] = useState<KnowledgeInboxItem | null>();
  const meta = item.metadata;
  const sourceId = meta?.sourceId;
  const transition = meta?.sourceTransition;
  useEffect(() => {
    let active = true;
    if (transition === 'updated' && typeof sourceId === 'string' && typeof meta?.previousDigest === 'string') {
      void hostApi.knowledge.listInboxItems({ status: 'all', workspaceId: item.workspaceId, limit: 100 }).then(result => {
        if (active) setPrevious(result.success ? result.items.find(other => other.metadata?.sourceId === sourceId &&
          other.metadata?.sourceDigest === meta.previousDigest && other.workspaceId === item.workspaceId) ?? null : null);
      }).catch(() => { if (active) setPrevious(null); });
    }
    return () => { active = false; };
  }, [sourceId, transition, meta?.previousDigest, item.workspaceId]);
  if (!transition || typeof sourceId !== 'string') return null;
  const related = drafts.filter(draft => draft.sourceIds.includes(sourceId) || draft.sourceRefs.some(ref => ref.id === sourceId ||
    (ref.path && ref.path === meta?.sourcePath)));
  return (
    <KnowledgeDetailSection divided title={t('libraryFlow.transition.' + transition)} data-testid="knowledge-change-detail">
      <p className="-mt-1 break-all font-mono text-2xs text-muted-foreground">{String(meta?.sourcePath || item.sourceRefs[0]?.path || sourceId)}</p>
      {transition === 'updated' ? (
        <div className="mt-4 grid gap-5 md:grid-cols-2">
          <ChangeText label={t('libraryFlow.before')} muted={!previous?.body}>
            {previous?.body ?? t(previous === undefined && meta?.previousDigest ? 'libraryFlow.loading' : 'libraryFlow.snapshotMissing')}
          </ChangeText>
          <ChangeText label={t('libraryFlow.after')}>{item.body}</ChangeText>
        </div>
      ) : null}
      {related.length > 0 ? (
        <div className="mt-5 grid justify-items-start gap-1">
          <div className={DETAIL_LABEL_CLASS}>{t('libraryFlow.related')}</div>
          {related.map(draft => (
            <button
              key={draft.id}
              type="button"
              className="text-left text-meta text-foreground underline decoration-foreground/25 underline-offset-4 transition-colors hover:decoration-foreground/70 motion-reduce:transition-none"
              onClick={() => onOpenDraft(draft.id)}
            >
              {draft.title}
            </button>
          ))}
        </div>
      ) : null}
    </KnowledgeDetailSection>
  );
}
