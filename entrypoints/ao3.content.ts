import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { acquireAo3EntireWork, extractAo3Work, toChapteredWorkSnapshot } from '../src/ao3/extract';
import { Ao3Renderer } from '../src/ao3/render';
import type { RuntimeMessage } from '../src/messages';
import type { GenerationSession } from '../src/messages';
import type { SavedTransformation } from '../src/retention/service';
import type { ChapterVersion, ReadingSelection, SavedChapterResult } from '../src/storage/story-data';

declare const __CANONSHIFTER_E2E__: boolean;
declare const __CANONSHIFTER_EVIDENCE_FIXTURES__: boolean;
const localFixturesEnabled = __CANONSHIFTER_E2E__ || __CANONSHIFTER_EVIDENCE_FIXTURES__;

export default defineContentScript({
  matches: [
    'https://archiveofourown.org/works/*',
    ...(localFixturesEnabled ? ['http://127.0.0.1/works/*'] : [])
  ],
  main: async (ctx) => {
    const extraction = await extractAo3Work(
      document,
      location.href,
      localFixturesEnabled ? ['archiveofourown.org', '127.0.0.1'] : undefined
    );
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
    const story = document.querySelector<HTMLElement>('#chapters .userstuff[role="article"], #chapters .userstuff');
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
    const renderer = new Ao3Renderer(story, document, {
      cancelGeneration: () => { void browser.runtime.sendMessage({ type: 'cancel-transformation' }); },
      showSource: () => { void setPresentation('Source'); },
      showTransformed: () => {
        if ((saved?.enabled || (chapterResultsEnabled && chapterResults.length > 0)) && !stale && !paused) void setPresentation('Transformed');
      },
      openWorkspace: () => { void openRangeWorkspace(); }
    });
    const chapterRenderers = new Map<string, Ao3Renderer>();
    const chapterStatuses = new Map<string, HTMLElement>();
    for (const chapter of extractedChapters) {
      const container = [...document.querySelectorAll<HTMLElement>('#chapters > .chapter')]
        .find((element) => element.id === `chapter-${chapter.chapterId}`)
        ?? (extractedChapters.length === 1 ? document.querySelector<HTMLElement>('#chapters') : undefined);
      const chapterStory = container?.querySelector<HTMLElement>(':scope > .userstuff[role="article"], :scope > .userstuff, .userstuff[role="article"]');
      if (!chapterStory) continue;
      chapterRenderers.set(chapter.chapterId, chapterStory === story ? renderer : new Ao3Renderer(chapterStory, document, { createIndicator: false }));
      const label = document.createElement('span');
      label.className = 'canonshifter-chapter-status';
      label.setAttribute('role', 'status');
      label.style.cssText = 'display:inline-block;margin:.25rem .5rem;padding:.15rem .45rem;border:1px solid #777;border-radius:999px;font:12px system-ui;background:#fff;color:#222';
      label.textContent = 'CanonShifter: Source';
      (container?.querySelector('.title') ?? chapterStory).before(label);
      chapterStatuses.set(chapter.chapterId, label);
    }

    // Register before awaiting storage so the popup can query the page while
    // restoration is still in progress.
    const listener = (message: RuntimeMessage) => {
      switch (message.type) {
        case 'prepare-range-snapshot': return prepareRangeSnapshot();
        case 'prepare-export-snapshot': return prepareExportSnapshot();
        case 'page-info': return Promise.resolve({
          extraction,
          state,
          saved,
          displayHtml: state === 'Transformed' || state === 'Unsaved' ? renderer.currentHtml() : undefined,
          presentation,
          chapterResults,
          chapterVersions,
          readingSelections,
          chapterResultsEnabled
        });
        case 'apply-chapter-generation': {
          if (message.workId !== workId) return Promise.resolve({ ok: true });
          const chapterRenderer = chapterRenderers.get(message.chapterId);
          if (chapterRenderer && message.html && presentation === 'Transformed' && !paused) chapterRenderer.applyPartial(message.html);
          setChapterStatus(message.chapterId, 'Generating');
          if (presentation === 'Transformed' && !paused) { renderer.setState('Generating'); state = 'Generating'; }
          return Promise.resolve({ ok: true });
        }
        case 'apply-chapter-result': {
          if (message.result.workId !== workId) return Promise.resolve({ ok: true });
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
          const chapterRenderer = chapterRenderers.get(message.chapterId);
          if (presentation === 'Transformed' && chapterResultsEnabled && !paused) {
            if (message.result && sourceChapter?.fingerprint === message.result.sourceFingerprint) chapterRenderer?.apply(message.result.transformedHtml);
            else chapterRenderer?.restore();
          }
          setChapterStatus(message.chapterId, message.result ? (sourceChapter?.fingerprint === message.result.sourceFingerprint ? 'Transformed' : 'Stale') : 'Source');
          return Promise.resolve({ ok: true });
        }
        case 'apply':
          if (message.saved) { saved = message.saved; stale = false; presentation = 'Transformed'; renderer.setCanShowTransformed(!paused); }
          if (paused) { restoreAllChapters(); setAllChapterStatuses('Source'); state = 'Source'; return Promise.resolve({ ok: true }); }
          renderer.apply(message.html, message.unsaved ? 'Unsaved' : 'Transformed');
          setChapterStatus(currentChapterId, message.unsaved ? 'Generating' : 'Transformed');
          state = message.unsaved ? 'Unsaved' : 'Transformed';
          return Promise.resolve({ ok: true });
        case 'apply-state': renderer.setState(message.state); state = message.state; return Promise.resolve({ ok: true });
        case 'apply-generation':
          if (message.session.workId !== workId) return Promise.resolve({ ok: true });
          renderer.setProgress(message.session);
          if (message.html && message.session.status === 'active' && !paused) renderer.applyPartial(message.html);
          if (message.session.status === 'active' && !paused) state = 'Generating';
          if (message.session.status === 'completed') {
            setTimeout(() => renderer.setProgress(undefined), 10_000);
          }
          return Promise.resolve({ ok: true });
        case 'restore-baseline':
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
        case 'restore-source': renderer.setProgress(undefined); restoreAllChapters(); setAllChapterStatuses('Source'); state = 'Source'; return Promise.resolve({ ok: true });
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
          for (const [chapterId, chapterState] of Object.entries(message.job.chapterStates)) {
            const label = ({ source: 'Source', generating: 'Generating', transformed: 'Transformed', 'needs-review': 'Needs review', skipped: 'Skipped', failed: 'Failed' })[chapterState.status];
            setChapterStatus(chapterId, label);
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
            saved = undefined; chapterResults = []; presentation = 'Source'; renderer.setCanShowTransformed(false); restoreAllChapters(); state = 'Source';
          }
          return Promise.resolve({ ok: true });
        case 'forget-chapter-results':
          if (message.workId !== workId) return Promise.resolve({ ok: true });
          chapterResults = chapterResults.filter(({ chapterId }) => !message.chapterIds.includes(chapterId));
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
        case 'set-notes-hidden': renderer.setNotesHidden(message.hidden); return Promise.resolve({ ok: true });
        default: return undefined;
      }
    };
    browser.runtime.onMessage.addListener(listener);
    ctx.onInvalidated(() => {
      browser.runtime.onMessage.removeListener(listener);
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
      rangeJob?: import('../src/range/service').RangeJob;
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
    renderer.setNotesHidden(restored.preferences.notesHidden);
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
    for (const chapterId of restored.staleChapterIds ?? []) setChapterStatus(chapterId, 'Stale');
    if (!paused && restored.staleChapterIds?.includes(currentChapterId)) {
      renderer.setCanShowTransformed(false);
      renderer.setState('Stale');
      state = 'Stale';
    }
    if (restored.rangeJob) {
      for (const [chapterId, chapterState] of Object.entries(restored.rangeJob.chapterStates)) {
        const label = ({ source: 'Source', generating: 'Generating', transformed: 'Transformed', 'needs-review': 'Needs review', skipped: 'Skipped', failed: 'Failed' })[chapterState.status];
        setChapterStatus(chapterId, label);
      }
    }
    if (restored.generation?.session.status === 'active') {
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

    function setChapterStatus(chapterId: string, next: string): void {
      const label = chapterStatuses.get(chapterId);
      if (label) label.textContent = `CanonShifter: ${next}`;
    }

    function setAllChapterStatuses(next: string): void {
      for (const chapterId of chapterStatuses.keys()) setChapterStatus(chapterId, next);
    }

    async function prepareRangeSnapshot(): Promise<{ snapshot: import('../src/range/service').ChapteredWorkSnapshot; currentChapterId: string }> {
      const entire = await acquireAo3EntireWork(
        workId, location.href, globalThis.fetch.bind(globalThis),
        localFixturesEnabled ? ['archiveofourown.org', '127.0.0.1'] : undefined
      );
      if (entire.status !== 'eligible') throw new Error('CanonShifter could not read AO3 Entire Work view.');
      return { snapshot: toChapteredWorkSnapshot(entire), currentChapterId };
    }

    async function prepareExportSnapshot(): Promise<{ snapshot: import('../src/export/reading').ExportSnapshot; currentChapterId: string }> {
      const entire = await acquireAo3EntireWork(
        workId, location.href, globalThis.fetch.bind(globalThis),
        localFixturesEnabled ? ['archiveofourown.org', '127.0.0.1'] : undefined
      );
      if (entire.status !== 'eligible' || !entire.exportSnapshot) throw new Error('CanonShifter could not prepare this work for export.');
      return { snapshot: entire.exportSnapshot, currentChapterId };
    }

    async function openRangeWorkspace(): Promise<void> {
      const prepared = await prepareRangeSnapshot();
      await browser.runtime.sendMessage({ type: 'open-range-workspace', ...prepared, sourceTabId: contentTab.id });
    }
  }
});
