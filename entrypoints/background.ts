import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import type { GenerationSession, RuntimeMessage } from '../src/messages';
import { createGenerationSessionService, type StoredGeneration } from '../src/generation/service';
import { createBrowserSessionStore, createBrowserStore } from '../src/platform/browser-store';
import { isNanoGptEndpoint, OpenAiCompatibleProvider, providerOriginPattern } from '../src/provider/client';
import { createRetentionService } from '../src/retention/service';
import { buildTransformationRequest, estimateTransformationBudget, normalizeTransformationGuardrails, validatePartialTransformation, validateTransformation } from '../src/transformation/service';

const retention = createRetentionService(createBrowserStore());
const generationSessions = createGenerationSessionService(createBrowserSessionStore());
const sessionStore = createBrowserSessionStore();
const HARD_LIMIT_MS = 30 * 60 * 1000;
const SNAPSHOT_INTERVAL_MS = 250;
const PAUSE_ABORT_MESSAGE = 'Transformation stopped because CanonShifter was paused.';

let active: { controller: AbortController; generation: StoredGeneration } | undefined;
let startup: Promise<void> = Promise.resolve();
const discardedSessions = new Set<string>();
let selectedModelAvailable = true;
let presetMutationInFlight = 0;
let generationStarting = false;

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
      let presentation = tabId ? await generationSessions.presentation(tabId, message.extraction.workId) : undefined;
      if (result.status === 'stale' && tabId) {
        presentation = 'Source';
        await generationSessions.savePresentation(tabId, message.extraction.workId, 'Source');
      }
      return { preferences, result, generation, presentation, tabId };
    }
    case 'get-preferences': return retention.preferences();
    case 'get-diagnostics': return retention.diagnostics();
    case 'list-user-presets': return retention.userPresets();
    case 'get-preset-library-status': return { locked: Boolean(active) || generationStarting };
    case 'create-user-preset': return withPresetMutation(() => retention.createUserPreset(message.input));
    case 'update-user-preset': return withPresetMutation(() => retention.updateUserPreset(message.id, message.expectedRevision, message.input));
    case 'delete-user-preset': return { deleted: await withPresetMutation(() => retention.deleteUserPreset(message.id)) };
    case 'open-preset-library': return openPresetLibrary(message);
    case 'consume-preset-library-handoff': return consumePresetLibraryHandoff(message.token);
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
    case 'refresh-provider-model': return refreshProviderModel();
    case 'set-notes-hidden': await retention.setNotesHidden(message.hidden); return { ok: true };
    case 'delete-transformation':
      await retention.remove(message.workId);
      await generationSessions.clearPresentationsForWork(message.workId);
      await notifyAo3Tabs({ type: 'forget-saved', workId: message.workId });
      return { ok: true };
    case 'set-page-presentation': {
      await generationSessions.savePresentation(message.tabId, message.workId, message.presentation);
      await browser.tabs.sendMessage(message.tabId, { type: 'page-presentation-changed', workId: message.workId, presentation: message.presentation });
      return { ok: true };
    }
    case 'set-transformation-enabled': {
      const updated = await retention.setTransformationEnabled(message.workId, message.enabled);
      if (!updated) throw new Error('No saved transformation exists for this work.');
      if (!message.enabled) {
        await generationSessions.clearPresentationsForWork(message.workId);
        await notifyAo3Tabs({ type: 'transformation-enabled-changed', workId: message.workId, enabled: false, present: false });
      } else {
        await generationSessions.savePresentation(message.tabId, message.workId, 'Transformed');
        await notifyAo3Tabs({ type: 'transformation-enabled-changed', workId: message.workId, enabled: true, present: false });
        await browser.tabs.sendMessage(message.tabId, { type: 'transformation-enabled-changed', workId: message.workId, enabled: true, present: true });
      }
      return { ok: true, record: updated };
    }
    case 'export-backup': return retention.exportBackup();
    case 'inspect-backup': return retention.inspectBackup(message.raw);
    case 'restore-backup': return withPresetMutation(async () => {
      await retention.restore(message.raw, async (restored, previous) => {
        if (previous && (!restored || providerOriginPattern(previous.baseUrl) !== providerOriginPattern(restored.baseUrl))) {
          await revokeProviderOrigin(previous.baseUrl);
        }
      });
      return { ok: true };
    }, 'Backup restore is locked while a transformation is active.');
    case 'clear-data': return withPresetMutation(async () => {
      const provider = await retention.provider();
      if (provider) await revokeProviderOrigin(provider.baseUrl);
      await retention.clearAll();
      return { ok: true };
    }, 'Data deletion is locked while a transformation is active.');
    case 'set-paused': return setPaused(message.paused);
    case 'transform': return startTransformation(message);
    case 'cancel-transformation':
      if (!message.tabId || active?.generation.session.tabId === message.tabId) active?.controller.abort();
      return { ok: true };
    case 'get-generation-session': return generationFor(message.tabId, message.workId);
    case 'get-instruction-draft': return generationSessions.draft(message.tabId, message.workId);
    case 'save-instruction-draft':
      await generationSessions.saveDraft(message.tabId, message.workId, message.instruction, message.guardrails, message.presetOrigin);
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
  if (generationStarting) return { ok: false, error: 'A transformation is already starting.' };
  if (presetMutationInFlight) return { ok: false, error: 'A preset change is still being saved. Retry generation in a moment.' };
  generationStarting = true;
  try {
    return await beginTransformation(message);
  } finally {
    generationStarting = false;
  }
}

