import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import type { GenerationSession, InstructionImprovementTargetSnapshot, RuntimeMessage } from '../src/messages';
import type { PageFamilyIdentity, SourceIdentity, StorySegment } from '../src/adapters/types';
import { createGenerationSessionService, type StoredGeneration } from '../src/generation/service';
import { createBrowserSessionStore, createBrowserStore } from '../src/platform/browser-store';
import { isNanoGptEndpoint, OpenAiCompatibleProvider, providerOriginPattern } from '../src/provider/client';
import { effectiveContextCapacity } from '../src/provider/context-profile';
import { effectiveMaximumOutputTokens, sameProviderRoute } from '../src/provider/output-limit';
import { createRetentionService } from '../src/retention/service';
import { estimateTokens, estimateTransformationBudget, normalizeTransformationGuardrails } from '../src/transformation/service';
import { chapterPlanningTokens, continuityPlanningInputBudget, createRangeJob, rangeSelection, recordChapterResult, retryChapter, skipChapter, type ChapteredWorkSnapshot, type RangeJob } from '../src/range/service';
import { estimateRangeCharge } from '../src/range/cost';
import { runRangeJob } from '../src/range/runner';
import { planTransformationSections, replanRemainingSectionsAtBudget, replanRemainingSectionsSmaller, sectionOutputTokenBudget, sectionRequestFitsCapacity, sectionSourceTokenBudget, sectionSourceTokenBudgetForCapacity, transformationContentSegments, transformationSourceText } from '../src/range/sectioning';
import { createIndexedDbStoryDataRepository, createMemoryStoryDataRepository, ensureChapterResultCapacity, interruptOrphanedRangeJobs, MAX_RETAINED_WORK_BYTES, MAX_STORY_DATA_BYTES, MAX_WORK_SNAPSHOT_BYTES, storyDataUsage } from '../src/storage/story-data';
import type { ChapterDescriptor, ChapterVersion, SavedChapterResult, WorkDescriptor } from '../src/storage/story-data';
import { readV4Backup, readV5Backup, readV6Backup } from '../src/backup/archive';
import { createV7Backup, readV7Backup } from '../src/backup/v7';
import { sameGuardrails, transformationInstructionError } from '../src/presets';
import { canonicalInlineBaseHtml, inlineTargetIsConsistent } from '../src/inline-editing';
import { estimateInlineTransformationCharge, planInlineTransformation } from '../src/inline-plan';
import {
  composeReadingExport,
  exportCompositionKey,
  exportFilename,
  hydrateExportImages,
  readingExportEpub,
  readingExportHtml,
  readingExportMarkdown,
  readingExportText,
  type ExportComposition,
  type ExportScope,
  type ExportSnapshot
} from '../src/export/reading';
import { createSourceAccessService } from '../src/adapters/source-access';
import { sourceManifest, sourcePageFamily } from '../src/adapters/registry';
import { literoticaPageBreaks, paginateLiteroticaReadingHtml, withoutLiteroticaPageBreaks, withoutLiteroticaReadingPageBreaks } from '../src/literotica/pagination';
import {
  INSTRUCTION_IMPROVEMENT_MAX_OUTPUT_TOKENS,
  instructionImprovementMessages,
  parseInstructionImprovement
} from '../src/instruction-improvement';

declare const __CANONSHIFTER_SECTIONED_GENERATION__: boolean;

const retention = createRetentionService(createBrowserStore());
const generationSessions = createGenerationSessionService(createBrowserSessionStore());
const sessionStore = createBrowserSessionStore();
const storyData = typeof globalThis.indexedDB === 'undefined'
  ? createMemoryStoryDataRepository()
  : createIndexedDbStoryDataRepository(globalThis.indexedDB);
const sourceAccess = createSourceAccessService(browser as unknown as Parameters<typeof createSourceAccessService>[0]);
const HARD_LIMIT_MS = 30 * 60 * 1000;
const BACKGROUND_ACTIVITY_INTERVAL_MS = 10_000;
const PAUSE_ABORT_MESSAGE = 'Transformation stopped because CanonShifter was paused.';

let active: { controller: AbortController; generation: StoredGeneration } | undefined;
let startup: Promise<void> = Promise.resolve();
const discardedSessions = new Set<string>();
let selectedModelAvailable = true;
let presetMutationInFlight = 0;
let generationStarting = false;
let rangeStarting = false;
let activeRange: { controller: AbortController; job: RangeJob } | undefined;
let activeInstructionImprovement: { controller: AbortController; workId: string; scopeId: string } | undefined;
let instructionImprovementStarting = false;
let instructionImprovementMutationInFlight = false;
let providerUtilityInFlight = 0;
const cancelledRangeJobs = new Set<string>();
const pageRegistrations = new Map<number, { sourceId: string; pageFamilyId?: string; workId: string; currentChapterId: string }>();
const RANGE_WORKSPACE_KEY = 'canonshifter-range-workspace-v1';
const VERSION_HISTORY_KEY = 'canonshifter-version-history-v1';
const EXPORT_WORKSPACE_KEY = 'canonshifter-export-workspace-v1';

export default defineBackground(() => {
  startup = migrateLegacyLocalState().then(async () => {
    await retention.interruptInstructionImprovements();
    await sourceAccess.sync();
    await recoverInterruptedGeneration();
    await interruptOrphanedRangeJobs(storyData);
    await rebuildPageRegistrations();
  });
  browser.runtime.onMessage.addListener((message: RuntimeMessage, sender) => handleMessage(message, sender));
  browser.tabs.onRemoved.addListener((tabId) => { void handleTabClosed(tabId); });
  browser.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo.url) void handleTabNavigation(tabId);
  });
  browser.runtime.onInstalled.addListener(({ reason }) => {
    if (reason === 'install') void browser.runtime.openOptionsPage();
  });
});

