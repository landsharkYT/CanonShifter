import { browser } from 'wxt/browser';
import { ReadingRenderer } from './reading-renderer';
import type { PageExtraction } from './types';
import type { RuntimeMessage, GenerationSession, WorkAcquisitionProgress } from '../messages';
import type { SavedTransformation } from '../retention/service';
import type { ChapterVersion, ReadingSelection, SavedChapterResult } from '../storage/story-data';
import type { ChapteredWorkSnapshot } from '../range/service';
import type { ExportSnapshot } from '../export/reading';
import { captureInlineSelection, type InlineSelectionSurface } from '../inline-editing';
import { transformationSourceText } from '../range/sectioning';

export interface ContentReaderOptions {
  ctx: { onInvalidated(callback: () => void): void };
  extraction: PageExtraction;
  story?: HTMLElement | null;
  indicatorContainer?: HTMLElement | null;
  setNotesHidden?(hidden: boolean): void;
  chapterAnchor?(chapterId: string): { container?: HTMLElement | null; story?: HTMLElement | null };
  prepareRangeSnapshot(): Promise<{ snapshot: ChapteredWorkSnapshot; currentChapterId: string }>;
  prepareExportSnapshot(scope?: import('../export/reading').ExportScope): Promise<{ snapshot: ExportSnapshot; currentChapterId: string }>;
  acquisitionState?(): WorkAcquisitionProgress | undefined;
  cancelAcquisition?(): void;
  visibleChapterId?(): string | undefined;
  projectTransformedHtml?(html: string): string;
  projectTransformedPages?(html: string): string[];
  initialTransformedPage?: number;
  setTransformedPaginationActive?(active: boolean): void;
  sourceInlinePages?(chapterId: string): {
    pages: string[];
    visiblePage: number;
    imageOffset?: number;
    projectLivePage?(root: HTMLElement): string;
  } | undefined;
}

