import { describe, expect, it } from 'vitest';
import { chapterWordCountComparison, countStoryWords, wordCountDifferenceLabel } from '../src/word-count';

describe('chapter word-count comparison', () => {
  it('uses story words while excluding markup and image placeholders', () => {
    expect(countStoryWords('<p>One well-known word.</p> [[IMAGE:0]] <em>Two more.</em>')).toBe(5);
  });

  it('counts words separated by rendered HTML whitespace entities', () => {
    expect(countStoryWords('<p>One&nbsp;two&#32;three&#160;four</p>')).toBe(4);
  });

  it('excludes page controls only for verified Literotica content', () => {
    const text = 'before [[CANONSHIFTER_LITEROTICA_PAGE_BREAK:2]] after';
    expect(countStoryWords(text, 'literotica')).toBe(2);
    expect(countStoryWords(text, 'ao3')).toBe(3);
    expect(countStoryWords(text)).toBe(3);
  });

  it('describes larger, smaller, unchanged, and Source-only readings', () => {
    const larger = chapterWordCountComparison('one two three four', 'one two three four five');
    expect(larger).toEqual({
      sourceWords: 4,
      readingWords: 5,
      differencePercent: 25,
      direction: 'larger'
    });
    expect(wordCountDifferenceLabel(larger)).toBe('25% larger');
    expect(chapterWordCountComparison('one two three four', 'one two three')).toEqual({
      sourceWords: 4,
      readingWords: 3,
      differencePercent: 25,
      direction: 'smaller'
    });
    expect(chapterWordCountComparison('one two', 'changed words')).toEqual({
      sourceWords: 2,
      readingWords: 2,
      differencePercent: 0,
      direction: 'same'
    });
    expect(wordCountDifferenceLabel(chapterWordCountComparison('one two', 'changed words'))).toBe('same length');
    expect(chapterWordCountComparison('one two')).toEqual({ sourceWords: 2 });
  });

  it('rounds equally small increases and decreases symmetrically', () => {
    const source = 'word '.repeat(200);
    expect(chapterWordCountComparison(source, 'word '.repeat(201))).toMatchObject({
      differencePercent: 1,
      direction: 'larger'
    });
    expect(chapterWordCountComparison(source, 'word '.repeat(199))).toMatchObject({
      differencePercent: 1,
      direction: 'smaller'
    });
  });
});
