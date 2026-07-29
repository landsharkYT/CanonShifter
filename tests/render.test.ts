import { describe, expect, it, vi } from 'vitest';
import { ReadingRenderer } from '../src/adapters/reading-renderer';

describe('AO3 renderer', () => {
  it('preserves fixed image tokens when capturing a transformed generation baseline', () => {
    document.body.innerHTML = '<div id="workskin"><div id="story"><img src="/map.png" alt="Map"></div></div>';
    const story = document.querySelector<HTMLElement>('#story');
    if (!story) throw new Error('Missing story fixture');
    const renderer = new ReadingRenderer(story, document);

    renderer.apply('<p>Before.</p>[[IMAGE:0]]<p>After.</p>');

    expect(renderer.currentHtml()).toBe('<p>Before.</p>[[IMAGE:0]]<p>After.</p>');
    expect(story.querySelector('img')?.getAttribute('alt')).toBe('Map');
  });

  it('restores multiple fixed image tokens from one text node', () => {
    document.body.innerHTML = '<div id="workskin"><div id="story"><img src="/one.png"><img src="/two.png"></div></div>';
    const story = document.querySelector<HTMLElement>('#story');
    if (!story) throw new Error('Missing story fixture');
    const renderer = new ReadingRenderer(story, document);

    renderer.apply('<p>Before [[IMAGE:0]] between [[IMAGE:1]] after.</p>');

    expect(story.querySelectorAll('img')).toHaveLength(2);
    expect(renderer.currentHtml()).toBe('<p>Before [[IMAGE:0]] between [[IMAGE:1]] after.</p>');
  });

  it('shows an accessible provider failure in the in-page control', async () => {
    document.body.innerHTML = '<div id="workskin"><div id="story"><p>Source.</p></div></div>';
    const story = document.querySelector<HTMLElement>('#story');
    if (!story) throw new Error('Missing story fixture');
    const renderer = new ReadingRenderer(story, document);
    renderer.setProgress({
      id: 'failed', tabId: 1, workId: '1', instruction: 'Rewrite', phase: 'waiting', status: 'failed',
      startedAt: 1, updatedAt: 2, characterCount: 0, error: 'Provider refused the request.'
    });

    const host = document.querySelector<HTMLElement>('#canonshifter-indicator');
    await vi.waitFor(() => expect(host?.shadowRoot?.textContent).toContain('Provider refused the request.'));
    expect(host?.shadowRoot?.querySelector('[role="status"]')).not.toBeNull();
  });

  it('keeps the complete transformed chapter while navigating CanonShifter reading pages', async () => {
    document.body.innerHTML = '<div id="story"><p>Source.</p></div>';
    const story = document.querySelector<HTMLElement>('#story');
    if (!story) throw new Error('Missing story fixture');
    story.scrollIntoView = vi.fn();
    const nativePagination = vi.fn();
    const renderer = new ReadingRenderer(story, document, {
      projectTransformedPages: (html) => html.split('[[PAGE]]'),
      setTransformedPaginationActive: nativePagination
    });

    renderer.apply('<p>Reading one.</p>[[PAGE]]<p>Reading two.</p>');
    const shadow = document.querySelector<HTMLElement>('#canonshifter-indicator')?.shadowRoot;
    await vi.waitFor(() => expect(shadow?.textContent).toContain('Page 1 of 2'));
    expect(story.textContent).toContain('Reading one.');
    expect(renderer.currentHtml()).toBe('<p>Reading one.</p>');

    (shadow?.querySelectorAll('button')[1] as HTMLButtonElement | undefined)?.click();
    await vi.waitFor(() => expect(story.textContent).toContain('Reading two.'));
    expect(shadow?.textContent).toContain('Page 2 of 2');
    renderer.restore();
    expect(nativePagination).toHaveBeenLastCalledWith(false);
  });
});
