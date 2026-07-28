<script setup lang="ts">
import { onMounted, ref, shallowRef } from 'vue';
import { browser } from 'wxt/browser';
import { isNanoGptEndpoint, providerOriginPattern, type ProviderModel } from '../../src/provider/client';
import type { ContextProfile } from '../../src/provider/context-profile';
import type { BackupSummary, DiagnosticRecord } from '../../src/retention/service';
import type { UserPreset } from '../../src/presets';

const baseUrl = ref('https://nano-gpt.com/api/v1');
const apiKey = ref('');
const model = ref('');
const contextLimit = ref(128000);
const contextProfile = ref<ContextProfile>('1m');
const maxOutputTokens = ref<number>();
const selectedPricing = shallowRef<ProviderModel['pricing']>();
const message = ref('');
const restoring = ref<HTMLInputElement>();
const acknowledged = ref(false);
const models = shallowRef<ProviderModel[]>([]);
const diagnostics = shallowRef<DiagnosticRecord[]>([]);
const catalogVerified = ref(false);
const providerConfigured = ref(false);
const showAiChargeConfirmations = ref(true);
type SourceState = { granted: boolean; enabled: boolean; active: boolean };
const ao3Access = ref<SourceState>({ granted: true, enabled: true, active: false });
const fanFictionAccess = ref<SourceState>({ granted: false, enabled: false, active: false });
const activeMenu = ref<'sources' | 'settings'>('settings');
const storyStorage = shallowRef<{ totalBytes: number; works: Array<{ workId: string; bytes: number; chapters: number }> }>({ totalBytes: 0, works: [] });

onMounted(async () => {
  const [preferences, retainedDiagnostics, storage, savedProfile, ao3SourceAccess, fanFictionSourceAccess] = await Promise.all([
    browser.runtime.sendMessage({ type: 'get-preferences' }) as Promise<{ onboarded: boolean; aiChargeConfirmationSuppressed?: boolean }>,
    browser.runtime.sendMessage({ type: 'get-diagnostics' }) as Promise<DiagnosticRecord[]>,
    browser.runtime.sendMessage({ type: 'get-story-storage' }) as Promise<typeof storyStorage.value>,
    browser.runtime.sendMessage({ type: 'get-provider-context-profile' }) as Promise<{ configured: boolean; contextProfile: ContextProfile }>,
    browser.runtime.sendMessage({ type: 'get-source-access', sourceId: 'ao3' }) as Promise<Partial<SourceState>>,
    browser.runtime.sendMessage({ type: 'get-source-access', sourceId: 'fanfiction-net' }) as Promise<Partial<SourceState>>
  ]);
  acknowledged.value = preferences.onboarded;
  showAiChargeConfirmations.value = preferences.aiChargeConfirmationSuppressed !== true;
  diagnostics.value = retainedDiagnostics;
  storyStorage.value = storage && Array.isArray(storage.works)
    ? storage
    : { totalBytes: 0, works: [] };
  providerConfigured.value = savedProfile?.configured === true;
  ao3Access.value = {
    granted: true,
    enabled: ao3SourceAccess?.enabled !== false,
    active: ao3SourceAccess?.active === true
  };
  fanFictionAccess.value = {
    granted: fanFictionSourceAccess?.granted === true,
    enabled: fanFictionSourceAccess?.enabled === true,
    active: fanFictionSourceAccess?.active === true
  };
  if (savedProfile?.contextProfile) contextProfile.value = savedProfile.contextProfile;
});

