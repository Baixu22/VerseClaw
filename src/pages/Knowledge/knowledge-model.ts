import {
  ArrowRight,
  BookOpen,
  FileSearch,
  FileText,
  History,
  Layers,
  Lightbulb,
  Link2,
  ListTodo,
  Puzzle,
  RotateCcw,
  Ruler,
  Search,
} from 'lucide-react';
import type {
  KnowledgeChangeOperation,
  KnowledgeDraftType,
  KnowledgeInboxItem,
  KnowledgeOkfConcept,
  KnowledgeSekbDistillationSuggestion,
  KnowledgeSourceSet,
  KnowledgeStewardTriage,
  KnowledgeStewardTriageAction,
} from '@/lib/host-api';
import { asRecord, getLookup, getTitle, type SearchRow } from './knowledge-view-utils';

export type MarkdownEditorMode = 'edit' | 'preview' | 'split';
export type KnowledgeUtilityPanelKind = 'status' | 'okf' | 'sources' | null;

export type KnowledgeQualityMetricKind =
  | 'stale_cards'
  | 'duplicate_clusters'
  | 'source_gaps'
  | 'unreferenced_pages'
  | 'low_confidence_high_hit_cards'
  | 'high_dismissal_cards';
export type InboxMetadataView = Record<string, unknown> & {
  recommendation?: unknown;
  reason?: unknown;
  score?: unknown;
  evidenceRefs?: unknown;
  missionId?: unknown;
  tick?: unknown;
  outcome?: unknown;
  temporality?: unknown;
  captureKey?: unknown;
  triage?: unknown;
};
export type InboxScoreDimension = 'reusability' | 'uniqueness' | 'confidence';
export type InboxSourceDisplay = KnowledgeInboxItem['sourceRefs'][number];
export type SourceSetRef = KnowledgeSourceSet['sourceRefs'][number];

/**
 * Knowledge surface ladder — three tiers, no ad-hoc alpha.
 *
 * Before this pass the page mixed 10 different translucent surface values
 * (`bg-background/40|50|60|70|80`, `bg-surface-input/50|70|80|90`,
 * `bg-surface-modal/70`). Because each composited against whatever sat behind
 * it, one workspace rendered 6 distinct greys and the left rail never matched
 * the global sidebar. The tiers below are the only surfaces this page uses:
 *
 *   canvas  bg-background       page + editor + preview (matches <main>)
 *   rail    bg-surface-sidebar  document rail (matches the global left sidebar)
 *   panel   bg-surface-modal    raised cards and popovers
 *   control bg-surface-input    inputs, code panes, recessed rows
 */
export const PANEL_CLASS = 'rounded-[var(--radius-lg)] border border-border/60 bg-surface-modal';
export const QUIET_BUTTON_CLASS = 'h-9 rounded-[var(--radius-lg)] border-0 bg-surface-input/60 px-3 text-meta font-medium text-foreground/70 transition-colors hover:bg-foreground/[0.04] hover:text-foreground motion-reduce:transition-none';
export const ROW_CLASS = 'flex items-center justify-between gap-4 rounded-[var(--radius-lg)] bg-surface-input/50 px-3 py-2';
export const KNOWLEDGE_TYPES: KnowledgeDraftType[] = ['decision', 'architecture', 'command', 'troubleshooting', 'glossary', 'source-note', 'synthesis', 'procedure'];
export const LIFECYCLE_OPERATIONS: KnowledgeChangeOperation[] = ['update', 'merge', 'archive', 'revoke', 'delete', 'restore'];
export const QUALITY_METRIC_KINDS: KnowledgeQualityMetricKind[] = [
  'stale_cards',
  'duplicate_clusters',
  'source_gaps',
  'unreferenced_pages',
  'low_confidence_high_hit_cards',
  'high_dismissal_cards',
];

export const TYPE_ICONS: Record<KnowledgeDraftType, React.ComponentType<{ className?: string }>> = {
  decision: Ruler,
  architecture: Puzzle,
  command: ArrowRight,
  troubleshooting: Search,
  glossary: BookOpen,
  'source-note': FileText,
  synthesis: Lightbulb,
  procedure: ListTodo,
};
export const QUALITY_METRIC_ICONS: Record<KnowledgeQualityMetricKind, React.ComponentType<{ className?: string }>> = {
  stale_cards: History,
  duplicate_clusters: Layers,
  source_gaps: Link2,
  unreferenced_pages: FileSearch,
  low_confidence_high_hit_cards: Lightbulb,
  high_dismissal_cards: RotateCcw,
};

