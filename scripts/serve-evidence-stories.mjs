import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { buildEvidenceStoryFixtures, fixtureManifest, renderFixturePage } from './evidence-story-fixtures.mjs';

const root = resolve('.evidence/stories');
const manifestPath = resolve(root, 'manifest.json');
try { await stat(manifestPath); } catch (error) {
  if (error?.code === 'ENOENT') throw new Error('Generate the fixture pack first with: npm run evidence:stories');
  throw error;
}
const expectedManifest = fixtureManifest(buildEvidenceStoryFixtures());
const manifestText = await readFile(manifestPath, 'utf8');
if (manifestText !== `${JSON.stringify(expectedManifest, null, 2)}\n`) throw new Error('Fixture pack does not match this checkout; rerun: npm run evidence:stories');
const manifest = expectedManifest;
for (const record of [...manifest.stories, ...manifest.assets]) {
  const content = await readFile(resolve(root, record.path));
  if (createHash('sha256').update(content).digest('hex') !== record.sha256) throw new Error(`Fixture hash mismatch: ${record.path}`);
}
const fixtures = new Map(await Promise.all(manifest.stories.map(async ({ id, path }) => [id, JSON.parse(await readFile(resolve(root, path), 'utf8'))])));

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/') return html(response, indexPage(manifest));
    const workId = url.pathname.match(/^\/works\/(\d+)(?:\/chapters\/\d+)?$/u)?.[1];
    if (workId && fixtures.has(workId)) return html(response, renderFixturePage(fixtures.get(workId)));
    const asset = url.pathname.match(/^\/assets\/(moon-map|tide-clock)\.svg$/u)?.[0];
    if (asset) {
      response.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'no-store' });
      response.end(await readFile(resolve(root, `.${asset}`)));
      return;
    }
    response.writeHead(404, { 'content-type': 'text/plain' }).end('Fixture not found.');
  } catch (error) {
    response.writeHead(500, { 'content-type': 'text/plain' }).end(error instanceof Error ? error.message : 'Fixture server error.');
  }
});

server.listen(0, '127.0.0.1', () => {
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Fixture server did not bind a TCP port.');
  console.log(`CanonShifter evidence stories: http://127.0.0.1:${address.port}/`);
  console.log('Keep this terminal open during testing; press Ctrl+C to stop.');
});

function html(response, body) {
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  response.end(body);
}

function indexPage(loadedManifest) {
  const links = loadedManifest.stories.map((story) => `<li><a href="${story.urlPath}">${escapeHtml(story.title)}</a> — ${story.approximateWords.toLocaleString()} words${story.profile ? ` — ${story.profile}` : ''}</li>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>CanonShifter evidence stories</title></head><body><main><h1>CanonShifter evidence stories</h1><p>Generated synthetic works. Use only with the feature-enabled evidence extension.</p><ol>${links}</ol></main></body></html>`;
}

function escapeHtml(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}
