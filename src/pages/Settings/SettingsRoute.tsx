import { Component, useEffect, useState, type ComponentType, type ErrorInfo, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { recoverFromDynamicImportLoadError } from '@/lib/dynamic-import-recovery';
import { SettingsButton, SettingsSection, SettingsStackRow } from '@/components/settings/primitives';
import { SettingsSectionLoading, type SettingsSectionSkeletonVariant } from './sections/SettingsSectionLoading';
import { SettingsPageChrome } from './SettingsPageChrome';
import { resolveSettingsSection, type SettingsSectionId } from './route-config';

type ErrorBoundaryProps = {
  resetKey: string;
  title: string;
  description: string;
  retryLabel: string;
  children: ReactNode;
};

type ErrorBoundaryState = {
  error: Error | null;
};

class SettingsSectionErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Error is surfaced cleanly inside the Settings section boundary.
  }

  render() {
    if (this.state.error) {
      return (
        <SettingsSection title={this.props.title} testId="settings-section-error-boundary">
          <SettingsStackRow description={this.props.description}>
            <div className="sp-row-cluster sp-row-cluster--start">
              <SettingsButton onClick={() => this.setState({ error: null })}>
                {this.props.retryLabel}
              </SettingsButton>
            </div>
          </SettingsStackRow>
        </SettingsSection>
      );
    }
    return this.props.children;
  }
}

function getE2ESectionDelayMs(): number {
  const params = new URLSearchParams(window.location.search);
  const delay = Number(params.get('e2eSettingsSectionDelayMs'));
  return Number.isFinite(delay) && delay > 0 ? Math.min(delay, 30_000) : 0;
}

/**
 * Commits the loading page before starting the module work. This keeps the
 * real async state visible during React Router transitions, where a lazy
 * component would otherwise leave the previous page mounted until it resolves.
 */
function createDeferredComponent<P extends object>(
  loader: () => Promise<{ default: ComponentType<P> }>,
  fallbackVariant: SettingsSectionSkeletonVariant = 'settings-rows',
) {
  let pending: Promise<{ default: ComponentType<P> }> | null = null;
  let settledComponent: ComponentType<P> | null = null;

  const load = () => {
    if (settledComponent) {
      return Promise.resolve({ default: settledComponent });
    }
    if (!pending) {
      const modulePromise = loader();
      const delayMs = getE2ESectionDelayMs();
      pending = (delayMs > 0
        ? Promise.all([
            modulePromise,
            new Promise<void>((resolve) => window.setTimeout(resolve, delayMs)),
          ]).then(([module]) => module)
        : modulePromise)
        .then((module) => {
          settledComponent = module.default;
          return module;
        })
        .catch((error) => {
          pending = null;
          recoverFromDynamicImportLoadError(error);
          throw error;
        });
    }
    return pending;
  };

  function DeferredComponent(props: P) {
    const { t } = useTranslation('settings');
    const [LoadedComponent, setLoadedComponent] = useState<ComponentType<P> | null>(
      () => settledComponent,
    );
    const [loadError, setLoadError] = useState<unknown>(null);

    useEffect(() => {
      if (LoadedComponent) return;
      let active = true;
      void load()
        .then((module) => {
          if (active) setLoadedComponent(() => module.default);
        })
        .catch((error: unknown) => {
          if (active) setLoadError(error);
        });
      return () => {
        active = false;
      };
    }, [LoadedComponent]);

    if (loadError) throw loadError;
    if (!LoadedComponent) {
      return <SettingsSectionLoading label={t('loading.section')} variant={fallbackVariant} />;
    }
    return <LoadedComponent {...props} />;
  }

  return {
    Component: DeferredComponent,
    preload: () => {
      void load();
    },
  };
}

const settingsImplementation = createDeferredComponent<{ embedded?: boolean }>(
  () => import('./index').then((module) => ({ default: module.Settings })),
  'settings-rows',
);
const settingsModels = createDeferredComponent<{ embedded?: boolean }>(
  () => import('@/pages/Models').then((module) => ({ default: module.Models })),
  'generic',
);
const settingsAgents = createDeferredComponent<{ embedded?: boolean }>(
  () => import('@/pages/Agents').then((module) => ({ default: module.Agents })),
  'agent-list',
);
const settingsSkills = createDeferredComponent<{ embedded?: boolean }>(
  () => import('@/pages/Skills').then((module) => ({ default: module.Skills })),
  'skill-list',
);
const settingsChannels = createDeferredComponent<{ embedded?: boolean }>(
  () => import('@/pages/Channels').then((module) => ({ default: module.Channels })),
  'channel-grid',
);
const settingsBilling = createDeferredComponent<{ embedded?: boolean }>(
  () => import('@/pages/Billing').then((module) => ({ default: module.Billing })),
  'billing',
);
const settingsBrowser = createDeferredComponent<{ embedded?: boolean }>(
  () => import('@/components/settings/BrowserSettingsPanel').then((module) => ({
    default: module.BrowserSettingsPanel as ComponentType<{ embedded?: boolean }>,
  })),
  'settings-rows',
);
const settingsArchived = createDeferredComponent<Record<string, never>>(
  () => import('./sections/ArchivedSection').then((module) => ({
    default: module.ArchivedSection as ComponentType<Record<string, never>>,
  })),
  'archived',
);
const settingsRecovery = createDeferredComponent<Record<string, never>>(
  () => import('./sections/RecoverySettingsSection').then((module) => ({
    default: module.RecoverySettingsSection as ComponentType<Record<string, never>>,
  })),
  'settings-rows',
);

