import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Knowledge } from '@/pages/Knowledge';
import { composeMarkdownTitle, markdownTitle, splitMarkdownTitle } from '@/pages/Knowledge/knowledge-editor-title';
import {
  applyMarkdownInlineFormat,
  extractDocumentOutline,
  parseLiveMarkdownBlocks,
  toggleMarkdownTaskItem,
  updateLiveMarkdownBlock,
} from '@/pages/Knowledge/knowledge-live-markdown';
import { KnowledgeChat } from '@/pages/Chat/KnowledgeChat';
import { useWorkspacesStore } from '@/stores/workspaces';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

function renderKnowledge(initialEntry = '/knowledge') {
  return render(<MemoryRouter initialEntries={[initialEntry]}><Routes>
    <Route path="/knowledge" element={<Knowledge />} />
    <Route path="/" element={<KnowledgeChat />} />
  </Routes></MemoryRouter>);
}

const hostApiMock = vi.hoisted(() => ({
  status: vi.fn(),
  init: vi.fn(),
  configure: vi.fn(),
  ingestFiles: vi.fn(),
  validateOkfBundle: vi.fn(),
  importOkfBundle: vi.fn(),
  createInboxItem: vi.fn(),
  listInboxItems: vi.fn(),
  updateInboxItem: vi.fn(),
  dismissInboxItem: vi.fn(),
  promoteInboxItemToDraft: vi.fn(),
  search: vi.fn(),
  get: vi.fn(),
  compile: vi.fn(),
  lint: vi.fn(),
  applyDraft: vi.fn(),
  createDraft: vi.fn(),
  listSourceSets: vi.fn(),
  saveSourceSet: vi.fn(),
  deleteSourceSet: vi.fn(),
  answerFromSourceSet: vi.fn(),
  createArtifactDraft: vi.fn(),
  listDrafts: vi.fn(),
  getDraft: vi.fn(),
  updateDraft: vi.fn(),
  reviewDraft: vi.fn(),
  proposeChange: vi.fn(),
  listProposals: vi.fn(),
  listReviewBundles: vi.fn(),
  listGovernanceReceipts: vi.fn(),
  listDelegations: vi.fn(),
  delegationToolEffects: vi.fn(),
  previewChange: vi.fn(),
  applyReviewedChange: vi.fn(),
  createDelegation: vi.fn(),
  revokeDelegation: vi.fn(),
  stewardReview: vi.fn(),
  governanceAudit: vi.fn(),
  getGovernanceAuditReport: vi.fn(),
  recordKnowledgeReference: vi.fn(),
  getProvenance: vi.fn(),
  openVault: vi.fn(),
  stewardConfigGet: vi.fn(),
  stewardConfigUpdate: vi.fn(),
  runtimeLessonsReport: vi.fn(),
  sekbSuggestPrinciples: vi.fn(),
  sekbConfirmPrinciple: vi.fn(),
  sekbRejectSuggestion: vi.fn(),
  sekbRetrieveForTask: vi.fn(),
  recordExperienceExposure: vi.fn(),
  dialogOpen: vi.fn(),
}));

const i18nTest = vi.hoisted(() => ({
  t: ((key: string, _options?: Record<string, unknown>) => key) as (key: string, options?: Record<string, unknown>) => string,
}));

vi.mock('@/lib/host-api', () => ({
  hostApi: {
    knowledge: {
      status: hostApiMock.status,
      init: hostApiMock.init,
      configure: hostApiMock.configure,
      ingestFiles: hostApiMock.ingestFiles,
      validateOkfBundle: hostApiMock.validateOkfBundle,
      importOkfBundle: hostApiMock.importOkfBundle,
      createInboxItem: hostApiMock.createInboxItem,
      listInboxItems: hostApiMock.listInboxItems,
      updateInboxItem: hostApiMock.updateInboxItem,
      dismissInboxItem: hostApiMock.dismissInboxItem,
      promoteInboxItemToDraft: hostApiMock.promoteInboxItemToDraft,
      search: hostApiMock.search,
      get: hostApiMock.get,
      compile: hostApiMock.compile,
      lint: hostApiMock.lint,
      applyDraft: hostApiMock.applyDraft,
      createDraft: hostApiMock.createDraft,
      listSourceSets: hostApiMock.listSourceSets,
      saveSourceSet: hostApiMock.saveSourceSet,
      deleteSourceSet: hostApiMock.deleteSourceSet,
      answerFromSourceSet: hostApiMock.answerFromSourceSet,
      createArtifactDraft: hostApiMock.createArtifactDraft,
      listDrafts: hostApiMock.listDrafts,
      getDraft: hostApiMock.getDraft,
      updateDraft: hostApiMock.updateDraft,
      reviewDraft: hostApiMock.reviewDraft,
      proposeChange: hostApiMock.proposeChange,
      listProposals: hostApiMock.listProposals,
      listReviewBundles: hostApiMock.listReviewBundles,
      listGovernanceReceipts: hostApiMock.listGovernanceReceipts,
      listDelegations: hostApiMock.listDelegations,
      delegationToolEffects: hostApiMock.delegationToolEffects,
      previewChange: hostApiMock.previewChange,
      applyReviewedChange: hostApiMock.applyReviewedChange,
      createDelegation: hostApiMock.createDelegation,
      revokeDelegation: hostApiMock.revokeDelegation,
      stewardReview: hostApiMock.stewardReview,
      governanceAudit: hostApiMock.governanceAudit,
      getGovernanceAuditReport: hostApiMock.getGovernanceAuditReport,
      recordKnowledgeReference: hostApiMock.recordKnowledgeReference,
      getProvenance: hostApiMock.getProvenance,
      openVault: hostApiMock.openVault,
      stewardConfigGet: hostApiMock.stewardConfigGet,
      stewardConfigUpdate: hostApiMock.stewardConfigUpdate,
      runtimeLessonsReport: hostApiMock.runtimeLessonsReport,
      sekbSuggestPrinciples: hostApiMock.sekbSuggestPrinciples,
      sekbConfirmPrinciple: hostApiMock.sekbConfirmPrinciple,
      sekbRejectSuggestion: hostApiMock.sekbRejectSuggestion,
      sekbRetrieveForTask: hostApiMock.sekbRetrieveForTask,
      recordExperienceExposure: hostApiMock.recordExperienceExposure,
    },
    dialog: {
      open: hostApiMock.dialogOpen,
    },
  },
}));

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