async function handleMessage(message: RuntimeMessage, sender: { tab?: { id?: number } }): Promise<unknown> {
  await startup;
  switch (message.type) {
    case 'restore': {
      if (message.extraction.sourceId === 'literotica'
        && message.extraction.nativeWorkId?.startsWith('series:')) {
        const chapter = message.extraction.chapters.find(({ chapterId }) => chapterId === message.extraction.currentChapterId);
        if (chapter) {
          await storyData.adoptChapterLineage({
            fromWorkId: `literotica:story:${chapter.chapterId}`,
            toWorkId: message.extraction.workId,
            chapterId: chapter.chapterId,
            sourceFingerprint: chapter.fingerprint,
            ordinal: chapter.ordinal,
            title: chapter.title
          });
        }
      }
      await saveSnapshotDescriptors(message.extraction.workId, message.extraction.chapters);
      await storyData.saveWorkDescriptor({
        workId: message.extraction.workId,
        sourceId: message.extraction.sourceId ?? 'ao3',
        nativeWorkId: message.extraction.nativeWorkId ?? message.extraction.workId,
        title: message.extraction.workTitle?.trim() || `Work ${message.extraction.nativeWorkId ?? message.extraction.workId}`
      });
      const tabId = sender.tab?.id;
      if (tabId) {
        pageRegistrations.set(tabId, {
          sourceId: message.extraction.sourceId ?? 'ao3',
          pageFamilyId: message.extraction.pageFamilyId,
          workId: message.extraction.workId,
          currentChapterId: message.extraction.currentChapterId
        });
        const rangeWorkspace = await sessionStore.get<{
          snapshot: ChapteredWorkSnapshot;
          currentChapterId: string;
          sourceTabId: number;
        }>(RANGE_WORKSPACE_KEY);
        if (rangeWorkspace?.snapshot.workId === message.extraction.workId && rangeWorkspace.sourceTabId !== tabId) {
          await sessionStore.set(RANGE_WORKSPACE_KEY, { ...rangeWorkspace, sourceTabId: tabId });
        }
        const displaced = await generationSessions.reconcilePage(tabId, message.extraction.workId);
        if (displaced) await discardActiveSession(displaced.session.id);
      }
      const preferences = await retention.preferences();
      const result = await retention.forSource(message.extraction.workId, message.extraction.fingerprint);
      const retainedChapterResults = await reconcileLegacyChapterResult(message.extraction);
      const fingerprints = new Map(message.extraction.chapters.map(({ chapterId, fingerprint }) => [chapterId, fingerprint]));
      const staleChapterIds = retainedChapterResults.filter((chapter) => fingerprints.has(chapter.chapterId) && fingerprints.get(chapter.chapterId) !== chapter.sourceFingerprint).map(({ chapterId }) => chapterId);
      for (const chapter of retainedChapterResults) if (fingerprints.has(chapter.chapterId) && fingerprints.get(chapter.chapterId) !== chapter.sourceFingerprint) {
        await storyData.selectChapterVersion(message.extraction.workId, chapter.chapterId, undefined);
      }
      const chapterResults = retainedChapterResults.filter((chapter) => !fingerprints.has(chapter.chapterId) || fingerprints.get(chapter.chapterId) === chapter.sourceFingerprint);
      const chapterResultsEnabled = await storyData.workEnabled(message.extraction.workId);
      const generation = tabId ? await generationFor(tabId, message.extraction.workId) : undefined;
      let presentation = tabId ? await generationSessions.presentation(tabId, message.extraction.workId) : undefined;
      if (result.status === 'stale' && tabId) {
        presentation = 'Source';
        await generationSessions.savePresentation(tabId, message.extraction.workId, 'Source');
      }
      return { preferences, result, generation, presentation, tabId, chapterResults, staleChapterIds, chapterVersions: await storyData.versionsForWork(message.extraction.workId), readingSelections: await storyData.readingSelectionsForWork(message.extraction.workId), chapterResultsEnabled, rangeJob: await rangeJobForWork(message.extraction.workId) };
    }
    case 'get-source-access': {
      const state = await sourceAccess.state(message.sourceId, message.pageFamilyId);
      const family = sourcePageFamily(message.sourceId, message.pageFamilyId);
      const permissionPatterns = sourcePermissionPatterns(message.sourceId, message.pageFamilyId);
      const acquisitionActive = state.enabled && family
        ? await pageFamilyHasActiveAcquisition(permissionPatterns)
        : false;
      return {
        ...state,
        active: state.enabled && Boolean(
          active && operationBelongsToPageFamily(
            active.generation.session.workId,
            active.generation.session.pageFamilyId,
            message.sourceId,
            message.pageFamilyId
          )
          || activeRange && operationBelongsToPageFamily(
            activeRange.job.workId,
            activeRange.job.snapshot.pageFamilyId,
            message.sourceId,
            message.pageFamilyId
          )
          || acquisitionActive
        )
      };
    }
    case 'enable-source-access': {
      const result = await sourceAccess.enable(message.sourceId, message.pageFamilyId, message.tabId);
      const family = sourcePageFamily(message.sourceId, message.pageFamilyId);
      if (result.enabled && family) {
        const tabs = await browser.tabs.query({ url: sourcePermissionPatterns(message.sourceId, message.pageFamilyId) });
        await Promise.all(tabs.flatMap(({ id }) => id === undefined || id === message.tabId
          ? []
          : [browser.tabs.reload(id).catch(() => undefined)]));
      }
      return result;
    }
    case 'revoke-source-access': {
      const family = sourcePageFamily(message.sourceId, message.pageFamilyId);
      if (!family) throw new Error('That Page family is not compiled into this release.');
      if (active && operationBelongsToPageFamily(
        active.generation.session.workId,
        active.generation.session.pageFamilyId,
        message.sourceId,
        message.pageFamilyId
      )) {
        active.controller.abort(new DOMException('Source access was removed.', 'AbortError'));
      }
      if (activeRange && operationBelongsToPageFamily(
        activeRange.job.workId,
        activeRange.job.snapshot.pageFamilyId,
        message.sourceId,
        message.pageFamilyId
      )) {
        activeRange.controller.abort(new DOMException('Source access was removed.', 'AbortError'));
      }
      const tabs = await browser.tabs.query({ url: sourcePermissionPatterns(message.sourceId, message.pageFamilyId) });
      await Promise.all(tabs.flatMap(({ id }) => id === undefined ? [] : [
        browser.tabs.sendMessage(id, {
          type: 'source-access-revoked',
          sourceId: message.sourceId,
          pageFamilyId: message.pageFamilyId
        }).catch(() => undefined)
      ]));
      await sourceAccess.revoke(message.sourceId, message.pageFamilyId);
      return { ok: true };
    }
    case 'open-range-workspace': {
      await saveSnapshotDescriptors(message.snapshot.workId, message.snapshot.chapters);
      if (message.snapshot.sourceId && message.snapshot.nativeWorkId) {
        await storyData.saveWorkDescriptor({
          workId: message.snapshot.workId,
          sourceId: message.snapshot.sourceId,
          nativeWorkId: message.snapshot.nativeWorkId,
          title: message.snapshot.workTitle?.trim() || `Work ${message.snapshot.nativeWorkId}`
        });
      }
      await sessionStore.set(RANGE_WORKSPACE_KEY, {
        snapshot: message.snapshot,
        currentChapterId: message.currentChapterId,
        sourceTabId: message.sourceTabId ?? sender.tab?.id ?? 0
      });
      await browser.tabs.create({ url: (browser.runtime as unknown as { getURL(path: string): string }).getURL('/range.html') });
      return { ok: true };
    }
    case 'open-export-workspace': {
      await sessionStore.set(EXPORT_WORKSPACE_KEY, {
        workId: message.workId,
        currentChapterId: message.currentChapterId,
        sourceTabId: message.sourceTabId ?? sender.tab?.id ?? 0
      });
      await browser.tabs.create({ url: (browser.runtime as unknown as { getURL(path: string): string }).getURL('/export.html') });
      return { ok: true };
    }
    case 'get-export-workspace-state': return exportWorkspaceState(message.scope, message.includeNotes);
    case 'create-reading-export': return createReadingExport(message.scope, message.includeNotes, message.format, message.expectedKey);
    case 'open-version-history': {
      await saveSnapshotDescriptors(message.workId, message.chapters);
      await sessionStore.set(VERSION_HISTORY_KEY, {
        workId: message.workId, workTitle: message.workTitle, currentChapterId: message.currentChapterId,
        chapters: message.chapters.map(({ chapterId, ordinal, title, fingerprint }) => ({ chapterId, ordinal, title, fingerprint })),
        sourceTabId: message.sourceTabId ?? sender.tab?.id ?? 0
      });
      await browser.tabs.create({ url: (browser.runtime as unknown as { getURL(path: string): string }).getURL('/version-history.html') });
      return { ok: true };
    }
    case 'get-version-history-state': {
      const draft = await sessionStore.get<{ workId: string; workTitle?: string; chapters: Array<{ chapterId: string; ordinal: number; title: string; fingerprint: string }>; currentChapterId: string; sourceTabId: number }>(VERSION_HISTORY_KEY);
      if (!draft) return undefined;
      const live = draft.sourceTabId ? await browser.tabs.sendMessage(draft.sourceTabId, { type: 'prepare-range-snapshot' }).catch(() => undefined) as { snapshot?: ChapteredWorkSnapshot } | undefined : undefined;
      const liveSources = new Map(live?.snapshot?.workId === draft.workId ? live.snapshot.chapters.map(({ chapterId, sourceText }) => [chapterId, sourceText]) : []);
      const chapters = draft.chapters.map((chapter) => ({ ...chapter, sourceText: liveSources.get(chapter.chapterId) }));
      const job = await rangeJobForWork(draft.workId);
      const versions = await storyData.versionsForWork(draft.workId);
      const byId = new Map(versions.map((version) => [version.versionId, version]));
      const fingerprintByChapter = new Map(draft.chapters.map(({ chapterId, fingerprint }) => [chapterId, fingerprint]));
      for (const selection of await storyData.readingSelectionsForWork(draft.workId)) {
        if (!fingerprintByChapter.has(selection.chapterId)) {
          await storyData.deleteReadingSelection(draft.workId, selection.chapterId);
          continue;
        }
        const selected = selection.versionId ? byId.get(selection.versionId) : undefined;
        if (selected && fingerprintByChapter.has(selection.chapterId) && fingerprintByChapter.get(selection.chapterId) !== selected.sourceFingerprint) {
          await storyData.selectChapterVersion(draft.workId, selection.chapterId, undefined);
        }
      }
      const activeLocked = Boolean(active || generationStarting || rangeStarting || (activeRange && ['preparing', 'planning', 'active'].includes(activeRange.job.status)));
      return { ...draft, chapters, versions, descriptors: await storyData.chapterDescriptorsForWork(draft.workId), selections: await storyData.readingSelectionsForWork(draft.workId), selectionLocked: activeLocked, locked: Boolean(activeLocked || job) };
    }
    case 'select-chapter-version': {
      if (active || generationStarting || rangeStarting || (activeRange && ['preparing', 'planning', 'active'].includes(activeRange.job.status))) throw new Error('Version selection is read-only while generation is active.');
      const versions = await storyData.versionsForChapter(message.workId, message.chapterId);
      const chosen = message.versionId ? versions.find(({ versionId }) => versionId === message.versionId) : undefined;
      if (message.versionId && !chosen) throw new Error('That chapter version no longer exists.');
      const history = await sessionStore.get<{ chapters: Array<{ chapterId: string; fingerprint: string }> }>(VERSION_HISTORY_KEY);
      const source = history?.chapters.find(({ chapterId }) => chapterId === message.chapterId);
      if (chosen && source?.fingerprint !== chosen.sourceFingerprint) throw new Error('A stale chapter version cannot be selected.');
      await storyData.selectChapterVersion(message.workId, message.chapterId, message.versionId);
      if (message.sourceTabId) await browser.tabs.sendMessage(message.sourceTabId, { type: 'chapter-selection-changed', workId: message.workId, chapterId: message.chapterId, result: chosen }).catch(() => undefined);
      return { ok: true, result: chosen };
    }
    case 'delete-version-branch': {
      if (active || activeRange || generationStarting || rangeStarting) throw new Error('Version deletion is locked while generation is active.');
      const version = (await storyData.allChapterVersions()).find(({ versionId }) => versionId === message.versionId);
      if (!version) return { ok: true, deleted: 0 };
      if (await rangeJobForWork(version.workId)) throw new Error('Version deletion is locked while this work has a resumable job.');
      const deleted = await storyData.deleteVersionBranch(message.versionId);
      const selected = await storyData.chapterResult(version.workId, version.chapterId);
      const history = await sessionStore.get<{ sourceTabId: number }>(VERSION_HISTORY_KEY);
      if (history?.sourceTabId) await browser.tabs.sendMessage(history.sourceTabId, { type: 'chapter-selection-changed', workId: version.workId, chapterId: version.chapterId, result: selected && 'versionId' in selected ? selected as import('../src/storage/story-data').ChapterVersion : undefined }).catch(() => undefined);
      return { ok: true, deleted };
    }
    case 'generate-from-version': {
      if (active || activeRange || generationStarting || rangeStarting || await rangeJobForWork(message.workId)) throw new Error('New generation is locked while another job is active or resumable.');
      await handleMessage({ type: 'select-chapter-version', workId: message.workId, chapterId: message.chapterId, versionId: message.versionId, sourceTabId: message.sourceTabId }, sender);
      if (message.sourceTabId) await browser.tabs.update(message.sourceTabId, { active: true });
      let popupOpened = false;
      try {
        const openPopup = (browser.action as unknown as { openPopup?: () => Promise<void> }).openPopup;
        if (openPopup) {
          await openPopup();
          popupOpened = true;
        }
      } catch { /* The history page provides an explicit fallback. */ }
      return { ok: true, popupOpened };
    }
    case 'get-range-workspace-state': {
      const draft = await sessionStore.get<{ snapshot: ChapteredWorkSnapshot; currentChapterId: string; sourceTabId: number }>(RANGE_WORKSPACE_KEY);
      if (!draft) return undefined;
      const job = await rangeJobForWork(draft.snapshot.workId);
      const provider = await retention.provider();
      const storage = await storyDataUsage(storyData);
      return {
        ...draft,
        job,
        results: await storyData.resultsForWork(draft.snapshot.workId),
        versions: await storyData.versionsForWork(draft.snapshot.workId),
        selections: await storyData.readingSelectionsForWork(draft.snapshot.workId),
        provider: provider ? omitProviderSecrets(provider) : undefined,
        sectionedGenerationAvailable: __CANONSHIFTER_SECTIONED_GENERATION__,
        storage
      };
    }
    case 'get-retained-range-job': return retainedRangeJob();
    case 'acquire-range-snapshot': return acquireRangeSnapshot(message.workId);
    case 'reopen-range-workspace': {
      let draft = await sessionStore.get<{
        snapshot: ChapteredWorkSnapshot;
        currentChapterId: string;
        sourceTabId: number;
      }>(RANGE_WORKSPACE_KEY);
      if (message.workId && (!draft || draft.snapshot.workId !== message.workId)) {
        const job = await rangeJobForWork(message.workId);
        if (!job) return { ok: false, error: 'No retained Range job exists.' };
        const sourceTabId = [...pageRegistrations.entries()]
          .find(([, registration]) => registration.workId === message.workId)?.[0] ?? 0;
        draft = {
          snapshot: job.snapshot,
          currentChapterId: job.startChapterId,
          sourceTabId
        };
        await sessionStore.set(RANGE_WORKSPACE_KEY, draft);
      }
      if (!draft) return { ok: false, error: 'No retained Range workspace exists.' };
      await browser.tabs.create({ url: (browser.runtime as unknown as { getURL(path: string): string }).getURL('/range.html') });
      return { ok: true };
    }
    case 'start-range-job': return startRangeJob(message);
    case 'get-range-job': return rangeJobForWork(message.workId);
    case 'resume-range-job': return resumeRangeJob(message);
    case 'retry-range-job-smaller': {
      const job = await rangeJobForWork(message.workId);
      const outputLimitFailure = job && Object.values(job.chapterStates).some((state) =>
        state.status === 'failed' && (
          state.failureKind === 'provider-output-limit'
          || state.error.includes('Retry with smaller sections')
        )
      );
      if (!job || !outputLimitFailure) return { ok: false, error: 'No output-limited Range job is ready to retry.' };
      const acquired = await acquireRangeSnapshot(job.workId);
      if (!acquired.ok) return acquired;
      return resumeRangeJob({
        type: 'resume-range-job',
        workId: job.workId,
        snapshot: acquired.snapshot,
        spendingCapUsd: job.spendingCapUsd,
        unknownPricingAcknowledged: job.pricingSnapshot === undefined
      });
    }
    case 'resolve-range-review': return resolveRangeReview(message);
    case 'cancel-range-job': {
      if (activeRange?.job.workId === message.workId) {
        cancelledRangeJobs.add(activeRange.job.id);
        activeRange.controller.abort(new DOMException('Range job cancelled.', 'AbortError'));
      }
      const job = await rangeJobForWork(message.workId);
      if (job && activeRange?.job.id !== job.id) await storyData.deleteRangeJob(job.id);
      return { ok: true };
    }
    case 'get-preferences': return retention.preferences();
    case 'get-provider-operation-status': return { busy: providerOperationBusy() };
    case 'set-ai-charge-confirmation-suppressed':
      await retention.setAiChargeConfirmationSuppressed(message.suppressed);
      return { ok: true };
    case 'get-diagnostics': return retention.diagnostics();
    case 'list-user-presets': return retention.userPresets();
    case 'get-preset-library-status': return { locked: Boolean(active) || Boolean(activeRange) || generationStarting || rangeStarting };
    case 'create-user-preset': return withPresetMutation(() => retention.createUserPreset(message.input));
    case 'update-user-preset': return withPresetMutation(() => retention.updateUserPreset(message.id, message.expectedRevision, message.input));
    case 'delete-user-preset': return { deleted: await withPresetMutation(() => retention.deleteUserPreset(message.id)) };
    case 'open-preset-library': return openPresetLibrary(message);
    case 'consume-preset-library-handoff': return consumePresetLibraryHandoff(message.token);
    case 'acknowledge-onboarding': await retention.setOnboarded(true); return { ok: true };
    case 'save-provider': return saveProvider(message.provider);
    case 'test-provider': return testProvider(message.provider);
    case 'verify-and-save-provider': return verifyAndSaveProvider(message.provider);
    case 'clear-provider-credential': {
      if (activeInstructionImprovement || instructionImprovementStarting || providerUtilityInFlight) {
        throw new Error('Provider settings are locked while a provider operation is active.');
      }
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
      return withProviderUtility(() => new OpenAiCompatibleProvider(message.provider).listModels());
    case 'refresh-provider-model': return refreshProviderModel();
    case 'get-provider-context-profile': {
      const provider = await retention.provider();
      return { configured: Boolean(provider), contextProfile: provider?.contextProfile ?? '1m' };
    }
    case 'set-provider-context-profile': {
      if (active || activeRange || generationStarting || rangeStarting) throw new Error('Context profile is locked while generation is active.');
      const provider = await retention.provider();
      if (!provider) throw new Error('Configure and test an AI provider first.');
      await retention.saveProvider({ ...provider, contextProfile: message.contextProfile });
      return { ok: true };
    }
    case 'set-notes-hidden': await retention.setNotesHidden(message.hidden); return { ok: true };
    case 'delete-transformation':
      if (activeInstructionImprovement?.workId === message.workId || instructionImprovementStarting) throw new Error('Work deletion is locked while its Instruction improvement is active.');
      await retention.remove(message.workId);
      await storyData.deleteResultsForWork(message.workId);
      await generationSessions.clearPresentationsForWork(message.workId);
      await notifyRegisteredPages({ type: 'forget-saved', workId: message.workId });
      return { ok: true };
    case 'get-story-storage': {
      const usage = await storyDataUsage(storyData);
      const results = await storyData.allChapterResults();
      const versions = await storyData.allChapterVersions();
      return {
        ...usage,
        works: usage.works.map((work) => ({
          ...work,
          chapters: new Set([
            ...results.filter(({ workId }) => workId === work.workId).map(({ chapterId }) => chapterId),
            ...versions.filter(({ workId }) => workId === work.workId).map(({ chapterId }) => chapterId)
          ]).size
        }))
      };
    }
    case 'delete-story-work':
      if (activeInstructionImprovement?.workId === message.workId || instructionImprovementStarting) throw new Error('Work deletion is locked while its Instruction improvement is active.');
      await retention.remove(message.workId);
      await storyData.deleteResultsForWork(message.workId);
      await generationSessions.clearPresentationsForWork(message.workId);
      await notifyRegisteredPages({ type: 'forget-saved', workId: message.workId });
      return { ok: true };
    case 'delete-chapter-results': {
      const chapterIds = [...new Set(message.chapterIds)];
      for (const chapterId of chapterIds) await storyData.deleteChapterResult(message.workId, chapterId);
      if (!(await storyData.resultsForWork(message.workId)).length) await storyData.setWorkEnabled(message.workId, false);
      await notifyRegisteredPages({ type: 'forget-chapter-results', workId: message.workId, chapterIds });
      return { ok: true };
    }
    case 'set-page-presentation': {
      await generationSessions.savePresentation(message.tabId, message.workId, message.presentation);
      await browser.tabs.sendMessage(message.tabId, { type: 'page-presentation-changed', workId: message.workId, presentation: message.presentation });
      return { ok: true };
    }
    case 'set-transformation-enabled': {
      const updated = await retention.setTransformationEnabled(message.workId, message.enabled);
      const chapterResults = await storyData.resultsForWork(message.workId);
      if (!updated && !chapterResults.length) throw new Error('No saved transformation exists for this work.');
      await storyData.setWorkEnabled(message.workId, message.enabled);
      if (!message.enabled) {
        await generationSessions.clearPresentationsForWork(message.workId);
        await notifyRegisteredPages({ type: 'transformation-enabled-changed', workId: message.workId, enabled: false, present: false });
      } else {
        await generationSessions.savePresentation(message.tabId, message.workId, 'Transformed');
        await notifyRegisteredPages({ type: 'transformation-enabled-changed', workId: message.workId, enabled: true, present: false });
        await browser.tabs.sendMessage(message.tabId, { type: 'transformation-enabled-changed', workId: message.workId, enabled: true, present: true });
      }
      return { ok: true, record: updated };
    }
    case 'export-backup': return exportV7Backup();
    case 'inspect-backup': return typeof message.raw === 'string'
      ? retention.inspectBackup(message.raw)
      : (await readArchiveBackup(message.raw)).summary;
    case 'restore-backup':
      if (activeInstructionImprovement || instructionImprovementStarting || providerUtilityInFlight) throw new Error('Backup restore is locked while a provider operation is active.');
      return withPresetMutation(async () => {
      if (typeof message.raw === 'string') await restoreLegacyBackup(message.raw);
      else await restoreArchiveBackup(message.raw);
      return { ok: true };
    }, 'Backup restore is locked while a transformation is active.');
    case 'clear-data':
      if (activeInstructionImprovement || instructionImprovementStarting || providerUtilityInFlight) throw new Error('Data deletion is locked while a provider operation is active.');
      return withPresetMutation(async () => {
      const provider = await retention.provider();
      if (provider) await revokeProviderOrigin(provider.baseUrl);
      await retention.clearAll();
      await storyData.clearAll();
      return { ok: true };
    }, 'Data deletion is locked while a transformation is active.');
    case 'set-paused': return setPaused(message.paused);
    case 'transform': return startTransformation(message);
    case 'cancel-transformation':
      active?.controller.abort();
      return { ok: true };
    case 'get-generation-session': return generationFor(message.tabId, message.workId);
    case 'get-instruction-draft': return generationSessions.draft(message.tabId, message.workId);
    case 'save-instruction-draft':
      if (instructionImprovementMutationInFlight) throw new Error('The Instruction draft is being updated in another popup.');
      await generationSessions.saveDraft(message.tabId, message.workId, message.instruction, message.guardrails, message.presetOrigin, message.includeTagContext, message.inlineMode, message.inlineInsertionLength);
      return { ok: true };
    case 'get-instruction-improvement': return retention.instructionImprovement(message.workId, message.scopeId);
    case 'start-instruction-improvement': return startInstructionImprovement(message);
    case 'update-instruction-improvement':
      if (instructionImprovementMutationInFlight) throw new Error('The Instruction improvement is being applied in another popup.');
      return retention.updateInstructionImprovementProposal(message.workId, message.scopeId, message.expectedUpdatedAt, message.proposedInstruction);
    case 'apply-instruction-improvement': return applyInstructionImprovement(message);
    case 'discard-instruction-improvement':
      if ((activeInstructionImprovement?.workId === message.workId
        && activeInstructionImprovement.scopeId === message.scopeId)
        || instructionImprovementStarting
        || instructionImprovementMutationInFlight) {
        throw new Error('An Instruction improvement is still active.');
      }
      await retention.removeInstructionImprovement(message.workId, message.scopeId);
      return { ok: true };
    case 'focus-generation-tab':
      if (active) await browser.tabs.update(active.generation.session.tabId, { active: true });
      return { ok: true };
    case 'page-info': return { ok: true, tabId: sender.tab?.id };
    default: return undefined;
  }
}

interface ExportWorkspaceDraft { workId: string; currentChapterId: string; sourceTabId: number }

interface ExportWorkspaceState {
  snapshot: ExportSnapshot;
  composition: ExportComposition;
  key: string;
  currentChapterId: string;
  sourceTabId: number;
  locked: boolean;
  imageCount: number;
}

async function exportWorkspaceState(scope: ExportScope, includeNotes: boolean): Promise<ExportWorkspaceState | undefined> {
  const draft = await sessionStore.get<ExportWorkspaceDraft>(EXPORT_WORKSPACE_KEY);
  if (!draft?.sourceTabId) return undefined;
  const prepared = await browser.tabs.sendMessage(draft.sourceTabId, { type: 'prepare-export-snapshot', scope }).catch(() => undefined) as
    { snapshot?: ExportSnapshot; currentChapterId?: string } | undefined;
  const snapshot = prepared?.snapshot;
  if (!snapshot || snapshot.workId !== draft.workId) throw new Error('The source work is no longer available. Reopen Export from the work page.');
  if (!snapshot.metadata.title.trim() || !snapshot.metadata.authors.some((author) => author.trim())) {
    throw new Error('Export requires a work title and at least one author.');
  }
  const currentChapterId = prepared?.currentChapterId ?? draft.currentChapterId;
  const composition = composeReadingExport(
    snapshot,
    await storyData.versionsForWork(snapshot.workId),
    await storyData.readingSelectionsForWork(snapshot.workId),
    { scope, currentChapterId, includeNotes }
  );
  return {
    snapshot,
    composition,
    key: exportCompositionKey(composition),
    currentChapterId,
    sourceTabId: draft.sourceTabId,
    locked: exportMutationLocked(snapshot.workId),
    imageCount: countCompositionImages(composition)
  };
}

async function createReadingExport(
  scope: ExportScope,
  includeNotes: boolean,
  format: import('../src/export/reading').ExportFormat,
  expectedKey: string
): Promise<unknown> {
  const state = await exportWorkspaceState(scope, includeNotes);
  if (!state) return { ok: false, error: 'No work is prepared for export.' };
  if (state.locked) return { ok: false, error: 'Export is unavailable while this work is being changed.', state };
  if (state.key !== expectedKey) return { ok: false, changed: true, error: 'The work or selected chapter versions changed. Review the refreshed export and try again.', state };
  const hydrated = await hydrateExportImages(state.composition);
  const verified = await exportWorkspaceState(scope, includeNotes);
  if (!verified || verified.key !== expectedKey || verified.locked) {
    return { ok: false, changed: true, error: 'The work or selected chapter versions changed while the export was being prepared. Review the refreshed export and try again.', state: verified };
  }
  const filename = exportFilename(state.snapshot, scope, format, state.currentChapterId);
  switch (format) {
    case 'pdf': return { ok: true, filename, mimeType: 'text/html;charset=utf-8', data: readingExportHtml(hydrated.composition, filename.replace(/\.pdf$/u, '')), warnings: hydrated.warnings };
    case 'epub': {
      const bytes = readingExportEpub(hydrated.composition);
      return { ok: true, filename, mimeType: 'application/epub+zip', data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), warnings: hydrated.warnings };
    }
    case 'md': return { ok: true, filename, mimeType: 'text/markdown;charset=utf-8', data: readingExportMarkdown(hydrated.composition), warnings: hydrated.warnings };
    case 'txt': return { ok: true, filename, mimeType: 'text/plain;charset=utf-8', data: readingExportText(hydrated.composition), warnings: hydrated.warnings };
  }
}

