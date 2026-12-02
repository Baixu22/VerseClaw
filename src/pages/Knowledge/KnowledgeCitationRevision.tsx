import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight, PencilLine } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { hostApi, type KnowledgeSourceRef } from '@/lib/host-api';
import { errorMessageFrom } from '@/lib/user-error';

/** Quiet disclosure row at the end of the document column for proposing a fix to the cited source. */
export function KnowledgeCitationRevision({ source, workspaceId, onSaved }: {
  source: KnowledgeSourceRef;
  workspaceId?: string;
  onSaved: (id: string) => void;
}) {
  const { t } = useTranslation('knowledge');
  const [change, setChange] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit() {
    if (busy || !change.trim()) return;
    setBusy(true);
    setError('');
    try {
      const result = await hostApi.knowledge.createDraft({ type: 'source-note', createdBy: 'user',
        title: t('libraryFlow.revisionTitle', { title: source.label || source.id }), body: change.trim(),
        sourceRefs: [source], sourceIds: [source.id], workspaceId,
        metadata: { revisionRequest: true, target: source.id, citedRevision: source.sourceRef?.revision } });
      if (!result.success || !result.draft) throw new Error(result.error || t('errors.action'));
      setChange('');
      onSaved(result.draft.id);
    } catch (reason) { setError(errorMessageFrom(reason)); }
    finally { setBusy(false); }
  }
  return <details className="group/revision mt-8 text-xs" data-testid="knowledge-citation-revision">
    <summary className="-ml-1.5 inline-flex h-7 cursor-pointer select-none list-none items-center gap-1.5 rounded-[var(--radius-sm)] px-1.5 text-muted-foreground transition-colors duration-150 hover:bg-foreground/[0.04] hover:text-foreground motion-reduce:transition-none [&::-webkit-details-marker]:hidden">
      <PencilLine className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{t('libraryFlow.revise')}{source.sourceRef?.revision ? ` · ${source.sourceRef.revision}` : ''}</span>
      <ChevronRight className="h-3 w-3 shrink-0 group-open/revision:rotate-90" aria-hidden="true" />
    </summary>
    <form className="mt-2 space-y-2" onSubmit={event => { event.preventDefault(); void submit(); }}>
      <Textarea aria-label={t('libraryFlow.revisionBody')} placeholder={t('libraryFlow.revisionBody')} value={change} onChange={event => setChange(event.target.value)} rows={3}
        className="min-h-16 resize-none rounded-[var(--radius-md)] border border-[var(--color-border)] bg-transparent text-xs shadow-none focus-visible:ring-1 focus-visible:ring-offset-0" />
      {error && <p role="alert" className="text-red-700 dark:text-red-400">{error}</p>}
      <Button type="submit" variant="ghost" size="sm" className="-ml-1 h-7 rounded-[var(--radius-sm)] px-2 text-xs font-[450] text-foreground hover:bg-foreground/[0.04] dark:hover:bg-foreground/[0.04]" disabled={busy || !change.trim()} data-testid="knowledge-submit-revision">{t('libraryFlow.submit')}</Button>
    </form>
  </details>;
}
