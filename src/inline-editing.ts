import { sanitizeTransformedHtml } from './transformation/service';
import { countStoryWords } from './word-count';

export const INLINE_DELETE_RESULT = '[[CANONSHIFTER_DELETE_SELECTION]]';
export const INLINE_COMPLETE_RESULT = '[[CANONSHIFTER_INLINE_COMPLETE]]';
const START_MARKER = 'CANONSHIFTERINLINESTART7F3A9C';
const END_MARKER = 'CANONSHIFTERINLINEEND7F3A9C';

export type InlineBaseKind = 'source' | 'version';

export interface InlineSelectionSurface {
  chapterId: string;
  root: HTMLElement;
  baseKind: InlineBaseKind;
  baseVersionId?: string;
  sourceFingerprint: string;
  pages: string[];
  visiblePage: number;
  imageOffset?: number;
  projectLivePage?(root: HTMLElement): string;
}

export interface InlineEditTarget {
  chapterId: string;
  baseKind: InlineBaseKind;
  baseVersionId?: string;
  sourceFingerprint: string;
  baseHtml: string;
  startHtmlOffset: number;
  endHtmlOffset: number;
  selectedHtml: string;
  selectedText: string;
  selectedCharacters: number;
  selectedWords: number;
  insertion: boolean;
  preview: string;
}

export interface InlineInsertionLength {
  minimumWords: number;
  maximumWords: number;
}

export type InlineTargetStatus =
  | { status: 'missing'; reason: string }
  | { status: 'ineligible'; reason: string }
  | { status: 'eligible'; target: InlineEditTarget };

export type InlineReplacementResult =
  | { ok: true; html: string; replacementCharacters: number; replacementWords: number; deleted: boolean }
  | { ok: false; reason: 'empty-output' | 'unsafe-or-empty-output' | 'target-changed' | 'preservation-failed' };

export function captureInlineSelection(selection: Selection | null, surfaces: InlineSelectionSurface[]): InlineTargetStatus {
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
    return { status: 'missing', reason: 'Highlight text in the story, then reopen CanonShifter.' };
  }
  if (selection.rangeCount !== 1) {
    return { status: 'ineligible', reason: 'Selection contains multiple separate ranges. Select one continuous passage.' };
  }
  const range = selection.getRangeAt(0);
  const surface = surfaces.find(({ root }) => containsBoundary(root, range.startContainer) && containsBoundary(root, range.endContainer));
  if (!surface) return { status: 'ineligible', reason: 'Selection is outside the story body. Select story text only.' };
  if ([...surface.root.querySelectorAll('img')].some((image) => intersects(range, image))) {
    return { status: 'ineligible', reason: 'Selection contains a fixed story image. Select text without the image.' };
  }

  const selectedText = range.toString();
  if (!selectedText.length) {
    return { status: 'ineligible', reason: 'Selection contains no editable text. Select at least one character.' };
  }
  if (surface.pages.length < 1 || surface.visiblePage < 1 || surface.visiblePage > surface.pages.length) {
    return { status: 'ineligible', reason: 'The visible story page cannot be mapped to its complete chapter.' };
  }

  const marked = markedCanonicalPage(surface.root, range, surface.imageOffset ?? 0, surface.projectLivePage);
  if (!marked) return { status: 'ineligible', reason: 'The selection endpoints cannot be mapped to safe story structure.' };
  const pages = surface.pages.map(canonicalHtml);
  const visible = pages[surface.visiblePage - 1]!;
  if (withoutMarkers(marked) !== visible) {
    return { status: 'ineligible', reason: 'The visible story structure changed. Reselect the text and try again.' };
  }
  const localStart = marked.indexOf(START_MARKER);
  const localEndMarked = marked.indexOf(END_MARKER);
  if (localStart < 0 || localEndMarked < localStart) {
    return { status: 'ineligible', reason: 'The selection endpoints cannot be mapped to safe story structure.' };
  }
  const pagePrefixLength = pages.slice(0, surface.visiblePage - 1).reduce((total, page) => total + page.length, 0);
  const baseHtml = pages.join('');
  const startHtmlOffset = pagePrefixLength + localStart;
  const endHtmlOffset = pagePrefixLength + localEndMarked - START_MARKER.length;
  const selectedHtml = serializeRange(range);
  const preview = selectedText.replace(/\s+/gu, ' ').trim().slice(0, 120) || 'Insertion anchor';
  return {
    status: 'eligible',
    target: {
      chapterId: surface.chapterId,
      baseKind: surface.baseKind,
      ...(surface.baseVersionId ? { baseVersionId: surface.baseVersionId } : {}),
      sourceFingerprint: surface.sourceFingerprint,
      baseHtml,
      startHtmlOffset,
      endHtmlOffset,
      selectedHtml,
      selectedText,
      selectedCharacters: selectedText.length,
      selectedWords: countStoryWords(selectedText),
      insertion: selectedText.trim().length === 0,
      preview
    }
  };
}

