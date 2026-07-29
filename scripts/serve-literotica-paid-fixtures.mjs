import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { paidFixtureIndex, renderLiteroticaPaidFixture, validateLiteroticaPaidFixturePack } from './literotica-paid-fixtures.mjs';

const fixturePath = resolve('.paid-tests/literotica/stories.json');
let stories;
try {
  stories = validateLiteroticaPaidFixturePack(JSON.parse(await readFile(fixturePath, 'utf8')));
} catch (error) {
  if (error?.code === 'ENOENT') throw new Error('Generate the ignored stories first with: npm run paid:literotica:fixtures');
  throw error;
}
const bySlug = new Map(stories.map((story) => [story.slug, story]));

const server = createServer((request, response) => {
  try {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/') return html(response, paidFixtureIndex(stories));
    const slug = /^\/literotica-current\/s\/([a-z0-9-]+)\/?$/u.exec(url.pathname)?.[1];
    const story = slug ? bySlug.get(slug) : undefined;
    if (!story) return response.writeHead(404, { 'content-type': 'text/plain' }).end('Fixture not found.');
    const page = Number(url.searchParams.get('page') ?? '1');
    return html(response, renderLiteroticaPaidFixture(story, page));
  } catch (error) {
    response.writeHead(500, { 'content-type': 'text/plain' }).end(error instanceof Error ? error.message : 'Fixture server error.');
  }
});

server.listen(0, '127.0.0.1', () => {
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Fixture server did not bind a local port.');
  console.log(`Literotica paid-test fixtures: http://127.0.0.1:${address.port}/`);
  console.log('Use .output/e2e/canonshifter-0.1.0-firefox.zip and keep this terminal open. Press Ctrl+C to stop.');
});

function html(response, body) {
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  response.end(body);
}