async function beginTransformation(message: Extract<RuntimeMessage, { type: 'transform' }>): Promise<{ ok: true; session: GenerationSession } | { ok: false; error: string }> {
  const providerSettings = await retention.provider();
  if (!providerSettings) return { ok: false, error: 'Configure and test an AI provider first.' };
  if (!selectedModelAvailable) return { ok: false, error: 'The selected model is unavailable. Reselect and test a model first.' };
  const origin = providerOriginPattern(providerSettings.baseUrl);
  if (!(await browser.permissions.contains({ origins: [origin] }))) {
    return { ok: false, error: 'Provider permission was revoked. Test the connection again to grant access.' };
  }

  const budget = estimateTransformationBudget({
    instruction: message.instruction,
    guardrails: message.guardrails,
    sourceText: message.extraction.modelText,
    model: providerSettings.model,
    includeUsage: isNanoGptEndpoint(providerSettings.baseUrl),
    contextLimit: providerSettings.contextLimit,
    maximumOutputTokens: providerSettings.maxOutputTokens
  });
  if (!budget.fits) {
    return { ok: false, error: budget.reason === 'maximum-output'
      ? 'This work needs more output capacity than the selected model allows.'
      : 'This work cannot safely fit in the configured model context limit.' };
  }
  const maxOutputTokens = budget.reservedOutputTokens;

  const now = Date.now();
  const session: GenerationSession = {
    id: globalThis.crypto?.randomUUID?.() ?? `${now}-${Math.random()}`,
    tabId: message.tabId,
    workId: message.extraction.workId,
    instruction: message.instruction,
    guardrails: message.guardrails,
    presetOrigin: message.presetOrigin,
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

async function withPresetMutation<T>(operation: () => Promise<T>, lockedMessage = 'Presets are locked while a transformation is active.'): Promise<T> {
  if (active || generationStarting) throw new Error(lockedMessage);
  presetMutationInFlight += 1;
  try {
    return await operation();
  } finally {
    presetMutationInFlight -= 1;
  }
}

async function openPresetLibrary(message: Extract<RuntimeMessage, { type: 'open-preset-library' }>): Promise<{ ok: true }> {
  let url = (browser.runtime as unknown as { getURL(path: string): string }).getURL('/presets.html');
  if (message.mode !== 'manage') {
    if (!message.input) throw new Error('Preset draft data is required.');
    const token = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
    await sessionStore.set(`canonshifter-preset-handoff:${token}`, {
      mode: message.mode, input: message.input, presetId: message.presetId, expectedRevision: message.expectedRevision
    });
    url += `?handoff=${encodeURIComponent(token)}`;
  }
  await browser.tabs.create({ url });
  return { ok: true };
}

async function consumePresetLibraryHandoff(token?: string): Promise<unknown> {
  if (!token || !/^[a-zA-Z0-9._-]{1,128}$/u.test(token)) return undefined;
  const key = `canonshifter-preset-handoff:${token}`;
  const handoff = await sessionStore.get<unknown>(key);
  await sessionStore.remove(key);
  return handoff;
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
    const imageCount = message.extraction.segments.filter((segment) => segment.kind === 'image').length;
    const validated = validatePartialTransformation(rawOutput, imageCount);
    if (!validated.ok) return;
    generation.latestHtml = validated.html;
    lastSnapshotAt = Date.now();
    void generationSessions.saveGeneration(generation);
    void sendGeneration(generation);
  };

  try {
    const request = buildTransformationRequest({
      instruction: message.instruction,
      sourceText: message.extraction.modelText,
      maxOutputTokens,
      guardrails: message.guardrails
    });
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
    await stopIfPausedOrAborted(controller);
    generation.session.characterCount = output.html.length;
    if (snapshotTimer) clearTimeout(snapshotTimer);
    generation.session.phase = 'finalizing';
    generation.session.updatedAt = Date.now();
    await sendGeneration(generation);
    const imageCount = message.extraction.segments.filter((segment) => segment.kind === 'image').length;
    const validated = validateTransformation(output.html, imageCount);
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
      guardrails: normalizeTransformationGuardrails(message.guardrails),
      provider: providerSettings.providerName ?? 'Custom OpenAI-compatible provider',
      model: providerSettings.model,
      createdAt: new Date().toISOString(),
      enabled: true,
      receipt: createReceipt(output.usage, providerSettings.pricing)
    };
    const previous = await retention.forSource(message.extraction.workId, message.extraction.fingerprint);
    const previousPresentation = await generationSessions.presentation(message.tabId, message.extraction.workId);
    const rollbackPresentation = previousPresentation ?? (message.baselineState === 'Transformed' ? 'Transformed' : 'Source');
    let saved = false;
    try {
      await retention.save(record);
      saved = true;
    } catch {
      saved = false;
    }
    try {
      await stopIfPausedOrAborted(controller);
      if (saved) {
        await generationSessions.savePresentation(message.tabId, message.extraction.workId, 'Transformed');
        await stopIfPausedOrAborted(controller);
        await browser.tabs.sendMessage(message.tabId, { type: 'apply', html: record.transformedHtml, saved: record });
      } else {
        await browser.tabs.sendMessage(message.tabId, { type: 'apply', html: record.transformedHtml, unsaved: true });
      }
      await stopIfPausedOrAborted(controller);
    } catch (error) {
      if (saved) {
        if (previous.status === 'none') await retention.remove(message.extraction.workId);
        else await retention.save(previous.record);
        await generationSessions.savePresentation(message.tabId, message.extraction.workId, rollbackPresentation);
        await browser.tabs.sendMessage(message.tabId, {
          type: 'sync-saved-transformation',
          workId: message.extraction.workId,
          saved: previous.status === 'none' ? undefined : previous.record,
          stale: previous.status === 'stale',
          presentation: rollbackPresentation
        }).catch(() => undefined);
        if (isPauseReason(controller.signal.reason)) await retention.setPaused(true);
      }
      throw error;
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
      ? (isTimeoutReason(controller.signal.reason) ? controller.signal.reason.message : 'Transformation cancelled.')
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
    await sendGeneration(generation);
  } finally {
    if (snapshotTimer) clearTimeout(snapshotTimer);
    clearTimeout(hardLimit);
    if (active?.generation.session.id === generation.session.id) active = undefined;
    discardedSessions.delete(generation.session.id);
  }
}

function isTimeoutReason(reason: unknown): reason is { name: 'TimeoutError'; message: string } {
  return reason !== null && typeof reason === 'object'
    && 'name' in reason && reason.name === 'TimeoutError'
    && 'message' in reason && typeof reason.message === 'string';
}

async function stopIfPausedOrAborted(controller: AbortController): Promise<void> {
  if ((await retention.preferences()).paused && !controller.signal.aborted) {
    controller.abort(new DOMException(PAUSE_ABORT_MESSAGE, 'AbortError'));
  }
  if (controller.signal.aborted) throw controller.signal.reason ?? new DOMException('Aborted', 'AbortError');
}

async function setPaused(paused: boolean): Promise<{ ok: true }> {
  if (paused) active?.controller.abort(new DOMException(PAUSE_ABORT_MESSAGE, 'AbortError'));
  await retention.setPaused(paused);
  await notifyAo3Tabs({ type: 'global-pause-changed', paused });
  return { ok: true };
}

function isPauseReason(reason: unknown): boolean {
  return reason !== null && typeof reason === 'object' && 'message' in reason && reason.message === PAUSE_ABORT_MESSAGE;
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
    selectedModelAvailable = true;
    return { ok: true };
  } catch (error) {
    if (candidateOrigin !== previousOrigin) await browser.permissions.remove({ origins: [candidateOrigin] });
    throw error;
  }
}