const settingsStorage = createDeferredComponent<{ embedded?: boolean }>(
  () => import('./sections/StorageSection').then((module) => ({ default: module.StorageSection })),
);

const standaloneSections = {
  storage: settingsStorage.Component,
  models: settingsModels.Component,
  agents: settingsAgents.Component,
  skills: settingsSkills.Component,
  channels: settingsChannels.Component,
  billing: settingsBilling.Component,
  browser: settingsBrowser.Component,
} as const;
const SettingsImplementation = settingsImplementation.Component;
const SettingsArchived = settingsArchived.Component;
const SettingsRecovery = settingsRecovery.Component;

export type SettingsPresentation = 'page';

export function SettingsRoute() {
  const { t } = useTranslation('settings');
  const location = useLocation();
  const currentSection = resolveSettingsSection(location.pathname);
  if (currentSection === 'overview') {
    return <Navigate to="/settings/general" replace />;
  }

  const sectionMeta = {
    general: { title: t('navigation.general.title'), description: t('navigation.general.description') },
    models: { title: t('navigation.models.title'), description: t('navigation.models.description') },
    agents: { title: t('navigation.agents.title'), description: t('navigation.agents.description') },
    channels: { title: t('navigation.channels.title'), description: t('navigation.channels.description') },
    skills: { title: t('navigation.skills.title'), description: t('navigation.skills.description') },
    browser: { title: t('navigation.browser.title'), description: t('navigation.browser.description') },
    system: { title: t('navigation.system.title'), description: t('navigation.system.description') },
    developer: { title: t('navigation.developer.title'), description: t('navigation.developer.description') },
    billing: { title: t('navigation.billing.title'), description: t('navigation.billing.description') },
    archived: { title: t('navigation.archived.title'), description: t('navigation.archived.description') },
    storage: { title: t('navigation.storage.title'), description: t('navigation.storage.description') },
    recovery: { title: t('navigation.recovery.title'), description: t('navigation.recovery.description') },
  } satisfies Record<Exclude<SettingsSectionId, 'overview'>, { title: string; description: string }>;

  const sectionGroups: Record<Exclude<SettingsSectionId, 'overview'>, 'configuration' | 'experience' | 'operations'> = {
    general: 'experience',
    archived: 'experience',
    models: 'configuration',
    agents: 'configuration',
    skills: 'configuration',
    channels: 'configuration',
    browser: 'configuration',
    billing: 'operations',
    storage: 'operations',
    system: 'operations',
    developer: 'operations',
    recovery: 'operations',
  };

  const meta = sectionMeta[currentSection];
  const groupLabel = t(`navigation.groups.${sectionGroups[currentSection]}`);
  const pageTitleTestId = currentSection === 'models'
    ? 'models-page-title'
    : currentSection === 'billing'
      ? 'billing-page-title'
      : undefined;

  const wrapWithBoundary = (content: ReactNode) => (
    <SettingsSectionErrorBoundary
      resetKey={currentSection}
      title={t('errorBoundary.title')}
      description={t('errorBoundary.description')}
      retryLabel={t('errorBoundary.retry')}
    >
      {content}
    </SettingsSectionErrorBoundary>
  );

  const StandaloneSection = currentSection in standaloneSections
    ? standaloneSections[currentSection as keyof typeof standaloneSections]
    : null;

  if (StandaloneSection) {
    return (
      <SettingsPageChrome title={meta.title} groupLabel={groupLabel} description={meta.description} titleTestId={pageTitleTestId}>
        <div className="codex-settings-content animate-in fade-in duration-150 motion-reduce:animate-none">
          {wrapWithBoundary(<StandaloneSection embedded />)}
        </div>
      </SettingsPageChrome>
    );
  }

  if (currentSection === 'archived') {
    const StandalonePage = SettingsArchived;
    return (
      <SettingsPageChrome title={meta.title} groupLabel={groupLabel} description={meta.description}>
        <div className="codex-settings-content animate-in fade-in duration-150 motion-reduce:animate-none">
          {wrapWithBoundary(<StandalonePage />)}
        </div>
      </SettingsPageChrome>
    );
  }

  if (currentSection === 'recovery') {
    return (
      <SettingsPageChrome title={meta.title} groupLabel={groupLabel} description={meta.description}>
        <div className="codex-settings-content animate-in fade-in duration-150 motion-reduce:animate-none">
          {wrapWithBoundary(<SettingsRecovery />)}
        </div>
      </SettingsPageChrome>
    );
  }

  return (
    <SettingsPageChrome title={meta.title} groupLabel={groupLabel} description={currentSection === 'general' ? undefined : meta.description}>
      {wrapWithBoundary(<SettingsImplementation embedded />)}
    </SettingsPageChrome>
  );
}

export default SettingsRoute;
