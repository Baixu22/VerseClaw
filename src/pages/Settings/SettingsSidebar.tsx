import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { useUiOverlay } from '@/components/layout/ui-overlay-context';
import { filterSettingsSections } from '@/lib/settings-search';
import { resolveSettingsSection } from './route-config';
import { SettingsNavIcon, type SettingsIconName } from './codex-settings-icons';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

const sections = [
  { id: 'general', to: '/settings/general', icon: 'general', group: 'experience' },
  { id: 'models', to: '/settings/models', icon: 'config', group: 'configuration' },
  { id: 'agents', to: '/settings/agents', icon: 'account', group: 'configuration' },
  { id: 'skills', to: '/settings/skills', icon: 'plugins', group: 'configuration' },
  { id: 'channels', to: '/settings/channels', icon: 'connections', group: 'configuration' },
  { id: 'browser', to: '/settings/browser', icon: 'browser', group: 'configuration' },
  { id: 'billing', to: '/settings/billing', icon: 'appearance', group: 'operations' },
  { id: 'storage', to: '/settings/storage', icon: 'worktrees', group: 'operations' },
  { id: 'system', to: '/settings/system', icon: 'computer', group: 'operations' },
  { id: 'developer', to: '/settings/developer', icon: 'hooks', group: 'operations' },
  { id: 'archived', to: '/settings/archived', icon: 'archived', group: 'experience' },
  { id: 'recovery', to: '/settings/recovery', icon: 'computer', group: 'operations' },
] satisfies Array<{
  id: string;
  to: string;
  icon: SettingsIconName;
  group: 'configuration' | 'experience' | 'operations';
}>;

export function SettingsSidebar() {
  const { t } = useTranslation(['settings', 'common']);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { requestCloseSettings } = useUiOverlay();
  const [query, setQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);
  const currentSection = resolveSettingsSection(pathname);
  const isMac = typeof window !== 'undefined' && window.electron?.platform === 'darwin';
  const filtered = useMemo(() => filterSettingsSections(sections.map((section) => ({
    ...section,
    title: t(`settings:navigation.${section.id}.title`),
    description: t(`settings:navigation.${section.id}.description`),
    keywords: t(`settings:navigation.${section.id}.keywords`, { defaultValue: '' }),
  })), query), [query, t]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <aside data-testid="settings-sidebar" data-settings-appearance="" className="codex-settings-sidebar flex min-h-0 w-[clamp(220px,24vw,275px)] shrink-0 flex-col bg-surface-sidebar p-2">
      <button type="button" data-testid="settings-back-button" onClick={() => requestCloseSettings()} className="codex-settings-back">
        <SettingsNavIcon name="back" />
        <span>{t('settings:navigation.back')}</span>
      </button>
      <label className="settings-search-label mb-3 flex h-7 shrink-0 items-center gap-2 rounded-[12.5px] border-[0.667px] border-border/70 bg-foreground/[0.03] px-2 text-muted-foreground focus-within:ring-2 focus-within:ring-ring">
        <SettingsNavIcon name="search" />
        <input
          ref={searchInputRef}
          data-testid="settings-sidebar-search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && query) {
              event.preventDefault();
              setQuery('');
            }
          }}
          placeholder={t('common:actions.search')}
          aria-label={t('common:actions.search')}
          className="min-w-0 flex-1 border-0 bg-transparent p-0 text-sm font-[445] leading-[18px] text-foreground outline-none placeholder:text-muted-foreground/80"
        />
        {query ? (
          <button
            type="button"
            aria-label={t('settings:navigation.clearSearch')}
            onClick={() => setQuery('')}
            className="sp-search-clear"
          >
            <X size={12} aria-hidden="true" />
          </button>
        ) : (
          <kbd aria-hidden="true" className="codex-settings-sidebar-kbd">
            {isMac ? '⌘K' : 'Ctrl K'}
          </kbd>
        )}
      </label>
      <select
        className="settings-mobile-select hidden h-10 min-w-0 rounded-lg border border-border bg-surface-input px-2 text-sm text-foreground"
        data-testid="settings-mobile-section"
        aria-label={t('settings:title')}
        value={filtered.some((section) => section.id === currentSection) ? currentSection : ''}
        onChange={(event) => navigate(`/settings/${event.target.value}`)}
      >
        <option value="" disabled>{t('settings:navigation.chooseSection')}</option>
        {filtered.map((section) => <option key={section.id} value={section.id}>{section.title}</option>)}
      </select>
      <nav className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto pb-2">
        {(['configuration', 'experience', 'operations'] as const).map((group) => {
          const items = filtered.filter((section) => section.group === group);
          if (!items.length) return null;
          return (
            <section key={group} className="codex-settings-sidebar-group flex flex-col gap-px">
              <h2 className="codex-settings-sidebar-group-title">
                {t(`settings:navigation.groups.${group}`)}
              </h2>
              {items.map((section) => {
                const active = currentSection === section.id;
                return (
                  <Tooltip key={section.id}>
                  <TooltipTrigger asChild>
                  <Link
                    to={section.to}
                    data-testid={`settings-nav-${section.id}`}
                    aria-current={active ? 'page' : undefined}
                    className="codex-settings-nav-item"
                  >
                    <span className="flex w-4 shrink-0 items-center justify-center"><SettingsNavIcon name={section.icon} /></span>
                    <span className="truncate">{section.title}</span>
                  </Link>
                  </TooltipTrigger>
                  <TooltipContent side="right" collisionPadding={12} className="max-w-64">
                    <div><p className="font-medium">{section.title}</p><p className="mt-1 leading-5 text-muted-foreground">{section.description}</p></div>
                  </TooltipContent>
                  </Tooltip>
                );
              })}
            </section>
          );
        })}
      </nav>
    </aside>
  );
}
