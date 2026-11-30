import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { knowledgeHistory } from '../Knowledge/knowledge-conversations';
import type { KnowledgeChatContext } from './KnowledgeChat';

export function KnowledgeConversationMenu({ workspaceId, onOpen }: {
  workspaceId: string | null;
  onOpen: (context: KnowledgeChatContext) => void;
}) {
  const { t } = useTranslation('knowledge');
  const [rows, setRows] = useState<ReturnType<typeof knowledgeHistory>>([]);
  const action = 'block w-full truncate rounded px-2 py-1.5 text-left text-xs hover:bg-black/5 focus-visible:ring-2 focus-visible:ring-ring dark:hover:bg-white/10';
  return <details className="group/khist mt-1 border-t border-[var(--color-chat-tray-border)] pt-1 text-xs"
    onToggle={event => { if (event.currentTarget.open) setRows(knowledgeHistory(workspaceId)); }}>
    <summary className="codex-composer-menu__item list-none font-medium [&::-webkit-details-marker]:hidden" data-testid="chat-knowledge-history">
      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/80 transition-transform duration-150 group-open/khist:rotate-90" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">{t('conversation.history')}</span>
    </summary>
    <div className="mt-1 max-h-44 overflow-auto px-1 pb-1">
      <button type="button" className={action} onClick={() => onOpen({ workspaceId })}>{t('conversation.openAssistant')}</button>
      {rows.map(row => <button key={row.key} type="button" className={action} title={row.title}
        data-testid="chat-knowledge-history-item" onClick={() => onOpen(row.context)}>
        {row.context.sourceSetTitle && <span className="mr-1 text-muted-foreground">{row.context.sourceSetTitle} ·</span>}
        {row.title}
      </button>)}
    </div>
  </details>;
}