async function enableFanFictionNet(): Promise<void> {
  try {
    const permission = { origins: ['https://www.fanfiction.net/*'] };
    const granted = await browser.permissions.request(permission);
    if (!granted) {
      fanFictionAccess.value = { granted: false, enabled: false, active: false };
      message.value = 'FanFiction.net access was not granted.';
      return;
    }
    await browser.runtime.sendMessage({ type: 'enable-source-access', sourceId: 'fanfiction-net' });
    fanFictionAccess.value = await readSourceState('fanfiction-net');
    message.value = fanFictionAccess.value.enabled
      ? 'FanFiction.net enabled.'
      : 'FanFiction.net could not be enabled.';
  } catch (error) {
    fanFictionAccess.value = await readSourceState('fanfiction-net').catch(() => fanFictionAccess.value);
    message.value = error instanceof Error ? error.message : 'FanFiction.net could not be enabled.';
  }
}

async function revokeFanFictionNet(): Promise<void> {
  if (fanFictionAccess.value.active && !confirm('Stop the active FanFiction.net request and revoke access? Accepted versions and resumable state will remain.')) return;
  await browser.runtime.sendMessage({ type: 'revoke-source-access', sourceId: 'fanfiction-net' });
  fanFictionAccess.value = { granted: false, enabled: false, active: false };
  message.value = 'Source access was removed. Turn it back on to continue.';
}

async function enableAo3(): Promise<void> {
  await browser.runtime.sendMessage({ type: 'enable-source-access', sourceId: 'ao3' });
  ao3Access.value = await readSourceState('ao3');
  message.value = 'Archive of Our Own enabled.';
}

async function disableAo3(): Promise<void> {
  if (ao3Access.value.active && !confirm('Stop the active Archive of Our Own request and disable this Source? Accepted versions and resumable state will remain.')) return;
  await browser.runtime.sendMessage({ type: 'revoke-source-access', sourceId: 'ao3' });
  ao3Access.value = { granted: true, enabled: false, active: false };
  message.value = 'Archive of Our Own disabled.';
}

async function readSourceState(sourceId: 'ao3' | 'fanfiction-net'): Promise<SourceState> {
  const state = await browser.runtime.sendMessage({ type: 'get-source-access', sourceId }) as Partial<SourceState>;
  return {
    granted: sourceId === 'ao3' || state?.granted === true,
    enabled: state?.enabled === true,
    active: state?.active === true
  };
}

async function saveContextProfile(): Promise<void> {
  if (!providerConfigured.value) return;
  try {
    await browser.runtime.sendMessage({ type: 'set-provider-context-profile', contextProfile: contextProfile.value });
    message.value = 'Context profile saved.';
  } catch (error) { message.value = error instanceof Error ? error.message : 'Could not save the Context profile.'; }
}

async function setAiChargeConfirmations(): Promise<void> {
  await browser.runtime.sendMessage({
    type: 'set-ai-charge-confirmation-suppressed',
    suppressed: !showAiChargeConfirmations.value
  });
  message.value = showAiChargeConfirmations.value
    ? 'AI charge confirmations restored.'
    : 'AI charge confirmations hidden. AI operations still require an explicit button click.';
}

