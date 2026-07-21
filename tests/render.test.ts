import { describe, expect, it } from 'vitest';
import { Ao3Renderer } from '../src/ao3/render';

describe('AO3 renderer', () => {
  it('preserves fixed image tokens when capturing a transformed generation baseline', () => {
    document.body.innerHTML = '<div id="workskin"><div id="story"><img src="/map.png" alt="Map"></div></div>';
    const story = document.querySelector<HTMLElement>('#story');
    if (!story) throw new Error('Missing story fixture');
    const renderer = new Ao3Renderer(story, document);

    renderer.apply('<p>Before.</p>[[IMAGE:0]]<p>After.</p>');

    expect(renderer.currentHtml()).toBe('<p>Before.</p>[[IMAGE:0]]<p>After.</p>');
    expect(story.querySelector('img')?.getAttribute('alt')).toBe('Map');
  });

  it('restores multiple fixed image tokens from one text node', () => {
    document.body.innerHTML = '<div id="workskin"><div id="story"><img src="/one.png"><img src="/two.png"></div></div>';
    const story = document.querySelector<HTMLElement>('#story');
    if (!story) throw new Error('Missing story fixture');
    const renderer = new Ao3Renderer(story, document);

    renderer.apply('<p>Before [[IMAGE:0]] between [[IMAGE:1]] after.</p>');

    expect(story.querySelectorAll('img')).toHaveLength(2);
    expect(renderer.currentHtml()).toBe('<p>Before [[IMAGE:0]] between [[IMAGE:1]] after.</p>');
  });
});
