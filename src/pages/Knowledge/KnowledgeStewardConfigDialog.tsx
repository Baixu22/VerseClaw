import { useEffect, useRef } from 'react';
import { Loader2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { DETAIL_GHOST_CLASS, KnowledgeDetailNotice } from './components/KnowledgeDetailLayout';
import { useKnowledgeWorkspace } from './use-knowledge-workspace';

/**
 * Configure Steward (Area 5 §3.5): the shared Dialog with the variants as quiet rows. Inactive
 * rows offer a ghost "Set as default"; the dialog has no default button. Esc, an outside click
 * and the close button dismiss it, and Radix returns focus to the element that opened it.
 */
export function KnowledgeStewardConfigDialog() {
  const {
    t, running, stewardConfig, showStewardConfig, setShowStewardConfig, setStewardDefaultRole, busy,
  } = useKnowledgeWorkspace();
  const registry = stewardConfig?.registry;
  // The dialog opens from an overflow-menu item that is gone by the time it closes, and Radix only
  // refocuses a DialogTrigger. Remember the last focused control outside a menu (the "⋯" trigger)
  // while the dialog is closed, and return focus there on close.
  const returnFocusRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (showStewardConfig) return undefined;
    const remember = (event: FocusEvent) => {
      const target = event.target;
      if (target instanceof HTMLElement && !target.closest('[role="menu"]')) returnFocusRef.current = target;
    };
    document.addEventListener('focusin', remember);
    return () => document.removeEventListener('focusin', remember);
  }, [showStewardConfig]);

  return (
    <Dialog open={showStewardConfig} onOpenChange={setShowStewardConfig}>
      <DialogContent
        className="w-[calc(100%-2rem)] max-w-[480px] rounded-[var(--radius-xl)] border border-border/60 bg-surface-modal text-foreground shadow-[var(--shadow-xl-spread)]"
        onCloseAutoFocus={(event) => {
          const target = returnFocusRef.current;
          if (!target?.isConnected) return;
          event.preventDefault();
          target.focus();
        }}
        data-testid="knowledge-steward-config-modal"
      >
        <div className="flex items-start justify-between gap-3 px-5 pb-4 pt-5">
          <div className="min-w-0">
            <DialogTitle className="text-[17px] font-normal leading-6 text-foreground">{t('review.steward.configureTitle')}</DialogTitle>
            <DialogDescription className="mt-1 text-xs leading-5 text-muted-foreground">{t('review.steward.configureDescription')}</DialogDescription>
          </div>
          <DialogClose asChild>
            <Button type="button" variant="ghost" size="icon" className="-mr-1.5 -mt-1 h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground" aria-label={t('review.steward.close')}>
              <X className="h-4 w-4" />
            </Button>
          </DialogClose>
        </div>

        {registry ? (
          <ul className="mx-5 divide-y divide-[var(--color-border)] border-t border-[var(--color-border)]">
            {registry.roles.map((role) => {
              const isActive = role.roleId === registry.defaultRoleId;
              const classification = role.classification === 'semantic' ? t('review.steward.semantic') : t('review.steward.heuristic');
              return (
                <li key={role.roleId} className="flex min-w-0 items-start gap-3 py-3" data-testid={`knowledge-steward-variant-${role.roleId}`}>
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-baseline gap-2">
                      <span className="truncate text-meta font-[450] text-foreground">{role.displayName ?? role.roleId}</span>
                      {isActive ? <span className="shrink-0 text-xs text-muted-foreground">{t('review.steward.currentDefault')}</span> : null}
                    </div>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">
                      {[classification, ...(role.reviewFocus ?? [])].join(' · ')}
                    </p>
                    {role.description ? <p className="mt-1 text-xs leading-5 text-muted-foreground">{role.description}</p> : null}
                  </div>
                  {!isActive ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className={cn(DETAIL_GHOST_CLASS, '-mr-2 shrink-0 gap-1')}
                      onClick={() => void setStewardDefaultRole(role.roleId)}
                      disabled={busy}
                      data-testid={`knowledge-steward-variant-set-active-${role.roleId}`}
                    >
                      {running === 'stewardConfigUpdate' ? <Loader2 className="h-3 w-3 animate-spin motion-reduce:animate-none" /> : null}
                      {t('review.steward.setDefault')}
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mx-5 border-t border-[var(--color-border)] py-3 text-xs text-muted-foreground">{t('review.steward.registryEmpty')}</p>
        )}

        <div className="px-5 pb-5 pt-3">
          <KnowledgeDetailNotice tone="warning">{t('review.steward.boundaryNotice')}</KnowledgeDetailNotice>
        </div>
      </DialogContent>
    </Dialog>
  );
}
