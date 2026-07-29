import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { buildLiteroticaPaidFixtures } from './literotica-paid-fixtures.mjs';

const directory = resolve('.paid-tests/literotica');
const stories = buildLiteroticaPaidFixtures();
await mkdir(directory, { recursive: true });
await writeFile(resolve(directory, 'stories.json'), `${JSON.stringify({ schemaVersion: 1, stories }, null, 2)}\n`, { mode: 0o600 });
console.log(`Generated ${stories.length} ignored Literotica stories in .paid-tests/literotica/stories.json.`);
for (const story of stories) console.log(`- ${story.title}: ${story.approximateWords.toLocaleString()} words, ${story.pageCount} page${story.pageCount === 1 ? '' : 's'}`);