function exportMutationLocked(workId: string): boolean {
  return Boolean(generationStarting || rangeStarting || active?.generation.session.workId === workId || activeRange?.job.workId === workId);
}

function countCompositionImages(composition: ExportComposition): number {
  const count = (nodes: import('../src/export/reading').ExportNode[] = []): number => nodes.reduce((total, node) => total + (node.type === 'image' ? 1 : 'children' in node ? count(node.children) : 0), 0);
  return count(composition.metadata.summary) + count(composition.metadata.workNotes)
    + composition.chapters.reduce((total, chapter) => total + count(chapter.beginningNotes) + count(chapter.content) + count(chapter.endNotes), 0);
}

async function startInstructionImprovement(
  message: Extract<RuntimeMessage, { type: 'start-instruction-improvement' }>
): Promise<{ ok: true; improvement: import('../src/retention/service').InstructionImprovement } | { ok: false; error: string }> {
  if (active || generationStarting || activeRange || rangeStarting || activeInstructionImprovement || instructionImprovementStarting || instructionImprovementMutationInFlight || providerUtilityInFlight) {
    return { ok: false, error: 'Another provider operation is already active.' };
  }
  instructionImprovementStarting = true;
  try {
    const instructionError = transformationInstructionError(message.instruction);
    if (instructionError) return { ok: false, error: instructionError };
    if (!message.scopeId.trim() || message.scopeId.length > 200) {
      return { ok: false, error: 'The Instruction draft identity is invalid.' };
    }
    const contextError = instructionImprovementTargetContextError(message.targetContext);
    if (contextError) return { ok: false, error: contextError };
    const providerSettings = await retention.provider();
    if (!providerSettings) return { ok: false, error: 'Configure and test an AI provider first.' };
    if (!selectedModelAvailable) return { ok: false, error: 'The selected model is unavailable. Reselect and test a model first.' };
    if (!(await browser.permissions.contains({ origins: [providerOriginPattern(providerSettings.baseUrl)] }))) {
      return { ok: false, error: 'Provider permission was revoked. Test the connection again to grant access.' };
    }
    const targetContext = message.targetContext
      ? {
          targets: message.targetContext.targets.map(({ chapterId, ordinal, title, baseText }) => ({
            chapterId,
            ordinal,
            title,
            baseText: message.workId.startsWith('literotica:') ? withoutLiteroticaPageBreaks(baseText) : baseText
          }))
        }
      : undefined;
    const improvementMessages = instructionImprovementMessages(
      message.instruction.trim(),
      normalizeTransformationGuardrails(message.guardrails),
      targetContext
    );
    const maximumOutputTokens = Math.min(
      INSTRUCTION_IMPROVEMENT_MAX_OUTPUT_TOKENS,
      effectiveMaximumOutputTokens(providerSettings) ?? INSTRUCTION_IMPROVEMENT_MAX_OUTPUT_TOKENS
    );
    const contextCapacity = effectiveContextCapacity(providerSettings.contextProfile, providerSettings.contextLimit);
    const improvementInputTokens = estimateTokens(JSON.stringify(improvementMessages)) + 256;
    if (Math.ceil((improvementInputTokens + maximumOutputTokens) * 1.1) > contextCapacity) {
      return {
        ok: false,
        error: message.targetContext
          ? 'The complete Target context does not fit this model’s effective context capacity. Turn off Target context or choose a larger context profile or model.'
          : 'This Instruction improvement does not fit the configured model’s effective context capacity.'
      };
    }
    const snapshot = {
      instruction: message.instruction.trim(),
      guardrails: normalizeTransformationGuardrails(message.guardrails),
      ...(message.targetContext ? {
        targetContext: {
          targets: message.targetContext.targets.map(({ chapterId, baseFingerprint }) => ({
            chapterId,
            baseFingerprint
          }))
        }
      } : {})
    };
    const now = Date.now();
    const improvement: import('../src/retention/service').InstructionImprovement = {
      workId: message.workId,
      scopeId: message.scopeId,
      status: 'active',
      snapshot,
      startedAt: now,
      updatedAt: now
    };
    const controller = new AbortController();
    activeInstructionImprovement = { controller, workId: message.workId, scopeId: message.scopeId };
    try {
      await retention.beginInstructionImprovement(
        improvement,
        message.replaceExisting ? message.expectedExistingUpdatedAt : undefined
      );
    } catch (cause) {
      activeInstructionImprovement = undefined;
      return {
        ok: false,
        error: cause instanceof Error ? cause.message : 'Unable to retain temporary Instruction improvement state.'
      };
    }

    void (async () => {
      try {
        const provider = new OpenAiCompatibleProvider(providerSettings);
        const completion = await provider.transform(
          improvementMessages,
          maximumOutputTokens,
          controller.signal,
          undefined,
          { responseFormat: 'json_object' }
        );
        const proposedInstruction = parseInstructionImprovement(
          completion.html,
          snapshot.instruction,
          completion.finishReason
        );
        await retention.saveInstructionImprovement({
          ...improvement,
          status: 'completed',
          proposedInstruction,
          updatedAt: Date.now()
        });
      } catch (cause) {
        const error = controller.signal.aborted && isPauseReason(controller.signal.reason)
          ? PAUSE_ABORT_MESSAGE
          : cause instanceof Error
            ? cause.message
            : 'Instruction improvement failed.';
        await retention.saveInstructionImprovement({
          ...improvement,
          status: 'failed',
          error,
          updatedAt: Date.now()
        }).catch(() => undefined);
      } finally {
        if (activeInstructionImprovement?.controller === controller) activeInstructionImprovement = undefined;
      }
    })();

    return { ok: true, improvement };
  } finally {
    instructionImprovementStarting = false;
  }
}

