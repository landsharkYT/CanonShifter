import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import type { GenerationSession, RuntimeMessage } from '../src/messages';
import { createGenerationSessionService, type StoredGeneration } from '../src/generation/service';
import { createBrowserSessionStore, createBrowserStore } from '../src/platform/browser-store';
import { OpenAiCompatibleProvider, providerOriginPattern } from '../src/provider/client';
import { createRetentionService } from '../src/retention/service';
import { buildTransformationRequest, estimateTokens, validateTransformation } from '../src/transformation/service';

const retention = createRetentionService(createBrowserStore());
const generationSessions = createGenerationSessionService(createBrowserSessionStore());
const HARD_LIMIT_MS = 30 * 60 * 1000;
const SNAPSHOT_INTERVAL_MS = 250;

let active: { controller: AbortController; generation: StoredGeneration } | undefined;
let startup: Promise<void> = Promise.resolve();
const discardedSessions = new Set<string>();

export default defineBackground(() => {
  startup = recoverInterruptedGeneration();
  browser.runtime.onMessage.addListener((message: RuntimeMessage, sender) => handleMessage(message, sender));
  browser.tabs.onRemoved.addListener((tabId) => { void handleTabClosed(tabId); });
  browser.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo.url) void handleTabNavigation(tabId, changeInfo.url);
  });
  browser.runtime.onInstalled.addListener(({ reason }) => {
    if (reason === 'install') void browser.runtime.openOptionsPage();
  });
});

async function handleMessage(message: RuntimeMessage, sender: { tab?: { id?: number } }): Promise<unknown> {
  await startup;
  switch (message.type) {
    case 'restore': {
      const tabId = sender.tab?.id;
      if (tabId) {
        const displaced = await generationSessions.reconcilePage(tabId, message.extraction.workId);
        if (displaced) await discardActiveSession(displaced.session.id);
      }
      const preferences = await retention.preferences();
      const result = await retention.forSource(message.extraction.workId, message.extraction.fingerprint);
      const generation = tabId ? await generationFor(tabId, message.extraction.workId) : undefined;
      return { preferences, result, generation };
    }
    case 'get-preferences': return retention.preferences();
    case 'get-diagnostics': return retention.diagnostics();
    case 'acknowledge-onboarding': await retention.setOnboarded(true); return { ok: true };
    case 'verify-and-save-provider': return verifyAndSaveProvider(message.provider);
    case 'clear-provider-credential': {
      const provider = await retention.provider();
      if (provider) await revokeProviderOrigin(provider.baseUrl);
      await retention.clearProviderCredential();
      return { ok: true };
    }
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
    case 'restore-backup': {
      const previous = await retention.provider();
      await retention.restore(message.raw, async (restored) => {
        if (previous && (!restored || providerOriginPattern(previous.baseUrl) !== providerOriginPattern(restored.baseUrl))) {
          await revokeProviderOrigin(previous.baseUrl);
        }
      });
      return { ok: true };
    }
    case 'clear-data': {
      const provider = await retention.provider();
      if (provider) await revokeProviderOrigin(provider.baseUrl);
      await retention.clearAll();
      return { ok: true };
    }
    case 'set-paused': return setPaused(message.paused);
    case 'transform': return startTransformation(message);
    case 'cancel-transformation':
      if (!message.tabId || active?.generation.session.tabId === message.tabId) active?.controller.abort();
      return { ok: true };
    case 'get-generation-session': return generationFor(message.tabId, message.workId);
    case 'get-instruction-draft': return { instruction: await generationSessions.draft(message.tabId, message.workId) };
    case 'save-instruction-draft':
      await generationSessions.saveDraft(message.tabId, message.workId, message.instruction);
      return { ok: true };
    case 'focus-generation-tab':
      if (active) await browser.tabs.update(active.generation.session.tabId, { active: true });
      return { ok: true };
    case 'page-info': return { ok: true, tabId: sender.tab?.id };
    default: return undefined;
  }
}

