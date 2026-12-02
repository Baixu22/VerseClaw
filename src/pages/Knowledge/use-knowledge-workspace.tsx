import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useWorkspacesStore } from '@/stores/workspaces';
import type { KnowledgeChatContext } from '@/pages/Chat/KnowledgeChat';
import type { KnowledgeBotState } from '@/components/knowledge-bot/KnowledgeBot';
import { useTranslation } from 'react-i18next';
import { useDelayedVisibility } from '@/components/loading/use-delayed-visibility';
import { toast } from 'sonner';
import {
  hostApi,
  type KnowledgeApplyReviewedChangeResult,
  type KnowledgeArtifactType,
  type KnowledgeChangeOperation,
  type KnowledgeChangeProposal,
  type KnowledgeDelegation,
  type KnowledgeDelegationToolEffect,
  type KnowledgeDraft,
  type KnowledgeDraftType,
  type KnowledgeGovernanceIssue,
  type KnowledgeGovernanceReceipt,
  type KnowledgeGovernanceResult,
  type KnowledgeInboxItem,
  type KnowledgeOkfValidationResult,
  type KnowledgeProvenanceRecord,
  type KnowledgeQualityMetrics,
  type KnowledgeReviewBundle,
  type KnowledgeRuntimeLessonsReportResult,
  type KnowledgeSearchResult,
  type KnowledgeSekbBatchDistillSuggestResult,
  type KnowledgeSekbCaptureTrajectoryResult,
  type KnowledgeSekbConfirmPrincipleResult,
  type KnowledgeSekbDistillationSuggestion,
  type KnowledgeSekbRetrieveForTaskResult,
  type KnowledgeSekbShadowEvaluationExportResult,
  type KnowledgeSourceSet,
  type KnowledgeSourceSetConflict,
  type KnowledgeSourceSetSaveReceipt,
  type KnowledgeStatusResult,
  type KnowledgeStewardConfigGetResult,
  type KnowledgeStewardReviewResult,
} from '@/lib/host-api';
import { isMemorySourceRef } from '@shared/knowledge/memory';
import { isExperienceSourceRef } from '@shared/knowledge/experience';
import { errorMessageFrom } from '@/lib/user-error';
import {
  asRecord,
  getLookup,
  getPageBody,
  getSearchRows,
  getString,
  getTitle,
  type SearchRow,
} from './knowledge-view-utils';
import { type KnowledgeReviewItem, projectKnowledgeReviewItems } from '@/lib/knowledge-review-items';
import type { KnowledgeReviewFilter } from './KnowledgeReviewQueue';
import { editorSelection } from './knowledge-question-targets';
import { markdownTitle } from './knowledge-editor-title';
import type { KnowledgeHubViewMode } from './KnowledgeHubCatalog';
import type { WorkbenchTab } from './constants';
import {
  INBOX_TRIAGE_ORDER,
  inboxTriage,
  type InboxTriageGroup,
  KNOWLEDGE_TYPES,
  type KnowledgeUtilityPanelKind,
  makeStarterMarkdown,
  type MarkdownEditorMode,
  QUALITY_METRIC_ICONS,
  QUALITY_METRIC_KINDS,
  type SourceSetRef,
} from './knowledge-model';