function instructionImprovementTargetContextError(context: unknown): string | undefined {
  if (context === undefined) return undefined;
  if (!context || typeof context !== 'object' || !('targets' in context)
    || !Array.isArray(context.targets) || context.targets.length === 0) {
    return 'Target context must contain at least one complete chapter.';
  }
  const chapterIds = new Set<string>();
  for (const target of context.targets) {
    if (!target
      || typeof target !== 'object'
      || !('chapterId' in target)
      || !('ordinal' in target)
      || !('title' in target)
      || !('baseText' in target)
      || !('baseFingerprint' in target)
      || typeof target.chapterId !== 'string'
      || !target.chapterId.trim()
      || target.chapterId.length > 1_000
      || !Number.isInteger(target.ordinal)
      || target.ordinal < 1
      || target.ordinal > 10_000_000
      || typeof target.title !== 'string'
      || target.title.length > 10_000
      || typeof target.baseText !== 'string'
      || !target.baseText.trim()
      || typeof target.baseFingerprint !== 'string'
      || !target.baseFingerprint.trim()
      || target.baseFingerprint.length > 1_000
      || chapterIds.has(target.chapterId)) {
      return 'Target context contains an invalid or duplicate chapter.';
    }
    chapterIds.add(target.chapterId);
  }
  return undefined;
}

async function applyInstructionImprovement(
  message: Extract<RuntimeMessage, { type: 'apply-instruction-improvement' }>
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (instructionImprovementMutationInFlight) {
    return { ok: false, error: 'The Instruction improvement is being changed in another popup.' };
  }
  if (active || generationStarting || activeRange || rangeStarting) {
    return { ok: false, error: 'The Instruction draft is locked while generation is active.' };
  }
  instructionImprovementMutationInFlight = true;
  try {
    const retained = await retention.instructionImprovement(message.workId, message.scopeId);
    if (retained?.status !== 'completed' || retained.updatedAt !== message.expectedProposalUpdatedAt) {
      return { ok: false, error: 'The improved instruction changed in another popup. Review it before applying.' };
    }
    const draft = message.tabId === undefined
      ? undefined
      : await generationSessions.draft(message.tabId, message.workId);
    const currentInstruction = message.tabId === undefined
      ? message.expectedCurrentInstruction
      : draft?.instruction ?? '';
    const currentGuardrails = message.tabId === undefined
      ? normalizeTransformationGuardrails(message.expectedCurrentGuardrails)
      : normalizeTransformationGuardrails(draft?.guardrails);
    if (message.tabId !== undefined && (
      currentInstruction !== message.expectedCurrentInstruction
      || !sameGuardrails(currentGuardrails, message.expectedCurrentGuardrails)
    )) {
      return { ok: false, error: 'The current Instruction draft changed in another popup. Review it before applying.' };
    }
    if (!sameGuardrails(retained.snapshot.guardrails, currentGuardrails)) {
      return { ok: false, error: 'The transformation guardrails changed. Request a new improved instruction for the current controls.' };
    }
    if (!sameTargetContext(retained.snapshot.targetContext, message.expectedCurrentTargetContext)) {
      return { ok: false, error: 'The Target context changed. Request a new improved instruction for the current chapter selection.' };
    }
    const stale = retained.snapshot.instruction !== currentInstruction.trim();
    if (stale && !message.staleConfirmed) {
      return { ok: false, error: 'Confirm replacement of the newer Instruction draft first.' };
    }
    const instructionError = transformationInstructionError(message.proposedInstruction);
    if (instructionError) return { ok: false, error: instructionError };
    if (message.tabId !== undefined) {
      await generationSessions.saveDraft(
        message.tabId,
        message.workId,
        message.proposedInstruction.trim(),
        currentGuardrails,
        undefined,
        draft?.includeTagContext
      );
    }
    try {
      await retention.removeInstructionImprovement(message.workId, message.scopeId);
    } catch (cause) {
      if (message.tabId !== undefined) {
        await generationSessions.saveDraft(
          message.tabId,
          message.workId,
          draft?.instruction ?? '',
          draft?.guardrails,
          draft?.presetOrigin,
          draft?.includeTagContext
        );
      }
      throw cause;
    }
    return { ok: true };
  } finally {
    instructionImprovementMutationInFlight = false;
  }
}

function sameTargetContext(
  left: InstructionImprovementTargetSnapshot | undefined,
  right: InstructionImprovementTargetSnapshot | undefined
): boolean {
  if (!left || !right) return left === right;
  return left.targets.length === right.targets.length
    && left.targets.every((target, index) => {
      const other = right.targets[index];
      return target.chapterId === other?.chapterId
        && target.baseFingerprint === other.baseFingerprint;
    });
}

