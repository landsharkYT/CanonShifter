import { describe, expect, it, vi } from 'vitest';
import { acquireAo3EntireWork, extractAo3Work } from '../src/ao3/extract';
import { ReadingRenderer } from '../src/adapters/reading-renderer';

function page(markup: string): Document {
  const document = new DOMParser().parseFromString(markup, 'text/html');
  return document;
}

describe('AO3 adapter', () => {
  it('extracts the story body while keeping notes and images outside model input', async () => {
    const result = await extractAo3Work(
      page(`
        <div id="workskin">
          <div class="preface group"><h2 class="title heading">Maid to Order</h2></div>
          <div id="chapters">
            <div class="chapter">
              <div class="preface"><div class="notes">Beginning author note</div></div>
              <div class="userstuff" role="article">
                <p>First <em>story</em> paragraph.</p>
                <img src="https://cdn.example/image.png" alt="A map">
                <p>Second paragraph.</p>
              </div>
              <div class="notes end">Ending author note</div>
            </div>
          </div>
        </div>
      `),
      'https://archiveofourown.org/works/12345?view_adult=true'
    );

    expect(result.status).toBe('eligible');
    if (result.status !== 'eligible') return;
    expect(result.workId).toBe('12345');
    expect(result.workTitle).toBe('Maid to Order');
    expect(result.sourceText).toBe('First story paragraph.\nSecond paragraph.');
    expect(result.modelText).toBe('First story paragraph.\n[[IMAGE:0]]\nSecond paragraph.');
    expect(result.notes).toEqual(['Beginning author note', 'Ending author note']);
    expect(result.segments).toEqual([
      { kind: 'html', html: '<p>First <em>story</em> paragraph.</p>' },
      { kind: 'image', src: 'https://cdn.example/image.png', alt: 'A map' },
      { kind: 'html', html: '<p>Second paragraph.</p>' }
    ]);
    expect(result.fingerprint).toHaveLength(64);
  });

  it('maps AO3 work metadata and scoped notes into a site-neutral export snapshot', async () => {
    const result = await extractAo3Work(page(`
      <div id="workskin">
        <div class="preface group">
          <h2 class="title heading">Maid to Order</h2>
          <h3 class="byline heading"><a rel="author">Alice</a><a rel="author">Bob</a></h3>
          <div class="summary module"><blockquote class="userstuff"><p>A <em>summary</em>.</p></blockquote></div>
          <div class="notes module"><blockquote class="userstuff"><p>Work note.</p></blockquote></div>
        </div>
        <dl class="work meta group">
          <dt class="rating tags">Rating:</dt><dd class="rating tags"><a class="tag">Teen</a></dd>
          <dt class="relationship tags">Relationships:</dt><dd class="relationship tags"><a class="tag">Alice/Bob</a></dd>
          <dt class="language">Language:</dt><dd class="language">English</dd><dt>Chapters:</dt><dd class="chapters">1/1</dd>
        </dl>
        <div id="chapters"><div class="chapter"><div class="preface"><div class="notes"><blockquote class="userstuff"><p>Beginning.</p></blockquote></div></div><div class="userstuff" role="article"><p>Story.</p></div><div class="notes end"><blockquote class="userstuff"><p>Ending.</p></blockquote></div></div></div>
      </div>
    `), 'https://archiveofourown.org/works/12345?view_full_work=true');
    expect(result.status).toBe('eligible');
    if (result.status !== 'eligible') return;
    expect(result.exportSnapshot!.metadata).toMatchObject({
      title: 'Maid to Order', authors: ['Alice', 'Bob'], canonicalUrl: 'https://archiveofourown.org/works/12345', language: 'en',
      tagGroups: [{ label: 'Rating', values: ['Teen'] }, { label: 'Relationships', values: ['Alice/Bob'] }]
    });
    expect(result.exportSnapshot!.metadata.summary).toBeDefined();
    expect(result.exportSnapshot!.metadata.workNotes).toBeDefined();
    expect(result.exportSnapshot!.chapters[0]).toMatchObject({ chapterId: 'work-12345', ordinal: 1 });
    expect(result.exportSnapshot!.chapters[0]?.beginningNotes).toBeDefined();
    expect(result.exportSnapshot!.chapters[0]?.endNotes).toBeDefined();
    expect(result.tagContext).toEqual({
      groups: [{ label: 'Rating', values: ['Teen'] }, { label: 'Relationships', values: ['Alice/Bob'] }]
    });
  });

  it('declares Tag-context capability even when an AO3 work has no displayed tags', async () => {
    const result = await extractAo3Work(
      page('<div id="chapters"><div class="chapter"><div class="userstuff" role="article"><p>Story.</p></div></div></div>'),
      'https://archiveofourown.org/works/12345'
    );
    expect(result.status).toBe('eligible');
    if (result.status !== 'eligible') return;
    expect(result.tagContext).toEqual({ groups: [] });
  });

  it('extracts a chaptered work with stable chapter identities and chapter-local image placeholders', async () => {
    const result = await extractAo3Work(
      page(`<div id="chapters">
        <div class="chapter" id="chapter-101"><h3 class="title">One</h3><div class="userstuff" role="article"><p>First.</p><img src="/one.png" alt="one"></div></div>
        <div class="chapter" id="chapter-202"><h3 class="title">Two</h3><div class="userstuff" role="article"><p>Second.</p><img src="/two.png" alt="two"></div></div>
      </div>`),
      'https://archiveofourown.org/works/12345'
    );

    expect(result.status).toBe('eligible');
    if (result.status !== 'eligible') return;
    expect(result.chapters.map(({ chapterId, ordinal, title, modelText }) => ({ chapterId, ordinal, title, modelText }))).toEqual([
      { chapterId: '101', ordinal: 1, title: 'One', modelText: 'First.\n[[IMAGE:0]]' },
      { chapterId: '202', ordinal: 2, title: 'Two', modelText: 'Second.\n[[IMAGE:0]]' }
    ]);
    expect(result.currentChapterId).toBe('101');
  });

  it('uses the same synthetic identity for a one-chapter work opened through a chapter URL', async () => {
    const result = await extractAo3Work(
      page('<dl class="work meta"><dd class="chapters">1/1</dd></dl><div id="chapters"><div class="chapter" id="chapter-777"><div class="userstuff" role="article"><p>Only chapter.</p></div></div></div>'),
      'https://archiveofourown.org/works/12345/chapters/777'
    );

    expect(result.status).toBe('eligible');
    if (result.status !== 'eligible') return;
    expect(result.currentChapterId).toBe('work-12345');
    expect(result.chapters[0]?.chapterId).toBe('work-12345');
  });

  it('indexes images at every nesting depth in DOM order', async () => {
    const result = await extractAo3Work(
      page('<div id="chapters"><div class="chapter"><div class="userstuff" role="article"><p>Before <span><img src="/one.png" alt="one"> middle <em><img src="/two.png" alt="two"></em> after.</span></p></div></div></div>'),
      'https://archiveofourown.org/works/12345'
    );

    expect(result.status).toBe('eligible');
    if (result.status !== 'eligible') return;
    expect(result.modelText).toContain('Before [[IMAGE:0]] middle [[IMAGE:1]] after.');
    expect(result.segments.filter((segment) => segment.kind === 'image')).toEqual([
      { kind: 'image', src: 'https://archiveofourown.org/one.png', alt: 'one' },
      { kind: 'image', src: 'https://archiveofourown.org/two.png', alt: 'two' }
    ]);
    expect(result.segments.map((segment) => segment.kind)).toEqual(['html', 'image', 'html', 'image', 'html']);
  });

  it('includes fixed image identity in chapter fingerprints and range snapshots', async () => {
    const first = await extractAo3Work(
      page('<div id="chapters"><div class="userstuff" role="article"><p>Same.</p><img src="/first.png" alt="first"></div></div>'),
      'https://archiveofourown.org/works/12345'
    );
    const second = await extractAo3Work(
      page('<div id="chapters"><div class="userstuff" role="article"><p>Same.</p><img src="/second.png" alt="second"></div></div>'),
      'https://archiveofourown.org/works/12345'
    );
    expect(first.status).toBe('eligible');
    expect(second.status).toBe('eligible');
    if (first.status !== 'eligible' || second.status !== 'eligible') return;
    expect(first.fingerprint).not.toBe(second.fingerprint);
    const rangeChapter = (await import('../src/ao3/extract')).toChapteredWorkSnapshot(first).chapters[0];
    expect(rangeChapter?.images).toEqual([
      { src: 'https://archiveofourown.org/first.png', alt: 'first' }
    ]);
    expect(rangeChapter?.segments).toEqual([
      { kind: 'html', html: '<p>Same.</p>' },
      { kind: 'image', imageIndex: 0 }
    ]);
  });

  it('carries the reader\'s adult-content acknowledgement into the credential-free Entire Work request', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(`
      <div id="chapters"><div class="chapter" id="chapter-9"><div class="userstuff" role="article"><p>Chapter.</p></div></div></div>
    `, { status: 200, headers: { 'content-type': 'text/html' } }));

    const result = await acquireAo3EntireWork('12345', 'https://archiveofourown.org/works/12345/chapters/9?view_adult=true', fetcher);

    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledWith('https://archiveofourown.org/works/12345?view_full_work=true&view_adult=true', expect.objectContaining({ credentials: 'omit', redirect: 'error' }));
    expect(result.status).toBe('eligible');
  });

  it('keeps one status indicator when a development reload starts a replacement reader', () => {
    const document = page('<div id="chapters"><div class="userstuff" role="article"><p>Story.</p></div></div>');
    const story = document.querySelector<HTMLElement>('#chapters .userstuff');
    expect(story).not.toBeNull();

    new ReadingRenderer(story!, document);
    new ReadingRenderer(story!, document);

    expect(document.querySelectorAll('#canonshifter-indicator')).toHaveLength(1);
  });

  it('inserts only reconstructed safe markup into the story body', () => {
    const document = page('<div id="chapters"><div class="userstuff" role="article"><p>Source.</p></div></div>');
    const story = document.querySelector<HTMLElement>('#chapters .userstuff');
    const renderer = new ReadingRenderer(story!, document);

    renderer.apply('<p onclick="steal()">Changed <em>text</em>.</p><svg><script>steal()</script></svg>');

    expect(story?.querySelector('script, svg, [onclick]')).toBeNull();
    expect(story?.textContent).toBe('Changed text.');
  });
});
