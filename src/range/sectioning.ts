import type { LengthGuardrail } from '../transformation/service';
import { estimateTokens, sanitizeTransformedHtml } from '../transformation/service';

export type ChapterContentSegment =
  | { kind: 'html'; html: string }
  | { kind: 'image'; imageIndex: number };

export interface TransformationSection {
  id: string;
  ordinal: number;
  sourceText: string;
  sourceTokens: number;
  imageIds: number[];
  pageBreakBefore?: number;
  outputTokenBudget?: number;
}

export interface TransformationSectionPlan {
  sections: TransformationSection[];
}

export function sectionRequestFitsCapacity(section: TransformationSection, reservedOutputTokens: number, contextCapacity: number, variableContextTokens = 0): boolean {
  const inputTokens = section.sourceTokens + 16_000 + variableContextTokens;
  return inputTokens + reservedOutputTokens + Math.max(128, Math.ceil((inputTokens + reservedOutputTokens) * .1)) <= contextCapacity;
}

export function transformationContentSegments(sourceText: string, structured?: ChapterContentSegment[]): ChapterContentSegment[] {
  if (structured?.length) return structured;
  const document = new DOMParser().parseFromString(sourceText, 'text/html');
  const nodes = [...document.body.childNodes].filter((node) => node.nodeType !== 3 || Boolean(node.textContent?.trim()));
  if (nodes.some((node) => node.nodeType === 1)) {
    return nodes.map((node) => ({ kind: 'html' as const, html: serializeNode(node) }));
  }
  return sourceText.split(/\n{2,}|\n/u).map((text) => text.trim()).filter(Boolean)
    .map((text) => ({ kind: 'html' as const, html: `<p>${escapeHtml(text)}</p>` }));
}

export function transformationSourceText(sourceText: string, structured?: ChapterContentSegment[]): string {
  return transformationContentSegments(sourceText, structured)
    .map((segment) => segment.kind === 'image'
      ? `[[IMAGE:${segment.imageIndex}]]`
      : canonicalSourceHtml(segment.html))
    .filter(Boolean)
    .join('\n');
}

function canonicalSourceHtml(html: string): string {
  const document = new DOMParser().parseFromString(html, 'text/html');
  for (const [legacy, canonical] of [['b', 'strong'], ['i', 'em']] as const) {
    for (const element of [...document.body.querySelectorAll(legacy)]) {
      const replacement = document.createElement(canonical);
      replacement.append(...[...element.childNodes]);
      element.replaceWith(replacement);
    }
  }
  return sanitizeTransformedHtml(document.body.innerHTML);
}

interface SectionAtom {
  content: string;
  imageIds: number[];
}

export function sectionSourceTokenBudget(maximumOutputTokens: number, length: LengthGuardrail): number {
  const outputMultiplier = length.aiChoice ? 2 : length.maxPercent / 100;
  const safeOutputTokens = Math.floor(maximumOutputTokens * .75);
  const markupReserve = Math.min(64, Math.floor(safeOutputTokens * .25));
  return Math.max(1, Math.floor((safeOutputTokens - markupReserve) / (outputMultiplier * 1.25)));
}

export function sectionSourceTokenBudgetForCapacity(maximumOutputTokens: number, length: LengthGuardrail, contextCapacity: number, variableContextTokens = 0): number {
  const outputBound = sectionSourceTokenBudget(maximumOutputTokens, length);
  let low = 1;
  let high = outputBound;
  let safe = 0;
  while (low <= high) {
    const sourceTokens = Math.floor((low + high) / 2);
    const section = { id: 'budget', ordinal: 1, sourceText: '', sourceTokens, imageIds: [] };
    const outputTokens = sectionOutputTokenBudget(sourceTokens, length, maximumOutputTokens);
    if (sectionRequestFitsCapacity(section, outputTokens, contextCapacity, variableContextTokens)) {
      safe = sourceTokens;
      low = sourceTokens + 1;
    } else high = sourceTokens - 1;
  }
  return Math.max(1, safe);
}

export function sectionOutputTokenBudget(sourceTokens: number, length: LengthGuardrail, maximumOutputTokens: number): number {
  const multiplier = length.aiChoice ? 2 : length.maxPercent / 100;
  const safeMaximum = Math.floor(maximumOutputTokens * .75);
  const markupReserve = Math.min(64, Math.floor(safeMaximum * .25));
  return Math.min(safeMaximum, Math.max(Math.min(128, safeMaximum), Math.ceil(sourceTokens * multiplier * 1.25) + markupReserve));
}

export function planTransformationSections(input: {
  segments: ChapterContentSegment[];
  maximumSourceTokens: number;
  literoticaPagination?: boolean;
}): TransformationSectionPlan {
  if (!Number.isInteger(input.maximumSourceTokens) || input.maximumSourceTokens < 1) {
    throw new Error('A positive safe section budget is required.');
  }
  const pages = sectionPages(input.segments, input.literoticaPagination === true);
  const planned = pages.flatMap(({ segments, pageBreakBefore }) =>
    planPageSections(segments, input.maximumSourceTokens).map((section, index) => ({
      ...section,
      ...(index === 0 && pageBreakBefore !== undefined ? { pageBreakBefore } : {})
    }))
  );
  if (!planned.length) throw new Error('The chapter has no transformable section content.');

  return {
    sections: planned.map((section, index) => ({
      ...section,
      id: `section-${index + 1}`,
      ordinal: index + 1
    }))
  };
}