async function startTransformation(message: Extract<RuntimeMessage, { type: 'transform' }>): Promise<{ ok: true; session: GenerationSession } | { ok: false; error: string; active?: GenerationSession }> {
  if (instructionImprovementMutationInFlight) return { ok: false, error: 'The Instruction draft is being updated in another popup.' };
  if (activeInstructionImprovement || instructionImprovementStarting) return { ok: false, error: 'An Instruction improvement is already active.' };
  if (providerUtilityInFlight) return { ok: false, error: 'Another provider operation is already active.' };
  if (activeRange || rangeStarting) return { ok: false, error: activeRange ? `A range job is already active for work ${activeRange.job.workId}.` : 'A range job is already starting.' };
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
  const instructionError = transformationInstructionError(message.instruction);
  if (instructionError) return { ok: false, error: instructionError };
  const providerSettings = await retention.provider();
  if (!providerSettings) return { ok: false, error: 'Configure and test an AI provider first.' };
  const maximumOutputTokens = effectiveMaximumOutputTokens(providerSettings);
  if (!selectedModelAvailable) return { ok: false, error: 'The selected model is unavailable. Reselect and test a model first.' };
  const origin = providerOriginPattern(providerSettings.baseUrl);
  if (!(await browser.permissions.contains({ origins: [origin] }))) {
    return { ok: false, error: 'Provider permission was revoked. Test the connection again to grant access.' };
  }

  const selectedBase = await storyData.chapterResult(message.extraction.workId, message.extraction.currentChapterId);
  if (message.inlineTarget) {
    const target = message.inlineTarget;
    if (target.chapterId !== message.extraction.currentChapterId || target.sourceFingerprint !== message.extraction.fingerprint || !inlineTargetIsConsistent(target)) {
      return { ok: false, error: 'The inline edit target no longer matches this chapter. Reselect the passage.' };
    }
    const sourceBase = transformationSourceText(message.extraction.modelText, quickRangeSegments(message.extraction.segments));
    const selectedVersionId = (selectedBase as ChapterVersion | undefined)?.versionId;
    const expectedBase = target.baseKind === 'version' && selectedBase && selectedVersionId === target.baseVersionId
      ? selectedBase.transformedHtml
      : target.baseKind === 'source' ? sourceBase : undefined;
    const normalizedExpected = message.extraction.sourceId === 'literotica' && expectedBase !== undefined
      ? target.baseKind === 'source' ? withoutLiteroticaPageBreaks(expectedBase) : withoutLiteroticaReadingPageBreaks(expectedBase)
      : expectedBase;
    if (expectedBase === undefined || target.baseHtml !== canonicalInlineBaseHtml(normalizedExpected ?? '')) {
      return { ok: false, error: 'The visible inline edit base changed. Reselect the passage and try again.' };
    }
  }
  const contextLimit = effectiveContextCapacity(providerSettings.contextProfile, providerSettings.contextLimit);
  const inlinePlan = message.inlineTarget ? planInlineTransformation({
    target: message.inlineTarget,
    instruction: message.instruction,
    guardrails: message.guardrails,
    model: providerSettings.model,
    includeUsage: isNanoGptEndpoint(providerSettings.baseUrl),
    contextLimit,
    maximumOutputTokens,
    sourceId: message.extraction.sourceId
  }) : undefined;
  const budget = inlinePlan?.initial ?? estimateTransformationBudget({
    instruction: message.instruction,
    guardrails: message.guardrails,
    sourceText: selectedBase?.sourceFingerprint === message.extraction.fingerprint ? selectedBase.transformedHtml : message.extraction.modelText,
    model: providerSettings.model,
    includeUsage: isNanoGptEndpoint(providerSettings.baseUrl),
    contextLimit,
    maximumOutputTokens,
    tagContext: message.includeTagContext ? message.extraction.tagContext : undefined,
    sourceId: message.extraction.sourceId
  });
  const canUseSectionedGeneration = __CANONSHIFTER_SECTIONED_GENERATION__ && maximumOutputTokens !== undefined;
  if (message.extraction.sourceId === 'literotica' && literoticaPageBreaks(selectedBase?.sourceFingerprint === message.extraction.fingerprint ? selectedBase.transformedHtml : message.extraction.modelText).length > 0 && !canUseSectionedGeneration) {
    return { ok: false, error: 'Paginated Literotica submissions require sectioned generation.' };
  }
  if (!budget.fits && !canUseSectionedGeneration) {
    return { ok: false, error: budget.reason === 'maximum-output'
      ? 'This work needs more output capacity than the selected model allows.'
      : message.includeTagContext
        ? 'The work’s tags do not fit with this transformation. Uncheck Include tags in context or reduce the selected range.'
        : 'This work cannot safely fit in the configured model context limit.' };
  }
  const now = Date.now();
  const session: GenerationSession = {
    id: globalThis.crypto?.randomUUID?.() ?? `${now}-${Math.random()}`,
    tabId: message.tabId,
    workId: message.extraction.workId,
    pageFamilyId: message.extraction.pageFamilyId,
    instruction: message.instruction,
    guardrails: message.guardrails,
    presetOrigin: message.presetOrigin,
    includeTagContext: message.includeTagContext === true,
    phase: 'sending',
    status: 'active',
    startedAt: now,
    updatedAt: now,
    characterCount: 0,
    ...(message.inlineTarget ? { inlineTarget: message.inlineTarget } : {})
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
  void runTransformation(message, providerSettings, controller, generation);
  return { ok: true, session };
}

async function withPresetMutation<T>(operation: () => Promise<T>, lockedMessage = 'Presets are locked while a transformation is active.'): Promise<T> {
  if (active || activeRange || generationStarting || rangeStarting) throw new Error(lockedMessage);
  presetMutationInFlight += 1;
  try {
    return await operation();
  } finally {
    presetMutationInFlight -= 1;
  }
}

async function startRangeJob(message: Extract<RuntimeMessage, { type: 'start-range-job' }>): Promise<{ ok: true; job: RangeJob } | { ok: false; error: string }> {
  if (instructionImprovementMutationInFlight) return { ok: false, error: 'The Instruction draft is being updated in another popup.' };
  if (activeInstructionImprovement || instructionImprovementStarting) return { ok: false, error: 'An Instruction improvement is already active.' };
  if (providerUtilityInFlight) return { ok: false, error: 'Another provider operation is already active.' };
  if (active || generationStarting) return { ok: false, error: 'A quick transformation is already active.' };
  if (activeRange || rangeStarting) return { ok: false, error: activeRange ? `A range job is already active for work ${activeRange.job.workId}.` : 'A range job is already starting.' };
  rangeStarting = true;
  try {
  const existing = await rangeJobForWork(message.snapshot.workId);
  if (existing && !['completed', 'cancelled'].includes(existing.status)) {
    return { ok: false, error: 'This work already has a resumable range job. Cancel or resume it first.' };
  }
  const providerSettings = await retention.provider();
  if (!providerSettings?.apiKey && !providerSettings?.baseUrl.includes('localhost') && !providerSettings?.baseUrl.includes('127.0.0.1')) {
    return { ok: false, error: 'Configure and test an AI provider first.' };
  }
  if (!providerSettings) return { ok: false, error: 'Configure and test an AI provider first.' };
  const maximumOutputTokens = effectiveMaximumOutputTokens(providerSettings);
  if (!(await browser.permissions.contains({ origins: [providerOriginPattern(providerSettings.baseUrl)] }))) {
    return { ok: false, error: 'Provider permission was revoked. Test the connection again.' };
  }
  if (providerSettings.pricing) {
    if (message.spendingCapUsd === undefined || !Number.isFinite(message.spendingCapUsd) || message.spendingCapUsd < 0) {
      return { ok: false, error: 'Review and approve a valid range-job spending cap first.' };
    }
  } else if (!message.unknownPricingAcknowledged) {
    return { ok: false, error: 'Acknowledge that pricing is unknown and no reliable spending cap can be enforced.' };
  }
  const selectedByChapter = new Map((await storyData.resultsForWork(message.snapshot.workId)).map((result) => [result.chapterId, result]));
  const transformationBases = Object.fromEntries(rangeSelection(message.snapshot, message.startChapterId, message.endChapterId).chapters.map((chapter) => {
    const selected = selectedByChapter.get(chapter.chapterId);
    return [chapter.chapterId, selected && selected.sourceFingerprint === chapter.fingerprint
      ? { versionId: (selected as SavedChapterResult & { versionId?: string }).versionId, modelText: selected.transformedHtml, sourceFingerprint: chapter.fingerprint }
      : { modelText: chapter.modelText, sourceFingerprint: chapter.fingerprint }];
  }));
  const preflightError = await validateRangePreflight(message, providerSettings, transformationBases);
  if (preflightError) return { ok: false, error: preflightError };
  const job = createRangeJob({
    snapshot: message.snapshot,
    startChapterId: message.startChapterId,
    endChapterId: message.endChapterId,
    instruction: message.instruction,
    guardrails: normalizeTransformationGuardrails(message.guardrails),
    verifyAdherence: message.verifyAdherence,
    contextBasis: message.contextBasis,
    pricingSnapshot: providerSettings.pricing,
    spendingCapUsd: providerSettings.pricing ? message.spendingCapUsd : undefined,
    providerOrigin: new URL(providerSettings.baseUrl).origin,
    model: providerSettings.model,
    contextProfile: providerSettings.contextProfile,
    effectiveContextCapacity: effectiveContextCapacity(providerSettings.contextProfile, providerSettings.contextLimit),
    initialMaximumOutputTokens: maximumOutputTokens,
    transformationBases,
    includeTagContext: message.includeTagContext
  });
  await presentRangeResults(job.workId);
  launchRangeJob(job, providerSettings);
  return { ok: true, job };
  } finally {
    rangeStarting = false;
  }
}

async function presentRangeResults(workId: string): Promise<void> {
  const tabIds = new Set(
    [...pageRegistrations.entries()]
      .filter(([, registration]) => registration.workId === workId)
      .map(([tabId]) => tabId)
  );
  const workspace = await sessionStore.get<{
    snapshot: ChapteredWorkSnapshot;
    currentChapterId: string;
    sourceTabId: number;
  }>(RANGE_WORKSPACE_KEY);
  if (workspace?.snapshot.workId === workId && workspace.sourceTabId) {
    tabIds.add(workspace.sourceTabId);
  }
  await Promise.all(
    [...tabIds].map((tabId) => generationSessions.savePresentation(tabId, workId, 'Transformed'))
  );
  await notifyRegisteredPages({
    type: 'page-presentation-changed',
    workId,
    presentation: 'Transformed'
  });
}

async function validateRangePreflight(
  message: Extract<RuntimeMessage, { type: 'start-range-job' }>,
  provider: NonNullable<Awaited<ReturnType<typeof retention.provider>>>,
  transformationBases: Record<string, { modelText: string }>
): Promise<string | undefined> {
  const instructionError = transformationInstructionError(message.instruction);
  if (instructionError) return instructionError;
  let selection: ReturnType<typeof rangeSelection>;
  try { selection = rangeSelection(message.snapshot, message.startChapterId, message.endChapterId); }
  catch (cause) { return cause instanceof Error ? cause.message : 'The selected chapter range is invalid.'; }
  const guardrails = normalizeTransformationGuardrails(message.guardrails);
  const contextCapacity = effectiveContextCapacity(provider.contextProfile, provider.contextLimit);
  const maximumOutputTokens = effectiveMaximumOutputTokens(provider);
  const transformationSources = selection.chapters.map((chapter) => {
    const base = transformationBases[chapter.chapterId]?.modelText ?? chapter.modelText;
    return transformationSourceText(base, base === chapter.modelText ? chapter.segments : undefined);
  });
  const budgets = selection.chapters.map((chapter, index) => estimateTransformationBudget({
    instruction: message.instruction,
    sourceText: transformationSources[index]!,
    model: provider.model,
    contextLimit: contextCapacity,
    maximumOutputTokens,
    guardrails,
    tagContext: message.includeTagContext ? chapter.tagContext ?? message.snapshot.tagContext : undefined,
    sourceId: message.snapshot.sourceId
  }));
  const canUseSectionedGeneration = __CANONSHIFTER_SECTIONED_GENERATION__ && maximumOutputTokens !== undefined;
  const requiresSectioning = transformationSources.map((source) => message.snapshot.sourceId === 'literotica' && literoticaPageBreaks(source).length > 0);
  const sectionPlans = budgets.map((budget, index) => {
    if ((budget.fits && !requiresSectioning[index]) || !canUseSectionedGeneration) return undefined;
    const base = transformationSources[index]!;
    try {
      const variableTokens = estimateTokens(message.instruction + JSON.stringify(
        message.includeTagContext ? selection.chapters[index]?.tagContext ?? message.snapshot.tagContext : undefined
      ));
      const plan = planTransformationSections({
        segments: transformationContentSegments(base),
        maximumSourceTokens: sectionSourceTokenBudgetForCapacity(maximumOutputTokens!, guardrails.length, contextCapacity, variableTokens),
        literoticaPagination: message.snapshot.sourceId === 'literotica'
      });
      return plan.sections.every((section) => sectionRequestFitsCapacity(
        section,
        sectionOutputTokenBudget(section.sourceTokens, guardrails.length, maximumOutputTokens!),
        contextCapacity,
        variableTokens
      )) ? plan : undefined;
    } catch { return undefined; }
  });
  const unsafeSection = budgets.findIndex((budget, index) => (!budget.fits || requiresSectioning[index]) && (!sectionPlans[index] || sectionPlans[index]!.sections.length < 2));
  const contextNoun = ['fanfiction-net', 'literotica'].includes(message.snapshot.sourceId ?? '') ? 'story details' : 'tags';
  if (unsafeSection >= 0) return message.includeTagContext
    ? `The selected ${contextNoun} do not fit with this transformation. Uncheck Include ${contextNoun} in context or reduce the selected range.`
    : 'At least one selected chapter exceeds the configured model capacity.';
  if (!canUseSectionedGeneration && message.verifyAdherence && budgets.some((budget) => Math.ceil((budget.inputTokens + budget.reservedOutputTokens * 2 + 20_000) * 1.1) > contextCapacity)) {
    return message.includeTagContext
      ? `The selected ${contextNoun} do not fit with this transformation. Uncheck Include ${contextNoun} in context or reduce the selected range.`
      : 'At least one selected chapter leaves insufficient context for adherence review and repair.';
  }
  if (selection.chapters.length > 1) {
    const planningBudget = continuityPlanningInputBudget(contextCapacity);
    if (!__CANONSHIFTER_SECTIONED_GENERATION__ && selection.causalChapters.some((chapter) => chapterPlanningTokens(chapter) > planningBudget)) {
      return 'At least one causal chapter is too large for bounded continuity planning.';
    }
  }
  const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
  const retainedSnapshot = message.includeTagContext
    ? message.snapshot
    : {
        workId: message.snapshot.workId,
        workTitle: message.snapshot.workTitle,
        acquiredAt: message.snapshot.acquiredAt,
        chapters: message.snapshot.chapters.map((chapter) => ({ ...chapter, tagContext: undefined }))
      };
  const snapshotBytes = bytes(retainedSnapshot);
  if (snapshotBytes > MAX_WORK_SNAPSHOT_BYTES) return 'This work snapshot exceeds CanonShifter’s temporary storage limit.';
  const estimatedResultBytes = budgets.reduce((total, budget, index) => {
    const plan = sectionPlans[index];
    if (!plan || maximumOutputTokens === undefined) return total + budget.reservedOutputTokens * 4 + 4_096;
    const outputTokens = plan.sections.reduce((sum, section) => sum + sectionOutputTokenBudget(section.sourceTokens, guardrails.length, maximumOutputTokens), 0);
    return total + outputTokens * 4 * 3 + 44_096;
  }, 0);
  const usage = await storyDataUsage(storyData);
  const workBytes = usage.works.find(({ workId }) => workId === message.snapshot.workId)?.bytes ?? 0;
  const projectedDelta = snapshotBytes + estimatedResultBytes;
  if (workBytes + projectedDelta > MAX_RETAINED_WORK_BYTES) return 'This range would exceed CanonShifter’s per-work retained-data limit.';
  if (usage.totalBytes + projectedDelta > MAX_STORY_DATA_BYTES) return 'This range would exceed CanonShifter’s total story-data limit.';
  return undefined;
}

function launchRangeJob(job: RangeJob, providerSettings: NonNullable<Awaited<ReturnType<typeof retention.provider>>>): void {
  const controller = new AbortController();
  const stopBackgroundActivity = keepBackgroundActive();
  const activity = { controller, job };
  activeRange = activity;
  void (async () => {
    const snapshotById = new Map(job.snapshot.chapters.map((chapter) => [chapter.chapterId, chapter]));
    const currentReading = Object.fromEntries((await storyData.resultsForWork(job.workId))
      .filter((result) => snapshotById.get(result.chapterId)?.fingerprint === result.sourceFingerprint)
      .map((result) => [result.chapterId, result.transformedHtml]));
    const provider = new OpenAiCompatibleProvider(providerSettings);
    const currentCapacity = Math.min(job.effectiveContextCapacity ?? effectiveContextCapacity(job.contextProfile, providerSettings.contextLimit), providerSettings.contextLimit);
    const maximumOutputTokens = effectiveMaximumOutputTokens(providerSettings);
    return runRangeJob(job, {
    repository: storyData,
    contextLimit: currentCapacity,
    maximumOutputTokens,
    sectionedGeneration: __CANONSHIFTER_SECTIONED_GENERATION__,
    providerName: providerSettings.providerName ?? 'NanoGPT',
    signal: controller.signal,
    currentReading,
    provider: {
      async complete(messages, maxOutputTokens, signal, onText, options) {
        const output = await provider.transform(messages, maxOutputTokens, signal, onText, options);
        return { text: output.html, usage: output.usage, finishReason: output.finishReason };
      }
    },
    onObservedOutputLimit: (limit) => retainObservedProviderOutputLimit(providerSettings, limit),
    onProgress: async (updated) => {
      if (activeRange !== activity) return;
      activity.job = updated;
      await setRangeBadge(updated);
      if (activeRange !== activity) return;
      await Promise.resolve(browser.runtime.sendMessage({ type: 'range-job-updated', job: updated })).catch(() => undefined);
      await notifyRegisteredPages({ type: 'range-job-updated', job: updated });
    },
    onPartial: async (chapterId, html, updated) => {
      if (activeRange !== activity) return;
      activity.job = updated;
      await Promise.resolve(browser.runtime.sendMessage({ type: 'range-job-updated', job: updated })).catch(() => undefined);
      if (activeRange !== activity) return;
      await notifyRegisteredPages({
        type: 'apply-chapter-generation',
        workId: updated.workId,
        chapterId,
        html,
        reset: html === '',
        job: updated
      });
    },
    onChapterComplete: async (result) => {
      await notifyRegisteredPages({ type: 'apply-chapter-result', result });
    }
    });
  })().then(async (finished) => {
    if (finished.status === 'interrupted' && isPauseReason(controller.signal.reason)) {
      finished = { ...finished, status: 'paused' as const, updatedAt: new Date().toISOString() };
      await storyData.saveRangeJob({ id: finished.id, workId: finished.workId, value: finished, updatedAt: finished.updatedAt });
      await Promise.resolve(browser.runtime.sendMessage({ type: 'range-job-updated', job: finished })).catch(() => undefined);
      await notifyRegisteredPages({ type: 'range-job-updated', job: finished });
    }
    if (cancelledRangeJobs.delete(job.id)) {
      const cancelled = { ...finished, status: 'cancelled' as const, updatedAt: new Date().toISOString() };
      await storyData.deleteRangeJob(job.id);
      await Promise.resolve(browser.runtime.sendMessage({ type: 'range-job-updated', job: cancelled })).catch(() => undefined);
      await notifyRegisteredPages({ type: 'range-job-updated', job: cancelled });
    }
  }).finally(() => {
    stopBackgroundActivity();
    if (activeRange === activity) {
      activeRange = undefined;
      void setRangeBadge(undefined);
    }
  });
}

async function rangeJobForWork(workId: string): Promise<RangeJob | undefined> {
  if (activeRange?.job.workId === workId) return activeRange.job;
  const records = await storyData.rangeJobs();
  return records.find((record) => record.workId === workId)?.value as RangeJob | undefined;
}

async function retainedRangeJob(): Promise<RangeJob | undefined> {
  if (activeRange && !['completed', 'cancelled'].includes(activeRange.job.status)) return activeRange.job;
  const records = await storyData.rangeJobs();
  return records
    .map((record) => record.value as RangeJob)
    .filter((job) => !['completed', 'cancelled'].includes(job.status))
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0];
}

async function acquireRangeSnapshot(workId: string): Promise<
  { ok: true; snapshot: ChapteredWorkSnapshot; currentChapterId: string; sourceTabId: number }
  | { ok: false; error: string }
> {
  let workspace = await sessionStore.get<{
    snapshot: ChapteredWorkSnapshot;
    currentChapterId: string;
    sourceTabId: number;
  }>(RANGE_WORKSPACE_KEY);
  if (!workspace || workspace.snapshot.workId !== workId) {
    const job = await rangeJobForWork(workId);
    if (!job) return { ok: false, error: 'No retained Range job exists for this work.' };
    workspace = {
      snapshot: job.snapshot,
      currentChapterId: job.startChapterId,
      sourceTabId: 0
    };
  }
  const candidates = (): number[] => [...new Set([
    ...[...pageRegistrations.entries()]
      .filter(([, registration]) => registration.workId === workId)
      .map(([tabId]) => tabId),
    workspace!.sourceTabId
  ].filter((tabId) => tabId > 0))];
  let tabIds = candidates();
  if (!tabIds.length) {
    await rebuildPageRegistrations();
    tabIds = candidates();
  }
  for (const sourceTabId of tabIds) {
    const prepared = await browser.tabs.sendMessage(sourceTabId, { type: 'prepare-range-snapshot' }).catch(() => undefined) as {
      snapshot?: ChapteredWorkSnapshot;
      currentChapterId?: string;
    } | undefined;
    const snapshot = prepared?.snapshot;
    if (!snapshot || snapshot.workId !== workId) continue;
    workspace = {
      snapshot,
      currentChapterId: prepared.currentChapterId ?? workspace.currentChapterId,
      sourceTabId
    };
    await sessionStore.set(RANGE_WORKSPACE_KEY, workspace);
    return { ok: true, ...workspace };
  }
  await rebuildPageRegistrations();
  for (const sourceTabId of candidates()) {
    if (tabIds.includes(sourceTabId)) continue;
    const prepared = await browser.tabs.sendMessage(sourceTabId, { type: 'prepare-range-snapshot' }).catch(() => undefined) as {
      snapshot?: ChapteredWorkSnapshot;
      currentChapterId?: string;
    } | undefined;
    const snapshot = prepared?.snapshot;
    if (!snapshot || snapshot.workId !== workId) continue;
    workspace = {
      snapshot,
      currentChapterId: prepared.currentChapterId ?? workspace.currentChapterId,
      sourceTabId
    };
    await sessionStore.set(RANGE_WORKSPACE_KEY, workspace);
    return { ok: true, ...workspace };
  }
  return {
    ok: false,
    error: 'Reopen this supported story, then retry. CanonShifter kept the Range job and completed checkpoints.'
  };
}

