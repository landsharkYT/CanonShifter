import { describe, expect, it, vi } from 'vitest';
import { acquireLiteroticaSubmission, acquireLiteroticaWork, extractLiteroticaPage } from '../src/literotica/extract';
import { rangeSelection } from '../src/range/service';
import { literoticaReadingPages, paginateLiteroticaReadingHtml, literoticaTransformedPage } from '../src/literotica/pagination';

describe('Literotica Page adapter', () => {
  it('creates stable transformed reading pages from final length rather than source boundaries', () => {
    const sourcePage = (page: number) => `<p>${Array.from({ length: 100 }, (_, index) => `source-${page}-${index}`).join(' ')}</p>`;
    const source = `${sourcePage(1)}[[CANONSHIFTER_LITEROTICA_PAGE_BREAK:2]]${sourcePage(2)}`;
    const expanded = Array.from({ length: 4 }, (_, block) =>
      `<p>${Array.from({ length: 100 }, (_, index) => `expanded-${block}-${index}`).join(' ')}</p>`
    ).join('');

    const retained = paginateLiteroticaReadingHtml(expanded, source);
    expect(literoticaReadingPages(retained)).toHaveLength(4);
    expect(retained).not.toContain('CANONSHIFTER_LITEROTICA_PAGE_BREAK');
    expect(retained).toContain('CANONSHIFTER_READING_PAGE_BREAK');
    expect(paginateLiteroticaReadingHtml(retained, source)).toBe(retained);

    const malformed = expanded.replace('</p>', '</p>[[CANONSHIFTER_READING_PAGE_BREAK:99]][[CANONSHIFTER_READING_PAGE_BREAK:99]]');
    const corrected = paginateLiteroticaReadingHtml(malformed, source);
    expect(literoticaReadingPages(corrected)).toHaveLength(4);
    expect(corrected).not.toContain('READING_PAGE_BREAK:99');
  });

  it('allows a shorter transformation to collapse native source pages without splitting blocks', () => {
    const source = Array.from({ length: 4 }, (_, page) =>
      `${page ? `[[CANONSHIFTER_LITEROTICA_PAGE_BREAK:${page + 1}]]` : ''}<p>${'source '.repeat(100)}</p>`
    ).join('');
    const shorter = `<p>${'changed '.repeat(150)}</p>`;

    expect(literoticaReadingPages(paginateLiteroticaReadingHtml(shorter, source))).toEqual([shorter]);
  });
  it('extracts a Current one-shot through stable identity and excludes its structured Author’s Note', async () => {
    const extraction = await extractLiteroticaPage(
      new DOMParser().parseFromString(currentStoryPage(), 'text/html'),
      'https://www.literotica.com/s/synthetic-story'
    );

    expect(extraction).toMatchObject({
      status: 'eligible',
      sourceId: 'literotica',
      pageFamilyId: 'literotica-current',
      nativeWorkId: 'story:7001',
      workId: 'literotica:story:7001',
      workTitle: 'Synthetic Story',
      currentChapterId: '7001',
      sourceText: 'First line.\nSecond paragraph.',
      tagContext: {
        groups: [
          { label: 'Category', values: ['Romance'] },
          { label: 'Tags', values: ['Slow Burn', 'Tender'] },
          { label: 'Language', values: ['English'] }
        ]
      },
      reader: {
        submissionId: '7001',
        canonicalUrl: 'https://www.literotica.com/s/synthetic-story',
        currentPage: 1,
        pageCount: 1
      }
    });
    if (extraction.status !== 'eligible') throw new Error('Expected an eligible Current fixture.');
    expect(extraction.notes).toEqual(['A fixture-only note.']);
    expect(extraction.modelText).toContain('[[IMAGE:0]]');
    expect(extraction.modelText).not.toContain('fixture-only note');
    expect(extraction.segments).toContainEqual({
      kind: 'image',
      src: 'https://uploads.literotica.com/fixture.png',
      alt: 'Fixture illustration'
    });
    expect(extraction.exportSnapshot.chapters[0]?.beginningNotes).toEqual([
      { type: 'paragraph', children: [{ type: 'text', value: 'A fixture-only note.' }] }
    ]);
  });

  it('normalizes an equivalent Classic reader to the same Source identity and fingerprint', async () => {
    const current = await extractLiteroticaPage(
      new DOMParser().parseFromString(currentStoryPage(), 'text/html'),
      'https://www.literotica.com/s/synthetic-story'
    );
    const classic = await extractLiteroticaPage(
      new DOMParser().parseFromString(classicStoryPage(), 'text/html'),
      'https://classic.literotica.com/s/synthetic-story'
    );

    expect(classic).toMatchObject({
      status: 'eligible',
      sourceId: 'literotica',
      pageFamilyId: 'literotica-classic',
      nativeWorkId: 'story:7001',
      workId: 'literotica:story:7001',
      currentChapterId: '7001',
      sourceText: 'First line.\nSecond paragraph.'
    });
    if (current.status !== 'eligible' || classic.status !== 'eligible') throw new Error('Expected eligible fixtures.');
    expect(classic.fingerprint).toBe(current.fingerprint);
  });

  it('preserves deliberate line breaks and emphasis while excluding a note nested in the story container', async () => {
    const html = currentStoryPage({ prose: 'Placeholder.' })
      .replace(
        '<p>Placeholder.</p>',
        '<section data-author-note><h2>Author’s Note</h2><p>Do not transform this.</p></section><p><b>First</b> line<br><i>Second</i> line</p><hr>'
      );
    const extraction = await extractLiteroticaPage(
      new DOMParser().parseFromString(html, 'text/html'),
      'https://www.literotica.com/s/synthetic-story'
    );
    expect(extraction).toMatchObject({
      status: 'eligible',
      sourceText: 'First line\nSecond line'
    });
    if (extraction.status !== 'eligible') throw new Error('Expected an eligible formatting fixture.');
    expect(extraction.modelText).not.toContain('Do not transform this');
    expect(extraction.segments).toEqual([
      { kind: 'html', html: '<p><strong>First</strong> line<br><em>Second</em> line</p>' },
      { kind: 'html', html: '<hr>' }
    ]);
  });

  it('excludes the native Current-reader Report control from story Source', async () => {
    const html = currentStoryPage({ prose: 'I still want to try another adventure one day.' })
      .replace(
        '<p>I still want to try another adventure one day.</p>',
        '<p>I still want to try another adventure one day.</p><button type="button" aria-label="Report"><svg></svg><span>REPORT</span></button>'
      );

    const extraction = await extractLiteroticaPage(
      new DOMParser().parseFromString(html, 'text/html'),
      'https://www.literotica.com/s/synthetic-story'
    );

    expect(extraction).toMatchObject({
      status: 'eligible',
      sourceText: 'I still want to try another adventure one day.',
      modelText: 'I still want to try another adventure one day.',
      segments: [{ kind: 'html', html: '<p>I still want to try another adventure one day.</p>' }]
    });
  });

  it('fails closed for unsupported routes, non-English pages, and unrelated numeric links', async () => {
    const page = currentStoryPage().replace(
      '<script>window.__fixture = { workData: { id: 7001, url: "synthetic-story" } };</script>',
      '<a href="/account?id=8123">Unrelated account link</a>'
    );
    await expect(extractLiteroticaPage(
      new DOMParser().parseFromString(page, 'text/html'),
      'https://www.literotica.com/s/synthetic-story'
    )).resolves.toEqual({ status: 'ineligible', reason: 'missing-stable-identity' });
    await expect(extractLiteroticaPage(
      new DOMParser().parseFromString(currentStoryPage().replace('<html lang="en">', '<html lang="es">'), 'text/html'),
      'https://www.literotica.com/s/synthetic-story'
    )).resolves.toEqual({ status: 'ineligible', reason: 'unsupported-language' });
    await expect(extractLiteroticaPage(
      new DOMParser().parseFromString(currentStoryPage(), 'text/html'),
      'https://www.literotica.com/i/synthetic-story'
    )).resolves.toEqual({ status: 'ineligible', reason: 'not-literotica-story' });
  });

  it('fails closed when source prose collides with the reserved native-page control token', async () => {
    const html = currentStoryPage({ prose: 'A character types [[CANONSHIFTER_LITEROTICA_PAGE_BREAK:2]] literally.' });
    await expect(extractLiteroticaPage(
      new DOMParser().parseFromString(html, 'text/html'),
      'https://www.literotica.com/s/synthetic-story'
    )).resolves.toEqual({ status: 'ineligible', reason: 'reserved-page-boundary-collision' });
  });

  it('accepts loopback Current and Classic routes only through the explicit E2E fixture gate', async () => {
    const currentUrl = 'http://127.0.0.1:8123/literotica-current/s/synthetic-story?page=2';
    const classicUrl = 'http://127.0.0.1:8123/literotica-classic/s/synthetic-story';
    const current = new DOMParser().parseFromString(currentStoryPage({ page: 2, pageCount: 2 }), 'text/html');
    const classic = new DOMParser().parseFromString(classicStoryPage(), 'text/html');

    await expect(extractLiteroticaPage(current, currentUrl)).resolves.toEqual({
      status: 'ineligible',
      reason: 'not-literotica-story'
    });
    await expect(extractLiteroticaPage(current, currentUrl, true)).resolves.toMatchObject({
      status: 'eligible',
      pageFamilyId: 'literotica-current',
      reader: { currentPage: 2, pageCount: 2 }
    });
    await expect(extractLiteroticaPage(classic, classicUrl, true)).resolves.toMatchObject({
      status: 'eligible',
      pageFamilyId: 'literotica-classic'
    });
  });

  it('acquires every reading page before exposing a complete submission', async () => {
    const current = await extractLiteroticaPage(
      new DOMParser().parseFromString(currentStoryPage({ page: 2, pageCount: 3, prose: 'Second page.' }), 'text/html'),
      'https://www.literotica.com/s/synthetic-story?page=2'
    );
    if (current.status !== 'eligible') throw new Error('Expected an eligible paginated fixture.');
    const requests: string[] = [];

    const complete = await acquireLiteroticaSubmission(current, {
      fetcher: async (input, init) => {
        const url = String(input);
        requests.push(url);
        expect(init?.redirect).toBe('manual');
        const page = Number(new URL(url).searchParams.get('page') ?? 1);
        const response = new Response(currentStoryPage({
          page,
          pageCount: 3,
          prose: page === 1 ? 'First page.' : 'Third page.'
        }), { status: 200, headers: { 'content-type': 'text/html' } });
        Object.defineProperty(response, 'url', { value: url });
        return response;
      },
      delay: async () => undefined
    });

    expect(requests).toEqual([
      'https://www.literotica.com/s/synthetic-story',
      'https://www.literotica.com/s/synthetic-story?page=3'
    ]);
    expect(complete.sourceText).toBe('First page.\nSecond page.\nThird page.');
    expect(complete.modelText).toContain('First page.\n[[CANONSHIFTER_LITEROTICA_PAGE_BREAK:2]]\nSecond page.\n[[CANONSHIFTER_LITEROTICA_PAGE_BREAK:3]]\nThird page.');
    expect(literoticaTransformedPage(
      '<p>Changed first.</p>[[CANONSHIFTER_LITEROTICA_PAGE_BREAK:2]]<p>Changed second.</p>[[CANONSHIFTER_LITEROTICA_PAGE_BREAK:3]]<p>Changed third.</p>',
      2,
      3
    )).toBe('<p>Changed second.</p>');
    expect(complete.reader).toMatchObject({ currentPage: 2, pageCount: 3 });
    expect(complete.chapters[0]?.sourceText).toBe(complete.sourceText);
    expect(complete.exportSnapshot.chapters[0]?.source.filter(({ type }) => type === 'paragraph')).toHaveLength(3);
  });

  it('rejects duplicated native page bodies before any transformation can start', async () => {
    const prose = Array.from({ length: 40 }, (_, index) => `Duplicated source sentence ${index}.`).join(' ');
    const current = await extractLiteroticaPage(
      new DOMParser().parseFromString(currentStoryPage({ page: 1, pageCount: 2, prose }), 'text/html'),
      'https://www.literotica.com/s/synthetic-story'
    );
    if (current.status !== 'eligible') throw new Error('Expected an eligible paginated fixture.');

    await expect(acquireLiteroticaSubmission(current, {
      fetcher: async (input) => {
        const response = new Response(currentStoryPage({ page: 2, pageCount: 2, prose }), {
          status: 200, headers: { 'content-type': 'text/html' }
        });
        Object.defineProperty(response, 'url', { value: String(input) });
        return response;
      },
      delay: async () => undefined
    })).rejects.toMatchObject({ page: 2, code: 'invalid-response' });
  });

  it('fails a permanently stalled reading-page request instead of waiting forever', async () => {
    const current = await extractLiteroticaPage(
      new DOMParser().parseFromString(currentStoryPage({ page: 1, pageCount: 2 }), 'text/html'),
      'https://www.literotica.com/s/synthetic-story'
    );
    if (current.status !== 'eligible') throw new Error('Expected an eligible paginated fixture.');
    vi.useFakeTimers();
    try {
      const acquisition = acquireLiteroticaSubmission(current, {
        fetcher: async () => new Promise<Response>(() => undefined)
      });
      const rejected = expect(acquisition).rejects.toMatchObject({ code: 'transient', page: 2 });

      await vi.runAllTimersAsync();
      await rejected;
    } finally {
      vi.useRealTimers();
    }
  });

  it('uses embedded story metadata when the rendered pagination omits numbered links', async () => {
    const html = currentStoryPage({ prose: 'First page.' })
      .replace(
        'workData: { id: 7001, url: "synthetic-story" }',
        'workData: { id: 7001, url: "synthetic-story" }, meta: { pages_count: 3 }'
      );
    const first = await extractLiteroticaPage(
      new DOMParser().parseFromString(html, 'text/html'),
      'https://www.literotica.com/s/synthetic-story'
    );

    expect(first).toMatchObject({
      status: 'eligible',
      reader: { currentPage: 1, pageCount: 3, complete: false }
    });
  });

  it('acquires an explicit Series in declared order with submission-scoped story details', async () => {
    const current = await extractLiteroticaPage(
      new DOMParser().parseFromString(currentStoryPage({
        submissionId: 7002,
        title: 'Part Two',
        prose: 'Second submission.',
        series: { id: 9001, ordinal: 2, count: 3 }
      }), 'text/html'),
      'https://www.literotica.com/s/part-two'
    );
    if (current.status !== 'eligible') throw new Error('Expected an eligible Series fixture.');
    expect(current.reader.series).toEqual({
      seriesId: '9001',
      url: 'https://www.literotica.com/series/se/9001',
      ordinal: 2,
      count: 3
    });
    const requests: string[] = [];

    const acquired = await acquireLiteroticaWork(current, {
      fetcher: async (input) => {
        const url = String(input);
        requests.push(url);
        const parsed = new URL(url);
        const html = parsed.pathname.startsWith('/series/se/')
          ? seriesPage()
          : parsed.pathname.endsWith('/part-one')
            ? currentStoryPage({ submissionId: 7001, title: 'Part One', prose: 'First submission.', series: { id: 9001, ordinal: 1, count: 3 }, tags: ['Opening'] })
            : currentStoryPage({ submissionId: 7003, title: 'Part Three', prose: 'Third submission.', series: { id: 9001, ordinal: 3, count: 3 }, tags: ['Finale'] });
        const response = new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
        Object.defineProperty(response, 'url', { value: url });
        return response;
      },
      delay: async () => undefined
    });

    expect(requests).toEqual([
      'https://www.literotica.com/series/se/9001',
      'https://www.literotica.com/s/part-one',
      'https://www.literotica.com/s/part-three'
    ]);
    expect(acquired).toMatchObject({
      sourceId: 'literotica',
      nativeWorkId: 'series:9001',
      workId: 'literotica:series:9001',
      workTitle: 'Synthetic Series'
    });
    expect(acquired.chapters.map(({ chapterId, ordinal, title, sourceText }) => ({ chapterId, ordinal, title, sourceText }))).toEqual([
      { chapterId: '7001', ordinal: 1, title: 'Part One', sourceText: 'First submission.' },
      { chapterId: '7002', ordinal: 2, title: 'Part Two', sourceText: 'Second submission.' },
      { chapterId: '7003', ordinal: 3, title: 'Part Three', sourceText: 'Third submission.' }
    ]);
    expect(acquired.tagContext).toBeUndefined();
    expect(acquired.chapters[0]?.tagContext?.groups).toContainEqual({ label: 'Tags', values: ['Opening'] });
    expect(acquired.chapters[2]?.tagContext?.groups).toContainEqual({ label: 'Tags', values: ['Finale'] });
    expect(acquired.exportSnapshot.metadata.title).toBe('Synthetic Series');
  });

  it('retains an unavailable Series part as a continuity gap and never crosses it', async () => {
    const current = await extractLiteroticaPage(
      new DOMParser().parseFromString(currentStoryPage({
        submissionId: 7003,
        title: 'Part Three',
        prose: 'Third submission.',
        series: { id: 9001, ordinal: 3, count: 3 }
      }), 'text/html'),
      'https://www.literotica.com/s/part-three'
    );
    if (current.status !== 'eligible') throw new Error('Expected an eligible Series fixture.');

    const acquired = await acquireLiteroticaWork(current, {
      fetcher: async (input) => {
        const url = String(input);
        const html = new URL(url).pathname.startsWith('/series/se/')
          ? seriesPage({ unavailableOrdinal: 2 })
          : currentStoryPage({ submissionId: 7001, title: 'Part One', prose: 'First submission.', series: { id: 9001, ordinal: 1, count: 3 } });
        const response = new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
        Object.defineProperty(response, 'url', { value: url });
        return response;
      },
      delay: async () => undefined
    });

    expect(acquired.chapters.map(({ chapterId, availability }) => ({ chapterId, availability }))).toEqual([
      { chapterId: '7001', availability: undefined },
      { chapterId: '7002', availability: 'unavailable' },
      { chapterId: '7003', availability: undefined }
    ]);
    expect(() => rangeSelection(acquired, '7001', '7003')).toThrow('unavailable');
    expect(rangeSelection(acquired, '7003', '7003').causalChapters.map(({ chapterId }) => chapterId)).toEqual(['7003']);
    expect(acquired.exportSnapshot.chapters.map(({ chapterId }) => chapterId)).toEqual(['7001', '7003']);
  });
});

