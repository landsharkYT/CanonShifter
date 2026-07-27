export interface SourceWordCount {
  sourceWords: number;
}

export interface ComparedWordCount extends SourceWordCount {
  readingWords: number;
  differencePercent: number;
  direction: 'larger' | 'smaller' | 'same';
}

export type ChapterWordCountComparison = SourceWordCount | ComparedWordCount;

export function countStoryWords(text: string): number {
  return text
    .replace(/<[^>]*>/gu, ' ')
    .replace(/\[\[IMAGE:\d+\]\]/gu, ' ')
    .trim()
    .split(/\s+/u)
    .filter(Boolean)
    .length;
}

export function chapterWordCountComparison(sourceText: string, readingText?: string): ChapterWordCountComparison {
  const sourceWords = countStoryWords(sourceText);
  if (readingText === undefined) return { sourceWords };
  const readingWords = countStoryWords(readingText);
  const rawDifference = sourceWords === 0 ? 0 : (readingWords - sourceWords) / sourceWords * 100;
  const differencePercent = Math.round(Math.abs(rawDifference));
  return {
    sourceWords,
    readingWords,
    differencePercent,
    direction: differencePercent === 0 ? 'same' : rawDifference > 0 ? 'larger' : 'smaller'
  };
}

export function wordCountDifferenceLabel(comparison: ChapterWordCountComparison): string {
  if (!('readingWords' in comparison)) return '';
  return comparison.direction === 'same'
    ? 'same length'
    : `${comparison.differencePercent}% ${comparison.direction}`;
}
