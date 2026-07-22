import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { buildEvidenceStoryFixtures, fixtureAssets, fixtureManifest, serializeFixtureFile } from './evidence-story-fixtures.mjs';
const destination = resolve('.evidence/stories');
const compact = process.argv.includes('--compact');
const fixtures = buildEvidenceStoryFixtures(compact ? { largeWordTargets: { '1m': 8_200, '262k': 2_200, '131k': 1_100 } } : undefined);
const assets = fixtureAssets();

await mkdir(resolve(destination, 'assets'), { recursive: true });
await Promise.all([
  ...fixtures.map((fixture) => writeFile(resolve(destination, `${fixture.id}.json`), serializeFixtureFile(fixture), 'utf8')),
  writeFile(resolve(destination, 'manifest.json'), `${JSON.stringify(fixtureManifest(fixtures), null, 2)}\n`, 'utf8'),
  ...Object.entries(assets).map(([path, content]) => writeFile(resolve(destination, 'assets', path), content, 'utf8'))
]);

console.log(`Generated ${fixtures.length} fixture editions for five synthetic works in ${destination}.`);
for (const fixture of fixtures) console.log(`${fixture.id}  ${fixture.title}  ~${fixture.approximateWords.toLocaleString()} words  ${fixture.sha256.slice(0, 12)}`);
if (compact) console.log('Compact mode is for development only; regenerate without --compact for release evidence.');