function currentStoryPage(options: {
  page?: number;
  pageCount?: number;
  prose?: string;
  submissionId?: number;
  title?: string;
  tags?: string[];
  series?: { id: number; ordinal: number; count: number };
} = {}): string {
  const page = options.page ?? 1;
  const pageCount = options.pageCount ?? 1;
  const prose = options.prose;
  const submissionId = options.submissionId ?? 7001;
  const title = options.title ?? 'Synthetic Story';
  const tags = options.tags ?? ['Slow Burn', 'Tender'];
  const series = options.series
    ? `<p><a class="_files__link_fixture" href="/series/se/${options.series.id}">Part ${options.series.ordinal} of the ${options.series.count} part series</a></p>`
    : '';
  const pagination = pageCount > 1
    ? `<nav class="_pagination_fixture">${Array.from({ length: pageCount }, (_value, index) => {
        const value = index + 1;
        return `<a href="/s/synthetic-story${value === 1 ? '' : `?page=${value}`}"${value === page ? ' aria-current="page"' : ''}>${value}</a>`;
      }).join('')}</nav>`
    : '';
  return `<!doctype html><html lang="en"><head><title>${title}</title></head><body>
    <script>window.__fixture = { workData: { id: ${submissionId}, url: "synthetic-story" } };</script>
    <nav class="_breadcrumbs_fixture"><a href="/">Home</a><a href="/c/romance">Romance</a></nav>
    <h1>${title}</h1>
    <a class="_author__title_fixture" href="/authors/FixtureAuthor">Fixture Author</a>
    <div id="tabpanel-tags">${tags.map((tag) => `<a class="av_as">${tag}</a>`).join('')}</div>
    ${series}
    <section data-author-note><h2>Author's Note</h2><p>A fixture-only note.</p></section>
    <div class="_article__content_fixture"><div>
      ${prose ? `<p>${prose}</p>` : `<p>First <b>line</b>.</p>
      <img src="https://uploads.literotica.com/fixture.png" alt="Fixture illustration">
      <p>Second paragraph.</p>`}
    </div></div>
    ${pagination}
  </body></html>`;
}