export async function runContentReader(options: ContentReaderOptions): Promise<void> {
    const { extraction, ctx } = options;
    if (extraction.status !== 'eligible') {
      const listener = (message: RuntimeMessage) => message.type === 'page-info'
        ? Promise.resolve({ extraction, state: 'Source' as const })
        : undefined;
      browser.runtime.onMessage.addListener(listener);
      ctx.onInvalidated(() => browser.runtime.onMessage.removeListener(listener));
      return;
    }
    const workId = extraction.workId;
    const currentChapterId = extraction.currentChapterId;
    const extractedChapters = extraction.chapters;
    const story = options.story;
    if (!story) return;
    let saved: SavedTransformation | undefined;
    let chapterResults: SavedChapterResult[] = [];
    let chapterVersions: ChapterVersion[] = [];
    let readingSelections: ReadingSelection[] = [];
    let chapterResultsEnabled = true;
    let state: 'Source' | 'Generating' | 'Transformed' | 'Stale' | 'Unsaved' = 'Source';
    let presentation: 'Source' | 'Transformed' = 'Source';
    let stale = false;
    let paused = false;
    const contentTab = { id: undefined as number | undefined };
    const renderer = new ReadingRenderer(story, document, {
      cancelGeneration: () => { void browser.runtime.sendMessage({ type: 'cancel-transformation' }); },
      showSource: () => { void setPresentation('Source'); },
      showTransformed: () => {
        if ((saved?.enabled || (chapterResultsEnabled && chapterResults.length > 0)) && !stale && !paused) void setPresentation('Transformed');
      },
      openWorkspace: () => { void openRangeWorkspace(); },
      retryRangeSmaller: async () => {
        renderer.setRangeRecoveryError(undefined);
        const result = await browser.runtime.sendMessage({ type: 'retry-range-job-smaller', workId }) as
          { ok: true } | { ok: false; error: string };
        if (!result.ok) renderer.setRangeRecoveryError(result.error);
      },
      indicatorContainer: options.indicatorContainer,
      projectTransformedHtml: options.projectTransformedHtml,
      projectTransformedPages: options.projectTransformedPages,
      initialTransformedPage: options.initialTransformedPage,
      setTransformedPaginationActive: options.setTransformedPaginationActive
    });
    const chapterRenderers = new Map<string, ReadingRenderer>();
    const chapterStories = new Map<string, HTMLElement>();
    const chapterStatuses = new Map<string, HTMLElement>();
    const chapterStatusValues = new Map<string, string>();
    const chapterGenerationJobs = new Map<string, string>();
    const generatingChapterIds = new Set<string>();
    const staleChapterIds = new Set<string>();
    for (const chapter of extractedChapters) {
      const anchor = options.chapterAnchor?.(chapter.chapterId);
      const container = anchor?.container;
      const chapterStory = anchor?.story;
      if (!chapterStory) continue;
      chapterStories.set(chapter.chapterId, chapterStory);
      chapterRenderers.set(chapter.chapterId, chapterStory === story ? renderer : new ReadingRenderer(chapterStory, document, { createIndicator: false }));
      const label = document.createElement('span');
      label.className = 'canonshifter-chapter-status';
      label.setAttribute('role', 'status');
      const sharedStatusRow = extractedChapters.length === 1
        ? document.querySelector<HTMLElement>('#canonshifter-status-row')
        : undefined;
      label.style.cssText = sharedStatusRow
        ? 'display:inline-flex;align-items:center;min-height:2rem;box-sizing:border-box;margin:0;padding:.4rem .7rem;border:1px solid #777;border-radius:999px;font:12px/1 system-ui;background:#fff;color:#222'
        : 'display:inline-flex;align-items:center;min-height:1.5rem;box-sizing:border-box;margin:.25rem .5rem;padding:.25rem .5rem;border:1px solid #777;border-radius:999px;font:12px/1 system-ui;background:#fff;color:#222';
      label.textContent = 'CanonShifter: Source';
      if (sharedStatusRow) sharedStatusRow.prepend(label);
      else (container?.querySelector('.title') ?? chapterStory).before(label);
      chapterStatuses.set(chapter.chapterId, label);
      chapterStatusValues.set(chapter.chapterId, 'Source');
    }

    // Register before awaiting storage so the popup can query the page while
    // restoration is still in progress.
    const listener = (message: RuntimeMessage) => {
      switch (message.type) {
        case 'prepare-range-snapshot': return prepareRangeSnapshot();
        case 'get-inline-selection': return Promise.resolve(captureCurrentInlineSelection());
        case 'prepare-export-snapshot': return prepareExportSnapshot(message.scope);
        case 'get-work-acquisition': return Promise.resolve(options.acquisitionState?.());
        case 'cancel-work-acquisition':
          options.cancelAcquisition?.();
          return Promise.resolve({ ok: true });
        case 'page-info': {
          const visibleChapterId = options.visibleChapterId?.() ?? currentChapterId;
          return Promise.resolve({
            extraction,
            visibleChapterId,
            visibleChapterState: chapterPresentationState(visibleChapterId),
            state,
            saved,
            displayHtml: state === 'Generating' || state === 'Transformed' || state === 'Unsaved'
              ? renderer.currentHtml()
              : undefined,
            presentation,
            chapterResults,
            chapterVersions,
            readingSelections,
            chapterResultsEnabled
          });
        }
        case 'background-activity':
          return Promise.resolve({ ok: true });
        case 'source-access-revoked':
          if (message.sourceId !== extraction.sourceId) return Promise.resolve({ ok: true });
          if (message.pageFamilyId && message.pageFamilyId !== extraction.pageFamilyId) return Promise.resolve({ ok: true });
          options.cancelAcquisition?.();
          paused = true;
          renderer.setProgress(undefined);
          renderer.setCanShowTransformed(false);
          restoreAllChapters();
          setAllChapterStatuses('Source');
          state = 'Source';
          return Promise.resolve({ ok: true });
        case 'apply-chapter-generation': {
          if (message.workId !== workId) return Promise.resolve({ ok: true });
          const completedResult = chapterResults.find(({ chapterId, rangeJobId }) =>
            chapterId === message.chapterId && rangeJobId === message.job.id
          );
          if (completedResult) return Promise.resolve({ ok: true });
          generatingChapterIds.add(message.chapterId);
          chapterGenerationJobs.set(message.chapterId, message.job.id);
          const chapterRenderer = chapterRenderers.get(message.chapterId);
          if (chapterRenderer && presentation === 'Transformed' && !paused) {
            if (message.reset) restoreChapterBaseline(message.chapterId, chapterRenderer);
            else if (message.html) chapterRenderer.applyPartial(message.html);
          }
          setChapterStatus(message.chapterId, 'Generating');
          if (presentation === 'Transformed' && !paused) { renderer.setState('Generating'); state = 'Generating'; }
          return Promise.resolve({ ok: true });
        }
        case 'apply-chapter-result': {
          if (message.result.workId !== workId) return Promise.resolve({ ok: true });
          generatingChapterIds.delete(message.result.chapterId);
          staleChapterIds.delete(message.result.chapterId);
          chapterResults = [...chapterResults.filter(({ chapterId }) => chapterId !== message.result.chapterId), message.result];
          if ('versionId' in message.result) chapterVersions = [...chapterVersions, message.result as ChapterVersion];
          renderer.setCanShowTransformed(chapterResultsEnabled && !paused);
          const sourceChapter = extractedChapters.find(({ chapterId }) => chapterId === message.result.chapterId);
          if (sourceChapter?.fingerprint === message.result.sourceFingerprint && chapterResultsEnabled && !paused && presentation === 'Transformed') {
            chapterRenderers.get(message.result.chapterId)?.apply(message.result.transformedHtml);
          }
          setChapterStatus(message.result.chapterId, sourceChapter?.fingerprint === message.result.sourceFingerprint ? 'Transformed' : 'Stale');
          if (presentation === 'Transformed' && !paused) { renderer.setState('Transformed'); state = 'Transformed'; }
          return Promise.resolve({ ok: true });
        }
        case 'chapter-selection-changed': {
          if (message.workId !== workId) return Promise.resolve({ ok: true });
          chapterResults = [...chapterResults.filter(({ chapterId }) => chapterId !== message.chapterId), ...(message.result ? [message.result] : [])];
          readingSelections = [...readingSelections.filter(({ chapterId }) => chapterId !== message.chapterId), { workId, chapterId: message.chapterId, versionId: message.result?.versionId }];
          const sourceChapter = extractedChapters.find(({ chapterId }) => chapterId === message.chapterId);
          if (message.result && sourceChapter?.fingerprint !== message.result.sourceFingerprint) staleChapterIds.add(message.chapterId);
          else staleChapterIds.delete(message.chapterId);
          const chapterRenderer = chapterRenderers.get(message.chapterId);
          if (presentation === 'Transformed' && chapterResultsEnabled && !paused) {
            if (message.result && sourceChapter?.fingerprint === message.result.sourceFingerprint) chapterRenderer?.apply(message.result.transformedHtml);
            else chapterRenderer?.restore();
          }
          setChapterStatus(message.chapterId, message.result ? (sourceChapter?.fingerprint === message.result.sourceFingerprint ? 'Transformed' : 'Stale') : 'Source');
          return Promise.resolve({ ok: true });
        }
        case 'apply':
          generatingChapterIds.delete(currentChapterId);
          if (message.saved) { saved = message.saved; stale = false; presentation = 'Transformed'; renderer.setCanShowTransformed(!paused); }
          if (paused) { restoreAllChapters(); setAllChapterStatuses('Source'); state = 'Source'; return Promise.resolve({ ok: true }); }
          renderer.apply(message.html, message.unsaved ? 'Unsaved' : 'Transformed');
          setChapterStatus(currentChapterId, message.unsaved ? 'Generating' : 'Transformed');
          state = message.unsaved ? 'Unsaved' : 'Transformed';
          return Promise.resolve({ ok: true });
        case 'apply-state':
          if (message.state === 'Generating') generatingChapterIds.add(currentChapterId);
          else generatingChapterIds.delete(currentChapterId);
          renderer.setState(message.state); state = message.state; return Promise.resolve({ ok: true });
        case 'apply-generation':
          if (message.session.workId !== workId) return Promise.resolve({ ok: true });
          if (message.session.status === 'active') generatingChapterIds.add(currentChapterId);
          else generatingChapterIds.delete(currentChapterId);
          renderer.setProgress(message.session);
          if (message.html && message.session.status === 'active' && !paused) renderer.applyPartial(message.html);
          if (message.session.status === 'active' && !paused) state = 'Generating';
          if (message.session.status === 'completed') {
            if (message.html && !paused) {
              presentation = 'Transformed';
              renderer.setCanShowTransformed(true);
              renderer.apply(message.html, 'Transformed');
              setChapterStatus(currentChapterId, 'Transformed');
              state = 'Transformed';
            }
            setTimeout(() => renderer.setProgress(undefined), 10_000);
          }
          if (message.session.status === 'failed' || message.session.status === 'cancelled') {
            if (message.baselineState === 'Transformed' && message.baselineHtml && !paused) {
              renderer.apply(message.baselineHtml, 'Transformed');
              state = 'Transformed';
            } else if (message.baselineState === 'Unsaved' && message.baselineHtml && !paused) {
              renderer.apply(message.baselineHtml, 'Unsaved');
              state = 'Unsaved';
            } else {
              restoreAllChapters();
              setAllChapterStatuses('Source');
              state = 'Source';
            }
          }
          return Promise.resolve({ ok: true });
        case 'restore-baseline':
          generatingChapterIds.delete(currentChapterId);
          renderer.setProgress(undefined);
          if (message.state === 'Source' || !message.html) {
            restoreAllChapters();
            setAllChapterStatuses('Source');
            state = 'Source';
          } else {
            renderer.apply(message.html, message.state);
            state = message.state;
          }
          return Promise.resolve({ ok: true });
        case 'restore-source': generatingChapterIds.delete(currentChapterId); renderer.setProgress(undefined); restoreAllChapters(); setAllChapterStatuses('Source'); state = 'Source'; return Promise.resolve({ ok: true });
        case 'restore-saved':
          renderer.setProgress(undefined);
          if (saved?.enabled && presentation === 'Transformed' && !stale && !paused) { renderer.apply(saved.transformedHtml); state = 'Transformed'; }
          return Promise.resolve({ ok: true });
        case 'global-pause-changed':
          paused = message.paused;
          renderer.setProgress(undefined);
          renderer.setCanShowTransformed(Boolean(saved?.enabled || (chapterResultsEnabled && chapterResults.length)) && !stale && !paused);
          if (paused) { restoreAllChapters(); setAllChapterStatuses('Source'); state = 'Source'; }
          else if (stale) { renderer.setState('Stale'); state = 'Stale'; }
          else if (presentation === 'Transformed' && !stale) {
            if (saved?.enabled) renderer.apply(saved.transformedHtml);
            if (chapterResultsEnabled) applyAvailableChapterResults();
            if (saved?.enabled || (chapterResultsEnabled && chapterResults.length)) state = 'Transformed';
          }
          return Promise.resolve({ ok: true });
        case 'page-presentation-changed':
          if (message.workId !== extraction.workId) return Promise.resolve({ ok: true });
          presentation = message.presentation;
          if (presentation === 'Source') { restoreAllChapters(); setAllChapterStatuses('Source'); state = 'Source'; }
          else if (!stale && !paused) {
            if (saved?.enabled) renderer.apply(saved.transformedHtml);
            if (chapterResultsEnabled) applyAvailableChapterResults();
            if (saved?.enabled || chapterResults.length) state = 'Transformed';
          }
          return Promise.resolve({ ok: true });
        case 'range-job-updated':
          if (message.job.workId !== workId) return Promise.resolve({ ok: true });
          renderer.setRangeJob(message.job);
          for (const [chapterId, chapterState] of Object.entries(message.job.chapterStates)) {
            if (chapterState.status === 'generating') generatingChapterIds.add(chapterId);
            else generatingChapterIds.delete(chapterId);
            const label = ({ source: 'Source', generating: 'Generating', transformed: 'Transformed', 'needs-review': 'Needs review', skipped: 'Skipped', failed: 'Failed' })[chapterState.status];
            setChapterStatus(chapterId, label);
          }
          if (
            message.job.status === 'completed'
            && message.job.chapterStates[currentChapterId]?.status === 'transformed'
            && chapterGenerationJobs.get(currentChapterId) === message.job.id
          ) {
            const completedResult = chapterResults.find(({ chapterId, rangeJobId }) =>
              chapterId === currentChapterId && rangeJobId === message.job.id
            );
            const sourceChapter = extractedChapters.find(({ chapterId }) => chapterId === currentChapterId);
            if (completedResult && sourceChapter?.fingerprint === completedResult.sourceFingerprint && chapterResultsEnabled && presentation === 'Transformed' && !paused) {
              chapterRenderers.get(currentChapterId)?.apply(completedResult.transformedHtml);
              renderer.setState('Transformed');
              state = 'Transformed';
            }
            chapterGenerationJobs.delete(currentChapterId);
          }
          return Promise.resolve({ ok: true });
        case 'transformation-enabled-changed':
          if (message.workId !== extraction.workId) return Promise.resolve({ ok: true });
          chapterResultsEnabled = message.enabled;
          if (saved) saved = { ...saved, enabled: message.enabled };
          renderer.setCanShowTransformed(message.enabled && Boolean(saved || chapterResults.length) && !stale && !paused);
          if (!message.enabled) { presentation = 'Source'; restoreAllChapters(); setAllChapterStatuses('Source'); state = 'Source'; }
          else if (message.present && !stale && !paused) {
            presentation = 'Transformed';
            if (saved) renderer.apply(saved.transformedHtml);
            applyAvailableChapterResults();
            state = 'Transformed';
          }
          return Promise.resolve({ ok: true });
        case 'forget-saved':
          if (message.workId === workId) {
            saved = undefined; chapterResults = []; staleChapterIds.clear(); presentation = 'Source'; renderer.setCanShowTransformed(false); restoreAllChapters(); state = 'Source';
          }
          return Promise.resolve({ ok: true });
        case 'forget-chapter-results':
          if (message.workId !== workId) return Promise.resolve({ ok: true });
          chapterResults = chapterResults.filter(({ chapterId }) => !message.chapterIds.includes(chapterId));
          for (const chapterId of message.chapterIds) staleChapterIds.delete(chapterId);
          for (const chapterId of message.chapterIds) chapterRenderers.get(chapterId)?.restore();
          for (const chapterId of message.chapterIds) setChapterStatus(chapterId, 'Source');
          if (!chapterResults.length && !saved) { presentation = 'Source'; state = 'Source'; }
          return Promise.resolve({ ok: true });
        case 'sync-saved-transformation':
          if (message.workId !== extraction.workId) return Promise.resolve({ ok: true });
          saved = message.saved;
          stale = message.stale;
          presentation = message.presentation;
          renderer.setCanShowTransformed(Boolean(saved?.enabled || (chapterResultsEnabled && chapterResults.length)) && !stale && !paused);
          return Promise.resolve({ ok: true });
        case 'set-notes-hidden': options.setNotesHidden?.(message.hidden); return Promise.resolve({ ok: true });
        default: return undefined;
      }
    };
    browser.runtime.onMessage.addListener(listener);
    ctx.onInvalidated(() => {
      browser.runtime.onMessage.removeListener(listener);
      document.querySelector('#canonshifter-status-row')?.remove();
      document.querySelector('#canonshifter-indicator')?.remove();
    });

    const restored = await browser.runtime.sendMessage({ type: 'restore', extraction }) as {
      preferences: { paused: boolean; notesHidden: boolean; onboarded: boolean };
      result: { status: 'none' } | { status: 'saved' | 'stale'; record: SavedTransformation };
      generation?: {
        session: GenerationSession;
        html?: string;
        baselineState?: 'Source' | 'Transformed' | 'Unsaved';
        baselineHtml?: string;
      };
      presentation?: 'Source' | 'Transformed';
      tabId?: number;
      chapterResults?: SavedChapterResult[];
      staleChapterIds?: string[];
      chapterVersions?: ChapterVersion[];
      readingSelections?: ReadingSelection[];
      chapterResultsEnabled?: boolean;
      rangeJob?: import('../range/service').RangeJob;
    };
    contentTab.id = restored.tabId;
    paused = restored.preferences.paused;
    chapterResults = restored.chapterResults ?? [];
    chapterVersions = restored.chapterVersions ?? [];
    readingSelections = restored.readingSelections ?? [];
    chapterResultsEnabled = restored.chapterResultsEnabled !== false;
    presentation = restored.presentation ?? (
      (restored.result.status === 'saved' && restored.result.record.enabled)
      || (restored.chapterResultsEnabled !== false && chapterResults.length > 0)
        ? 'Transformed'
        : 'Source'
    );
    options.setNotesHidden?.(restored.preferences.notesHidden);
    if (!paused && restored.chapterResultsEnabled !== false && presentation === 'Transformed') {
      applyAvailableChapterResults();
      if (chapterResults.length) state = 'Transformed';
    }
    if (restored.result.status === 'saved' && !chapterResults.length) {
      saved = restored.result.record;
      renderer.setCanShowTransformed(Boolean(saved.enabled || (chapterResultsEnabled && chapterResults.length)) && !paused);
      if (!restored.preferences.paused && saved.enabled && presentation === 'Transformed') {
        renderer.apply(saved.transformedHtml);
        state = 'Transformed';
      }
    } else if (restored.result.status === 'stale' && !chapterResults.length) {
      saved = restored.result.record;
      stale = true;
      renderer.setCanShowTransformed(false);
      if (!paused) {
        renderer.setState('Stale');
        state = 'Stale';
      }
    }
    if (restored.result.status === 'none' && chapterResults.length) {
      renderer.setCanShowTransformed(chapterResultsEnabled && !paused);
    }
    for (const chapterId of restored.staleChapterIds ?? []) {
      staleChapterIds.add(chapterId);
      setChapterStatus(chapterId, 'Stale');
    }
    if (!paused && restored.staleChapterIds?.includes(currentChapterId)) {
      renderer.setCanShowTransformed(false);
      renderer.setState('Stale');
      state = 'Stale';
    }
    if (restored.rangeJob) {
      renderer.setRangeJob(restored.rangeJob);
      for (const [chapterId, chapterState] of Object.entries(restored.rangeJob.chapterStates)) {
        if (chapterState.status === 'generating') generatingChapterIds.add(chapterId);
        const label = ({ source: 'Source', generating: 'Generating', transformed: 'Transformed', 'needs-review': 'Needs review', skipped: 'Skipped', failed: 'Failed' })[chapterState.status];
        setChapterStatus(chapterId, label);
      }
    }
    if (restored.generation?.session.status === 'active') {
      generatingChapterIds.add(currentChapterId);
      if (restored.generation.baselineState === 'Source') renderer.restore();
      else if (restored.generation.baselineState && restored.generation.baselineHtml) {
        renderer.apply(restored.generation.baselineHtml, restored.generation.baselineState);
      }
      renderer.setProgress(restored.generation.session);
      if (restored.generation.html) renderer.applyPartial(restored.generation.html);
      else renderer.setState('Generating');
      state = 'Generating';
    }

    async function setPresentation(next: 'Source' | 'Transformed'): Promise<void> {
      presentation = next;
      if (next === 'Source') { restoreAllChapters(); setAllChapterStatuses('Source'); state = 'Source'; }
      else if (!stale && !paused) {
        if (saved?.enabled) renderer.apply(saved.transformedHtml);
        if (chapterResultsEnabled) applyAvailableChapterResults();
        if (saved?.enabled || chapterResults.length) state = 'Transformed';
      }
      if (contentTab.id) await browser.runtime.sendMessage({ type: 'set-page-presentation', tabId: contentTab.id, workId, presentation: next });
    }

    function restoreAllChapters(): void {
      const unique = new Set(chapterRenderers.values());
      unique.add(renderer);
      for (const chapterRenderer of unique) chapterRenderer.restore();
    }

    function applyAvailableChapterResults(): void {
      for (const result of chapterResults) {
        const sourceChapter = extractedChapters.find(({ chapterId }) => chapterId === result.chapterId);
        if (sourceChapter?.fingerprint === result.sourceFingerprint) {
          chapterRenderers.get(result.chapterId)?.apply(result.transformedHtml);
          setChapterStatus(result.chapterId, 'Transformed');
        } else if (sourceChapter) setChapterStatus(result.chapterId, 'Stale');
      }
    }

    function restoreChapterBaseline(chapterId: string, chapterRenderer: ReadingRenderer): void {
      chapterRenderer.restore();
      if (!chapterResultsEnabled) return;
      const sourceChapter = extractedChapters.find((chapter) => chapter.chapterId === chapterId);
      const prior = chapterResults.find((result) =>
        result.chapterId === chapterId && result.sourceFingerprint === sourceChapter?.fingerprint
      );
      if (prior) chapterRenderer.apply(prior.transformedHtml);
    }

    function setChapterStatus(chapterId: string, next: string): void {
      chapterStatusValues.set(chapterId, next);
      const label = chapterStatuses.get(chapterId);
      if (label) label.textContent = `CanonShifter: ${next}`;
    }

    function setAllChapterStatuses(next: string): void {
      for (const chapterId of chapterStatuses.keys()) setChapterStatus(chapterId, next);
    }

    function chapterPresentationState(chapterId: string): 'Source' | 'Generating' | 'Transformed' | 'Stale' | 'Unsaved' | 'Failed' | 'Needs review' | 'Skipped' {
      if (paused || presentation === 'Source') return 'Source';
      if (chapterId === currentChapterId && state === 'Unsaved') return 'Unsaved';
      if (generatingChapterIds.has(chapterId) || chapterStatusValues.get(chapterId) === 'Generating') return 'Generating';
      switch (chapterStatusValues.get(chapterId)) {
        case 'Failed': return 'Failed';
        case 'Needs review': return 'Needs review';
        case 'Skipped': return 'Skipped';
      }
      if (staleChapterIds.has(chapterId) || (chapterId === currentChapterId && stale)) return 'Stale';
      const chapter = extractedChapters.find((candidate) => candidate.chapterId === chapterId);
      const result = chapterResults.find((candidate) =>
        candidate.chapterId === chapterId && candidate.sourceFingerprint === chapter?.fingerprint
      );
      if (chapterResultsEnabled && result) return 'Transformed';
      if (chapterId === currentChapterId && saved && !stale) return 'Transformed';
      return 'Source';
    }

    function captureCurrentInlineSelection() {
      const surfaces: InlineSelectionSurface[] = [];
      for (const chapter of extractedChapters) {
        const root = chapterStories.get(chapter.chapterId);
        if (!root) continue;
        const chapterState = chapterPresentationState(chapter.chapterId);
        if (!['Source', 'Transformed'].includes(chapterState)) continue;
        const result = chapterResults.find((candidate) =>
          candidate.chapterId === chapter.chapterId && candidate.sourceFingerprint === chapter.fingerprint
        );
        const transformed = chapterState === 'Transformed' ? chapterRenderers.get(chapter.chapterId)?.inlinePages() : undefined;
        if (transformed && result) {
          surfaces.push({
            chapterId: chapter.chapterId,
            root,
            baseKind: 'version',
            ...('versionId' in result ? { baseVersionId: (result as ChapterVersion).versionId } : {}),
            sourceFingerprint: chapter.fingerprint,
            pages: transformed.pages,
            visiblePage: transformed.visiblePage
          });
          continue;
        }
        let imageIndex = 0;
        const sourcePages = options.sourceInlinePages?.(chapter.chapterId) ?? {
          pages: [transformationSourceText(chapter.modelText, chapter.segments.map((segment) => segment.kind === 'html'
            ? segment
            : { kind: 'image' as const, imageIndex: imageIndex++ }))],
          visiblePage: 1
        };
        surfaces.push({
          chapterId: chapter.chapterId,
          root,
          baseKind: 'source',
          sourceFingerprint: chapter.fingerprint,
          ...sourcePages
        });
      }
      return captureInlineSelection(globalThis.getSelection(), surfaces);
    }

    async function prepareRangeSnapshot(): Promise<{ snapshot: ChapteredWorkSnapshot; currentChapterId: string }> {
      return options.prepareRangeSnapshot();
    }

    async function prepareExportSnapshot(scope?: import('../export/reading').ExportScope): Promise<{ snapshot: ExportSnapshot; currentChapterId: string }> {
      return options.prepareExportSnapshot(scope);
    }

    async function openRangeWorkspace(): Promise<void> {
      const prepared = await prepareRangeSnapshot();
      await browser.runtime.sendMessage({ type: 'open-range-workspace', ...prepared, sourceTabId: contentTab.id });
    }
}
