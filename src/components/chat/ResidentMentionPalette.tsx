import { useEffect, useRef } from 'react';
import {
  AtSign,
  Blocks,
  BookOpen,
  Bot,
  Clock3,
  Compass,
  ListTodo,
  PanelRight,
  Radio,
  type LucideIcon,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  RESIDENT_PANEL_IDS,
  type ResidentEntityCatalog,
  type ResidentStatusTone,
} from '@/lib/composer-references';
import { knowledgeBotQuestion } from '@/pages/Chat/knowledge-bot-mention';

export type ResidentMentionGroup = 'agents' | 'knowledge' | 'tasks' | 'panels' | 'services' | 'routes';

export type ResidentMentionItem = {
  id: string;
  group: ResidentMentionGroup;
  token: string;
  label: string;
  subtitle: string;
  icon: LucideIcon;
  statusTone?: ResidentStatusTone;
};

export type ResidentMentionState = {
  active: boolean;
  query: string;
  replacementStart: number;
  replacementEnd: number;
};

const INACTIVE_MENTION: ResidentMentionState = {
  active: false,
  query: '',
  replacementStart: 0,
  replacementEnd: 0,
};

export function parseResidentMentionInput(value: string): ResidentMentionState {
  if (!value) return INACTIVE_MENTION;
  if (knowledgeBotQuestion(value) !== null) return INACTIVE_MENTION;
  const match = /(^|\s)@([^\s/]*)$/u.exec(value);
  if (!match) return INACTIVE_MENTION;
  const prefixLength = match[1]?.length ?? 0;
  return {
    active: true,
    query: (match[2] ?? '').trim().toLowerCase(),
    replacementStart: match.index + prefixLength,
    replacementEnd: value.length,
  };
}

const QUICK_RESIDENT_ROUTES: ReadonlyArray<{ path: string; slug: string }> = [
  { path: '/settings/models', slug: 'settings.models' },
  { path: '/settings/capabilities', slug: 'settings.capabilities' },
  { path: '/settings/general', slug: 'settings.general' },
  { path: '/knowledge', slug: 'knowledge' },
  { path: '/task-ledger', slug: 'task-ledger' },
  { path: '/observability', slug: 'observability' },
  { path: '/cron', slug: 'cron' },
  { path: '/inbox', slug: 'inbox' },
];

export function buildResidentMentionItems(
  query: string,
  catalog: ResidentEntityCatalog | undefined,
  t: (key: string, options?: Record<string, unknown>) => string,
  includeKnowledgeBot: boolean,
): ResidentMentionItem[] {
  const items: ResidentMentionItem[] = [];
  const seen = new Set<string>();
  const push = (item: ResidentMentionItem) => {
    if (seen.has(item.id)) return;
    seen.add(item.id);
    if (query) {
      const hay = `${item.group} ${item.token} ${item.label} ${item.subtitle}`.toLowerCase();
      if (!hay.includes(query)) return;
    }
    items.push(item);
  };

  if (includeKnowledgeBot) {
    push({
      id: 'agent:knowledge-bot',
      group: 'agents',
      token: '@knowledge',
      label: t('composer.residentTargets.knowledgeBot'),
      subtitle: '@knowledge',
      icon: BookOpen,
      statusTone: 'active',
    });
  }

  for (const agent of catalog?.agents?.values() ?? []) {
    push({
      id: `agent:${agent.id}`,
      group: 'agents',
      token: `@agent:${agent.id}`,
      label: agent.name,
      subtitle: agent.modelDisplay || `@agent:${agent.id}`,
      icon: Bot,
      statusTone: 'done',
    });
  }

  for (const sourceSet of catalog?.sourceSets?.values() ?? []) {
    push({
      id: `knowledge:${sourceSet.id}`,
      group: 'knowledge',
      token: `@set:${sourceSet.id}`,
      label: sourceSet.title,
      subtitle: `${sourceSet.count ?? 0} · @set:${sourceSet.id}`,
      icon: BookOpen,
      statusTone: 'done',
    });
  }

  let taskCount = 0;
  const taskIds = new Set<string>();
  for (const task of catalog?.tasks?.values() ?? []) {
    if (taskIds.has(task.id)) continue;
    taskIds.add(task.id);
    if (taskCount >= 8) break;
    const token = /^TF-\d+/i.test(task.id) ? `#${task.id}` : `task:${task.id}`;
    push({
      id: `task:${task.id}`,
      group: 'tasks',
      token,
      label: task.title,
      subtitle: task.status ? `${token} · ${task.status}` : token,
      icon: ListTodo,
      statusTone: task.status === 'doing' ? 'active' : task.status === 'done' ? 'done' : task.status === 'blocked' ? 'error' : 'idle',
    });
    taskCount += 1;
  }

  for (const panelId of RESIDENT_PANEL_IDS) {
    push({
      id: `panel:${panelId}`,
      group: 'panels',
      token: `@panel:${panelId}`,
      label: t(`composer.residentPanels.${panelId}`),
      subtitle: `@panel:${panelId}`,
      icon: PanelRight,
    });
  }

  for (const server of catalog?.mcpServers?.values() ?? []) {
    push({
      id: `mcp:${server.id}`,
      group: 'services',
      token: `mcp:${server.id}`,
      label: server.name,
      subtitle: `mcp:${server.id}`,
      icon: Blocks,
      statusTone: server.enabled === false ? 'idle' : server.runtimeStatus === 'connected' ? 'done' : server.runtimeStatus === 'error' ? 'error' : 'idle',
    });
  }

  for (const job of catalog?.cronJobs?.values() ?? []) {
    push({
      id: `cron:${job.id}`,
      group: 'services',
      token: `cron:${job.id}`,
      label: job.name,
      subtitle: job.scheduleLabel || `cron:${job.id}`,
      icon: Clock3,
      statusTone: job.enabled === false ? 'idle' : 'done',
    });
  }

  for (const channel of catalog?.channels?.values() ?? []) {
    push({
      id: `channel:${channel.id}`,
      group: 'services',
      token: `channel:${channel.id}`,
      label: channel.name,
      subtitle: `channel:${channel.id}`,
      icon: Radio,
      statusTone: channel.status === 'connected' ? 'done' : channel.status === 'error' ? 'error' : 'idle',
    });
  }

  for (const route of QUICK_RESIDENT_ROUTES) {
    push({
      id: `route:${route.path}`,
      group: 'routes',
      token: `@route:${route.path.slice(1)}`,
      label: t(`composer.residentRoutes.${route.slug}`),
      subtitle: route.path,
      icon: Compass,
    });
  }

  return items.slice(0, 18);
}