async function startTransformation(message: Extract<RuntimeMessage, { type: 'transform' }>): Promise<{ ok: true; session: GenerationSession } | { ok: false; error: string; active?: GenerationSession }> {
  if (active) return { ok: false, error: `A transformation is already active for work ${active.generation.session.workId}.`, active: active.generation.session };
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

  const now = Date.now();
  const session: GenerationSession = {
    id: globalThis.crypto?.randomUUID?.() ?? `${now}-${Math.random()}`,
    tabId: message.tabId,
    workId: message.extraction.workId,
    instruction: message.instruction,
    phase: 'sending',
    status: 'active',
    startedAt: now,
    updatedAt: now,
    characterCount: 0
  };
  const generation: StoredGeneration = {
    session,
    baselineState: message.baselineState,
    baselineHtml: message.baselineHtml
  };
  const controller = new AbortController();
  discardedSessions.delete(session.id);
  active = { controller, generation };
  try {
    await generationSessions.saveGeneration(generation, true);
    await sendGeneration(generation);
  } catch {
    active = undefined;
    return { ok: false, error: 'Unable to create temporary generation state.' };
  }
  void runTransformation(message, providerSettings, maxOutputTokens, controller, generation);
  return { ok: true, session };
}

async function runTransformation(
  message: Extract<RuntimeMessage, { type: 'transform' }>,
  providerSettings: NonNullable<Awaited<ReturnType<typeof retention.provider>>>,
  maxOutputTokens: number,
  controller: AbortController,
  generation: StoredGeneration
): Promise<void> {
  let rawOutput = '';
  let lastSnapshotAt = 0;
  let snapshotTimer: ReturnType<typeof setTimeout> | undefined;
  const hardLimit = setTimeout(() => controller.abort(new DOMException('Transformation exceeded the 30-minute safety limit.', 'TimeoutError')), HARD_LIMIT_MS);

  const publishSnapshot = (): void => {
    snapshotTimer = undefined;
    if (active?.generation.session.id !== generation.session.id || !rawOutput) return;
    const validated = validateTransformation(rawOutput);
    if (!validated.ok) return;
    generation.latestHtml = validated.html;
    lastSnapshotAt = Date.now();
    void generationSessions.saveGeneration(generation);
    void sendGeneration(generation);
  };

  try {
    const request = buildTransformationRequest({ instruction: message.instruction, sourceText: message.extraction.modelText, maxOutputTokens });
    generation.session.phase = 'waiting';
    generation.session.updatedAt = Date.now();
    await generationSessions.saveGeneration(generation);
    await sendGeneration(generation);
    const output = await new OpenAiCompatibleProvider(providerSettings).transform(request.messages, maxOutputTokens, controller.signal, (text) => {
      rawOutput = text;
      generation.session.phase = 'writing';
      generation.session.updatedAt = Date.now();
      generation.session.characterCount = text.length;
      const remaining = SNAPSHOT_INTERVAL_MS - (Date.now() - lastSnapshotAt);
      if (remaining <= 0) publishSnapshot();
      else if (!snapshotTimer) snapshotTimer = setTimeout(publishSnapshot, remaining);
    });
    generation.session.characterCount = output.html.length;
    if (snapshotTimer) clearTimeout(snapshotTimer);
    generation.session.phase = 'finalizing';
    generation.session.updatedAt = Date.now();
    await sendGeneration(generation);
    const validated = validateTransformation(output.html);
    if (!validated.ok) throw new Error(`Provider output rejected: ${validated.reason}`);
    generation.latestHtml = validated.html;
    generation.session.phase = 'saving';
    generation.session.updatedAt = Date.now();
    await sendGeneration(generation);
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
    generation.session.status = 'completed';
    generation.session.updatedAt = Date.now();
    await generationSessions.clearDraft(message.tabId, message.extraction.workId);
    await generationSessions.saveGeneration(generation);
    await sendGeneration(generation);
    active = undefined;
    setTimeout(() => { void clearCompletedGeneration(generation.session.id); }, 10_000);
  } catch (error) {
    const providerError = error instanceof Error ? error : new Error('Transformation failed.');
    const cancelled = controller.signal.aborted;
    generation.session.status = cancelled ? 'cancelled' : 'failed';
    generation.session.error = cancelled
      ? (controller.signal.reason instanceof Error && controller.signal.reason.name === 'TimeoutError' ? controller.signal.reason.message : 'Transformation cancelled.')
      : providerError.message;
    generation.session.updatedAt = Date.now();
    generation.latestHtml = undefined;
    if (!discardedSessions.has(generation.session.id)) await generationSessions.saveGeneration(generation);
    await retention.recordDiagnostic({
      category: 'provider',
      code: cancelled ? 'transformation-cancelled' : 'transformation-failed'
    }).catch(() => undefined);
    if (discardedSessions.has(generation.session.id)) {
      return;
    } else if ((await retention.preferences()).paused) {
      await browser.tabs.sendMessage(message.tabId, { type: 'restore-source' }).catch(() => undefined);
    } else {
      await browser.tabs.sendMessage(message.tabId, {
        type: 'restore-baseline', state: generation.baselineState, html: generation.baselineHtml
      }).catch(() => undefined);
    }
  } finally {
    if (snapshotTimer) clearTimeout(snapshotTimer);
    clearTimeout(hardLimit);
    if (active?.generation.session.id === generation.session.id) active = undefined;
    discardedSessions.delete(generation.session.id);
  }
}

