import { useTranslation } from 'react-i18next';
import { CodeReviewPanel } from '@/pages/CodeReview';
import { RemoteForgePanel } from '@/pages/CodeReview/RemoteForgePanel';
import { cn } from '@/lib/utils';
import { useArtifactPanel } from '@/stores/artifact-panel';
import type { WorkspaceArtifactPanelState, WorkspaceReviewView } from '@shared/types/workspace';
import type { GithubPrSummary } from '@shared/types/git';
import { WorkspaceGitPanel } from './WorkspaceGitPanel';
import { FilePreviewBody } from './FilePreviewBody';

const REVIEW_VIEWS: readonly WorkspaceReviewView[] = ['changes', 'ai-review', 'pull-requests'];

export function WorkspaceReviewPanel({
  sessionState,
  onSessionStateChange,
  onPullRequestObserved,
}: {
  sessionState?: WorkspaceArtifactPanelState;
  onSessionStateChange?: (patch: WorkspaceArtifactPanelState) => void;
  onPullRequestObserved?: (pullRequest: GithubPrSummary, branch?: string) => void;
}) {
  const { t } = useTranslation('chat');
  const view = useArtifactPanel((state) => state.reviewView);
  const setReviewView = useArtifactPanel((state) => state.setReviewView);
  const intentSelectedPath = useArtifactPanel((state) => state.selectedPath);
  const setIntentSelectedPath = useArtifactPanel((state) => state.setSelectedPath);
  const focusedFile = useArtifactPanel((state) => state.focusedFile);

  const selectView = (next: WorkspaceReviewView) => {
    setReviewView(next);
    onSessionStateChange?.({ reviewView: next });
  };

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="workspace-review-panel">
      <div className="flex h-9 shrink-0 items-center border-b border-border/60 px-3">
        <div className="inline-flex h-6 items-center gap-0.5 rounded-md bg-black/[0.04] p-0.5 dark:bg-white/[0.06]" role="tablist" aria-label={t('workspace.review.views.label')}>
          {REVIEW_VIEWS.map((entry) => (
            <button
              key={entry}
              type="button"
              role="tab"
              aria-selected={view === entry}
              data-testid={`workspace-review-view-${entry}`}
              className={cn(
                'h-5 rounded-[5px] px-2.5 text-2xs font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground motion-reduce:transition-none',
                view === entry && 'bg-background text-foreground shadow-[0_0_0_0.5px_hsl(var(--border)/0.8),0_1px_2px_rgb(0_0_0/0.04)] dark:bg-white/[0.1]',
              )}
              onClick={() => selectView(entry)}
            >
              {t(`workspace.review.views.${entry}`)}
            </button>
          ))}
        </div>
      </div>
      <div className={cn('min-h-0 flex-1', view === 'changes' ? 'overflow-hidden' : 'overflow-auto')}>
        {view === 'changes' && (
          focusedFile ? (
            <FilePreviewBody key={focusedFile.filePath} file={focusedFile} compact mode="diff" />
          ) : (
            <WorkspaceGitPanel
              selectedPath={sessionState?.gitSelectedPath ?? intentSelectedPath}
              diffMode={sessionState?.gitDiffMode ?? 'unstaged'}
              onPullRequestObserved={onPullRequestObserved}
              onSelectedPathChange={(gitSelectedPath) => {
                setIntentSelectedPath(gitSelectedPath);
                onSessionStateChange?.({ gitSelectedPath });
              }}
              onDiffModeChange={(gitDiffMode) => onSessionStateChange?.({ gitDiffMode })}
            />
          )
        )}
        {view === 'ai-review' && <CodeReviewPanel embedded />}
        {view === 'pull-requests' && <RemoteForgePanel />}
      </div>
    </div>
  );
}