export function ResidentMentionPalette({
  id = 'chat-resident-mention-menu',
  items,
  query,
  selectedIndex,
  onHover,
  onSelect,
}: {
  id?: string;
  items: ResidentMentionItem[];
  query: string;
  selectedIndex: number;
  onHover: (index: number) => void;
  onSelect: (item: ResidentMentionItem) => void;
}) {
  const { t } = useTranslation('chat');
  const selectedOptionRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    selectedOptionRef.current?.scrollIntoView({ block: 'nearest' });
  }, [items, selectedIndex]);
  if (items.length === 0) return null;

  return (
    <div
      id={id}
      role="listbox"
      aria-label={t('composer.residentMentions.menuLabel')}
      data-testid="chat-resident-mention-menu"
      data-layout="compact-command-list"
      className="codex-slash-palette absolute bottom-full left-0 z-30 mb-2 flex w-[min(520px,100%)] max-h-[min(296px,46vh)] flex-col overflow-hidden rounded-2xl border border-[var(--color-chat-tray-border)] bg-[var(--color-chat-menu)] shadow-[var(--shadow-chat-menu)]"
    >
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--color-chat-tray-border)] px-3 py-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <AtSign className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <p className="truncate text-xs font-medium text-foreground">{t('composer.residentMentions.title')}</p>
          </div>
          <p className="mt-0.5 truncate text-2xs leading-4 text-muted-foreground">
            {t('composer.residentMentions.subtitle')}
          </p>
        </div>
        <code className="shrink-0 rounded-md bg-[var(--color-chat-tray)] px-1.5 py-0.5 font-mono text-2xs text-muted-foreground">
          @{query}
        </code>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-1.5 [scrollbar-gutter:stable]">
        {items.map((item, index) => {
          const previous = items[index - 1];
          const showGroup = !previous || previous.group !== item.group;
          const selected = index === selectedIndex;
          const Icon = item.icon;

          return (
            <div key={item.id}>
              {showGroup && (
                <div
                  className="sticky top-0 z-10 bg-[var(--color-chat-menu)]/95 px-2 pb-1 pt-2 backdrop-blur-sm"
                  data-testid={`chat-resident-mention-group-${item.group}`}
                >
                  <div className="text-tiny font-medium text-muted-foreground/80">
                    {t(`composer.residentMentions.groups.${item.group}`)}
                  </div>
                </div>
              )}
              <button
                id={`chat-resident-mention-option-${item.id}`}
                type="button"
                role="option"
                ref={selected ? selectedOptionRef : undefined}
                aria-selected={selected}
                data-testid={`chat-resident-mention-option-${item.id}`}
                className="codex-composer-menu__item codex-composer-menu__item--compact"
                data-selected={selected ? 'true' : undefined}
                onMouseEnter={() => onHover(index)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onSelect(item)}
              >
                <span className="codex-composer-menu__icon">
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span className="codex-composer-menu__option-text min-w-0 flex-1">
                  <b className="inline-flex items-center gap-1.5">
                    <span className="truncate">{item.label}</span>
                    {item.statusTone && (
                      <i className="chat-resident-status-dot" data-tone={item.statusTone} aria-hidden="true" />
                    )}
                  </b>
                  <small className="truncate">{item.subtitle}</small>
                </span>
                <code className="composer-kbd ml-auto shrink-0 self-center font-mono text-2xs">{item.token}</code>
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
