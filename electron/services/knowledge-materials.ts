import { createHash } from 'node:crypto';
import type { KnowledgeDraftType, KnowledgeMaterialRequest, KnowledgeMaterialPreview, KnowledgeSourceRef } from '../../shared/host-api/contract';
import type { CitationV2, FactTableV1 } from '../../shared/knowledge/answer';

const formats: Record<KnowledgeMaterialRequest['format'], KnowledgeDraftType> = {
  inbox: 'source-note', faq: 'synthesis', checklist: 'procedure', 'decision-memo': 'decision',
  'troubleshooting-recipe': 'troubleshooting',
};

export function materialDigest(text: string): string {
  return 'sha256:' + createHash('sha256').update(text, 'utf8').digest('hex');
}

type SelectedSource = {
  id: string;
  title: string;
  version: string;
  text: string;
  refs: KnowledgeSourceRef[];
  coverage: KnowledgeMaterialPreview['coverage'];
};

async function readTable(name: string, table: FactTableV1, readCitation: (citation: CitationV2) => Promise<KnowledgeSourceRef>): Promise<SelectedSource> {
  if (table?.schema !== 'FactTable/v1' || table.coverage?.temporarySelection || !Array.isArray(table.cells)
    || !table.cells.length || table.cells.length > 256 || !Array.isArray(table.requestedFields)
    || ![table.coverage.readCount, table.coverage.enumeratedCount, table.coverage.truncatedCount].every(n => Number.isSafeInteger(n) && n >= 0)
    || table.coverage.readCount > table.coverage.enumeratedCount) throw Error('Invalid field table or coverage');
  const refs = new Map<string, KnowledgeSourceRef>();
  const lines: string[] = [];
  for (const cell of table.cells) {
    if (cell?.schema !== 'FactTableCell/v1' || typeof cell.field !== 'string' || !table.requestedFields.includes(cell.field)
      || !Array.isArray(cell.citations) || cell.values !== undefined && !Array.isArray(cell.values)) throw Error('Invalid field table cell');
    const entries = cell.values?.length ? cell.values : [cell];
    for (const value of entries) {
      const text = value.rawValue ?? value.normalizedValue;
      if (!Array.isArray(value.citations) || (text != null && (!value.citations.length || typeof text !== 'string'))) throw Error('Field value needs a source citation');
      const evidence: string[] = [];
      for (const citation of value.citations) {
        const key = JSON.stringify(citation);
        let ref = refs.get(key);
        if (!ref) {
          ref = await readCitation(citation);
          refs.set(key, ref);
        }
        evidence.push(ref.id + ' @' + ref.revision + ' — ' + citation.quote);
      }
      lines.push([cell.field, value.subject, value.condition, text ?? cell.missingReason ?? cell.status,
        value.unit, value.normalizedValue !== text ? value.normalizedValue : undefined, value.normalizedUnit,
        value.conversionNote, ...evidence].filter(part => part != null && part !== '').join(' · '));
    }
  }
  const version = materialDigest(JSON.stringify(table));
  return { id: name, title: name, version, text: lines.join('\n'), refs: [...refs.values()],
    coverage: { read: table.coverage.readCount, total: table.coverage.enumeratedCount, truncated: table.coverage.truncatedCount } };
}

export async function prepareSelectedMaterial(
  request: KnowledgeMaterialRequest,
  readCapture: (id: string, updatedAt: string) => Promise<SelectedSource>,
  readCitation: (citation: CitationV2) => Promise<KnowledgeSourceRef>,
) {
  const { selection, format, target } = request;
  if (!request.workspaceId?.trim() || !selection || !Object.hasOwn(formats, format)) throw Error('Invalid selected material');
  if (target && (format === 'inbox' || !target.draftId || !target.delegationId?.trim() || !target.principalId?.trim()
    || !Number.isSafeInteger(target.revision) || target.revision < 1)) throw Error('An existing draft needs a revision and an edit delegation');
  let source: SelectedSource;
  if (selection.kind === 'capture') {
    source = await readCapture(selection.id, selection.updatedAt);
  } else {
    if (!selection.name?.trim() || selection.name.length > 255 || /[/\\\0]/u.test(selection.name)) throw Error('A single material name is required');
    if (selection.kind === 'field-table') {
      if (Buffer.byteLength(JSON.stringify(selection.table) ?? '') > 2 * 1024 * 1024) throw Error('Field table exceeds 2 MiB');
      source = await readTable(selection.name, selection.table, readCitation);
    } else {
      if (selection.kind !== 'attachment' || typeof selection.text !== 'string' || !selection.text.trim() || selection.text.includes('\0')
        || Buffer.byteLength(selection.text) > 2 * 1024 * 1024) throw Error('Select a nonempty UTF-8 text file of at most 2 MiB');
      source = { id: selection.name, title: selection.name, version: materialDigest(selection.text), text: selection.text, refs: [],
        coverage: { read: 1, total: 1, truncated: 0 } };
    }
  }
  const paragraphs = source.text.split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
  let body = source.text;
  if (format === 'checklist' || format === 'troubleshooting-recipe') body = paragraphs.map(line => '- [ ] ' + line).join('\n');
  if (format === 'faq') body = '## ' + source.title + '\n\n' + source.text;
  const digest = materialDigest(JSON.stringify([request.workspaceId, selection.kind, source, format,
    target ? [target.draftId, target.revision, target.principalId, target.delegationId] : null]));
  const preview: KnowledgeMaterialPreview = { title: source.title, body, sourceRefs: source.refs, digest, coverage: source.coverage,
    sourceId: source.id, sourceVersion: source.version };
  return { preview, type: formats[format], original: selection.kind === 'field-table' ? selection.table : source.text };
}
