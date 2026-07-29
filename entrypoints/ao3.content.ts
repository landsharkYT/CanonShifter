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
      .catch(() => undefined) as { enabled?: boolean } | undefined;
    if (access?.enabled === false) {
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
    const visibleChapterId = extraction.status === 'eligible'
      ? trackVisibleAo3Chapter(document, extraction.currentChapterId, extraction.chapters.map(({ chapterId }) => chapterId))
      : () => undefined;
    const story = document.querySelector<HTMLElement>('#chapters .userstuff[role="article"], #chapters .userstuff');
    await runContentReader({
      ctx,
      extraction,
      story,
      visibleChapterId,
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

function trackVisibleAo3Chapter(document: Document, initialChapterId: string, chapterIds: string[]): () => string {
  const containers = chapterIds.flatMap((chapterId) => {
    const candidate = document.getElementById(`chapter-${chapterId}`);
    const container = candidate?.parentElement?.id === 'chapters' ? candidate : undefined;
    return container ? [{ chapterId, container }] : [];
  });
  let visibleChapterId = initialChapterId;
  let measured = false;
  return () => {
    const center = (document.defaultView?.innerHeight ?? 0) / 2;
    const centered = containers.find(({ container }) => {
      const bounds = container.getBoundingClientRect();
      return bounds.top <= center && bounds.bottom >= center;
    });
    if (centered) {
      visibleChapterId = centered.chapterId;
      measured = true;
    } else if (!measured && containers.length) {
      visibleChapterId = containers.reduce((nearest, candidate) => {
        const distance = distanceFromCenter(candidate.container.getBoundingClientRect(), center);
        return distance < nearest.distance ? { chapterId: candidate.chapterId, distance } : nearest;
      }, { chapterId: visibleChapterId, distance: Number.POSITIVE_INFINITY }).chapterId;
      measured = true;
    }
    return visibleChapterId;
  };
}

function distanceFromCenter(bounds: DOMRect, center: number): number {
  if (center < bounds.top) return bounds.top - center;
  if (center > bounds.bottom) return center - bounds.bottom;
  return 0;
}
