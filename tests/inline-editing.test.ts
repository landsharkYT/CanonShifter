import { describe, expect, it } from 'vitest';
import {
  INLINE_COMPLETE_RESULT,
  INLINE_DELETE_RESULT,
  applyInlineReplacement,
  captureInlineSelection,
  completedInlineReplacement,
  inlineTargetIsConsistent,
  partialInlineReplacement,
  type InlineSelectionSurface
} from '../src/inline-editing';
import { literoticaPageBreak, literoticaPages } from '../src/literotica/pagination';
import { transformationSourceText } from '../src/range/sectioning';

function selectText(root: HTMLElement, node: Text, start: number, end: number): Selection {
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  const selection = document.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  return selection;
}

function surface(root: HTMLElement, baseHtml = root.innerHTML, otherPages: string[] = [], visiblePage = 1): InlineSelectionSurface {
  return {
    chapterId: '1',
    root,
    baseKind: 'source',
    sourceFingerprint: 'a'.repeat(64),
    pages: otherPages.length ? otherPages : [baseHtml],
    visiblePage
  };
}

describe('Inline editing', () => {
  it('requires and removes a final completion marker while keeping protocol text out of partial output', () => {
    expect(completedInlineReplacement(`<p>Complete scene.</p>${INLINE_COMPLETE_RESULT}`)).toBe('<p>Complete scene.</p>');
    expect(completedInlineReplacement('<p>Unfinished scene.</p>')).toBeUndefined();
    expect(completedInlineReplacement(`${INLINE_COMPLETE_RESULT}<p>Trailing output.</p>`)).toBeUndefined();
    expect(completedInlineReplacement(`${INLINE_COMPLETE_RESULT}${INLINE_COMPLETE_RESULT}`)).toBeUndefined();
    expect(completedInlineReplacement(INLINE_DELETE_RESULT)).toBe(INLINE_DELETE_RESULT);
    expect(partialInlineReplacement(`<p>Streaming.</p>${INLINE_COMPLETE_RESULT}`)).toBe('<p>Streaming.</p>');
    expect(partialInlineReplacement('<p>Streaming.</p>[[CANONSHIFTER_INLI')).toBe('<p>Streaming.</p>');
  });
  it('maps the selected occurrence rather than searching repeated prose', () => {
    document.body.innerHTML = '<article><p>same words first</p><p>same words second</p></article>';
    const root = document.querySelector('article')!;
    const second = root.querySelectorAll('p')[1]!.firstChild as Text;

    const status = captureInlineSelection(selectText(root, second, 0, 10), [surface(root)]);

    expect(status).toMatchObject({
      status: 'eligible',
      target: { selectedText: 'same words', selectedCharacters: 10, selectedWords: 2 }
    });
    if (status.status !== 'eligible') throw new Error('Expected an eligible selection.');
    expect(applyInlineReplacement(status.target, '<em>changed once</em>')).toMatchObject({
      ok: true,
      html: '<p>same words first</p><p><em>changed once</em> second</p>'
    });
  });

  it('uses one highlighted space as an insertion anchor', () => {
    document.body.innerHTML = '<article><p>some space here</p></article>';
    const root = document.querySelector('article')!;
    const text = root.querySelector('p')!.firstChild as Text;
    const status = captureInlineSelection(selectText(root, text, 4, 5), [surface(root)]);

    expect(status).toMatchObject({ status: 'eligible', target: { insertion: true, selectedText: ' ' } });
    if (status.status !== 'eligible') throw new Error('Expected an eligible insertion anchor.');
    expect(inlineTargetIsConsistent(status.target)).toBe(true);
    expect(applyInlineReplacement(status.target, ' <strong>newly added</strong> ')).toEqual({
      ok: true,
      html: '<p>some <strong>newly added</strong> space here</p>',
      replacementCharacters: 13,
      replacementWords: 2,
      deleted: false
    });
  });

  it('permits safe block reflow while preserving every unselected character', () => {
    document.body.innerHTML = '<article><p>Before anchor after.</p></article>';
    const root = document.querySelector('article')!;
    const text = root.querySelector('p')!.firstChild as Text;
    const status = captureInlineSelection(selectText(root, text, 6, 7), [surface(root)]);
    if (status.status !== 'eligible') throw new Error('Expected an eligible insertion anchor.');

    const result = applyInlineReplacement(status.target, '<p>Inserted scene.</p><hr><p>Continuation.</p>');

    expect(result).toMatchObject({ ok: true });
    if (!result.ok) throw new Error(result.reason);
    expect(new DOMParser().parseFromString(result.html, 'text/html').body.textContent).toBe('BeforeInserted scene.Continuation.anchor after.');
  });

  it('accepts complete deletion only through the explicit result', () => {
    document.body.innerHTML = '<article><p>Keep delete this remain.</p></article>';
    const root = document.querySelector('article')!;
    const text = root.querySelector('p')!.firstChild as Text;
    const status = captureInlineSelection(selectText(root, text, 5, 17), [surface(root)]);
    if (status.status !== 'eligible') throw new Error('Expected an eligible selection.');

    expect(applyInlineReplacement(status.target, '')).toEqual({ ok: false, reason: 'empty-output' });
    expect(applyInlineReplacement(status.target, INLINE_DELETE_RESULT)).toEqual({
      ok: true,
      html: '<p>Keep remain.</p>',
      replacementCharacters: 0,
      replacementWords: 0,
      deleted: true
    });
  });

  it('rejects selections outside one Story body or touching a fixed image', () => {
    document.body.innerHTML = '<article><p>Before<img src="fixture.jpg" alt="fixture">after</p></article><aside>Note</aside>';
    const root = document.querySelector('article')!;
    const paragraph = root.querySelector('p')!;
    const range = document.createRange();
    range.setStart(paragraph.firstChild!, 0);
    range.setEnd(paragraph.lastChild!, 5);
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);

    expect(captureInlineSelection(selection, [surface(root, '<p>Before[[IMAGE:0]]after</p>')])).toEqual({
      status: 'ineligible',
      reason: 'Selection contains a fixed story image. Select text without the image.'
    });

    const note = document.querySelector('aside')!.firstChild as Text;
    expect(captureInlineSelection(selectText(root, note, 0, 4), [surface(root)])).toEqual({
      status: 'ineligible',
      reason: 'Selection is outside the story body. Select story text only.'
    });
  });

  it.each([
    ['AO3', '<p>Before <em>chosen words</em> after.</p>'],
    ['FanFiction.net desktop', '<p>Before<br><strong>chosen words</strong> after.</p>'],
    ['FanFiction.net mobile', '<div>Before<br><b>chosen words</b> after.</div>'],
    ['Literotica Current', '<p>Before <strong>chosen words</strong> after.</p>'],
    ['Literotica Classic', '<p>Before<br><b>chosen words</b> after.</p>']
  ])('maps and preserves supported %s story formatting', (_site, html) => {
    document.body.innerHTML = `<article>${html}</article>`;
    const root = document.querySelector('article')!;
    const text = [...root.querySelectorAll('*')].flatMap((element) => [...element.childNodes])
      .find((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.includes('chosen words')) as Text;
    const start = text.data.indexOf('chosen words');
    const captured = captureInlineSelection(selectText(root, text, start, start + 12), [surface(root)]);
    expect(captured.status).toBe('eligible');
    if (captured.status !== 'eligible') return;
    const applied = applyInlineReplacement(captured.target, '<strong>replacement text</strong>');
    expect(applied).toMatchObject({ ok: true });
    if (applied.ok) {
      expect(applied.html).toContain('<strong>replacement text</strong>');
      expect(applied.html).toContain('Before');
      expect(applied.html).toContain('after.');
    }
  });

  it.each([
    ['FanFiction.net desktop', '<p>Before <b>chosen words</b> after.</p>', '<p>Before <strong>chosen words</strong> after.</p>'],
    ['FanFiction.net mobile', '<div>Before <i>chosen words</i> after.</div>', '<div>Before <em>chosen words</em> after.</div>'],
    ['Literotica Classic', '<p>Before <b><i>chosen words</i></b> after.</p>', '<p>Before <strong><em>chosen words</em></strong> after.</p>']
  ])('maps supported %s legacy formatting to the canonical provider source', (_site, liveHtml, canonicalBase) => {
    document.body.innerHTML = `<article>${liveHtml}</article>`;
    const root = document.querySelector('article')!;
    const text = [...root.querySelectorAll('*')].flatMap((element) => [...element.childNodes])
      .find((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.includes('chosen words')) as Text;

    const captured = captureInlineSelection(selectText(root, text, 0, 12), [surface(root, canonicalBase)]);

    expect(captured.status).toBe('eligible');
    if (captured.status !== 'eligible') return;
    expect(inlineTargetIsConsistent(captured.target)).toBe(true);
    expect(applyInlineReplacement(captured.target, '<em>replacement</em>')).toMatchObject({
      ok: true,
      html: expect.stringContaining('<em>replacement</em>')
    });
  });

  it('ignores site attributes and non-story script nodes removed by source extraction', () => {
    document.body.innerHTML = '<article><p class="current-page" data-page="2">Before <span style="color:red">chosen words</span> after.</p><script>window.dynamicStoryUi = true</script></article>';
    const root = document.querySelector('article')!;
    const text = root.querySelector('span')!.firstChild as Text;

    const captured = captureInlineSelection(
      selectText(root, text, 0, 12),
      [surface(root, '<p>Before <span>chosen words</span> after.</p>')]
    );

    expect(captured.status).toBe('eligible');
  });

  it('still rejects a real visible story mutation after extraction', () => {
    document.body.innerHTML = '<article><p>Before changed words after.</p></article>';
    const root = document.querySelector('article')!;
    const text = root.querySelector('p')!.firstChild as Text;

    expect(captureInlineSelection(selectText(root, text, 7, 20), [surface(root, '<p>Before original words after.</p>')])).toEqual({
      status: 'ineligible',
      reason: 'The visible story structure changed. Reselect the text and try again.'
    });
  });

  it('maps a Literotica page-two selection into the complete submission', () => {
    document.body.innerHTML = '<article><p>Second page chosen words.</p></article>';
    const root = document.querySelector('article')!;
    const text = root.querySelector('p')!.firstChild as Text;
    const captured = captureInlineSelection(
      selectText(root, text, 12, 24),
      [surface(root, root.innerHTML, ['<p>First page.</p>', '<p>Second page chosen words.</p>'], 2)]
    );
    expect(captured).toMatchObject({
      status: 'eligible',
      target: { baseHtml: '<p>First page.</p><p>Second page chosen words.</p>', selectedText: 'chosen words' }
    });
  });

  it('keeps a paginated Literotica target canonical across source-marker separators', () => {
    document.body.innerHTML = '<article><p>First page selected words.</p></article>';
    const root = document.querySelector('article')!;
    const text = root.querySelector('p')!.firstChild as Text;
    const pages = literoticaPages(transformationSourceText('', [
      { kind: 'html', html: '<p>First page selected words.</p>' },
      { kind: 'html', html: literoticaPageBreak(2) },
      { kind: 'html', html: '<p>Second page.</p>' }
    ]));

    const captured = captureInlineSelection(selectText(root, text, 11, 25), [surface(root, root.innerHTML, pages, 1)]);

    expect(captured.status).toBe('eligible');
    if (captured.status !== 'eligible') return;
    expect(captured.target.selectedText).toBe('selected words');
    expect(inlineTargetIsConsistent(captured.target)).toBe(true);
  });
});