const labels: Record<string, string> = {
  title: 'Knowledge',
  subtitle: 'Manage source-backed wiki context for OpenClaw runs.',
  'assistant.title': 'Knowledge Assistant',
  'assistant.subtitle': 'Read what is already in the vault.',
  'assistant.browse': 'Browse docs',
  'assistant.docs': 'Readable docs',
  'assistant.docsHint': 'Start with pages and categories.',
  'assistant.pending': 'Needs review',
  'assistant.pendingHint': 'Captured ideas waiting for a person.',
  'assistant.drafts': 'Editable drafts',
  'assistant.draftsHint': 'Drafts become durable knowledge.',
  'assistant.health': 'Health signals',
  'assistant.healthHint': 'Warnings and audit checks live in the audit center.',
  'assistant.mapTitle': 'What is inside',
  'assistant.mapHint': 'Open a topic to search the vault.',
  'actions.configure': 'Configure',
  'actions.init': 'Initialize',
  'actions.more': 'More actions',
  'actions.content': 'Content',
  'actions.maintenance': 'Maintenance',
  'actions.importFiles': 'Import Files',
  'actions.importFolder': 'Import Folder',
  'actions.validateOkf': 'Validate OKF Bundle',
  'actions.importOkf': 'Import OKF Bundle',
  'actions.compile': 'Compile',
  'actions.lint': 'Lint',
  'actions.openVault': 'Open Vault',
  'status.title': 'Vault Status',
  'status.ready': 'Ready',
  'status.missing': 'Missing',
  'status.vault': 'Vault',
  'status.mode': 'Mode',
  'status.render': 'Render',
  'status.obsidian': 'Obsidian CLI',
  'status.available': 'Available',
  'status.unavailable': 'Unavailable',
  'status.nativeSources': 'Native sources',
  'metrics.sources': 'Sources',
  'metrics.syntheses': 'Syntheses',
  'metrics.entities': 'Entities',
  'metrics.warnings': 'Warnings',
  'search.title': 'Search',
  'search.placeholder': 'Search wiki sources and syntheses',
  'search.empty': 'No matching knowledge found.',
  'search.preview': 'Preview',
  'search.useInDraft': 'Use in draft',
  'okf.title': 'OKF Compatibility',
  'okf.badge': 'OKF v0.1',
  'okf.bundlePath': 'Bundle',
  'okf.concepts': 'Concepts',
  'okf.validConcepts': 'Valid',
  'okf.reservedFiles': 'Reserved',
  'okf.warnings': 'Warnings',
  'okf.errors': 'Errors',
  'okf.typeDistribution': 'Types',
  'okf.selectAll': 'Select all valid concepts',
  'okf.selectedConcepts': '{{count}} selected',
  'tabs.navigation': 'Knowledge primary navigation',
  'tabs.library': 'Library',
  'tabs.reviewQueue': 'Review Queue',
  'review.prepareProposal': 'Prepare proposal',
  'tabs.sources': 'Sources',
  'tabs.inbox': 'Inbox',
  'tabs.drafts': 'Draft Inbox',
  'tabs.review': 'Review',
  'tabs.governance': 'Governance',
  'library.title': 'Library',
  'sources.title': 'Sources',
  'sourceSet.title': 'Current Source Set',
  'sourceSet.savedSets': 'Saved sets',
  'sourceSet.empty': 'Add sources from search results or the current document.',
  'sourceSet.count': '{{count}} sources',
  'sourceSet.save': 'Save Source Set',
  'sourceSet.clear': 'Clear',
  'sourceSet.titlePlaceholder': 'Source Set title',
  'sourceSet.defaultTitle': 'Untitled Source Set',
  'sourceSet.addResult': 'Add to Source Set',
  'sourceSet.saved': 'Source Set saved',
  'sourceSet.receiptReplayed': 'Replayed v{{revision}}',
  'sourceSet.answerBoundary': 'Answers prioritize selected sources; durable writes still require review.',
  'sourceSet.conflictTitleChanged': 'Title changed from "{{previous}}" to "{{next}}"',
  'sourceSet.conflictReordered': 'Member order changed from {{previous}} to {{next}}',
  'studio.title': 'Studio Assistant',
  'studio.summary': 'Summary',
  'studio.faq': 'FAQ',
  'studio.decisionMemo': 'Decision Memo',
  'studio.troubleshootingRecipe': 'Troubleshooting',
  'studio.artifactCreated': 'Studio draft created',
  'studio.question': 'Create a {{artifact}} from the current Source Set.',
  'library.typeHint': 'Filter and browse this knowledge type',
  'library.countLabel': '{{count}} pages',
  'workspace.vault': 'Vault',
  'workspace.newNote': 'New note',
  'workspace.browseTypes': 'Browse by type',
  'workspace.sourceTools': 'Source tools',
  'workspace.localVault': 'Local knowledge vault',
  'workspace.documents': 'Documents',
  'workspace.emptyDocuments': 'Search the vault or create a new Markdown note to begin.',
  'workspace.types': 'Types',
  'workspace.untitled': 'Untitled note',
  'workspace.localDraft': 'local draft',
  'workspace.characters': 'chars',
  'workspace.tagsPlaceholder': 'tags, aliases, project',
  'workspace.submitReview': 'Submit',
  'workspace.reviewReason': 'User-authored Markdown note submitted from the knowledge workspace for review.',
  'workspace.emptyPreview': 'Nothing to preview yet.',
  'workspace.modes.edit': 'Edit',
  'workspace.modes.preview': 'Preview',
  'workspace.modes.split': 'Split',
  'workspace.showSidebar': 'Show documents',
  'workspace.hideSidebar': 'Hide documents',
  'workspace.sourceMode': 'Markdown source view',
  'workspace.sourceModeShort': 'Source',
  'workspace.outline': 'On this page',
  'workspace.livePlaceholder': 'Start writing, or type / to insert a block…',
  'workspace.selectionActions': 'Selection actions',
  'workspace.askSelection': 'Ask assistant',
  'workspace.editSection': 'Edit block',
  'workspace.slash.label': 'Insert block',
  'workspace.slash.h2': 'Heading 2',
  'workspace.slash.task': 'Task list',
  'utility.close': 'Close panel',
  'utility.status.title': 'Vault status',
  'utility.status.description': 'Review Vault status.',
  'utility.okf.title': 'OKF validation',
  'utility.okf.description': 'Review OKF validation.',
  'utility.okf.empty': 'Validate an OKF Bundle first.',
  'utility.sources.title': 'Source tools',
  'utility.sources.description': 'Manage source tools.',
  'librarian.title': 'Knowledge Librarian',
  'librarian.roleId': 'knowledge-librarian',
  'librarian.currentDocument': 'Current document',
  'librarian.noSummary': 'Write or open a Markdown document to give the librarian context.',
  'librarian.openAssistant': 'Open librarian',
  'librarian.askSteward': 'Ask steward',
  'librarian.related': 'Related pages',
  'librarian.noRelated': 'Search results and related pages will appear here.',
  'librarian.boundaries': 'Role boundaries',
  'librarian.boundaryRead': 'Can search and answer with citations.',
  'librarian.boundaryDraft': 'Can prepare drafts and proposals, not silently write the vault.',
  'librarian.boundarySources': 'Must surface missing sources, conflicts, and stale claims.',
  'librarian.modalTitle': 'Knowledge Librarian',
  'librarian.chatTitle': 'Ask the knowledge base',
  'librarian.backToChat': 'Back to chat',
  'librarian.modalSubtitle': 'Ask, organize, and review your Markdown knowledge base.',
  'librarian.writeBoundary': 'The librarian can help organize and draft knowledge.',
  'librarian.askPlaceholder': 'Ask about this vault or the current document',
  'librarian.askButton': 'Ask',
  'librarian.askHint': 'Answers use local knowledge search.',
  'librarian.checkpointSaved': 'Checkpoint saved at {{time}}',
  'librarian.noCheckpoint': 'No local checkpoint yet',
  'librarian.clearThread': 'Clear thread',
  'librarian.threadEmpty': 'Ask a question to search the vault.',
  'librarian.you': 'You',
  'librarian.answerIntro': 'I searched the vault and found {{count}} relevant source(s):',
  'librarian.answerBoundary': 'This is a local retrieval answer.',
  'librarian.answerError': 'I could not query the vault: {{error}}',
  'librarian.noAnswer': 'I could not find a matching page.',
  'librarian.emptyCitation': 'No readable excerpt was available for this source.',
  'librarian.copy': 'Copy message',
  'librarian.copied': 'Copied',
  'librarian.copyFailed': 'Could not copy message.',
  'librarian.citations': 'Citations',
  'librarian.searching': 'Searching local knowledge and reading page previews...',
  'librarian.errorTitle': 'The librarian hit a local retrieval error',
  'librarian.retry': 'Retry',
  'librarian.dismissError': 'Dismiss',
  'librarian.sections.answer': 'Answer',
  'librarian.sections.sources': 'Sources used',
  'librarian.sections.unknowns': 'Unknowns / missing sources',
  'librarian.sections.nextAction': 'Suggested next action',
  'librarian.sections.retrieval': 'Retrieval inspector',
  'librarian.retrieval.query': 'Query',
  'librarian.retrieval.corpus': 'Corpus',
  'librarian.retrieval.roleTag': 'Role tag',
  'librarian.retrieval.resultCount': 'Result count',
  'librarian.retrieval.selectedSources': 'Selected sources',
  'librarian.retrieval.selectedReason': 'Selected from local keyword retrieval',
  'librarian.unknowns.noSources': 'No matching source was found for this answer.',
  'librarian.unknowns.pageSnippetLevel': 'Grounding is page/snippet level.',
  'librarian.groundingStatus.grounded': 'Grounded',
  'librarian.groundingStatus.partial': 'Partial',
  'librarian.groundingStatus.missingSources': 'Missing sources',
  'librarian.confidence': 'Confidence',
  'librarian.candidate.draftTitlePrefix': 'Librarian answer',
  'librarian.candidate.errorExperienceTitlePrefix': 'Error experience',
  'librarian.candidate.stewardTitlePrefix': 'Steward review',
  'librarian.suggestions.summarize.label': 'Summarize current note',
  'librarian.suggestions.summarize.prompt': 'Summarize {{title}}.',
  'librarian.suggestions.related.label': 'Find related pages',
  'librarian.suggestions.related.prompt': 'Find related pages for {{title}}.',
  'librarian.suggestions.gaps.label': 'Review gaps',
  'librarian.suggestions.gaps.prompt': 'Review gaps for {{title}}.',
  'librarian.capabilities.ask.title': 'Ask the vault',
  'librarian.capabilities.ask.body': 'Answer simple questions from knowledge pages.',
  'librarian.capabilities.organize.title': 'Organize notes',
  'librarian.capabilities.organize.body': 'Suggest titles, tags, links, and frontmatter.',
  'librarian.capabilities.review.title': 'Review changes',
  'librarian.capabilities.review.body': 'Hand drafts to the steward.',
  'librarian.actions.searchRelated': 'Find related',
  'librarian.actions.saveDraft': 'Save as Draft',
  'librarian.actions.createErrorExperience': 'Create Error Experience',
  'librarian.actions.sendToSteward': 'Send to Steward',
  'librarian.actions.stewardReview': 'Steward review',
  'librarian.actions.openInbox': 'Open inbox',
  'librarian.actions.submitDraft': 'Submit draft',
  'librarian.suggestions.next.saveDraft': 'Save the grounded answer as a review draft.',
  'librarian.suggestions.next.createErrorExperience': 'Create an error-experience candidate.',
  'librarian.suggestions.next.sendToSteward': 'Ask the Knowledge Steward.',
  'librarian.suggestions.next.broadenSearch': 'Broaden the search.',
  'inbox.title': 'Knowledge Inbox',
  'inbox.pending': 'Pending candidates',
  'inbox.empty': 'No pending knowledge candidates.',
  'inbox.noSelection': 'No inbox item selected.',
  'inbox.noSelectionHint': 'Select a candidate to inspect provenance before promoting it.',
  'inbox.promote': 'Promote to Draft',
  'inbox.dismiss': 'Dismiss',
  'inbox.sources': 'Sources',
  'inbox.noSources': 'No source references attached.',
  'inbox.warnings': 'Warnings',
  'inbox.noWarnings': 'No warnings.',
  'inbox.reason': 'Recommendation',
  'inbox.noReason': 'No recommendation reason recorded.',
  'inbox.boundary': 'Draft review only',
  'inbox.context': 'Capture Context',
  'inbox.statusLabel': 'Status',
  'inbox.missionId': 'Mission',
  'inbox.tick': 'Tick',
  'inbox.tickValue': 'Tick {{tick}}',
  'inbox.outcome': 'Outcome',
  'inbox.temporalityLabel': 'Temporality',
  'inbox.captureKey': 'Capture key',
  'inbox.auditDetails': 'Audit details',
  'inbox.notAvailable': 'Not available',
  'inbox.score': 'Score {{score}}',
  'inbox.percentValue': '{{percent}}%',
  'inbox.evidenceCount': '{{count}} evidence',
  'inbox.warningCount': '{{count}} warning',
  'inbox.status.pending': 'Pending',
  'inbox.status.promoted': 'Promoted',
  'inbox.status.dismissed': 'Dismissed',
  'inbox.temporality.stable': 'Stable',
  'inbox.temporality.versioned': 'Versioned',
  'inbox.temporality.ephemeral': 'Ephemeral',
  'inbox.outcomes.complete': 'Complete',
  'inbox.outcomes.sleeping': 'Sleeping',
  'inbox.outcomes.blocked': 'Blocked',
  'inbox.scoreDimensions.reusability': 'Reusability',
  'inbox.scoreDimensions.uniqueness': 'Uniqueness',
  'inbox.scoreDimensions.confidence': 'Confidence',
  'inbox.sourceKinds.task_ledger': 'Task Ledger',
  'inbox.sourceKinds.trace': 'Trace',
  'inbox.sourceKinds.chat': 'Chat',
  'inbox.sourceKinds.manual': 'Manual',
  'inbox.sourceKinds.other': 'Other',
  'inbox.groups.save': 'Recommended save',
  'inbox.groups.review': 'Needs review',
  'inbox.groups.archive-only': 'Archive only',
  'inbox.triage.title': 'Steward triage',
  'inbox.triage.confidence': '{{confidence}}%',
  'inbox.triage.duplicateOf': 'Duplicate of',
  'inbox.triage.conflictWith': 'Conflicts with',
  'inbox.triage.suggestedEdits': 'Suggested edits',
  'inbox.triage.groups.needs-decision': 'Needs decision',
  'inbox.triage.groups.ready-for-review': 'Ready for review',
  'inbox.triage.groups.possible-duplicate': 'Possible duplicate',
  'inbox.triage.groups.observe': 'Observe',
  'inbox.triage.groups.reject-low-value': 'Low value',
  'inbox.triage.actions.needs-decision': 'Needs decision',
  'inbox.triage.actions.ready-for-review': 'Ready for review',
  'inbox.triage.actions.possible-duplicate': 'Possible duplicate',
  'inbox.triage.actions.observe': 'Observe',
  'inbox.triage.actions.reject-low-value': 'Low value',
  'inbox.recommendations.save': 'Save',
  'inbox.recommendations.review': 'Review',
  'inbox.recommendations.archive-only': 'Archive only',
  'inbox.kinds.chat-session': 'Chat',
  'inbox.kinds.task-ledger': 'Task Ledger',
  'inbox.kinds.clawgraph': 'ClawGraph',
  'inbox.kinds.file': 'File',
  'inbox.kinds.okf': 'OKF',
  'inbox.kinds.manual': 'Manual',
  'inbox.kinds.wiki-result': 'Wiki',
  'provenance.references': '1 reference',
  'types.source-note': 'Source Notes',
  'types.synthesis': 'Syntheses',
  'types.decision': 'Decisions',
  'types.architecture': 'Architecture',
  'types.command': 'Commands',
  'types.troubleshooting': 'Troubleshooting',
  'types.glossary': 'Glossary',
  'types.procedure': 'Procedures',
  'draft.title': 'Draft Inbox',
  'draft.titleLabel': 'Title',
  'draft.typeLabel': 'Type',
  'draft.sourcesLabel': 'Source IDs',
  'draft.tagsLabel': 'Tags',
  'draft.bodyLabel': 'Body',
  'draft.apply': 'Apply Draft',
  'draft.create': 'Create Draft',
  'draft.askSteward': 'Ask Steward to Review',
  'draft.empty': 'No knowledge drafts yet.',
  'draft.defaultProposalReason': 'User-created knowledge draft awaiting explicit review and apply.',
  'draft.status.draft': 'Draft',
  'draft.status.steward_reviewed': 'Reviewed',
  'draft.status.approved': 'Approved',
  'draft.status.rejected': 'Rejected',
  'draft.status.applied': 'Applied',
  'review.title': 'Review / Diff',
  'review.noDraft': 'No draft selected.',
  'review.diffTitle': 'Change Preview',
  'review.noProposal': 'No proposal selected.',
  'review.confirmationBoundary': 'Agents and the Knowledge Steward can only prepare drafts or proposals. Applying knowledge requires this explicit user confirmation.',
  'review.approveAndApply': 'Approve and Apply',
  'review.reject': 'Reject',
  'governance.title': 'Governance',
  'governance.openAudit': 'Audit Center',
  'governance.backToLibrary': 'Back to Library',
  'governance.readOnlyBadge': 'Agent read-only by default',
  'governance.steward': 'Knowledge Steward',
  'governance.stewardDescription': 'A role-first slot.',
  'governance.permissions': 'Permission Boundary',
  'governance.permissionsDescription': 'Chat knowledge scope only grants search/get access.',
  'governance.lastReview': 'Latest Steward Review',
  'governance.noReview': 'No steward review has run.',
  'governance.runHealthCheck': 'Run Health Check',
  'governance.healthAudit.loadLatest': 'Read latest report',
  'governance.healthAudit.scopeLabel': 'Scope',
  'governance.healthAudit.projectScope': 'Current workspace',
  'governance.healthAudit.status.partial': 'Partial',
  'governance.healthAudit.checks.lint': 'Lint preview',
  'governance.healthAudit.checkStatus.failed': 'Failed',
  'governance.healthAudit.issueKinds.exact_duplicate': 'Exact duplicate',
  'governance.healthAudit.handoff.proposal': 'Prepare proposal',
  'governance.runLint': 'Run Lint',
  'governance.runCompile': 'Run Compile',
  'governance.checking': 'Checking...',
  'governance.contradictions': 'Contradictions',
  'governance.stale': 'Stale Pages',
  'governance.dangling': 'Orphan Pages',
  'governance.noIssues': 'No issues detected',
  'governance.qualityMetrics.title': 'Quality Metrics',
  'governance.qualityMetrics.description': 'Compact health signals.',
  'governance.qualityMetrics.pendingAudit': 'Run health check',
  'governance.qualityMetrics.sourceAudit': 'Audit result',
  'governance.qualityMetrics.affected': '{{count}} affected item(s)',
  'governance.qualityMetrics.severity.info': 'Info',
  'governance.qualityMetrics.severity.warning': 'Warning',
  'governance.qualityMetrics.severity.error': 'Error',
  'governance.qualityMetrics.kinds.stale_cards': 'Stale cards',
  'governance.qualityMetrics.kinds.duplicate_clusters': 'Duplicate clusters',
  'governance.qualityMetrics.kinds.source_gaps': 'Source gaps',
  'governance.qualityMetrics.kinds.unreferenced_pages': 'Unreferenced pages',
  'governance.qualityMetrics.kinds.low_confidence_high_hit_cards': 'Low-confidence high-hit cards',
  'governance.qualityMetrics.kinds.high_dismissal_cards': 'High-dismissal cards',
  'governance.qualityMetrics.hints.stale_cards': 'Cards or pages with stale signals.',
  'governance.qualityMetrics.hints.duplicate_clusters': 'Potentially duplicated knowledge entries.',
  'governance.qualityMetrics.hints.source_gaps': 'Items missing usable provenance.',
  'governance.qualityMetrics.hints.unreferenced_pages': 'Pages not connected to other reviewed knowledge.',
  'governance.qualityMetrics.hints.low_confidence_high_hit_cards': 'Experience cards that fire often despite low confidence.',
  'governance.qualityMetrics.hints.high_dismissal_cards': 'Experience cards users dismiss more than they accept.',
  'governance.suggestions': 'Steward Suggestions',
  'governance.lastCheck': 'Last checked: {{time}}',
  'governance.dismissAll': 'Dismiss All',
  'governance.allClear': 'All Clear',
  'governance.allClearHint': 'No governance issues detected.',
  'governance.lintComplete': 'Lint complete',
  'governance.compileComplete': 'Compile complete',
  'dialogs.pickFiles': 'Import knowledge files',
  'dialogs.pickFolder': 'Import a knowledge folder',
  'dialogs.pickOkfBundle': 'Select an OKF bundle folder',
  'toasts.init': 'Knowledge vault initialized',
  'toasts.ingest': 'Knowledge imported',
  'toasts.validateOkf': 'OKF bundle validated',
  'toasts.importOkf': 'OKF concepts imported',
  'toasts.compile': 'Knowledge compiled',
  'toasts.lint': 'Knowledge lint complete',
  'toasts.applyDraft': 'Draft applied',
  'toasts.createDraft': 'Draft created for review',
  'toasts.promoteInbox': 'Inbox item promoted to draft',
  'toasts.dismissInbox': 'Inbox item dismissed',
  'toasts.stewardReview': 'Steward review updated',
  'toasts.applyReviewedChange': 'Reviewed change applied',
  'toasts.rejectDraft': 'Draft rejected',
  'toasts.librarianDraft': 'Librarian draft created',
  'toasts.librarianErrorExperience': 'Error experience candidate created',
  'toasts.librarianSteward': 'Steward review prepared',
  'errors.status': 'Failed to load knowledge status.',
  'errors.action': 'Knowledge action failed.',
  'errors.okfValidation': 'OKF validation failed.',
  'errors.okfImport': 'OKF import failed.',
  'errors.search': 'Search failed.',
  'errors.get': 'Failed to load knowledge page.',
  'common:actions.refresh': 'Refresh',
};

i18nTest.t = (key: string, options?: Record<string, unknown>) => {
  const template = labels[key] ?? key;
  return template.replace(/\{\{(\w+)\}\}/g, (_match: string, name: string) => String(options?.[name] ?? ''));
};

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>();
  return {
    ...actual,
    useTranslation: () => ({
      t: i18nTest.t,
    }),
  };
});

