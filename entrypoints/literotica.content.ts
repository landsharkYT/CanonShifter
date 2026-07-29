import { defineContentScript } from 'wxt/utils/define-content-script';
import { browser } from 'wxt/browser';
import { runContentReader } from '../src/adapters/run-content-reader';
import {
  acquireLiteroticaSubmission,
  acquireLiteroticaWork,
  extractLiteroticaPage,
  projectLiteroticaInlinePage,
  literoticaStoryControlBoundaries,
  type LiteroticaExtraction
} from '../src/literotica/extract';
import type { RuntimeMessage, WorkAcquisitionProgress } from '../src/messages';
import { literoticaPages, literoticaReadingPages } from '../src/literotica/pagination';
import { transformationSourceText } from '../src/range/sectioning';

declare const __CANONSHIFTER_E2E__: boolean;

export default defineContentScript({
  matches: [
    'https://www.literotica.com/s/*',
    'https://classic.literotica.com/s/*',
    ...(__CANONSHIFTER_E2E__
      ? ['http://127.0.0.1/literotica-current/s/*', 'http://127.0.0.1/literotica-classic/s/*']
      : [])
  ],
  registration: 'runtime',
  main: async (ctx) => {
    const access = await browser.runtime.sendMessage({
      type: 'get-source-access',
      sourceId: 'literotica'
    }).catch(() => ({ enabled: true })) as { enabled?: boolean };
    if (access.enabled === false) return;

    const page = await extractLiteroticaPage(document, location.href, __CANONSHIFTER_E2E__);
    let acquisitionController: AbortController | undefined;
    let acquisitionProgress: WorkAcquisitionProgress | undefined;
    let extraction: LiteroticaExtraction = page;
    if (page.status === 'eligible' && !page.reader.complete) {
      acquisitionController = new AbortController();
      acquisitionProgress = { completed: 1, total: page.reader.pageCount, chapterOrdinal: page.reader.series?.ordinal ?? 1 };
      const acquisitionListener = (message: RuntimeMessage) => {
        switch (message.type) {
          case 'page-info':
            return Promise.resolve({
              extraction: { status: 'ineligible' as const, reason: 'acquiring-complete-submission' },
              acquisition: acquisitionProgress,
              state: 'Source' as const
            });
          case 'get-work-acquisition': return Promise.resolve(acquisitionProgress);
          case 'cancel-work-acquisition':
            acquisitionController?.abort(new DOMException('Work preparation was cancelled.', 'AbortError'));
            return Promise.resolve({ ok: true });
          default: return undefined;
        }
      };
      browser.runtime.onMessage.addListener(acquisitionListener);
      ctx.onInvalidated(() => acquisitionController?.abort(new DOMException('The Literotica page changed.', 'AbortError')));
      try {
        extraction = await acquireLiteroticaSubmission(page, {
          signal: acquisitionController.signal,
          allowLoopbackFixtureRoutes: __CANONSHIFTER_E2E__,
          onProgress(update) {
            acquisitionProgress = {
              completed: update.completed,
              total: update.total,
              chapterOrdinal: page.reader.series?.ordinal ?? 1
            };
          }
        });
      } catch {
        extraction = { status: 'ineligible', reason: 'complete-submission-unavailable' };
      } finally {
        browser.runtime.onMessage.removeListener(acquisitionListener);
        acquisitionController = undefined;
        acquisitionProgress = undefined;
      }
    }

    if (extraction.status === 'eligible') {
      reloadAfterClientSideReaderNavigation(ctx, extraction.reader.currentPage);
    }

    const story = literoticaStoryBody(document);
    async function acquireWork() {
      if (extraction.status !== 'eligible') throw new Error('CanonShifter could not read this complete Literotica submission.');
      if (acquisitionController) throw new Error('CanonShifter is already preparing this Literotica Work.');
      acquisitionController = new AbortController();
      acquisitionProgress = {
        completed: 1,
        total: extraction.reader.series?.count ?? 1,
        chapterOrdinal: extraction.reader.series?.ordinal ?? 1
      };
      try {
        return await acquireLiteroticaWork(extraction, {
          signal: acquisitionController.signal,
          allowLoopbackFixtureRoutes: __CANONSHIFTER_E2E__,
          onProgress(update) {
            acquisitionProgress = {
              completed: update.completed,
              total: update.total,
              chapterOrdinal: update.chapterOrdinal
            };
          }
        });
      } finally {
        acquisitionController = undefined;
      }
    }

    await runContentReader({
      ctx,
      extraction,
      story,
      indicatorContainer: story?.parentElement,
      visibleChapterId: () => extraction.status === 'eligible' ? extraction.currentChapterId : undefined,
      projectTransformedPages: (html) => literoticaReadingPages(html),
      initialTransformedPage: extraction.status === 'eligible' ? extraction.reader.currentPage : 1,
      sourceInlinePages(chapterId) {
        if (extraction.status !== 'eligible' || chapterId !== extraction.currentChapterId) return undefined;
        let imageIndex = 0;
        const structured = transformationSourceText(extraction.modelText, extraction.segments.map((segment) => segment.kind === 'html'
          ? segment
          : { kind: 'image' as const, imageIndex: imageIndex++ }));
        const pages = literoticaPages(structured);
        const visiblePage = extraction.reader.currentPage;
        const imageOffset = pages.slice(0, visiblePage - 1)
          .reduce((total, value) => total + [...value.matchAll(/\[\[IMAGE:\d+\]\]/gu)].length, 0);
        return { pages, visiblePage, imageOffset, projectLivePage: projectLiteroticaInlinePage };
      },
      setTransformedPaginationActive: (active) => setNativeLiteroticaPaginationHidden(document, active),
      setNotesHidden(hidden) {
        document.querySelectorAll<HTMLElement>(
          '[data-author-note], .author-note, [class*="_author_note_"], [class*="_author-note_"]'
        ).forEach((note) => { note.hidden = hidden; });
      },
      chapterAnchor(chapterId) {
        if (extraction.status !== 'eligible' || chapterId !== extraction.currentChapterId) return {};
        return { container: story?.parentElement, story };
      },
      async prepareRangeSnapshot() {
        if (extraction.status !== 'eligible') throw new Error('CanonShifter could not prepare this Literotica Work.');
        const acquired = await acquireWork();
        const { exportSnapshot, ...snapshot } = acquired;
        void exportSnapshot;
        return { snapshot, currentChapterId: extraction.currentChapterId };
      },
      async prepareExportSnapshot(scope) {
        if (extraction.status !== 'eligible') throw new Error('CanonShifter could not prepare this Literotica Work for export.');
        if (scope === 'current-chapter') {
          return { snapshot: extraction.exportSnapshot, currentChapterId: extraction.currentChapterId };
        }
        const acquired = await acquireWork();
        if (acquired.chapters.some(({ availability }) => availability === 'unavailable')) {
          throw new Error('The entire Literotica Series cannot be exported while a part is unavailable.');
        }
        return { snapshot: acquired.exportSnapshot, currentChapterId: extraction.currentChapterId };
      },
      acquisitionState: () => acquisitionController ? acquisitionProgress : undefined,
      cancelAcquisition: () => acquisitionController?.abort(new DOMException('Work preparation was cancelled.', 'AbortError'))
    });
  }
});

