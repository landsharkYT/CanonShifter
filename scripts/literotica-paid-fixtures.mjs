import { createHash } from 'node:crypto';
import { buildEvidenceStoryFixtures } from './evidence-story-fixtures.mjs';

const configurations = [
  { fixtureKey: 'bellweather', id: '97001', slug: 'paid-normal-length', pageCount: 1, targetWords: 1_500, title: 'The Last Train from Bellweather — paid fixture' },
  { fixtureKey: 'borrowed-rooms', id: '97002', slug: 'paid-two-pages', pageCount: 2, targetWords: 3_000, title: 'A Map of Borrowed Rooms — paid fixture' },
  { fixtureKey: 'salt-signal', id: '97003', slug: 'paid-three-pages', pageCount: 3, targetWords: 4_500, title: 'Salt in the Signal — paid fixture' }
];

export function buildLiteroticaPaidFixtures() {
  const generated = buildEvidenceStoryFixtures({ largeWordTargets: { '1m': 1, '262k': 1, '131k': 1 } });
  return configurations.map((configuration) => {
    const source = generated.find(({ fixtureKey }) => fixtureKey === configuration.fixtureKey);
    if (!source) throw new Error(`Missing generated ${configuration.fixtureKey} story.`);
    const sourceBlocks = source.chapters.flatMap(({ blocks }) => blocks)
      .flatMap((block) => block.type === 'image' ? [] : [block.html]);
    const blocks = expandDistinctStory(sourceBlocks, configuration.targetWords);
    const pages = splitBlocksByWords(blocks, configuration.pageCount);
    const story = {
      schemaVersion: 1,
      id: configuration.id,
      slug: configuration.slug,
      title: configuration.title,
      author: source.author,
      summary: source.summary,
      pageCount: configuration.pageCount,
      approximateWords: pages.reduce((total, page) => total + countWords(page), 0),
      pages
    };
    return { ...story, sha256: storyHash(story) };
  });
}

export function validateLiteroticaPaidFixturePack(value) {
  if (!value || value.schemaVersion !== 1 || !Array.isArray(value.stories) || value.stories.length !== 3) {
    throw new Error('Invalid paid fixture pack. Regenerate it with: npm run paid:literotica:fixtures');
  }
  const identities = new Set();
  for (const story of value.stories) {
    const validStrings = ['id', 'slug', 'title', 'author', 'summary', 'sha256'].every((key) => typeof story?.[key] === 'string');
    if (!validStrings || story.schemaVersion !== 1 || !Number.isSafeInteger(story.pageCount)
      || story.pageCount < 1 || !Array.isArray(story.pages) || story.pages.length !== story.pageCount
      || story.pages.some((page) => typeof page !== 'string') || story.sha256 !== storyHash(story)) {
      throw new Error('Paid fixture integrity check failed. Regenerate it with: npm run paid:literotica:fixtures');
    }
    if (identities.has(story.id) || identities.has(story.slug)) throw new Error('Paid fixture identities must be unique.');
    identities.add(story.id);
    identities.add(story.slug);
  }
  return value.stories;
}

export function renderLiteroticaPaidFixture(story, page) {
  if (!Number.isSafeInteger(page) || page < 1 || page > story.pageCount) throw new Error('Invalid fixture page.');
  const links = Array.from({ length: story.pageCount }, (_value, index) => index + 1)
    .map((number) => `<a data-page="${number}" href="?page=${number}">${number}</a>`).join(' ');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(story.title)}</title><meta name="literotica:story-id" content="${story.id}"></head><body><main><h1>${escapeHtml(story.title)}</h1><p class="b-story-user-y">by ${escapeHtml(story.author)}</p><dl><dt>Category:</dt><dd><a>Fiction</a></dd><dt>Tags:</dt><dd><a>CanonShifter Synthetic Test</a></dd><dt>Language:</dt><dd>English</dd></dl><nav aria-label="Page navigation" data-pages-count="${story.pageCount}">${links}</nav><section data-author-note><h2>Author’s Note</h2><p>Original synthetic paid-test fixture. Do not publish or retain provider output.</p></section><div data-story-body><div>${story.pages[page - 1]}</div></div><script>window.__fixture={workData:{id:${JSON.stringify(Number(story.id))}},meta:{pages_count:${story.pageCount}}};</script></main></body></html>`;
}

export function paidFixtureIndex(stories) {
  const rows = stories.map((story) => `<li><a href="/literotica-current/s/${story.slug}">${escapeHtml(story.title)}</a> — ${story.approximateWords.toLocaleString()} words — ${story.pageCount} page${story.pageCount === 1 ? '' : 's'}</li>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Literotica paid-test fixtures</title></head><body><main><h1>Literotica paid-test fixtures</h1><p>Generated synthetic stories. Install the local-fixture E2E extension build before opening these links.</p><ol>${rows}</ol></main></body></html>`;
}

function splitBlocksByWords(blocks, pageCount) {
  const totalWords = blocks.reduce((total, block) => total + countWords(block), 0);
  const pages = [];
  let current = [];
  let currentWords = 0;
  let consumedWords = 0;
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index];
    current.push(block);
    currentWords += countWords(block);
    const pagesRemaining = pageCount - pages.length - 1;
    if (pagesRemaining <= 0) continue;
    const blocksRemaining = blocks.length - index - 1;
    const target = (totalWords - consumedWords) / (pagesRemaining + 1);
    if (currentWords >= target && blocksRemaining >= pagesRemaining) {
      pages.push(current.join(''));
      consumedWords += currentWords;
      current = [];
      currentWords = 0;
    }
  }
  if (current.length) pages.push(current.join(''));
  if (pages.length !== pageCount || pages.some((page) => countWords(page) === 0)) {
    throw new Error(`Could not divide the synthetic story into ${pageCount} nonempty pages.`);
  }
  return pages;
}

function expandDistinctStory(sourceBlocks, targetWords) {
  const blocks = [];
  let words = 0;
  let passage = 1;
  while (words < targetWords) {
    const source = sourceBlocks[(passage - 1) % sourceBlocks.length];
    const block = `<p><strong>Test passage ${passage}.</strong></p>${source}`;
    blocks.push(block);
    words += countWords(block);
    passage += 1;
  }
  return blocks;
}

function countWords(value) {
  return (value.replace(/<[^>]+>/gu, ' ').match(/[\p{L}\p{N}]+(?:[’'][\p{L}\p{N}]+)*/gu) ?? []).length;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/gu, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

function storyHash(story) {
  const stable = JSON.stringify({
    schemaVersion: story.schemaVersion, id: story.id, slug: story.slug, title: story.title,
    author: story.author, summary: story.summary, pageCount: story.pageCount,
    approximateWords: story.approximateWords, pages: story.pages
  });
  return createHash('sha256').update(stable).digest('hex');
}