/** All Knowledge workbench state, effects and handlers, moved verbatim from the page component. */
export function useKnowledgeWorkspaceController() {
  const { t } = useTranslation(['knowledge', 'common']);
  const location = useLocation();
  const [status, setStatus] = useState<KnowledgeStatusResult['status'] | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [keReviewQueueEnabled, setKeReviewQueueEnabled] = useState<boolean | null>(null);
  const [query, setQuery] = useState('');
  const [searchResult, setSearchResult] = useState<KnowledgeSearchResult | null>(null);
  // The editor rail shows search results only after a whole-vault search; typing filters locally.
  const [librarySearchActive, setLibrarySearchActive] = useState(false);
  const [librarySearchTerm, setLibrarySearchTerm] = useState('');
  const [selectedPage, setSelectedPage] = useState<Record<string, unknown> | null>(null);
  const sourceReadSerialRef = useRef(0);
  const sourceWorkspace = useWorkspacesStore(state => state.activeWorkspace);
  const workspaceProfiles = useWorkspacesStore(state => state.profiles);
  const availableWorkspaces = useMemo(
    () => (workspaceProfiles.length > 0 ? workspaceProfiles : sourceWorkspace ? [sourceWorkspace] : []),
    [sourceWorkspace, workspaceProfiles],
  );
  useEffect(() => {
    sourceReadSerialRef.current += 1;
    setSelectedPage(null);
    setSelectedRow(null);
    if (editorSource) {
      setEditorBody('');
      setEditorSource('');
      setSelectedLookup('');
      setEditorTitle(t('workspace.untitled'));
    }
    pendingPassage.current = '';
  }, [sourceWorkspace?.id, sourceWorkspace?.activeSessionKey]);
  const [selectedRow, setSelectedRow] = useState<SearchRow | null>(null);
  const [selectedLookup, setSelectedLookup] = useState('');
  const [draftTitle, setDraftTitle] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [draftSources, setDraftSources] = useState('');
  const [draftType, setDraftType] = useState<KnowledgeDraftType>('synthesis');
  const [draftTags, setDraftTags] = useState('');
  const [editorTitle, setEditorTitle] = useState(t('workspace.untitled'));
  const [editorBody, setEditorBody] = useState(() => makeStarterMarkdown(t('workspace.untitled')));
  const [editorSource, setEditorSource] = useState('');
  const [editorType, setEditorType] = useState<KnowledgeDraftType>('source-note');
  const [editorTags, setEditorTags] = useState('');
  const [editorMode, setEditorMode] = useState<MarkdownEditorMode>('edit');
  const [narrowEditor, setNarrowEditor] = useState(() => window.innerWidth <= 960);
  const effectiveEditorMode = narrowEditor && editorMode === 'split' ? 'preview' : editorMode;
  // The Markdown H1 is the document title; without one, the opened page's title stands in.
  const editorHeading = useMemo(() => markdownTitle(editorBody), [editorBody]);
  const resolvedEditorTitle = editorHeading || editorTitle.trim() || t('workspace.untitled');
  const [sourceSets, setSourceSets] = useState<KnowledgeSourceSet[]>([]);
  const [currentSourceRefs, setCurrentSourceRefs] = useState<SourceSetRef[]>([]);
  const [sourceSetTitle, setSourceSetTitle] = useState('');
  const [semanticSourceSetEnabled, setSemanticSourceSetEnabled] = useState(false);
  const [currentSourceSetId, setCurrentSourceSetId] = useState<string | null>(null);
  const [selectedSourceSetBase, setSelectedSourceSetBase] = useState<KnowledgeSourceSet | null>(null);
  const [sourceSetReceipt, setSourceSetReceipt] = useState<KnowledgeSourceSetSaveReceipt | null>(null);
  const [sourceSetConflict, setSourceSetConflict] = useState<KnowledgeSourceSetConflict | null>(null);
  const sourceSetSaveKeyRef = useRef<{ signature: string; key: string } | null>(null);
  const [libraryView, setLibraryView] = useState<'catalog' | 'workspace'>(() => {
    const search = new URLSearchParams(location.search);
    const state = location.state as { knowledgeContext?: KnowledgeChatContext } | null;
    return search.get('view') === 'workspace'
      || Boolean(search.get('lookup'))
      || Boolean(state?.knowledgeContext)
      ? 'workspace'
      : 'catalog';
  });
  const [hubViewMode, setHubViewMode] = useState<KnowledgeHubViewMode>('grid');

  const [workbenchTab, setWorkbenchTab] = useState<WorkbenchTab>('library');
  const [reviewQueueFilter, setReviewQueueFilter] = useState<KnowledgeReviewFilter>('all');
  const [reviewQueueQuery, setReviewQueueQuery] = useState('');
  const [utilityPanel, setUtilityPanel] = useState<KnowledgeUtilityPanelKind>(null);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantActivity, setAssistantActivity] = useState<KnowledgeBotState>('idle');
  const [assistantPresent, setAssistantPresent] = useState(false);
  const [assistantContext, setAssistantContext] = useState<KnowledgeChatContext | null>(null);
  const editorElement = useRef<HTMLTextAreaElement>(null);
  const previewElement = useRef<HTMLDivElement>(null);
  const pendingPassage = useRef('');
  function capturePassage() {
    pendingPassage.current = editorSelection(editorElement.current, previewElement.current);
  }
  function openKnowledgeAssistant(fromSet = false, explicitPassage?: string) {
    const passage = fromSet ? '' : explicitPassage?.trim() || editorSelection(editorElement.current, previewElement.current) || pendingPassage.current;
    pendingPassage.current = '';
    setAssistantContext({ ...(fromSet ? { target: { kind: 'source-set' as const } } : passage ? { target: { kind: 'selection' as const, text: passage } } : {}),
      workspaceId: sourceWorkspace?.id ?? null, editorTitle: resolvedEditorTitle, editorBody, editorSource, editorTags,
      editorType, editorMode, query, sourceRefs: currentSourceRefs, sourceSetId: currentSourceSetId, sourceSetTitle, searchResult, selectedRow, selectedPage });
    setAssistantPresent(true);
    setAssistantOpen(true);
  }
  function selectSourceSet(set: KnowledgeSourceSet) {
    setCurrentSourceSetId(set.id);
    setSelectedSourceSetBase(set);
    setCurrentSourceRefs(set.sourceRefs);
    setSourceSetTitle(set.title);
    setSourceSetConflict(null);
    setSourceSetReceipt(null);
    sourceSetSaveKeyRef.current = null;
  }
  const workspaceSourceSets = useMemo(
    () =>
      sourceSets.filter((set) => {
        const boundWorkspaceId = set.workspaceId ?? (set.metadata?.workspaceId as string | undefined);
        return !sourceWorkspace?.id || !boundWorkspaceId || boundWorkspaceId === sourceWorkspace.id;
      }),
    [sourceSets, sourceWorkspace?.id],
  );
  const askBotForSourceSet = useCallback((set: KnowledgeSourceSet) => {
    selectSourceSet(set);
    setAssistantContext({
      target: { kind: 'source-set' },
      workspaceId: sourceWorkspace?.id ?? null,
      editorTitle: resolvedEditorTitle,
      editorBody,
      editorSource,
      editorTags,
      editorType,
      editorMode,
      query,
      sourceRefs: set.sourceRefs,
      sourceSetId: set.id,
      sourceSetTitle: set.title,
      searchResult,
      selectedRow,
      selectedPage,
    });
    setAssistantPresent(true);
    setAssistantOpen(true);
  }, [editorBody, editorMode, editorSource, editorTags, editorType, query, resolvedEditorTitle, searchResult, selectedPage, selectedRow, sourceWorkspace?.id]);
  const closeAssistant = useCallback(() => {
    setAssistantOpen(false);
  }, []);
  const afterAssistantClose = useCallback(() => {
    setAssistantPresent(false);
  }, []);
  const [drafts, setDrafts] = useState<KnowledgeDraft[]>([]);
  const [inboxItems, setInboxItems] = useState<KnowledgeInboxItem[]>([]);
  const [proposals, setProposals] = useState<KnowledgeChangeProposal[]>([]);
  const [reviewBundles, setReviewBundles] = useState<KnowledgeReviewBundle[]>([]);
  const [lifecycleOperation, setLifecycleOperation] = useState<KnowledgeChangeOperation>('update');
  const [lifecycleTarget, setLifecycleTarget] = useState('');
  const [lifecycleMergeSource, setLifecycleMergeSource] = useState('');
  const [lifecycleTitle, setLifecycleTitle] = useState('');
  const [lifecycleBody, setLifecycleBody] = useState('');
  const [lifecycleReason, setLifecycleReason] = useState('');
  const [lifecyclePreview, setLifecyclePreview] = useState<string | null>(null);
  const [lastApplyResult, setLastApplyResult] = useState<KnowledgeApplyReviewedChangeResult | null>(null);
  const [receiptHistory, setReceiptHistory] = useState<KnowledgeGovernanceReceipt[]>([]);
  const [reviewQueueLoaded, setReviewQueueLoaded] = useState(false);
  const restoredLocation = useRef<string | null>(null);
  const [selectedInboxId, setSelectedInboxId] = useState<string | null>(null);
  const [reviewSelection, setReviewSelection] = useState<{ draftId: string | null; proposalId: string | null }>({ draftId: null, proposalId: null });
  const { draftId: selectedDraftId, proposalId: selectedProposalId } = reviewSelection;
  const [stewardReviewResult, setStewardReview] = useState<(KnowledgeStewardReviewResult & { draftId?: string }) | null>(null);
  const stewardReview = stewardReviewResult?.draftId === selectedDraftId ? stewardReviewResult : null;
  const [stewardConfig, setStewardConfig] = useState<KnowledgeStewardConfigGetResult | null>(null);
  const [showStewardConfig, setShowStewardConfig] = useState(false);
  const [selectedProvenance, setSelectedProvenance] = useState<KnowledgeProvenanceRecord | null>(null);
  const [okfPath, setOkfPath] = useState('');
  const [okfValidation, setOkfValidation] = useState<KnowledgeOkfValidationResult | null>(null);
  const [selectedOkfConceptIds, setSelectedOkfConceptIds] = useState<Set<string>>(() => new Set());
  const [governanceRunning, setGovernanceRunning] = useState(false);
  const [governanceIssues, setGovernanceIssues] = useState<KnowledgeGovernanceIssue[]>([]);
  const [governanceAuditReport, setGovernanceAuditReport] = useState<KnowledgeGovernanceResult | null>(null);
  const [governanceReportUnavailable, setGovernanceReportUnavailable] = useState(false);
  const [governanceAuditScope, setGovernanceAuditScope] = useState('project');
  const [governanceContradictions, setGovernanceContradictions] = useState(0);
  const [governanceStale, setGovernanceStale] = useState(0);
  const [governanceDangling, setGovernanceDangling] = useState(0);
  const [governanceQualityMetrics, setGovernanceQualityMetrics] = useState<KnowledgeQualityMetrics | null>(null);
  const [governanceLastChecked, setGovernanceLastChecked] = useState<string | null>(null);
  const [delegations, setDelegations] = useState<KnowledgeDelegation[]>([]);
  const [delegationToolEffects, setDelegationToolEffects] = useState<KnowledgeDelegationToolEffect[]>([]);
  const [, setDismissedIssueIds] = useState<Set<string>>(() => new Set());
  const [runtimeLessons, setRuntimeLessons] = useState<KnowledgeRuntimeLessonsReportResult | null>(null);
  const [runtimeLessonsLoading, setRuntimeLessonsLoading] = useState(false);
  const runtimeSkeletonVisible = useDelayedVisibility(runtimeLessonsLoading && !runtimeLessons, 200);
  const [runtimeLessonsRequested, setRuntimeLessonsRequested] = useState(false);
  const [runtimeSuggestions, setRuntimeSuggestions] = useState<KnowledgeSekbDistillationSuggestion[]>([]);
  const [selectedRuntimeSuggestionIndex, setSelectedRuntimeSuggestionIndex] = useState(0);
  const [runtimeSessionId, setRuntimeSessionId] = useState('');
  const [runtimeRejectReason, setRuntimeRejectReason] = useState('');
  const [runtimeConfirmResult, setRuntimeConfirmResult] = useState<KnowledgeSekbConfirmPrincipleResult | null>(null);
  const [runtimeRetrieveIntent, setRuntimeRetrieveIntent] = useState('');
  const [runtimeRetrieveType, setRuntimeRetrieveType] = useState('');
  const [runtimeCaptureIntent, setRuntimeCaptureIntent] = useState('');
  const [runtimeCaptureType, setRuntimeCaptureType] = useState('');
  const [runtimeCaptureOutcome, setRuntimeCaptureOutcome] = useState<'success' | 'failure' | 'partial'>('success');
  const [runtimeCaptureError, setRuntimeCaptureError] = useState('');
  const [runtimeCaptureResult, setRuntimeCaptureResult] = useState<KnowledgeSekbCaptureTrajectoryResult | null>(null);
  const [runtimeDistillResult, setRuntimeDistillResult] = useState<KnowledgeSekbBatchDistillSuggestResult | null>(null);
  const [runtimeShadowKey, setRuntimeShadowKey] = useState('');
  const [runtimeShadowResult, setRuntimeShadowResult] = useState<KnowledgeSekbShadowEvaluationExportResult | null>(null);
  const [runtimeRetrieveTags, setRuntimeRetrieveTags] = useState('');
  const [runtimeRetrieveResult, setRuntimeRetrieveResult] = useState<KnowledgeSekbRetrieveForTaskResult | null>(null);
  const runtimeReadSerialRef = useRef(0);
  useEffect(() => {
    setRuntimeRetrieveResult(null);
    return () => { runtimeReadSerialRef.current += 1; };
  }, [sourceWorkspace?.id, sourceWorkspace?.activeSessionKey]);

  const rows = useMemo(() => getSearchRows(searchResult), [searchResult]);
  useEffect(() => {
    const update = () => setNarrowEditor(window.innerWidth <= 960);
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  const pageCounts = (status?.pageCounts ?? {}) as Record<string, number>;
  const sourceCounts = (status?.sourceCounts ?? {}) as Record<string, number>;
  const warnings = status?.warnings ?? [];
  const selectedPageBody = useMemo(() => getPageBody(selectedPage), [selectedPage]);
  const ready = Boolean(status?.vaultExists);
  // The header only raises its voice on an exception; a healthy vault is a quiet
  // database icon whose tooltip carries the state, not a standing "Ready" badge.
  const statusLabel = !ready
    ? `${t('status.title')}: ${t('status.missing')}`
    : warnings.length > 0
      ? `${t('status.title')}: ${t('inbox.warningCount', { count: warnings.length })}`
      : `${t('status.title')}: ${t('status.ready')}`;
  const groupedInboxItems = useMemo(() => {
    const groups: Record<InboxTriageGroup, KnowledgeInboxItem[]> = INBOX_TRIAGE_ORDER.reduce((acc, action) => {
      acc[action] = [];
      return acc;
    }, {} as Record<InboxTriageGroup, KnowledgeInboxItem[]>);
    for (const item of inboxItems) {
      groups[inboxTriage(item).action].push(item);
    }
    return groups;
  }, [inboxItems]);
  const orderedInboxItems = useMemo(() => INBOX_TRIAGE_ORDER.flatMap((key) => groupedInboxItems[key]), [groupedInboxItems]);
  const selectedDraft = useMemo(() => drafts.find((draft) => draft.id === selectedDraftId) ?? null, [drafts, selectedDraftId]);
  const selectedInboxItem = useMemo(() => inboxItems.find((item) => item.id === selectedInboxId) ?? orderedInboxItems[0] ?? null, [inboxItems, orderedInboxItems, selectedInboxId]);
  const selectedProposal = useMemo(() => proposals.find((proposal) => proposal.id === selectedProposalId && (proposal.draftId ?? null) === selectedDraftId) ?? null, [proposals, selectedProposalId, selectedDraftId]);
  const reviewQueueItems = useMemo(() => projectKnowledgeReviewItems({ inboxItems, drafts, proposals }), [inboxItems, drafts, proposals]);
  const openReviewItem = useCallback((item: Pick<KnowledgeReviewItem, 'kind' | 'id' | 'draftId'>) => {
    setStewardReview(null);
    if (item.kind === 'inbox') {
      setSelectedInboxId(item.id);
      setWorkbenchTab('inbox');
      return;
    }
    setReviewSelection({
      draftId: item.kind === 'draft' ? item.id : item.draftId ?? null,
      proposalId: item.kind === 'proposal' ? item.id : proposals.find((proposal) => proposal.draftId === item.id)?.id ?? null,
    });
    setWorkbenchTab('review');
  }, [proposals]);
  const selectedBundle = useMemo(
    () => reviewBundles.find((bundle) => bundle.draftId === selectedDraftId && bundle.proposalId === selectedProposalId) ?? null,
    [reviewBundles, selectedDraftId, selectedProposalId],
  );
  const draftCounts = useMemo(() => drafts.reduce<Record<string, number>>((acc, draft) => {
    acc[draft.status] = (acc[draft.status] ?? 0) + 1;
    return acc;
  }, {}), [drafts]);
  const okfConcepts = okfValidation?.concepts ?? [];
  const selectedOkfCount = selectedOkfConceptIds.size;
  const okfCanImport = Boolean(okfValidation?.success && okfPath && selectedOkfCount > 0);
  const okfAllSelected = okfConcepts.length > 0 && okfConcepts.every((concept) => selectedOkfConceptIds.has(concept.conceptId));
  const selectedRuntimeSuggestion = runtimeSuggestions[selectedRuntimeSuggestionIndex] ?? null;
  const editorSourceIds = useMemo(() => {
    const explicit = editorSource.trim();
    if (explicit) return [explicit];
    const slug = resolvedEditorTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    return [`manual:${slug || 'untitled'}`];
  }, [editorSource, resolvedEditorTitle]);
  const relatedRows = useMemo(() => rows.filter((row) => getLookup(row) !== editorSource).slice(0, 4), [editorSource, rows]);

  const qualityMetricCards = useMemo(() => QUALITY_METRIC_KINDS.map((kind) => {
    const metric = governanceQualityMetrics?.metrics.find((entry) => entry.kind === kind);
    const count = metric?.count ?? 0;
    const severity = metric?.severity ?? 'info';
    const MetricIcon = QUALITY_METRIC_ICONS[kind];
    const tone = severity === 'error'
      ? 'border-red-500/30 bg-red-500/5 text-red-700 dark:text-red-400'
      : severity === 'warning'
        ? 'border-yellow-500/30 bg-yellow-500/5 text-yellow-700 dark:text-yellow-400'
        : 'border-border/60 bg-surface-input text-muted-foreground';
    return {
      kind,
      count,
      severity,
      affectedIds: metric?.affectedIds ?? [],
      MetricIcon,
      tone,
      label: t(`governance.qualityMetrics.kinds.${kind}`),
      hint: t(`governance.qualityMetrics.hints.${kind}`),
    };
  }), [governanceQualityMetrics, t]);

  const refreshStatus = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await hostApi.knowledge.status();
      if (!result.success) throw new Error(result.error || t('errors.status'));
      setStatus(result.status ?? null);
    } catch (err) {
      setError(errorMessageFrom(err));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  const governanceRefreshSerial = useRef(0);
  const refreshGovernance = useCallback(async () => {
    const serial = ++governanceRefreshSerial.current;
    const [inboxResult, draftResult, proposalResult, bundleResult, sourceSetResult, receiptResult, delegationResult, toolEffectResult] = await Promise.all([
      hostApi.knowledge.listInboxItems({ status: 'pending', limit: 100 }),
      hostApi.knowledge.listDrafts({ status: 'all', limit: 100 }),
      hostApi.knowledge.listProposals({ status: 'all', limit: 100 }),
      hostApi.knowledge.listReviewBundles({ status: 'all', limit: 100 }),
      hostApi.knowledge.listSourceSets().catch((err) => ({
        success: false, sourceSets: [] as KnowledgeSourceSet[], error: errorMessageFrom(err),
      })),
      hostApi.knowledge.listGovernanceReceipts(),
      hostApi.knowledge.listDelegations(sourceWorkspace?.id ? { workspaceId: sourceWorkspace.id } : undefined),
      hostApi.knowledge.delegationToolEffects(),
    ]);
    if (serial !== governanceRefreshSerial.current) return;
    if (inboxResult.success) setInboxItems(inboxResult.items);
    if (draftResult.success) setDrafts(draftResult.drafts);
    if (proposalResult.success) setProposals(proposalResult.proposals);
    if (bundleResult.success) setReviewBundles(bundleResult.bundles);
    if (sourceSetResult.success) setSourceSets(sourceSetResult.sourceSets);
    else {
      setSourceSets([]);
      if (sourceSetResult.error) setError(sourceSetResult.error);
    }
    if (receiptResult.success) setReceiptHistory(receiptResult.receipts);
    if (delegationResult.success) setDelegations(delegationResult.delegations);
    if (toolEffectResult.success) setDelegationToolEffects(toolEffectResult.toolEffects);
    setReviewQueueLoaded(true);
    try {
      const snapshot = await hostApi.dcsProdFlags.getFlags();
      const flag = snapshot.flags.find((entry) => entry.id === 'runtime-memory-candidate-generation');
      setKeReviewQueueEnabled(flag ? flag.enabled === true : false);
    } catch {
      setKeReviewQueueEnabled(null);
    }
  }, [sourceWorkspace?.id]);

  useEffect(() => {
    setSourceSets([]);
    void refreshGovernance().catch((err) => {
      setError(errorMessageFrom(err));
      setReviewQueueLoaded(true);
    });
    return () => { governanceRefreshSerial.current += 1; };
  }, [refreshGovernance]);

  const refreshRuntimeLessons = useCallback(async () => {
    setRuntimeLessonsRequested(true);
    setRuntimeLessonsLoading(true);
    setError(null);
    try {
      const result = await hostApi.knowledge.runtimeLessonsReport();
      if (!result.success) throw new Error(result.error || t('runtime.errors.report'));
      setRuntimeLessons(result);
    } catch (err) {
      setError(errorMessageFrom(err));
    } finally {
      setRuntimeLessonsLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (workbenchTab === 'runtime' && !runtimeLessonsRequested) {
      void refreshRuntimeLessons();
    }
  }, [refreshRuntimeLessons, runtimeLessonsRequested, workbenchTab]);

  const requestRuntimeSuggestions = useCallback(async () => {
    const trajectoryIds = (runtimeLessons?.undistilled ?? []).map((entry) => entry.trajectory_id);
    setRunning('runtimeSuggest');
    setError(null);
    try {
      const result = await hostApi.knowledge.sekbSuggestPrinciples({ trajectoryIds });
      if (!result.success || !result.available) {
        throw new Error(result.error || t('runtime.errors.suggest'));
      }
      setRuntimeSuggestions(result.suggestions);
      setSelectedRuntimeSuggestionIndex(0);
      setRuntimeConfirmResult(null);
      toast.success(t('runtime.toasts.suggested', { count: result.suggestions.length }));
    } catch (err) {
      const message = errorMessageFrom(err);
      setError(message);
      toast.error(message);
    } finally {
      setRunning(null);
    }
  }, [runtimeLessons?.undistilled, t]);

  const confirmRuntimeSuggestion = useCallback(async () => {
    if (!selectedRuntimeSuggestion || !runtimeSessionId.trim()) return;
    const confirmedIndex = selectedRuntimeSuggestionIndex;
    setRunning('runtimeConfirm');
    setError(null);
    try {
      const result = await hostApi.knowledge.sekbConfirmPrinciple({
        suggestion: selectedRuntimeSuggestion,
        sessionId: runtimeSessionId.trim(),
        sourceSystem: 'ui-confirm',
        integrityClaim: 'confirmed',
      });
      if (!result.success || !result.available || !result.principleId) {
        throw new Error(result.error || t('runtime.errors.confirm'));
      }
      setRuntimeConfirmResult(result);
      setRuntimeSuggestions((current) => current.filter((_, index) => index !== confirmedIndex));
      setSelectedRuntimeSuggestionIndex(0);
      setRuntimeSessionId('');
      toast.success(t('runtime.toasts.confirmed'));
      await refreshRuntimeLessons();
    } catch (err) {
      const message = errorMessageFrom(err);
      setError(message);
      toast.error(message);
    } finally {
      setRunning(null);
    }
  }, [refreshRuntimeLessons, runtimeSessionId, selectedRuntimeSuggestion, selectedRuntimeSuggestionIndex, t]);

  const rejectRuntimeSuggestion = useCallback(async () => {
    if (!selectedRuntimeSuggestion) return;
    const rejectedIndex = selectedRuntimeSuggestionIndex;
    setRunning('runtimeReject');
    setError(null);
    try {
      const result = await hostApi.knowledge.sekbRejectSuggestion({
        suggestion: selectedRuntimeSuggestion,
        ...(runtimeRejectReason.trim() ? { reason: runtimeRejectReason.trim() } : {}),
      });
      if (!result.success || !result.available) {
        throw new Error(result.error || t('runtime.errors.reject'));
      }
      setRuntimeSuggestions((current) => current.filter((_, index) => index !== rejectedIndex));
      setSelectedRuntimeSuggestionIndex(0);
      setRuntimeRejectReason('');
      toast.success(t('runtime.toasts.rejected'));
      await refreshRuntimeLessons();
    } catch (err) {
      const message = errorMessageFrom(err);
      setError(message);
      toast.error(message);
    } finally {
      setRunning(null);
    }
  }, [refreshRuntimeLessons, runtimeRejectReason, selectedRuntimeSuggestion, selectedRuntimeSuggestionIndex, t]);

  const retrieveRuntimePrinciples = useCallback(async () => {
    if (!runtimeRetrieveIntent.trim() || !runtimeRetrieveType.trim()) return;
    const serial = ++runtimeReadSerialRef.current;
    setRunning('runtimeRetrieve');
    setError(null);
    try {
      const contextTags = runtimeRetrieveTags.split(',').map((tag) => tag.trim()).filter(Boolean);
      const result = await hostApi.knowledge.sekbRetrieveForTask({
        taskIntent: runtimeRetrieveIntent.trim(),
        taskType: runtimeRetrieveType.trim(),
        contextTags,
        topK: 5,
        sessionKey: sourceWorkspace?.activeSessionKey,
        workspaceId: sourceWorkspace?.id,
      });
      if (serial !== runtimeReadSerialRef.current) return;
      if (!result.success || !result.available) {
        throw new Error(result.error || t('runtime.errors.retrieve'));
      }
      setRuntimeRetrieveResult(result);
      if (result.experienceExposureId) void hostApi.knowledge.recordExperienceExposure({ requestId: result.experienceExposureId,
        principleIds: result.principles.map(principle => principle.principle_id) }).catch(() => undefined);
      toast.success(t('runtime.toasts.retrieved', { count: result.principles.length }));
    } catch (err) {
      const message = errorMessageFrom(err);
      setError(message);
      toast.error(message);
    } finally {
      setRunning(null);
    }
  }, [runtimeRetrieveIntent, runtimeRetrieveTags, runtimeRetrieveType, sourceWorkspace?.id, sourceWorkspace?.activeSessionKey, t]);

  const captureRuntimeTrajectory = useCallback(async () => {
    if (!runtimeCaptureIntent.trim() || !runtimeCaptureType.trim()) return;
    setRunning('runtimeCapture');
    setError(null);
    try {
      const result = await hostApi.knowledge.sekbCaptureTrajectory({
        taskIntent: runtimeCaptureIntent.trim(),
        taskType: runtimeCaptureType.trim(),
        outcome: runtimeCaptureOutcome,
        ...(runtimeCaptureOutcome === 'failure' && runtimeCaptureError.trim()
          ? { rawError: runtimeCaptureError.trim() }
          : {}),
      });
      if (!result.success || !result.available) {
        throw new Error(result.error || t('runtime.errors.capture'));
      }
      setRuntimeCaptureResult(result);
      toast.success(t('runtime.toasts.captured'));
    } catch (err) {
      const message = errorMessageFrom(err);
      setError(message);
      toast.error(message);
    } finally {
      setRunning(null);
    }
  }, [runtimeCaptureIntent, runtimeCaptureOutcome, runtimeCaptureType, runtimeCaptureError, t]);

  const runBatchDistill = useCallback(async () => {
    setRunning('runtimeDistill');
    setError(null);
    try {
      const result = await hostApi.knowledge.sekbBatchDistillSuggest({});
      if (!result.success || !result.available) {
        throw new Error(result.error || t('runtime.errors.distill'));
      }
      setRuntimeDistillResult(result);
      if (result.suggestions.length > 0) {
        toast.success(t('runtime.toasts.distilled', { count: result.suggestions.length }));
      }
    } catch (err) {
      const message = errorMessageFrom(err);
      setError(message);
      toast.error(message);
    } finally {
      setRunning(null);
    }
  }, [t]);

  const runShadowEvaluationExport = useCallback(async () => {
    if (!runtimeShadowKey.trim()) return;
    setRunning('runtimeShadow');
    setError(null);
    try {
      const result = await hostApi.knowledge.sekbShadowEvaluationExport({
        pseudonymizationKey: runtimeShadowKey.trim(),
      });
      if (!result.success || !result.available) {
        throw new Error(result.error || t('runtime.errors.shadow'));
      }
      setRuntimeShadowResult(result);
      toast.success(t('runtime.toasts.shadow'));
    } catch (err) {
      const message = errorMessageFrom(err);
      setError(message);
      toast.error(message);
    } finally {
      setRunning(null);
    }
  }, [runtimeShadowKey, t]);

  const applyGovernanceAuditReport = useCallback((report: KnowledgeGovernanceResult) => {
    setGovernanceAuditReport(report);
    setGovernanceReportUnavailable(false);
    setGovernanceIssues(report.issues ?? []);
    setGovernanceContradictions(report.summaries?.contradictions ?? 0);
    setGovernanceStale(report.summaries?.stale ?? 0);
    setGovernanceDangling(report.summaries?.dangling ?? 0);
    setGovernanceQualityMetrics(report.qualityMetrics ?? null);
    setGovernanceLastChecked(report.runAt ?? null);
  }, []);

  const runGovernanceChecks = useCallback(async () => {
    setGovernanceRunning(true);
    try {
      const selectedSourceSet = sourceSets.find((sourceSet) => sourceSet.id === governanceAuditScope);
      const result = await hostApi.knowledge.governanceAudit({
        scopeKind: selectedSourceSet ? 'source-set' : 'project',
        workspaceId: sourceWorkspace?.id ?? null,
        ...(selectedSourceSet ? { sourceSetId: selectedSourceSet.id } : {}),
      });
      if (!result.success) throw new Error(result.error || t('errors.action'));
      applyGovernanceAuditReport(result);
    } catch {
      toast.error(t('errors.action'));
    } finally {
      setGovernanceRunning(false);
    }
  }, [applyGovernanceAuditReport, governanceAuditScope, sourceSets, sourceWorkspace?.id, t]);

  const loadLatestGovernanceReport = useCallback(async () => {
    setGovernanceRunning(true);
    try {
      const selectedSourceSet = sourceSets.find((sourceSet) => sourceSet.id === governanceAuditScope);
      const result = await hostApi.knowledge.getGovernanceAuditReport({
        scopeKind: selectedSourceSet ? 'source-set' : 'project',
        workspaceId: sourceWorkspace?.id ?? null,
        ...(selectedSourceSet ? { sourceSetId: selectedSourceSet.id } : {}),
      });
      if (!result.success) throw new Error(result.error || t('errors.action'));
      if (result.available && result.report) {
        applyGovernanceAuditReport(result.report);
      } else {
        setGovernanceAuditReport(null);
        setGovernanceIssues([]);
        setGovernanceQualityMetrics(null);
        setGovernanceLastChecked(null);
        setGovernanceReportUnavailable(true);
      }
    } catch {
      toast.error(t('errors.action'));
    } finally {
      setGovernanceRunning(false);
    }
  }, [applyGovernanceAuditReport, governanceAuditScope, sourceSets, sourceWorkspace?.id, t]);

  const handoffGovernanceIssue = useCallback((issue: KnowledgeGovernanceIssue, onOpenLifecycle?: () => void) => {
    const handoff = issue.handoff;
    if (!handoff) return;
    if (handoff.recommendedFlow === 'proposal' && handoff.targetKind === 'wiki-page') {
      const pageIds = (issue.evidence ?? [])
        .filter((entry) => entry.targetKind === 'wiki-page')
        .map((entry) => entry.targetId);
      setLifecycleOperation(handoff.operation === 'merge' ? 'merge' : 'update');
      setLifecycleTarget(handoff.targetId);
      setLifecycleMergeSource(pageIds.find((id) => id !== handoff.targetId) ?? '');
      setLifecycleTitle(handoff.targetTitle);
      setLifecycleBody('');
      setLifecycleReason(t('governance.healthAudit.handoffReason', {
        kind: t(`governance.healthAudit.issueKinds.${issue.kind ?? 'stale'}`),
      }));
      setWorkbenchTab('review');
      onOpenLifecycle?.();
      return;
    }
    if (handoff.targetKind === 'inbox') {
      setSelectedInboxId(handoff.targetId);
      setWorkbenchTab('inbox');
      return;
    }
    if (handoff.targetKind === 'draft' && drafts.some((draft) => draft.id === handoff.targetId)) {
      openReviewItem({ kind: 'draft', id: handoff.targetId });
      return;
    }
    setDraftTitle(handoff.targetTitle);
    setDraftBody('');
    setDraftSources(handoff.targetId);
    setWorkbenchTab('drafts');
  }, [drafts, openReviewItem, t]);

  const runLint = useCallback(async () => {
    setGovernanceRunning(true);
    try {
      const result = await hostApi.knowledge.lint();
      if (result.success) {
        toast.success(t('governance.lintComplete'));
        if (governanceIssues.length > 0) {
          await runGovernanceChecks();
        }
      }
    } catch {
      toast.error(t('errors.action'));
    } finally {
      setGovernanceRunning(false);
    }
  }, [t, governanceIssues.length, runGovernanceChecks]);

  const runCompile = useCallback(async () => {
    setGovernanceRunning(true);
    try {
      const result = await hostApi.knowledge.compile();
      if (result.success) {
        toast.success(t('governance.compileComplete'));
        if (governanceIssues.length > 0) {
          await runGovernanceChecks();
        }
      }
    } catch {
      toast.error(t('errors.action'));
    } finally {
      setGovernanceRunning(false);
    }
  }, [t, governanceIssues.length, runGovernanceChecks]);

  const dismissGovernanceIssue = useCallback((issueId: string) => {
    setDismissedIssueIds(prev => {
      const next = new Set(prev);
      next.add(issueId);
      return next;
    });
    setGovernanceIssues(prev => prev.filter(i => i.id !== issueId));
  }, []);

  const runAction = useCallback(async (key: string, action: () => Promise<{ success?: boolean; error?: string }>) => {
    setRunning(key);
    setError(null);
    try {
      const result = await action();
      if (!result.success) throw new Error(result.error || t('errors.action'));
      toast.success(t(`toasts.${key}`));
      await refreshStatus();
    } catch (err) {
      const message = errorMessageFrom(err);
      setError(message);
      toast.error(message);
    } finally {
      setRunning(null);
    }
  }, [refreshStatus, t]);

  const pickAndIngest = useCallback(async (mode: 'files' | 'folder') => {
    const result = await hostApi.dialog.open({
      title: mode === 'files' ? t('dialogs.pickFiles') : t('dialogs.pickFolder'),
      properties: mode === 'files' ? ['openFile', 'multiSelections'] : ['openDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) return;
    await runAction('ingest', () => hostApi.knowledge.ingestFiles({ paths: result.filePaths }));
  }, [runAction, t]);

  const validateOkfBundle = useCallback(async () => {
    const result = await hostApi.dialog.open({
      title: t('dialogs.pickOkfBundle'),
      properties: ['openDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) return;
    const path = result.filePaths[0];
    setRunning('validateOkf');
    setError(null);
    try {
      const validation = await hostApi.knowledge.validateOkfBundle({ path });
      setOkfPath(path);
      setOkfValidation(validation);
      setSelectedOkfConceptIds(new Set(validation.concepts.map((concept) => concept.conceptId)));
      setUtilityPanel('okf');
      if (!validation.success) {
        const message = validation.error || t('errors.okfValidation');
        setError(message);
        toast.error(message);
        return;
      }
      toast.success(t('toasts.validateOkf'));
    } catch (err) {
      const message = errorMessageFrom(err);
      setError(message);
      toast.error(message);
    } finally {
      setRunning(null);
    }
  }, [t]);

  const toggleOkfConcept = useCallback((conceptId: string) => {
    setSelectedOkfConceptIds((current) => {
      const next = new Set(current);
      if (next.has(conceptId)) next.delete(conceptId);
      else next.add(conceptId);
      return next;
    });
  }, []);

  const toggleAllOkfConcepts = useCallback(() => {
    setSelectedOkfConceptIds((current) => {
      if (okfConcepts.length > 0 && okfConcepts.every((concept) => current.has(concept.conceptId))) {
        return new Set();
      }
      return new Set(okfConcepts.map((concept) => concept.conceptId));
    });
  }, [okfConcepts]);

  const importOkfBundle = useCallback(async () => {
    if (!okfPath || !okfValidation) return;
    setRunning('importOkf');
    setError(null);
    try {
      const result = await hostApi.knowledge.importOkfBundle({
        path: okfPath,
        conceptIds: Array.from(selectedOkfConceptIds),
      });
      if (!result.success) throw new Error(result.error || t('errors.okfImport'));
      toast.success(t('toasts.importOkf'));
      await refreshStatus();
    } catch (err) {
      const message = errorMessageFrom(err);
      setError(message);
      toast.error(message);
    } finally {
      setRunning(null);
    }
  }, [okfPath, okfValidation, refreshStatus, selectedOkfConceptIds, t]);

  const searchSerial = useRef(0);
  const searchWiki = useCallback(async (searchTerm?: string) => {
    const term = (searchTerm ?? query).trim();
    if (!term) return;
    const serial = ++searchSerial.current;
    if (searchTerm != null) setQuery(term);
    setWorkbenchTab('library');
    setLibraryView('workspace');
    setRunning('search');
    setError(null);
    try {
      const result = await hostApi.knowledge.search({ query: term, maxResults: 12, corpus: 'wiki', profile: 'local', ...(sourceWorkspace?.id ? { workspaceId: sourceWorkspace.id } : {}) });
      if (serial !== searchSerial.current) return;
      if (!result.success) throw new Error(result.error || t('errors.search'));
      setSearchResult(result);
      setLibrarySearchTerm(term);
      setLibrarySearchActive(true);
    } catch (err) {
      if (serial !== searchSerial.current) return;
      const message = errorMessageFrom(err);
      setError(message);
      toast.error(message);
    } finally {
      if (serial === searchSerial.current) setRunning(null);
    }
  }, [query, sourceWorkspace?.id, t]);

  /** Leaves the search results and lists the current knowledge base again; drops any search in flight. */
  const showLibraryDocuments = useCallback(() => {
    searchSerial.current += 1;
    setRunning(current => (current === 'search' ? null : current));
    setLibrarySearchActive(false);
    setQuery('');
  }, []);

  const addSourceToCurrentSet = useCallback((ref: SourceSetRef | null) => {
    if (!ref) return;
    setCurrentSourceRefs((current) => {
      const next = new Map(current.map((item) => [item.id, item]));
      next.set(ref.id, { ...next.get(ref.id), ...ref });
      return Array.from(next.values());
    });
    if (!sourceSetTitle.trim()) setSourceSetTitle(t('sourceSet.defaultTitle'));
    setSourceSetConflict(null);
  }, [sourceSetTitle, t]);

  const moveSourceInCurrentSet = useCallback((index: number, direction: -1 | 1) => {
    setCurrentSourceRefs((current) => {
      const target = index + direction;
      if (index < 0 || index >= current.length || target < 0 || target >= current.length) return current;
      const next = [...current];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next;
    });
    setSourceSetConflict(null);
  }, []);

  const removeSourceFromCurrentSet = useCallback((id: string) => {
    setCurrentSourceRefs((current) => current.filter((item) => item.id !== id));
    setSourceSetConflict(null);
  }, []);

  const clearCurrentSourceSet = useCallback(() => {
    setCurrentSourceRefs([]);
    setSourceSetTitle('');
    setCurrentSourceSetId(null);
    setSelectedSourceSetBase(null);
    setSourceSetReceipt(null);
    setSourceSetConflict(null);
    sourceSetSaveKeyRef.current = null;
  }, []);

  const saveCurrentSourceSet = useCallback(async (overrideRevision?: string) => {
    if (currentSourceRefs.length === 0) return;
    setRunning('sourceSetSave');
    setError(null);
    try {
      const trimmedTitle = sourceSetTitle.trim() || t('sourceSet.defaultTitle');
      const expectedRevision = overrideRevision ?? (currentSourceSetId ? selectedSourceSetBase?.revision : undefined);
      const workspaceId = selectedSourceSetBase?.workspaceId ?? sourceWorkspace?.id;
      const signature = JSON.stringify({
        id: currentSourceSetId ?? null,
        expectedRevision: expectedRevision ?? null,
        workspaceId: workspaceId ?? null,
        title: trimmedTitle,
        sourceRefs: currentSourceRefs,
      });
      let idempotencyKey = sourceSetSaveKeyRef.current?.signature === signature
        ? sourceSetSaveKeyRef.current.key
        : '';
      if (!idempotencyKey) {
        idempotencyKey = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? `ksop_${crypto.randomUUID()}`
          : `ksop_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
        sourceSetSaveKeyRef.current = { signature, key: idempotencyKey };
      }
      const result = await hostApi.knowledge.saveSourceSet({
        ...(currentSourceSetId ? { id: currentSourceSetId } : {}),
        title: trimmedTitle,
        sourceRefs: currentSourceRefs,
        ...(expectedRevision ? { expectedRevision } : {}),
        idempotencyKey,
        ...(workspaceId ? { metadata: { workspaceId } } : {}),
      });
      if (!result.success && result.conflict) {
        setSourceSetConflict(result.conflict);
        if (result.conflict.currentSourceSet) {
          const latest = result.conflict.currentSourceSet;
          setSourceSets((current) => [latest, ...current.filter((item) => item.id !== latest.id)]);
        }
        sourceSetSaveKeyRef.current = null;
        return;
      }
      if (!result.success || !result.sourceSet) throw new Error(result.error || t('errors.action'));
      setCurrentSourceSetId(result.sourceSet.id);
      setSelectedSourceSetBase(result.sourceSet);
      setSourceSetTitle(result.sourceSet.title);
      setCurrentSourceRefs(result.sourceSet.sourceRefs);
      setSourceSets((current) => [result.sourceSet!, ...current.filter((item) => item.id !== result.sourceSet!.id)]);
      setSourceSetReceipt(result.receipt ?? null);
      setSourceSetConflict(null);
      toast.success(t('sourceSet.saved'));
    } catch (err) {
      const message = errorMessageFrom(err);
      setError(message);
      toast.error(message);
    } finally {
      setRunning(null);
    }
  }, [currentSourceRefs, currentSourceSetId, selectedSourceSetBase?.revision, selectedSourceSetBase?.workspaceId, sourceSetTitle, sourceWorkspace?.id, t]);

  const adoptConflictSourceSet = useCallback(() => {
    if (!sourceSetConflict?.currentSourceSet) return;
    selectSourceSet(sourceSetConflict.currentSourceSet);
  }, [sourceSetConflict]);

  const resubmitConflictSourceSet = useCallback(() => {
    if (!sourceSetConflict?.currentRevision) return;
    if (sourceSetConflict.currentSourceSet) {
      setSelectedSourceSetBase(sourceSetConflict.currentSourceSet);
    }
    void saveCurrentSourceSet(sourceSetConflict.currentRevision);
  }, [saveCurrentSourceSet, sourceSetConflict]);

  const createCatalogSourceSet = useCallback(async (input: { title: string; workspaceId?: string }): Promise<boolean> => {
    const title = input.title.trim();
    if (!title) return false;
    setRunning('sourceSetCreate');
    setError(null);
    try {
      const result = await hostApi.knowledge.saveSourceSet({
        title,
        sourceRefs: [],
        ...(input.workspaceId ? { metadata: { workspaceId: input.workspaceId } } : {}),
      });
      if (!result.success || !result.sourceSet) throw new Error(result.error || t('errors.action'));
      setSourceSets((current) => [result.sourceSet!, ...current.filter((item) => item.id !== result.sourceSet!.id)]);
      toast.success(t('sourceSet.saved'));
      return true;
    } catch (err) {
      const message = errorMessageFrom(err);
      setError(message);
      toast.error(message);
      return false;
    } finally {
      setRunning(null);
    }
  }, [t]);

  const deleteCatalogSourceSet = useCallback(async (sourceSet: KnowledgeSourceSet) => {
    setRunning(`sourceSetDelete:${sourceSet.id}`);
    setError(null);
    try {
      const result = await hostApi.knowledge.deleteSourceSet({ id: sourceSet.id });
      if (!result.success) throw new Error(result.error || t('errors.action'));
      setSourceSets((current) => current.filter((item) => item.id !== sourceSet.id));
      if (currentSourceSetId === sourceSet.id) {
        clearCurrentSourceSet();
      }
      toast.success(t('hub.deleted'));
    } catch (err) {
      const message = errorMessageFrom(err);
      setError(message);
      toast.error(message);
    } finally {
      setRunning(null);
    }
  }, [clearCurrentSourceSet, currentSourceSetId, t]);

  const setCatalogSourceSetWorkspace = useCallback(async (sourceSet: KnowledgeSourceSet, workspaceId?: string) => {
    setRunning(`sourceSetWorkspace:${sourceSet.id}`);
    setError(null);
    try {
      const nextMetadata = { ...(sourceSet.metadata ?? {}) };
      if (workspaceId) {
        nextMetadata.workspaceId = workspaceId;
      } else {
        delete nextMetadata.workspaceId;
      }
      const result = await hostApi.knowledge.saveSourceSet({
        id: sourceSet.id,
        title: sourceSet.title,
        sourceRefs: sourceSet.sourceRefs,
        metadata: nextMetadata,
      });
      if (!result.success || !result.sourceSet) throw new Error(result.error || t('errors.action'));
      setSourceSets((current) => current.map((item) => (item.id === result.sourceSet!.id ? result.sourceSet! : item)));
      toast.success(t('hub.workspaceLinked'));
    } catch (err) {
      const message = errorMessageFrom(err);
      setError(message);
      toast.error(message);
    } finally {
      setRunning(null);
    }
  }, [t]);

  const createStudioArtifact = useCallback(async (artifactType: KnowledgeArtifactType, label: string) => {
    if (currentSourceRefs.length === 0) return;
    setRunning(`studio:${artifactType}`);
    setError(null);
    try {
      const result = await hostApi.knowledge.createArtifactDraft({
        artifactType,
        title: label,
        question: t('studio.question', { artifact: label }),
        sourceRefs: currentSourceRefs,
        ...(currentSourceSetId ? { sourceSetId: currentSourceSetId } : {}),
        ...(semanticSourceSetEnabled ? { semantic: true } : {}),
        ...(sourceWorkspace?.id ? { workspaceId: sourceWorkspace.id } : {}),
      });
      if (!result.success || !result.draft) throw new Error(result.error || t('errors.action'));
      setReviewSelection({ draftId: result.draft.id, proposalId: null });
      setStewardReview(null);
      setUtilityPanel(null);
      setWorkbenchTab('review');
      await refreshGovernance();
      toast.success(t('studio.artifactCreated'));
    } catch (err) {
      const message = errorMessageFrom(err);
      setError(message);
      toast.error(message);
    } finally {
      setRunning(null);
    }
  }, [currentSourceRefs, currentSourceSetId, refreshGovernance, semanticSourceSetEnabled, sourceWorkspace?.id, t]);

  const openResult = useCallback(async (row: SearchRow) => {
    const lookup = getLookup(row);
    if (!lookup) return;
    const serial = ++sourceReadSerialRef.current;
    const sourceRef = (row.sourceRef ?? asRecord(row.citation)?.sourceRef) as import('@shared/knowledge/owner-read-contract').SourceRefV2 | undefined;
    setRunning(`get:${lookup}`);
    setError(null);
    setSelectedPage(null);
    setSelectedRow(null);
    setSelectedLookup('');
    setEditorSource('');
    pendingPassage.current = '';
    setEditorBody('');
    try {
      const result = await hostApi.knowledge.get({ lookup, lineCount: 120, corpus: isExperienceSourceRef(sourceRef) ? 'all' : isMemorySourceRef(sourceRef) ? 'memory' : 'wiki', sourceRef,
        sessionKey: sourceWorkspace?.activeSessionKey, workspaceId: sourceWorkspace?.id });
      if (serial !== sourceReadSerialRef.current) return;
      if (!result.success) throw new Error(result.readDenial ? t('errors.ownerReadDenied') : result.error || t('errors.get'));
      setSelectedPage(result);
      setSelectedRow({ ...row, ...(result.sourceRef ? { sourceRef: result.sourceRef } : {}) });
      setSelectedLookup(lookup);
      const body = getPageBody(result as Record<string, unknown>);
      setEditorTitle(getTitle(row));
      setEditorBody(body);
      setEditorSource(lookup);
      setEditorType('source-note');
      setEditorMode('edit');
      setWorkbenchTab('library');
      setLibraryView('workspace');
      try {
        const provenance = await hostApi.knowledge.recordKnowledgeReference({
          targetId: lookup,
          targetKind: 'wiki-page',
          title: getTitle(row),
          sourceRefs: [{ id: lookup, kind: 'wiki', path: lookup, ...(result.sourceRef ? { sourceRef: result.sourceRef } : {}) }],
          reference: {
            kind: 'search',
            lookup,
            ...(query.trim() ? { query: query.trim() } : {}),
          },
        });
        if (serial === sourceReadSerialRef.current && provenance.success) setSelectedProvenance(provenance.record ?? null);
      } catch {
        setSelectedProvenance(null);
      }
      if (!draftSources.trim()) setDraftSources(getString(row, ['id', 'pageId', 'pagePath', 'path', 'relativePath']) || lookup);
    } catch (err) {
      if (serial !== sourceReadSerialRef.current) return;
      const message = errorMessageFrom(err);
      setError(message);
      toast.error(message);
    } finally {
      if (serial === sourceReadSerialRef.current) setRunning(null);
    }
  }, [draftSources, query, sourceWorkspace?.id, sourceWorkspace?.activeSessionKey, t]);

  useEffect(() => {
    if (restoredLocation.current === location.key) return;
    const search = new URLSearchParams(location.search);
    if (search.get('view') === 'review-queue' && !reviewQueueLoaded) return;
    restoredLocation.current = location.key;
    const state = location.state as { knowledgeContext?: KnowledgeChatContext; knowledgeTitle?: string; knowledgeCitation?: { sourceRef?: import('@shared/knowledge/owner-read-contract').SourceRefV2 }; stewardReview?: KnowledgeStewardReviewResult } | null;
    const context = state?.knowledgeContext;
    if (context?.workspaceId !== undefined && context.workspaceId !== (sourceWorkspace?.id ?? null)) return;
    if (context) {
      setLibraryView('workspace');
      if (typeof context.editorTitle === 'string') setEditorTitle(context.editorTitle);
      if (typeof context.editorBody === 'string') setEditorBody(context.editorBody);
      if (typeof context.editorSource === 'string') setEditorSource(context.editorSource);
      if (typeof context.editorTags === 'string') setEditorTags(context.editorTags);
      if (context.editorType && KNOWLEDGE_TYPES.includes(context.editorType)) setEditorType(context.editorType);
      if (context.editorMode && ['edit', 'preview', 'split'].includes(context.editorMode)) setEditorMode(context.editorMode);
      if (typeof context.query === 'string') setQuery(context.query);
      if (Array.isArray(context.sourceRefs)) setCurrentSourceRefs(context.sourceRefs);
      setCurrentSourceSetId(context.sourceSetId ?? null);
      setSourceSetTitle(context.sourceSetTitle ?? '');
      setSearchResult(context.searchResult ?? null);
      // Leaving the results always clears the query, so an empty query means the rail listed documents.
      setLibrarySearchActive(Boolean(context.searchResult) && typeof context.query === 'string' && context.query.trim() !== '');
      setLibrarySearchTerm(typeof context.query === 'string' ? context.query.trim() : '');
      setSelectedRow(context.selectedRow ?? null);
      setSelectedPage(null);
      if (context.selectedRow && context.editorMode === 'preview') {
        setEditorBody('');
        void openResult({ ...context.selectedRow, ...(asRecord(context.selectedPage)?.sourceRef ? { sourceRef: asRecord(context.selectedPage)!.sourceRef } : {}) });
      }
      setSelectedLookup(context.editorSource ?? '');
    }
    if (search.get('view') === 'review-queue') {
      setWorkbenchTab('review-queue');
      const kind = search.get('kind');
      if (kind === 'inbox' || kind === 'draft' || kind === 'proposal') setReviewQueueFilter(kind);
      const item = reviewQueueItems.find((entry) => entry.kind === kind && entry.id === search.get('id'));
      if (item) {
        openReviewItem(item);
        if (state?.stewardReview && item.kind === 'draft') setStewardReview({ ...state.stewardReview, draftId: item.id });
      }
    } else {
      if (search.get('view') === 'workspace') {
        setLibraryView('workspace');
      }
      const lookup = search.get('lookup');
      if (lookup) {
        setLibraryView('workspace');
        void openResult({ title: state?.knowledgeTitle || lookup, pagePath: lookup, sourceRef: state?.knowledgeCitation?.sourceRef });
      }
    }
  }, [location.key, location.search, location.state, openResult, openReviewItem, reviewQueueItems, reviewQueueLoaded, sourceWorkspace?.id]);

  const createEditorNote = useCallback(() => {
    sourceReadSerialRef.current += 1;
    pendingPassage.current = '';
    setRunning(current => current?.startsWith('get:') ? null : current);
    const title = t('workspace.untitled');
    setEditorTitle(title);
    setEditorBody(makeStarterMarkdown(title));
    setEditorSource('');
    setEditorTags('');
    setEditorType('source-note');
    setSelectedPage(null);
    setSelectedRow(null);
    setSelectedLookup('');
    setEditorMode('edit');
    setWorkbenchTab('library');
    setLibraryView('workspace');
  }, [t]);

  const openCatalogSourceSet = useCallback((sourceSet: KnowledgeSourceSet) => {
    selectSourceSet(sourceSet);
    setLibrarySearchActive(false);
    setQuery('');
    setWorkbenchTab('library');
    setLibraryView('workspace');
    const firstRef = sourceSet.sourceRefs[0];
    if (firstRef) {
      void openResult({
        title: firstRef.label || firstRef.id,
        pagePath: firstRef.path || firstRef.id,
        sourceRef: firstRef.sourceRef,
      });
    }
  }, [openResult]);

  const openVaultWorkspace = useCallback(() => {
    clearCurrentSourceSet();
    setLibrarySearchActive(false);
    setQuery('');
    setWorkbenchTab('library');
    setLibraryView('workspace');
  }, [clearCurrentSourceSet]);

  const sendEditorToReview = useCallback(async () => {
    const title = resolvedEditorTitle;
    const body = editorBody.trim();
    if (!body) return;
    const tags = editorTags
      .split(/\r?\n|,/u)
      .map((item) => item.trim())
      .filter(Boolean);
    setRunning('editorDraft');
    setError(null);
    try {
      const draftResult = await hostApi.knowledge.createDraft({
        title,
        body,
        type: editorType,
        sourceIds: editorSourceIds,
        tags,
        createdBy: 'user',
      });
      if (!draftResult.success || !draftResult.draft) throw new Error(draftResult.error || t('errors.action'));
      const proposalResult = await hostApi.knowledge.proposeChange({
        operation: 'create',
        draftId: draftResult.draft.id,
        reason: t('workspace.reviewReason'),
        sources: editorSourceIds.map((id) => ({ id, kind: 'manual' as const })),
      });
      if (!proposalResult.success) throw new Error(proposalResult.error || t('errors.action'));
      toast.success(t('toasts.createDraft'));
      await refreshGovernance();
      setReviewSelection({ draftId: draftResult.draft.id, proposalId: proposalResult.proposal?.id ?? null });
      setStewardReview(null);
      setWorkbenchTab('review');
      await refreshGovernance();
      if (proposalResult.proposal) {
        setReviewSelection({ draftId: draftResult.draft.id, proposalId: proposalResult.proposal.id });
      }
    } catch (err) {
      const message = errorMessageFrom(err);
      setError(message);
      toast.error(message);
    } finally {
      setRunning(null);
    }
  }, [editorBody, editorSourceIds, editorTags, editorType, refreshGovernance, resolvedEditorTitle, t]);

  const promoteInboxItem = useCallback(async (item?: KnowledgeInboxItem | null) => {
    const target = item ?? selectedInboxItem;
    if (!target) return;
    setRunning(`promoteInbox:${target.id}`);
    setError(null);
    try {
      const result = await hostApi.knowledge.promoteInboxItemToDraft({ id: target.id });
      if (!result.success) throw new Error(result.error || t('errors.action'));
      toast.success(t('toasts.promoteInbox'));
      await refreshGovernance();
      setReviewSelection({ draftId: result.draft?.id ?? null, proposalId: result.proposal?.id ?? null });
      setStewardReview(null);
      setWorkbenchTab('review');
      await refreshGovernance();
      if (result.draft && result.proposal) {
        setReviewSelection({ draftId: result.draft.id, proposalId: result.proposal.id });
      }
    } catch (err) {
      const message = errorMessageFrom(err);
      setError(message);
      toast.error(message);
    } finally {
      setRunning(null);
    }
  }, [refreshGovernance, selectedInboxItem, t]);

  const dismissInboxItem = useCallback(async (item?: KnowledgeInboxItem | null) => {
    const target = item ?? selectedInboxItem;
    if (!target) return;
    setRunning(`dismissInbox:${target.id}`);
    setError(null);
    try {
      const result = await hostApi.knowledge.dismissInboxItem({ id: target.id });
      if (!result.success) throw new Error(result.error || t('errors.action'));
      toast.success(t('toasts.dismissInbox'));
      await refreshGovernance();
      setSelectedInboxId(null);
    } catch (err) {
      const message = errorMessageFrom(err);
      setError(message);
      toast.error(message);
    } finally {
      setRunning(null);
    }
  }, [refreshGovernance, selectedInboxItem, t]);

  const useSelectedResultInDraft = useCallback(() => {
    if (!selectedRow || !selectedPageBody.trim()) return;
    const lookup = selectedLookup || getLookup(selectedRow);
    if (!draftTitle.trim()) setDraftTitle(markdownTitle(selectedPageBody) || getTitle(selectedRow));
    if (!draftSources.trim() && lookup) setDraftSources(lookup);
    if (!draftBody.trim()) setDraftBody(selectedPageBody);
    setWorkbenchTab('drafts');
  }, [draftBody, draftSources, draftTitle, selectedLookup, selectedPageBody, selectedRow]);

  const applyDraft = useCallback(async () => {
    const sourceIds = draftSources
      .split(/\r?\n|,/u)
      .map((item) => item.trim())
      .filter(Boolean);
    const tags = draftTags
      .split(/\r?\n|,/u)
      .map((item) => item.trim())
      .filter(Boolean);
    setRunning('createDraft');
    setError(null);
    try {
      const draftResult = await hostApi.knowledge.createDraft({
        title: draftTitle,
        body: draftBody,
        type: draftType,
        sourceIds,
        tags,
        createdBy: 'user',
      });
      if (!draftResult.success || !draftResult.draft) throw new Error(draftResult.error || t('errors.action'));
      const proposalResult = await hostApi.knowledge.proposeChange({
        operation: 'create',
        draftId: draftResult.draft.id,
        reason: t('draft.defaultProposalReason'),
        sources: sourceIds.map((id) => ({ id, kind: 'manual' as const })),
      });
      if (!proposalResult.success) throw new Error(proposalResult.error || t('errors.action'));
      toast.success(t('toasts.createDraft'));
      await refreshGovernance();
      setReviewSelection({ draftId: draftResult.draft.id, proposalId: proposalResult.proposal?.id ?? null });
      setStewardReview(null);
      setDraftTitle('');
      setDraftBody('');
      setDraftSources('');
      setDraftTags('');
      setDraftType('synthesis');
      setWorkbenchTab('review');
      await refreshGovernance();
      if (proposalResult.proposal) {
        setReviewSelection({ draftId: draftResult.draft.id, proposalId: proposalResult.proposal.id });
      }
    } catch (err) {
      const message = errorMessageFrom(err);
      setError(message);
      toast.error(message);
    } finally {
      setRunning(null);
    }
  }, [draftBody, draftSources, draftTags, draftTitle, draftType, refreshGovernance, t]);

  const askSteward = useCallback(async (draft: KnowledgeDraft | null = selectedDraft) => {
    const target = draft;
    setRunning('stewardReview');
    setError(null);
    try {
      const result = target
        ? await hostApi.knowledge.stewardReview({ draftId: target.id })
        : await hostApi.knowledge.stewardReview({
          title: draftTitle,
          body: draftBody,
          sourceIds: draftSources.split(/\r?\n|,/u).map((item) => item.trim()).filter(Boolean),
          tags: draftTags.split(/\r?\n|,/u).map((item) => item.trim()).filter(Boolean),
        });
      if (!result.success) throw new Error(result.error || t('errors.action'));
      setStewardReview({ ...result, draftId: target?.id });
      toast.success(t('toasts.stewardReview'));
      await refreshGovernance();
    } catch (err) {
      const message = errorMessageFrom(err);
      setError(message);
      toast.error(message);
    } finally {
      setRunning(null);
    }
  }, [draftBody, draftSources, draftTags, draftTitle, refreshGovernance, selectedDraft, t]);

  // Area 5 §3.5 — load the KB role registry for the Configure flow.
  const loadStewardConfig = useCallback(async () => {
    try {
      const result = await hostApi.knowledge.stewardConfigGet();
      if (result.success) setStewardConfig(result);
    } catch {
      // Best-effort: if the registry can't be loaded, the Configure modal
      // simply shows nothing. The steward still works via DEFAULT_REGISTRY.
    }
  }, []);

  // Area 5 §3.5 — change the active default role variant.
  const setStewardDefaultRole = useCallback(async (roleId: string) => {
    setRunning('stewardConfigUpdate');
    try {
      const result = await hostApi.knowledge.stewardConfigUpdate({ defaultRoleId: roleId });
      if (!result.success) throw new Error(result.error || t('errors.action'));
      setStewardConfig({ success: true, registry: result.registry, activeRole: result.registry.roles.find((r) => r.roleId === result.registry.defaultRoleId) });
      toast.success(t('toasts.stewardReview'));
    } catch (err) {
      const message = errorMessageFrom(err);
      toast.error(message);
    } finally {
      setRunning(null);
    }
  }, [t]);

  // Area 5 §3.5 — load the steward registry once on mount so the Configure
  // modal and review-tab steward section have variant metadata available.
  useEffect(() => {
    void loadStewardConfig();
  }, [loadStewardConfig]);

  const createLifecycleProposal = useCallback(async () => {
    const target = lifecycleTarget.trim();
    if (!target || !lifecycleReason.trim()) return;
    const source = lifecycleMergeSource.trim();
    setRunning('lifecyclePropose');
    setError(null);
    setLastApplyResult(null);
    try {
      const draftResult = await hostApi.knowledge.createDraft({
        title: lifecycleTitle.trim() || `${lifecycleOperation} ${target}`,
        body: lifecycleBody.trim(),
        type: 'procedure',
        sourceIds: source ? [source] : [],
        createdBy: 'user',
      });
      if (!draftResult.success || !draftResult.draft) throw new Error(draftResult.error || t('errors.action'));
      const proposalResult = await hostApi.knowledge.proposeChange({
        operation: lifecycleOperation,
        targetPageIds: lifecycleOperation === 'merge' && source ? [target, source] : [target],
        draftId: draftResult.draft.id,
        reason: lifecycleReason.trim(),
        ...(lifecycleOperation === 'update' || lifecycleOperation === 'merge'
          ? { diff: lifecycleBody.trim() }
          : {}),
        sources: [{ id: target, kind: 'wiki' as const }],
      });
      if (!proposalResult.success || !proposalResult.proposal) {
        throw new Error(proposalResult.error || t('errors.action'));
      }
      const previewResult = await hostApi.knowledge.previewChange({ id: proposalResult.proposal.id });
      setLifecyclePreview(previewResult.preview ?? proposalResult.proposal.diff ?? lifecycleBody.trim());
      setReviewSelection({ draftId: draftResult.draft.id, proposalId: proposalResult.proposal.id });
      setWorkbenchTab('review');
      toast.success(t('lifecycle.toasts.proposed'));
      await refreshGovernance();
    } catch (err) {
      const message = errorMessageFrom(err);
      setError(message);
      toast.error(message);
    } finally {
      setRunning(null);
    }
  }, [lifecycleBody, lifecycleMergeSource, lifecycleOperation, lifecycleReason, lifecycleTarget, lifecycleTitle, refreshGovernance, t]);

  const prepareDraftProposal = useCallback(async () => {
    if (!selectedDraft || selectedProposal) return;
    setRunning('proposeChange');
    setError(null);
    try {
      const result = await hostApi.knowledge.proposeChange({
        operation: 'create',
        draftId: selectedDraft.id,
        reason: t('draft.defaultProposalReason'),
        sources: selectedDraft.sourceRefs,
      });
      if (!result.success || !result.proposal) throw new Error(result.error || t('errors.action'));
      const proposalId = result.proposal.id;
      setReviewSelection((selection) => selection.draftId === selectedDraft.id ? { ...selection, proposalId } : selection);
      await refreshGovernance();
    } catch (err) {
      setError(errorMessageFrom(err));
    } finally {
      setRunning(null);
    }
  }, [refreshGovernance, selectedDraft, selectedProposal, t]);

  const reviewAndApply = useCallback(async () => {
    if (!selectedBundle || !selectedDraft || !selectedProposal || selectedProposal.draftId !== selectedDraft.id) return;
    const workspaceId = selectedDraft.workspaceId;
    const principalId = 'operator';
    if (!workspaceId) {
      setError(t('governance.delegations.workspaceRequired'));
      return;
    }
    setRunning('applyReviewedChange');
    setError(null);
    try {
      const reviewResult = await hostApi.knowledge.reviewDraft({ id: selectedDraft.id, action: 'approve', stewardNotes: selectedDraft.stewardNotes });
      if (!reviewResult.success) throw new Error(reviewResult.error || t('errors.action'));
      const grantResult = await hostApi.knowledge.createDelegation({
        workspaceId,
        principalId,
        objectId: `proposal:${selectedBundle.proposalId}`,
        action: 'proposal.apply',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      });
      if (!grantResult.success || !grantResult.delegation) throw new Error(grantResult.error || t('errors.action'));
      // KS-01: single ReviewBundle selection; Host re-reads the bundle and
      // validates digest/revision/workspace/status before the wiki effect.
      let applyResult: Awaited<ReturnType<typeof hostApi.knowledge.applyReviewedChange>> | undefined;
      let applyFailed = false;
      let applyError: unknown;
      try {
        applyResult = await hostApi.knowledge.applyReviewedChange({
          reviewBundleId: selectedBundle.id,
          delegationId: grantResult.delegation.id,
          principalId,
        });
      } catch (error) {
        applyFailed = true;
        applyError = error;
      }
      const revokeResult = await hostApi.knowledge.revokeDelegation({ workspaceId, id: grantResult.delegation.id });
      if (applyResult) setLastApplyResult(applyResult);
      if (applyFailed) throw applyError;
      if (!revokeResult.success) throw new Error(revokeResult.error || t('errors.action'));
      if (!applyResult?.success) throw new Error(applyResult?.error || t('errors.action'));
      setLifecyclePreview(applyResult.receipt ? JSON.stringify(applyResult.receipt, null, 2) : lifecyclePreview);
      toast.success(t('toasts.applyReviewedChange'));
      await refreshGovernance();
    } catch (err) {
      const message = errorMessageFrom(err);
      setError(message);
      toast.error(message);
    } finally {
      setRunning(null);
    }
  }, [lifecyclePreview, refreshGovernance, selectedBundle, selectedDraft, selectedProposal, t]);

  const rejectDraft = useCallback(async () => {
    if (!selectedDraft) return;
    await runAction('rejectDraft', () => hostApi.knowledge.reviewDraft({ id: selectedDraft.id, action: 'reject' }));
    await refreshGovernance();
  }, [refreshGovernance, runAction, selectedDraft]);

  const busy = running != null || loading;
  const vaultItemCount = Object.values(pageCounts).reduce(
    (sum, count) => sum + (typeof count === 'number' ? count : 0),
    0,
  );
  const vaultUpdatedAt = useMemo(() => {
    const timestamps = [
      ...sourceSets.map((item) => item.updatedAt),
      ...drafts.map((item) => item.updatedAt),
      ...inboxItems.map((item) => item.updatedAt),
    ].filter((value): value is string => typeof value === 'string' && value.length > 0);
    timestamps.sort((a, b) => Date.parse(b) - Date.parse(a));
    return timestamps[0] ?? null;
  }, [drafts, inboxItems, sourceSets]);
  const showCatalogHeaderSearch = workbenchTab === 'library' && libraryView === 'catalog';
  const activeCollectionTitle = workbenchTab === 'library' && libraryView === 'workspace'
    ? (sourceSetTitle.trim() || t('hub.localVaultTitle'))
    : null;
  const displayEditorTitle = resolvedEditorTitle;

  return {
    t, status, loading, running, error, setError, keReviewQueueEnabled, query, setQuery,
    searchResult, selectedPage, sourceWorkspace, availableWorkspaces, selectedRow, draftTitle,
    setDraftTitle, draftBody, setDraftBody, draftSources, setDraftSources, draftType, setDraftType,
    draftTags, setDraftTags, editorTitle, setEditorTitle, editorBody, setEditorBody, editorSource,
    editorType, setEditorType, editorTags, setEditorTags, setEditorMode, narrowEditor,
    effectiveEditorMode, sourceSets, currentSourceRefs, sourceSetTitle, setSourceSetTitle,
    semanticSourceSetEnabled, setSemanticSourceSetEnabled, currentSourceSetId, selectedSourceSetBase,
    sourceSetReceipt, sourceSetConflict, moveSourceInCurrentSet, removeSourceFromCurrentSet,
    adoptConflictSourceSet, resubmitConflictSourceSet, libraryView,
    setLibraryView, hubViewMode, setHubViewMode, workbenchTab, setWorkbenchTab, reviewQueueFilter,
    setReviewQueueFilter, reviewQueueQuery, setReviewQueueQuery, utilityPanel, setUtilityPanel,
    assistantOpen, assistantActivity, setAssistantActivity, assistantPresent, assistantContext,
    editorElement, previewElement, capturePassage, openKnowledgeAssistant, selectSourceSet,
    workspaceSourceSets, askBotForSourceSet, closeAssistant, afterAssistantClose, drafts,
    inboxItems, lifecycleOperation, setLifecycleOperation, lifecycleTarget, setLifecycleTarget,
    lifecycleMergeSource, setLifecycleMergeSource, lifecycleTitle, setLifecycleTitle, lifecycleBody,
    setLifecycleBody, lifecycleReason, setLifecycleReason, lifecyclePreview, lastApplyResult,
    receiptHistory, setSelectedInboxId, stewardReview, stewardConfig, showStewardConfig,
    setShowStewardConfig, selectedProvenance, okfPath, okfValidation, selectedOkfConceptIds,
    governanceRunning, governanceIssues, setGovernanceIssues, governanceAuditReport,
    governanceReportUnavailable, governanceAuditScope, setGovernanceAuditScope,
    loadLatestGovernanceReport, handoffGovernanceIssue, delegations, delegationToolEffects,
    governanceContradictions,
    governanceStale, governanceDangling, governanceQualityMetrics, governanceLastChecked,
    runtimeLessons, runtimeLessonsLoading, runtimeSkeletonVisible, runtimeSuggestions,
    selectedRuntimeSuggestionIndex, setSelectedRuntimeSuggestionIndex, runtimeSessionId,
    setRuntimeSessionId, runtimeRejectReason, setRuntimeRejectReason, runtimeConfirmResult,
    runtimeRetrieveIntent, setRuntimeRetrieveIntent, runtimeRetrieveType, setRuntimeRetrieveType,
    runtimeCaptureIntent, setRuntimeCaptureIntent, runtimeCaptureType, setRuntimeCaptureType,
    runtimeCaptureOutcome, setRuntimeCaptureOutcome, runtimeCaptureError, setRuntimeCaptureError,
    runtimeCaptureResult, runtimeDistillResult, runtimeShadowKey, setRuntimeShadowKey,
    runtimeShadowResult, runtimeRetrieveTags, setRuntimeRetrieveTags, runtimeRetrieveResult, rows,
    pageCounts, sourceCounts, warnings, selectedPageBody, ready, statusLabel, groupedInboxItems,
    selectedDraft, selectedInboxItem, selectedProposal, reviewQueueItems, openReviewItem,
    selectedBundle, draftCounts, okfConcepts, selectedOkfCount, okfCanImport, okfAllSelected,
    selectedRuntimeSuggestion, relatedRows, qualityMetricCards, refreshStatus, refreshGovernance,
    refreshRuntimeLessons, requestRuntimeSuggestions, confirmRuntimeSuggestion,
    rejectRuntimeSuggestion, retrieveRuntimePrinciples, captureRuntimeTrajectory, runBatchDistill,
    runShadowEvaluationExport, runGovernanceChecks, runLint, runCompile, dismissGovernanceIssue,
    runAction, pickAndIngest, validateOkfBundle, toggleOkfConcept, toggleAllOkfConcepts,
    importOkfBundle, searchWiki, addSourceToCurrentSet, clearCurrentSourceSet, saveCurrentSourceSet,
    createCatalogSourceSet, deleteCatalogSourceSet, setCatalogSourceSetWorkspace,
    createStudioArtifact, openResult, createEditorNote, openCatalogSourceSet, openVaultWorkspace,
    sendEditorToReview, promoteInboxItem, dismissInboxItem, useSelectedResultInDraft, applyDraft,
    askSteward, setStewardDefaultRole, createLifecycleProposal, prepareDraftProposal,
    reviewAndApply, rejectDraft, busy, vaultItemCount, vaultUpdatedAt, showCatalogHeaderSearch,
    activeCollectionTitle, displayEditorTitle, editorHeading, librarySearchActive, librarySearchTerm,
    showLibraryDocuments,
  };
}

export type KnowledgeWorkspaceController = ReturnType<typeof useKnowledgeWorkspaceController>;

/** Provided by the Knowledge shell so every workbench view reads the same controller. */
export const KnowledgeWorkspaceContext = createContext<KnowledgeWorkspaceController | null>(null);

/** Reads the workbench controller; throws outside `KnowledgeWorkspaceContext.Provider`. */
export function useKnowledgeWorkspace(): KnowledgeWorkspaceController {
  const controller = useContext(KnowledgeWorkspaceContext);
  if (!controller) throw new Error('useKnowledgeWorkspace must be used inside KnowledgeWorkspaceContext.Provider');
  return controller;
}