export function applyInlineReplacement(target: InlineEditTarget, rawReplacement: string): InlineReplacementResult {
  const deleted = rawReplacement.trim() === INLINE_DELETE_RESULT;
  if (!deleted && !rawReplacement.length) return { ok: false, reason: 'empty-output' };
  let replacement = deleted ? '' : sanitizeTransformedHtml(rawReplacement);
  if (!deleted && /^\s/u.test(rawReplacement)) replacement = ` ${replacement.trimStart()}`;
  if (!deleted && /\s$/u.test(rawReplacement)) replacement = `${replacement.trimEnd()} `;
  if (!deleted && !replacement.trim()) return { ok: false, reason: 'unsafe-or-empty-output' };
  if (!validOffsets(target)) return { ok: false, reason: 'target-changed' };

  const marked = `${target.baseHtml.slice(0, target.startHtmlOffset)}${START_MARKER}${target.baseHtml.slice(target.startHtmlOffset, target.endHtmlOffset)}${END_MARKER}${target.baseHtml.slice(target.endHtmlOffset)}`;
  const parsed = new DOMParser().parseFromString(
    marked
      .replace(START_MARKER, '<span data-canonshifter-inline-start></span>')
      .replace(END_MARKER, '<span data-canonshifter-inline-end></span>'),
    'text/html'
  );
  const start = parsed.body.querySelector('[data-canonshifter-inline-start]');
  const end = parsed.body.querySelector('[data-canonshifter-inline-end]');
  if (!start || !end) return { ok: false, reason: 'target-changed' };

  const beforeRange = parsed.createRange();
  beforeRange.setStart(parsed.body, 0);
  beforeRange.setEndBefore(start);
  const afterRange = parsed.createRange();
  afterRange.setStartAfter(end);
  afterRange.setEnd(parsed.body, parsed.body.childNodes.length);
  const beforeText = beforeRange.toString();
  const afterText = afterRange.toString();

  const targetRange = parsed.createRange();
  targetRange.setStartAfter(start);
  targetRange.setEndBefore(end);
  targetRange.deleteContents();
  let replacementText = '';
  if (replacement) {
    const replacementDocument = new DOMParser().parseFromString(`<div data-canonshifter-inline-fragment>${replacement}</div>`, 'text/html');
    const replacementRoot = replacementDocument.querySelector('[data-canonshifter-inline-fragment]')!;
    replacementText = replacementRoot.textContent ?? '';
    const fragment = parsed.createDocumentFragment();
    fragment.append(...[...replacementRoot.childNodes].map((node) => parsed.importNode(node, true)));
    targetRange.insertNode(fragment);
  }
  start.remove();
  end.remove();
  const html = sanitizeTransformedHtml(parsed.body.innerHTML);
  const assembledText = new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '';
  if (assembledText !== `${beforeText}${replacementText}${afterText}`) return { ok: false, reason: 'preservation-failed' };
  return {
    ok: true,
    html,
    replacementCharacters: replacementText.length,
    replacementWords: countStoryWords(replacementText),
    deleted
  };
}

export function completedInlineReplacement(rawOutput: string): string | undefined {
  if (rawOutput.trim() === INLINE_DELETE_RESULT) return INLINE_DELETE_RESULT;
  const markerIndex = rawOutput.lastIndexOf(INLINE_COMPLETE_RESULT);
  if (markerIndex < 0) return undefined;
  if (rawOutput.slice(markerIndex + INLINE_COMPLETE_RESULT.length).trim()) return undefined;
  const replacement = rawOutput.slice(0, markerIndex);
  if (replacement.includes(INLINE_COMPLETE_RESULT)) return undefined;
  return replacement;
}

