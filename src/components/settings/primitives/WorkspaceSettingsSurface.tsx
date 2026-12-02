import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export function WorkspaceSettingsSurface({
  title,
  description,
  actions,
  children,
  testId,
  contentTestId,
  contentScope,
  width = 'default',
  fillHeight = false,
  compactIntro = false,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  testId?: string;
  contentTestId?: string;
  contentScope?: string;
  width?: 'default' | 'wide';
  fillHeight?: boolean;
  compactIntro?: boolean;
  className?: string;
}) {
  return (
    <div
      data-testid={testId}
      data-settings-appearance=""
      className={cn('codex-workspace-surface', className)}
    >
      <div className="codex-settings-page__topfade" aria-hidden="true" />
      <div
        className={cn(
          'codex-settings-page__scroll codex-workspace-surface__scroll',
          fillHeight && 'codex-workspace-surface__scroll--fill',
        )}
      >
        <section
          data-testid={contentTestId}
          data-scope={contentScope}
          className={cn(
            'codex-settings-page__content codex-settings-content',
            width === 'wide' && 'codex-workspace-surface__content--wide',
            fillHeight && 'codex-workspace-surface__content--fill',
          )}
        >
          <header
            className={cn(
              'codex-workspace-intro',
              compactIntro && 'codex-workspace-intro--compact',
            )}
          >
            <div className="codex-workspace-intro__text">
              <h1 className="codex-settings-page__title">{title}</h1>
              {description ? (
                <div className="codex-settings-page__description">{description}</div>
              ) : null}
            </div>
            {actions ? (
              <div className="codex-workspace-intro__actions">{actions}</div>
            ) : null}
          </header>
          {children}
        </section>
      </div>
    </div>
  );
}
