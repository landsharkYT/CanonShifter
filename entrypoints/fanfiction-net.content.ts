import { defineContentScript } from 'wxt/utils/define-content-script';
import { browser } from 'wxt/browser';
import { runContentReader } from '../src/adapters/run-content-reader';
import {
  acquireFanFictionWork,
  extractFanFictionPage,
  fanFictionStoryElement,
  FANFICTION_NET_DESKTOP_PAGE_FAMILY_ID
} from '../src/fanfiction-net/extract';
import { enableFanFictionStorySelection } from '../src/fanfiction-net/selection';

declare const __CANONSHIFTER_E2E__: boolean;

export default defineContentScript({
  matches: [
    'https://www.fanfiction.net/s/*',
    ...(__CANONSHIFTER_E2E__ ? ['http://127.0.0.1/fanfiction-net-desktop/s/*'] : [])
  ],
  registration: 'runtime',
  main: async (ctx) => {
    const access = await browser.runtime.sendMessage({
      type: 'get-source-access',
      sourceId: 'fanfiction-net',
      pageFamilyId: 'fanfiction-net-desktop'
    })
      .catch(() => ({ enabled: true })) as { enabled?: boolean };
    if (access.enabled === false) return;
    const extraction = await extractFanFictionPage(
      document,
      location.href,
      __CANONSHIFTER_E2E__ ? FANFICTION_NET_DESKTOP_PAGE_FAMILY_ID : undefined
    );
    const story = fanFictionStoryElement(document, FANFICTION_NET_DESKTOP_PAGE_FAMILY_ID);
    enableFanFictionStorySelection(story);
    let acquisitionController: AbortController | undefined;
    let acquisitionProgress: { completed: number; total: number; chapterOrdinal?: number } | undefined;
    async function acquire() {
      if (extraction.status !== 'eligible') throw new Error('CanonShifter could not read this FanFiction.net work.');
      if (acquisitionController) throw new Error('CanonShifter is already preparing this work.');
      acquisitionController = new AbortController();
      acquisitionProgress = { completed: 1, total: extraction.inventory.count, chapterOrdinal: Number(extraction.currentChapterId) };
      try {
        return await acquireFanFictionWork(extraction, {
          signal: acquisitionController.signal,
          onProgress(update) { acquisitionProgress = update; }
        });
      } finally {
        acquisitionController = undefined;
      }
    }
    await runContentReader({
      ctx,
      extraction,
      story,
      visibleChapterId: () => extraction.status === 'eligible' ? extraction.currentChapterId : undefined,
      indicatorContainer: document.querySelector<HTMLElement>('#content_wrapper_inner'),
      chapterAnchor(chapterId) {
        if (extraction.status !== 'eligible' || chapterId !== extraction.currentChapterId) return {};
        return {
          container: document.querySelector<HTMLElement>('#content_wrapper_inner') ?? story?.parentElement,
          story
        };
      },
      async prepareRangeSnapshot() {
        if (extraction.status !== 'eligible') throw new Error('CanonShifter could not prepare this FanFiction.net work.');
        const acquired = await acquire();
        const { exportSnapshot, ...snapshot } = acquired;
        void exportSnapshot;
        return { snapshot, currentChapterId: extraction.currentChapterId };
      },
      async prepareExportSnapshot(scope) {
        if (extraction.status !== 'eligible') throw new Error('CanonShifter could not prepare this FanFiction.net work for export.');
        if (scope === 'current-chapter') {
          return { snapshot: extraction.exportSnapshot, currentChapterId: extraction.currentChapterId };
        }
        const acquired = await acquire();
        return { snapshot: acquired.exportSnapshot, currentChapterId: extraction.currentChapterId };
      },
      acquisitionState: () => acquisitionController ? acquisitionProgress : undefined,
      cancelAcquisition: () => acquisitionController?.abort(new DOMException('Work preparation was cancelled.', 'AbortError'))
    });
  }
});
