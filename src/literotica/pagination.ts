import { countStoryWords } from '../word-count';

export function literoticaPageBreak(page: number): string {
  return `[[CANONSHIFTER_LITEROTICA_PAGE_BREAK:${page}]]`;
}

export function literoticaReadingPageBreak(page: number): string {
  return `[[CANONSHIFTER_READING_PAGE_BREAK:${page}]]`;
}

export function literoticaPageBreaks(value: string): number[] {
  return [...value.matchAll(/\[\[CANONSHIFTER_LITEROTICA_PAGE_BREAK:(\d+)\]\]/gu)].map((match) => Number(match[1]));
}

export function withoutLiteroticaPageBreaks(value: string): string {
  return value
    .replace(/\s*\[\[CANONSHIFTER_(?:LITEROTICA|READING)_PAGE_BREAK:\d+\]\]\s*/gu, '\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim();
}

export function withoutLiteroticaReadingPageBreaks(value: string): string {
  return value
    .replace(/\s*\[\[CANONSHIFTER_READING_PAGE_BREAK:\d+\]\]\s*/gu, '\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim();
}

export function hasExactLiteroticaPageBreaks(candidate: string, source: string): boolean {
  const expected = literoticaPageBreaks(source);
  const actual = literoticaPageBreaks(candidate);
  return actual.length === expected.length && actual.every((page, index) => page === expected[index]);
}

export function hasValidPartialLiteroticaPageBreaks(candidate: string, source: string): boolean {
  const expected = literoticaPageBreaks(source);
  const actual = literoticaPageBreaks(candidate);
  return actual.length <= expected.length && actual.every((page, index) => page === expected[index]);
}

export function literoticaTransformedPage(html: string, currentPage: number, pageCount: number): string {
  const pieces = literoticaReadingPages(html);
  if (pieces.length <= 1 && pageCount <= 1) return html;
  return pieces[currentPage - 1] ?? '';
}

export function literoticaPages(value: string): string[] {
  return value.split(/\n?\[\[CANONSHIFTER_LITEROTICA_PAGE_BREAK:\d+\]\]\n?/gu);
}

export function literoticaReadingPages(value: string): string[] {
  if (/\[\[CANONSHIFTER_READING_PAGE_BREAK:\d+\]\]/u.test(value)) {
    return value.split(/\[\[CANONSHIFTER_READING_PAGE_BREAK:\d+\]\]/gu);
  }
  return literoticaPages(value);
}

/** Finalizes and retains transformed reading-page layout after source-boundary validation. */
export function paginateLiteroticaReadingHtml(candidateHtml: string, sourceHtml: string): string {
  const sourcePageWords = literoticaPages(sourceHtml)
    .map((page) => countStoryWords(page, 'literotica'))
    .filter((words) => words > 0)
    .sort((left, right) => left - right);
  const targetWords = median(sourcePageWords);
  const unpaginated = withoutLiteroticaPageBreaks(candidateHtml);
  if (!targetWords) return unpaginated;
  const document = new DOMParser().parseFromString(unpaginated, 'text/html');
  const blocks = [...document.body.childNodes]
    .filter((node) => node.nodeType !== Node.TEXT_NODE || Boolean(node.textContent?.trim()))
    .map((node) => ({ html: serializeReadingNode(node), words: countStoryWords(node.textContent ?? '') }));
  if (blocks.length <= 1) return unpaginated;
  const totalWords = blocks.reduce((total, block) => total + block.words, 0);
  const wordBearingBlocks = blocks.filter(({ words }) => words > 0).length;
  const desiredPages = Math.max(1, Math.min(wordBearingBlocks || 1, Math.round(totalWords / targetWords)));
  if (desiredPages <= 1) return unpaginated;

  const pages: string[] = [];
  let current: typeof blocks = [];
  let consumedWords = 0;
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index]!;
    current.push(block);
    consumedWords += block.words;
    const pagesRemaining = desiredPages - pages.length - 1;
    if (pagesRemaining <= 0) continue;
    const blocksRemaining = blocks.length - index - 1;
    const wordsRemaining = totalWords - pages.reduce((total, page) => total + countStoryWords(page), 0);
    const balancedTarget = wordsRemaining / (pagesRemaining + 1);
    if (consumedWords >= balancedTarget && blocksRemaining >= pagesRemaining) {
      pages.push(current.map(({ html }) => html).join(''));
      current = [];
      consumedWords = 0;
    }
  }
  if (current.length) pages.push(current.map(({ html }) => html).join(''));
  return pages.map((page, index) => index === 0 ? page : `${literoticaReadingPageBreak(index + 1)}${page}`).join('');
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const middle = Math.floor(values.length / 2);
  return values.length % 2 ? values[middle]! : Math.round((values[middle - 1]! + values[middle]!) / 2);
}

function serializeReadingNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return escapeReadingText(node.textContent ?? '');
  return node instanceof Element ? node.outerHTML : '';
}

function escapeReadingText(value: string): string {
  return value.replace(/[&<>]/gu, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[character] ?? character);
}