export const TYPE_COLOR = {
  decision: 'border-amber-500/30 bg-amber-500/5 text-amber-700 dark:text-amber-400 hover:border-amber-500/50 hover:bg-amber-500/10',
  architecture: 'border-violet-500/30 bg-violet-500/5 text-violet-700 dark:text-violet-400 hover:border-violet-500/50 hover:bg-violet-500/10',
  command: 'border-rose-500/30 bg-rose-500/5 text-rose-700 dark:text-rose-400 hover:border-rose-500/50 hover:bg-rose-500/10',
  troubleshooting: 'border-orange-500/30 bg-orange-500/5 text-orange-700 dark:text-orange-400 hover:border-orange-500/50 hover:bg-orange-500/10',
  glossary: 'border-sky-500/30 bg-sky-500/5 text-sky-700 dark:text-sky-400 hover:border-sky-500/50 hover:bg-sky-500/10',
  'source-note': 'border-slate-500/30 bg-slate-500/5 text-slate-700 dark:text-slate-400 hover:border-slate-500/50 hover:bg-slate-500/10',
  synthesis: 'border-emerald-500/30 bg-emerald-500/5 text-emerald-700 dark:text-emerald-400 hover:border-emerald-500/50 hover:bg-emerald-500/10',
  procedure: 'border-cyan-500/30 bg-cyan-500/5 text-cyan-700 dark:text-cyan-400 hover:border-cyan-500/50 hover:bg-cyan-500/10',
} as const;

export function sourceRefFromSearchRow(row: SearchRow): SourceSetRef | null {
  const lookup = getLookup(row);
  if (!lookup) return null;
  return {
    id: lookup,
    kind: 'wiki',
    path: lookup,
    label: getTitle(row),
    ...(asRecord(row.sourceRef)?.schema === 'SourceRef/v2' ? { sourceRef: row.sourceRef as import('@shared/knowledge/owner-read-contract').SourceRefV2 } : {}),
  };
}

export function okfConceptTitle(concept: KnowledgeOkfConcept): string {
  return concept.frontmatter.title || concept.conceptId;
}

export function knowledgeTypeCount(pageCounts: Record<string, number>, type: KnowledgeDraftType): number {
  if (type === 'source-note') return pageCounts['source-note'] ?? pageCounts.source ?? 0;
  if (type === 'glossary') return pageCounts.glossary ?? pageCounts.entity ?? pageCounts.concept ?? 0;
  return pageCounts[type] ?? 0;
}

export function makeStarterMarkdown(title: string): string {
  return `# ${title}\n`;
}

export type InboxRecommendation = 'save' | 'review' | 'archive-only';
export type InboxTriageGroup = KnowledgeStewardTriageAction;

export const INBOX_TRIAGE_ORDER: InboxTriageGroup[] = ['needs-decision', 'ready-for-review', 'possible-duplicate', 'observe', 'reject-low-value'];
export const INBOX_STATUSES = new Set(['pending', 'promoted', 'dismissed']);
export const INBOX_TEMPORALITIES = new Set(['stable', 'versioned', 'ephemeral']);
export const INBOX_OUTCOMES = new Set(['idle', 'running', 'sleeping', 'paused', 'ask_user', 'complete', 'blocked', 'cancelled', 'error']);
export const INBOX_SOURCE_KINDS = new Set(['chat', 'file', 'wiki', 'task_ledger', 'trace', 'task_loop', 'manual', 'search_result', 'other']);
export const INBOX_SCORE_DIMENSIONS: InboxScoreDimension[] = ['reusability', 'uniqueness', 'confidence'];

export function inboxMetadata(item: KnowledgeInboxItem): InboxMetadataView {
  return (asRecord(item.metadata) ?? {}) as InboxMetadataView;
}

export function inboxRecommendation(item: KnowledgeInboxItem): InboxRecommendation {
  const recommendation = inboxMetadata(item).recommendation;
  return recommendation === 'save' || recommendation === 'archive-only' ? recommendation : 'review';
}

export function inboxTriage(item: KnowledgeInboxItem): KnowledgeStewardTriage {
  const triage = asRecord(inboxMetadata(item).triage);
  const action = triage?.action;
  if (
    triage
    && (
    action === 'needs-decision'
    || action === 'ready-for-review'
    || action === 'possible-duplicate'
    || action === 'observe'
    || action === 'reject-low-value'
    )
  ) {
    return {
      action,
      confidence: typeof triage.confidence === 'number' && Number.isFinite(triage.confidence) ? triage.confidence : 0.5,
      ...(typeof triage.duplicateOf === 'string' && triage.duplicateOf.trim() ? { duplicateOf: triage.duplicateOf.trim() } : {}),
      ...(Array.isArray(triage.conflictWith) ? { conflictWith: triage.conflictWith.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0) } : {}),
      reason: typeof triage.reason === 'string' && triage.reason.trim() ? triage.reason.trim() : '',
      ...(Array.isArray(triage.suggestedEdits) ? { suggestedEdits: triage.suggestedEdits.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0) } : {}),
    };
  }
  const recommendation = inboxRecommendation(item);
  if (recommendation === 'save') {
    return { action: 'ready-for-review', confidence: 0.6, reason: inboxReason(item) };
  }
  if (recommendation === 'archive-only') {
    return { action: 'observe', confidence: 0.5, reason: inboxReason(item) };
  }
  return { action: 'needs-decision', confidence: 0.5, reason: inboxReason(item) };
}

