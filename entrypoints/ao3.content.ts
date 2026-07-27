import { defineContentScript } from 'wxt/utils/define-content-script';
import { browser } from 'wxt/browser';
import { acquireAo3EntireWork, extractAo3Work, toChapteredWorkSnapshot } from '../src/ao3/extract';
import { runContentReader } from '../src/adapters/run-content-reader';

declare const __CANONSHIFTER_E2E__: boolean;
declare const __CANONSHIFTER_EVIDENCE_FIXTURES__: boolean;
const localFixturesEnabled = __CANONSHIFTER_E2E__ || __CANONSHIFTER_EVIDENCE_FIXTURES__;

export default defineContentScript({
  matches: [
    'https://archiveofourown.org/works/*',
    ...(localFixturesEnabled ? ['http://127.0.0.1/works/*'] : [])
  ],
  main: async (ctx) => {
    const access = await browser.runtime.sendMessage({ type: 'get-source-access', sourceId: 'ao3' })
      .catch(() => ({ enabled: true })) as { enabled?: boolean };
    if (access.enabled === false) {
      await runContentReader({
        ctx,
        extraction: { status: 'ineligible', reason: 'source-disabled' },
        story: null,
        async prepareRangeSnapshot() { throw new Error('Archive of Our Own is disabled.'); },
        async prepareExportSnapshot() { throw new Error('Archive of Our Own is disabled.'); }
      });
      return;
    }
    const extraction = await extractAo3Work(
      document,
      location.href,
      localFixturesEnabled ? ['archiveofourown.org', '127.0.0.1'] : undefined
    );
    const story = document.querySelector<HTMLElement>('#chapters .userstuff[role="article"], #chapters .userstuff');
    await runContentReader({
      ctx,
      extraction,
      story,
      indicatorContainer: document.querySelector<HTMLElement>('#workskin'),
      setNotesHidden(hidden) {
        document.querySelectorAll<HTMLElement>('#chapters .notes').forEach((note) => { note.hidden = hidden; });
      },
      chapterAnchor(chapterId) {
        const container = [...document.querySelectorAll<HTMLElement>('#chapters > .chapter')]
          .find((element) => element.id === `chapter-${chapterId}`)
          ?? (extraction.status === 'eligible' && extraction.chapters.length === 1
            ? document.querySelector<HTMLElement>('#chapters')
            : undefined);
        return {
          container,
          story: container?.querySelector<HTMLElement>(':scope > .userstuff[role="article"], :scope > .userstuff, .userstuff[role="article"]')
        };
      },
      async prepareRangeSnapshot() {
        if (extraction.status !== 'eligible') throw new Error('CanonShifter could not read this AO3 work.');
        const entire = await acquireAo3EntireWork(
          extraction.workId, location.href, globalThis.fetch.bind(globalThis),
          localFixturesEnabled ? ['archiveofourown.org', '127.0.0.1'] : undefined
        );
        if (entire.status !== 'eligible') throw new Error('CanonShifter could not read AO3 Entire Work view.');
        return { snapshot: toChapteredWorkSnapshot(entire), currentChapterId: extraction.currentChapterId };
      },
      async prepareExportSnapshot() {
        if (extraction.status !== 'eligible') throw new Error('CanonShifter could not prepare this work for export.');
        const entire = await acquireAo3EntireWork(
          extraction.workId, location.href, globalThis.fetch.bind(globalThis),
          localFixturesEnabled ? ['archiveofourown.org', '127.0.0.1'] : undefined
        );
        if (entire.status !== 'eligible' || !entire.exportSnapshot) throw new Error('CanonShifter could not prepare this work for export.');
        return { snapshot: entire.exportSnapshot, currentChapterId: extraction.currentChapterId };
      }
    });
  }
});
