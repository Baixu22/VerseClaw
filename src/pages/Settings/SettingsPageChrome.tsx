import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

export function SettingsPageChrome({
  title,
  groupLabel,
  description,
  titleTestId,
  children,
}: {
  title: string;
  groupLabel?: string;
  description?: string;
  titleTestId?: string;
  children: ReactNode;
}) {
  const { t } = useTranslation('settings');
  const [scrolled, setScrolled] = useState(false);

  return (
    <div data-testid="settings-page" data-presentation="page" data-settings-appearance="" className="codex-settings-page">
      <div className="codex-settings-page__surface">
        <div className="codex-settings-page__header" data-scrolled={scrolled ? 'true' : 'false'}>
          <nav aria-label={t('title')} className="codex-settings-page__breadcrumb">
            <span className="codex-settings-page__header-label">{t('title')}</span>
            {groupLabel ? (
              <>
                <span className="codex-settings-page__breadcrumb-sep" aria-hidden="true">/</span>
                <span className="codex-settings-page__breadcrumb-group">{groupLabel}</span>
              </>
            ) : null}
            <span className="codex-settings-page__breadcrumb-sep" aria-hidden="true">/</span>
            <span className="codex-settings-page__breadcrumb-current">{title}</span>
          </nav>
        </div>
        <div className="codex-settings-page__panel">
          <div className="codex-settings-page__topfade" aria-hidden="true" />
          <div
            className="codex-settings-page__scroll"
            onScroll={(event) => {
              const next = event.currentTarget.scrollTop > 12;
              if (next !== scrolled) setScrolled(next);
            }}
          >
            <div className="codex-settings-page__content">
              <header className="codex-settings-page__intro">
                <h1 data-testid={titleTestId} className="codex-settings-page__title">{title}</h1>
                {description ? <p className="codex-settings-page__description">{description}</p> : null}
              </header>
              {children}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