function seriesPage(options: { unavailableOrdinal?: number } = {}): string {
  return `<!doctype html><html lang="en"><head><title>Synthetic Series</title></head><body>
    <script>window.__fixture = { seriesInfo: { id: 9001 } };</script>
    <h1>Synthetic Series</h1>
    <section data-series-parts><ol>
      <li data-series-part><a href="/s/part-one">Part One</a></li>
      ${options.unavailableOrdinal === 2
        ? '<li data-series-part data-story-id="7002"><span>Part Two</span><strong>Unavailable</strong></li>'
        : '<li data-series-part><a href="/s/part-two">Part Two</a></li>'}
      <li data-series-part><a href="/s/part-three">Part Three</a></li>
    </ol></section>
  </body></html>`;
}

function classicStoryPage(): string {
  return `<!doctype html><html lang="en"><head><title>Synthetic Story</title></head><body>
    <a class="b-report-problem-story" href="/stories/report.php?id=7001">Report</a>
    <div id="BreadCrumbComponent"><a href="/">Home</a><a href="/c/romance">Romance</a></div>
    <h1>Synthetic Story</h1>
    <span class="b-story-user-y"><a href="/authors/FixtureAuthor">Fixture Author</a></span>
    <div id="tabpanel-tags"><a class="av_as">Slow Burn</a><a class="av_as">Tender</a></div>
    <section class="author-note"><h2>Author's Note</h2><p>A fixture-only note.</p></section>
    <div class="aa_ht"><div>
      <p>First <b>line</b>.</p>
      <img src="https://uploads.literotica.com/fixture.png" alt="Fixture illustration">
      <p>Second paragraph.</p>
    </div></div>
  </body></html>`;
}
