import { describe, expect, it } from 'vitest';
import { acquireFanFictionWork, extractFanFictionPage } from '../src/fanfiction-net/extract';

describe('FanFiction.net desktop Page adapter', () => {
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