function planPageSections(segments: ChapterContentSegment[], maximumSourceTokens: number): Array<Omit<TransformationSection, 'id' | 'ordinal'>> {
  const atoms = segments.flatMap((segment) => segment.kind === 'image'
    ? [{ content: `[[IMAGE:${segment.imageIndex}]]`, imageIds: [segment.imageIndex] }]
    : structuralAtoms(segment.html, maximumSourceTokens));
  if (!atoms.length) throw new Error('A Literotica reading page has no transformable section content.');

  const groups: SectionAtom[][] = [];
  let current: SectionAtom[] = [];
  for (const atom of atoms) {
    current.push(atom);
    while (current.length > 1 && estimateTokens(joinAtoms(current)) > maximumSourceTokens) {
      const split = preferredBoundary(current.slice(0, -1));
      groups.push(current.slice(0, split));
      current = current.slice(split);
    }
  }
  if (current.length) groups.push(current);

  return groups.map((group) => {
    const sourceText = joinAtoms(group);
    return {
      sourceText,
      sourceTokens: estimateTokens(sourceText),
      imageIds: group.flatMap(({ imageIds }) => imageIds)
    };
  });
}

function sectionPages(segments: ChapterContentSegment[], literoticaPagination: boolean): Array<{ segments: ChapterContentSegment[]; pageBreakBefore?: number }> {
  if (!literoticaPagination) return [{ segments }];
  const serialized = segments.map((segment) => segment.kind === 'image'
    ? `[[IMAGE:${segment.imageIndex}]]`
    : segment.html).join('\n');
  const expression = /\[\[CANONSHIFTER_LITEROTICA_PAGE_BREAK:(\d+)\]\]/gu;
  const matches = [...serialized.matchAll(expression)];
  if (!matches.length) return [{ segments }];
  const pages: Array<{ segments: ChapterContentSegment[]; pageBreakBefore?: number }> = [];
  let offset = 0;
  let pageBreakBefore: number | undefined;
  for (const match of matches) {
    const index = match.index ?? 0;
    pages.push({
      segments: transformationContentSegments(serialized.slice(offset, index)),
      ...(pageBreakBefore === undefined ? {} : { pageBreakBefore })
    });
    pageBreakBefore = Number(match[1]);
    offset = index + match[0].length;
  }
  pages.push({
    segments: transformationContentSegments(serialized.slice(offset)),
    ...(pageBreakBefore === undefined ? {} : { pageBreakBefore })
  });
  return pages;
}

export function replanRemainingSectionsSmaller(sections: TransformationSection[], completedCount: number): TransformationSection[] {
  if (!Number.isInteger(completedCount) || completedCount < 0 || completedCount >= sections.length) {
    throw new Error('No unfinished section is available to replan.');
  }
  const failedSection = sections[completedCount]!;
  for (const factor of [.5, .625, .75]) {
    try {
      const replacements = planTransformationSections({
        segments: [{ kind: 'html', html: failedSection.sourceText }],
        maximumSourceTokens: Math.max(1, Math.floor(failedSection.sourceTokens * factor))
      }).sections;
      if (replacements.length < 2 || replacements.some(({ sourceTokens }) => sourceTokens >= failedSection.sourceTokens)) continue;
      const replanned = [
        ...sections.slice(0, completedCount),
        ...replacements.map((section, index) => ({
          ...section,
          id: `${failedSection.id}-retry-${index + 1}`,
          ...(failedSection.outputTokenBudget === undefined ? {} : { outputTokenBudget: failedSection.outputTokenBudget }),
          ...(index === 0 && failedSection.pageBreakBefore !== undefined
            ? { pageBreakBefore: failedSection.pageBreakBefore }
            : { pageBreakBefore: undefined })
        })),
        ...sections.slice(completedCount + 1)
      ];
      return replanned.map((section, index) => index < completedCount
        ? section
        : { ...section, ordinal: index + 1 });
    } catch {
      // A less aggressive budget may still split the failed section at a safe structural boundary.
    }
  }
  throw new Error('The failed passage cannot be divided into additional safe sections.');
}

export function replanRemainingSectionsAtBudget(sections: TransformationSection[], completedCount: number, maximumSourceTokens: number): TransformationSection[] {
  if (!Number.isInteger(completedCount) || completedCount < 0 || completedCount >= sections.length) {
    throw new Error('No unfinished section is available to replan.');
  }
  const remaining = sections.slice(completedCount);
  const replanned = remaining.flatMap(({ sourceText, pageBreakBefore }) => planTransformationSections({
    segments: [{ kind: 'html' as const, html: sourceText }],
    maximumSourceTokens
  }).sections.map((section, index) => ({
    ...section,
    ...(index === 0 && pageBreakBefore !== undefined ? { pageBreakBefore } : {})
  })));
  if (replanned.length < remaining.length) throw new Error('The remaining passage cannot be divided into safe sections for the new limit.');
  return [
    ...sections.slice(0, completedCount),
    ...replanned.map((section, index) => ({
      ...section,
      id: `section-${completedCount + index + 1}-retry`,
      ordinal: completedCount + index + 1
    }))
  ];
}

