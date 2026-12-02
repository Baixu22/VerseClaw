/**
 * Settings Page
 * Application configuration
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ComponentType } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  AlertTriangle,
  Archive,
  ChevronDown,
  ChevronRight,
  ReceiptText,
  Globe2,
  Palette,
  RefreshCw,
  ExternalLink,
  Copy,
  FileText,
  RadioTower,
  MousePointerClick,
  Camera,
  MoveDown,
  ScanSearch,
  ShieldCheck,
  FolderOpen,
  Trash2,
  Cpu,
  Bot,
  Network,
  Puzzle,
  Server,
  Wrench,
  RotateCcw,
} from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import {
  SettingsSection,
  SettingsRow,
  SettingsSegmented,
  SettingsSelect,
  SettingsSwitch,
  SettingsInlineLink,
  SettingsButton,
  SettingsStackRow,
  SettingsCard,
} from '@/components/settings/primitives';
import { toast } from 'sonner';
import { useSettingsStore } from '@/stores/settings';
import { useGatewayStore } from '@/stores/gateway';
import { SettingsSectionLoading } from './sections/SettingsSectionLoading';
import { WorkspaceContextPanel } from '@/components/settings/WorkspaceContextPanel';
import { AppearanceControls } from '@/components/settings/AppearanceControls';
import { toUserMessage } from '@/lib/error-message';
import {
  clearUiTelemetry,
  getUiTelemetrySnapshot,
  subscribeUiTelemetry,
  trackUiEvent,
  type UiTelemetryEntry,
} from '@/lib/telemetry';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { SUPPORTED_LANGUAGES } from '@/i18n';
import { hostApi, type OpenClawDoctorResult } from '@/lib/host-api';
import { hostEvents } from '@/lib/host-events';
import { cn } from '@/lib/utils';
import { recoverFromDynamicImportLoadError } from '@/lib/dynamic-import-recovery';
import type { SandboxNetworkPolicy, SandboxProviderId, SandboxProviderStatus } from '@shared/types/sandbox';
import { HooksTrustPanel } from '@/components/settings/HooksTrustPanel';
import type { KnowledgeWatchedDirectoryConfig } from '@shared/host-api/contract';
import { resolveSettingsSection, type SettingsSectionId } from './route-config';

function getE2ESectionDelayMs(): number {
  const params = new URLSearchParams(window.location.search);
  const delay = Number(params.get('e2eSettingsSectionDelayMs'));
  return Number.isFinite(delay) && delay > 0 ? Math.min(delay, 30_000) : 0;
}

function createPreloadableLazy<P extends object>(loader: () => Promise<{ default: ComponentType<P> }>) {
  let pending: Promise<{ default: ComponentType<P> }> | null = null;
  const load = () => {
    if (!pending) {
      const modulePromise = loader();
      const delayMs = getE2ESectionDelayMs();
      pending = (delayMs > 0
        ? Promise.all([
            modulePromise,
            new Promise<void>((resolve) => window.setTimeout(resolve, delayMs)),
          ]).then(([module]) => module)
        : modulePromise).catch((error) => {
          pending = null;
          recoverFromDynamicImportLoadError(error);
          throw error;
        });
    }
    return pending;
  };
  return { Component: lazy(load), preload: () => { void load(); } };
}

const settingsModels = createPreloadableLazy<{ embedded?: boolean }>(() => import('@/pages/Models').then((m) => ({ default: m.Models })));
const settingsAgents = createPreloadableLazy<{ embedded?: boolean }>(() => import('@/pages/Agents').then((m) => ({ default: m.Agents })));
const settingsChannels = createPreloadableLazy<{ embedded?: boolean }>(() => import('@/pages/Channels').then((m) => ({ default: m.Channels })));
const settingsSkills = createPreloadableLazy<{ embedded?: boolean }>(() => import('@/pages/Skills').then((m) => ({ default: m.Skills })));
const settingsBilling = createPreloadableLazy<{ embedded?: boolean }>(() => import('@/pages/Billing').then((m) => ({ default: m.Billing })));
const settingsProjectRules = createPreloadableLazy<Record<string, never>>(() => import('@/components/settings/ProjectRulesCenter').then((m) => ({ default: m.ProjectRulesCenter as ComponentType<Record<string, never>> })));
const settingsAgentDev = createPreloadableLazy<Record<string, never>>(() => import('@/components/settings/AgentDevWorkbenchPanel').then((m) => ({ default: m.AgentDevWorkbenchPanel as ComponentType<Record<string, never>> })));
const settingsContextControlPlane = createPreloadableLazy<Record<string, never>>(() => import('@/components/settings/ContextControlPlanePanel').then((m) => ({ default: m.ContextControlPlanePanel as ComponentType<Record<string, never>> })));
const settingsRemoteTaskDeveloper = createPreloadableLazy<Record<string, never>>(() => import('@/components/settings/RemoteTaskDeveloperPanel').then((m) => ({ default: m.RemoteTaskDeveloperPanel as ComponentType<Record<string, never>> })));
const settingsDcsProdFlags = createPreloadableLazy<Record<string, never>>(() => import('@/components/settings/DcsProdFlagsPanel').then((m) => ({ default: m.DcsProdFlagsPanel as ComponentType<Record<string, never>> })));
const settingsEfficiencySampling = createPreloadableLazy<Record<string, never>>(() => import('@/components/settings/EfficiencySamplingPanel').then((m) => ({ default: m.EfficiencySamplingPanel as ComponentType<Record<string, never>> })));
const settingsRecovery = createPreloadableLazy<Record<string, never>>(() => import('./sections/RecoverySettingsSection').then((m) => ({ default: m.RecoverySettingsSection as ComponentType<Record<string, never>> })));

const SettingsModelsLazy = settingsModels.Component;
const SettingsAgentsLazy = settingsAgents.Component;
const SettingsChannelsLazy = settingsChannels.Component;
const SettingsSkillsLazy = settingsSkills.Component;
const SettingsBillingLazy = settingsBilling.Component;
const ProjectRulesCenterLazy = settingsProjectRules.Component;
const AgentDevWorkbenchPanelLazy = settingsAgentDev.Component;
const ContextControlPlanePanelLazy = settingsContextControlPlane.Component;
const RemoteTaskDeveloperPanelLazy = settingsRemoteTaskDeveloper.Component;
const DcsProdFlagsPanelLazy = settingsDcsProdFlags.Component;
const EfficiencySamplingPanelLazy = settingsEfficiencySampling.Component;
type ControlUiInfo = {
  port: number;
  hasToken: boolean;
};

function preloadSettingsSection(section: SettingsSectionId) {
  switch (section) {
    case 'models': settingsModels.preload(); break;
    case 'agents': settingsAgents.preload(); break;
    case 'channels': settingsChannels.preload(); break;
    case 'skills': settingsSkills.preload(); break;
    case 'billing': settingsBilling.preload(); break;
    case 'system': settingsProjectRules.preload(); break;
    case 'developer': settingsAgentDev.preload(); settingsRemoteTaskDeveloper.preload(); settingsDcsProdFlags.preload(); settingsContextControlPlane.preload(); settingsEfficiencySampling.preload(); break;
    case 'recovery': settingsRecovery.preload(); break;
    default: break;
  }
}

export function Settings({ embedded = false }: { embedded?: boolean } = {}) {
  const { t, i18n } = useTranslation('settings');
  const location = useLocation();
  const currentSection = resolveSettingsSection(location.pathname);
  const {
    language,
    setLanguage,
    launchAtStartup,
    setLaunchAtStartup,
    gatewayAutoStart,
    setGatewayAutoStart,
    roleMemoryEnabled,
    setRoleMemoryEnabled,
    memoryEmbeddingEnabled,
    setMemoryEmbeddingEnabled,
    cdpRemoteControlEnabled,
    cdpRemoteDebuggingPort,
    setCdpRemoteControlEnabled,
    setCdpRemoteDebuggingPort,
    proxyEnabled,
    proxyServer,
    proxyHttpServer,
    proxyHttpsServer,
    proxyAllServer,
    proxyBypassRules,
    setProxyEnabled,
    setProxyServer,
    setProxyHttpServer,
    setProxyHttpsServer,
    setProxyAllServer,
    setProxyBypassRules,
    devModeUnlocked,
    setDevModeUnlocked,
    telemetryEnabled,
    setTelemetryEnabled,
    uiDepthMode,
    setUiDepthMode,
    chatContextDisplayEnabled,
    setChatContextDisplayEnabled,
    chatRunningSendMode,
    setChatRunningSendMode,
  } = useSettingsStore(useShallow((state) => ({
    language: state.language,
    setLanguage: state.setLanguage,
    launchAtStartup: state.launchAtStartup,
    setLaunchAtStartup: state.setLaunchAtStartup,
    gatewayAutoStart: state.gatewayAutoStart,
    setGatewayAutoStart: state.setGatewayAutoStart,
    roleMemoryEnabled: state.roleMemoryEnabled,
    setRoleMemoryEnabled: state.setRoleMemoryEnabled,
    memoryEmbeddingEnabled: state.memoryEmbeddingEnabled,
    setMemoryEmbeddingEnabled: state.setMemoryEmbeddingEnabled,
    cdpRemoteControlEnabled: state.cdpRemoteControlEnabled,
    cdpRemoteDebuggingPort: state.cdpRemoteDebuggingPort,
    setCdpRemoteControlEnabled: state.setCdpRemoteControlEnabled,
    setCdpRemoteDebuggingPort: state.setCdpRemoteDebuggingPort,
    proxyEnabled: state.proxyEnabled,
    proxyServer: state.proxyServer,
    proxyHttpServer: state.proxyHttpServer,
    proxyHttpsServer: state.proxyHttpsServer,
    proxyAllServer: state.proxyAllServer,
    proxyBypassRules: state.proxyBypassRules,
    setProxyEnabled: state.setProxyEnabled,
    setProxyServer: state.setProxyServer,
    setProxyHttpServer: state.setProxyHttpServer,
    setProxyHttpsServer: state.setProxyHttpsServer,
    setProxyAllServer: state.setProxyAllServer,
    setProxyBypassRules: state.setProxyBypassRules,
    devModeUnlocked: state.devModeUnlocked,
    setDevModeUnlocked: state.setDevModeUnlocked,
    telemetryEnabled: state.telemetryEnabled,
    setTelemetryEnabled: state.setTelemetryEnabled,
    uiDepthMode: state.uiDepthMode,
    setUiDepthMode: state.setUiDepthMode,
    chatContextDisplayEnabled: state.chatContextDisplayEnabled,
    setChatContextDisplayEnabled: state.setChatContextDisplayEnabled,
    chatRunningSendMode: state.chatRunningSendMode,
    setChatRunningSendMode: state.setChatRunningSendMode,
  })));

  const { status: gatewayStatus, restart: restartGateway } = useGatewayStore(useShallow((state) => ({
    status: state.status,
    restart: state.restart,
  })));
  const [currentVersion, setCurrentVersion] = useState('0.0.0');
  const [controlUiInfo, setControlUiInfo] = useState<ControlUiInfo | null>(null);
  const [remoteControlStatus, setRemoteControlStatus] = useState<Awaited<ReturnType<typeof hostApi.remoteControl.status>> | null>(null);
  const [remoteControlInspect, setRemoteControlInspect] = useState<Awaited<ReturnType<typeof hostApi.remoteControl.inspect>> | null>(null);
  const [remoteControlTargetId, setRemoteControlTargetId] = useState('');
  const [remoteControlPageInfo, setRemoteControlPageInfo] = useState<Awaited<ReturnType<typeof hostApi.remoteControl.pageInfo>> | null>(null);
  const [remoteControlScreenshot, setRemoteControlScreenshot] = useState<Awaited<ReturnType<typeof hostApi.remoteControl.screenshot>> | null>(null);
  const [cdpEnabledDraft, setCdpEnabledDraft] = useState(false);
  const [cdpPortDraft, setCdpPortDraft] = useState('9222');
  const [savingCdp, setSavingCdp] = useState(false);
  const [inspectingCdp, setInspectingCdp] = useState(false);
  const [remoteAction, setRemoteAction] = useState<string | null>(null);
  const [sandboxStatus, setSandboxStatus] = useState<Awaited<ReturnType<typeof hostApi.sandbox.status>> | null>(null);
  const [sandboxLoading, setSandboxLoading] = useState(false);
  const [sandboxDiagOpen, setSandboxDiagOpen] = useState(false);
  const [devAnchor, setDevAnchor] = useState<'all' | 'networkToken' | 'samplingFlags' | 'workbench' | 'cliDiagnostics'>('all');
  const [openclawCliCommand, setOpenclawCliCommand] = useState('');
  const [openclawCliError, setOpenclawCliError] = useState<string | null>(null);
  const [proxyServerDraft, setProxyServerDraft] = useState('');
  const [proxyHttpServerDraft, setProxyHttpServerDraft] = useState('');
  const [proxyHttpsServerDraft, setProxyHttpsServerDraft] = useState('');
  const [proxyAllServerDraft, setProxyAllServerDraft] = useState('');
  const [proxyBypassRulesDraft, setProxyBypassRulesDraft] = useState('');
  const [proxyEnabledDraft, setProxyEnabledDraft] = useState(false);
  const [savingProxy, setSavingProxy] = useState(false);
  const [showTelemetryViewer, setShowTelemetryViewer] = useState(false);
  const [telemetryEntries, setTelemetryEntries] = useState<UiTelemetryEntry[]>([]);

  const isWindows = window.electron.platform === 'win32';
  const showCliTools = true;
  const [showLogs, setShowLogs] = useState(false);
  const [logContent, setLogContent] = useState('');

  useEffect(() => {
    if (currentSection !== 'general') return;
    let cancelled = false;
    void hostApi.app.version()
      .then((version) => {
        if (!cancelled) setCurrentVersion(version);
      })
      .catch(() => {
        if (!cancelled) setCurrentVersion('0.0.0');
      });
    return () => {
      cancelled = true;
    };
  }, [currentSection]);
  const [doctorRunningMode, setDoctorRunningMode] = useState<'diagnose' | 'fix' | null>(null);
  const [doctorResult, setDoctorResult] = useState<OpenClawDoctorResult | null>(null);
  const [watchedDirectories, setWatchedDirectories] = useState<KnowledgeWatchedDirectoryConfig[]>([]);
  const [watchedDirectoryPath, setWatchedDirectoryPath] = useState('');
  const [watchedDirectoryPatterns, setWatchedDirectoryPatterns] = useState('**/*.md');
  const [watchedIngestNewFiles, setWatchedIngestNewFiles] = useState(true);
  const [watchedRequiresReview, setWatchedRequiresReview] = useState(true);
  const [watchedAutoCompile, setWatchedAutoCompile] = useState(true);
  const [watchedLoading, setWatchedLoading] = useState(false);
  const handleShowLogs = async () => {
    try {
      const logs = await hostApi.logs.recent(100);
      setLogContent(logs.content);
      setShowLogs(true);
    } catch {
      setLogContent('(Failed to load logs)');
      setShowLogs(true);
    }
  };

  const handleOpenLogDir = async () => {
    try {
      const { dir: logDir } = await hostApi.logs.dir();
      if (logDir) {
        await hostApi.shell.showItemInFolder(logDir);
      }
    } catch {
      // ignore
    }
  };

  const refreshWatchedDirectories = useCallback(async () => {
    try {
      setWatchedDirectories(await hostApi.knowledge.listWatchedDirectories());
    } catch (error) {
      toast.error(t('knowledgeHub.watched.loadFailed', { error: toUserMessage(error) || String(error) }));
    }
  }, [t]);

  useEffect(() => {
    if (currentSection !== 'system') return;
    void refreshWatchedDirectories();
  }, [currentSection, refreshWatchedDirectories]);

  const handlePickWatchedDirectory = useCallback(async () => {
    try {
      const result = await hostApi.dialog.open({
        title: t('knowledgeHub.watched.pickTitle'),
        properties: ['openDirectory'],
      });
      if (!result.canceled && result.filePaths?.[0]) {
        setWatchedDirectoryPath(result.filePaths[0]);
      }
    } catch (error) {
      toast.error(t('knowledgeHub.watched.pickFailed', { error: toUserMessage(error) || String(error) }));
    }
  }, [t]);

  const handleAddWatchedDirectory = useCallback(async () => {
    const path = watchedDirectoryPath.trim();
    const patterns = watchedDirectoryPatterns
      .split(',')
      .map((pattern) => pattern.trim())
      .filter(Boolean);
    if (!path) {
      toast.error(t('knowledgeHub.watched.pathRequired'));
      return;
    }
    if (patterns.length === 0) {
      toast.error(t('knowledgeHub.watched.patternRequired'));
      return;
    }
    setWatchedLoading(true);
    try {
      const result = await hostApi.knowledge.addWatchedDirectory({
        id: '',
        path,
        patterns,
        enabled: true,
        ingestNewFiles: watchedIngestNewFiles,
        requiresReview: watchedRequiresReview,
        autoCompile: watchedAutoCompile,
      });
      if (!result.success) {
        throw new Error(result.error || t('knowledgeHub.watched.addFailed'));
      }
      setWatchedDirectoryPath('');
      setWatchedDirectoryPatterns('**/*.md');
      setWatchedIngestNewFiles(true);
      setWatchedRequiresReview(true);
      setWatchedAutoCompile(true);
      await refreshWatchedDirectories();
      toast.success(t('knowledgeHub.watched.added'));
    } catch (error) {
      toast.error(t('knowledgeHub.watched.addFailedWithError', { error: toUserMessage(error) || String(error) }));
    } finally {
      setWatchedLoading(false);
    }
  }, [
    refreshWatchedDirectories,
    t,
    watchedAutoCompile,
    watchedDirectoryPath,
    watchedDirectoryPatterns,
    watchedIngestNewFiles,
    watchedRequiresReview,
  ]);

  const handleUpdateWatchedDirectory = useCallback(async (
    id: string,
    updates: Partial<KnowledgeWatchedDirectoryConfig>,
  ) => {
    try {
      const result = await hostApi.knowledge.updateWatchedDirectory(id, updates);
      if (!result.success) {
        throw new Error(result.error || t('knowledgeHub.watched.updateFailed'));
      }
      await refreshWatchedDirectories();
    } catch (error) {
      toast.error(t('knowledgeHub.watched.updateFailedWithError', { error: toUserMessage(error) || String(error) }));
    }
  }, [refreshWatchedDirectories, t]);

  const handleRemoveWatchedDirectory = useCallback(async (id: string) => {
    try {
      const result = await hostApi.knowledge.removeWatchedDirectory(id);
      if (!result.success) {
        throw new Error(result.error || t('knowledgeHub.watched.removeFailed'));
      }
      await refreshWatchedDirectories();
      toast.success(t('knowledgeHub.watched.removed'));
    } catch (error) {
      toast.error(t('knowledgeHub.watched.removeFailedWithError', { error: toUserMessage(error) || String(error) }));
    }
  }, [refreshWatchedDirectories, t]);

  const handleRunOpenClawDoctor = async (mode: 'diagnose' | 'fix') => {
    setDoctorRunningMode(mode);
    try {
      const result = await hostApi.app.openClawDoctor(mode);
      setDoctorResult(result);
      if (result.success) {
        toast.success(mode === 'fix' ? t('developer.doctorFixSucceeded') : t('developer.doctorSucceeded'));
      } else {
        toast.error(result.error || (mode === 'fix' ? t('developer.doctorFixFailed') : t('developer.doctorFailed')));
      }
    } catch (error) {
      const message = toUserMessage(error) || (mode === 'fix' ? t('developer.doctorFixRunFailed') : t('developer.doctorRunFailed'));
      toast.error(message);
      setDoctorResult({
        mode,
        success: false,
        exitCode: null,
        stdout: '',
        stderr: '',
        command: 'openclaw doctor',
        cwd: '',
        durationMs: 0,
        error: message,
      });
    } finally {
      setDoctorRunningMode(null);
    }
  };

  const handleCopyDoctorOutput = async () => {
    if (!doctorResult) return;
    const payload = [
      `command: ${doctorResult.command}`,
      `cwd: ${doctorResult.cwd}`,
      `exitCode: ${doctorResult.exitCode ?? 'null'}`,
      `durationMs: ${doctorResult.durationMs}`,
      '',
      '[stdout]',
      doctorResult.stdout.trim() || '(empty)',
      '',
      '[stderr]',
      doctorResult.stderr.trim() || '(empty)',
    ].join('\n');

    try {
      await navigator.clipboard.writeText(payload);
      toast.success(t('developer.doctorCopied'));
    } catch (error) {
      toast.error(`Failed to copy doctor output: ${String(error)}`);
    }
  };



  const refreshControlUiInfo = async () => {
    try {
      // Meta-only: never request token plaintext into Renderer state.
      const result = await hostApi.gateway.controlUi({ open: false });
      if (result.success && typeof result.port === 'number') {
        setControlUiInfo({
          port: result.port,
          hasToken: result.hasToken === true,
        });
      }
    } catch {
      // Ignore refresh errors
    }
  };

  const refreshRemoteControlStatus = async () => {
    try {
      const result = await hostApi.remoteControl.status();
      setRemoteControlStatus(result);
    } catch {
      setRemoteControlStatus(null);
    }
  };

  const handleInspectRemoteControl = async () => {
    setInspectingCdp(true);
    try {
      const result = await hostApi.remoteControl.inspect();
      setRemoteControlInspect(result);
      const preferredTarget = result.targets.find((target) => (
        target.title === 'Verse Claw' || target.url?.includes('localhost:5173')
      )) ?? result.targets.find((target) => target.type === 'page') ?? result.targets[0];
      if (preferredTarget?.id) {
        setRemoteControlTargetId(preferredTarget.id);
      }
      if (result.success) {
        toast.success(t('remoteControl.toast.connected', { count: result.targets.length }));
      } else {
        toast.error(result.error || t('remoteControl.toast.connectFailed'));
      }
    } catch (error) {
      toast.error(t('remoteControl.toast.connectFailedWithError', { error: toUserMessage(error) }));
    } finally {
      setInspectingCdp(false);
    }
  };

  const remoteTargetPayload = () => (
    remoteControlTargetId ? { targetId: remoteControlTargetId } : undefined
  );

  const runRemoteAction = async <T,>(label: string, action: () => Promise<T>): Promise<T | null> => {
    setRemoteAction(label);
    try {
      return await action();
    } catch (error) {
      toast.error(t('remoteControl.toast.actionFailed', { action: label, error: toUserMessage(error) }));
      return null;
    } finally {
      setRemoteAction(null);
    }
  };

  const handleRemotePageInfo = async () => {
    const result = await runRemoteAction(t('remoteControl.actions.pageInfo'), () => hostApi.remoteControl.pageInfo(remoteTargetPayload()));
    if (!result) return;
    setRemoteControlPageInfo(result);
    if (result.success) {
      toast.success(t('remoteControl.toast.pageInfoRefreshed'));
    } else {
      toast.error(result.error || t('remoteControl.toast.pageInfoFailed'));
    }
  };

  const handleRemoteScroll = async (deltaY: number) => {
    const result = await runRemoteAction(t('remoteControl.actions.scroll'), () => hostApi.remoteControl.scroll({
      ...remoteTargetPayload(),
      deltaY,
    }));
    if (result?.success) {
      await handleRemotePageInfo();
    } else if (result) {
      toast.error(result.error || t('remoteControl.toast.scrollFailed'));
    }
  };

  const handleRemoteClickCenter = async () => {
    const info = remoteControlPageInfo?.success ? remoteControlPageInfo : await hostApi.remoteControl.pageInfo(remoteTargetPayload());
    const x = Math.round((info.viewport?.width ?? 1000) / 2);
    const y = Math.round((info.viewport?.height ?? 700) / 2);
    const result = await runRemoteAction(t('remoteControl.actions.click'), () => hostApi.remoteControl.click({
      ...remoteTargetPayload(),
      x,
      y,
    }));
    if (result?.success) {
      toast.success(t('remoteControl.toast.clickedCenter', { x, y }));
    } else if (result) {
      toast.error(result.error || t('remoteControl.toast.clickFailed'));
    }
  };

  const handleRemoteScreenshot = async () => {
    const result = await runRemoteAction(t('remoteControl.actions.screenshot'), () => hostApi.remoteControl.screenshot({
      ...remoteTargetPayload(),
      fullPage: true,
      format: 'png',
    }));
    if (!result) return;
    setRemoteControlScreenshot(result);
    if (result.success) {
      toast.success(t('remoteControl.toast.screenshotReady'));
    } else {
      toast.error(result.error || t('remoteControl.toast.screenshotFailed'));
    }
  };

  const handleCopyGatewayToken = async () => {
    if (!controlUiInfo?.hasToken) return;
    try {
      // Main writes clipboard; Renderer never sees the secret.
      await hostApi.gateway.copyGatewayToken();
      toast.success(t('developer.tokenCopied'));
    } catch (error) {
      toast.error(`Failed to copy token: ${String(error)}`);
    }
  };

  // FP-P1-06: sanitized support bundle export (local file; user sends it manually).
  const [supportBundleBusy, setSupportBundleBusy] = useState(false);
  const [supportBundleResult, setSupportBundleResult] = useState<string | null>(null);
  const handleExportSupportBundle = async () => {
    setSupportBundleBusy(true);
    setSupportBundleResult(null);
    try {
      const result = await hostApi.diagnostics.exportSupportBundle();
      if (result.success && result.path) {
        setSupportBundleResult(
          t('supportBundle.savedTo', {
            path: result.path,
            hits: result.redaction?.totalHits ?? 0,
          }),
        );
        toast.success(t('supportBundle.success'));
      } else {
        setSupportBundleResult(result.error || 'export failed');
        toast.error(t('supportBundle.failed', { error: result.error ?? '' }));
      }
    } catch (error) {
      setSupportBundleResult(String(error));
      toast.error(t('supportBundle.failed', { error: String(error) }));
    } finally {
      setSupportBundleBusy(false);
    }
  };

  useEffect(() => {
    if (currentSection !== 'developer' || !showCliTools) return;
    let cancelled = false;

    (async () => {
      try {
        const result = await hostApi.openclaw.getCliCommand();
        if (cancelled) return;
        if (result.success && result.command) {
          setOpenclawCliCommand(result.command);
          setOpenclawCliError(null);
        } else {
          setOpenclawCliCommand('');
          setOpenclawCliError(result.error || 'OpenClaw CLI unavailable');
        }
      } catch (error) {
        if (cancelled) return;
        setOpenclawCliCommand('');
        setOpenclawCliError(String(error));
      }
    })();

    return () => { cancelled = true; };
  }, [currentSection, devModeUnlocked, showCliTools]);

  const handleCopyCliCommand = async () => {
    if (!openclawCliCommand) return;
    try {
      await navigator.clipboard.writeText(openclawCliCommand);
      toast.success(t('developer.cmdCopied'));
    } catch (error) {
      toast.error(`Failed to copy command: ${String(error)}`);
    }
  };

  useEffect(() => {
    if (currentSection !== 'developer') return;
    const unsubscribe = hostEvents.onOpenClawCliInstalled((installedPath) => {
      toast.success(`openclaw CLI installed at ${installedPath}`);
    });
    return () => { unsubscribe?.(); };
  }, [currentSection]);

  useEffect(() => {
    if (currentSection !== 'developer' || !devModeUnlocked) return;
    setTelemetryEntries(getUiTelemetrySnapshot(200));
    const unsubscribe = subscribeUiTelemetry((entry) => {
      setTelemetryEntries((prev) => {
        const next = [...prev, entry];
        if (next.length > 200) {
          next.splice(0, next.length - 200);
        }
        return next;
      });
    });
    return unsubscribe;
  }, [currentSection, devModeUnlocked]);

  useEffect(() => {
    setProxyEnabledDraft(proxyEnabled);
  }, [proxyEnabled]);

  useEffect(() => {
    setCdpEnabledDraft(cdpRemoteControlEnabled);
  }, [cdpRemoteControlEnabled]);

  useEffect(() => {
    setCdpPortDraft(String(cdpRemoteDebuggingPort || 9222));
  }, [cdpRemoteDebuggingPort]);

  useEffect(() => {
    if (currentSection !== 'system') return;
    void refreshRemoteControlStatus();
  }, [cdpRemoteControlEnabled, cdpRemoteDebuggingPort, currentSection]);

  const refreshSandboxStatus = useCallback(async () => {
    setSandboxLoading(true);
    try {
      setSandboxStatus(await hostApi.sandbox.status());
    } catch (error) {
      toast.error(`${t('sandbox.loadFailed')}: ${toUserMessage(error)}`);
    } finally {
      setSandboxLoading(false);
    }
  }, [t]);

  const updateSandboxProfile = async (patch: {
    providerId?: SandboxProviderId;
    networkPolicy?: SandboxNetworkPolicy;
  }) => {
    setSandboxLoading(true);
    try {
      await hostApi.sandbox.updateProfile({
        id: 'default',
        name: t('sandbox.defaultProfileName'),
        providerId: patch.providerId ?? sandboxStatus?.requestedProviderId ?? 'policy-light',
        networkPolicy: patch.networkPolicy ?? sandboxStatus?.networkPolicy ?? 'disabled',
      });
      setSandboxStatus(await hostApi.sandbox.status());
      toast.success(t('sandbox.profileSaved'));
    } catch (error) {
      toast.error(`${t('sandbox.saveFailed')}: ${toUserMessage(error)}`);
    } finally {
      setSandboxLoading(false);
    }
  };

  useEffect(() => {
    if (currentSection !== 'developer' || !devModeUnlocked) return;
    void refreshSandboxStatus();
  }, [currentSection, devModeUnlocked, refreshSandboxStatus]);

  useEffect(() => {
    setProxyServerDraft(proxyServer);
  }, [proxyServer]);

  useEffect(() => {
    setProxyHttpServerDraft(proxyHttpServer);
  }, [proxyHttpServer]);

  useEffect(() => {
    setProxyHttpsServerDraft(proxyHttpsServer);
  }, [proxyHttpsServer]);

  useEffect(() => {
    setProxyAllServerDraft(proxyAllServer);
  }, [proxyAllServer]);

  useEffect(() => {
    setProxyBypassRulesDraft(proxyBypassRules);
  }, [proxyBypassRules]);

  const proxySettingsDirty = useMemo(() => {
    return (
      proxyEnabledDraft !== proxyEnabled
      || proxyServerDraft.trim() !== proxyServer
      || proxyHttpServerDraft.trim() !== proxyHttpServer
      || proxyHttpsServerDraft.trim() !== proxyHttpsServer
      || proxyAllServerDraft.trim() !== proxyAllServer
      || proxyBypassRulesDraft.trim() !== proxyBypassRules
    );
  }, [
    proxyAllServer,
    proxyAllServerDraft,
    proxyBypassRules,
    proxyBypassRulesDraft,
    proxyEnabled,
    proxyEnabledDraft,
    proxyHttpServer,
    proxyHttpServerDraft,
    proxyHttpsServer,
    proxyHttpsServerDraft,
    proxyServer,
    proxyServerDraft,
  ]);

  const handleSaveProxySettings = async () => {
    setSavingProxy(true);
    try {
      const normalizedProxyServer = proxyServerDraft.trim();
      const normalizedHttpServer = proxyHttpServerDraft.trim();
      const normalizedHttpsServer = proxyHttpsServerDraft.trim();
      const normalizedAllServer = proxyAllServerDraft.trim();
      const normalizedBypassRules = proxyBypassRulesDraft.trim();
      await hostApi.settings.setMany({
        proxyEnabled: proxyEnabledDraft,
        proxyServer: normalizedProxyServer,
        proxyHttpServer: normalizedHttpServer,
        proxyHttpsServer: normalizedHttpsServer,
        proxyAllServer: normalizedAllServer,
        proxyBypassRules: normalizedBypassRules,
      });

      setProxyServer(normalizedProxyServer);
      setProxyHttpServer(normalizedHttpServer);
      setProxyHttpsServer(normalizedHttpsServer);
      setProxyAllServer(normalizedAllServer);
      setProxyBypassRules(normalizedBypassRules);
      setProxyEnabled(proxyEnabledDraft);

      toast.success(t('gateway.proxySaved'));
      trackUiEvent('settings.proxy_saved', { enabled: proxyEnabledDraft });
    } catch (error) {
      toast.error(`${t('gateway.proxySaveFailed')}: ${toUserMessage(error)}`);
    } finally {
      setSavingProxy(false);
    }
  };

  const handleSaveCdpSettings = async () => {
    const port = Number(cdpPortDraft);
    if (!Number.isInteger(port) || port <= 0 || port > 65535) {
      toast.error(t('remoteControl.toast.invalidPort'));
      return;
    }
    setSavingCdp(true);
    try {
      await hostApi.settings.setMany({
        cdpRemoteControlEnabled: cdpEnabledDraft,
        cdpRemoteDebuggingPort: port,
      });
      setCdpRemoteControlEnabled(cdpEnabledDraft);
      setCdpRemoteDebuggingPort(port);
      await refreshRemoteControlStatus();
      toast.success(t('remoteControl.toast.saved'));
    } catch (error) {
      toast.error(t('remoteControl.toast.saveFailed', { error: toUserMessage(error) }));
    } finally {
      setSavingCdp(false);
    }
  };

  const remoteControlSection = currentSection === 'system' ? (
    <SettingsSection
      testId="settings-remote-control-section"
      title={(
        <span className="inline-flex items-center gap-1.5">
          <RadioTower className="h-3.5 w-3.5 text-muted-foreground" />
          {t('remoteControl.title')}
        </span>
      )}
      description={t('remoteControl.description')}
      action={(
        <span className={cn('sp-state-pill', remoteControlStatus?.effectiveEnabled ? 'is-ok' : 'is-idle')}>
          <span className="sp-state-dot" />
          {remoteControlStatus?.effectiveEnabled ? t('remoteControl.status.effective') : t('remoteControl.status.inactive')}
        </span>
      )}
    >
      <SettingsRow
        title={t('remoteControl.title')}
        description={t('remoteControl.currentEndpoint', { endpoint: remoteControlStatus?.endpoint || '-' })}
        control={(
          <SettingsSwitch
            ariaLabel={t('remoteControl.title')}
            checked={cdpEnabledDraft}
            onChange={setCdpEnabledDraft}
            testId="settings-cdp-toggle"
          />
        )}
      />
      <SettingsStackRow>
        <div className="space-y-3">
          <div className="grid gap-3 md:grid-cols-[180px_1fr]">
            <div className="space-y-1.5">
              <Label htmlFor="cdp-port" className="text-xs text-muted-foreground">{t('remoteControl.port')}</Label>
              <Input
                id="cdp-port"
                value={cdpPortDraft}
                onChange={(event) => setCdpPortDraft(event.target.value)}
                className="h-8 rounded-lg border-[var(--sp-hairline)] bg-[var(--sp-fill-3)] font-mono text-[13px]"
                inputMode="numeric"
                data-testid="settings-cdp-port"
              />
            </div>
            <div className="space-y-1 self-end pb-0.5 text-xs text-muted-foreground">
              <p>{t('remoteControl.configEndpoint', { port: cdpPortDraft || '9222' })}</p>
              {remoteControlStatus?.envOverride && (
                <p className="text-amber-700 dark:text-amber-300">{t('remoteControl.envOverride')}</p>
              )}
              {remoteControlStatus?.restartRequired && (
                <p className="text-amber-700 dark:text-amber-300">{t('remoteControl.restartRequired')}</p>
              )}
            </div>
          </div>
          <div className="sp-row-cluster sp-row-cluster--start">
            <SettingsButton
              variant="primary"
              onClick={() => void handleSaveCdpSettings()}
              disabled={savingCdp}
            >
              <RefreshCw className={cn('mr-1.5 h-3.5 w-3.5', savingCdp && 'animate-spin')} />
              {savingCdp ? t('common:status.saving') : t('common:actions.save')}
            </SettingsButton>
            <SettingsButton onClick={() => void refreshRemoteControlStatus()}>
              {t('remoteControl.actions.refreshStatus')}
            </SettingsButton>
            <SettingsButton
              onClick={() => void handleInspectRemoteControl()}
              disabled={inspectingCdp}
              testId="settings-cdp-inspect"
            >
              <RadioTower className={cn('h-3.5 w-3.5', inspectingCdp && 'animate-pulse')} />
              {inspectingCdp ? t('remoteControl.actions.connecting') : t('remoteControl.actions.connectDebug')}
            </SettingsButton>
          </div>
          {remoteControlInspect && (
            <div className="space-y-2 rounded-[var(--radius-lg)] border border-[var(--sp-hairline)] bg-[var(--sp-fill-3)] p-3 text-xs text-muted-foreground">
              <div className="grid gap-1 font-mono">
                <p>{t('remoteControl.inspect.result', { result: remoteControlInspect.success ? t('remoteControl.inspect.success') : t('remoteControl.inspect.failure') })}</p>
                <p>Browser：{remoteControlInspect.browser || '-'}</p>
                <p>Protocol：{remoteControlInspect.protocolVersion || '-'}</p>
                <p>WebSocket：{remoteControlInspect.webSocketDebuggerUrl || '-'}</p>
                {!remoteControlInspect.success && remoteControlInspect.error && (
                  <p className="text-red-700 dark:text-red-300">{remoteControlInspect.error}</p>
                )}
              </div>
              {remoteControlInspect.targets.length > 0 && (
                <div className="space-y-1">
                  <p className="text-foreground/80">{t('remoteControl.inspect.targets')}</p>
                  {remoteControlInspect.targets.slice(0, 5).map((target) => (
                    <button
                      key={target.id || target.webSocketDebuggerUrl || target.url}
                      type="button"
                      onClick={() => target.id && setRemoteControlTargetId(target.id)}
                      className={cn(
                        'block w-full rounded-lg px-3 py-2 text-left transition-colors',
                        remoteControlTargetId === target.id
                          ? 'bg-[var(--sp-fill-10)] text-foreground ring-1 ring-[var(--sp-hairline)]'
                          : 'bg-[var(--sp-fill-3)] hover:bg-[var(--sp-hover-bg)]',
                      )}
                    >
                      <p className="truncate text-foreground">{target.title || target.type || 'Untitled'}</p>
                      <p className="truncate font-mono">{target.url || '-'}</p>
                    </button>
                  ))}
                </div>
              )}
              {remoteControlInspect.targets.length > 0 && (
                <div className="space-y-3 border-t border-[var(--sp-hairline)] pt-3">
                  <div className="sp-row-cluster sp-row-cluster--start">
                    <SettingsButton
                      onClick={() => void handleRemotePageInfo()}
                      disabled={remoteAction !== null}
                    >
                      <ScanSearch className="h-3.5 w-3.5" />
                      {t('remoteControl.actions.pageInfo')}
                    </SettingsButton>
                    <SettingsButton
                      onClick={() => void handleRemoteScroll(560)}
                      disabled={remoteAction !== null}
                    >
                      <MoveDown className="h-3.5 w-3.5" />
                      {t('remoteControl.actions.scrollDown')}
                    </SettingsButton>
                    <SettingsButton
                      onClick={() => void handleRemoteClickCenter()}
                      disabled={remoteAction !== null}
                    >
                      <MousePointerClick className="h-3.5 w-3.5" />
                      {t('remoteControl.actions.clickCenter')}
                    </SettingsButton>
                    <SettingsButton
                      onClick={() => void handleRemoteScreenshot()}
                      disabled={remoteAction !== null}
                      testId="settings-cdp-screenshot"
                    >
                      <Camera className="h-3.5 w-3.5" />
                      {t('remoteControl.actions.screenshot')}
                    </SettingsButton>
                    {remoteAction && (
                      <span className="text-xs text-muted-foreground">{t('remoteControl.actions.running', { action: remoteAction })}</span>
                    )}
                  </div>
                  {remoteControlPageInfo && (
                    <div className="rounded-lg border border-[var(--sp-hairline)] bg-[var(--sp-card-bg)] px-3 py-2 font-mono">
                      <p className={remoteControlPageInfo.success ? 'text-foreground' : 'text-red-700 dark:text-red-300'}>
                        {remoteControlPageInfo.success ? (remoteControlPageInfo.title || 'Untitled') : remoteControlPageInfo.error}
                      </p>
                      {remoteControlPageInfo.success && (
                        <>
                          <p className="truncate">{remoteControlPageInfo.url || '-'}</p>
                          <p>
                            viewport {remoteControlPageInfo.viewport?.width ?? '-'}x{remoteControlPageInfo.viewport?.height ?? '-'}
                            {' / '}
                            scroll {remoteControlPageInfo.scroll?.y ?? 0}/{remoteControlPageInfo.scroll?.height ?? '-'}
                          </p>
                        </>
                      )}
                    </div>
                  )}
                  {remoteControlScreenshot?.success && remoteControlScreenshot.dataUrl && (
                    <div className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--sp-hairline)] bg-[var(--sp-card-bg)]">
                      <img
                        src={remoteControlScreenshot.dataUrl}
                        alt={t('remoteControl.screenshotAlt')}
                        className="max-h-72 w-full object-contain"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </SettingsStackRow>
    </SettingsSection>
  ) : null;

  const sandboxProviderOptions = sandboxStatus?.providers ?? [];
  const sandboxDockerChecks = [
    { key: 'cli', ok: sandboxStatus?.docker?.cli ?? false },
    { key: 'daemon', ok: sandboxStatus?.docker?.daemon ?? false },
    { key: 'image', ok: sandboxStatus?.docker?.image ?? false },
  ] as const;
  const sandboxExecPolicy = sandboxStatus?.execPolicy
    ? `${sandboxStatus.execPolicy.host}/${sandboxStatus.execPolicy.security}/${sandboxStatus.execPolicy.ask}`
    : '-';
  const extraSandboxWarnings = (sandboxStatus?.warnings ?? []).filter(
    (warning) => Boolean(warning) && warning !== sandboxStatus?.degradeReason,
  );
  const sandboxPrimaryFields = [
    ['backend', t('sandbox.backend'), sandboxStatus?.executionEnvironment?.backend ?? '-'],
    ['guarantee', t('sandbox.guarantee'), sandboxStatus?.executionEnvironment?.guarantee ?? '-'],
    ['networkPolicy', t('sandbox.networkPolicy'), sandboxStatus?.executionEnvironment?.network ?? sandboxStatus?.networkPolicy ?? '-'],
    ['approval', t('sandbox.approval'), sandboxExecPolicy],
  ] as const;
  const sandboxDetailFields = [
    ['degraded', t('sandbox.degraded'), sandboxStatus ? (sandboxStatus.degraded ? t('sandbox.degradedYes') : t('sandbox.degradedNo')) : '-'],
    ['requestedProviderId', t('sandbox.requestedProvider'), sandboxStatus?.requestedProviderId ?? '-'],
    ['effectiveProviderId', t('sandbox.effectiveProvider'), sandboxStatus?.effectiveProviderId ?? '-'],
    ['permissionMode', t('sandbox.permissionMode'), sandboxStatus?.permissionMode ?? '-'],
    ['workspaceAccess', t('sandbox.workspaceAccess'), sandboxStatus?.workspaceAccess ?? '-'],
    ['execPolicy', t('sandbox.execPolicy'), sandboxExecPolicy],
    ['openClawMode', t('sandbox.openClawMode'), sandboxStatus?.openClawConfig?.agents?.defaults?.sandbox?.mode ?? '-'],
    ['updatedAt', t('sandbox.updatedAt'), sandboxStatus?.updatedAt ? new Date(sandboxStatus.updatedAt).toLocaleTimeString() : '-'],
  ] as const;

  const sandboxRuntimeSection = currentSection === 'system' && devModeUnlocked ? (
    <SettingsSection
      testId="settings-sandbox-runtime-section"
      title={(
        <span className="inline-flex flex-wrap items-center gap-2">
          <ShieldCheck className="h-3.5 w-3.5 text-muted-foreground" />
          <span>{t('sandbox.title')}</span>
          <span
            className={cn('sp-state-pill', sandboxStatus?.runtimeLevel === 'strong' ? 'is-ok' : 'is-idle')}
            data-testid="settings-sandbox-runtime-level"
          >
            <span className="sp-state-dot" />
            {sandboxStatus ? t(`sandbox.runtimeLevels.${sandboxStatus.runtimeLevel}`) : t('sandbox.loading')}
          </span>
          {sandboxStatus?.degraded && (
            <Badge
              variant="outline"
              className="rounded-full border-amber-500/30 bg-amber-500/10 text-[11px] text-amber-700 dark:text-amber-300"
              data-testid="settings-sandbox-degraded"
            >
              {t('sandbox.degraded')}
            </Badge>
          )}
        </span>
      )}
      description={t('sandbox.description')}
      action={(
        <SettingsButton
          onClick={() => void refreshSandboxStatus()}
          disabled={sandboxLoading}
          testId="settings-sandbox-refresh"
        >
          <RefreshCw className={cn('h-3.5 w-3.5', sandboxLoading && 'animate-spin')} />
          {t('sandbox.refresh')}
        </SettingsButton>
      )}
    >
      {(sandboxStatus?.degradeReason || extraSandboxWarnings.length > 0) && (
        <div className="flex flex-col gap-2.5 bg-amber-500/[0.08] px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            <div className="min-w-0 space-y-1 text-xs text-amber-900 dark:text-amber-200">
              {sandboxStatus?.degraded && (
                <p className="font-medium">
                  {t('sandbox.statusDegradedTitle', { provider: sandboxStatus.effectiveProviderId ?? '-' })}
                </p>
              )}
              {sandboxStatus?.degradeReason && (
                <p data-testid="settings-sandbox-degrade-reason">{sandboxStatus.degradeReason}</p>
              )}
              {extraSandboxWarnings.map((warning: string) => (
                <p key={warning} className="text-amber-800/90 dark:text-amber-200/85">{warning}</p>
              ))}
            </div>
          </div>
          {sandboxStatus?.degraded && (
            <div className="shrink-0">
              <SettingsButton
                onClick={() => void updateSandboxProfile({ providerId: 'policy-light' })}
                disabled={sandboxLoading}
                testId="settings-sandbox-fallback-policy-light"
              >
                {t('sandbox.fallbackToPolicy')}
              </SettingsButton>
            </div>
          )}
        </div>
      )}

      <SettingsRow
        title={t('sandbox.requestedProvider')}
        control={(
          <SettingsSelect
            ariaLabel={t('sandbox.requestedProvider')}
            value={sandboxStatus?.requestedProviderId ?? 'policy-light'}
            testId="settings-sandbox-provider-select"
            disabled={sandboxLoading}
            onChange={(value) => void updateSandboxProfile({ providerId: value as SandboxProviderId })}
            options={sandboxProviderOptions.map((provider) => ({ value: provider.id, label: provider.label }))}
          />
        )}
      />

      <SettingsRow
        title={t('sandbox.networkPolicy')}
        control={(
          <SettingsSelect
            ariaLabel={t('sandbox.networkPolicy')}
            value={sandboxStatus?.networkPolicy ?? 'disabled'}
            testId="settings-sandbox-network-select"
            disabled={sandboxLoading}
            onChange={(value) => void updateSandboxProfile({ networkPolicy: value as SandboxNetworkPolicy })}
            options={(['disabled', 'approvalRequired', 'enabled'] as SandboxNetworkPolicy[]).map((policy) => ({
              value: policy,
              label: t(`sandbox.networkPolicies.${policy}`),
            }))}
          />
        )}
      />

      <SettingsStackRow>
        <div className="sp-diag-summary">
          {sandboxPrimaryFields.map(([key, label, value]) => (
            <div key={key} className="sp-diag-chip" data-testid={`settings-sandbox-field-${key}`}>
              <span className="sp-diag-chip-label">{label}</span>
              <span className="sp-diag-chip-value" title={String(value)}>{value}</span>
            </div>
          ))}
        </div>
      </SettingsStackRow>

      <div>
        <button
          type="button"
          className="sp-diag-toggle"
          aria-expanded={sandboxDiagOpen}
          onClick={() => setSandboxDiagOpen((prev) => !prev)}
          data-testid="settings-sandbox-diagnostics-toggle"
        >
          <span className="flex min-w-0 items-center gap-2">
            <span className="font-medium text-foreground/85">{t('sandbox.diagnosticsToggle')}</span>
            <span className="truncate text-xs text-muted-foreground">
              {t('sandbox.diagnosticsSummary', { count: sandboxDetailFields.length })}
            </span>
          </span>
          <ChevronDown
            className={cn('h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform', sandboxDiagOpen && 'rotate-180')}
            aria-hidden="true"
          />
        </button>

        {sandboxDiagOpen && (
          <div className="space-y-3 pb-4">
            <div className="sp-diag-kv-grid">
              {sandboxDetailFields.map(([key, label, value]) => (
                <div key={key} className="sp-diag-kv" data-testid={`settings-sandbox-field-${key}`}>
                  <span>{label}</span>
                  <code title={String(value)}>{value}</code>
                </div>
              ))}
            </div>

            <div className="grid gap-3 px-4 lg:grid-cols-[minmax(0,1fr)_minmax(210px,0.48fr)]">
              <div className="grid gap-2 sm:grid-cols-2">
                {sandboxProviderOptions.map((provider: SandboxProviderStatus) => (
                  <div
                    key={provider.id}
                    className="rounded-[var(--radius-md)] border border-[var(--sp-hairline)] bg-[var(--sp-fill-3)] p-2.5"
                    data-testid={`settings-sandbox-provider-${provider.id}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-xs font-medium text-foreground">{provider.label}</p>
                      <Badge variant={provider.available ? 'secondary' : 'outline'} className="rounded-full text-2xs">
                        {provider.available ? t('sandbox.available') : t('sandbox.unavailable')}
                      </Badge>
                    </div>
                    <p className="mt-1 line-clamp-2 text-2xs text-muted-foreground">{provider.reason}</p>
                  </div>
                ))}
              </div>
              <div
                className="rounded-[var(--radius-md)] border border-[var(--sp-hairline)] bg-[var(--sp-fill-3)] p-2.5"
                data-testid="settings-sandbox-docker-checks"
              >
                <p className="text-xs font-medium text-foreground">{t('sandbox.dockerChecks')}</p>
                <div className="mt-2 space-y-1.5">
                  {sandboxDockerChecks.map((check) => (
                    <div key={check.key} className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-muted-foreground">{t(`sandbox.docker.${check.key}`)}</span>
                      <Badge variant={check.ok ? 'secondary' : 'outline'} className="rounded-full text-2xs">
                        {check.ok ? t('sandbox.ok') : t('sandbox.missing')}
                      </Badge>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </SettingsSection>
  ) : null;

  const telemetryStats = useMemo(() => {
    let errorCount = 0;
    let slowCount = 0;
    for (const entry of telemetryEntries) {
      if (entry.event.endsWith('_error') || entry.event.includes('request_error')) {
        errorCount += 1;
      }
      const durationMs = typeof entry.payload.durationMs === 'number'
        ? entry.payload.durationMs
        : Number.NaN;
      if (Number.isFinite(durationMs) && durationMs >= 800) {
        slowCount += 1;
      }
    }
    return { total: telemetryEntries.length, errorCount, slowCount };
  }, [telemetryEntries]);

  const telemetryByEvent = useMemo(() => {
    const map = new Map<string, {
      event: string;
      count: number;
      errorCount: number;
      slowCount: number;
      totalDuration: number;
      timedCount: number;
      lastTs: string;
    }>();

    for (const entry of telemetryEntries) {
      const current = map.get(entry.event) ?? {
        event: entry.event,
        count: 0,
        errorCount: 0,
        slowCount: 0,
        totalDuration: 0,
        timedCount: 0,
        lastTs: entry.ts,
      };

      current.count += 1;
      current.lastTs = entry.ts;

      if (entry.event.endsWith('_error') || entry.event.includes('request_error')) {
        current.errorCount += 1;
      }

      const durationMs = typeof entry.payload.durationMs === 'number'
        ? entry.payload.durationMs
        : Number.NaN;
      if (Number.isFinite(durationMs)) {
        current.totalDuration += durationMs;
        current.timedCount += 1;
        if (durationMs >= 800) {
          current.slowCount += 1;
        }
      }

      map.set(entry.event, current);
    }

    return [...map.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 12);
  }, [telemetryEntries]);

  const handleCopyTelemetry = async () => {
    try {
      const serialized = telemetryEntries.map((entry) => JSON.stringify(entry)).join('\n');
      await navigator.clipboard.writeText(serialized);
      toast.success(t('developer.telemetryCopied'));
    } catch (error) {
      toast.error(`${t('common:status.error')}: ${String(error)}`);
    }
  };

  const handleClearTelemetry = () => {
    clearUiTelemetry();
    setTelemetryEntries([]);
    toast.success(t('developer.telemetryCleared'));
  };

  const handleLanguageChange = (nextLanguage: string) => {
    if (nextLanguage === language) return;
    const translateNext = i18n.getFixedT(nextLanguage, 'settings');
    setLanguage(nextLanguage);
    toast.success(translateNext('appearance.menuLanguageUpdated'));
  };

  const sectionMeta = {
    general: {
      title: t('navigation.general.title'),
      description: t('navigation.general.description'),
    },
    models: {
      title: t('navigation.models.title'),
      description: t('navigation.models.description'),
    },
    agents: {
      title: t('navigation.agents.title'),
      description: t('navigation.agents.description'),
    },
    channels: {
      title: t('navigation.channels.title'),
      description: t('navigation.channels.description'),
    },
    skills: {
      title: t('navigation.skills.title'),
      description: t('navigation.skills.description'),
    },
    browser: {
      title: t('navigation.browser.title'),
      description: t('navigation.browser.description'),
    },
    system: {
      title: t('navigation.system.title'),
      description: t('navigation.system.description'),
    },
    developer: {
      title: t('navigation.developer.title'),
      description: t('navigation.developer.description'),
    },
    billing: {
      title: t('navigation.billing.title'),
      description: t('navigation.billing.description'),
    },
    archived: {
      title: t('navigation.archived.title'),
      description: t('navigation.archived.description'),
    },
    storage: { title: t('navigation.storage.title'), description: t('navigation.storage.description') },
    recovery: {
      title: t('navigation.recovery.title'),
      description: t('navigation.recovery.description'),
    },
  } satisfies Record<Exclude<SettingsSectionId, 'overview'>, { title: string; description: string }>;

  const settingsSections = [
    {
      id: 'general',
      to: '/settings/general',
      icon: <Palette className="h-5 w-5" />,
      ...sectionMeta.general,
      testId: 'settings-nav-general',
    },
    {
      id: 'models',
      to: '/settings/models',
      icon: <Cpu className="h-5 w-5" />,
      ...sectionMeta.models,
      testId: 'settings-nav-models',
    },
    {
      id: 'agents',
      to: '/settings/agents',
      icon: <Bot className="h-5 w-5" />,
      ...sectionMeta.agents,
      testId: 'settings-nav-agents',
    },
    {
      id: 'skills',
      to: '/settings/skills',
      icon: <Puzzle className="h-5 w-5" />,
      ...sectionMeta.skills,
      testId: 'settings-nav-skills',
    },
    {
      id: 'channels',
      to: '/settings/channels',
      icon: <Network className="h-5 w-5" />,
      ...sectionMeta.channels,
      testId: 'settings-nav-channels',
    },
    {
      id: 'browser',
      to: '/settings/browser',
      icon: <Globe2 className="h-5 w-5" />,
      ...sectionMeta.browser,
      testId: 'settings-nav-browser',
    },
    {
      id: 'system',
      to: '/settings/system',
      icon: <Server className="h-5 w-5" />,
      ...sectionMeta.system,
      testId: 'settings-nav-system',
    },
    {
      id: 'developer',
      to: '/settings/developer',
      icon: <Wrench className="h-5 w-5" />,
      ...sectionMeta.developer,
      testId: 'settings-nav-developer',
    },
    {
      id: 'billing',
      to: '/settings/billing',
      icon: <ReceiptText className="h-5 w-5" />,
      ...sectionMeta.billing,
      testId: 'settings-nav-billing',
    },
    {
      id: 'archived',
      to: '/settings/archived',
      icon: <Archive className="h-5 w-5" />,
      ...sectionMeta.archived,
      testId: 'settings-nav-archived',
    },
    {
      id: 'recovery',
      to: '/settings/recovery',
      icon: <RotateCcw className="h-5 w-5" />,
      ...sectionMeta.recovery,
      testId: 'settings-nav-recovery',
    },
  ] as const;
  const settingsSectionGroups = [
    {
      id: 'configuration',
      title: t('navigation.groups.configuration'),
      sections: settingsSections.filter((section) => ['models', 'agents', 'skills', 'channels', 'browser'].includes(section.id)),
    },
    {
      id: 'experience',
      title: t('navigation.groups.experience'),
      sections: settingsSections.filter((section) => ['general', 'archived'].includes(section.id)),
    },
    {
      id: 'operations',
      title: t('navigation.groups.operations'),
      sections: settingsSections.filter((section) => ['billing', 'system', 'developer', 'recovery'].includes(section.id)),
    },
  ] as const;

  void embedded;

  return (
    <div data-testid="settings-implementation" className="codex-settings-content space-y-8">
          {currentSection === 'overview' && (
            <div data-testid="settings-overview" className="space-y-6">
              {settingsSectionGroups.map((group) => (
                <section key={group.id} className="space-y-3">
                  <h2 className="text-sm font-semibold text-foreground/70">
                    {group.title}
                  </h2>
                  <div className="grid overflow-hidden rounded-lg border border-border md:grid-cols-2">
                    {group.sections.map((section) => (
                      <Card
                        key={section.id}
                        className="group rounded-none border-0 border-b border-border bg-surface-modal shadow-none transition-colors last:border-b-0 hover:bg-black/[0.03] md:odd:border-r dark:hover:bg-white/[0.05]"
                      >
                        <Link
                          to={section.to}
                          data-testid={section.testId}
                          onPointerEnter={() => preloadSettingsSection(section.id)}
                          onFocus={() => preloadSettingsSection(section.id)}
                          className="flex min-h-20 h-full items-center gap-3 px-4 py-3"
                        >
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-black/5 text-foreground/80 dark:bg-white/10 [&_svg]:h-4 [&_svg]:w-4">
                            {section.icon}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-medium text-foreground">{section.title}</span>
                            <span className="mt-0.5 block text-xs leading-4 text-muted-foreground">{section.description}</span>
                          </span>
                          <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                        </Link>
                      </Card>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}

          {currentSection === 'general' && <AppearanceControls />}
          {currentSection === 'general' && (
            <SettingsSection title={t('appearance.preferencesHeading')}>
              <SettingsRow
                title={t('appearance.language')}
                control={(
                  <SettingsSelect
                    ariaLabel={t('appearance.language')}
                    value={language}
                    testId="settings-language-select"
                    onChange={(next) => handleLanguageChange(next)}
                    options={SUPPORTED_LANGUAGES.map((lang) => ({ value: lang.code, label: lang.label }))}
                  />
                )}
              />
              <SettingsRow
                title={t('appearance.uiDepthMode.title')}
                description={t('appearance.uiDepthMode.description')}
                control={(
                  <SettingsSegmented
                    ariaLabel={t('appearance.uiDepthMode.title')}
                    value={uiDepthMode}
                    testId="settings-ui-depth-mode"
                    onChange={setUiDepthMode}
                    options={[
                      { value: 'basic', label: t('appearance.uiDepthMode.basic'), testId: 'settings-ui-depth-basic' },
                      { value: 'advanced', label: t('appearance.uiDepthMode.advanced'), testId: 'settings-ui-depth-advanced' },
                    ]}
                  />
                )}
              />
              <SettingsRow
                title={t('appearance.launchAtStartup')}
                description={t('appearance.launchAtStartupDesc')}
                control={(
                  <SettingsSwitch
                    ariaLabel={t('appearance.launchAtStartup')}
                    checked={launchAtStartup}
                    testId="settings-launch-at-startup"
                    onChange={setLaunchAtStartup}
                  />
                )}
              />
              <SettingsRow
                title={t('appearance.contextDisplay.title')}
                description={t('appearance.contextDisplay.description')}
                control={(
                  <SettingsSwitch
                    ariaLabel={t('appearance.contextDisplay.title')}
                    checked={chatContextDisplayEnabled}
                    testId="settings-chat-context-display"
                    onChange={setChatContextDisplayEnabled}
                  />
                )}
              />
              <SettingsRow
                title={t('appearance.runningSendMode.title')}
                description={t('appearance.runningSendMode.description')}
                control={(
                  <SettingsSegmented
                    ariaLabel={t('appearance.runningSendMode.title')}
                    value={chatRunningSendMode}
                    testId="settings-chat-running-send-mode"
                    onChange={setChatRunningSendMode}
                    options={[
                      { value: 'guide', label: t('appearance.runningSendMode.guide'), testId: 'settings-chat-running-send-guide' },
                      { value: 'queue', label: t('appearance.runningSendMode.queue'), testId: 'settings-chat-running-send-queue' },
                    ]}
                  />
                )}
              />
            </SettingsSection>
          )}


          {currentSection === 'general' && <WorkspaceContextPanel />}

          {currentSection === 'models' && (
            <Suspense fallback={<SettingsSectionLoading label={t('loading.section')} variant="generic" />}>
              <div className="animate-in fade-in duration-150 motion-reduce:animate-none"><SettingsModelsLazy embedded /></div>
            </Suspense>
          )}

          {currentSection === 'agents' && (
            <Suspense fallback={<SettingsSectionLoading label={t('loading.section')} variant="generic" />}>
              <div className="animate-in fade-in duration-150 motion-reduce:animate-none"><SettingsAgentsLazy embedded /></div>
            </Suspense>
          )}

          {currentSection === 'skills' && (
            <Suspense fallback={<SettingsSectionLoading label={t('loading.section')} variant="generic" />}>
              <div className="animate-in fade-in duration-150 motion-reduce:animate-none"><SettingsSkillsLazy embedded /></div>
            </Suspense>
          )}

          {currentSection === 'channels' && (
            <Suspense fallback={<SettingsSectionLoading label={t('loading.section')} variant="generic" />}>
              <div className="animate-in fade-in duration-150 motion-reduce:animate-none"><SettingsChannelsLazy embedded /></div>
            </Suspense>
          )}

          {currentSection === 'system' && (
            <>
          {/* FP-P1-06: sanitized support bundle export */}
          <SettingsSection title={t('supportBundle.title')} testId="settings-support-bundle">
            <SettingsRow
              title={t('supportBundle.title')}
              description={(
                <>
                  {t('supportBundle.desc')}
                  {supportBundleResult ? (
                    <span className="sp-row-mono" data-testid="settings-support-bundle-result">
                      {supportBundleResult}
                    </span>
                  ) : null}
                </>
              )}
              control={(
                <SettingsButton
                  testId="settings-support-bundle-export"
                  disabled={supportBundleBusy}
                  onClick={() => void handleExportSupportBundle()}
                >
                  {supportBundleBusy ? t('supportBundle.exporting') : t('supportBundle.export')}
                </SettingsButton>
              )}
            />
          </SettingsSection>

          {/* Gateway */}
          <SettingsSection title={t('gateway.title')}>
              <SettingsRow
                title={t('gateway.status')}
                description={(
                  <span className="sp-row-mono">
                    port: {gatewayStatus.port || '-'}
                    {gatewayStatus.pid ? ` · pid: ${gatewayStatus.pid}` : ''}
                    {gatewayStatus.gatewayReady === false ? ' · runtime: starting' : ''}
                  </span>
                )}
                control={(
                  <div className="sp-row-cluster">
                    {/* The state pill keeps its semantic colors: green/red carry
                        meaning the reference's neutral chrome cannot express. */}
                    <span
                      className={cn(
                        'sp-state-pill',
                        gatewayStatus.state === 'running' && gatewayStatus.gatewayReady !== false ? 'is-ok'
                          : gatewayStatus.state === 'running' || gatewayStatus.state === 'error' ? 'is-bad'
                            : 'is-idle',
                      )}
                    >
                      <span className="sp-state-dot" />
                      {gatewayStatus.state === 'running' && gatewayStatus.gatewayReady === false ? 'starting' : gatewayStatus.state}
                    </span>
                    <SettingsButton onClick={restartGateway}>
                      <RefreshCw />
                      {t('common:actions.restart')}
                    </SettingsButton>
                    <SettingsButton onClick={handleShowLogs}>
                      <FileText />
                      {t('gateway.logs')}
                    </SettingsButton>
                  </div>
                )}
              />

              {showLogs && (
                <SettingsStackRow
                  title={t('gateway.appLogs')}
                  testId="settings-gateway-logs"
                >
                  <div className="sp-row-cluster sp-row-cluster--start">
                    <SettingsButton onClick={handleOpenLogDir}>
                      <ExternalLink />
                      {t('gateway.openFolder')}
                    </SettingsButton>
                    <SettingsButton onClick={() => setShowLogs(false)}>
                      {t('common:actions.close')}
                    </SettingsButton>
                  </div>
                  <pre className="sp-log-pre">{logContent || t('chat:noLogs')}</pre>
                </SettingsStackRow>
              )}

              <SettingsRow
                title={t('gateway.autoStart')}
                description={t('gateway.autoStartDesc')}
                control={(
                  <SettingsSwitch
                    ariaLabel={t('gateway.autoStart')}
                    checked={gatewayAutoStart}
                    testId="settings-gateway-auto-start"
                    onChange={setGatewayAutoStart}
                  />
                )}
              />

              <SettingsRow
                testId="settings-role-memory-section"
                title={(
                  <span className="sp-row-title-line">
                    <ShieldCheck />
                    {t('roleMemory.title')}
                    <span className={roleMemoryEnabled ? 'sp-row-badge is-on' : 'sp-row-badge'}>
                      {roleMemoryEnabled ? t('roleMemory.enabled') : t('roleMemory.disabled')}
                    </span>
                  </span>
                )}
                description={(
                  <>
                    {t('roleMemory.description')}
                    <span className="sp-row-note">{t('roleMemory.disableEffect')}</span>
                  </>
                )}
                control={(
                  <SettingsSwitch
                    ariaLabel={t('roleMemory.title')}
                    checked={roleMemoryEnabled}
                    testId="settings-role-memory-toggle"
                    onChange={setRoleMemoryEnabled}
                  />
                )}
              />

              <SettingsRow
                testId="settings-memory-embedding-section"
                title={(
                  <span className="sp-row-title-line">
                    <ScanSearch />
                    {t('memoryEmbedding.title')}
                    <span className={memoryEmbeddingEnabled ? 'sp-row-badge is-on' : 'sp-row-badge'}>
                      {memoryEmbeddingEnabled ? t('memoryEmbedding.enabled') : t('memoryEmbedding.disabled')}
                    </span>
                  </span>
                )}
                description={(
                  <>
                    {t('memoryEmbedding.description')}
                    <span className="sp-row-note">{t('memoryEmbedding.disableEffect')}</span>
                  </>
                )}
                control={(
                  <SettingsSwitch
                    ariaLabel={t('memoryEmbedding.title')}
                    checked={memoryEmbeddingEnabled}
                    testId="settings-memory-embedding-toggle"
                    onChange={setMemoryEmbeddingEnabled}
                  />
                )}
              />
          </SettingsSection>

          {/* The panels below carry their own surface (bordered sub-cards,
              lists, lazy sections), so they stay OUTSIDE the card above —
              nesting them would double the border and break the card's inset
              divider rhythm. */}
          <div className="space-y-6">
              {remoteControlSection}
              <Suspense fallback={<SettingsSectionLoading label={t('loading.section')} variant="generic" />}>
                <div className="animate-in fade-in duration-150 motion-reduce:animate-none"><ProjectRulesCenterLazy /></div>
              </Suspense>
              <SettingsSection
                title={t('knowledgeHub.watched.title')}
                description={t('knowledgeHub.watched.description')}
                action={(
                  <SettingsButton
                    onClick={() => void refreshWatchedDirectories()}
                    disabled={watchedLoading}
                    testId="settings-knowledge-watch-refresh"
                  >
                    <RefreshCw className={cn('h-3.5 w-3.5', watchedLoading && 'animate-spin')} />
                    {t('common:actions.refresh')}
                  </SettingsButton>
                )}
              >
                <SettingsStackRow>
                  {watchedDirectories.length === 0 ? (
                    <div className="rounded-[var(--radius-md)] border border-dashed border-[var(--sp-hairline)] bg-[var(--sp-fill-3)] px-4 py-4 text-xs text-muted-foreground">
                      {t('knowledgeHub.watched.empty')}
                    </div>
                  ) : (
                    <div className="space-y-2" data-testid="settings-knowledge-watch-list">
                      {watchedDirectories.map((directory) => (
                        <div
                          key={directory.id}
                          className="flex flex-col gap-3 rounded-[var(--radius-md)] border border-[var(--sp-hairline)] bg-[var(--sp-fill-3)] p-3 lg:flex-row lg:items-center lg:justify-between"
                          data-testid="settings-knowledge-watch-item"
                        >
                          <div className="min-w-0">
                            <div className="flex min-w-0 items-center gap-2">
                              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                              <span className="truncate font-mono text-xs text-foreground">
                                {directory.path}
                              </span>
                            </div>
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              <Badge variant="outline" className="rounded-full text-[10px]">
                                {directory.enabled ? t('knowledgeHub.watched.enabled') : t('knowledgeHub.watched.disabled')}
                              </Badge>
                              <Badge variant="outline" className="rounded-full text-[10px]">
                                {directory.requiresReview ? t('knowledgeHub.watched.reviewFirst') : t('knowledgeHub.watched.directIngest')}
                              </Badge>
                              <Badge variant="outline" className="rounded-full text-[10px]">
                                {directory.autoCompile ? t('knowledgeHub.watched.autoCompile') : t('knowledgeHub.watched.compileOff')}
                              </Badge>
                              <Badge variant="outline" className="rounded-full text-[10px]">
                                {directory.patterns.join(', ')}
                              </Badge>
                            </div>
                          </div>
                          <div className="flex shrink-0 flex-wrap items-center gap-2">
                            <Label className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                              {t('knowledgeHub.watched.enabled')}
                              <SettingsSwitch
                                ariaLabel={t('knowledgeHub.watched.enabled')}
                                checked={directory.enabled}
                                onChange={(enabled) => void handleUpdateWatchedDirectory(directory.id, { enabled })}
                                testId="settings-knowledge-watch-enabled"
                              />
                            </Label>
                            <SettingsButton
                              variant="danger"
                              ariaLabel={t('common:actions.delete')}
                              onClick={() => void handleRemoveWatchedDirectory(directory.id)}
                              testId="settings-knowledge-watch-remove"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </SettingsButton>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </SettingsStackRow>

                <SettingsStackRow>
                  <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_180px_auto]">
                    <div className="space-y-1.5">
                      <Label htmlFor="knowledge-watch-path" className="text-xs text-muted-foreground">
                        {t('knowledgeHub.watched.path')}
                      </Label>
                      <div className="flex items-center gap-2">
                        <Input
                          id="knowledge-watch-path"
                          value={watchedDirectoryPath}
                          onChange={(event) => setWatchedDirectoryPath(event.target.value)}
                          placeholder={t('knowledgeHub.watched.pathPlaceholder')}
                          className="h-8 rounded-lg border-[var(--sp-hairline)] bg-[var(--sp-fill-3)] text-[13px]"
                          data-testid="settings-knowledge-watch-path"
                        />
                        <SettingsButton
                          ariaLabel={t('knowledgeHub.watched.pick')}
                          onClick={() => void handlePickWatchedDirectory()}
                          testId="settings-knowledge-watch-pick"
                        >
                          <FolderOpen className="h-3.5 w-3.5" />
                        </SettingsButton>
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="knowledge-watch-patterns" className="text-xs text-muted-foreground">
                        {t('knowledgeHub.watched.patterns')}
                      </Label>
                      <Input
                        id="knowledge-watch-patterns"
                        value={watchedDirectoryPatterns}
                        onChange={(event) => setWatchedDirectoryPatterns(event.target.value)}
                        className="h-8 rounded-lg border-[var(--sp-hairline)] bg-[var(--sp-fill-3)] font-mono text-xs"
                        data-testid="settings-knowledge-watch-patterns"
                      />
                    </div>
                    <div className="flex items-end">
                      <SettingsButton
                        variant="primary"
                        onClick={() => void handleAddWatchedDirectory()}
                        disabled={watchedLoading}
                        testId="settings-knowledge-watch-add"
                      >
                        {t('knowledgeHub.watched.add')}
                      </SettingsButton>
                    </div>
                    <div className="flex flex-wrap gap-x-5 gap-y-2.5 lg:col-span-3">
                      <Label className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                        <SettingsSwitch
                          ariaLabel={t('knowledgeHub.watched.ingestNewFiles')}
                          checked={watchedIngestNewFiles}
                          onChange={setWatchedIngestNewFiles}
                          testId="settings-knowledge-watch-ingest"
                        />
                        {t('knowledgeHub.watched.ingestNewFiles')}
                      </Label>
                      <Label className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                        <SettingsSwitch
                          ariaLabel={t('knowledgeHub.watched.requiresReview')}
                          checked={watchedRequiresReview}
                          onChange={setWatchedRequiresReview}
                          testId="settings-knowledge-watch-review"
                        />
                        {t('knowledgeHub.watched.requiresReview')}
                      </Label>
                      <Label className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                        <SettingsSwitch
                          ariaLabel={t('knowledgeHub.watched.autoCompile')}
                          checked={watchedAutoCompile}
                          onChange={setWatchedAutoCompile}
                          testId="settings-knowledge-watch-compile"
                        />
                        {t('knowledgeHub.watched.autoCompile')}
                      </Label>
                    </div>
                  </div>
                </SettingsStackRow>
              </SettingsSection>
              {devModeUnlocked && <HooksTrustPanel />}
{sandboxRuntimeSection}
          </div>
            </>
          )}


          {/* Developer */}
          {currentSection === 'billing' && (
            <Suspense fallback={<SettingsSectionLoading label={t('loading.section')} variant="generic" />}>
              <div className="animate-in fade-in duration-150 motion-reduce:animate-none"><SettingsBillingLazy embedded /></div>
            </Suspense>
          )}

          {currentSection === 'developer' && (
            <div data-testid="settings-developer-section" className="space-y-6">
              <SettingsCard>
                <SettingsRow
                  title={t('advanced.devMode')}
                  description={t('advanced.devModeDesc')}
                  control={(
                    <SettingsSwitch
                      ariaLabel={t('advanced.devMode')}
                      checked={devModeUnlocked}
                      testId="settings-dev-mode-switch"
                      onChange={setDevModeUnlocked}
                    />
                  )}
                />
                <SettingsRow
                  title={t('advanced.telemetry')}
                  description={t('advanced.telemetryDesc')}
                  control={(
                    <SettingsSwitch
                      ariaLabel={t('advanced.telemetry')}
                      checked={telemetryEnabled}
                      testId="settings-telemetry-switch"
                      onChange={setTelemetryEnabled}
                    />
                  )}
                />
              </SettingsCard>

              {devModeUnlocked && (
                <>
                  <div
                    role="tablist"
                    aria-label={t('developer.anchors.label')}
                    className="sp-anchor-bar"
                    data-testid="settings-developer-anchor-bar"
                  >
                    {(['all', 'networkToken', 'samplingFlags', 'workbench', 'cliDiagnostics'] as const).map((tab) => (
                      <button
                        key={tab}
                        type="button"
                        role="tab"
                        aria-selected={devAnchor === tab}
                        className={devAnchor === tab ? 'sp-anchor-btn active' : 'sp-anchor-btn'}
                        data-testid={`settings-developer-anchor-${tab}`}
                        onClick={() => setDevAnchor(tab)}
                      >
                        {t(`developer.anchors.${tab}`)}
                      </button>
                    ))}
                  </div>

                  {(devAnchor === 'all' || devAnchor === 'networkToken') && (
                    <div className="space-y-6">
                      {/* Gateway Proxy */}
                      <SettingsSection
                        testId="settings-proxy-section"
                        title={t('gateway.proxyTitle')}
                        description={t('gateway.proxyDesc')}
                      >
                        <SettingsRow
                          title={t('gateway.proxyTitle')}
                          description={t('gateway.proxyRestartNote')}
                          control={(
                            <div className="sp-row-cluster">
                              <SettingsSwitch
                                ariaLabel={t('gateway.proxyTitle')}
                                disabled={savingProxy}
                                checked={proxyEnabledDraft}
                                onChange={setProxyEnabledDraft}
                                testId="settings-proxy-toggle"
                              />
                              <SettingsButton
                                onClick={handleSaveProxySettings}
                                disabled={savingProxy || !proxySettingsDirty}
                                testId="settings-proxy-save-button"
                              >
                                <RefreshCw className={cn('h-3.5 w-3.5', savingProxy && 'animate-spin')} />
                                {savingProxy ? t('common:status.saving') : t('common:actions.save')}
                              </SettingsButton>
                            </div>
                          )}
                        />

                        {proxyEnabledDraft && (
                          <SettingsStackRow>
                            <div className="space-y-4">
                              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                                <div className="space-y-1.5">
                                  <Label htmlFor="proxy-server" className="text-xs text-muted-foreground">{t('gateway.proxyServer')}</Label>
                                  <Input
                                    id="proxy-server"
                                    value={proxyServerDraft}
                                    onChange={(event) => setProxyServerDraft(event.target.value)}
                                    placeholder="http://127.0.0.1:7890"
                                    className="h-8 rounded-lg border-[var(--sp-hairline)] bg-[var(--sp-fill-3)] font-mono text-[13px]"
                                  />
                                  <p className="text-tiny text-muted-foreground">
                                    {t('gateway.proxyServerHelp')}
                                  </p>
                                </div>

                                <div className="space-y-1.5">
                                  <Label htmlFor="proxy-http-server" className="text-xs text-muted-foreground">{t('gateway.proxyHttpServer')}</Label>
                                  <Input
                                    id="proxy-http-server"
                                    value={proxyHttpServerDraft}
                                    onChange={(event) => setProxyHttpServerDraft(event.target.value)}
                                    placeholder={proxyServerDraft || 'http://127.0.0.1:7890'}
                                    className="h-8 rounded-lg border-[var(--sp-hairline)] bg-[var(--sp-fill-3)] font-mono text-[13px]"
                                  />
                                  <p className="text-tiny text-muted-foreground">
                                    {t('gateway.proxyHttpServerHelp')}
                                  </p>
                                </div>

                                <div className="space-y-1.5">
                                  <Label htmlFor="proxy-https-server" className="text-xs text-muted-foreground">{t('gateway.proxyHttpsServer')}</Label>
                                  <Input
                                    id="proxy-https-server"
                                    value={proxyHttpsServerDraft}
                                    onChange={(event) => setProxyHttpsServerDraft(event.target.value)}
                                    placeholder={proxyServerDraft || 'http://127.0.0.1:7890'}
                                    className="h-8 rounded-lg border-[var(--sp-hairline)] bg-[var(--sp-fill-3)] font-mono text-[13px]"
                                  />
                                  <p className="text-tiny text-muted-foreground">
                                    {t('gateway.proxyHttpsServerHelp')}
                                  </p>
                                </div>

                                <div className="space-y-1.5">
                                  <Label htmlFor="proxy-all-server" className="text-xs text-muted-foreground">{t('gateway.proxyAllServer')}</Label>
                                  <Input
                                    id="proxy-all-server"
                                    value={proxyAllServerDraft}
                                    onChange={(event) => setProxyAllServerDraft(event.target.value)}
                                    placeholder={proxyServerDraft || 'socks5://127.0.0.1:7891'}
                                    className="h-8 rounded-lg border-[var(--sp-hairline)] bg-[var(--sp-fill-3)] font-mono text-[13px]"
                                  />
                                  <p className="text-tiny text-muted-foreground">
                                    {t('gateway.proxyAllServerHelp')}
                                  </p>
                                </div>
                              </div>

                              <div className="space-y-1.5">
                                <Label htmlFor="proxy-bypass" className="text-xs text-muted-foreground">{t('gateway.proxyBypass')}</Label>
                                <Input
                                  id="proxy-bypass"
                                  value={proxyBypassRulesDraft}
                                  onChange={(event) => setProxyBypassRulesDraft(event.target.value)}
                                  placeholder="<local>;localhost;127.0.0.1;::1"
                                  className="h-8 rounded-lg border-[var(--sp-hairline)] bg-[var(--sp-fill-3)] font-mono text-[13px]"
                                />
                                <p className="text-tiny text-muted-foreground">
                                  {t('gateway.proxyBypassHelp')}
                                </p>
                              </div>
                            </div>
                          </SettingsStackRow>
                        )}
                      </SettingsSection>

                      <SettingsSection
                        title={t('developer.gatewayToken')}
                        description={t('developer.gatewayTokenDesc')}
                      >
                        <SettingsStackRow>
                          <div className="flex flex-wrap items-center gap-2">
                            <Input
                              data-testid="settings-developer-gateway-token"
                              readOnly
                              value={controlUiInfo?.hasToken ? '••••••••••••••••' : ''}
                              placeholder={t('developer.tokenUnavailable')}
                              className="h-8 min-w-[200px] flex-1 rounded-lg border-[var(--sp-hairline)] bg-[var(--sp-fill-3)] font-mono text-[13px]"
                            />
                            <SettingsButton
                              onClick={refreshControlUiInfo}
                              disabled={!devModeUnlocked}
                            >
                              <RefreshCw className="h-3.5 w-3.5" />
                              {t('common:actions.load')}
                            </SettingsButton>
                            <SettingsButton
                              onClick={handleCopyGatewayToken}
                              disabled={!controlUiInfo?.hasToken}
                            >
                              <Copy className="h-3.5 w-3.5" />
                              {t('common:actions.copy')}
                            </SettingsButton>
                          </div>
                        </SettingsStackRow>
                      </SettingsSection>
                    </div>
                  )}

                  {(devAnchor === 'all' || devAnchor === 'samplingFlags') && (
                    <Suspense fallback={<SettingsSectionLoading label={t('loading.section')} variant="generic" />}>
                      <div className="space-y-6 animate-in fade-in duration-150 motion-reduce:animate-none">
                        <EfficiencySamplingPanelLazy />
                        <DcsProdFlagsPanelLazy />
                        <RemoteTaskDeveloperPanelLazy />
                      </div>
                    </Suspense>
                  )}

                  {(devAnchor === 'all' || devAnchor === 'workbench') && (
                    <Suspense fallback={<SettingsSectionLoading label={t('loading.section')} variant="generic" />}>
                      <div className="space-y-6 animate-in fade-in duration-150 motion-reduce:animate-none">
                        <AgentDevWorkbenchPanelLazy />
                        <ContextControlPlanePanelLazy />
                      </div>
                    </Suspense>
                  )}

                  {(devAnchor === 'all' || devAnchor === 'cliDiagnostics') && (
                    <div className="space-y-6">
                      {showCliTools && (
                        <SettingsSection
                          title={t('developer.cli')}
                          description={t('developer.cliDesc')}
                        >
                          <SettingsStackRow>
                            <div className="space-y-2.5">
                              {isWindows && (
                                <p className="text-xs text-muted-foreground">
                                  {t('developer.cliPowershell')}
                                </p>
                              )}
                              <div className="flex flex-wrap items-center gap-2">
                                <Input
                                  readOnly
                                  value={openclawCliCommand}
                                  placeholder={openclawCliError || t('developer.cmdUnavailable')}
                                  className="h-8 min-w-[200px] flex-1 rounded-lg border-[var(--sp-hairline)] bg-[var(--sp-fill-3)] font-mono text-[13px]"
                                />
                                <SettingsButton
                                  onClick={handleCopyCliCommand}
                                  disabled={!openclawCliCommand}
                                >
                                  <Copy className="h-3.5 w-3.5" />
                                  {t('common:actions.copy')}
                                </SettingsButton>
                              </div>
                            </div>
                          </SettingsStackRow>
                        </SettingsSection>
                      )}

                      <SettingsSection
                        title={t('developer.doctor')}
                        description={t('developer.doctorDesc')}
                        action={(
                          <div className="sp-row-cluster">
                            <SettingsButton
                              onClick={() => void handleRunOpenClawDoctor('diagnose')}
                              disabled={doctorRunningMode !== null}
                            >
                              <RefreshCw className={cn('h-3.5 w-3.5', doctorRunningMode === 'diagnose' && 'animate-spin')} />
                              {doctorRunningMode === 'diagnose' ? t('common:status.running') : t('developer.runDoctor')}
                            </SettingsButton>
                            <SettingsButton
                              onClick={() => void handleRunOpenClawDoctor('fix')}
                              disabled={doctorRunningMode !== null}
                            >
                              <RefreshCw className={cn('h-3.5 w-3.5', doctorRunningMode === 'fix' && 'animate-spin')} />
                              {doctorRunningMode === 'fix' ? t('common:status.running') : t('developer.runDoctorFix')}
                            </SettingsButton>
                            <SettingsButton
                              onClick={handleCopyDoctorOutput}
                              disabled={!doctorResult}
                            >
                              <Copy className="h-3.5 w-3.5" />
                              {t('common:actions.copy')}
                            </SettingsButton>
                          </div>
                        )}
                      >
                        {doctorResult ? (
                          <SettingsStackRow>
                            <div className="space-y-3">
                              <div className="flex flex-wrap items-center gap-2 text-xs">
                                <span className={cn('sp-state-pill', doctorResult.success ? 'is-ok' : 'is-bad')}>
                                  <span className="sp-state-dot" />
                                  {doctorResult.mode === 'fix'
                                    ? (doctorResult.success ? t('developer.doctorFixOk') : t('developer.doctorFixIssue'))
                                    : (doctorResult.success ? t('developer.doctorOk') : t('developer.doctorIssue'))}
                                </span>
                                <Badge variant="outline" className="rounded-full px-2.5 py-0.5">
                                  {t('developer.doctorExitCode')}: {doctorResult.exitCode ?? 'null'}
                                </Badge>
                                <Badge variant="outline" className="rounded-full px-2.5 py-0.5">
                                  {t('developer.doctorDuration')}: {Math.round(doctorResult.durationMs)}ms
                                </Badge>
                              </div>
                              <div className="space-y-1 font-mono text-xs text-muted-foreground break-all">
                                <p>{t('developer.doctorCommand')}: {doctorResult.command}</p>
                                <p>{t('developer.doctorWorkingDir')}: {doctorResult.cwd || '-'}</p>
                                {doctorResult.error && <p className="text-red-700 dark:text-red-300">{t('developer.doctorError')}: {doctorResult.error}</p>}
                              </div>
                              <div className="grid gap-3 md:grid-cols-2">
                                <div className="space-y-1.5">
                                  <p className="text-xs font-medium text-foreground/80">{t('developer.doctorStdout')}</p>
                                  <pre className="sp-log-pre max-h-72 break-words">
                                    {doctorResult.stdout.trim() || t('developer.doctorOutputEmpty')}
                                  </pre>
                                </div>
                                <div className="space-y-1.5">
                                  <p className="text-xs font-medium text-foreground/80">{t('developer.doctorStderr')}</p>
                                  <pre className="sp-log-pre max-h-72 break-words">
                                    {doctorResult.stderr.trim() || t('developer.doctorOutputEmpty')}
                                  </pre>
                                </div>
                              </div>
                            </div>
                          </SettingsStackRow>
                        ) : (
                          <SettingsRow
                            title={t('developer.doctor')}
                            description={t('developer.doctorOutputEmpty')}
                          />
                        )}
                      </SettingsSection>

                      <SettingsSection title={t('developer.telemetryViewer')}>
                        <SettingsRow
                          title={t('developer.telemetryViewer')}
                          description={t('developer.telemetryViewerDesc')}
                          control={(
                            <SettingsButton
                              onClick={() => setShowTelemetryViewer((prev) => !prev)}
                            >
                              {showTelemetryViewer
                                ? t('common:actions.hide')
                                : t('common:actions.show')}
                            </SettingsButton>
                          )}
                        />

                        {showTelemetryViewer && (
                          <SettingsStackRow>
                            <div className="space-y-3">
                              <div className="flex flex-wrap items-center gap-2">
                                <Badge variant="secondary" className="rounded-full px-2.5 py-0.5">{t('developer.telemetryTotal')}: {telemetryStats.total}</Badge>
                                <Badge variant={telemetryStats.errorCount > 0 ? 'destructive' : 'secondary'} className="rounded-full px-2.5 py-0.5">
                                  {t('developer.telemetryErrors')}: {telemetryStats.errorCount}
                                </Badge>
                                <Badge variant={telemetryStats.slowCount > 0 ? 'secondary' : 'outline'} className="rounded-full px-2.5 py-0.5">
                                  {t('developer.telemetrySlow')}: {telemetryStats.slowCount}
                                </Badge>
                                <div className="ml-auto flex gap-2">
                                  <SettingsButton onClick={handleCopyTelemetry}>
                                    <Copy className="h-3.5 w-3.5" />
                                    {t('common:actions.copy')}
                                  </SettingsButton>
                                  <SettingsButton onClick={handleClearTelemetry}>
                                    {t('common:actions.clear')}
                                  </SettingsButton>
                                </div>
                              </div>

                              <div className="max-h-80 overflow-auto rounded-[var(--radius-lg)] border border-[var(--sp-hairline)] bg-[var(--sp-fill-3)]">
                                {telemetryByEvent.length > 0 && (
                                  <div className="border-b border-[var(--sp-hairline)] p-3">
                                    <p className="mb-2.5 text-xs font-medium text-muted-foreground">
                                      {t('developer.telemetryAggregated')}
                                    </p>
                                    <div className="space-y-1.5 text-xs">
                                      {telemetryByEvent.map((item) => (
                                        <div
                                          key={item.event}
                                          className="grid grid-cols-[minmax(0,1.6fr)_0.7fr_0.9fr_0.8fr_1fr] gap-2 rounded-lg border border-[var(--sp-hairline)] bg-[var(--sp-card-bg)] px-3 py-1.5"
                                        >
                                          <span className="truncate font-medium" title={item.event}>{item.event}</span>
                                          <span className="text-muted-foreground">n={item.count}</span>
                                          <span className="text-muted-foreground">
                                            avg={item.timedCount > 0 ? Math.round(item.totalDuration / item.timedCount) : 0}ms
                                          </span>
                                          <span className="text-muted-foreground">slow={item.slowCount}</span>
                                          <span className="text-muted-foreground">err={item.errorCount}</span>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                )}
                                <div className="space-y-2 p-3 font-mono text-xs">
                                  {telemetryEntries.length === 0 ? (
                                    <div className="py-4 text-center text-muted-foreground">{t('developer.telemetryEmpty')}</div>
                                  ) : (
                                    telemetryEntries
                                      .slice()
                                      .reverse()
                                      .map((entry) => (
                                        <div key={entry.id} className="rounded-lg border border-[var(--sp-hairline)] bg-[var(--sp-card-bg)] p-3">
                                          <div className="mb-1.5 flex items-center justify-between gap-3">
                                            <span className="font-semibold text-foreground">{entry.event}</span>
                                            <span className="text-tiny text-muted-foreground">{entry.ts}</span>
                                          </div>
                                          <pre className="overflow-x-auto whitespace-pre-wrap text-tiny text-muted-foreground">
                                            {JSON.stringify({ count: entry.count, ...entry.payload }, null, 2)}
                                          </pre>
                                        </div>
                                      ))
                                  )}
                                </div>
                              </div>
                            </div>
                          </SettingsStackRow>
                        )}
                      </SettingsSection>
                    </div>
                  )}
                </>
              )}
            </div>
          )}


          {currentSection === 'general' && (
            <SettingsSection title={t('about.title')}>
              <SettingsRow
                title={t('about.appName')}
                description={t('about.tagline')}
                control={(
                  <span className="sp-row-value">{t('about.version', { version: currentVersion })}</span>
                )}
              />
              <SettingsRow
                title={t('about.basedOn')}
                control={(
                  <div className="sp-row-links">
                    <SettingsInlineLink onClick={() => void hostApi.shell.openExternal('https://claw-x.com')}>
                      {t('about.docs')}
                    </SettingsInlineLink>
                    <SettingsInlineLink onClick={() => void hostApi.shell.openExternal('https://github.com/ValueCell-ai/Verse-Claw')}>
                      {t('about.github')}
                    </SettingsInlineLink>
                    <SettingsInlineLink onClick={() => void hostApi.shell.openExternal('https://docs.openclaw.ai/')}>
                      {t('about.faq')}
                    </SettingsInlineLink>
                  </div>
                )}
              />
            </SettingsSection>
          )}

        </div>
  );
}

export default Settings;