function setNativeLiteroticaPaginationHidden(document: Document, hidden: boolean): void {
  document.querySelectorAll<HTMLElement>('nav[class*="_pagination_"], nav[aria-label*="page" i], .b-pager').forEach((pager) => {
    if (hidden) {
      if (!pager.hasAttribute('data-canonshifter-was-hidden')) {
        pager.setAttribute('data-canonshifter-was-hidden', pager.hidden ? 'true' : 'false');
      }
      pager.hidden = true;
    } else {
      pager.hidden = pager.getAttribute('data-canonshifter-was-hidden') === 'true';
      pager.removeAttribute('data-canonshifter-was-hidden');
    }
  });
}

function reloadAfterClientSideReaderNavigation(
  ctx: { onInvalidated(callback: () => void): void },
  initialPage: number
): void {
  const initialPath = location.pathname;
  let reloadRequested = false;
  const changed = () => {
    if (reloadRequested) return;
    const page = pageNumberFrom(location.href);
    if (location.pathname === initialPath && page === initialPage) return;
    reloadRequested = true;
    location.reload();
  };
  const afterClick = (event: Event) => {
    const target = event.target instanceof Element ? event.target.closest('a[href]') : undefined;
    if (!target) return;
    setTimeout(changed, 0);
  };
  const timer = setInterval(changed, 100);
  addEventListener('popstate', changed);
  document.addEventListener('click', afterClick, true);
  ctx.onInvalidated(() => {
    clearInterval(timer);
    removeEventListener('popstate', changed);
    document.removeEventListener('click', afterClick, true);
  });
}

function pageNumberFrom(value: string): number | undefined {
  try {
    const raw = new URL(value).searchParams.get('page');
    const page = raw === null ? 1 : Number(raw);
    return Number.isSafeInteger(page) && page > 0 ? page : undefined;
  } catch {
    return undefined;
  }
}

function literoticaStoryBody(document: Document): HTMLElement | null {
  const current = document.querySelector<HTMLElement>('[data-story-body], div[class^="_article__content_"]');
  const classic = document.querySelector<HTMLElement>('div.aa_ht, div.b-story-body-x');
  const container = current ?? classic;
  if (!container) return null;
  const onlyElement = [...container.children].length === 1 ? container.firstElementChild : undefined;
  const story = onlyElement instanceof HTMLElement && onlyElement.tagName === 'DIV' ? onlyElement : container;
  return isolateLiteroticaStoryControls(story);
}

function isolateLiteroticaStoryControls(story: HTMLElement): HTMLElement {
  const boundaries = literoticaStoryControlBoundaries(story);
  if (!boundaries.length) return story;

  for (const boundary of boundaries.filter((candidate) => candidate.parentElement !== story)) story.after(boundary);
  const directBoundaries = new Set(boundaries.filter((candidate) => candidate.parentElement === story));
  const contentNodes = [...story.childNodes].filter((node) => !directBoundaries.has(node as HTMLElement));
  const meaningful = contentNodes.filter((node) => node.nodeType !== Node.TEXT_NODE || Boolean(node.textContent?.trim()));
  if (meaningful.length === 1 && meaningful[0] instanceof HTMLElement && meaningful[0].tagName === 'DIV') {
    meaningful[0].setAttribute('data-canonshifter-literotica-prose', '');
    return meaningful[0];
  }

  const prose = document.createElement('div');
  prose.setAttribute('data-canonshifter-literotica-prose', '');
  const firstControl = [...directBoundaries][0];
  story.insertBefore(prose, firstControl ?? null);
  prose.append(...contentNodes);
  return prose;
}
