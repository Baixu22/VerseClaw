/**
 * Global image generation settings (agents.defaults.imageGenerationModel).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Eye, EyeOff, Loader2, Play, RefreshCw, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { toastUserError } from '@/lib/user-error';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  SettingsButton,
  SettingsRow,
  SettingsSection,
  SettingsStackRow,
} from '@/components/settings/primitives';
import {
  clearImageGenerationSettings,
  fetchImageGenerationSettings,
  runImageGenerationTest,
  saveImageGenerationSettings,
  type ImageGenerationSettingsSnapshot,
} from '@/lib/image-generation';
import { cn } from '@/lib/utils';

const inputClasses =
  'h-8 rounded-[10px] font-mono text-[12.5px] bg-[var(--sp-fill-3)] border-[0.667px] border-[var(--sp-hairline)] focus-visible:ring-1 focus-visible:ring-[var(--sp-focus-ring)] focus-visible:border-[var(--sp-focus-ring)] shadow-none transition-colors text-foreground placeholder:text-muted-foreground/70';

function extractTestOutputPath(result: unknown): string | null {
  if (!result || typeof result !== 'object') return null;
  const outputs = (result as { outputs?: unknown }).outputs;
  if (!Array.isArray(outputs) || outputs.length === 0) return null;
  const first = outputs[0];
  if (!first || typeof first !== 'object') return null;
  const pathValue = (first as { path?: unknown }).path;
  return typeof pathValue === 'string' && pathValue.trim() ? pathValue.trim() : null;
}

export function ImageGenerationSettings() {
  const { t } = useTranslation(['dashboard', 'settings', 'common']);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [testing, setTesting] = useState(false);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<ImageGenerationSettingsSnapshot | null>(null);

  const [timeoutMs, setTimeoutMs] = useState('180000');
  const [relayBaseUrl, setRelayBaseUrl] = useState('');
  const [relayModel, setRelayModel] = useState('gpt-image-2');
  const [relayApiKey, setRelayApiKey] = useState('');
  const [showRelayApiKey, setShowRelayApiKey] = useState(false);
  const [testAgentId, setTestAgentId] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const settings = await fetchImageGenerationSettings();
      setSnapshot(settings);
      setTimeoutMs(settings?.config?.timeoutMs ? String(settings.config.timeoutMs) : '180000');
      setRelayBaseUrl(settings?.openAiRelay?.baseUrl ?? '');
      setRelayModel(settings?.openAiRelay?.model || 'gpt-image-2');
      setRelayApiKey('');
      setShowRelayApiKey(false);
      setTestAgentId(settings?.defaultAgentId ?? '');
    } catch (error) {
      toastUserError(error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const dirty = useMemo(() => {
    if (!snapshot) return false;
    const timeoutParsed = timeoutMs.trim() ? Number.parseInt(timeoutMs, 10) : null;
    const savedTimeout = snapshot?.config?.timeoutMs ?? null;
    return (
      timeoutParsed !== savedTimeout
      || relayBaseUrl.trim() !== (snapshot?.openAiRelay?.baseUrl ?? '').trim()
      || relayModel.trim() !== (snapshot?.openAiRelay?.model ?? '').trim()
      || relayApiKey.trim().length > 0
    );
  }, [snapshot, timeoutMs, relayBaseUrl, relayModel, relayApiKey]);

  const hasConfiguredRelay = useMemo(() => {
    if (!snapshot) return false;
    return Boolean(
      snapshot?.openAiRelay?.enabled
      || snapshot?.openAiRelay?.baseUrl?.trim()
      || snapshot?.config?.primary?.trim(),
    );
  }, [snapshot]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const timeoutParsed = timeoutMs.trim() ? Number.parseInt(timeoutMs, 10) : null;
      if (timeoutParsed !== null && (!Number.isFinite(timeoutParsed) || timeoutParsed <= 0)) {
        throw new Error(t('imageGeneration.errors.invalidTimeout'));
      }
      if (!relayBaseUrl.trim()) {
        throw new Error(t('imageGeneration.errors.relayBaseUrlRequired'));
      }
      if (!relayModel.trim()) {
        throw new Error(t('imageGeneration.errors.relayModelRequired'));
      }
      if (relayModel.includes('/')) {
        throw new Error(t('imageGeneration.errors.relayModelInvalid'));
      }
      const existingRelayKeyUsable = snapshot?.openAiRelay?.apiKeyConfigured
        && snapshot.openAiRelay.providerKey !== 'openai';
      if (!relayApiKey.trim() && !existingRelayKeyUsable) {
        throw new Error(t('imageGeneration.errors.relayApiKeyRequired'));
      }
      const next = await saveImageGenerationSettings({
        timeoutMs: timeoutParsed,
        openAiRelayEnabled: true,
        openAiRelayBaseUrl: relayBaseUrl.trim(),
        openAiRelayModel: relayModel.trim(),
        openAiRelayApiKey: relayApiKey.trim() || undefined,
      });
      setSnapshot(next);
      setRelayBaseUrl(next?.openAiRelay?.baseUrl ?? '');
      setRelayModel(next?.openAiRelay?.model || 'gpt-image-2');
      setRelayApiKey('');
      setShowRelayApiKey(false);
      toast.success(t('imageGeneration.toast.saved'));
    } catch (error) {
      toastUserError(error);
    } finally {
      setSaving(false);
    }
  };

  const handleClear = async () => {
    setClearing(true);
    try {
      const next = await clearImageGenerationSettings();
      setSnapshot(next);
      setRelayBaseUrl('');
      setRelayModel('gpt-image-2');
      setRelayApiKey('');
      setShowRelayApiKey(false);
      setClearConfirmOpen(false);
      toast.success(t('imageGeneration.toast.cleared'));
    } catch (error) {
      toastUserError(error);
    } finally {
      setClearing(false);
    }
  };

  const handleTest = async () => {
    if (dirty) {
      toast.message(t('imageGeneration.toast.saveBeforeTest'));
      return;
    }
    if (!hasConfiguredRelay) {
      return;
    }
    setTesting(true);
    try {
      const result = await runImageGenerationTest({
        agentId: testAgentId || snapshot?.defaultAgentId,
        prompt: t('imageGeneration.testPrompt'),
      });
      if (result.success) {
        const outputPath = extractTestOutputPath(result.result);
        if (outputPath) {
          toast.success(t('imageGeneration.toast.testSuccessWithPath', {
            ms: Math.round(result.durationMs),
            path: outputPath,
          }));
        } else {
          toast.success(t('imageGeneration.toast.testSuccess', { ms: Math.round(result.durationMs) }));
        }
      } else {
        toastUserError(new Error(result.error || result.stderr || ''), { fallback: t('imageGeneration.toast.testFailed') });
      }
    } catch (error) {
      toastUserError(error, { fallback: t('imageGeneration.toast.testFailed') });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div data-testid="image-generation-settings">
      {loading ? (
        <SettingsSection
          title={<span data-testid="image-generation-settings-title">{t('imageGeneration.openAiRelay.title')}</span>}
          description={t('imageGeneration.openAiRelay.description')}
        >
          <SettingsStackRow>
            <div className="flex items-center justify-center py-8 text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          </SettingsStackRow>
        </SettingsSection>
      ) : (
        <>
          <SettingsSection
            title={<span data-testid="image-generation-settings-title">{t('imageGeneration.openAiRelay.title')}</span>}
            description={t('imageGeneration.openAiRelay.description')}
            action={(
              <div className="sp-row-cluster">
                {snapshot?.openAiRelay?.apiKeyConfigured ? (
                  <span className="sp-state-pill is-ok">
                    <span className="sp-state-dot" />
                    {t('settings:aiProviders.card.configured')}
                  </span>
                ) : null}
                <SettingsButton
                  ariaLabel={t('common:actions.refresh')}
                  onClick={() => void load()}
                  disabled={loading}
                  testId="image-generation-refresh"
                >
                  <RefreshCw className={cn(loading && 'animate-spin')} />
                  {t('common:actions.refresh')}
                </SettingsButton>
              </div>
            )}
          >
            <div data-testid="image-generation-openai-relay">
              <SettingsRow
                title={t('imageGeneration.openAiRelay.baseUrl')}
                description={t('imageGeneration.openAiRelay.baseUrlHint')}
                control={(
                  <Input
                    id="image-gen-relay-base-url"
                    value={relayBaseUrl}
                    onChange={(e) => setRelayBaseUrl(e.target.value)}
                    placeholder="https://api.example.com/v1"
                    className={cn(inputClasses, 'w-[260px] max-w-full')}
                    data-testid="image-generation-relay-base-url"
                  />
                )}
              />
              <SettingsRow
                title={t('imageGeneration.openAiRelay.model')}
                description={t('imageGeneration.openAiRelay.modelHint')}
                control={(
                  <Input
                    id="image-gen-relay-model"
                    value={relayModel}
                    onChange={(e) => setRelayModel(e.target.value)}
                    placeholder="gpt-image-2"
                    className={cn(inputClasses, 'w-[260px] max-w-full')}
                    data-testid="image-generation-relay-model"
                  />
                )}
              />
              <SettingsStackRow
                title={snapshot?.openAiRelay?.apiKeyConfigured
                  ? t('settings:aiProviders.dialog.replaceApiKey')
                  : t('imageGeneration.openAiRelay.apiKey')}
                description={(
                  <>
                    <span data-testid="image-generation-api-key-status">
                      {snapshot?.openAiRelay?.apiKeyConfigured
                        ? t('settings:aiProviders.dialog.apiKeyConfigured')
                        : t('settings:aiProviders.dialog.apiKeyMissing')}
                    </span>
                    <span className="sp-row-note" data-testid="image-generation-api-key-help">
                      {t('settings:aiProviders.dialog.apiKeyStored')}
                    </span>
                  </>
                )}
              >
                <div className="relative max-w-md">
                  <Input
                    id="image-gen-relay-api-key"
                    type={showRelayApiKey ? 'text' : 'password'}
                    value={relayApiKey}
                    onChange={(e) => setRelayApiKey(e.target.value)}
                    placeholder={
                      snapshot?.openAiRelay?.apiKeyConfigured && snapshot.openAiRelay.providerKey !== 'openai'
                        ? t('settings:aiProviders.dialog.replaceApiKeyHelp')
                        : t('imageGeneration.openAiRelay.apiKeyPlaceholder')
                    }
                    className={cn(inputClasses, 'pr-9')}
                    autoComplete="off"
                    data-testid="image-generation-relay-api-key"
                  />
                  <button
                    type="button"
                    onClick={() => setShowRelayApiKey((value) => !value)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  >
                    {showRelayApiKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </SettingsStackRow>
            </div>

            <SettingsRow
              title={t('imageGeneration.timeout')}
              control={(
                <Input
                  id="image-gen-timeout"
                  type="number"
                  min={1000}
                  step={1000}
                  value={timeoutMs}
                  onChange={(e) => setTimeoutMs(e.target.value)}
                  className={cn(inputClasses, 'w-[140px] text-right tabular-nums')}
                  data-testid="image-generation-timeout"
                />
              )}
            />

            <SettingsRow
              title={t('imageGeneration.testAgent')}
              control={(
                <div className="sp-row-cluster">
                  <Select
                    value={testAgentId || '__placeholder__'}
                    onValueChange={(value) => {
                      if (value === '__placeholder__') return;
                      setTestAgentId(value);
                    }}
                  >
                    <SelectTrigger
                      id="image-gen-test-agent"
                      className="sp-select-btn h-7 w-auto min-w-[130px] gap-1"
                      data-testid="image-generation-test-agent"
                    >
                      <SelectValue placeholder={t('imageGeneration.testAgent')} />
                    </SelectTrigger>
                    <SelectContent>
                      {(snapshot?.agents ?? []).map((agent) => (
                        <SelectItem key={agent.id} value={agent.id}>
                          {agent.name}
                          {agent.isDefault ? ` (${t('imageGeneration.defaultAgent')})` : ''}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <SettingsButton
                    onClick={() => void handleTest()}
                    disabled={testing || !hasConfiguredRelay || dirty}
                    testId="image-generation-test-button"
                  >
                    {testing ? <Loader2 className="animate-spin" /> : <Play />}
                    {testing ? t('imageGeneration.testing') : t('imageGeneration.testButton')}
                  </SettingsButton>
                  <SettingsButton
                    variant="danger"
                    onClick={() => setClearConfirmOpen(true)}
                    disabled={clearing || !hasConfiguredRelay}
                    testId="image-generation-clear"
                  >
                    {clearing ? <Loader2 className="animate-spin" /> : <Trash2 />}
                    {clearing ? t('imageGeneration.clearing') : t('imageGeneration.clear')}
                  </SettingsButton>
                  <SettingsButton
                    variant="primary"
                    onClick={() => void handleSave()}
                    disabled={saving || !dirty}
                    testId="image-generation-save"
                  >
                    {saving ? <Loader2 className="animate-spin" /> : null}
                    {saving ? t('imageGeneration.saving') : t('imageGeneration.save')}
                  </SettingsButton>
                </div>
              )}
            />
          </SettingsSection>

          <SettingsSection
            title={t('imageGeneration.agentAuthTitle')}
            description={t('imageGeneration.agentAuthDesc')}
          >
            <SettingsStackRow>
              <div className="overflow-hidden rounded-[12.5px] border border-[var(--sp-hairline)]">
                <table className="w-full text-[13px]" data-testid="image-generation-agent-auth-table">
                  <thead>
                    <tr className="border-b border-[var(--sp-hairline)] bg-[var(--sp-fill-3)] text-left text-xs text-muted-foreground">
                      <th className="px-3.5 py-2 font-medium">{t('imageGeneration.agentColumn')}</th>
                      <th className="px-3.5 py-2 font-medium">{t('imageGeneration.authColumn')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(snapshot?.agents ?? []).map((agent) => (
                      <tr
                        key={agent.id}
                        className="border-b border-[var(--sp-hairline)] last:border-0"
                        data-testid={`image-generation-agent-row-${agent.id}`}
                      >
                        <td className="px-3.5 py-2.5">
                          <span className="font-medium text-foreground">{agent.name}</span>
                          {agent.isDefault ? (
                            <Badge variant="outline" className="ml-2 rounded-full text-2xs">
                              {t('imageGeneration.defaultAgent')}
                            </Badge>
                          ) : null}
                          <span className="mt-0.5 block font-mono text-tiny text-muted-foreground">{agent.id}</span>
                        </td>
                        <td className="px-3.5 py-2.5">
                          {agent.provider ? (
                            agent.configured ? (
                              <span className="sp-state-pill is-ok">
                                <span className="sp-state-dot" />
                                {t('imageGeneration.authConfigured')}
                              </span>
                            ) : (
                              <span className="sp-state-pill is-bad">
                                <span className="sp-state-dot" />
                                {t('imageGeneration.authMissing')}
                              </span>
                            )
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </SettingsStackRow>
          </SettingsSection>
        </>
      )}

      <ConfirmDialog
        open={clearConfirmOpen}
        title={t('imageGeneration.clearConfirmTitle')}
        message={t('imageGeneration.clearConfirmMessage')}
        confirmLabel={t('imageGeneration.clearConfirmAction')}
        cancelLabel={t('common:actions.cancel')}
        variant="destructive"
        onConfirm={handleClear}
        onCancel={() => setClearConfirmOpen(false)}
      />
    </div>
  );
}