async function setPaused(paused: boolean): Promise<{ ok: true }> {
  if (paused) active?.controller.abort();
  await retention.setPaused(paused);
  await notifyAo3Tabs({ type: paused ? 'restore-source' : 'restore-saved' });
  return { ok: true };
}

async function generationFor(tabId: number, workId: string): Promise<{
  session: GenerationSession;
  html?: string;
  baselineState: StoredGeneration['baselineState'];
  baselineHtml?: string;
} | undefined> {
  const generation = await generationSessions.forPage(tabId, workId);
  return generation
    ? {
        session: generation.session,
        html: generation.latestHtml,
        baselineState: generation.baselineState,
        baselineHtml: generation.baselineHtml
      }
    : undefined;
}

async function sendGeneration(generation: StoredGeneration): Promise<void> {
  await browser.tabs.sendMessage(generation.session.tabId, {
    type: 'apply-generation', session: { ...generation.session }, html: generation.latestHtml
  }).catch(() => undefined);
}

async function clearCompletedGeneration(id: string): Promise<void> {
  await generationSessions.clearCompleted(id);
}

async function handleTabClosed(tabId: number): Promise<void> {
  if (active?.generation.session.tabId === tabId) await discardActiveSession(active.generation.session.id);
  await generationSessions.clearTab(tabId);
}

async function handleTabNavigation(tabId: number, url: string): Promise<void> {
  const generation = await generationSessions.generation();
  if (generation?.session.tabId !== tabId) return;
  const workId = new URL(url).pathname.match(/^\/works\/(\d+)/u)?.[1];
  if (workId === generation.session.workId) return;
  await discardActiveSession(generation.session.id);
  await handleTabClosed(tabId);
}

async function discardActiveSession(sessionId: string): Promise<void> {
  discardedSessions.add(sessionId);
  if (active?.generation.session.id === sessionId) {
    const controller = active.controller;
    active = undefined;
    controller.abort();
  }
}

async function recoverInterruptedGeneration(): Promise<void> {
  const interrupted = await generationSessions.recoverInterrupted();
  if (interrupted) {
    await browser.tabs.sendMessage(interrupted.session.tabId, {
      type: 'restore-baseline', state: interrupted.baselineState, html: interrupted.baselineHtml
    }).catch(() => undefined);
  }
}

async function notifyAo3Tabs(message: RuntimeMessage): Promise<void> {
  const tabs = await browser.tabs.query({ url: 'https://archiveofourown.org/*' });
  await Promise.all(tabs.flatMap((tab) => tab.id ? [browser.tabs.sendMessage(tab.id, message).catch(() => undefined)] : []));
}

async function revokeProviderOrigin(baseUrl: string): Promise<void> {
  await browser.permissions.remove({ origins: [providerOriginPattern(baseUrl)] });
}

async function verifyAndSaveProvider(provider: Parameters<typeof retention.saveProvider>[0]): Promise<{ ok: true }> {
  if (!(await retention.preferences()).onboarded) throw new Error('Read and acknowledge the privacy disclosure first.');
  const candidateOrigin = providerOriginPattern(provider.baseUrl);
  if (!(await browser.permissions.contains({ origins: [candidateOrigin] }))) {
    throw new Error('Grant provider origin permission from the Test connection button first.');
  }
  const previous = await retention.provider();
  const previousOrigin = previous ? providerOriginPattern(previous.baseUrl) : undefined;
  try {
    await new OpenAiCompatibleProvider(provider).testConnection();
    if (previousOrigin && previousOrigin !== candidateOrigin) await browser.permissions.remove({ origins: [previousOrigin] });
    await retention.saveProvider(provider);
    return { ok: true };
  } catch (error) {
    if (candidateOrigin !== previousOrigin) await browser.permissions.remove({ origins: [candidateOrigin] });
    throw error;
  }
}