async function deleteStoryWork(workId: string): Promise<void> {
  if (!confirm(`Delete all retained transformed chapters for AO3 work ${workId}?`)) return;
  await browser.runtime.sendMessage({ type: 'delete-story-work', workId });
  storyStorage.value = {
    totalBytes: storyStorage.value.totalBytes - (storyStorage.value.works.find((work) => work.workId === workId)?.bytes ?? 0),
    works: storyStorage.value.works.filter((work) => work.workId !== workId)
  };
  message.value = `Deleted retained story data for work ${workId}.`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function provider() {
  return {
    baseUrl: baseUrl.value.trim(), apiKey: apiKey.value, model: model.value.trim(), contextLimit: Number(contextLimit.value),
    contextProfile: contextProfile.value,
    providerName: isNanoGptEndpoint(baseUrl.value.trim()) ? 'NanoGPT' : 'Custom OpenAI-compatible provider',
    maxOutputTokens: maxOutputTokens.value,
    pricing: selectedPricing.value
  };
}

async function saveProvider(): Promise<void> {
  message.value = 'Saving provider settings locally…';
  try {
    await requestProviderPermission();
    await browser.runtime.sendMessage({ type: 'save-provider', provider: provider() });
    providerConfigured.value = true;
    message.value = 'Provider settings saved locally. No connection test was made.';
  } catch (error) { message.value = error instanceof Error ? error.message : 'Provider settings could not be saved.'; }
}

async function testProvider(): Promise<void> {
  message.value = 'Testing connection… this may incur a small provider charge.';
  try {
    await requestProviderPermission();
    await browser.runtime.sendMessage({ type: 'test-provider', provider: provider() });
    message.value = 'Connection successful. Provider settings were not saved.';
  } catch (error) { message.value = error instanceof Error ? error.message : 'Connection failed.'; }
}

async function requestProviderPermission(): Promise<void> {
  const origin = providerOriginPattern(baseUrl.value.trim());
  const granted = await browser.permissions.request({ origins: [origin] });
  if (!granted && !(await browser.permissions.contains({ origins: [origin] }))) {
    throw new Error('Provider origin permission was not granted.');
  }
}

async function loadModels(): Promise<void> {
  message.value = 'Loading models…';
  try {
    models.value = await browser.runtime.sendMessage({ type: 'list-models', provider: provider() }) as ProviderModel[];
    message.value = `Loaded ${models.value.length} models.`;
  } catch (error) { message.value = error instanceof Error ? error.message : 'Could not load models.'; }
}

function selectModel(): void {
  const selected = models.value.find((candidate) => candidate.id === model.value);
  catalogVerified.value = Boolean(selected && isNanoGptEndpoint(baseUrl.value.trim()));
  if (selected?.contextLimit) contextLimit.value = selected.contextLimit;
  maxOutputTokens.value = selected?.maxOutputTokens;
  selectedPricing.value = selected?.pricing;
}

function editModel(): void {
  catalogVerified.value = false;
  maxOutputTokens.value = undefined;
  selectedPricing.value = undefined;
}

function editBaseUrl(): void {
  catalogVerified.value = false;
  models.value = [];
  maxOutputTokens.value = undefined;
  selectedPricing.value = undefined;
}

async function acknowledge(): Promise<void> {
  await browser.runtime.sendMessage({ type: 'acknowledge-onboarding' });
  acknowledged.value = true;
  activeMenu.value = 'sources';
}

async function exportBackup(): Promise<void> {
  const raw = await browser.runtime.sendMessage({ type: 'export-backup' }) as ArrayBuffer;
  const anchor = document.createElement('a');
  anchor.href = URL.createObjectURL(new Blob([raw], { type: 'application/zip' }));
  anchor.download = 'canonshifter-backup.canonshifter';
  anchor.click();
  URL.revokeObjectURL(anchor.href);
}

async function importBackup(event: Event): Promise<void> {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file) return;
  try {
    const raw = file.name.toLowerCase().endsWith('.json') ? await file.text() : await file.arrayBuffer();
    const [summary, currentPresets] = await Promise.all([
      browser.runtime.sendMessage({ type: 'inspect-backup', raw }) as Promise<BackupSummary>,
      browser.runtime.sendMessage({ type: 'list-user-presets' }) as Promise<UserPreset[]>
    ]);
    const warning = summary.version < 3 && currentPresets.length
      ? `\n\nThis older backup contains no User presets and will remove your ${currentPresets.length} current User preset${currentPresets.length === 1 ? '' : 's'}.`
      : '';
    const confirmed = confirm([
      `Schema V${summary.version} · ${summary.transformations} transformations · ${summary.userPresets} User presets`,
      '',
      'Restore will replace all current non-credential CanonShifter data.',
      warning,
      '',
      'Choose OK to Restore and replace.'
    ].join('\n'));
    if (!confirmed) return;
    await browser.runtime.sendMessage({ type: 'restore-backup', raw });
    message.value = 'Backup restored.';
  } catch (error) {
    message.value = error instanceof Error ? error.message : 'Restore failed.';
  } finally {
    if (restoring.value) restoring.value.value = '';
  }
}