export function partialInlineReplacement(rawOutput: string): string {
  const completeMarkerIndex = rawOutput.indexOf(INLINE_COMPLETE_RESULT);
  if (completeMarkerIndex >= 0) return rawOutput.slice(0, completeMarkerIndex);
  for (let prefixLength = INLINE_COMPLETE_RESULT.length - 1; prefixLength > 0; prefixLength -= 1) {
    if (rawOutput.endsWith(INLINE_COMPLETE_RESULT.slice(0, prefixLength))) {
      return rawOutput.slice(0, -prefixLength);
    }
  }
  return rawOutput;
}

export function inlineContext(target: InlineEditTarget): { beforeHtml: string; afterHtml: string } | undefined {
  if (!validOffsets(target)) return undefined;
  const marked = `${target.baseHtml.slice(0, target.startHtmlOffset)}${START_MARKER}${target.baseHtml.slice(target.startHtmlOffset, target.endHtmlOffset)}${END_MARKER}${target.baseHtml.slice(target.endHtmlOffset)}`;
  const parsed = new DOMParser().parseFromString(
    marked
      .replace(START_MARKER, '<span data-canonshifter-inline-start></span>')
      .replace(END_MARKER, '<span data-canonshifter-inline-end></span>'),
    'text/html'
  );
  const start = parsed.body.querySelector('[data-canonshifter-inline-start]');
  const end = parsed.body.querySelector('[data-canonshifter-inline-end]');
  if (!start || !end) return undefined;
  const before = parsed.createRange();
  before.setStart(parsed.body, 0);
  before.setEndBefore(start);
  const after = parsed.createRange();
  after.setStartAfter(end);
  after.setEnd(parsed.body, parsed.body.childNodes.length);
  return { beforeHtml: serializeFragment(before.cloneContents()), afterHtml: serializeFragment(after.cloneContents()) };
}

export function inlineTargetIsConsistent(target: InlineEditTarget): boolean {
  if (!validOffsets(target) || canonicalHtml(target.baseHtml) !== target.baseHtml) return false;
  const parsed = markedTargetDocument(target);
  if (!parsed) return false;
  const range = parsed.document.createRange();
  range.setStartAfter(parsed.start);
  range.setEndBefore(parsed.end);
  return canonicalHtml(serializeFragment(range.cloneContents())) === canonicalHtml(target.selectedHtml)
    && range.toString() === target.selectedText
    && target.selectedCharacters === target.selectedText.length
    && target.selectedWords === countStoryWords(target.selectedText)
    && target.insertion === (target.selectedText.trim().length === 0);
}

export function canonicalInlineBaseHtml(value: string): string {
  return canonicalHtml(value);
}

function markedTargetDocument(target: InlineEditTarget): { document: Document; start: Element; end: Element } | undefined {
  if (!validOffsets(target)) return undefined;
  const marked = `${target.baseHtml.slice(0, target.startHtmlOffset)}${START_MARKER}${target.baseHtml.slice(target.startHtmlOffset, target.endHtmlOffset)}${END_MARKER}${target.baseHtml.slice(target.endHtmlOffset)}`;
  const document = new DOMParser().parseFromString(
    marked.replace(START_MARKER, '<span data-canonshifter-inline-start></span>').replace(END_MARKER, '<span data-canonshifter-inline-end></span>'),
    'text/html'
  );
  const start = document.body.querySelector('[data-canonshifter-inline-start]');
  const end = document.body.querySelector('[data-canonshifter-inline-end]');
  return start && end ? { document, start, end } : undefined;
}

function validOffsets(target: InlineEditTarget): boolean {
  return Number.isInteger(target.startHtmlOffset)
    && Number.isInteger(target.endHtmlOffset)
    && target.startHtmlOffset >= 0
    && target.endHtmlOffset >= target.startHtmlOffset
    && target.endHtmlOffset <= target.baseHtml.length
    && !target.baseHtml.includes(START_MARKER)
    && !target.baseHtml.includes(END_MARKER);
}

