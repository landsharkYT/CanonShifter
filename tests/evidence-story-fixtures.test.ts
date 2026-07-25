import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { extractAo3Work } from '../src/ao3/extract';
import { buildEvidenceStoryFixtures, fixtureAssets, fixtureManifest, renderFixturePage, serializeFixtureFile } from '../scripts/evidence-story-fixtures.mjs';

const fixtures = buildEvidenceStoryFixtures({ largeWordTargets: { '1m': 820, '262k': 520, '131k': 320 } });
const requiredPresets = [
  'Remove author intrusions', 'Soften selected content', 'Character × Reader adapter', 'Epithet eradicator',
  'Wall of text breaker', 'Tense synchronizer', 'Low-stakes pacing balancer', 'Sensory dilation',
  'Strengthen a tag', 'Add a tag', 'Remove a tag'
];

describe('evidence story fixtures', () => {
  it('provides five synthetic stories and three profile-sized Glass Orchard editions', () => {
    expect(new Set(fixtures.map(({ fixtureKey }) => fixtureKey))).toEqual(new Set([
      'bellweather', 'borrowed-rooms', 'salt-signal', 'returning-moon', 'glass-orchard'
    ]));
    expect(fixtures).toHaveLength(7);
    expect(new Set(fixtures.map(({ id }) => id))).toHaveLength(7);
    expect(fixtures.filter(({ fixtureKey }) => fixtureKey === 'glass-orchard').map(({ profile }) => profile)).toEqual(['1m', '262k', '131k']);
    expect(fixtures.every(({ sha256 }) => /^[a-f0-9]{64}$/u.test(sha256))).toBe(true);
  });

  it('contains the tag, chapter, note, and image cases required by the worksheet', () => {
    const multi = fixtures.find(({ fixtureKey }) => fixtureKey === 'borrowed-rooms');
    const tagged = fixtures.find(({ fixtureKey }) => fixtureKey === 'salt-signal');
    const illustrated = fixtures.find(({ fixtureKey }) => fixtureKey === 'returning-moon');
    expect(multi?.chapters).toHaveLength(5);
    expect(tagged?.exercises).toMatchObject({ tagTargets: { strengthen: {}, add: {}, remove: {} } });
    expect(tagged?.tags.length).toBeGreaterThanOrEqual(20);
    expect(tagged?.tagGroups?.map(({ label }) => label)).toEqual(['Warnings', 'Relationships', 'Additional Tags']);
    expect(illustrated?.notes).toBeTruthy();
    expect(illustrated?.chapters[0]?.notesBefore).toBeTruthy();
    expect(illustrated?.chapters[0]?.notesAfter).toBeTruthy();
    expect(illustrated?.chapters[0]?.blocks.filter(({ type }) => type === 'image')).toHaveLength(2);
  });

  it('provides two distinct target-bearing examples for every qualitative preset check', () => {
    const ordinaryFixtures = fixtures.filter(({ fixtureKey }) => fixtureKey !== 'glass-orchard');
    for (const preset of requiredPresets) {
      const suitable = ordinaryFixtures.filter(({ exercises }) => (exercises as { presets?: string[] }).presets?.includes(preset));
      expect(suitable.map(({ id }) => id), preset).toHaveLength(2);
      for (const fixture of suitable) {
        const storyBody = fixture.chapters.flatMap(({ blocks }) => blocks)
          .filter((block) => block.type === 'html')
          .map((block) => block.html)
          .join('\n');
        const cues = (fixture.exercises as { presetCues?: Record<string, string[]> }).presetCues?.[preset] ?? [];
        expect(cues.length, `${preset} has no cues in work ${fixture.id}`).toBeGreaterThan(0);
        for (const cue of cues) expect(storyBody, `${preset} cue missing in work ${fixture.id}`).toContain(cue);
      }
    }
  });

  it('renders pages that pass the real AO3 extractor with metadata intact', async () => {
    for (const fixture of fixtures) {
      const pageUrl = `http://127.0.0.1/works/${fixture.id}?view_full_work=true`;
      const document = new DOMParser().parseFromString(renderFixturePage(fixture), 'text/html');
      const extraction = await extractAo3Work(document, pageUrl, ['archiveofourown.org', '127.0.0.1']);
      expect(extraction.status).toBe('eligible');
      if (extraction.status !== 'eligible') continue;
      expect(extraction.workTitle).toBe(fixture.title);
      expect(extraction.chapters).toHaveLength(fixture.chapters.length);
      expect(extraction.tagContext?.groups.flatMap(({ values }) => values)).toEqual(expect.arrayContaining(fixture.tags));
    }
  });

  it('publishes hashes and local work paths without embedding story prose in the manifest', () => {
    const manifest = fixtureManifest(fixtures) as { stories: Array<Record<string, unknown>>; assets: Array<{ path: string; sha256: string }> };
    expect(manifest.stories).toHaveLength(7);
    expect(manifest.stories[0]).toMatchObject({ id: '71001', path: '71001.json', urlPath: '/works/71001?view_full_work=true' });
    expect(JSON.stringify(manifest)).not.toContain('At eleven thirty-six');
    for (const fixture of fixtures) {
      expect(hash(serializeFixtureFile(fixture))).toBe(fixture.sha256);
    }
    expect(manifest.assets).toEqual(Object.entries(fixtureAssets()).map(([path, content]) => ({ path: `assets/${path}`, sha256: hash(content) })));
  });

  it('builds production-sized editions with a unique ordinal in every oversized block', () => {
    const production = buildEvidenceStoryFixtures().filter(({ fixtureKey }) => fixtureKey === 'glass-orchard');
    expect(production.find(({ profile }) => profile === '1m')?.approximateWords).toBeGreaterThanOrEqual(820_000);
    expect(production.find(({ profile }) => profile === '262k')?.approximateWords).toBeGreaterThanOrEqual(220_000);
    expect(production.find(({ profile }) => profile === '131k')?.approximateWords).toBeGreaterThanOrEqual(110_000);
    for (const fixture of production) {
      const records = fixture.chapters[0]?.blocks.map((block) => block.type === 'html' ? block.html.match(/^<p>Orchard record (\d+)\./u)?.[1] : undefined);
      expect(records?.every(Boolean)).toBe(true);
      expect(new Set(records).size).toBe(records?.length);
    }
  });
});

function hash(value: string): string { return createHash('sha256').update(value).digest('hex'); }