async function resumeRangeJob(message: Extract<RuntimeMessage, { type: 'resume-range-job' }>): Promise<{ ok: true; job: RangeJob } | { ok: false; error: string; requiresProviderReplan?: boolean }> {
  const rangeStillCallingProvider = activeRange && ['preparing', 'planning', 'active'].includes(activeRange.job.status);
  if (active || rangeStillCallingProvider || rangeStarting) return { ok: false, error: 'Another provider operation is active.' };
  rangeStarting = true;
  try {
  const job = await rangeJobForWork(message.workId);
  if (!job) return { ok: false, error: 'No resumable range job exists for this work.' };
  const provider = await retention.provider();
  if (!provider || new URL(provider.baseUrl).origin !== job.providerOrigin || provider.model !== job.model) {
    return { ok: false, error: 'Resume requires the same provider origin and exact model. Start a new job for remaining chapters.' };
  }
  if (!provider.apiKey && !provider.baseUrl.includes('localhost') && !provider.baseUrl.includes('127.0.0.1')) {
    return { ok: false, error: 'Resume requires a usable provider credential.' };
  }
  if (!(await browser.permissions.contains({ origins: [providerOriginPattern(provider.baseUrl)] }))) {
    return { ok: false, error: 'Provider permission was revoked. Test the connection again before resuming.' };
  }
  const providerLimitFell = provider.contextLimit < (job.effectiveContextCapacity ?? provider.contextLimit);
  const maximumOutputTokens = effectiveMaximumOutputTokens(provider);
  const maximumOutputFell = job.initialMaximumOutputTokens !== undefined
    && (maximumOutputTokens === undefined || maximumOutputTokens < job.initialMaximumOutputTokens);
  const providerLimitReplans = providerLimitFell || maximumOutputFell
    ? Object.entries(job.sectionedChapters ?? {}).filter(([, state]) => state.checkpoints.length < state.sections.length)
    : [];
  if (providerLimitReplans.length && !message.replanForProviderLimit) {
    return {
      ok: false,
      error: 'The provider capacity fell below this job’s frozen limits. Review the revised preflight, then replan the remaining sections.',
      requiresProviderReplan: true
    };
  }
  if (provider.pricing) {
    if (message.spendingCapUsd === undefined || !Number.isFinite(message.spendingCapUsd) || message.spendingCapUsd < job.accumulatedChargeUsd) {
      return { ok: false, error: 'Review and approve a spending cap that covers charges already accumulated.' };
    }
  } else if (!message.unknownPricingAcknowledged) {
    return { ok: false, error: 'Acknowledge unknown pricing again before resuming.' };
  }
  const oldSelection = rangeSelection(job.snapshot, job.startChapterId, job.endChapterId);
  const freshById = new Map(message.snapshot.chapters.map((chapter) => [chapter.chapterId, chapter]));
  const changed = oldSelection.causalChapters.some((chapter) => freshById.get(chapter.chapterId)?.fingerprint !== chapter.fingerprint);
  if (changed) return { ok: false, error: 'The story changed in an unfinished target or context chapter. Start a new job instead of splicing versions.' };
  const freshSnapshot = structuredClone(message.snapshot);
  delete freshSnapshot.tagContext;
  let resumed: RangeJob = {
    ...job,
    snapshot: freshSnapshot,
    pricingSnapshot: provider.pricing,
    spendingCapUsd: provider.pricing ? message.spendingCapUsd : undefined,
    status: 'active' as const, phase: 'transforming' as const, pauseReason: undefined, requiredSpendingCapUsd: undefined,
    updatedAt: new Date().toISOString()
  };
  const outputLimitChapter = Object.entries(job.chapterStates).find(([, state]) =>
    state.status === 'failed' && (
      state.failureKind === 'provider-output-limit'
      || state.error.includes('Retry with smaller sections')
    )
  )?.[0];
  const chaptersToReplan = new Set(providerLimitReplans.map(([chapterId]) => chapterId));
  if (outputLimitChapter) chaptersToReplan.add(outputLimitChapter);
  for (const chapterId of chaptersToReplan) {
    const sectioned = job.sectionedChapters?.[chapterId];
    if (!sectioned) return { ok: false, error: 'The failed section plan is no longer available.' };
    if (maximumOutputFell && maximumOutputTokens === undefined) {
      return { ok: false, error: 'The provider no longer reports a maximum output size, so the remaining sections cannot be replanned safely.' };
    }
    try {
      const remaining = sectioned.sections.slice(sectioned.checkpoints.length);
      const contextBudget = providerLimitFell ? Math.max(1, Math.floor(Math.max(...remaining.map(({ sourceTokens }) => sourceTokens)) * .75)) : Number.MAX_SAFE_INTEGER;
      const outputBudget = maximumOutputFell && maximumOutputTokens !== undefined
        ? sectionSourceTokenBudget(maximumOutputTokens, normalizeTransformationGuardrails(job.guardrails).length)
        : Number.MAX_SAFE_INTEGER;
      const sections = providerLimitReplans.some(([id]) => id === chapterId)
        ? replanRemainingSectionsAtBudget(sectioned.sections, sectioned.checkpoints.length, Math.min(contextBudget, outputBudget))
        : replanRemainingSectionsSmaller(sectioned.sections, sectioned.checkpoints.length);
      resumed = {
        ...resumed,
        effectiveContextCapacity: Math.min(job.effectiveContextCapacity ?? provider.contextLimit, provider.contextLimit),
        currentSection: undefined,
        chapterStates: { ...resumed.chapterStates, [chapterId]: { status: 'source' } },
        sectionedChapters: {
          ...resumed.sectionedChapters,
          [chapterId]: { ...sectioned, sections, chapterTransformationPlan: undefined, outputLimitRetries: 0 }
        }
      };
    } catch (cause) {
      return { ok: false, error: cause instanceof Error ? cause.message : 'The remaining passage cannot be divided into smaller safe sections.' };
    }
  }
  launchRangeJob(resumed, provider);
  return { ok: true, job: resumed };
  } finally {
    rangeStarting = false;
  }
}

async function resolveRangeReview(message: Extract<RuntimeMessage, { type: 'resolve-range-review' }>): Promise<{ ok: true; job?: RangeJob } | { ok: false; error: string }> {
  if (message.action === 'cancel') return handleRangeReviewCancel(message.workId);
  if (active || activeRange || rangeStarting) return { ok: false, error: 'Another provider operation is active.' };
  rangeStarting = true;
  try {
  let job = await rangeJobForWork(message.workId);
  const state = job?.chapterStates[message.chapterId];
  if (!job || state?.status !== 'needs-review') return { ok: false, error: 'That chapter no longer has a candidate awaiting review.' };
  const provider = await retention.provider();
  if (!provider || new URL(provider.baseUrl).origin !== job.providerOrigin || provider.model !== job.model) {
    return { ok: false, error: 'Continuing requires the same provider origin and exact model.' };
  }
  if (!provider.apiKey && !provider.baseUrl.includes('localhost') && !provider.baseUrl.includes('127.0.0.1')) {
    return { ok: false, error: 'Continuing requires a usable provider credential.' };
  }
  if (!(await browser.permissions.contains({ origins: [providerOriginPattern(provider.baseUrl)] }))) {
    return { ok: false, error: 'Provider permission was revoked. Test the connection again before continuing.' };
  }
  if (message.action === 'accept') {
    const chapter = job.snapshot.chapters.find(({ chapterId }) => chapterId === message.chapterId)!;
    const transformedHtml = job.snapshot.sourceId === 'literotica'
      ? paginateLiteroticaReadingHtml(
        state.candidateHtml,
        chapter.modelText
      )
      : state.candidateHtml;
    const result = {
      workId: job.workId, chapterId: chapter.chapterId, sourceFingerprint: chapter.fingerprint,
      transformedHtml, instruction: job.instruction,
      guardrails: normalizeTransformationGuardrails(job.guardrails), provider: provider.providerName ?? 'NanoGPT', model: job.model,
      createdAt: new Date().toISOString(), rangeJobId: job.id, adherence: 'accepted-anyway' as const,
      overrideReasons: state.issueKinds ?? ['adherence'],
      receipt: state.receipt
    };
    await ensureChapterResultCapacity(storyData, result);
    const checkpointed = recordChapterResult(job, chapter.chapterId, `${job.id}:${chapter.chapterId}:${Date.now()}`);
    const version = await storyData.checkpointChapterVersion(result, job.transformationBases?.[chapter.chapterId]?.versionId, { id: checkpointed.id, workId: checkpointed.workId, value: checkpointed, updatedAt: checkpointed.updatedAt }, true);
    checkpointed.chapterStates[chapter.chapterId] = { status: 'transformed', resultId: version.versionId };
    await storyData.saveRangeJob({ id: checkpointed.id, workId: checkpointed.workId, value: checkpointed, updatedAt: checkpointed.updatedAt });
    job = checkpointed;
    await notifyRegisteredPages({ type: 'apply-chapter-result', result: version });
  } else if (message.action === 'skip') {
    job = skipChapter(job, message.chapterId);
  } else {
    job = retryChapter(job, message.chapterId);
    const sectioned = job.sectionedChapters?.[message.chapterId];
    if (sectioned) {
      const sectionedChapters = { ...job.sectionedChapters };
      const keepCount = Math.max(0, (state.retryFromSection ?? 1) - 1);
      sectionedChapters[message.chapterId] = { ...sectioned, checkpoints: sectioned.checkpoints.slice(0, keepCount) };
      job = { ...job, sectionedChapters, currentSection: undefined };
    }
  }
  launchRangeJob(job, provider);
  return { ok: true, job };
  } finally {
    rangeStarting = false;
  }
}

async function handleRangeReviewCancel(workId: string): Promise<{ ok: true }> {
  const job = await rangeJobForWork(workId);
  if (job) await storyData.deleteRangeJob(job.id);
  return { ok: true };
}

