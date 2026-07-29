import { describe, expect, it } from 'vitest';
import { acquireFanFictionWork, extractFanFictionPage } from '../src/fanfiction-net/extract';
import { transformationSourceText } from '../src/range/sectioning';
import { countStoryWords } from '../src/word-count';

describe('FanFiction.net desktop Page adapter', () => {
  it('treats a validated selector-free single chapter as a complete Work without another request', async () => {
    const document = new DOMParser().parseFromString(
      storyPage(1, 'Only chapter source.')
        .replace('Chapters: 3', 'Chapters: 1')
        .replace(/<select id="chap_select">.*?<\/select>/su, ''),
      'text/html'
    );
    const extraction = await extractFanFictionPage(
      document,
      'https://www.fanfiction.net/s/9001/1/Synthetic-Story'
    );
    if (extraction.status !== 'eligible') throw new Error('Expected an eligible single-chapter fixture.');
    let fetched = false;

    const snapshot = await acquireFanFictionWork(extraction, {
      fetcher: async () => {
        fetched = true;
        throw new Error('A complete single-chapter Work must not be fetched again.');
      }
    });

    expect(fetched).toBe(false);
    expect(snapshot.chapters).toEqual([
      expect.objectContaining({
        chapterId: '1',
        ordinal: 1,
        title: 'Chapter 1',
        sourceText: 'Only chapter source.'
      })
    ]);
  });

  it('extracts a source-qualified current chapter and source-labeled Story details', async () => {
    const document = new DOMParser().parseFromString(`
      <!doctype html>
      <html><body>
        <div id="content_wrapper_inner">
          <a class="xcontrast_txt" href="/s/9001/1/Synthetic-Story">Synthetic Story</a>
          <a href="/u/42/Synthetic-Author">Synthetic Author</a>
          <div id="pre_story_links"><a href="/book/Synthetic-World/">Synthetic World</a></div>
          <div id="profile_top">
            <span class="xgray">Rated: Fiction T - English - Adventure/Romance - [Aster, Birch] Cedar - Chapters: 3 - Words: 1,234 - Status: Complete - id: 9001</span>
          </div>
          <select id="chap_select">
            <option value="1">1. Arrival</option>
            <option value="2" selected>2. Chapter 2</option>
            <option value="3">3. Departure</option>
          </select>
          <div id="storytext"><p>Second chapter source prose.</p><p><b>Strong</b> and <i>emphasized</i>.</p><div><b><div>Wanna put my lips</div><div>All over you</div></b></div></div>
        </div>
      </body></html>
    `, 'text/html');

    const extraction = await extractFanFictionPage(
      document,
      'https://www.fanfiction.net/s/9001/2/Synthetic-Story'
    );

    expect(extraction).toMatchObject({
      status: 'eligible',
      sourceId: 'fanfiction-net',
      nativeWorkId: '9001',
      workId: 'fanfiction-net:9001',
      currentChapterId: '2',
      workTitle: 'Synthetic Story',
      entireWork: false,
      sourceText: 'Second chapter source prose.\nStrong and emphasized.\nWanna put my lipsAll over you',
      tagContext: {
        groups: [
          { label: 'Category', values: ['Synthetic World'] },
          { label: 'Rating', values: ['T'] },
          { label: 'Language', values: ['English'] },
          { label: 'Genres', values: ['Adventure', 'Romance'] },
          { label: 'Characters', values: ['Cedar'] },
          { label: 'Pairings', values: ['Aster / Birch'] },
          { label: 'Status', values: ['Complete'] }
        ]
      }
    });
    if (extraction.status !== 'eligible') throw new Error('Expected eligible fixture.');
    expect(extraction.chapters).toEqual([
      expect.objectContaining({ chapterId: '2', ordinal: 2, title: 'Chapter 2', sourceText: 'Second chapter source prose.\nStrong and emphasized.\nWanna put my lipsAll over you' })
    ]);
    expect(extraction.segments).toContainEqual({
      kind: 'html',
      html: '<strong>Wanna put my lips<br>All over you</strong>'
    });
    expect(extraction.exportSnapshot?.metadata).toMatchObject({
      title: 'Synthetic Story',
      authors: ['Synthetic Author'],
      canonicalUrl: 'https://www.fanfiction.net/s/9001/2/',
      language: 'en'
    });
  });

  it('acquires one complete Work snapshot sequentially through the existing browser session', async () => {
    const currentDocument = new DOMParser().parseFromString(storyPage(2, 'Second source.'), 'text/html');
    const current = await extractFanFictionPage(currentDocument, 'https://www.fanfiction.net/s/9001/2/Synthetic-Story');
    if (current.status !== 'eligible') throw new Error('Expected eligible current page.');
    const requests: Array<{ url: string; credentials?: RequestCredentials }> = [];
    const delays: number[] = [];
    const progress: Array<{ completed: number; total: number; chapterOrdinal?: number }> = [];

    const snapshot = await acquireFanFictionWork(current, {
      fetcher: async (input, init) => {
        const url = String(input);
        requests.push({ url, credentials: init?.credentials });
        const ordinal = Number(new URL(url).pathname.split('/')[3]);
        const response = new Response(storyPage(ordinal, `${['First', 'Second', 'Third'][ordinal - 1]} source.`), {
          status: 200,
          headers: { 'content-type': 'text/html' }
        });
        Object.defineProperty(response, 'url', { value: url });
        return response;
      },
      delay: async (milliseconds) => { delays.push(milliseconds); },
      onProgress(update) { progress.push(update); }
    });

    expect(requests).toEqual([
      { url: 'https://www.fanfiction.net/s/9001/1/', credentials: 'include' },
      { url: 'https://www.fanfiction.net/s/9001/3/', credentials: 'include' }
    ]);
    expect(delays).toEqual([1000]);
    expect(progress).toEqual([
      { completed: 1, total: 3, chapterOrdinal: 2 },
      { completed: 2, total: 3, chapterOrdinal: 1 },
      { completed: 3, total: 3, chapterOrdinal: 3 }
    ]);
    expect(snapshot).toMatchObject({
      workId: 'fanfiction-net:9001',
      chapters: [
        { chapterId: '1', ordinal: 1, title: 'Arrival', sourceText: 'First source.' },
        { chapterId: '2', ordinal: 2, title: 'Chapter 2', sourceText: 'Second source.' },
        { chapterId: '3', ordinal: 3, title: 'Departure', sourceText: 'Third source.' }
      ]
    });
  });

  it('retries transient responses twice with bounded Retry-After and never returns a partial snapshot', async () => {
    const currentDocument = new DOMParser().parseFromString(storyPage(2, 'Second source.'), 'text/html');
    const current = await extractFanFictionPage(currentDocument, 'https://www.fanfiction.net/s/9001/2/Synthetic-Story');
    if (current.status !== 'eligible') throw new Error('Expected eligible current page.');
    let chapterOneAttempts = 0;
    const delays: number[] = [];

    const snapshot = await acquireFanFictionWork(current, {
      fetcher: async (input) => {
        const url = String(input);
        const ordinal = Number(new URL(url).pathname.split('/')[3]);
        chapterOneAttempts += ordinal === 1 ? 1 : 0;
        const transient = ordinal === 1 && chapterOneAttempts === 1;
        const response = new Response(transient ? 'busy' : storyPage(ordinal, `${ordinal === 1 ? 'First' : 'Third'} source.`), {
          status: transient ? 429 : 200,
          headers: transient
            ? { 'content-type': 'text/plain', 'retry-after': '120' }
            : { 'content-type': 'text/html' }
        });
        Object.defineProperty(response, 'url', { value: url });
        return response;
      },
      delay: async (milliseconds) => { delays.push(milliseconds); }
    });

    expect(chapterOneAttempts).toBe(2);
    expect(delays).toEqual([60_000, 1000]);
    expect(snapshot.chapters).toHaveLength(3);
  });

  it('cancels immediately while waiting for a retry', async () => {
    const current = await extractFanFictionPage(
      new DOMParser().parseFromString(storyPage(2, 'Second source.'), 'text/html'),
      'https://www.fanfiction.net/s/9001/2/Synthetic-Story'
    );
    if (current.status !== 'eligible') throw new Error('Expected eligible current page.');
    const controller = new AbortController();
    let startedDelay = false;
    const acquisition = acquireFanFictionWork(current, {
      signal: controller.signal,
      fetcher: async (input) => {
        const response = new Response('busy', { status: 429, headers: { 'retry-after': '60' } });
        Object.defineProperty(response, 'url', { value: String(input) });
        return response;
      },
      delay: async () => {
        startedDelay = true;
        await new Promise<void>(() => undefined);
      }
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(startedDelay).toBe(true);
    controller.abort(new DOMException('Cancelled.', 'AbortError'));

    await expect(acquisition).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('FanFiction.net mobile Page adapter', () => {
  it('keeps a long formatted chapter provider-identical across desktop and mobile Page families', async () => {
    const prose = Array.from({ length: 150 }, (_value, index) =>
      `<p>Passage ${index + 1} preserves deliberate dialogue chronology <b>bold emphasis</b> <i>soft emphasis</i> and formatting.</p>`
    ).join('');
    const desktop = await extractFanFictionPage(
      new DOMParser().parseFromString(
        storyPage(2, 'LONG_PROSE').replace('<p>LONG_PROSE</p>', prose),
        'text/html'
      ),
      'https://www.fanfiction.net/s/9001/2/Synthetic-Story'
    );
    const mobile = await extractFanFictionPage(
      new DOMParser().parseFromString(
        mobileStoryPage(2, 'LONG_PROSE').replace('<p>LONG_PROSE</p>', prose),
        'text/html'
      ),
      'https://m.fanfiction.net/s/9001/2/Synthetic-Story'
    );
    if (desktop.status !== 'eligible' || mobile.status !== 'eligible') throw new Error('Expected eligible long-form fixtures.');

    const desktopProviderSource = transformationSourceText(
      desktop.modelText,
      desktop.segments.map((segment, imageIndex) => segment.kind === 'html'
        ? segment
        : { kind: 'image' as const, imageIndex })
    );
    const mobileProviderSource = transformationSourceText(
      mobile.modelText,
      mobile.segments.map((segment, imageIndex) => segment.kind === 'html'
        ? segment
        : { kind: 'image' as const, imageIndex })
    );

    expect(countStoryWords(desktopProviderSource)).toBeGreaterThan(1_500);
    expect(desktop.segments).toHaveLength(150);
    expect(mobile.segments).toHaveLength(150);
    expect(desktopProviderSource).toContain('Passage 1 preserves');
    expect(desktopProviderSource).toContain('Passage 150 preserves');
    expect(mobileProviderSource).toBe(desktopProviderSource);
    expect(mobile.fingerprint).toBe(desktop.fingerprint);
  });

  it('extracts the same Work identity and fingerprint through mobile-specific markup', async () => {
    const desktop = await extractFanFictionPage(
      new DOMParser().parseFromString(storyPage(2, 'Second source.'), 'text/html'),
      'https://www.fanfiction.net/s/9001/2/Synthetic-Story'
    );
    const mobile = await extractFanFictionPage(
      new DOMParser().parseFromString(mobileStoryPage(2, 'Second source.'), 'text/html'),
      'https://m.fanfiction.net/s/9001/2/Synthetic-Story'
    );

    expect(mobile).toMatchObject({
      status: 'eligible',
      sourceId: 'fanfiction-net',
      pageFamilyId: 'fanfiction-net-mobile',
      nativeWorkId: '9001',
      workId: 'fanfiction-net:9001',
      currentChapterId: '2',
      sourceText: 'Second source.',
      tagContext: {
        groups: [
          { label: 'Category', values: ['Synthetic World'] },
          { label: 'Rating', values: ['T'] },
          { label: 'Language', values: ['English'] },
          { label: 'Genres', values: ['Adventure', 'Romance'] },
          { label: 'Characters', values: ['Cedar'] },
          { label: 'Pairings', values: ['Aster / Birch'] },
          { label: 'Status', values: ['Complete'] }
        ]
      }
    });
    if (desktop.status !== 'eligible' || mobile.status !== 'eligible') throw new Error('Expected eligible fixtures.');
    expect(mobile.fingerprint).toBe(desktop.fingerprint);
  });

  it('preserves equivalent formatting and embedded commentary and accepts Fiction M', async () => {
    const prose = 'Opening.<br><b>Bold</b> and <i>soft</i>.<hr>Embedded author commentary.';
    const desktop = await extractFanFictionPage(
      new DOMParser().parseFromString(storyPage(2, prose).replace('Fiction T', 'Fiction M'), 'text/html'),
      'https://www.fanfiction.net/s/9001/2/Synthetic-Story'
    );
    const mobile = await extractFanFictionPage(
      new DOMParser().parseFromString(mobileStoryPage(2, prose).replace('Fiction T', 'Fiction M'), 'text/html'),
      'https://m.fanfiction.net/s/9001/2/Synthetic-Story'
    );
    if (desktop.status !== 'eligible' || mobile.status !== 'eligible') throw new Error('Expected eligible fixtures.');

    expect(mobile.fingerprint).toBe(desktop.fingerprint);
    expect(mobile.sourceText).toContain('Embedded author commentary.');
    expect(mobile.tagContext?.groups).toContainEqual({ label: 'Rating', values: ['M'] });
    const markup = mobile.segments.map((segment) => segment.kind === 'html' ? segment.html : '').join('');
    expect(markup).toContain('<br>');
    expect(markup).toContain('<strong>Bold</strong>');
    expect(markup).toContain('<em>soft</em>');
    expect(markup).toContain('<hr>');
  });

  it('keeps a readable chapter eligible when complete Story details are unavailable', async () => {
    const document = new DOMParser().parseFromString(
      mobileStoryPage(1, 'Readable source.').replace(/<div class="story-meta">.*?<\/div>/u, ''),
      'text/html'
    );

    const extraction = await extractFanFictionPage(document, 'https://m.fanfiction.net/s/9001/1/Synthetic-Story');

    expect(extraction).toMatchObject({
      status: 'eligible',
      pageFamilyId: 'fanfiction-net-mobile',
      sourceText: 'Readable source.'
    });
    if (extraction.status !== 'eligible') throw new Error('Expected eligible fixture.');
    expect(extraction.tagContext).toBeUndefined();
    expect(extraction.exportSnapshot.metadata.tagGroups).toEqual([]);
  });

  it('does not publish partial Story details or infer an unvalidated one-chapter inventory', async () => {
    const partialDetails = await extractFanFictionPage(
      new DOMParser().parseFromString(
        mobileStoryPage(1, 'Readable source.').replace('Status: Complete', 'Status: Finished'),
        'text/html'
      ),
      'https://m.fanfiction.net/s/9001/1/Synthetic-Story'
    );
    expect(partialDetails).toMatchObject({ status: 'eligible', pageFamilyId: 'fanfiction-net-mobile' });
    if (partialDetails.status !== 'eligible') throw new Error('Expected readable fixture.');
    expect(partialDetails.tagContext).toBeUndefined();

    const unvalidatedSingle = new DOMParser().parseFromString(
      mobileStoryPage(1, 'Readable source.')
        .replace(/<div class="story-meta">.*?<\/div>/u, '')
        .replace(/<select name="chapter">.*?<\/select>/su, ''),
      'text/html'
    );
    await expect(extractFanFictionPage(
      unvalidatedSingle,
      'https://m.fanfiction.net/s/9001/1/Synthetic-Story'
    )).resolves.toEqual({ status: 'ineligible', reason: 'ambiguous-chapters' });
  });

  it('acquires a complete mobile Work sequentially without leaving the mobile host', async () => {
    const current = await extractFanFictionPage(
      new DOMParser().parseFromString(mobileStoryPage(2, 'Second source.'), 'text/html'),
      'https://m.fanfiction.net/s/9001/2/Synthetic-Story'
    );
    if (current.status !== 'eligible') throw new Error('Expected eligible current page.');
    const requests: Array<{ url: string; redirect?: RequestRedirect }> = [];

    const snapshot = await acquireFanFictionWork(current, {
      fetcher: async (input, init) => {
        const url = String(input);
        requests.push({ url, redirect: init?.redirect });
        const ordinal = Number(new URL(url).pathname.split('/')[3]);
        const response = new Response(mobileStoryPage(ordinal, `${ordinal === 1 ? 'First' : 'Third'} source.`), {
          status: 200,
          headers: { 'content-type': 'text/html' }
        });
        Object.defineProperty(response, 'url', { value: url });
        return response;
      },
      delay: async () => undefined
    });

    expect(requests).toEqual([
      { url: 'https://m.fanfiction.net/s/9001/1/', redirect: 'manual' },
      { url: 'https://m.fanfiction.net/s/9001/3/', redirect: 'manual' }
    ]);
    expect(snapshot.chapters.map(({ sourceText }) => sourceText)).toEqual([
      'First source.',
      'Second source.',
      'Third source.'
    ]);
  });

  it('follows a bounded canonical redirect only within the same Page family', async () => {
    const current = await extractFanFictionPage(
      new DOMParser().parseFromString(mobileStoryPage(2, 'Second source.'), 'text/html'),
      'https://m.fanfiction.net/s/9001/2/Synthetic-Story'
    );
    if (current.status !== 'eligible') throw new Error('Expected eligible current page.');
    const requests: string[] = [];

    const snapshot = await acquireFanFictionWork(current, {
      fetcher: async (input) => {
        const url = String(input);
        requests.push(url);
        const ordinal = Number(new URL(url).pathname.split('/')[3]);
        const redirected = ordinal === 1 && !url.endsWith('/Synthetic-Story');
        const response = new Response(redirected ? '' : mobileStoryPage(ordinal, `${ordinal === 1 ? 'First' : 'Third'} source.`), {
          status: redirected ? 302 : 200,
          headers: redirected
            ? { location: `/s/9001/1/Synthetic-Story` }
            : { 'content-type': 'text/html' }
        });
        Object.defineProperty(response, 'url', { value: url });
        return response;
      },
      delay: async () => undefined
    });

    expect(requests.slice(0, 2)).toEqual([
      'https://m.fanfiction.net/s/9001/1/',
      'https://m.fanfiction.net/s/9001/1/Synthetic-Story'
    ]);
    expect(snapshot.chapters).toHaveLength(3);
  });

  it('keeps acquisition in the mobile Page family and rejects a cross-family redirect', async () => {
    const current = await extractFanFictionPage(
      new DOMParser().parseFromString(mobileStoryPage(2, 'Second source.'), 'text/html'),
      'https://m.fanfiction.net/s/9001/2/Synthetic-Story'
    );
    if (current.status !== 'eligible') throw new Error('Expected eligible current page.');
    const requests: Array<{ url: string; redirect?: RequestRedirect }> = [];

    await expect(acquireFanFictionWork(current, {
      fetcher: async (input, init) => {
        const requestedUrl = String(input);
        requests.push({ url: requestedUrl, redirect: init?.redirect });
        const response = new Response('', {
          status: 302,
          headers: { location: 'https://www.fanfiction.net/s/9001/1/' }
        });
        Object.defineProperty(response, 'url', { value: requestedUrl });
        return response;
      },
      delay: async () => undefined
    })).rejects.toMatchObject({ code: 'cross-family', chapterOrdinal: 1 });
    expect(requests).toEqual([{
      url: 'https://m.fanfiction.net/s/9001/1/',
      redirect: 'manual'
    }]);
  });

  it('rejects mobile challenge pages and wrong-Work acquisition responses', async () => {
    const challenged = new DOMParser().parseFromString(mobileStoryPage(1, 'Hidden.'), 'text/html');
    challenged.title = 'Just a moment...';
    await expect(extractFanFictionPage(
      challenged,
      'https://m.fanfiction.net/s/9001/1/Synthetic-Story'
    )).resolves.toEqual({ status: 'ineligible', reason: 'missing-story-body' });

    const current = await extractFanFictionPage(
      new DOMParser().parseFromString(mobileStoryPage(2, 'Second source.'), 'text/html'),
      'https://m.fanfiction.net/s/9001/2/Synthetic-Story'
    );
    if (current.status !== 'eligible') throw new Error('Expected eligible current page.');
    await expect(acquireFanFictionWork(current, {
      fetcher: async (input) => {
        const response = new Response(mobileStoryPage(1, 'Wrong work.'), {
          status: 200,
          headers: { 'content-type': 'text/html' }
        });
        Object.defineProperty(response, 'url', {
          value: String(input).replace('/s/9001/', '/s/9002/')
        });
        return response;
      },
      delay: async () => undefined
    })).rejects.toMatchObject({ code: 'identity-mismatch', chapterOrdinal: 1 });
  });
});

describe('FanFiction.net Work acquisition invariants', () => {
  it.each([
    {
      family: 'desktop',
      url: 'https://www.fanfiction.net/s/9001/2/Synthetic-Story',
      page: storyPage
    },
    {
      family: 'mobile',
      url: 'https://m.fanfiction.net/s/9001/2/Synthetic-Story',
      page: mobileStoryPage
    }
  ])('rejects $family inventory drift without returning a partial Work snapshot', async ({ url, page }) => {
    const current = await extractFanFictionPage(
      new DOMParser().parseFromString(page(2, 'Second source.'), 'text/html'),
      url
    );
    if (current.status !== 'eligible') throw new Error('Expected eligible current page.');

    await expect(acquireFanFictionWork(current, {
      fetcher: async (input) => {
        const requestedUrl = String(input);
        const changedInventory = page(1, 'First source.')
          .replace('Chapters: 3', 'Chapters: 2')
          .replace(/<option value="3".*?<\/option>/u, '');
        const response = new Response(changedInventory, {
          status: 200,
          headers: { 'content-type': 'text/html' }
        });
        Object.defineProperty(response, 'url', { value: requestedUrl });
        return response;
      },
      delay: async () => undefined
    })).rejects.toMatchObject({
      code: 'inventory-changed',
      chapterOrdinal: 1
    });
  });

  it('rejects a desktop acquisition response served through the separately permissioned mobile Page family', async () => {
    const current = await extractFanFictionPage(
      new DOMParser().parseFromString(storyPage(2, 'Second source.'), 'text/html'),
      'https://www.fanfiction.net/s/9001/2/Synthetic-Story'
    );
    if (current.status !== 'eligible') throw new Error('Expected eligible desktop page.');

    await expect(acquireFanFictionWork(current, {
      fetcher: async () => {
        const response = new Response(mobileStoryPage(1, 'First source.'), {
          status: 200,
          headers: { 'content-type': 'text/html' }
        });
        Object.defineProperty(response, 'url', { value: 'https://m.fanfiction.net/s/9001/1/' });
        return response;
      },
      delay: async () => undefined
    })).rejects.toMatchObject({
      code: 'cross-family',
      chapterOrdinal: 1
    });
  });
});

function storyPage(currentOrdinal: number, prose: string): string {
  return `<!doctype html><html><body>
    <div id="content_wrapper_inner">
      <a class="xcontrast_txt" href="/s/9001/${currentOrdinal}/Synthetic-Story">Synthetic Story</a>
      <a href="/u/42/Synthetic-Author">Synthetic Author</a>
      <div id="pre_story_links"><a href="/book/Synthetic-World/">Synthetic World</a></div>
      <div id="profile_top"><span class="xgray">Rated: Fiction T - English - Adventure/Romance - [Aster, Birch] Cedar - Chapters: 3 - Words: 1,234 - Status: Complete - id: 9001</span></div>
      <select id="chap_select">
        <option value="1"${currentOrdinal === 1 ? ' selected' : ''}>1. Arrival</option>
        <option value="2"${currentOrdinal === 2 ? ' selected' : ''}>2. Chapter 2</option>
        <option value="3"${currentOrdinal === 3 ? ' selected' : ''}>3. Departure</option>
      </select>
      <div id="storytext"><p>${prose}</p></div>
    </div>
  </body></html>`;
}

function mobileStoryPage(currentOrdinal: number, prose: string): string {
  return `<!doctype html><html><body>
    <main id="story">
      <h1><a href="/s/9001/${currentOrdinal}/Synthetic-Story">Synthetic Story</a></h1>
      <a href="/u/42/Synthetic-Author">Synthetic Author</a>
      <div class="story-category"><a href="/book/Synthetic-World/">Synthetic World</a></div>
      <div class="story-meta">Rated: Fiction T - English - Adventure/Romance - [Aster, Birch] Cedar - Chapters: 3 - Words: 1,234 - Status: Complete - id: 9001</div>
      <select name="chapter">
        <option value="1"${currentOrdinal === 1 ? ' selected' : ''}>1. Arrival</option>
        <option value="2"${currentOrdinal === 2 ? ' selected' : ''}>2. Chapter 2</option>
        <option value="3"${currentOrdinal === 3 ? ' selected' : ''}>3. Departure</option>
      </select>
      <div id="storytextp" class="storytextp"><div id="storytext" class="storytext xcontrast_txt nocopy"><p>${prose}</p></div></div>
    </main>
  </body></html>`;
}