async function clearData(): Promise<void> {
  if (!confirm('Delete all CanonShifter data, including the saved provider credential?')) return;
  try {
    await browser.runtime.sendMessage({ type: 'clear-data' });
    apiKey.value = '';
    message.value = 'All CanonShifter data was deleted.';
  } catch (error) {
    message.value = error instanceof Error ? error.message : 'Data deletion failed.';
  }
}

async function clearApiKey(): Promise<void> {
  await browser.runtime.sendMessage({ type: 'clear-provider-credential' });
  apiKey.value = '';
  message.value = 'Provider credential cleared. Other settings and transformations were kept.';
}

async function copyDiagnostics(): Promise<void> {
  diagnostics.value = await browser.runtime.sendMessage({ type: 'get-diagnostics' }) as DiagnosticRecord[];
  await navigator.clipboard.writeText(JSON.stringify(diagnostics.value, null, 2));
  message.value = 'Redacted diagnostic report copied.';
}
</script>

<template>
  <main>
    <h1>CanonShifter settings</h1>
    <p>Story text is sent directly to your configured provider only after you choose Generate. For multi-chapter continuity, this can include selected chapters and causal prior chapters. Provider charges and retention policies apply.</p>
    <p>CanonShifter stores credentials and settings locally, requests larger local extension storage for work-sized chapter results and resumable planning artifacts, does not synchronize credentials, and sends no telemetry. Extension storage is not a dedicated secrets vault.</p>
    <button v-if="!acknowledged" @click="acknowledge">I understand</button>
    <template v-if="acknowledged">
      <nav aria-label="Settings menus">
        <button data-testid="sources-menu" :aria-current="activeMenu === 'sources' ? 'page' : undefined" @click="activeMenu = 'sources'">Sources</button>
        <button data-testid="settings-menu" :aria-current="activeMenu === 'settings' ? 'page' : undefined" @click="activeMenu = 'settings'">Provider &amp; data</button>
      </nav>
      <section v-if="activeMenu === 'sources'" aria-labelledby="sources-heading">
        <h2 id="sources-heading">Sources</h2>
        <div class="source-control">
          <div><h3>Archive of Our Own</h3><p>Archive of Our Own · {{ ao3Access.enabled ? 'Enabled' : 'Disabled' }}</p><p>Enabled automatically when CanonShifter is installed.</p></div>
          <button v-if="ao3Access.enabled" data-testid="disable-ao3" @click="disableAo3">Disable AO3</button>
          <button v-else data-testid="enable-ao3" @click="enableAo3">Enable AO3</button>
        </div>
        <div class="source-control">
          <div><h3>FanFiction.net</h3><p>FanFiction.net · {{ fanFictionAccess.enabled ? 'Enabled' : 'Disabled' }}</p><p>Requires permission to read stories on www.fanfiction.net.</p></div>
          <button v-if="fanFictionAccess.enabled" data-testid="disable-fanfiction-net" @click="revokeFanFictionNet">Disable FanFiction.net</button>
          <button v-else data-testid="enable-fanfiction-net-settings" @click="enableFanFictionNet">Enable FanFiction.net</button>
        </div>
        <p role="status" aria-live="polite">{{ message }}</p>
      </section>
      <template v-else>
        <h2>Provider</h2>
        <label>Base URL <input v-model="baseUrl" type="url" required @input="editBaseUrl"></label>
        <label>API key <input v-model="apiKey" type="password" autocomplete="off" placeholder="Required except for a keyless local provider"></label>
        <label>Model <input v-model="model" list="models" required placeholder="Choose a NanoGPT model ID" @input="editModel" @change="selectModel"></label>
        <datalist id="models"><option v-for="candidate in models" :key="candidate.id" :value="candidate.id">{{ candidate.name }}{{ candidate.contextLimit ? ` — ${candidate.contextLimit} context` : '' }}</option></datalist>
        <label>Context limit{{ catalogVerified ? ' (catalog verified)' : '' }} <input v-model.number="contextLimit" data-testid="context-limit" type="number" min="256" required :readonly="catalogVerified"></label>
        <label>Context profile<select v-model="contextProfile" data-testid="context-profile" @change="saveContextProfile"><option value="1m">1M (Default)</option><option value="262k">262k</option><option value="131k">131k</option></select></label>
        <p v-if="isNanoGptEndpoint(baseUrl.trim()) && /mimo-v2\.5/iu.test(model)">MiMo profile: temperature 1, top-p 0.95. Standard routes disable reasoning; a :thinking model remains an explicit thinking opt-in.</p>
        <div class="provider-actions">
          <button data-testid="save-provider" :disabled="!baseUrl || !model" @click="saveProvider">Save</button>
          <button data-testid="test-provider" :disabled="!baseUrl || !model" @click="testProvider">Test connection</button>
        </div>
        <button :disabled="!baseUrl" @click="loadModels">Load available models</button>
        <button data-testid="clear-api-key" @click="clearApiKey">Clear API key</button>
        <label class="checkbox-label"><input v-model="showAiChargeConfirmations" data-testid="show-ai-charge-confirmations" type="checkbox" @change="setAiChargeConfirmations"> Show AI charge confirmations</label>
        <p role="status" aria-live="polite">{{ message }}</p>
        <h2>Data</h2>
        <section aria-labelledby="story-storage-heading"><h3 id="story-storage-heading">Story storage · {{ formatBytes(storyStorage.totalBytes) }}</h3><p v-if="!storyStorage.works.length">No transformed chapter data retained.</p><ul v-else><li v-for="work in storyStorage.works" :key="work.workId"><span>Work {{ work.workId }} · {{ work.chapters }} chapter{{ work.chapters === 1 ? '' : 's' }} · {{ formatBytes(work.bytes) }}</span> <button :data-testid="`delete-story-work-${work.workId}`" @click="deleteStoryWork(work.workId)">Delete work data</button></li></ul></section>
        <button @click="exportBackup">Export credential-free backup</button>
        <label>Restore backup <input ref="restoring" type="file" accept=".canonshifter,application/zip,application/json" @change="importBackup"></label>
        <button @click="clearData">Delete all CanonShifter data</button>
        <button @click="copyDiagnostics">Copy redacted diagnostic report</button>
      </template>
    </template>
    <p v-else role="status">Acknowledge the disclosure above to unlock provider setup and data controls.</p>
  </main>
</template>

<style>
body { margin: 0; font: 16px system-ui; background: #fffaf3; color: #241d18; } main { max-width: 48rem; display: grid; gap: .8rem; padding: 2rem; margin: auto; } nav, .provider-actions { display: flex; gap: .5rem; } nav { border-bottom: 1px solid #c9bdb2; padding-bottom: .65rem; } nav button[aria-current="page"] { background: #3b302a; color: #fff; } label { display: grid; gap: .25rem; } input { padding: .45rem; font: inherit; } .checkbox-label { display: flex; align-items: center; gap: .45rem; width: fit-content; } .checkbox-label input { margin: 0; padding: 0; } button { width: fit-content; padding: .5rem .75rem; font: inherit; cursor: pointer; } p { line-height: 1.5; } section { border: 1px solid #c9bdb2; padding: .8rem; } section h3 { margin-top: 0; } section ul { display: grid; gap: .5rem; padding-left: 1.2rem; } section li { padding-left: .25rem; } .source-control { display: flex; justify-content: space-between; align-items: center; gap: 1rem; padding: .8rem 0; border-top: 1px solid #ddd1c7; } .source-control:first-of-type { border-top: 0; } .source-control h3, .source-control p { margin: .2rem 0; }
</style>