async function setRangeBadge(job?: RangeJob): Promise<void> {
  const action = browser.action as unknown as { setBadgeText(details: { text: string }): Promise<void>; setBadgeBackgroundColor(details: { color: string }): Promise<void> };
  if (!action?.setBadgeText) return;
  const needsReview = job && Object.values(job.chapterStates).some(({ status }) => status === 'needs-review');
  await Promise.resolve(action.setBadgeText({ text: job ? (needsReview ? '!' : '…') : '' })).catch(() => undefined);
  if (job) await Promise.resolve(action.setBadgeBackgroundColor({ color: needsReview ? '#a32618' : '#7a263a' })).catch(() => undefined);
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
  controller: AbortController,
  generation: StoredGeneration
): Promise<void> {
  const stopBackgroundActivity = keepBackgroundActive(message.tabId);
  const hardLimit = setTimeout(() => controller.abort(new DOMException('Transformation exceeded the 30-minute safety limit.', 'TimeoutError')), HARD_LIMIT_MS);
  let quickJobId: string | undefined;
  let preserveQuickJob = false;
  try {
    const extractedChapter = message.extraction.chapters.find(({ chapterId }) => chapterId === message.extraction.currentChapterId);
    const selected = await storyData.chapterResult(message.extraction.workId, message.extraction.currentChapterId);
    const selectedVersionId = (selected as ChapterVersion | undefined)?.versionId;
    const transformationBase = message.inlineTarget?.baseKind === 'source'
      ? { modelText: message.inlineTarget.baseHtml, sourceFingerprint: message.extraction.fingerprint }
      : message.inlineTarget?.baseKind === 'version' && selected && selectedVersionId === message.inlineTarget.baseVersionId
        ? { versionId: selectedVersionId, modelText: message.inlineTarget.baseHtml, sourceFingerprint: selected.sourceFingerprint }
        : selected && selected.sourceFingerprint === message.extraction.fingerprint
      ? { versionId: (selected as SavedChapterResult & { versionId?: string }).versionId, modelText: selected.transformedHtml, sourceFingerprint: selected.sourceFingerprint }
      : { modelText: message.extraction.modelText, sourceFingerprint: message.extraction.fingerprint };
    const snapshot: ChapteredWorkSnapshot = {
      sourceId: message.extraction.sourceId,
      pageFamilyId: message.extraction.pageFamilyId,
      nativeWorkId: message.extraction.nativeWorkId,
      workId: message.extraction.workId,
      acquiredAt: new Date().toISOString(),
      tagContext: message.extraction.tagContext,
      chapters: [{
        chapterId: message.extraction.currentChapterId,
        ordinal: extractedChapter?.ordinal ?? 1,
        title: extractedChapter?.title ?? 'Chapter 1',
        sourceText: message.extraction.sourceText,
        modelText: message.extraction.modelText,
        fingerprint: message.extraction.fingerprint,
        imageCount: message.extraction.segments.filter((segment) => segment.kind === 'image').length,
        segments: quickRangeSegments(message.extraction.segments)
      }]
    };
    const guardrails = normalizeTransformationGuardrails(message.guardrails);
    const maximumOutputTokens = effectiveMaximumOutputTokens(providerSettings);
    const transformationSource = transformationSourceText(
      transformationBase.modelText,
      transformationBase.modelText === message.extraction.modelText ? snapshot.chapters[0]!.segments : undefined
    );
    const generationSource = message.inlineTarget?.selectedHtml ?? transformationSource;
    const contextLimit = effectiveContextCapacity(providerSettings.contextProfile, providerSettings.contextLimit);
    const inlinePlan = message.inlineTarget ? planInlineTransformation({
      target: message.inlineTarget,
      instruction: message.instruction,
      model: providerSettings.model,
      includeUsage: isNanoGptEndpoint(providerSettings.baseUrl),
      contextLimit,
      maximumOutputTokens,
      guardrails,
      sourceId: message.extraction.sourceId
    }) : undefined;
    const budget = inlinePlan?.initial ?? estimateTransformationBudget({
      instruction: message.instruction, sourceText: generationSource,
      model: providerSettings.model, contextLimit,
      maximumOutputTokens, guardrails,
      tagContext: message.includeTagContext ? message.extraction.tagContext : undefined,
      sourceId: message.extraction.sourceId
    });
    const sectionPlan = !message.inlineTarget
      && (!budget.fits || (message.extraction.sourceId === 'literotica' && literoticaPageBreaks(transformationSource).length > 0))
      && maximumOutputTokens !== undefined
      ? planTransformationSections({
          segments: transformationContentSegments(
            transformationSource
          ),
          maximumSourceTokens: sectionSourceTokenBudgetForCapacity(
            maximumOutputTokens, guardrails.length,
            effectiveContextCapacity(providerSettings.contextProfile, providerSettings.contextLimit),
            estimateTokens(message.instruction + JSON.stringify(message.includeTagContext ? message.extraction.tagContext : undefined))
          ),
          literoticaPagination: message.extraction.sourceId === 'literotica'
        })
      : undefined;
    const chapterOutputReserve = sectionPlan && maximumOutputTokens !== undefined
      ? sectionPlan.sections.reduce((sum, section) => sum + sectionOutputTokenBudget(section.sourceTokens, guardrails.length, maximumOutputTokens), 0)
      : budget.reservedOutputTokens;
    const spendingCapUsd = providerSettings.pricing
      ? (inlinePlan ? estimateInlineTransformationCharge(inlinePlan, providerSettings.pricing) : estimateRangeCharge({
          budgets: [budget], sectionPlans: [sectionPlan], chapterOutputReserves: [chapterOutputReserve],
          sourceTokens: estimateTokens(generationSource), planningPartitions: 0, verifyAdherence: false,
          maximumOutputTokens, pricing: providerSettings.pricing
        })).maximum * 1.05
      : undefined;
    const job = createRangeJob({
      snapshot,
      startChapterId: message.extraction.currentChapterId,
      endChapterId: message.extraction.currentChapterId,
      instruction: message.instruction,
      guardrails,
      verifyAdherence: false,
      contextBasis: 'published-source',
      pricingSnapshot: providerSettings.pricing,
      spendingCapUsd,
      providerOrigin: new URL(providerSettings.baseUrl).origin,
      model: providerSettings.model,
      contextProfile: providerSettings.contextProfile,
      effectiveContextCapacity: effectiveContextCapacity(providerSettings.contextProfile, providerSettings.contextLimit),
      initialMaximumOutputTokens: maximumOutputTokens,
      transformationBases: { [message.extraction.currentChapterId]: transformationBase },
      includeTagContext: message.includeTagContext,
      inlineTarget: message.inlineTarget,
      inlineInsertionLength: message.inlineInsertionLength,
      now: new Date(generation.session.startedAt).toISOString()
    });
    quickJobId = job.id;
    generation.session.phase = 'waiting';
    generation.session.updatedAt = Date.now();
    await generationSessions.saveGeneration(generation);
    await sendGeneration(generation);
    const provider = new OpenAiCompatibleProvider(providerSettings);
    const finished = await runRangeJob(job, {
      repository: storyData,
      contextLimit: effectiveContextCapacity(providerSettings.contextProfile, providerSettings.contextLimit),
      maximumOutputTokens,
      sectionedGeneration: __CANONSHIFTER_SECTIONED_GENERATION__,
      providerName: providerSettings.providerName ?? 'NanoGPT',
      signal: controller.signal,
      provider: {
        async complete(messages, outputTokens, signal, onText, options) {
          const output = await provider.transform(messages, outputTokens, signal, onText, options);
          return { text: output.html, usage: output.usage, finishReason: output.finishReason };
        }
      },
      onObservedOutputLimit: (limit) => retainObservedProviderOutputLimit(providerSettings, limit),
      onProgress: async (updated) => {
        generation.session.phase = updated.phase === 'saving' ? 'saving' : generation.session.characterCount ? 'writing' : 'waiting';
        generation.session.updatedAt = Date.now();
        await generationSessions.saveGeneration(generation);
        await sendGeneration(generation);
        if (updated.status === 'paused' || updated.status === 'failed') {
          await setRangeBadge(updated);
          await Promise.resolve(browser.runtime.sendMessage({ type: 'range-job-updated', job: updated })).catch(() => undefined);
          await notifyRegisteredPages({ type: 'range-job-updated', job: updated });
        }
      },
      onPartial: async (_chapterId, html) => {
        generation.latestHtml = html;
        generation.session.phase = 'writing';
        generation.session.characterCount = html.length;
        generation.session.updatedAt = Date.now();
        await generationSessions.saveGeneration(generation);
        await sendGeneration(generation);
      },
      onChapterComplete: async (result) => {
        generation.latestHtml = result.transformedHtml;
        generation.session.characterCount = result.transformedHtml.length;
        await generationSessions.savePresentation(message.tabId, message.extraction.workId, 'Transformed');
        await browser.tabs.sendMessage(message.tabId, { type: 'apply', html: result.transformedHtml }).catch(() => undefined);
        await notifyRegisteredPages({ type: 'apply-chapter-result', result });
      }
    });
    const completed = finished.status === 'completed';
    if (!completed) {
      preserveQuickJob = finished.status === 'paused' || finished.status === 'failed';
      const failed = Object.values(finished.chapterStates).find((state) => state.status === 'failed');
      const needsReview = Object.values(finished.chapterStates).some((state) => state.status === 'needs-review');
      const sectionedReceipt = Object.values(finished.sectionedChapters ?? {}).find((state) => state.receipt)?.receipt;
      if (failed?.status === 'failed' && failed.receipt) generation.session.receipt = failed.receipt;
      else if (sectionedReceipt) generation.session.receipt = sectionedReceipt;
      throw new Error(failed?.status === 'failed'
        ? failed.error
        : finished.status === 'paused'
          ? finished.pauseReason === 'spending-cap'
            ? 'Transformation stopped at its spending cap.'
            : needsReview
              ? 'Transformation needs review. Open Chapters to inspect it.'
              : 'Transformation paused. Open Chapters to continue.'
          : 'Transformation interrupted.');
    }
    generation.session.status = 'completed';
    generation.session.updatedAt = Date.now();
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
    if (quickJobId) {
      if (isPauseReason(controller.signal.reason)) {
        const stored = await storyData.rangeJob(quickJobId);
        if (stored) {
          const paused = { ...(stored.value as RangeJob), status: 'paused' as const, updatedAt: new Date().toISOString() };
          await storyData.saveRangeJob({ ...stored, value: paused, updatedAt: paused.updatedAt });
        }
      } else if (!preserveQuickJob) {
        await storyData.deleteRangeJob(quickJobId);
      }
    }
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
    stopBackgroundActivity();
    clearTimeout(hardLimit);
    if (active?.generation.session.id === generation.session.id) active = undefined;
    discardedSessions.delete(generation.session.id);
  }
}

function keepBackgroundActive(tabId?: number): () => void {
  const signalActivity = async () => {
    await browser.runtime.getPlatformInfo?.().catch(() => undefined);
    if (tabId !== undefined) {
      await browser.tabs.sendMessage(tabId, { type: 'background-activity' }).catch(() => undefined);
      return;
    }
    await notifyRegisteredPages({ type: 'background-activity' });
  };
  const timer = setInterval(() => { void signalActivity(); }, BACKGROUND_ACTIVITY_INTERVAL_MS);
  return () => clearInterval(timer);
}

function isTimeoutReason(reason: unknown): reason is { name: 'TimeoutError'; message: string } {
  return reason !== null && typeof reason === 'object'
    && 'name' in reason && reason.name === 'TimeoutError'
    && 'message' in reason && typeof reason.message === 'string';
}

async function setPaused(paused: boolean): Promise<{ ok: true }> {
  if (paused) active?.controller.abort(new DOMException(PAUSE_ABORT_MESSAGE, 'AbortError'));
  if (paused) activeRange?.controller.abort(new DOMException(PAUSE_ABORT_MESSAGE, 'AbortError'));
  if (paused) activeInstructionImprovement?.controller.abort(new DOMException(PAUSE_ABORT_MESSAGE, 'AbortError'));
  await retention.setPaused(paused);
  await notifyRegisteredPages({ type: 'global-pause-changed', paused });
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
  const message: RuntimeMessage = {
    type: 'apply-generation',
    session: { ...generation.session },
    html: generation.latestHtml,
    baselineState: generation.baselineState,
    baselineHtml: generation.baselineHtml
  };
  await browser.tabs.sendMessage(generation.session.tabId, message).catch(() => undefined);
  await notifyRegisteredPages(message, generation.session.tabId);
}

async function clearCompletedGeneration(id: string): Promise<void> {
  await generationSessions.clearCompleted(id);
}

async function handleTabClosed(tabId: number): Promise<void> {
  pageRegistrations.delete(tabId);
  await generationSessions.clearTab(tabId);
}