describe('Knowledge page', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    cleanup();
    window.localStorage.clear();
    useWorkspacesStore.setState({ profiles: [], activeWorkspaceId: null, activeWorkspace: null });
    hostApiMock.status.mockReset();
    hostApiMock.init.mockReset();
    hostApiMock.configure.mockReset();
    hostApiMock.ingestFiles.mockReset();
    hostApiMock.validateOkfBundle.mockReset();
    hostApiMock.importOkfBundle.mockReset();
    hostApiMock.createInboxItem.mockReset();
    hostApiMock.listInboxItems.mockReset();
    hostApiMock.updateInboxItem.mockReset();
    hostApiMock.dismissInboxItem.mockReset();
    hostApiMock.promoteInboxItemToDraft.mockReset();
    hostApiMock.search.mockReset();
    hostApiMock.get.mockReset();
    hostApiMock.compile.mockReset();
    hostApiMock.lint.mockReset();
    hostApiMock.applyDraft.mockReset();
    hostApiMock.createDraft.mockReset();
    hostApiMock.listSourceSets.mockReset();
    hostApiMock.saveSourceSet.mockReset();
    hostApiMock.deleteSourceSet.mockReset();
    hostApiMock.answerFromSourceSet.mockReset();
    hostApiMock.createArtifactDraft.mockReset();
    hostApiMock.listDrafts.mockReset();
    hostApiMock.getDraft.mockReset();
    hostApiMock.updateDraft.mockReset();
    hostApiMock.reviewDraft.mockReset();
    hostApiMock.proposeChange.mockReset();
    hostApiMock.listProposals.mockReset();
    hostApiMock.listReviewBundles.mockReset();
    hostApiMock.listGovernanceReceipts.mockResolvedValue({ success: true, receipts: [] });
    hostApiMock.listDelegations.mockReset().mockResolvedValue({ success: true, delegations: [] });
    hostApiMock.delegationToolEffects.mockReset().mockResolvedValue({ success: true, toolEffects: [] });
    hostApiMock.previewChange.mockReset();
    hostApiMock.applyReviewedChange.mockReset();
    hostApiMock.createDelegation.mockReset().mockResolvedValue({
      success: true,
      delegation: {
        id: 'delegation-test', workspaceId: 'default', objectId: 'proposal:proposal-1',
        action: 'proposal.apply', principalId: 'operator', issuedAt: '2026-11-30T00:00:00.000Z',
        expiresAt: '2026-11-30T00:01:00.000Z',
      },
    });
    hostApiMock.revokeDelegation.mockReset().mockResolvedValue({ success: true });
    hostApiMock.stewardReview.mockReset();
    hostApiMock.governanceAudit.mockReset();
    hostApiMock.getGovernanceAuditReport.mockReset().mockResolvedValue({ success: true, available: false });
    hostApiMock.recordKnowledgeReference.mockReset();
    hostApiMock.getProvenance.mockReset();
    hostApiMock.openVault.mockReset();
    hostApiMock.stewardConfigGet.mockReset();
    hostApiMock.stewardConfigUpdate.mockReset();
    hostApiMock.runtimeLessonsReport.mockReset();
    hostApiMock.sekbSuggestPrinciples.mockReset();
    hostApiMock.sekbConfirmPrinciple.mockReset();
    hostApiMock.sekbRejectSuggestion.mockReset();
    hostApiMock.sekbRetrieveForTask.mockReset();
    hostApiMock.recordExperienceExposure.mockReset().mockResolvedValue({ success: true, recorded: 1 });
    hostApiMock.dialogOpen.mockReset();

    hostApiMock.status.mockResolvedValue({
      success: true,
      status: {
        vaultExists: false,
        vaultPath: 'C:/clawx/wiki',
        vaultMode: 'isolated',
        renderMode: 'native',
        pageCounts: { source: 1, synthesis: 0 },
        sourceCounts: { native: 1 },
        warnings: [],
        obsidianCli: { available: false },
      },
    });
    hostApiMock.init.mockResolvedValue({ success: true });
    hostApiMock.configure.mockResolvedValue({ success: true });
    hostApiMock.runtimeLessonsReport.mockResolvedValue({
      success: true,
      available: true,
      counts: { trajectories: 2, undistilledTrajectories: 2, activePrinciples: 0 },
      undistilled: [{
        trajectory_id: 'traj-runtime-1',
        created_at: '2026-07-29T00:00:00.000Z',
        task_intent: 'Preserve review boundaries',
        task_type: 'knowledge-ui',
        context_fingerprint: ['knowledge', 'review'],
        outcome: 'success',
        error_signature: null,
      }],
      activePrinciples: [],
      indexPreview: '',
      evidence: {},
    });
    hostApiMock.sekbSuggestPrinciples.mockResolvedValue({
      success: true,
      available: true,
      mode: 'deterministic',
      suggestions: [{
        cluster_summary: 'Keep knowledge changes reviewable.',
        source_trajectory_ids: ['traj-runtime-1'],
        suggested_principle: {
          title: 'Review before durable knowledge writes',
          condition: 'A runtime lesson is proposed for reuse.',
          action: 'Show the proposal and require explicit confirmation.',
          reason: 'Suggestion generation is not durable approval.',
          task_types: ['knowledge-ui'],
          context_tags: ['knowledge', 'review'],
          criticality: 'high',
        },
        confidence: 0.91,
      }, {
        cluster_summary: 'Reject low-value candidates.',
        source_trajectory_ids: ['traj-runtime-2'],
        suggested_principle: {
          title: 'Reject sparse runtime lessons',
          condition: 'A candidate lacks reusable evidence.',
          action: 'Reject it without promotion.',
          reason: 'Sparse evidence should not enter durable knowledge.',
        },
        confidence: 0.72,
      }],
    });
    hostApiMock.sekbConfirmPrinciple.mockResolvedValue({
      success: true,
      available: true,
      principleId: 'principle-runtime-1',
      dcsWrite: 'written',
      principleOnly: false,
    });
    hostApiMock.sekbRejectSuggestion.mockResolvedValue({ success: true, available: true });
    hostApiMock.sekbRetrieveForTask.mockResolvedValue({
      experienceExposureId: "ui-receipt",
      success: true,
      available: true,
      principles: [{
        principle_id: 'principle-runtime-1',
        title: 'Review before durable knowledge writes',
        condition: 'A runtime lesson is proposed for reuse.',
        action: 'Show the proposal and require explicit confirmation.',
        reason: 'Suggestion generation is not durable approval.',
        retrieval_count: 1,
      }],
      injection: '## Runtime Lessons\n- Review before durable knowledge writes',
    });
    hostApiMock.ingestFiles.mockResolvedValue({ success: true, items: [], scanned: 1, imported: 1, failed: 0 });
    hostApiMock.validateOkfBundle.mockResolvedValue({
      success: true,
      bundleId: 'okf-test',
      bundlePath: 'C:/okf',
      okfVersion: '0.1',
      summary: {
        scannedFiles: 4,
        markdownFiles: 4,
        conceptFiles: 2,
        validConcepts: 2,
        reservedFiles: 2,
        warnings: 1,
        errors: 0,
        truncated: false,
      },
      typeDistribution: { architecture: 1, decision: 1 },
      concepts: [{
        conceptId: 'guides/alpha',
        filePath: 'C:/okf/guides/alpha.md',
        frontmatter: { type: 'architecture', title: 'Alpha', resource: 'local', timestamp: '2026-06-20' },
        bodyPreview: 'Alpha architecture note.',
        links: ['missing.md'],
        citations: [],
        warnings: [{ code: 'brokenLink', message: 'Broken OKF link: missing.md', conceptId: 'guides/alpha' }],
      }, {
        conceptId: 'beta',
        filePath: 'C:/okf/beta.md',
        frontmatter: { type: 'decision', title: 'Beta' },
        bodyPreview: 'Beta decision note.',
        links: [],
        citations: [],
        warnings: [],
      }],
      warnings: [{ code: 'brokenLink', message: 'Broken OKF link: missing.md', conceptId: 'guides/alpha' }],
      errors: [],
    });
    hostApiMock.importOkfBundle.mockResolvedValue({
      success: true,
      bundleId: 'okf-test',
      bundlePath: 'C:/okf',
      imported: 1,
      skipped: 1,
      failed: 0,
      items: [{ conceptId: 'guides/alpha', inputPath: 'C:/okf/guides/alpha.md', pageId: 'alpha' }],
      mappingPath: 'C:/config/knowledge/okf/bundles/okf-test.json',
    });
    hostApiMock.listInboxItems.mockResolvedValue({
      success: true,
      items: [{
        id: 'inbox-1',
        title: 'Task decision candidate',
        body: 'Use Knowledge Inbox before writing formal wiki pages.',
        kind: 'task-ledger',
        type: 'decision',
        status: 'pending',
        sourceIds: ['task-1', 'trace:trace-loop'],
        sourceRefs: [
          { id: 'task-1', kind: 'task_ledger', label: 'Task Ledger decision' },
          { id: 'trace:trace-loop', kind: 'trace', label: 'Mission trace' },
        ],
        tags: ['governance'],
        workspaceId: null,
        agentId: null,
        createdBy: 'agent',
        warnings: ['Needs user review before writing.'],
        metadata: {
          mvpVersion: 'knowledge-interaction-mvp-1',
          recommendation: 'save',
          score: { reusability: 0.82, uniqueness: 0.5, confidence: 0.86, overall: 0.77 },
          temporality: 'stable',
          reason: 'Mission completed with reusable evidence-backed knowledge.',
          missionId: 'mission-1',
          tick: 1,
          outcome: 'complete',
          evidenceRefs: ['task-1', 'trace:trace-loop'],
          captureKey: 'mission:mission-1:tick:1:knowledge:abcdef0123456789',
          triage: {
            action: 'ready-for-review',
            confidence: 0.76,
            reason: 'Candidate has a clear type and source evidence for manual draft review.',
          },
        },
        createdAt: '2026-06-20T00:00:00.000Z',
        updatedAt: '2026-06-20T00:00:00.000Z',
      }, {
        id: 'inbox-2',
        title: 'Review candidate',
        body: 'Mission produced a reusable lesson, but evidence needs a person.',
        kind: 'chat-session',
        type: 'synthesis',
        status: 'pending',
        sourceIds: ['session-1'],
        sourceRefs: [{ id: 'session-1', kind: 'chat', label: 'Mission session' }],
        tags: ['governance'],
        workspaceId: null,
        agentId: null,
        createdBy: 'agent',
        warnings: [],
        metadata: {
          mvpVersion: 'knowledge-interaction-mvp-1',
          recommendation: 'review',
          score: { reusability: 0.62, uniqueness: 0.5, confidence: 0.55, overall: 0.57 },
          temporality: 'stable',
          reason: 'Mission produced a reusable lesson, but evidence or validation needs user review.',
          missionId: 'mission-2',
          tick: 1,
          outcome: 'sleeping',
          evidenceRefs: ['session-1'],
          captureKey: 'mission:mission-2:tick:1:knowledge:abcdef0123456790',
          triage: {
            action: 'needs-decision',
            confidence: 0.78,
            reason: 'Candidate has warnings or review notes that need a human decision.',
            suggestedEdits: ['Confirm source coverage before promotion.'],
          },
        },
        createdAt: '2026-06-20T00:00:00.000Z',
        updatedAt: '2026-06-20T00:00:00.000Z',
      }, {
        id: 'inbox-3',
        title: 'Failure lesson',
        body: 'Mission failed but the troubleshooting note may still be worth archiving.',
        kind: 'task-ledger',
        type: 'troubleshooting',
        status: 'pending',
        sourceIds: ['trace:failure'],
        sourceRefs: [{ id: 'trace:failure', kind: 'trace', label: 'Failure trace' }],
        tags: ['governance'],
        workspaceId: null,
        agentId: null,
        createdBy: 'agent',
        warnings: [],
        metadata: {
          mvpVersion: 'knowledge-interaction-mvp-1',
          recommendation: 'archive-only',
          score: { reusability: 0.58, uniqueness: 0.5, confidence: 0.48, overall: 0.52 },
          temporality: 'ephemeral',
          reason: 'Mission did not fully succeed; keep the lesson reviewable without formal wiki writes.',
          missionId: 'mission-3',
          tick: 1,
          outcome: 'blocked',
          evidenceRefs: ['trace:failure'],
          captureKey: 'mission:mission-3:tick:1:knowledge:abcdef0123456791',
          triage: {
            action: 'reject-low-value',
            confidence: 0.81,
            reason: 'Candidate is too sparse to promote without more context.',
            suggestedEdits: ['Add verification evidence before reviewing.'],
          },
        },
        createdAt: '2026-06-20T00:00:00.000Z',
        updatedAt: '2026-06-20T00:00:00.000Z',
      }, {
        id: 'inbox-4',
        title: 'Legacy candidate',
        body: 'Older inbox item without MVP metadata should remain reviewable.',
        kind: 'manual',
        type: 'synthesis',
        status: 'pending',
        sourceIds: ['legacy-source'],
        sourceRefs: [{ id: 'legacy-source', kind: 'manual', label: 'Legacy source' }],
        tags: [],
        workspaceId: null,
        agentId: null,
        createdBy: 'agent',
        warnings: [],
        metadata: {
          triage: {
            action: 'possible-duplicate',
            confidence: 0.74,
            duplicateOf: 'inbox-1',
            reason: 'Candidate overlaps with "Task decision candidate".',
            suggestedEdits: ['Compare with the existing candidate before promotion.'],
          },
        },
        createdAt: '2026-06-20T00:00:00.000Z',
        updatedAt: '2026-06-20T00:00:00.000Z',
      }],
    });
    hostApiMock.promoteInboxItemToDraft.mockResolvedValue({
      success: true,
      item: { id: 'inbox-1', status: 'promoted' },
      draft: {
        id: 'draft-inbox-1',
        title: 'Task decision candidate',
        body: 'Use Knowledge Inbox before writing formal wiki pages.',
        type: 'decision',
        status: 'draft',
        sourceIds: ['task-1'],
        sourceRefs: [],
        tags: ['governance'],
        workspaceId: null,
        agentId: null,
        createdBy: 'agent',
        createdAt: '2026-06-20T00:00:00.000Z',
        updatedAt: '2026-06-20T00:00:00.000Z',
      },
      proposal: {
        id: 'proposal-inbox-1',
        operation: 'create',
        status: 'proposed',
        draftId: 'draft-inbox-1',
        reason: 'Knowledge Inbox item promoted to an editable draft for explicit review and apply.',
        sources: [{ id: 'task-1', kind: 'task_ledger' }],
        requiresUserConfirmation: true,
        createdAt: '2026-06-20T00:00:00.000Z',
        updatedAt: '2026-06-20T00:00:00.000Z',
      },
    });
    hostApiMock.dismissInboxItem.mockResolvedValue({ success: true, item: { id: 'inbox-1', status: 'dismissed' } });
    hostApiMock.recordKnowledgeReference.mockResolvedValue({
      success: true,
      record: {
        id: 'kpv-1',
        targetId: 'notes/decision.md',
        targetKind: 'wiki-page',
        title: 'Decision',
        sourceRefs: [{ id: 'notes/decision.md', kind: 'wiki', path: 'notes/decision.md' }],
        references: [{ id: 'ref-1', kind: 'search', lookup: 'notes/decision.md', timestamp: '2026-06-20T00:00:00.000Z' }],
        createdAt: '2026-06-20T00:00:00.000Z',
        updatedAt: '2026-06-20T00:00:00.000Z',
      },
    });
    hostApiMock.search.mockResolvedValue({
      success: true,
      results: [{ pagePath: 'notes/decision.md', title: 'Decision', snippet: 'Use native wiki.' }],
    });
    hostApiMock.get.mockResolvedValue({ success: true, content: '# Decision\nUse native wiki.' });
    hostApiMock.compile.mockResolvedValue({ success: true });
    hostApiMock.lint.mockResolvedValue({ success: true });
    hostApiMock.applyDraft.mockResolvedValue({ success: true });
    hostApiMock.listDrafts.mockResolvedValue({
      success: true,
      drafts: [{
        id: 'draft-1',
        title: 'Session synthesis',
        body: 'Use native wiki for the MVP.',
        type: 'synthesis',
        status: 'draft',
        sourceIds: ['notes/decision.md'],
        sourceRefs: [],
        tags: [],
        workspaceId: 'default',
        agentId: null,
        createdBy: 'user',
        createdAt: '2026-06-19T00:00:00.000Z',
        updatedAt: '2026-06-19T00:00:00.000Z',
      }],
    });
    hostApiMock.listProposals.mockResolvedValue({
      success: true,
      proposals: [{
        id: 'proposal-1',
        operation: 'create',
        status: 'proposed',
        draftId: 'draft-1',
        reason: 'User-created knowledge draft awaiting explicit review and apply.',
        sources: [{ id: 'notes/decision.md', kind: 'manual' }],
        requiresUserConfirmation: true,
        createdAt: '2026-06-19T00:00:00.000Z',
        updatedAt: '2026-06-19T00:00:00.000Z',
      }],
    });
    hostApiMock.listReviewBundles.mockResolvedValue({
      success: true,
      bundles: [{
        id: 'kb_proposal-1_draft-1',
        draftId: 'draft-1',
        proposalId: 'proposal-1',
        operation: 'create',
        status: 'proposed',
        draftStatus: 'draft',
        draft: {
          id: 'draft-1',
          title: 'Session synthesis',
          body: 'Use native wiki for the MVP.',
          type: 'synthesis',
          status: 'draft',
          sourceIds: ['notes/decision.md'],
          sourceRefs: [],
          tags: [],
          workspaceId: 'default',
          agentId: null,
          createdBy: 'user',
          createdAt: '2026-06-19T00:00:00.000Z',
          updatedAt: '2026-06-19T00:00:00.000Z',
        },
        proposal: {
          id: 'proposal-1',
          operation: 'create',
          status: 'proposed',
          draftId: 'draft-1',
          reason: 'User-created knowledge draft awaiting explicit review and apply.',
          sources: [{ id: 'notes/decision.md', kind: 'manual' }],
          requiresUserConfirmation: true,
          createdAt: '2026-06-19T00:00:00.000Z',
          updatedAt: '2026-06-19T00:00:00.000Z',
        },
      }],
    });
    hostApiMock.createDraft.mockResolvedValue({
      success: true,
      draft: {
        id: 'draft-1',
        title: 'Session synthesis',
        body: 'Use native wiki for the MVP.',
        type: 'synthesis',
        status: 'draft',
        sourceIds: ['notes/decision.md'],
        sourceRefs: [],
        tags: [],
        workspaceId: null,
        agentId: null,
        createdBy: 'user',
        createdAt: '2026-06-19T00:00:00.000Z',
        updatedAt: '2026-06-19T00:00:00.000Z',
      },
    });
    hostApiMock.listSourceSets.mockResolvedValue({
      success: true,
      sourceSets: [],
    });
    hostApiMock.saveSourceSet.mockResolvedValue({
      success: true,
      sourceSet: {
        id: 'ks-1',
        title: 'Decision sources',
        sourceRefs: [{ id: 'notes/decision.md', kind: 'wiki', path: 'notes/decision.md', label: 'Decision' }],
        createdAt: '2026-07-04T00:00:00.000Z',
        updatedAt: '2026-07-04T00:00:00.000Z',
      },
    });
    hostApiMock.answerFromSourceSet.mockResolvedValue({
      success: true,
      question: 'Why use native wiki?',
      answer: 'Answer grounded in 1 selected source.\nDecision: Use native wiki.',
      sources: [{ id: 'notes/decision.md', lookup: 'notes/decision.md', title: 'Decision', excerpt: 'Use native wiki.' }],
      unknowns: ['Grounding is page/snippet level.'],
      suggestedNextActions: ['Create a Studio artifact draft when the synthesis looks useful.'],
      groundingStatus: 'grounded',
      confidence: 0.78,
      retrievalDiagnostics: {
        query: 'Why use native wiki?',
        corpus: 'wiki',
        mode: 'source-set',
        backend: 'fallback-keyword',
        resultCount: 1,
        selectedCount: 1,
        reason: 'explicit Source Set selection',
        items: [],
      },
    });
    hostApiMock.createArtifactDraft.mockResolvedValue({
      success: true,
      draft: {
        id: 'artifact-draft-1',
        title: 'Decision memo',
        body: '## Sources used\nDecision',
        type: 'decision',
        status: 'draft',
        sourceIds: ['notes/decision.md'],
        sourceRefs: [{ id: 'notes/decision.md', kind: 'wiki', path: 'notes/decision.md', label: 'Decision' }],
        tags: ['studio-artifact', 'decision-memo'],
        workspaceId: null,
        agentId: null,
        createdBy: 'agent',
        createdAt: '2026-07-04T00:00:00.000Z',
        updatedAt: '2026-07-04T00:00:00.000Z',
      },
    });
    hostApiMock.proposeChange.mockResolvedValue({
      success: true,
      proposal: {
        id: 'proposal-1',
        operation: 'create',
        status: 'proposed',
        draftId: 'draft-1',
        reason: 'User-created knowledge draft awaiting explicit review and apply.',
        sources: [{ id: 'notes/decision.md', kind: 'manual' }],
        requiresUserConfirmation: true,
        createdAt: '2026-06-19T00:00:00.000Z',
        updatedAt: '2026-06-19T00:00:00.000Z',
      },
    });
    hostApiMock.reviewDraft.mockResolvedValue({ success: true, draft: { id: 'draft-1', status: 'approved' } });
    hostApiMock.applyReviewedChange.mockResolvedValue({ success: true });
    hostApiMock.createInboxItem.mockResolvedValue({ success: true, item: { id: 'inbox-1' } });
    hostApiMock.stewardReview.mockResolvedValue({
      success: true,
      type: 'synthesis',
      tags: ['synthesis'],
      warnings: ['Missing source references. User confirmation is still required before writing.'],
      notes: 'Advisory only.',
      config: {
        enabled: true,
        roleId: 'knowledge-steward',
        capabilities: { canApplyDirectly: false },
        scope: { workspace: true, agent: false, global: false },
      },
    });
    hostApiMock.governanceAudit.mockResolvedValue({
      success: true,
      runAt: '2026-07-04T00:00:00.000Z',
      issues: [],
      summaries: { contradictions: 0, stale: 0, dangling: 0, duplicates: 0, provenanceGaps: 0 },
      qualityMetrics: {
        staleCards: 1,
        duplicateClusters: 2,
        sourceGaps: 3,
        unreferencedPages: 4,
        lowConfidenceHighHitCards: 5,
        highDismissalCards: 6,
        metrics: [
          { kind: 'stale_cards', count: 1, severity: 'warning', affectedIds: ['stale-1'] },
          { kind: 'duplicate_clusters', count: 2, severity: 'warning', affectedIds: ['dup-1'] },
          { kind: 'source_gaps', count: 3, severity: 'warning', affectedIds: ['gap-1'] },
          { kind: 'unreferenced_pages', count: 4, severity: 'warning', affectedIds: ['orphan-1'] },
          { kind: 'low_confidence_high_hit_cards', count: 5, severity: 'warning', affectedIds: ['low-1'] },
          { kind: 'high_dismissal_cards', count: 6, severity: 'warning', affectedIds: ['dismiss-1'] },
        ],
      },
    });
    hostApiMock.openVault.mockResolvedValue({ success: true, path: 'C:/clawx/wiki' });
    hostApiMock.stewardConfigGet.mockResolvedValue({
      success: true,
      registry: { defaultRoleId: 'knowledge-steward', roles: [{ roleId: 'knowledge-steward', label: 'Knowledge Steward' }] },
      activeRole: { roleId: 'knowledge-steward', label: 'Knowledge Steward' },
    });
    hostApiMock.stewardConfigUpdate.mockResolvedValue({
      success: true,
      registry: { defaultRoleId: 'knowledge-steward', roles: [{ roleId: 'knowledge-steward', label: 'Knowledge Steward' }] },
    });
    hostApiMock.dialogOpen.mockResolvedValue({ canceled: false, filePaths: ['C:/notes/decision.md'] });
  });

  it.each(['native-memory', 'role-memory'])('opens a %s pin with its memory corpus', async domain => {
    const sourceRef = { schema: 'SourceRef/v2', domain, authorityId: domain === 'native-memory' ? 'native-memory' : 'memory-slot',
      namespaceId: 'memory-owner', subjectId: 'memory/source.md', revision: '1', sourceDigest: 'sha256:digest', policyEpoch: 'sha256:policy' };
    hostApiMock.search.mockResolvedValue({ success: true, results: [{ pagePath: 'memory/source.md', title: 'Memory source', sourceRef }] });
    hostApiMock.get.mockResolvedValue({ success: true, corpus: 'memory', content: 'MEMORY_PREVIEW_BODY', sourceRef });
    renderKnowledge();
    await screen.findByTestId('knowledge-page');
    fireEvent.change(screen.getByTestId('knowledge-search-input'), { target: { value: 'memory source' } });
    await waitFor(() => expect(screen.getByTestId('knowledge-search-submit')).not.toBeDisabled());
    fireEvent.click(screen.getByTestId('knowledge-search-submit'));
    fireEvent.click(await screen.findByTestId('knowledge-search-result'));
    await waitFor(() => expect(hostApiMock.get).toHaveBeenCalledWith(expect.objectContaining({ corpus: 'memory', sourceRef })));
    expect(await screen.findByTestId('knowledge-markdown-preview')).toHaveTextContent('MEMORY_PREVIEW_BODY');
  });

  it('initializes, imports, searches, opens results, and applies drafts', async () => {
    renderKnowledge();

    await screen.findByTestId('knowledge-page');
    await waitFor(() => expect(hostApiMock.status).toHaveBeenCalled());
    expect(screen.getByTestId('knowledge-hub-catalog')).toBeInTheDocument();
    expect(screen.queryByTestId('knowledge-assistant-overview')).not.toBeInTheDocument();
    expect(screen.queryByTestId('knowledge-metrics')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('knowledge-status-trigger'));
    await screen.findByTestId('knowledge-utility-sheet');
    fireEvent.click(screen.getByRole('button', { name: 'Close panel' }));

    fireEvent.click(screen.getByTestId('knowledge-init-trigger'));
    await waitFor(() => expect(hostApiMock.init).toHaveBeenCalled());
    fireEvent.pointerDown(screen.getByTestId('knowledge-more-actions'));
    await waitFor(() => expect(screen.getByText('Import Files')).toBeInTheDocument());

    fireEvent.click(screen.getByText('Import Files'));
    await waitFor(() => expect(hostApiMock.ingestFiles).toHaveBeenCalledWith({ paths: ['C:/notes/decision.md'] }));
    expect(screen.getByTestId('knowledge-workbench-tabs').querySelectorAll('button')).toHaveLength(2);

    fireEvent.pointerDown(screen.getByTestId('knowledge-more-actions'));
    fireEvent.click(screen.getByText('Audit Center'));
    // Lint and compile moved into the governance "⋯" menu; the health check stays the one primary button.
    fireEvent.pointerDown(await screen.findByTestId('knowledge-governance-more'));
    fireEvent.click(await screen.findByTestId('knowledge-governance-compile'));
    await waitFor(() => expect(hostApiMock.compile).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByTestId('knowledge-governance-run')).not.toBeDisabled());
    fireEvent.pointerDown(screen.getByTestId('knowledge-governance-more'));
    fireEvent.click(await screen.findByTestId('knowledge-governance-lint'));
    await waitFor(() => expect(hostApiMock.lint).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('knowledge-tab-library'));
    fireEvent.change(screen.getByTestId('knowledge-search-input'), { target: { value: 'native wiki' } });
    await waitFor(() => expect(screen.getByTestId('knowledge-search-submit')).not.toBeDisabled());
    fireEvent.click(screen.getByTestId('knowledge-search-submit'));
    await waitFor(() => expect(screen.getByTestId('knowledge-search-result')).toHaveTextContent('Decision'));

    fireEvent.click(screen.getByTestId('knowledge-search-result'));
    await screen.findByTestId('knowledge-markdown-preview');
    expect(screen.getByTestId('knowledge-markdown-workspace')).toBeInTheDocument();
    expect(screen.queryByTestId('knowledge-editor-mode-edit')).not.toBeInTheDocument();
    expect(screen.queryByTestId('knowledge-editor-mode-split')).not.toBeInTheDocument();
    expect(screen.getByTestId('knowledge-editor-title')).toHaveValue('Decision');
    expect(screen.getByTestId('knowledge-live-block-0')).toHaveTextContent('Use native wiki.');
    fireEvent.click(screen.getByTestId('knowledge-live-block-0'));
    expect(screen.getByTestId('knowledge-markdown-editor')).toHaveValue('Use native wiki.');
    expect(hostApiMock.get).toHaveBeenCalledWith({ lookup: 'notes/decision.md', lineCount: 120, corpus: 'wiki' });
    expect(hostApiMock.recordKnowledgeReference).toHaveBeenCalledWith({
      targetId: 'notes/decision.md',
      targetKind: 'wiki-page',
      title: 'Decision',
      sourceRefs: [{ id: 'notes/decision.md', kind: 'wiki', path: 'notes/decision.md' }],
      reference: { kind: 'search', lookup: 'notes/decision.md', query: 'native wiki' },
    });
    fireEvent.click(screen.getByTestId('knowledge-use-result-draft'));
    expect(screen.getByTestId('knowledge-draft-title')).toHaveValue('Decision');
    expect(screen.getByTestId('knowledge-draft-sources')).toHaveValue('notes/decision.md');
    expect(screen.getByTestId('knowledge-draft-body')).toHaveValue('# Decision\nUse native wiki.');

    fireEvent.change(screen.getByTestId('knowledge-draft-title'), { target: { value: 'Session synthesis' } });
    fireEvent.change(screen.getByTestId('knowledge-draft-sources'), { target: { value: 'notes/decision.md' } });
    fireEvent.change(screen.getByTestId('knowledge-draft-body'), { target: { value: 'Use native wiki for the MVP.' } });
    await waitFor(() => expect(screen.getByTestId('knowledge-draft-apply')).not.toBeDisabled());
    fireEvent.click(screen.getByTestId('knowledge-draft-apply'));

    await waitFor(() => expect(hostApiMock.createDraft).toHaveBeenCalledWith({
      title: 'Session synthesis',
      body: 'Use native wiki for the MVP.',
      type: 'synthesis',
      sourceIds: ['notes/decision.md'],
      tags: [],
      createdBy: 'user',
    }));
    expect(hostApiMock.applyDraft).not.toHaveBeenCalled();
    await waitFor(() => expect(hostApiMock.proposeChange).toHaveBeenCalledWith({
      operation: 'create',
      draftId: 'draft-1',
      reason: 'User-created knowledge draft awaiting explicit review and apply.',
      sources: [{ id: 'notes/decision.md', kind: 'manual' }],
    }));

    fireEvent.click(screen.getByTestId('knowledge-review-apply'));
    await waitFor(() => expect(hostApiMock.reviewDraft).toHaveBeenCalledWith({ id: 'draft-1', action: 'approve', stewardNotes: undefined }));
    await waitFor(() => expect(hostApiMock.applyReviewedChange).toHaveBeenCalledWith({
      reviewBundleId: 'kb_proposal-1_draft-1', delegationId: 'delegation-test', principalId: 'operator',
    }));
  });

  it('builds a Source Set from search results and creates Studio artifact drafts without applying', async () => {
    hostApiMock.saveSourceSet.mockRejectedValueOnce(new Error('Create reply lost'));
    renderKnowledge();

    await screen.findByTestId('knowledge-page');
    expect(hostApiMock.listSourceSets).toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('knowledge-source-tools'));
    await screen.findByTestId('knowledge-utility-sheet');
    expect(screen.getByTestId('knowledge-source-set-panel')).toHaveTextContent('Current Source Set');
    expect(screen.getByTestId('knowledge-source-set-panel')).toHaveTextContent('Add sources from search results');

    fireEvent.change(screen.getByTestId('knowledge-search-input'), { target: { value: 'native wiki' } });
    await waitFor(() => expect(screen.getByTestId('knowledge-search-submit')).not.toBeDisabled());
    fireEvent.click(screen.getByTestId('knowledge-search-submit'));
    await waitFor(() => expect(screen.getByTestId('knowledge-search-result')).toHaveTextContent('Decision'));

    fireEvent.click(screen.getByTestId('knowledge-source-set-add-result'));
    await waitFor(() => expect(screen.getByTestId('knowledge-source-set-panel')).toHaveTextContent('Decision'));
    await waitFor(() => expect(screen.getByTestId('knowledge-source-set-panel')).toHaveTextContent('1 sources'));

    fireEvent.change(screen.getByTestId('knowledge-source-set-title'), { target: { value: 'Decision sources' } });
    await waitFor(() => expect(screen.getByTestId('knowledge-source-set-title')).toHaveValue('Decision sources'));
    await waitFor(() => expect(screen.getByTestId('knowledge-source-set-save')).not.toBeDisabled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    fireEvent.click(screen.getByTestId('knowledge-source-set-save'));
    await waitFor(() => expect(screen.getByTestId('knowledge-error')).toHaveTextContent('Create reply lost'));
    fireEvent.click(screen.getByTestId('knowledge-source-set-add-result'));
    fireEvent.click(screen.getByTestId('knowledge-source-set-save'));
    expect(hostApiMock.saveSourceSet).toHaveBeenNthCalledWith(2, hostApiMock.saveSourceSet.mock.calls[0][0]);
    await waitFor(() => expect(screen.getByTestId('knowledge-studio-artifact-decision-memo')).not.toBeDisabled());

    await waitFor(() => expect(hostApiMock.saveSourceSet).toHaveBeenCalledWith({
      title: 'Decision sources',
      idempotencyKey: expect.any(String),
      sourceRefs: [{ id: 'notes/decision.md', kind: 'wiki', path: 'notes/decision.md', label: 'Decision' }],
    }));

    fireEvent.click(screen.getByTestId('knowledge-studio-artifact-decision-memo'));
    await waitFor(() => expect(hostApiMock.createArtifactDraft).toHaveBeenCalledWith({
      artifactType: 'decision-memo',
      title: 'Decision Memo',
      question: 'Create a Decision Memo from the current Source Set.',
      sourceRefs: [{ id: 'notes/decision.md', kind: 'wiki', path: 'notes/decision.md', label: 'Decision' }],
      sourceSetId: 'ks-1',
    }));
    expect(hostApiMock.applyDraft).not.toHaveBeenCalled();
    expect(hostApiMock.applyReviewedChange).not.toHaveBeenCalled();
  });

  it('shows inbox triage on queue rows, walks the queue and promotes or dismisses without applying', async () => {
    renderKnowledge();

    await screen.findByTestId('knowledge-page');
    fireEvent.click(screen.getByTestId('knowledge-tab-review-queue'));
    fireEvent.click(await screen.findByTestId('knowledge-review-filter-inbox'));
    const queueRow = (id: string) => document.querySelector<HTMLElement>(`[data-testid="knowledge-review-item"][data-item-key="inbox:${id}"]`);
    await waitFor(() => expect(queueRow('inbox-4')).not.toBeNull());
    // The queue is the only list; each row carries the Steward triage the removed in-page groups showed.
    expect(queueRow('inbox-1')).toHaveAttribute('data-triage', 'ready-for-review');
    expect(queueRow('inbox-1')).toHaveTextContent('Ready for review');
    expect(queueRow('inbox-2')).toHaveAttribute('data-triage', 'needs-decision');
    expect(queueRow('inbox-2')).toHaveTextContent('Needs decision');
    expect(queueRow('inbox-3')).toHaveAttribute('data-triage', 'reject-low-value');
    expect(queueRow('inbox-3')).toHaveTextContent('Low value');
    expect(queueRow('inbox-4')).toHaveAttribute('data-triage', 'possible-duplicate');
    expect(queueRow('inbox-4')).toHaveTextContent('Legacy candidate');
    expect(queueRow('inbox-4')).toHaveTextContent('Possible duplicate');

    fireEvent.click(queueRow('inbox-1')!);
    await screen.findByTestId('knowledge-inbox');
    expect(screen.getAllByText('Task decision candidate').length).toBeGreaterThan(0);
    expect(screen.getByTestId('knowledge-inbox')).toHaveAttribute('data-triage', 'ready-for-review');
    expect(screen.getByTestId('knowledge-inbox-meta')).toHaveTextContent('Pending');
    expect(screen.getByTestId('knowledge-inbox-context')).toHaveTextContent('Save');
    expect(screen.getAllByText('Candidate has a clear type and source evidence for manual draft review.').length).toBeGreaterThan(0);
    expect(screen.getAllByText('2 evidence').length).toBeGreaterThan(0);

    // Previous / next walk the filtered queue in its order instead of an in-page list.
    expect(screen.getByTestId('knowledge-review-prev')).toBeDisabled();
    fireEvent.click(screen.getByTestId('knowledge-review-next'));
    await waitFor(() => expect(screen.getByTestId('knowledge-inbox')).toHaveAttribute('data-triage', 'needs-decision'));
    expect(screen.getAllByText('Review candidate').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByTestId('knowledge-review-prev'));
    await waitFor(() => expect(screen.getByTestId('knowledge-inbox-triage-detail')).toHaveTextContent('Ready for review'));
    expect(screen.getByText('Needs user review before writing.')).toBeInTheDocument();
    expect(screen.getAllByText('Score 77').length).toBeGreaterThan(0);
    expect(screen.getByTestId('knowledge-inbox-boundary')).toHaveTextContent('Draft review only');
    expect(screen.getByTestId('knowledge-inbox-recommendation')).toHaveTextContent('Steward triage');
    expect(screen.getByTestId('knowledge-inbox-recommendation')).toHaveTextContent('76%');
    expect(screen.getByTestId('knowledge-inbox-scores')).toHaveTextContent('Reusability');
    expect(screen.getByTestId('knowledge-inbox-scores')).toHaveTextContent('82%');
    expect(screen.getByTestId('knowledge-inbox-scores')).toHaveTextContent('Uniqueness');
    expect(screen.getByTestId('knowledge-inbox-scores')).toHaveTextContent('50%');
    expect(screen.getByTestId('knowledge-inbox-scores')).toHaveTextContent('Confidence');
    expect(screen.getByTestId('knowledge-inbox-scores')).toHaveTextContent('86%');
    expect(screen.getByTestId('knowledge-inbox-context')).toHaveTextContent('mission-1');
    expect(screen.getByTestId('knowledge-inbox-context')).toHaveTextContent('Tick 1');
    expect(screen.getByTestId('knowledge-inbox-context')).toHaveTextContent('Complete');
    expect(screen.getByTestId('knowledge-inbox-context')).toHaveTextContent('Stable');
    expect(screen.getByTestId('knowledge-inbox-audit')).toHaveTextContent('Audit details');
    expect(screen.getByTestId('knowledge-inbox-context')).toHaveTextContent('mission:mission-1:tick:1:knowledge:abcdef0123456789');
    expect(screen.getByTestId('knowledge-inbox-sources')).toHaveTextContent('Task Ledger');
    expect(screen.getByTestId('knowledge-inbox-sources')).toHaveTextContent('Trace');
    expect(screen.getAllByTestId('knowledge-inbox-source')).toHaveLength(2);

    await waitFor(() => expect(screen.getByTestId('knowledge-inbox-dismiss')).not.toBeDisabled());
    fireEvent.click(screen.getByTestId('knowledge-inbox-dismiss'));
    await waitFor(() => expect(hostApiMock.dismissInboxItem).toHaveBeenCalledWith({ id: 'inbox-1' }));
    await waitFor(() => expect(screen.getByTestId('knowledge-inbox-promote')).not.toBeDisabled());

    fireEvent.click(screen.getByTestId('knowledge-inbox-promote'));
    await waitFor(() => expect(hostApiMock.promoteInboxItemToDraft).toHaveBeenCalledWith({ id: 'inbox-2' }));
    expect(hostApiMock.applyDraft).not.toHaveBeenCalled();
    expect(hostApiMock.applyReviewedChange).not.toHaveBeenCalled();
  });

  it('loads the persisted report without running a new health check', async () => {
    hostApiMock.listSourceSets.mockResolvedValue({
      success: true,
      sourceSets: [{
        id: 'source-set-1', title: 'Release manuals', sourceRefs: [],
        createdAt: '2026-11-20T00:00:00.000Z', updatedAt: '2026-11-20T00:00:00.000Z',
      }],
    });
    hostApiMock.getGovernanceAuditReport.mockResolvedValue({
      success: true,
      available: true,
      report: {
        success: true,
        reportId: 'report-1',
        reportVersion: 'knowledge-health-audit.v1',
        sourceMode: 'cached',
        reportAvailable: true,
        reportPersisted: true,
        status: 'partial',
        runAt: '2026-11-29T10:00:00.000Z',
        issues: [],
        summaries: { contradictions: 0, stale: 0, dangling: 0, duplicates: 0, provenanceGaps: 0 },
        breakdown: {
          exactDuplicates: 0, conditionVariants: 0, nearDuplicates: 0, brokenReferences: 0,
          isolatedPages: 0, missingSources: 0, expiredItems: 0, staleItems: 0, realConflicts: 0,
        },
        checks: [
          { check: 'compile', status: 'completed', issueCount: 0, checkedAt: '2026-11-29T10:00:00.000Z' },
          { check: 'lint', status: 'failed', issueCount: null, error: 'Lint unavailable', checkedAt: '2026-11-29T10:00:00.000Z' },
        ],
        incompleteChecks: ['lint'],
        coverage: {
          scopeKind: 'project', workspaceId: 'workspace-1', inspectedDocuments: 2,
          inspectedDrafts: 1, inspectedInboxItems: 0, skippedItems: 0, limited: false,
          criteriaVersion: 'knowledge-health-audit-criteria.v1',
          criteria: {
            exactDuplicateDigest: 'SHA-256', conditionAwareNoAutoMerge: true,
            nearDuplicateMethod: 'Jaccard', nearDuplicateThreshold: 0.45,
            staleDaysThreshold: 30, indexHealthRetrievalOnly: true,
          },
        },
        indexHealth: { scope: 'retrieval-only', status: 'ready', summary: 'Retrieval ready', note: 'Retrieval only.' },
      },
    });
    renderKnowledge();

    await screen.findByTestId('knowledge-page');
    fireEvent.pointerDown(screen.getByTestId('knowledge-more-actions'));
    fireEvent.click(screen.getByText('Audit Center'));
    await screen.findByTestId('knowledge-governance');
    await waitFor(() => expect(screen.getByTestId('knowledge-health-audit-scope')).toContainElement(
      screen.getByRole('option', { name: 'Release manuals' }),
    ));
    fireEvent.change(screen.getByTestId('knowledge-health-audit-scope'), { target: { value: 'source-set-1' } });
    fireEvent.click(screen.getByTestId('knowledge-governance-load-latest'));

    await waitFor(() => expect(hostApiMock.getGovernanceAuditReport).toHaveBeenCalled());
    expect(hostApiMock.getGovernanceAuditReport).toHaveBeenCalledWith(expect.objectContaining({
      scopeKind: 'source-set', sourceSetId: 'source-set-1',
    }));
    expect(hostApiMock.governanceAudit).not.toHaveBeenCalled();
    expect(await screen.findByTestId('knowledge-health-audit-status')).toHaveTextContent('Partial');
    expect(screen.getByTestId('knowledge-health-check-lint')).toHaveTextContent('Lint unavailable');
  });

  it('routes a health finding into its review workflow without creating a change', async () => {
    hostApiMock.getGovernanceAuditReport.mockResolvedValue({
      success: true,
      available: true,
      report: {
        success: true,
        reportId: 'report-2',
        sourceMode: 'cached',
        reportAvailable: true,
        reportPersisted: true,
        status: 'completed',
        runAt: '2026-11-29T10:00:00.000Z',
        issues: [{
          id: 'duplicate-1', category: 'duplicate', kind: 'exact_duplicate', severity: 'warning',
          title: 'Note one · Note two', description: 'Matching normalized content.',
          affectedPageIds: ['wiki/one.md', 'wiki/two.md'], affectedPagePaths: ['wiki/one.md', 'wiki/two.md'],
          detectedAt: '2026-11-29T10:00:00.000Z', criterion: 'sha256-normalized-content', groupDigest: 'digest-1',
          autoMergeAllowed: false, requiresVerification: true,
          evidence: [
            { targetKind: 'wiki-page', targetId: 'wiki/one.md', title: 'Note one', path: 'wiki/one.md', version: '1', contentDigest: 'digest-1' },
            { targetKind: 'wiki-page', targetId: 'wiki/two.md', title: 'Note two', path: 'wiki/two.md', version: '2', contentDigest: 'digest-1' },
          ],
          handoff: { recommendedFlow: 'proposal', targetKind: 'wiki-page', targetId: 'wiki/one.md', targetTitle: 'Note one', operation: 'merge', reason: 'exact_duplicate' },
        }],
        summaries: { contradictions: 0, stale: 0, dangling: 0, duplicates: 1, provenanceGaps: 0 },
        checks: [], incompleteChecks: [],
        coverage: {
          scopeKind: 'project', workspaceId: 'workspace-1', inspectedDocuments: 2,
          inspectedDrafts: 0, inspectedInboxItems: 0, skippedItems: 0, limited: false,
          criteriaVersion: 'knowledge-health-audit-criteria.v1',
          criteria: {
            exactDuplicateDigest: 'SHA-256', conditionAwareNoAutoMerge: true,
            nearDuplicateMethod: 'Jaccard', nearDuplicateThreshold: 0.45,
            staleDaysThreshold: 30, indexHealthRetrievalOnly: true,
          },
        },
        indexHealth: { scope: 'retrieval-only', status: 'ready', summary: 'Retrieval ready', note: 'Retrieval only.' },
      },
    });
    renderKnowledge();

    await screen.findByTestId('knowledge-page');
    fireEvent.pointerDown(screen.getByTestId('knowledge-more-actions'));
    fireEvent.click(screen.getByText('Audit Center'));
    await screen.findByTestId('knowledge-governance');
    fireEvent.click(screen.getByTestId('knowledge-governance-load-latest'));
    fireEvent.click(await screen.findByTestId('governance-handoff-duplicate-1'));

    expect(await screen.findByTestId('knowledge-lifecycle')).toBeInTheDocument();
    expect(screen.getByTestId('knowledge-lifecycle-target')).toHaveValue('wiki/one.md');
    expect(screen.getByTestId('knowledge-lifecycle-merge-source')).toHaveValue('wiki/two.md');
    expect(hostApiMock.createDraft).not.toHaveBeenCalled();
    expect(hostApiMock.proposeChange).not.toHaveBeenCalled();
  });

  it('shows Governance quality metrics after a health check', async () => {
    renderKnowledge();

    await screen.findByTestId('knowledge-page');
    fireEvent.pointerDown(screen.getByTestId('knowledge-more-actions'));
    fireEvent.click(screen.getByText('Audit Center'));
    await screen.findByTestId('knowledge-governance');

    expect(screen.getByTestId('knowledge-quality-metrics')).toHaveTextContent('Quality Metrics');
    expect(screen.getByTestId('knowledge-quality-metrics')).toHaveTextContent('Run health check');

    fireEvent.click(screen.getByTestId('knowledge-governance-run'));
    await waitFor(() => expect(hostApiMock.governanceAudit).toHaveBeenCalled());

    const metrics = screen.getByTestId('knowledge-quality-metrics');
    expect(metrics).toHaveTextContent('Audit result');
    expect(within(screen.getByTestId('knowledge-quality-metric-stale_cards')).getByText('1')).toBeInTheDocument();
    expect(within(screen.getByTestId('knowledge-quality-metric-source_gaps')).getByText('3')).toBeInTheDocument();
    expect(screen.getByTestId('knowledge-quality-metric-low_confidence_high_hit_cards')).toHaveTextContent('Low-confidence high-hit cards');
    expect(screen.getByTestId('knowledge-quality-metric-high_dismissal_cards')).toHaveTextContent('6');
  });

  it('answers knowledge librarian questions with local citations and a checkpoint', async () => {
    renderKnowledge();

    await screen.findByTestId('knowledge-page');
    fireEvent.click(screen.getByTestId('knowledge-librarian-open'));
    await screen.findByTestId('knowledge-chat-page');
    expect(screen.getByTestId('knowledge-librarian-composer')).toBeInTheDocument();
    expect(screen.queryByTestId('knowledge-librarian-suggestions')).not.toBeInTheDocument();
    fireEvent.keyDown(screen.getByTestId('knowledge-bot-prompts'), { key: 'Enter' });
    expect(await screen.findByTestId('knowledge-librarian-suggestions')).toHaveTextContent('Summarize current note');
    fireEvent.keyDown(screen.getByTestId('knowledge-librarian-suggestions'), { key: 'Escape' });

    fireEvent.change(screen.getByTestId('knowledge-librarian-question'), { target: { value: 'Why use native wiki?' } });
    await waitFor(() => expect(screen.getByTestId('knowledge-librarian-ask')).not.toBeDisabled());
    fireEvent.click(screen.getByTestId('knowledge-librarian-ask'));

    await waitFor(() => expect(hostApiMock.answerFromSourceSet).toHaveBeenCalledWith(expect.objectContaining({
      question: 'Why use native wiki?', sourceRefs: [], synthesis: true, answerMode: 'strict',
    })));
    await screen.findByTestId('knowledge-librarian-message-assistant');
    expect(screen.getByTestId('knowledge-librarian-message-assistant')).toHaveTextContent('Decision');
    expect(screen.getByTestId('knowledge-librarian-answer-section')).not.toHaveTextContent('I searched the vault');
    expect(screen.getByTestId('knowledge-librarian-answer-section')).toHaveTextContent('Use native wiki.');
    expect(screen.getByTestId('knowledge-librarian-sources-section')).toHaveTextContent('Decision');
    expect(screen.getByTestId('knowledge-librarian-unknowns-section')).toHaveTextContent('Grounding is page/snippet level.');
    expect(screen.getByTestId('knowledge-librarian-next-action-section')).toHaveTextContent('Create a Studio artifact draft');
    expect(screen.getByTestId('knowledge-librarian-retrieval-inspector')).toHaveTextContent('Why use native wiki?');
    // A grounded answer lists its sources once, in the sources section. The separate
    // citation strip is only rendered for plain (non-grounded) replies, so asserting
    // the path here is what proves we did not lose the reference.
    expect(screen.getByTestId('knowledge-librarian-sources-section')).toHaveTextContent('notes/decision.md');
    expect(screen.queryByTestId('knowledge-librarian-citations')).toBeNull();

    expect(screen.getByTestId('knowledge-librarian-save-draft')).not.toBeVisible();
    fireEvent.click(screen.getByTestId('knowledge-librarian-retrieval-inspector').querySelector('summary')!);
    fireEvent.click(screen.getByTestId('knowledge-librarian-save-draft'));
    await waitFor(() => expect(hostApiMock.createDraft).toHaveBeenCalledWith(expect.objectContaining({
      title: expect.stringContaining('Librarian answer: Why use native wiki?'),
      metadata: expect.objectContaining({
        knowledgeKind: 'librarian-grounded-answer',
        groundingStatus: 'grounded',
      }),
    })));

    fireEvent.click(await screen.findByTestId('knowledge-librarian-open'));
    await screen.findByTestId('knowledge-chat-page');
    fireEvent.click(screen.getByTestId('knowledge-librarian-create-error-experience'));
    await waitFor(() => expect(hostApiMock.createInboxItem).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'manual',
      type: 'troubleshooting',
      metadata: expect.objectContaining({
        knowledgeKind: 'error-experience',
        errorExperience: expect.objectContaining({
          schemaVersion: 1,
          title: expect.stringContaining('Error experience: Why use native wiki?'),
        }),
      }),
    })));

    fireEvent.click(await screen.findByTestId('knowledge-librarian-open'));
    await screen.findByTestId('knowledge-chat-page');
    fireEvent.click(screen.getByTestId('knowledge-librarian-send-steward'));
    await waitFor(() => expect(hostApiMock.stewardReview).toHaveBeenCalledWith({ draftId: 'draft-1' }));
    expect(hostApiMock.applyDraft).not.toHaveBeenCalled();
    expect(hostApiMock.applyReviewedChange).not.toHaveBeenCalled();
    cleanup();
    renderKnowledge();
    fireEvent.click(await screen.findByTestId('knowledge-librarian-open'));
    expect(await screen.findByTestId('chat-user-message-bubble')).toHaveTextContent('Why use native wiki?');
    expect(screen.getByTestId('knowledge-librarian-answer-section')).toHaveTextContent('Use native wiki.');
  });

  it('shows a recoverable librarian retrieval error with retry', async () => {
    hostApiMock.answerFromSourceSet.mockResolvedValueOnce({ success: false, error: 'Index unavailable' });

    renderKnowledge();

    await screen.findByTestId('knowledge-page');
    fireEvent.click(screen.getByTestId('knowledge-librarian-open'));
    await screen.findByTestId('knowledge-chat-page');

    fireEvent.change(screen.getByTestId('knowledge-librarian-question'), { target: { value: 'Why use native wiki?' } });
    await waitFor(() => expect(screen.getByTestId('knowledge-librarian-ask')).not.toBeDisabled());
    fireEvent.click(screen.getByTestId('knowledge-librarian-ask'));

    await screen.findByTestId('knowledge-librarian-error');
    expect(screen.getByTestId('knowledge-librarian-error')).toHaveTextContent('Index unavailable');

    fireEvent.click(screen.getByTestId('knowledge-librarian-retry'));

    await waitFor(() => expect(hostApiMock.answerFromSourceSet).toHaveBeenCalledTimes(2));
    expect(await screen.findByTestId('knowledge-librarian-message-assistant')).toHaveTextContent('Use native wiki.');
    expect(screen.queryByTestId('knowledge-librarian-error')).not.toBeInTheDocument();
  });

  it('keeps an unfinished note mounted while opening and closing the knowledge floating window', async () => {
    renderKnowledge('/knowledge?uiVersion=legacy');
    fireEvent.click(await screen.findByTestId('knowledge-hub-vault-open'));
    await screen.findByTestId('knowledge-markdown-preview');
    fireEvent.click(screen.getByTestId('knowledge-new-note'));
    fireEvent.change(screen.getByTestId('knowledge-editor-title'), { target: { value: 'Still editing' } });
    fireEvent.change(screen.getByTestId('knowledge-markdown-editor'), { target: { value: 'Unsaved details.' } });
    fireEvent.change(screen.getByTestId('knowledge-search-input'), { target: { value: 'research context' } });
    fireEvent.click(screen.getByTestId('knowledge-librarian-open'));
    await screen.findByTestId('knowledge-chat-page');
    expect(screen.getByTestId('knowledge-page')).toBeInTheDocument();
    expect(screen.getByTestId('knowledge-bot-window')).toBeVisible();
    fireEvent.click(screen.getByTestId('knowledge-bot-close'));
    expect(screen.getByTestId('knowledge-bot-window')).not.toBeVisible();
    await waitFor(() => expect(screen.getByTestId('knowledge-editor-title')).toHaveValue('Still editing'));
    expect(screen.getByTestId('knowledge-markdown-editor')).toHaveValue('Unsaved details.');
    expect(screen.getByTestId('knowledge-search-input')).toHaveValue('research context');
    expect(hostApiMock.createDraft).not.toHaveBeenCalled();
    expect(hostApiMock.applyReviewedChange).not.toHaveBeenCalled();
  });

  it('requires the selected draft to have its own proposal before approval', async () => {
    const { drafts: [draft] } = await hostApiMock.listDrafts();
    const { proposals: [proposal] } = await hostApiMock.listProposals();
    const { bundles: [bundle] } = await hostApiMock.listReviewBundles();
    const secondDraft = { ...draft, id: 'draft-2', title: 'Unlinked draft', status: 'steward_reviewed' };
    hostApiMock.listDrafts.mockResolvedValue({ success: true, drafts: [draft, secondDraft] });
    let resolveReview!: (value: unknown) => void;
    hostApiMock.stewardReview.mockReturnValueOnce(new Promise((resolve) => { resolveReview = resolve; }));
    renderKnowledge('/knowledge?view=review-queue&kind=proposal&id=proposal-1');
    await screen.findByTestId('knowledge-review');
    fireEvent.click(screen.getByTestId('knowledge-steward-review'));
    await waitFor(() => expect(hostApiMock.stewardReview).toHaveBeenCalledWith({ draftId: 'draft-1' }));
    fireEvent.click(within(screen.getByTestId('knowledge-steward-queue')).getByText('Unlinked draft'));
    resolveReview({ success: true, type: 'synthesis', tags: [], warnings: [], notes: 'Only draft one was reviewed.' });
    await waitFor(() => expect(screen.getByTestId('knowledge-review-prepare')).not.toBeDisabled());
    expect(screen.getByTestId('knowledge-review')).not.toHaveTextContent('Only draft one was reviewed.');
    // proposal-1 belongs to draft one, so it must not offer approval here; preparing this draft's own proposal is the one primary.
    expect(screen.queryByTestId('knowledge-review-apply')).not.toBeInTheDocument();
    expect(screen.getByTestId('knowledge-review-prepare')).toHaveAttribute('data-variant', 'default');
    expect(hostApiMock.reviewDraft).not.toHaveBeenCalled();
    expect(hostApiMock.applyReviewedChange).not.toHaveBeenCalled();

    const secondProposal = { ...proposal, id: 'proposal-2', draftId: 'draft-2' };
    hostApiMock.proposeChange.mockImplementationOnce(async () => {
      hostApiMock.listProposals.mockResolvedValue({ success: true, proposals: [proposal, secondProposal] });
      hostApiMock.listReviewBundles.mockResolvedValue({ success: true, bundles: [bundle, {
        ...bundle, id: 'kb_proposal-2_draft-2', draftId: secondDraft.id, proposalId: secondProposal.id,
        draft: secondDraft, proposal: secondProposal,
      }] });
      return { success: true, proposal: secondProposal };
    });
    fireEvent.click(screen.getByTestId('knowledge-review-prepare'));
    await waitFor(() => expect(hostApiMock.proposeChange).toHaveBeenCalledWith(expect.objectContaining({ draftId: 'draft-2' })));
    await waitFor(() => expect(screen.getByTestId('knowledge-review-apply')).not.toBeDisabled());
    expect(screen.queryByTestId('knowledge-review-prepare')).not.toBeInTheDocument();
    expect(hostApiMock.applyReviewedChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('knowledge-review-apply'));
    await waitFor(() => expect(hostApiMock.reviewDraft).toHaveBeenCalledWith(expect.objectContaining({ id: 'draft-2', action: 'approve' })));
    await waitFor(() => expect(hostApiMock.applyReviewedChange).toHaveBeenCalledWith({
      reviewBundleId: 'kb_proposal-2_draft-2', delegationId: 'delegation-test', principalId: 'operator',
    }));
  });

  it('keeps the current draft and proposal when an earlier proposal request finishes late', async () => {
    const { drafts: [first] } = await hostApiMock.listDrafts();
    const { proposals: [proposal] } = await hostApiMock.listProposals();
    const { bundles: [bundle] } = await hostApiMock.listReviewBundles();
    const second = { ...first, id: 'draft-2', title: 'Second independent draft', status: 'steward_reviewed' };
    const secondProposal = { ...proposal, id: 'proposal-2', draftId: second.id, diff: 'ONLY_SECOND_DRAFT_DIFF' };
    const lateProposal = { ...proposal, diff: 'ONLY_FIRST_DRAFT_DIFF' };
    hostApiMock.listDrafts.mockResolvedValue({ success: true, drafts: [first, second] });
    hostApiMock.listProposals.mockResolvedValue({ success: true, proposals: [secondProposal] });
    hostApiMock.listReviewBundles.mockResolvedValue({ success: true, bundles: [{
      ...bundle, id: 'kb_proposal-2_draft-2', draftId: second.id, proposalId: secondProposal.id,
      draft: second, proposal: secondProposal,
    }] });
    let finishProposal!: (value: unknown) => void;
    hostApiMock.proposeChange.mockImplementationOnce(() => new Promise((resolve) => { finishProposal = resolve; }));
    renderKnowledge('/knowledge?view=review-queue&kind=draft&id=draft-1');
    fireEvent.click(await screen.findByTestId('knowledge-review-prepare'));
    await waitFor(() => expect(hostApiMock.proposeChange).toHaveBeenCalledWith(expect.objectContaining({ draftId: first.id })));
    fireEvent.click(within(screen.getByTestId('knowledge-steward-queue')).getByText(second.title));
    expect(screen.getByTestId('knowledge-review')).toHaveTextContent('ONLY_SECOND_DRAFT_DIFF');
    hostApiMock.listProposals.mockResolvedValue({ success: true, proposals: [lateProposal, secondProposal] });
    finishProposal({ success: true, proposal: lateProposal });
    await waitFor(() => expect(screen.getByTestId('knowledge-review-apply')).not.toBeDisabled());
    expect(screen.getByTestId('knowledge-review')).toHaveTextContent(second.title);
    expect(screen.getByTestId('knowledge-review')).toHaveTextContent('ONLY_SECOND_DRAFT_DIFF');
    expect(screen.getByTestId('knowledge-review')).not.toHaveTextContent('ONLY_FIRST_DRAFT_DIFF');
    expect(screen.queryByTestId('knowledge-review-prepare')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('knowledge-review-apply'));
    await waitFor(() => expect(hostApiMock.reviewDraft).toHaveBeenCalledWith(expect.objectContaining({ id: second.id })));
    await waitFor(() => expect(hostApiMock.applyReviewedChange).toHaveBeenCalledWith({
      reviewBundleId: 'kb_proposal-2_draft-2', delegationId: 'delegation-test', principalId: 'operator',
    }));
  });

  it('validates an OKF folder and imports only user-selected concepts', async () => {
    hostApiMock.dialogOpen.mockResolvedValueOnce({ canceled: false, filePaths: ['C:/okf'] });
    renderKnowledge();

    await screen.findByTestId('knowledge-page');
    fireEvent.pointerDown(screen.getByTestId('knowledge-more-actions'));
    fireEvent.click(screen.getByText('Validate OKF Bundle'));

    await waitFor(() => expect(hostApiMock.validateOkfBundle).toHaveBeenCalledWith({ path: 'C:/okf' }));
    await screen.findByTestId('knowledge-okf-panel');
    expect(screen.getByText('OKF validation')).toBeInTheDocument();
    expect(screen.getByText('architecture: 1')).toBeInTheDocument();
    expect(screen.getAllByText('Broken OKF link: missing.md').length).toBeGreaterThan(0);

    const concepts = screen.getAllByTestId('knowledge-okf-concept');
    expect(concepts).toHaveLength(2);
    fireEvent.click(within(concepts[1]).getByRole('checkbox'));

    await waitFor(() => {
      expect(screen.getByTestId('knowledge-okf-import')).not.toBeDisabled();
      expect(screen.getByTestId('knowledge-okf-import')).toHaveTextContent('Import OKF Bundle (1)');
    });
    fireEvent.click(screen.getByTestId('knowledge-okf-import'));

    await waitFor(() => expect(hostApiMock.importOkfBundle).toHaveBeenCalledWith({
      path: 'C:/okf',
      conceptIds: ['guides/alpha'],
    }));
  });

  it('keeps SEKB suggestions review-only until explicit confirm and supports reject plus retrieve', async () => {
    renderKnowledge();

    await screen.findByTestId('knowledge-page');
    fireEvent.pointerDown(screen.getByTestId('knowledge-more-actions'));
    fireEvent.click(await screen.findByTestId('knowledge-tab-runtime'));

    await waitFor(() => expect(hostApiMock.runtimeLessonsReport).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('knowledge-runtime-lessons')).toHaveTextContent('Preserve review boundaries');

    fireEvent.click(screen.getByTestId('knowledge-runtime-suggest'));
    await waitFor(() => expect(hostApiMock.sekbSuggestPrinciples).toHaveBeenCalledWith({
      trajectoryIds: ['traj-runtime-1'],
    }));
    expect(screen.getByTestId('knowledge-runtime-suggestion-list')).toHaveTextContent('Review before durable knowledge writes');
    expect(hostApiMock.sekbConfirmPrinciple).not.toHaveBeenCalled();

    // The suggestions section opens itself once a suggestion awaits confirmation, and Confirm
    // takes over as the one default button.
    expect(screen.getByTestId('knowledge-runtime-suggestions-toggle')).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('knowledge-runtime-confirm')).toHaveAttribute('data-variant', 'default');
    expect(screen.getByTestId('knowledge-runtime-suggest')).toHaveAttribute('data-variant', 'ghost');
    expect(screen.getByTestId('knowledge-runtime-confirm')).toBeDisabled();
    fireEvent.change(screen.getByTestId('knowledge-runtime-session-id'), { target: { value: 'session-runtime-1' } });
    fireEvent.click(screen.getByTestId('knowledge-runtime-confirm'));

    await waitFor(() => expect(hostApiMock.sekbConfirmPrinciple).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: 'session-runtime-1',
      sourceSystem: 'ui-confirm',
      integrityClaim: 'confirmed',
      suggestion: expect.objectContaining({ source_trajectory_ids: ['traj-runtime-1'] }),
    })));
    expect(screen.getByTestId('knowledge-runtime-confirm-result')).toHaveTextContent('principle-runtime-1');

    fireEvent.click(screen.getByTestId('knowledge-runtime-suggestion-0'));
    fireEvent.click(screen.getByTestId('knowledge-runtime-reject'));
    await waitFor(() => expect(hostApiMock.sekbRejectSuggestion).toHaveBeenCalledWith(expect.objectContaining({
      suggestion: expect.objectContaining({ source_trajectory_ids: ['traj-runtime-2'] }),
    })));
    expect(hostApiMock.sekbConfirmPrinciple).toHaveBeenCalledTimes(1);

    // Retrieve sits behind the collapsed "Advanced tools" disclosure.
    const advancedTools = screen.getByTestId('knowledge-runtime-advanced');
    expect(advancedTools).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(advancedTools);
    expect(advancedTools).toHaveAttribute('aria-expanded', 'true');
    fireEvent.change(screen.getByTestId('knowledge-runtime-retrieve-intent'), { target: { value: 'Review a runtime lesson' } });
    fireEvent.change(screen.getByTestId('knowledge-runtime-retrieve-type'), { target: { value: 'knowledge-ui' } });
    fireEvent.change(screen.getByTestId('knowledge-runtime-retrieve-tags'), { target: { value: 'knowledge, review' } });
    fireEvent.click(screen.getByTestId('knowledge-runtime-retrieve'));

    await waitFor(() => expect(hostApiMock.sekbRetrieveForTask).toHaveBeenCalledWith({
      taskIntent: 'Review a runtime lesson',
      taskType: 'knowledge-ui',
      contextTags: ['knowledge', 'review'],
      topK: 5,
    }));
    expect(screen.getByTestId('knowledge-runtime-retrieve-result')).toHaveTextContent('Review before durable knowledge writes');
    expect(screen.getByTestId('knowledge-runtime-injection')).toHaveTextContent('Runtime Lessons');
    expect(hostApiMock.recordExperienceExposure).toHaveBeenCalledWith({ requestId: 'ui-receipt', principleIds: ['principle-runtime-1'] });
  });

  it('renders the knowledge hub catalog and supports create, view toggle, open/back, and delete', async () => {
    const workspace = {
      id: 'workspace-release',
      name: 'Release workspace',
      rootPath: 'C:/workspace/release',
      agentId: 'main',
      activeSessionKey: 'agent:main:main',
      permissionMode: 'readOnly' as const,
      createdAt: 1,
      updatedAt: 1,
      lastOpenedAt: 1,
      state: {},
    };
    useWorkspacesStore.setState({ profiles: [workspace] });
    hostApiMock.saveSourceSet.mockResolvedValueOnce({
      success: true,
      sourceSet: {
        id: 'ks-created',
        title: 'Release Playbook',
        sourceRefs: [],
        createdAt: '2026-11-29T00:00:00.000Z',
        updatedAt: '2026-11-29T00:00:00.000Z',
      },
    });
    hostApiMock.deleteSourceSet.mockResolvedValueOnce({ success: true });

    renderKnowledge();
    await screen.findByTestId('knowledge-hub-catalog');
    expect(screen.getByTestId('knowledge-librarian-open')).toBeInTheDocument();
    expect(screen.getByTestId('knowledge-hub-grid')).toHaveAttribute('data-view-mode', 'grid');

    fireEvent.click(screen.getByTestId('knowledge-hub-view-list'));
    expect(screen.getByTestId('knowledge-hub-grid')).toHaveAttribute('data-view-mode', 'list');
    fireEvent.click(screen.getByTestId('knowledge-hub-view-grid'));
    expect(screen.getByTestId('knowledge-hub-grid')).toHaveAttribute('data-view-mode', 'grid');

    fireEvent.click(screen.getByTestId('knowledge-hub-create-open'));
    fireEvent.change(screen.getByTestId('knowledge-hub-name'), { target: { value: 'Release Playbook' } });
    fireEvent.pointerDown(screen.getByTestId('knowledge-hub-workspace-select'));
    fireEvent.click(await screen.findByTestId('knowledge-hub-workspace-option-workspace-release'));
    expect(screen.getByTestId('knowledge-hub-workspace-select')).toHaveTextContent('Release workspace');
    fireEvent.click(screen.getByTestId('knowledge-hub-create'));

    await waitFor(() => expect(hostApiMock.saveSourceSet).toHaveBeenCalledWith({
      title: 'Release Playbook',
      sourceRefs: [],
      metadata: { workspaceId: 'workspace-release' },
    }));
    const card = await screen.findByTestId('knowledge-hub-card-ks-created');
    expect(card).toHaveTextContent('Release Playbook');

    fireEvent.click(within(card).getByTestId('knowledge-hub-card-open'));
    await screen.findByTestId('knowledge-markdown-workspace');
    expect(screen.getByTestId('knowledge-active-collection-title')).toHaveTextContent('Release Playbook');

    fireEvent.click(screen.getByTestId('knowledge-back-to-catalog'));
    const cardAgain = await screen.findByTestId('knowledge-hub-card-ks-created');
    fireEvent.click(within(cardAgain).getByTestId('knowledge-hub-card-delete'));
    await waitFor(() => expect(hostApiMock.deleteSourceSet).toHaveBeenCalledWith({ id: 'ks-created' }));
    await waitFor(() => expect(screen.queryByTestId('knowledge-hub-card-ks-created')).not.toBeInTheDocument());
  });

  it('lists the open knowledge base documents, filters them locally and searches the vault only on demand', async () => {
    hostApiMock.status.mockResolvedValue({ success: true, status: { vaultExists: true, vaultPath: 'C:/clawx/wiki', vaultMode: 'isolated', renderMode: 'native',
      pageCounts: { source: 3, decision: 2 }, sourceCounts: { native: 1 }, warnings: [], obsidianCli: { available: false } } });
    hostApiMock.listSourceSets.mockResolvedValue({ success: true, sourceSets: [{ id: 'ks-core', title: 'Core baseline', createdAt: '2026-11-28T00:00:00.000Z', updatedAt: '2026-11-29T00:00:00.000Z',
      sourceRefs: [
        { id: 'security/auth.md', kind: 'wiki', label: 'Auth baseline', path: 'security/auth.md', revision: 'r14' },
        { id: 'architecture/budget.md', kind: 'wiki', label: 'Retrieval budget', path: 'architecture/budget.md', revision: 'r09' },
      ] }] });
    hostApiMock.get.mockResolvedValue({ success: true, content: '# Auth baseline\nPin the JWT algorithms.' });
    hostApiMock.search.mockResolvedValue({ success: true, results: [{ pagePath: 'notes/budget-review.md', title: 'Budget review' }] });
    renderKnowledge();

    fireEvent.click(within(await screen.findByTestId('knowledge-hub-card-ks-core')).getByTestId('knowledge-hub-card-open'));
    await screen.findByTestId('knowledge-markdown-workspace');
    // Opening a curated knowledge base starts in the immersive single-canvas view with a header doc switcher.
    expect(screen.getByTestId('knowledge-library')).toHaveAttribute('data-sidebar-open', 'false');
    expect(screen.getByTestId('knowledge-doc-switcher')).toHaveTextContent('Auth baseline');
    fireEvent.click(screen.getByTestId('knowledge-sidebar-toggle'));
    expect(screen.getByTestId('knowledge-library')).toHaveAttribute('data-sidebar-open', 'true');
    await waitFor(() => expect(screen.getAllByTestId('knowledge-library-document')).toHaveLength(2));
    expect(screen.getByTestId('knowledge-library-set')).toHaveTextContent('Core baseline');
    expect(screen.getAllByTestId('knowledge-library-document').map((row) => row.textContent)).toEqual(['Auth baseliner14', 'Retrieval budgetr09']);
    expect(screen.queryByTestId('knowledge-search-result')).not.toBeInTheDocument();

    fireEvent.change(screen.getByTestId('knowledge-search-input'), { target: { value: 'budget' } });
    expect(screen.getAllByTestId('knowledge-library-document')).toHaveLength(1);
    expect(screen.getByTestId('knowledge-library-document')).toHaveTextContent('Retrieval budget');
    expect(hostApiMock.search).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('knowledge-search-global'));
    await waitFor(() => expect(screen.getByTestId('knowledge-search-result')).toHaveTextContent('Budget review'));
    expect(hostApiMock.search).toHaveBeenCalledWith(expect.objectContaining({ query: 'budget' }));
    expect(screen.queryByTestId('knowledge-library-document')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('knowledge-library-back'));
    expect(screen.getAllByTestId('knowledge-library-document')).toHaveLength(2);
    expect(screen.getByTestId('knowledge-search-input')).toHaveValue('');

    fireEvent.pointerDown(screen.getByTestId('knowledge-library-set'));
    fireEvent.click(await screen.findByTestId('knowledge-library-set-option-vault'));
    await waitFor(() => expect(screen.getByTestId('knowledge-library-type-source-note')).toHaveTextContent('3'));
    expect(screen.getByTestId('knowledge-library-type-decision')).toHaveTextContent('2');
    expect(screen.queryByTestId('knowledge-library-document')).not.toBeInTheDocument();
  });

  it('takes the draft title from the Markdown H1 instead of a separate title field', async () => {
    renderKnowledge('/knowledge?view=workspace');
    fireEvent.click(await screen.findByTestId('knowledge-new-note'));
    fireEvent.change(screen.getByTestId('knowledge-editor-title'), { target: { value: 'Release checklist' } });
    fireEvent.change(screen.getByTestId('knowledge-markdown-editor'), { target: { value: 'Sign the build.' } });
    fireEvent.click(screen.getByTestId('knowledge-editor-save-draft'));

    await waitFor(() => expect(hostApiMock.createDraft).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Release checklist',
      body: '# Release checklist\n\nSign the build.',
      sourceIds: ['manual:release-checklist'],
    })));
    expect(markdownTitle('```sh\n# not a title\n```\nIntro\n# Real title #')).toBe('Real title');
    const parts = splitMarkdownTitle('Intro\n\n# Real title #\n\nBody');
    expect(parts).toMatchObject({ title: 'Real title', before: 'Intro', after: 'Body' });
    expect(composeMarkdownTitle(parts, { title: 'Updated title' })).toBe('Intro\n\n# Updated title #\n\nBody');
    expect(composeMarkdownTitle(parts, { before: 'Preamble', after: 'Updated body' })).toBe('Preamble\n\n# Real title #\n\nUpdated body');
    expect(composeMarkdownTitle(splitMarkdownTitle('Body'), { title: 'Document title' })).toBe('# Document title\n\nBody');
    expect(composeMarkdownTitle(splitMarkdownTitle('# Existing title\n'), { after: 'Body.' })).toBe('# Existing title\n\nBody.');
    expect(composeMarkdownTitle(splitMarkdownTitle('Setext title\n===\nBody'), { title: 'Updated title' })).toBe('Updated title\n===\nBody');
    expect(markdownTitle('Setext title\n===\nBody')).toBe('Setext title');
    expect(markdownTitle('## Only a section\nBody')).toBe('');
  });

  it('supports Obsidian-style live block editing, slash commands, task toggles, and lossless source mode', async () => {
    const sample = 'Lead paragraph.\n\n## Core rules\n\n- [ ] Enforce HS256\n- [x] Check exp\n\n```ts\nconst ok = true;\n```';
    const parsed = parseLiveMarkdownBlocks(sample);
    expect(parsed.blocks.map((block) => block.kind)).toEqual(['paragraph', 'heading', 'list', 'code']);
    expect(updateLiveMarkdownBlock(parsed, 1, '## Updated rules')).toContain('## Updated rules\n\n- [ ] Enforce HS256');
    expect(toggleMarkdownTaskItem(parsed.blocks[2].raw, 0)).toBe('- [x] Enforce HS256\n- [x] Check exp');
    expect(applyMarkdownInlineFormat('verify token', 7, 12, 'bold')).toEqual({
      value: 'verify **token**',
      selectionStart: 9,
      selectionEnd: 14,
    });
    expect(extractDocumentOutline('Auth baseline', parsed).map((item) => item.text)).toEqual([
      'Auth baseline',
      'Core rules',
    ]);

    hostApiMock.get.mockResolvedValue({ success: true, content: `# Auth baseline\n\n${sample}` });
    hostApiMock.search.mockResolvedValue({ success: true, results: [{ pagePath: 'security/auth.md', title: 'Auth baseline' }] });

    renderKnowledge('/knowledge?view=workspace');
    fireEvent.change(await screen.findByTestId('knowledge-search-input'), { target: { value: 'auth' } });
    fireEvent.click(screen.getByTestId('knowledge-search-submit'));
    fireEvent.click(await screen.findByTestId('knowledge-search-result'));

    await screen.findByTestId('knowledge-live-block-1');
    expect(screen.getByTestId('knowledge-live-block-1').querySelector('h2')).toHaveTextContent('Core rules');

    // Click the H2 block to reveal inline Markdown syntax, edit it, and press Escape to return to rendered typography.
    fireEvent.click(screen.getByTestId('knowledge-live-block-1'));
    expect(screen.getByTestId('knowledge-markdown-editor')).toHaveValue('## Core rules');
    fireEvent.change(screen.getByTestId('knowledge-markdown-editor'), { target: { value: '## Hardened rules' } });
    fireEvent.keyDown(screen.getByTestId('knowledge-markdown-editor'), { key: 'Escape' });
    expect(screen.getByTestId('knowledge-live-block-1').querySelector('h2')).toHaveTextContent('Hardened rules');

    // Toggle the secondary Source view and verify the full Markdown round-trips cleanly.
    fireEvent.click(screen.getByTestId('knowledge-editor-source-toggle'));
    expect(screen.getByTestId('knowledge-markdown-editor')).toHaveValue(
      `# Auth baseline\n\nLead paragraph.\n\n## Hardened rules\n\n- [ ] Enforce HS256\n- [x] Check exp\n\n\`\`\`ts\nconst ok = true;\n\`\`\``,
    );
    fireEvent.click(screen.getByTestId('knowledge-editor-source-toggle'));
    expect(screen.getByTestId('knowledge-editor-title')).toHaveValue('Auth baseline');

    // Slash menu inserts structured Markdown blocks in a blank note.
    fireEvent.click(screen.getByTestId('knowledge-new-note'));
    fireEvent.change(screen.getByTestId('knowledge-markdown-editor'), { target: { value: '/' } });
    expect(screen.getByTestId('knowledge-slash-menu')).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByTestId('knowledge-slash-task'));
    expect(screen.getByTestId('knowledge-markdown-editor')).toHaveValue('- [ ] ');
  });

  it('shows delegated actions when the Source Set list cannot read the active workspace', async () => {
    hostApiMock.listSourceSets.mockRejectedValueOnce(new Error('Source Set workspace unavailable'));
    hostApiMock.delegationToolEffects.mockResolvedValue({
      success: true,
      toolEffects: [{
        action: 'source-set.create', hostRoute: 'knowledge.saveSourceSet', effect: 'knowledge-write',
        requiresDelegation: false, delegatable: true, sideEffects: ['source-set-record'],
      }],
    });
    renderKnowledge();
    await waitFor(() => expect(screen.getByTestId('knowledge-error')).toHaveTextContent('Source Set workspace unavailable'));
    fireEvent.pointerDown(screen.getByTestId('knowledge-more-actions'));
    fireEvent.click(await screen.findByTestId('knowledge-tab-governance'));
    expect(await screen.findByTestId('knowledge-delegation-action-source-set.create')).toBeInTheDocument();
  });

  it('previews Source Set reorder/removal and replays a lost receipt when resubmitting a conflict', async () => {
    const initialSet = {
      id: 'ks-manuals',
      title: 'Release Manuals',
      workspaceId: 'ws-1',
      revision: '1',
      contentDigest: 'sha256:1111111111111111111111111111111111111111111111111111111111111111',
      sourceRefs: [
        { id: 'manuals/install.md', path: 'manuals/install.md', kind: 'wiki' as const, label: 'Install Manual' },
        { id: 'manuals/upgrade.md', path: 'manuals/upgrade.md', kind: 'wiki' as const, label: 'Upgrade Manual' },
        { id: 'manuals/rollback.md', path: 'manuals/rollback.md', kind: 'wiki' as const, label: 'Rollback Manual' },
      ],
      createdAt: '2026-11-30T00:00:00.000Z',
      updatedAt: '2026-11-30T00:00:00.000Z',
    };
    const latestServerSet = {
      ...initialSet,
      title: 'Release Manuals v2',
      revision: '2',
      contentDigest: 'sha256:2222222222222222222222222222222222222222222222222222222222222222',
      sourceRefs: [
        initialSet.sourceRefs[0],
        initialSet.sourceRefs[1],
        initialSet.sourceRefs[2],
        { id: 'manuals/security.md', path: 'manuals/security.md', kind: 'wiki' as const, label: 'Security Manual' },
      ],
    };
    hostApiMock.listSourceSets.mockResolvedValue({ success: true, sourceSets: [initialSet] });
    hostApiMock.saveSourceSet
      .mockResolvedValueOnce({
        success: false,
        error: 'source_set_revision_conflict',
        conflict: {
          kind: 'revision_conflict',
          sourceSetId: 'ks-manuals',
          expectedRevision: '1',
          currentRevision: '2',
          currentSourceSet: latestServerSet,
          diff: {
            added: [],
            removed: [
              initialSet.sourceRefs[2],
              { id: 'manuals/security.md', path: 'manuals/security.md', kind: 'wiki' as const, label: 'Security Manual' },
            ],
            reordered: true,
            titleChanged: true,
            previousTitle: 'Release Manuals v2',
            nextTitle: 'Release Manuals',
            previousOrder: latestServerSet.sourceRefs.map((ref) => ref.id),
            nextOrder: ['manuals/upgrade.md', 'manuals/install.md'],
          },
        },
      })
      .mockRejectedValueOnce(new Error('Save response lost'))
      .mockImplementationOnce(async (payload) => ({
        success: true,
        sourceSet: {
          ...initialSet,
          revision: '3',
          contentDigest: 'sha256:3333333333333333333333333333333333333333333333333333333333333333',
          sourceRefs: [initialSet.sourceRefs[1], initialSet.sourceRefs[0]],
        },
        receipt: {
          status: 'replayed',
          replayed: true,
          sourceSetId: 'ks-manuals',
          workspaceId: 'ws-1',
          idempotencyKey: payload.idempotencyKey,
          previousRevision: '2',
          revision: '3',
          contentDigest: 'sha256:3333333333333333333333333333333333333333333333333333333333333333',
          savedAt: '2026-11-30T00:01:00.000Z',
          memberDiff: {
            added: [],
            removed: [initialSet.sourceRefs[2]],
            reordered: true,
            titleChanged: false,
            previousTitle: 'Release Manuals',
            nextTitle: 'Release Manuals',
            previousOrder: latestServerSet.sourceRefs.map((ref) => ref.id),
            nextOrder: ['manuals/upgrade.md', 'manuals/install.md'],
          },
          underlyingSources: [
            { id: 'manuals/upgrade.md', path: 'manuals/upgrade.md', kind: 'wiki', label: 'Upgrade Manual', referenceOnly: true },
            { id: 'manuals/install.md', path: 'manuals/install.md', kind: 'wiki', label: 'Install Manual', referenceOnly: true },
          ],
        },
      }));

    renderKnowledge();
    await waitFor(() => expect(hostApiMock.listSourceSets).toHaveBeenCalled());

    fireEvent.click(screen.getByTestId('knowledge-source-tools'));
    await waitFor(() => expect(screen.getByTestId('knowledge-utility-sheet')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId('knowledge-source-set-saved')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('knowledge-source-set-saved'));
    expect(screen.getByTestId('knowledge-source-set-revision')).toBeInTheDocument();

    // Move second item up and remove third item
    fireEvent.click(screen.getAllByTestId('knowledge-source-set-move-up')[1]);
    fireEvent.click(screen.getAllByTestId('knowledge-source-set-remove')[2]);
    expect(screen.getByTestId('knowledge-source-set-preview')).toBeInTheDocument();

    // First save hits revision conflict and displays diff + recovery buttons
    fireEvent.click(screen.getByTestId('knowledge-source-set-save'));
    await waitFor(() => expect(screen.getByTestId('knowledge-source-set-conflict')).toBeInTheDocument());
    const conflictDiff = screen.getByTestId('knowledge-source-set-conflict-diff');
    expect(conflictDiff).toHaveTextContent('Title changed from "Release Manuals v2" to "Release Manuals"');
    expect(conflictDiff).toHaveTextContent('Member order changed from manuals/install.md → manuals/upgrade.md → manuals/rollback.md → manuals/security.md to manuals/upgrade.md → manuals/install.md');
    expect(hostApiMock.saveSourceSet).toHaveBeenNthCalledWith(1, expect.objectContaining({
      id: 'ks-manuals',
      expectedRevision: '1',
      sourceRefs: [initialSet.sourceRefs[1], initialSet.sourceRefs[0]],
    }));

    fireEvent.click(screen.getByTestId('knowledge-source-set-conflict-resubmit'));
    await waitFor(() => expect(screen.getByTestId('knowledge-error')).toHaveTextContent('Save response lost'));
    expect(hostApiMock.saveSourceSet).toHaveBeenNthCalledWith(2, expect.objectContaining({
      id: 'ks-manuals',
      expectedRevision: '2',
      sourceRefs: [initialSet.sourceRefs[1], initialSet.sourceRefs[0]],
      idempotencyKey: expect.stringMatching(/^ksop_/u),
    }));
    const [[staleRequest], [resubmission]] = hostApiMock.saveSourceSet.mock.calls;
    expect(resubmission.idempotencyKey).not.toBe(staleRequest.idempotencyKey);

    fireEvent.click(screen.getByTestId('knowledge-source-set-conflict-resubmit'));
    await waitFor(() => expect(screen.getByTestId('knowledge-source-set-receipt')).toHaveTextContent('Replayed v3'));
    expect(hostApiMock.saveSourceSet).toHaveBeenNthCalledWith(3, resubmission);
    expect(screen.queryByTestId('knowledge-source-set-conflict')).not.toBeInTheDocument();
  });
});
