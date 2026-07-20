import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import type { RuntimeMessage } from '../src/messages';
import { createBrowserStore } from '../src/platform/browser-store';
import { OpenAiCompatibleProvider, providerOriginPattern } from '../src/provider/client';
import { createRetentionService } from '../src/retention/service';
import { buildTransformationRequest, estimateTokens, validateTransformation } from '../src/transformation/service';

const retention = createRetentionService(createBrowserStore());
let active: { controller: AbortController; workId: string } | undefined;

export default defineBackground(() => {
  browser.runtime.onMessage.addListener((message: RuntimeMessage, sender) => handleMessage(message, sender));
  browser.runtime.onInstalled.addListener(({ reason }) => {
    if (reason === 'install') void browser.runtime.openOptionsPage();
  });
});

async function handleMessage(message: RuntimeMessage, sender: { tab?: { id?: number } }): Promise<unknown> {
  switch (message.type) {
    case 'restore': {
      const preferences = await retention.preferences();
      const result = await retention.forSource(message.extraction.workId, message.extraction.fingerprint);
      return { preferences, result };
    }
    case 'get-preferences': return retention.preferences();
    case 'get-diagnostics': return retention.diagnostics();
    case 'acknowledge-onboarding': await retention.setOnboarded(true); return { ok: true };
    case 'save-provider': await retention.saveProvider(message.provider); return { ok: true };
    case 'test-provider':
      if (!(await retention.preferences()).onboarded) throw new Error('Read and acknowledge the privacy disclosure first.');
      await ensureProviderPermission(message.provider.baseUrl);
      await new OpenAiCompatibleProvider(message.provider).testConnection();
      return { ok: true };
    case 'list-models':
      if (!(await retention.preferences()).onboarded) throw new Error('Read and acknowledge the privacy disclosure first.');
      if (!(await browser.permissions.contains({ origins: [providerOriginPattern(message.provider.baseUrl)] }))) {
        throw new Error('Test the connection first to grant provider access.');
      }
      return new OpenAiCompatibleProvider(message.provider).listModels();
    case 'set-notes-hidden': await retention.setNotesHidden(message.hidden); return { ok: true };
    case 'delete-transformation':
      await retention.remove(message.workId);
      await notifyAo3Tabs({ type: 'forget-saved', workId: message.workId });
      return { ok: true };
    case 'export-backup': return retention.exportBackup();
    case 'restore-backup': await retention.restore(message.raw); return { ok: true };
    case 'clear-data': await retention.clearAll(); return { ok: true };
    case 'set-paused': return setPaused(message.paused);
    case 'transform': return transform(message);
    case 'cancel-transformation': active?.controller.abort(); return { ok: true };
    case 'page-info': return { ok: true, tabId: sender.tab?.id };
    default: return undefined;
  }
}

async function transform(message: Extract<RuntimeMessage, { type: 'transform' }>): Promise<{ ok: true } | { ok: false; error: string }> {
  if (active) return { ok: false, error: `A transformation is already active for work ${active.workId}.` };
  const providerSettings = await retention.provider();
  if (!providerSettings) return { ok: false, error: 'Configure and test an AI provider first.' };
  const origin = providerOriginPattern(providerSettings.baseUrl);
  if (!(await browser.permissions.contains({ origins: [origin] }))) {
    return { ok: false, error: 'Provider permission was revoked. Test the connection again to grant access.' };
  }

  const inputTokens = estimateTokens(message.extraction.modelText) + estimateTokens(message.instruction);
  const maxOutputTokens = Math.max(128, estimateTokens(message.extraction.modelText));
  if (inputTokens + maxOutputTokens > providerSettings.contextLimit) {
    return { ok: false, error: 'This work cannot safely fit in the configured model context limit.' };
  }

  const controller = new AbortController();
  active = { controller, workId: message.extraction.workId };
  await browser.tabs.sendMessage(message.tabId, { type: 'apply-state', state: 'Generating' }).catch(() => undefined);
  try {
    const request = buildTransformationRequest({ instruction: message.instruction, sourceText: message.extraction.modelText, maxOutputTokens });
    const output = await new OpenAiCompatibleProvider(providerSettings).transform(request.messages, maxOutputTokens, controller.signal);
    const validated = validateTransformation(output.html);
    if (!validated.ok) return { ok: false, error: `Provider output rejected: ${validated.reason}` };
    const record = {
      workId: message.extraction.workId,
      sourceFingerprint: message.extraction.fingerprint,
      transformedHtml: validated.html,
      instruction: message.instruction,
      provider: providerSettings.providerName ?? 'Custom OpenAI-compatible provider',
      model: providerSettings.model,
      createdAt: new Date().toISOString()
    };
    try {
      await retention.save(record);
      await browser.tabs.sendMessage(message.tabId, { type: 'apply', html: record.transformedHtml, saved: record });
    } catch {
      await browser.tabs.sendMessage(message.tabId, { type: 'apply', html: record.transformedHtml, unsaved: true });
    }
    return { ok: true };
  } catch (error) {
    const providerError = error instanceof Error ? error : new Error('Transformation failed.');
    await retention.recordDiagnostic({
      category: 'provider',
      code: providerError.name === 'AbortError' ? 'transformation-cancelled' : 'transformation-failed'
    }).catch(() => undefined);
    await browser.tabs.sendMessage(message.tabId, { type: 'restore-source' }).catch(() => undefined);
    return { ok: false, error: providerError.message };
  } finally {
    active = undefined;
  }
}

async function ensureProviderPermission(baseUrl: string): Promise<void> {
  const origin = providerOriginPattern(baseUrl);
  if (await browser.permissions.contains({ origins: [origin] })) return;
  const granted = await browser.permissions.request({ origins: [origin] });
  if (!granted) throw new Error('Provider origin permission was not granted.');
}

async function setPaused(paused: boolean): Promise<{ ok: true }> {
  if (paused) active?.controller.abort();
  await retention.setPaused(paused);
  await notifyAo3Tabs({ type: paused ? 'restore-source' : 'restore-saved' });
  return { ok: true };
}

async function notifyAo3Tabs(message: RuntimeMessage): Promise<void> {
  const tabs = await browser.tabs.query({ url: 'https://archiveofourown.org/*' });
  await Promise.all(tabs.flatMap((tab) => tab.id ? [browser.tabs.sendMessage(tab.id, message).catch(() => undefined)] : []));
}