function markedCanonicalPage(
  root: HTMLElement,
  range: Range,
  imageOffset: number,
  projectLivePage?: (root: HTMLElement) => string
): string | undefined {
  const clone = root.cloneNode(true) as HTMLElement;
  const startPath = nodePath(root, range.startContainer);
  const endPath = nodePath(root, range.endContainer);
  if (!startPath || !endPath) return undefined;
  const startNode = nodeAtPath(clone, startPath);
  const endNode = nodeAtPath(clone, endPath);
  if (!startNode || !endNode) return undefined;
  try {
    insertBoundary(endNode, range.endOffset, END_MARKER);
    insertBoundary(startNode, range.startOffset, START_MARKER);
  } catch {
    return undefined;
  }
  [...clone.querySelectorAll('img')].forEach((image, index) => {
    const retainedIndex = Number(image.getAttribute('data-canonshifter-image-index'));
    const imageIndex = Number.isSafeInteger(retainedIndex) ? retainedIndex : imageOffset + index;
    image.replaceWith(clone.ownerDocument.createTextNode(`[[IMAGE:${imageIndex}]]`));
  });
  return canonicalHtml(projectLivePage ? projectLivePage(clone) : clone.innerHTML);
}

function insertBoundary(node: Node, offset: number, marker: string): void {
  const document = node.ownerDocument!;
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node as Text;
    if (offset < 0 || offset > text.data.length) throw new Error('Invalid text boundary.');
    const after = text.splitText(offset);
    after.before(document.createTextNode(marker));
    return;
  }
  if (offset < 0 || offset > node.childNodes.length) throw new Error('Invalid element boundary.');
  node.insertBefore(document.createTextNode(marker), node.childNodes[offset] ?? null);
}

function nodePath(root: Node, node: Node): number[] | undefined {
  const path: number[] = [];
  let current: Node | null = node;
  while (current && current !== root) {
    const parent: Node | null = current.parentNode;
    if (!parent) return undefined;
    const index = [...parent.childNodes].indexOf(current as ChildNode);
    if (index < 0) return undefined;
    path.unshift(index);
    current = parent;
  }
  return current === root ? path : undefined;
}

function nodeAtPath(root: Node, path: number[]): Node | undefined {
  let current: Node | undefined = root;
  for (const index of path) current = current?.childNodes[index];
  return current;
}

function serializeRange(range: Range): string {
  return sanitizeTransformedHtml(serializeFragment(range.cloneContents()));
}

function serializeFragment(fragment: DocumentFragment): string {
  const container = documentFor(fragment).createElement('div');
  container.append(fragment.cloneNode(true));
  return container.innerHTML;
}

function documentFor(node: Node): Document {
  return node.ownerDocument ?? document;
}

function canonicalHtml(value: string): string {
  const parsed = new DOMParser().parseFromString(value, 'text/html');
  removeOuterFormattingWhitespace(parsed.body);
  for (const [legacy, canonical] of [['b', 'strong'], ['i', 'em']] as const) {
    for (const element of [...parsed.body.querySelectorAll(legacy)]) {
      const replacement = parsed.createElement(canonical);
      replacement.append(...[...element.childNodes]);
      element.replaceWith(replacement);
    }
  }
  return sanitizeTransformedHtml(parsed.body.innerHTML)
    .replace(/>\s+</gu, '><')
    .replace(/\s*(\[\[IMAGE:\d+\]\])\s*/gu, '$1');
}

function removeOuterFormattingWhitespace(root: HTMLElement): void {
  while (root.firstChild?.nodeType === Node.TEXT_NODE && !root.firstChild.textContent?.trim()) root.firstChild.remove();
  while (root.lastChild?.nodeType === Node.TEXT_NODE && !root.lastChild.textContent?.trim()) root.lastChild.remove();
}

function withoutMarkers(value: string): string {
  return value.replace(START_MARKER, '').replace(END_MARKER, '');
}

function containsBoundary(root: HTMLElement, node: Node): boolean {
  return node === root || root.contains(node);
}

function intersects(range: Range, node: Node): boolean {
  try { return range.intersectsNode(node); } catch { return false; }
}
