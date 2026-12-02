export type GitHubLink = {
  type: 'repo' | 'issue' | 'pr' | 'commit' | 'profile' | 'file' | 'release' | 'other';
  label: string;
  detail?: string;
  owner?: string;
  repo?: string;
  sub?: string;
  subMono?: boolean;
};

export function parseGitHubUrl(href: string): GitHubLink | null {
  let url: URL;
  try { url = new URL(href); } catch { return null; }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || !/^(www\.)?github\.com$/.test(url.hostname)) return null;
  const [owner, rawName, section, id, ...rest] = url.pathname.split('/').filter(Boolean);
  if (!owner) return null;
  if (!rawName) return { type: 'profile', label: owner, owner };
  const repoName = rawName.replace(/\.git$/, '');
  const repo = `${owner}/${repoName}`;
  if (!section) return { type: 'repo', label: repo, owner, repo: repoName };
  if ((section === 'issues' || section === 'pull') && /^\d+$/.test(id ?? '')) {
    const sub = `#${id}`;
    return { type: section === 'pull' ? 'pr' : 'issue', label: `${repo} ${sub}`, owner, repo: repoName, sub };
  }
  if (section === 'commit' && id) {
    const sub = id.slice(0, 7);
    return { type: 'commit', label: `${repo} ${sub}`, owner, repo: repoName, sub, subMono: true };
  }
  if (section === 'blob' && rest.length) {
    const lineAnchor = /^#L\d+(?:-L\d+)?$/.test(url.hash) ? url.hash : '';
    const lines = lineAnchor ? ' ' + lineAnchor.slice(1) : '';
    const fileName = rest.at(-1)!;
    return {
      type: 'file',
      label: fileName + lines,
      detail: [repo, id, ...rest].join('/'),
      owner,
      repo: repoName,
      sub: fileName + lineAnchor,
      subMono: true,
    };
  }
  if (section === 'releases' && id === 'tag' && rest.length) {
    const tag = rest.join('/');
    return { type: 'release', label: `${repo} · ${tag}`, owner, repo: repoName, sub: tag };
  }
  return {
    type: 'other',
    label: repo,
    detail: [section, id, ...rest].filter(Boolean).join('/'),
    owner,
    repo: repoName,
  };
}