function structuralAtoms(html: string, maximumTokens: number): SectionAtom[] {
  const document = new DOMParser().parseFromString(html, 'text/html');
  const nodes = [...document.body.childNodes].filter((node) => node.nodeType !== 3 || Boolean(node.textContent?.trim()));
  const atoms = nodes.map((node) => serializeNode(node)).filter(Boolean).map((content) => ({ content, imageIds: imageIds(content) }));
  return atoms.flatMap((atom) => estimateTokens(atom.content) <= maximumTokens ? [atom] : splitOversizedAtom(atom, maximumTokens));
}

function splitOversizedAtom(atom: SectionAtom, maximumTokens: number): SectionAtom[] {
  const document = new DOMParser().parseFromString(atom.content, 'text/html');
  const element = document.body.firstElementChild;
  if (!element || element.tagName === 'HR') throw new Error(`An indivisible story block exceeds the safe section budget near “${passageLabel(atom.content)}”.`);
  const text = element.textContent ?? '';
  const ranges = sentenceRanges(text);
  if (ranges.length < 2 && estimateTokens(atom.content) > maximumTokens) {
    throw new Error(`An indivisible sentence exceeds the safe section budget near “${passageLabel(text)}”.`);
  }
  return ranges.map(({ start, end }) => {
    const content = cloneTextRange(element, start, end);
    if (estimateTokens(content) > maximumTokens) throw new Error(`An indivisible sentence exceeds the safe section budget near “${passageLabel(content)}”.`);
    return { content, imageIds: imageIds(content) };
  });
}

function preferredBoundary(atoms: SectionAtom[]): number {
  let bestIndex = atoms.length;
  let bestPriority = -1;
  for (let index = 1; index <= atoms.length; index += 1) {
    const before = atoms[index - 1]?.content ?? '';
    const after = atoms[index]?.content ?? '';
    const priority = /^<hr\b/iu.test(before.trim()) ? 3 : /^<h[1-6]\b/iu.test(after.trim()) ? 2 : 1;
    if (priority > bestPriority || (priority === bestPriority && index > bestIndex)) {
      bestPriority = priority;
      bestIndex = index;
    }
  }
  return bestIndex;
}

function passageLabel(value: string): string {
  return value.replace(/<[^>]+>/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, 80);
}

function sentenceRanges(text: string): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  const expression = /[^.!?]+(?:[.!?]+(?:["'’”)]*)|$)/gu;
  for (const match of text.matchAll(expression)) {
    const rawStart = match.index;
    const rawEnd = rawStart + match[0].length;
    const leading = match[0].match(/^\s*/u)?.[0].length ?? 0;
    const trailing = match[0].match(/\s*$/u)?.[0].length ?? 0;
    if (rawEnd - trailing > rawStart + leading) ranges.push({ start: rawStart + leading, end: rawEnd - trailing });
  }
  return ranges;
}

function cloneTextRange(element: Element, start: number, end: number): string {
  const document = element.ownerDocument;
  const range = document.createRange();
  const points = textPoints(element);
  const startPoint = pointAt(points, start);
  const endPoint = pointAt(points, end);
  range.setStart(startPoint.node, startPoint.offset);
  range.setEnd(endPoint.node, endPoint.offset);
  const clone = element.cloneNode(false) as Element;
  clone.append(range.cloneContents());
  return clone.outerHTML;
}

function textPoints(element: Element): Array<{ node: Text; start: number; end: number }> {
  const points: Array<{ node: Text; start: number; end: number }> = [];
  const walker = element.ownerDocument.createTreeWalker(element, 4);
  let offset = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    points.push({ node: text, start: offset, end: offset + text.data.length });
    offset += text.data.length;
  }
  return points;
}

function pointAt(points: Array<{ node: Text; start: number; end: number }>, offset: number): { node: Text; offset: number } {
  const point = points.find(({ start, end }) => offset >= start && offset <= end) ?? points.at(-1);
  if (!point) throw new Error('An indivisible story block has no text boundary.');
  return { node: point.node, offset: Math.max(0, Math.min(point.node.data.length, offset - point.start)) };
}

function serializeNode(node: Node): string {
  if (node.nodeType === 3) return escapeHtml(node.textContent ?? '');
  return node instanceof Element ? node.outerHTML : '';
}

function joinAtoms(atoms: SectionAtom[]): string {
  return atoms.map(({ content }) => content).join('\n');
}

function imageIds(value: string): number[] {
  return [...value.matchAll(/\[\[IMAGE:(\d+)\]\]/gu)].map((match) => Number(match[1]));
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>]/gu, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[character] ?? character);
}
