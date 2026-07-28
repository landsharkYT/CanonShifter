import { defineContentScript } from 'wxt/utils/define-content-script';
import { browser } from 'wxt/browser';
import { runContentReader } from '../src/adapters/run-content-reader';
import {
  acquireLiteroticaSubmission,
  acquireLiteroticaWork,
  extractLiteroticaPage,
  type LiteroticaExtraction
} from '../src/literotica/extract';

export default defineContentScript({
  matches: ['https://www.literotica.com/s/*', 'https://classic.literotica.com/s/*'],
  registration: 'runtime',
  main: async (ctx) => {
    const access = await browser.runtime.sendMessage({
      type: 'get-source-access',
      sourceId: 'literotica'
    }).catch(() => ({ enabled: true })) as { enabled?: boolean };
    if (access.enabled === false) return;

    const page = await extractLiteroticaPage(document, location.href);
    let acquisitionController: AbortController | undefined;
    let acquisitionProgress: { completed: number; total: number; chapterOrdinal?: number } | undefined;
    let extraction: LiteroticaExtraction = page;
    if (page.status === 'eligible') {
      acquisitionController = new AbortController();
      acquisitionProgress = { completed: 1, total: page.reader.pageCount, chapterOrdinal: page.reader.series?.ordinal ?? 1 };
      try {
        extraction = await acquireLiteroticaSubmission(page, {
          signal: acquisitionController.signal,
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
        acquisitionController = undefined;
      }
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

function literoticaStoryBody(document: Document): HTMLElement | null {
  const current = document.querySelector<HTMLElement>('[data-story-body], div[class^="_article__content_"]');
  const classic = document.querySelector<HTMLElement>('div.aa_ht, div.b-story-body-x');
  const container = current ?? classic;
  if (!container) return null;
  const onlyElement = [...container.children].length === 1 ? container.firstElementChild : undefined;
  return onlyElement instanceof HTMLElement && onlyElement.tagName === 'DIV' ? onlyElement : container;
}