async function refreshProviderModel(): Promise<{
  provider?: Omit<NonNullable<Awaited<ReturnType<typeof retention.provider>>>, 'apiKey'>;
  available: boolean;
  pricingKnown: boolean;
  warning?: string;
}> {
  const provider = await retention.provider();
  if (!provider) return { available: false, pricingKnown: false, warning: 'Configure and test an AI provider first.' };
  const publicProvider = (): Omit<typeof provider, 'apiKey'> => omitProviderSecrets(provider);
  if (!isNanoGptEndpoint(provider.baseUrl)) return { provider: publicProvider(), available: true, pricingKnown: Boolean(provider.pricing) };
  try {
    const models = await new OpenAiCompatibleProvider(provider).listModels();
    const selected = models.find((model) => model.id === provider.model);
    if (!selected) {
      selectedModelAvailable = false;
      return { provider: publicProvider(), available: false, pricingKnown: false, warning: 'The selected model is no longer available. Reselect and test a model.' };
    }
    const refreshed = {
      ...provider,
      contextLimit: selected.contextLimit ?? provider.contextLimit,
      maxOutputTokens: selected.maxOutputTokens,
      pricing: selected.pricing
    };
    await retention.saveProvider(refreshed);
    selectedModelAvailable = true;
    const safe = omitProviderSecrets(refreshed);
    return { provider: safe, available: true, pricingKnown: Boolean(refreshed.pricing) };
  } catch {
    const withoutPricing = { ...provider, pricing: undefined };
    await retention.saveProvider(withoutPricing);
    selectedModelAvailable = true;
    const safe = omitProviderPricing(withoutPricing);
    return { provider: safe, available: true, pricingKnown: false, warning: 'Model metadata could not be refreshed; cost is unknown.' };
  }
}

function omitProviderSecrets(provider: NonNullable<Awaited<ReturnType<typeof retention.provider>>>): Omit<typeof provider, 'apiKey'> {
  return Object.fromEntries(Object.entries(provider).filter(([key]) => key !== 'apiKey')) as Omit<typeof provider, 'apiKey'>;
}

function omitProviderPricing(provider: NonNullable<Awaited<ReturnType<typeof retention.provider>>>): Omit<typeof provider, 'apiKey' | 'pricing'> {
  return Object.fromEntries(Object.entries(provider).filter(([key]) => key !== 'apiKey' && key !== 'pricing')) as Omit<typeof provider, 'apiKey' | 'pricing'>;
}

function createReceipt(usage: import('../src/retention/service').TokenUsage, pricing?: import('../src/retention/service').PricingSnapshot): import('../src/retention/service').TransformationReceipt {
  const calculatedTokenCostUsd = pricing && usage.promptTokens !== undefined && usage.completionTokens !== undefined
    ? (usage.promptTokens * pricing.inputPerMillion + usage.completionTokens * pricing.outputPerMillion) / 1_000_000
    : undefined;
  return { usage, pricing, calculatedTokenCostUsd };
}
