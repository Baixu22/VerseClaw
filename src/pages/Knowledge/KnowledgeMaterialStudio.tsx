import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { FactTableV1 } from '@shared/knowledge/answer';
import type { KnowledgeDelegation, KnowledgeDraft, KnowledgeInboxItem, KnowledgeMaterialRequest, KnowledgeMaterialPreview, KnowledgeMaterialSelection, KnowledgeMaterialSaveResult } from '@shared/host-api/contract';
import { Button } from '@/components/ui/button';
import { hostApi } from '@/lib/host-api';
import { errorMessageFrom } from '@/lib/user-error';

type Props = {
  workspaceId: string;
  captures: KnowledgeInboxItem[];
  drafts: KnowledgeDraft[];
  delegations: KnowledgeDelegation[];
  onSaved: () => Promise<void>;
  onOpen: (kind: 'inbox' | 'draft', id: string) => void;
};

export function KnowledgeMaterialStudio({ workspaceId, captures, drafts, delegations, onSaved, onOpen }: Props) {
  const { t } = useTranslation('knowledge');
  const [selection, setSelection] = useState<KnowledgeMaterialSelection | null>(null);
  const [format, setFormat] = useState<KnowledgeMaterialRequest['format']>('inbox');
  const [grantId, setGrantId] = useState('');
  const [preview, setPreview] = useState<{ request: KnowledgeMaterialRequest; value: KnowledgeMaterialPreview } | null>(null);
  const [receipt, setReceipt] = useState<KnowledgeMaterialSaveResult | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const serial = useRef(0);
  const grants = delegations.filter(grant => grant.workspaceId === workspaceId && grant.action === 'draft.update'
    && grant.principalId && !grant.revokedAt && Date.parse(grant.expiresAt) > Date.now()
    && drafts.some(d => d.workspaceId === workspaceId && 'draft:' + d.id === grant.objectId && d.status !== 'applied'));
  function reset() {
    serial.current++;
    setPreview(null);
    setReceipt(null);
    setError('');
    setBusy(false);
  }
  async function chooseFile(file?: File) {
    reset();
    setSelection(null);
    if (!file) return;
    const ticket = serial.current;
    try {
      if (file.size > 2 * 1024 * 1024) throw Error(t('material.fileSize'));
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      if (ticket !== serial.current) return;
      if (text.includes('\0') || !text.trim()) throw Error(t('material.fileText'));
      let table: FactTableV1 | undefined;
      if (file.name.toLowerCase().endsWith('.json')) {
        const parsed = JSON.parse(text);
        if (parsed?.schema === 'FactTable/v1') table = parsed;
      }
      setSelection(table ? { kind: 'field-table', name: file.name, table } : { kind: 'attachment', name: file.name, text });
    } catch (err) { if (ticket === serial.current) setError(errorMessageFrom(err)); }
  }
  async function run(save: boolean) {
    if (!selection || busy) return;
    setBusy(true);
    setError('');
    const ticket = serial.current;
    try {
      if (save && preview) {
        const res = await hostApi.knowledge.saveSelectedMaterial({ ...preview.request, previewDigest: preview.value.digest });
        if (!res.success || !res.id) throw Error(res.error || t('errors.action'));
        if (ticket !== serial.current) return;
        setReceipt(res);
        await onSaved();
      } else {
        const grant = grants.find(g => g.id === grantId);
        const draft = grant && drafts.find(d => 'draft:' + d.id === grant.objectId);
        if (grantId && (!grant || !draft)) throw Error(t('material.grantChanged'));
        const request: KnowledgeMaterialRequest = { selection, workspaceId, format,
          ...(grant && draft ? { target: { draftId: draft.id, revision: draft.revision ?? 1,
            delegationId: grant.id, principalId: grant.principalId! } } : {}) };
        const res = await hostApi.knowledge.previewSelectedMaterial(request);
        if (!res.success || !res.preview) throw Error(res.error || t('errors.action'));
        if (ticket === serial.current) setPreview({ request, value: res.preview });
      }
    } catch (err) { if (ticket === serial.current) setError(errorMessageFrom(err)); }
    finally { if (ticket === serial.current) setBusy(false); }
  }
  const control = 'block w-full rounded-md border border-border bg-surface-input px-2 py-1.5 text-xs';
  return <section className="space-y-3 border-t border-border/60 pt-4" data-testid="knowledge-material-studio">
    <h3 className="text-sm font-semibold">{t('material.heading')}</h3>
    <label className="block space-y-1 text-xs">{t('material.file')}
      <input className={control} type="file" accept="text/*,.md,.csv,.tsv,.json,.log,.yaml,.yml" disabled={busy}
        data-testid="material-file" onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; void chooseFile(file); }} />
    </label>
    {captures.some(row => row.workspaceId === workspaceId) && <label className="block space-y-1 text-xs">{t('material.capture')}
      <select className={control} disabled={busy} value={selection?.kind === 'capture' ? selection.id : ''} onChange={e => {
        reset();
        const row = captures.find(item => item.id === e.target.value && item.workspaceId === workspaceId);
        setSelection(row ? { kind: 'capture', id: row.id, updatedAt: row.updatedAt } : null);
      }}><option value="">{t('material.choose')}</option>{captures.filter(row => row.workspaceId === workspaceId).map(row =>
        <option key={row.id} value={row.id}>{row.title}</option>)}</select>
    </label>}
    {selection && <div className="space-y-2">
      <p className="break-all text-xs">{selection.kind === 'capture' ? captures.find(row => row.id === selection.id)?.title : selection.name}</p>
      <label className="block space-y-1 text-xs">{t('material.format')}
        <select className={control} value={format} disabled={busy} data-testid="material-format" onChange={e => {
          reset(); setFormat(e.target.value as KnowledgeMaterialRequest['format']); setGrantId('');
        }}>{(['inbox','faq','checklist','decision-memo','troubleshooting-recipe'] as const).map(f =>
          <option key={f} value={f}>{t('material.' + f)}</option>)}</select>
      </label>
      {format !== 'inbox' && grants.length > 0 && <label className="block space-y-1 text-xs">{t('material.destination')}
        <select className={control} disabled={busy} value={grantId} onChange={e => { reset(); setGrantId(e.target.value); }}>
          <option value="">{t('material.newDraft')}</option>{grants.map(g =>
            <option key={g.id} value={g.id}>{drafts.find(d => 'draft:' + d.id === g.objectId)?.title} · {g.principalId}</option>)}
        </select>
      </label>}
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(false)} data-testid="material-preview">{t('material.preview')}</Button>
    </div>}
    {preview && <div className="space-y-2 rounded-md bg-surface-input p-2 text-xs">
      <p>{t('material.coverage', { read: preview.value.coverage.read, total: preview.value.coverage.total, truncated: preview.value.coverage.truncated })}</p>
      <p className="break-all font-mono">{preview.value.sourceId} · {preview.value.sourceVersion}</p>
      <pre className="max-h-48 overflow-auto whitespace-pre-wrap" data-testid="material-body">{preview.value.body}</pre>
      <Button size="sm" disabled={busy || !!receipt} onClick={() => void run(true)} data-testid="material-save">{t('material.save')}</Button>
    </div>}
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    {receipt && <p role="status" data-testid="material-receipt" className="break-all text-xs">
      {t(receipt.replayed ? 'material.replayed' : 'material.saved', { id: receipt.id, revision: receipt.revision })}
      {receipt.id && receipt.kind && <Button size="sm" variant="link" onClick={() => onOpen(receipt.kind!, receipt.id!)} data-testid="material-open">{t('material.open')}</Button>}
    </p>}
  </section>;
}
