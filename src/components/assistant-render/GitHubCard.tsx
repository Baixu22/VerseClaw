import { ArrowUpRight, CircleDot, FileCode2, GitCommitHorizontal, Github, GitPullRequest, Tag } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { hostApi } from '@/lib/host-api';
import { maskChatSecrets } from '@/lib/chat-display-text';
import { parseGitHubUrl } from '@/lib/github-link';
import { shortDisplayUrl } from '@/lib/url-presentation';
import { cn } from '@/lib/utils';
import { LinkHoverCard } from './WebsiteLink';

export function GitHubCard({
  url,
  presentation = 'inline',
  allowSidePreview = false,
  hoverCard = false,
}: {
  url: string;
  presentation?: 'inline' | 'address' | 'composer';
  allowSidePreview?: boolean;
  hoverCard?: boolean;
}) {
  const { t } = useTranslation('chat');
  const info = parseGitHubUrl(url);
  if (!info) return null;

  const Icon = info.type === 'pr'
    ? GitPullRequest
    : info.type === 'commit'
      ? GitCommitHorizontal
      : info.type === 'issue'
        ? CircleDot
        : info.type === 'file'
          ? FileCode2
          : info.type === 'release'
            ? Tag
            : Github;

  const label = maskChatSecrets(info.label);
  const ownerPrefix = info.owner && info.repo ? `${maskChatSecrets(info.owner)}/` : undefined;
  const repoName = info.repo ? maskChatSecrets(info.repo) : label;
  const repoFull = info.owner && info.repo ? `${maskChatSecrets(info.owner)}/${maskChatSecrets(info.repo)}` : label;
  const subText = info.sub ? maskChatSecrets(info.sub) : undefined;
  const isAddress = presentation === 'address';
  const isComposer = presentation === 'composer';

  const open = async () => {
    try {
      await hostApi.shell.openExternal(url);
    } catch {
      toast.error(t('resources.media.openFailed'));
    }
  };

  const button = (
    <button
      type="button"
      className={cn(
        'chat-github-reference',
        isAddress && 'chat-github-reference--address',
        isComposer && 'chat-github-reference--composer',
      )}
      data-testid="chat-resource-github-link"
      data-kind={info.type}
      aria-label={label}
      title={hoverCard ? undefined : label}
      onClick={open}
    >
      {isAddress || isComposer ? (
        <>
          <span className="chat-website-icon" aria-hidden="true">
            <Icon aria-hidden="true" />
          </span>
          <span className="chat-website-link-text">
            <span className="chat-website-link-label">
              {ownerPrefix && <span className="chat-website-link-dim">{ownerPrefix}</span>}
              {repoName}
            </span>
            {subText && (
              <span className={cn('chat-website-link-detail', info.subMono && 'is-mono')}>{subText}</span>
            )}
          </span>
          {isAddress && <ArrowUpRight aria-hidden="true" className="chat-website-link-go" />}
        </>
      ) : (
        <>
          <Icon aria-hidden="true" />
          <span>{info.sub && info.owner && info.repo ? repoFull : label}</span>
          {subText && info.owner && info.repo && (
            <span className={cn('chat-website-link-sub', info.subMono && 'is-mono')}>{subText}</span>
          )}
        </>
      )}
    </button>
  );

  if (!hoverCard) return button;

  const kindLabel = info.type === 'other'
    ? 'GitHub'
    : `GitHub · ${t('githubCard.type.' + info.type, info.type)}`;
  const maskedUrl = maskChatSecrets(url);

  return (
    <LinkHoverCard
      ariaLabel={label}
      siteIcon={<span className="chat-website-icon" aria-hidden="true"><Icon aria-hidden="true" /></span>}
      siteLabel={kindLabel}
      fallbackTitle={label}
      fallbackDescription={info.detail && info.type !== 'file' ? maskChatSecrets(info.detail) : undefined}
      statusNode={info.type === 'commit' && subText ? <span className="is-mono">{subText}</span> : undefined}
      footerUrl={shortDisplayUrl(maskedUrl)}
      fullUrlTitle={maskedUrl}
      copyValue={maskedUrl}
      allowSidePreview={allowSidePreview}
      sidePreviewUrl={url}
    >
      {button}
    </LinkHoverCard>
  );
}
