import { describe, expect, it } from 'vitest';
import { extractAo3Work } from '../src/ao3/extract';
import { Ao3Renderer } from '../src/ao3/render';

function page(markup: string): Document {
  const document = new DOMParser().parseFromString(markup, 'text/html');
  return document;
}

describe('AO3 adapter', () => {
  it('extracts the story body while keeping notes and images outside model input', async () => {
    const result = await extractAo3Work(
      page(`
        <div id="workskin">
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

  it('rejects a multi-chapter work', async () => {
    const result = await extractAo3Work(
      page('<div id="chapters"><div class="chapter"></div><div class="chapter"></div></div>'),
      'https://archiveofourown.org/works/12345'
    );

    expect(result).toEqual({ status: 'ineligible', reason: 'multi-chapter' });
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

  it('keeps one status indicator when a development reload starts a replacement reader', () => {
    const document = page('<div id="chapters"><div class="userstuff" role="article"><p>Story.</p></div></div>');
    const story = document.querySelector<HTMLElement>('#chapters .userstuff');
    expect(story).not.toBeNull();

    new Ao3Renderer(story!, document);
    new Ao3Renderer(story!, document);

    expect(document.querySelectorAll('#canonshifter-indicator')).toHaveLength(1);
  });

  it('inserts only reconstructed safe markup into the story body', () => {
    const document = page('<div id="chapters"><div class="userstuff" role="article"><p>Source.</p></div></div>');
    const story = document.querySelector<HTMLElement>('#chapters .userstuff');
    const renderer = new Ao3Renderer(story!, document);

    renderer.apply('<p onclick="steal()">Changed <em>text</em>.</p><svg><script>steal()</script></svg>');

    expect(story?.querySelector('script, svg, [onclick]')).toBeNull();
    expect(story?.textContent).toBe('Changed text.');
  });
});
