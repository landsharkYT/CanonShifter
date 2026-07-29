import { describe, expect, it } from 'vitest';
import { extractLiteroticaPage } from '../src/literotica/extract';
import { buildLiteroticaPaidFixtures, renderLiteroticaPaidFixture, validateLiteroticaPaidFixturePack } from '../scripts/literotica-paid-fixtures.mjs';

describe('ignored Literotica paid-test fixtures', () => {
  it('builds one realistic story at each required native page count', async () => {
    const stories = buildLiteroticaPaidFixtures();
    expect(stories.map(({ pageCount }) => pageCount)).toEqual([1, 2, 3]);
    expect(stories[0]!.approximateWords).toBeGreaterThanOrEqual(1_400);
    expect(stories[1]!.approximateWords).toBeGreaterThanOrEqual(2_800);
    expect(stories[2]!.approximateWords).toBeGreaterThanOrEqual(4_200);
    expect(new Set(stories.map(({ sha256 }) => sha256)).size).toBe(3);
    expect(stories[1]!.pages.join('')).not.toContain(stories[0]!.pages.join(''));
    expect(stories[2]!.pages.join('')).not.toContain(stories[1]!.pages.join(''));

    for (const story of stories) {
      expect(new Set(story.pages).size).toBe(story.pageCount);
      const pageWords = story.pages.map((content) => content.replace(/<[^>]+>/gu, ' ').trim().split(/\s+/u).length);
      expect(Math.max(...pageWords) - Math.min(...pageWords)).toBeLessThan(story.approximateWords * 0.1);
      for (let page = 1; page <= story.pageCount; page += 1) {
        const url = `http://127.0.0.1/literotica-current/s/${story.slug}?page=${page}`;
        const extraction = await extractLiteroticaPage(
          new DOMParser().parseFromString(renderLiteroticaPaidFixture(story, page), 'text/html'),
          url,
          true
        );
        expect(extraction).toMatchObject({
          status: 'eligible',
          nativeWorkId: `story:${story.id}`,
          reader: { currentPage: page, pageCount: story.pageCount }
        });
      }
    }
  });

  it('rejects a modified ignored fixture before it can be served', () => {
    const stories = buildLiteroticaPaidFixtures();
    expect(validateLiteroticaPaidFixturePack({ schemaVersion: 1, stories })).toEqual(stories);
    const modified = structuredClone(stories);
    modified[0]!.pages[0] += '<script>alert(1)</script>';
    expect(() => validateLiteroticaPaidFixturePack({ schemaVersion: 1, stories: modified })).toThrow(/integrity/u);
  });
});