function handleTabNavigation(tabId: number): void {
  pageRegistrations.delete(tabId);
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

async function notifyRegisteredPages(message: RuntimeMessage, excludeTabId?: number): Promise<void> {
  const workId = messageWorkId(message);
  const targets = [...pageRegistrations.entries()]
    .filter(([tabId, registration]) => tabId !== excludeTabId && (!workId || registration.workId === workId));
  await Promise.all(targets.map(([tabId]) => browser.tabs.sendMessage(tabId, message).catch(() => {
    pageRegistrations.delete(tabId);
  })));
}

function messageWorkId(message: RuntimeMessage): string | undefined {
  if ('workId' in message && typeof message.workId === 'string') return message.workId;
  if (message.type === 'apply-chapter-result') return message.result.workId;
  if (message.type === 'range-job-updated') return message.job.workId;
  if (message.type === 'apply-generation') return message.session.workId;
  return undefined;
}

function workBelongsToSource(workId: string, sourceId: string): boolean {
  return sourceId === 'ao3'
    ? /^\d{1,32}$/u.test(workId)
    : workId.startsWith(`${sourceId}:`);
}

function operationBelongsToPageFamily(
  workId: string,
  operationPageFamilyId: string | undefined,
  sourceId: string,
  requestedPageFamilyId?: string
): boolean {
  if (!workBelongsToSource(workId, sourceId)) return false;
  if (!requestedPageFamilyId) return true;
  const resolvedOperationFamily = operationPageFamilyId
    ?? (sourceId === 'fanfiction-net' ? 'fanfiction-net-desktop' : sourceId);
  return resolvedOperationFamily === requestedPageFamilyId;
}

function sourcePermissionPatterns(sourceId: SourceIdentity, pageFamilyId?: PageFamilyIdentity): string[] {
  if (sourceId === 'literotica' && !pageFamilyId) return sourceManifest('literotica')?.permissionPatterns ?? [];
  return sourcePageFamily(sourceId, pageFamilyId)?.permissionPatterns ?? [];
}

async function pageFamilyHasActiveAcquisition(permissionPatterns: string[]): Promise<boolean> {
  const tabs = await browser.tabs.query({ url: permissionPatterns });
  const states = await Promise.all(tabs.flatMap(({ id }) => id === undefined ? [] : [
    browser.tabs.sendMessage(id, { type: 'get-work-acquisition' }).catch(() => undefined)
  ]));
  return states.some(Boolean);
}

async function rebuildPageRegistrations(): Promise<void> {
  const tabs = await browser.tabs.query({});
  await Promise.all(tabs.flatMap(({ id }) => id === undefined ? [] : [browser.tabs.sendMessage(id, { type: 'page-info' }).then((info: unknown) => {
    const extraction = (info as { extraction?: import('../src/adapters/types').PageExtraction } | undefined)?.extraction;
    if (extraction?.status === 'eligible') {
      pageRegistrations.set(id, {
        sourceId: extraction.sourceId ?? 'ao3',
        pageFamilyId: extraction.pageFamilyId,
        workId: extraction.workId,
        currentChapterId: extraction.currentChapterId
      });
    }
  }).catch(() => undefined)]));
}

async function exportV7Backup(): Promise<ArrayBuffer> {
  const settings = JSON.parse(await retention.exportBackup()) as {
    transformations: Array<import('../src/retention/service').SavedTransformation>;
    [key: string]: unknown;
  };
  const versions = await storyData.allChapterVersions();
  const selections = (await Promise.all((await storyData.workRetentions()).map(({ workId }) => storyData.readingSelectionsForWork(workId)))).flat();
  const represented = new Set(versions.map(({ workId, chapterId }) => `${workId}:${chapterId}`));
  const enablement = Object.fromEntries((await storyData.workRetentions()).map(({ workId, enabled }) => [workId, enabled]));
  for (const legacyResult of await storyData.allChapterResults()) {
    const key = `${legacyResult.workId}:${legacyResult.chapterId}`;
    if (represented.has(key)) continue;
    const versionId = `legacy-${legacyResult.workId}-${legacyResult.chapterId}`;
    versions.push({ ...legacyResult, versionId, versionNumber: 1 });
    selections.push({ workId: legacyResult.workId, chapterId: legacyResult.chapterId, versionId });
    represented.add(key);
  }
  for (const legacy of settings.transformations) {
    const migrated = legacyChapterResult(legacy);
    const key = `${migrated.workId}:${migrated.chapterId}`;
    if (!represented.has(key)) {
      const versionId = `legacy-${migrated.workId}-${migrated.chapterId}`;
      versions.push({ ...migrated, versionId, versionNumber: 1 });
      selections.push({ workId: migrated.workId, chapterId: migrated.chapterId, versionId });
      represented.add(key);
    }
    if (enablement[legacy.workId] === undefined) enablement[legacy.workId] = legacy.enabled;
  }
  settings.transformations = [];
  const descriptors = descriptorsWithLegacyFallbacks(versions, await storyData.allChapterDescriptors());
  const observedWorkDescriptors = await storyData.allWorkDescriptors();
  const workDescriptors = workDescriptorsWithLegacyFallbacks(
    new Set([...versions.map(({ workId }) => workId), ...Object.keys(enablement)]),
    observedWorkDescriptors
  );
  return createV7Backup(
    JSON.stringify(settings), versions, selections, descriptors, workDescriptors,
    enablement, await storyData.allVersionCounters()
  );
}

async function restoreLegacyBackup(raw: string): Promise<void> {
  const previousSettings = await retention.exportBackup();
  await retention.restore(raw, reconcileRestoredProviderPermission);
  try {
    const normalized = JSON.parse(await retention.exportBackup()) as { transformations: Array<import('../src/retention/service').SavedTransformation> };
    const chapterResults = normalized.transformations.map(legacyChapterResult);
    const workRetentions = normalized.transformations.map(({ workId, enabled }) => ({ workId, enabled }));
    const versions = chapterResults.map((result) => ({ ...result, versionId: `legacy-${result.workId}-${result.chapterId}`, versionNumber: 1 }));
    await storyData.replaceVersionHistory(versions, versions.map((version) => ({ workId: version.workId, chapterId: version.chapterId, versionId: version.versionId })), workRetentions);
  } catch (error) {
    await retention.restore(previousSettings, reconcileRestoredProviderPermission);
    throw error;
  }
}

async function readArchiveBackup(raw: ArrayBuffer): Promise<Awaited<ReturnType<typeof readV7Backup>> | Awaited<ReturnType<typeof readV6Backup>> | Awaited<ReturnType<typeof readV5Backup>> | Awaited<ReturnType<typeof readV4Backup>>> {
  try { return await readV7Backup(raw); } catch (v7Error) {
    try { return await readV6Backup(raw); } catch {
      try { return await readV5Backup(raw); } catch {
        try { return await readV4Backup(raw); } catch { throw v7Error; }
      }
    }
  }
}

async function restoreArchiveBackup(raw: ArrayBuffer): Promise<void> {
  const restored = await readArchiveBackup(raw);
  const previousResults = await storyData.allChapterResults();
  const previousVersions = await storyData.allChapterVersions();
  const previousCounters = await storyData.allVersionCounters();
  const previousDescriptors = await storyData.allChapterDescriptors();
  const previousWorkDescriptors = await storyData.allWorkDescriptors();
  const previousSelections = (await Promise.all((await storyData.workRetentions()).map(({ workId }) => storyData.readingSelectionsForWork(workId)))).flat();
  const previousWorks = await storyData.workRetentions();
  const works = Object.entries(restored.workEnablement).map(([workId, enabled]) => ({ workId, enabled }));
  if ('versions' in restored) {
    const descriptors = 'descriptors' in restored
      ? restored.descriptors
      : descriptorsWithLegacyFallbacks(restored.versions, []);
    const workDescriptors = 'workDescriptors' in restored
      ? restored.workDescriptors
      : workDescriptorsWithLegacyFallbacks(new Set(restored.versions.map(({ workId }) => workId)), []);
    await storyData.replaceVersionHistory(restored.versions, restored.selections, works, restored.versionCounters, descriptors, workDescriptors);
  }
  else {
    const versions = restored.chapterResults.map((result) => ({ ...result, versionId: `legacy-${result.workId}-${result.chapterId}`, versionNumber: 1 }));
    await storyData.replaceVersionHistory(versions, versions.map((version) => ({ workId: version.workId, chapterId: version.chapterId, versionId: version.versionId })), works, undefined, descriptorsWithLegacyFallbacks(versions, []));
  }
  try {
    await retention.restore(restored.settingsJson, reconcileRestoredProviderPermission);
  } catch (error) {
    if (previousVersions.length) await storyData.replaceVersionHistory(previousVersions, previousSelections, previousWorks, previousCounters, previousDescriptors, previousWorkDescriptors);
    else await storyData.replaceAll(previousResults, previousWorks, previousDescriptors, previousWorkDescriptors);
    throw error;
  }
}

async function saveSnapshotDescriptors(
  workId: string,
  chapters: Array<{ chapterId: string; ordinal: number; title: string }>
): Promise<void> {
  await storyData.saveChapterDescriptors(chapters.map(({ chapterId, ordinal, title }) => ({ workId, chapterId, ordinal, title })));
}

function descriptorsWithLegacyFallbacks(versions: ChapterVersion[], observed: ChapterDescriptor[]): ChapterDescriptor[] {
  const descriptors = new Map(observed.map((descriptor) => [`${descriptor.workId}:${descriptor.chapterId}`, descriptor]));
  const byWork = new Map<string, string[]>();
  for (const { workId, chapterId } of versions) {
    const chapterIds = byWork.get(workId) ?? [];
    if (!chapterIds.includes(chapterId)) chapterIds.push(chapterId);
    byWork.set(workId, chapterIds);
  }
  for (const [workId, chapterIds] of byWork) chapterIds.sort().forEach((chapterId, index) => {
    const key = `${workId}:${chapterId}`;
    if (!descriptors.has(key)) descriptors.set(key, { workId, chapterId, ordinal: index + 1, title: `Chapter ${chapterId}` });
  });
  return [...descriptors.values()].filter(({ workId, chapterId }) => versions.some((version) => version.workId === workId && version.chapterId === chapterId));
}

function workDescriptorsWithLegacyFallbacks(workIds: Set<string>, observed: WorkDescriptor[]): WorkDescriptor[] {
  const descriptors = new Map(observed.map((descriptor) => [descriptor.workId, descriptor]));
  for (const workId of workIds) if (!descriptors.has(workId)) {
    const qualified = /^([a-z][a-z0-9-]{0,63}):(.+)$/u.exec(workId);
    descriptors.set(workId, {
      workId,
      sourceId: qualified?.[1] ?? 'ao3',
      nativeWorkId: qualified?.[2] ?? workId,
      title: `Work ${qualified?.[2] ?? workId}`
    });
  }
  return [...descriptors.values()].filter(({ workId }) => workIds.has(workId));
}

async function reconcileRestoredProviderPermission(
  restored: import('../src/retention/service').ProviderSettings | undefined,
  previous: import('../src/retention/service').ProviderSettings | undefined
): Promise<void> {
  if (previous && (!restored || providerOriginPattern(previous.baseUrl) !== providerOriginPattern(restored.baseUrl))) {
    await revokeProviderOrigin(previous.baseUrl);
  }
}

function legacyChapterResult(record: import('../src/retention/service').SavedTransformation): SavedChapterResult {
  return {
    workId: record.workId,
    chapterId: `work-${record.workId}`,
    sourceFingerprint: record.sourceFingerprint,
    transformedHtml: record.transformedHtml,
    instruction: record.instruction,
    guardrails: normalizeTransformationGuardrails(record.guardrails),
    provider: record.provider,
    model: record.model,
    createdAt: record.createdAt,
    rangeJobId: 'legacy-v3',
    adherence: 'not-checked',
    receipt: record.receipt
  };
}

async function migrateLegacyLocalState(): Promise<void> {
  const exported = JSON.parse(await retention.exportBackup()) as { transformations: Array<import('../src/retention/service').SavedTransformation> };
  for (const record of exported.transformations) {
    const existing = await storyData.resultsForWork(record.workId);
    if (!existing.length) await storyData.checkpointChapterVersion(legacyChapterResult(record), undefined, undefined, record.enabled);
    if (!(await storyData.workRetentions()).some(({ workId }) => workId === record.workId)) await storyData.setWorkEnabled(record.workId, record.enabled);
  }
}

async function reconcileLegacyChapterResult(extraction: Extract<import('../src/adapters/types').PageExtraction, { status: 'eligible' }>): Promise<SavedChapterResult[]> {
  const results = await storyData.resultsForWork(extraction.workId);
  if (extraction.sourceId && extraction.sourceId !== 'ao3') return results;
  const synthetic = results.find(({ chapterId }) => chapterId === `work-${extraction.workId}`);
  if (!synthetic) return results;
  const matches = extraction.chapters.filter(({ fingerprint }) => fingerprint === synthetic.sourceFingerprint);
  if (matches.length !== 1) return results;
  if (matches[0]!.chapterId === synthetic.chapterId) return results;
  const legacy = { ...synthetic } as Partial<import('../src/storage/story-data').ChapterVersion>;
  delete legacy.versionId; delete legacy.versionNumber; delete legacy.parentVersionId;
  const reconciled = await storyData.checkpointChapterVersion({ ...legacy as SavedChapterResult, chapterId: matches[0]!.chapterId }, undefined, undefined, await storyData.workEnabled(extraction.workId));
  await storyData.deleteChapterResult(extraction.workId, synthetic.chapterId);
  return [...results.filter(({ chapterId }) => chapterId !== synthetic.chapterId), reconciled];
}

async function revokeProviderOrigin(baseUrl: string): Promise<void> {
  await browser.permissions.remove({ origins: [providerOriginPattern(baseUrl)] });
}

async function saveProvider(provider: Parameters<typeof retention.saveProvider>[0]): Promise<{ ok: true }> {
  if (activeInstructionImprovement || instructionImprovementStarting || providerUtilityInFlight) {
    throw new Error('Provider settings are locked while a provider operation is active.');
  }
  if (!(await retention.preferences()).onboarded) throw new Error('Read and acknowledge the privacy disclosure first.');
  const candidateOrigin = providerOriginPattern(provider.baseUrl);
  if (!(await browser.permissions.contains({ origins: [candidateOrigin] }))) {
    throw new Error('Grant provider origin permission from the Save button first.');
  }
  const previous = await retention.provider();
  const previousOrigin = previous ? providerOriginPattern(previous.baseUrl) : undefined;
  if (previousOrigin && previousOrigin !== candidateOrigin) await browser.permissions.remove({ origins: [previousOrigin] });
  await retention.saveProvider(sameProviderRoute(previous, provider)
    ? provider
    : { ...provider, observedMaxOutputTokens: undefined });
  selectedModelAvailable = true;
  return { ok: true };
}

async function testProvider(provider: Parameters<typeof retention.saveProvider>[0]): Promise<{ ok: true }> {
  if (!(await retention.preferences()).onboarded) throw new Error('Read and acknowledge the privacy disclosure first.');
  const candidateOrigin = providerOriginPattern(provider.baseUrl);
  if (!(await browser.permissions.contains({ origins: [candidateOrigin] }))) {
    throw new Error('Grant provider origin permission from the Test connection button first.');
  }
  await withProviderUtility(() => new OpenAiCompatibleProvider(provider).testConnection());
  return { ok: true };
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
    await withProviderUtility(() => new OpenAiCompatibleProvider(provider).testConnection());
    if (previousOrigin && previousOrigin !== candidateOrigin) await browser.permissions.remove({ origins: [previousOrigin] });
    await retention.saveProvider(sameProviderRoute(previous, provider)
      ? provider
      : { ...provider, observedMaxOutputTokens: undefined });
    selectedModelAvailable = true;
    return { ok: true };
  } catch (error) {
    if (candidateOrigin !== previousOrigin) await browser.permissions.remove({ origins: [candidateOrigin] });
    throw error;
  }
}

async function retainObservedProviderOutputLimit(
  providerAtRequest: Pick<import('../src/retention/service').ProviderSettings, 'baseUrl' | 'model'>,
  observedMaxOutputTokens: number
): Promise<void> {
  const current = await retention.provider();
  if (!current || !sameProviderRoute(current, providerAtRequest)) return;
  const prior = current.observedMaxOutputTokens;
  if (prior !== undefined && prior <= observedMaxOutputTokens) return;
  await retention.saveProvider({ ...current, observedMaxOutputTokens });
}

async function withProviderUtility<T>(operation: () => Promise<T>): Promise<T> {
  if (active || generationStarting || activeRange || rangeStarting || activeInstructionImprovement || instructionImprovementStarting || providerUtilityInFlight) {
    throw new Error('Another provider operation is already active.');
  }
  providerUtilityInFlight += 1;
  try {
    return await operation();
  } finally {
    providerUtilityInFlight -= 1;
  }
}

function providerOperationBusy(): boolean {
  return Boolean(
    active
    || generationStarting
    || activeRange
    || rangeStarting
    || activeInstructionImprovement
    || instructionImprovementStarting
    || providerUtilityInFlight
  );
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
  if (active || generationStarting || activeRange || rangeStarting || activeInstructionImprovement || instructionImprovementStarting || providerUtilityInFlight) {
    return {
      provider: publicProvider(),
      available: selectedModelAvailable,
      pricingKnown: Boolean(provider.pricing),
      warning: 'Provider metadata refresh is deferred while another provider operation is active.'
    };
  }
  if (!isNanoGptEndpoint(provider.baseUrl)) return { provider: publicProvider(), available: true, pricingKnown: Boolean(provider.pricing) };
  try {
    const models = await withProviderUtility(() => new OpenAiCompatibleProvider(provider).listModels());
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

function quickRangeSegments(segments: StorySegment[]): NonNullable<ChapteredWorkSnapshot['chapters'][number]['segments']> {
  let imageIndex = 0;
  return segments.map((segment) => segment.kind === 'html'
    ? segment
    : { kind: 'image' as const, imageIndex: imageIndex++ });
}