export function inboxReason(item: KnowledgeInboxItem): string {
  const triage = asRecord(inboxMetadata(item).triage);
  const triageReason = triage?.reason;
  if (typeof triageReason === 'string' && triageReason.trim()) return triageReason.trim();
  const reason = inboxMetadata(item).reason;
  return typeof reason === 'string' && reason.trim() ? reason.trim() : '';
}

export function inboxMetadataString(item: KnowledgeInboxItem, key: keyof InboxMetadataView): string {
  const value = inboxMetadata(item)[key];
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

export function inboxMetadataNumber(item: KnowledgeInboxItem, key: keyof InboxMetadataView): number | null {
  const value = inboxMetadata(item)[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function inboxOverallScore(item: KnowledgeInboxItem): number | null {
  const score = asRecord(inboxMetadata(item).score);
  const overall = score?.overall;
  return typeof overall === 'number' && Number.isFinite(overall) ? overall : null;
}

export function inboxScorePercent(item: KnowledgeInboxItem, dimension: InboxScoreDimension): number | null {
  const score = asRecord(inboxMetadata(item).score);
  const value = score?.[dimension];
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value * 100) : null;
}

export function inboxEvidenceCount(item: KnowledgeInboxItem): number {
  const evidenceRefs = inboxMetadata(item).evidenceRefs;
  if (Array.isArray(evidenceRefs)) return evidenceRefs.filter((ref) => typeof ref === 'string' && ref.trim()).length;
  return Math.max(item.sourceRefs.length, item.sourceIds.length);
}

export function inboxSensitivity(item: KnowledgeInboxItem): 'normal' | 'secret_adjacent' | 'secret' {
  const sensitivity = inboxMetadata(item).sensitivity;
  return sensitivity === 'secret' || sensitivity === 'secret_adjacent' ? sensitivity : 'normal';
}

export function inboxTokenCost(item: KnowledgeInboxItem): number | null {
  const cost = inboxMetadata(item).tokenCost;
  if (typeof cost === 'number' && Number.isFinite(cost) && cost >= 0) return cost;
  const body = item.body.trim();
  if (!body) return null;
  // Bounded display estimate (~4 chars/token), not an LLM token count.
  return Math.max(1, Math.ceil(body.length / 4));
}

export function inboxSensitivityClass(sensitivity: 'normal' | 'secret_adjacent' | 'secret'): string {
  if (sensitivity === 'secret') return 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-400';
  if (sensitivity === 'secret_adjacent') return 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400';
  return 'border-border/60 bg-transparent text-muted-foreground';
}

export function inboxTriageClass(action: InboxTriageGroup): string {
  if (action === 'needs-decision') return 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400';
  return 'border-border/60 bg-transparent text-muted-foreground';
}

export function inboxKnownLabel(namespace: 'status' | 'temporality' | 'outcomes', value: string): string {
  if (namespace === 'status' && INBOX_STATUSES.has(value)) return `inbox.status.${value}`;
  if (namespace === 'temporality' && INBOX_TEMPORALITIES.has(value)) return `inbox.temporality.${value}`;
  if (namespace === 'outcomes' && INBOX_OUTCOMES.has(value)) return `inbox.outcomes.${value}`;
  return '';
}

export function inboxSourceKindLabel(kind: unknown): string {
  return typeof kind === 'string' && INBOX_SOURCE_KINDS.has(kind) ? `inbox.sourceKinds.${kind}` : 'inbox.sourceKinds.other';
}

export function inboxSourceDisplays(item: KnowledgeInboxItem): InboxSourceDisplay[] {
  if (item.sourceRefs.length > 0) return item.sourceRefs;
  return item.sourceIds.map((id) => ({ id, kind: 'manual' as const, label: id }));
}

export function runtimePrincipleField(suggestion: KnowledgeSekbDistillationSuggestion, key: string): string {
  const value = suggestion.suggested_principle[key];
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.filter((entry): entry is string => typeof entry === 'string').join(', ');
  return '';
}
