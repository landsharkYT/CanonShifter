export interface SourceWordCount {
  sourceWords: number;
}

export interface ComparedWordCount extends SourceWordCount {
  readingWords: number;
  differencePercent: number;
  direction: 'larger' | 'smaller' | 'same';
}

export type ChapterWordCountComparison = SourceWordCount | ComparedWordCount;

export function countStoryWords(text: string, sourceId?: SourceIdentity): number {
  const withoutMarkup = text
    .replace(/<[^>]*>/gu, ' ')
    .replace(/\[\[IMAGE:\d+\]\]/gu, ' ')
    .replace(sourceId === 'literotica' ? /\[\[CANONSHIFTER_(?:LITEROTICA|READING)_PAGE_BREAK:\d+\]\]/gu : /$^/gu, ' ');
  const renderedText = typeof DOMParser === 'undefined'
    ? decodeCommonHtmlEntities(withoutMarkup)
    : new DOMParser().parseFromString(withoutMarkup, 'text/html').body.textContent ?? '';
  return renderedText
    .trim()
    .split(/\s+/u)
    .filter(Boolean)
    .length;
}

function decodeCommonHtmlEntities(value: string): string {
  return value
    .replace(/&#(\d+);/gu, (entity, codePoint: string) => decodeNumericEntity(entity, codePoint, 10))
    .replace(/&#x([\da-f]+);/giu, (entity, codePoint: string) => decodeNumericEntity(entity, codePoint, 16))
    .replace(/&(?:nbsp|ensp|emsp|thinsp);/giu, ' ')
    .replace(/&amp;/giu, '&')
    .replace(/&lt;/giu, '<')
    .replace(/&gt;/giu, '>')
    .replace(/&quot;/giu, '"')
    .replace(/&apos;/giu, "'");
}

function decodeNumericEntity(entity: string, value: string, radix: number): string {
  const codePoint = Number.parseInt(value, radix);
  if (!Number.isSafeInteger(codePoint) || codePoint < 0 || codePoint > 0x10FFFF) return entity;
  return String.fromCodePoint(codePoint);
}

export function chapterWordCountComparison(sourceText: string, readingText?: string, sourceId?: SourceIdentity): ChapterWordCountComparison {
  const sourceWords = countStoryWords(sourceText, sourceId);
  if (readingText === undefined) return { sourceWords };
  const readingWords = countStoryWords(readingText, sourceId);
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
import type { SourceIdentity } from './adapters/types';
