import { fingerprintSource, normalizeSource, workIdFromUrl } from '../core/identity';
import { exportDocumentFromElement, type ExportNode, type ExportSnapshot } from '../export/reading';
import type { ChapteredWorkSnapshot } from '../range/service';
import type { TagContext } from '../tag-context';
import type { ExtractedChapter, StorySegment } from '../adapters/types';
export type { StorySegment } from '../adapters/types';

export type Ao3Extraction =
  | { status: 'ineligible'; reason: 'not-ao3-work' | 'missing-story-body' | 'ambiguous-chapters' }
  | {
      status: 'eligible';
      sourceId: 'ao3';
      nativeWorkId: string;
      workId: string;
      workTitle?: string;
      chapters: Ao3Chapter[];
      currentChapterId: string;
      entireWork: boolean;
      sourceText: string;
      modelText: string;
      fingerprint: string;
      notes: string[];
      segments: StorySegment[];
      exportSnapshot?: ExportSnapshot;
      tagContext?: TagContext;
    };

export interface Ao3Chapter extends ExtractedChapter {
  exportContent?: ExportNode[];
}

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export function toChapteredWorkSnapshot(extraction: Extract<Ao3Extraction, { status: 'eligible' }>): ChapteredWorkSnapshot {
  return {
    sourceId: extraction.sourceId,
    nativeWorkId: extraction.nativeWorkId,
    workId: extraction.workId,
    workTitle: extraction.workTitle,
    acquiredAt: new Date().toISOString(),
    tagContext: extraction.tagContext,
    chapters: extraction.chapters.map((chapter) => ({
      chapterId: chapter.chapterId,
      ordinal: chapter.ordinal,
      title: chapter.title,
      sourceText: chapter.sourceText,
      modelText: chapter.modelText,
      fingerprint: chapter.fingerprint,
      imageCount: chapter.segments.filter((segment) => segment.kind === 'image').length,
      images: chapter.segments.filter((segment): segment is Extract<StorySegment, { kind: 'image' }> => segment.kind === 'image')
        .map(({ src, alt }) => ({ src, alt })),
      segments: rangeSegments(chapter.segments)
    }))
  };
}

function rangeSegments(segments: StorySegment[]): NonNullable<ChapteredWorkSnapshot['chapters'][number]['segments']> {
  let imageIndex = 0;
  return segments.map((segment) => segment.kind === 'html'
    ? segment
    : { kind: 'image' as const, imageIndex: imageIndex++ });
}

export async function acquireAo3EntireWork(
  workId: string,
  currentPageUrl: string,
  fetcher: FetchLike = globalThis.fetch,
  allowedHosts?: string[]
): Promise<Ao3Extraction> {
  if (!/^\d{1,32}$/u.test(workId)) return { status: 'ineligible', reason: 'not-ao3-work' };
  const current = new URL(currentPageUrl);
  const hosts = allowedHosts ?? ['archiveofourown.org'];
  if (!hosts.includes(current.hostname)) return { status: 'ineligible', reason: 'not-ao3-work' };
  // This is called only after the visible page has been extracted as an eligible
  // work, so the reader has already passed any AO3 adult-content warning. Carry
  // that acknowledgement into the hidden, credential-free Entire Work request.
  const url = new URL(`/works/${workId}`, current.origin);
  url.searchParams.set('view_full_work', 'true');
  url.searchParams.set('view_adult', 'true');
  const requestUrl = url.href;
  const response = await fetcher(requestUrl, { credentials: 'omit', redirect: 'error', headers: { accept: 'text/html' } });
  if (!response.ok || !response.headers.get('content-type')?.toLowerCase().includes('text/html')) {
    return { status: 'ineligible', reason: 'ambiguous-chapters' };
  }
  const document = new DOMParser().parseFromString(await response.text(), 'text/html');
  return extractAo3Work(document, requestUrl, hosts);
}

const STORY_SELECTOR = [
  '#chapters .chapter > .userstuff[role="article"]',
  '#chapters .userstuff[role="article"]',
  '#chapters .chapter > .userstuff',
  '#chapters .userstuff'
].join(', ');

export async function extractAo3Work(document: Document, pageUrl: string, allowedHosts?: string[]): Promise<Ao3Extraction> {
  const workId = workIdFromUrl(pageUrl, allowedHosts);
  if (!workId) return { status: 'ineligible', reason: 'not-ao3-work' };
  const workTitle = normalizeSource([
    document.querySelector<HTMLElement>('#workskin > .preface .title')?.textContent ?? ''
  ]) || `Work ${workId}`;

  const chapterElements = [...document.querySelectorAll<HTMLElement>('#chapters > .chapter')];
  let parsedChapters: Ao3Chapter[];
  try {
    parsedChapters = chapterElements.length
      ? await Promise.all(chapterElements.map((chapter, index) => extractChapter(chapter, workId, index)))
      : await extractUnwrappedChapter(document, workId);
  } catch {
    return { status: 'ineligible', reason: 'ambiguous-chapters' };
  }
  if (!parsedChapters.length) return { status: 'ineligible', reason: 'missing-story-body' };
  const ids = new Set(parsedChapters.map(({ chapterId }) => chapterId));
  if (ids.size !== parsedChapters.length) return { status: 'ineligible', reason: 'ambiguous-chapters' };
  const urlChapterId = chapterIdFromUrl(pageUrl);
  const publishedChapterCount = chapterCountFromMetadata(document);
  if (parsedChapters.length === 1 && publishedChapterCount === 1) {
    parsedChapters[0] = { ...parsedChapters[0]!, chapterId: `work-${workId}` };
  } else if (parsedChapters.length === 1 && urlChapterId) {
    parsedChapters[0] = { ...parsedChapters[0]!, chapterId: urlChapterId };
  }
  const current = parsedChapters.find(({ chapterId }) => chapterId === urlChapterId) ?? parsedChapters[0]!;
  const tagContext = ao3TagContext(document);
  const exportSnapshot = ao3ExportSnapshot(document, workId, workTitle, parsedChapters, pageUrl, tagContext);

  return {
    status: 'eligible',
    sourceId: 'ao3',
    nativeWorkId: workId,
    workId,
    workTitle,
    chapters: parsedChapters,
    currentChapterId: current.chapterId,
    entireWork: parsedChapters.length > 1,
    sourceText: current.sourceText,
    modelText: current.modelText,
    fingerprint: current.fingerprint,
    notes: current.notes,
    segments: current.segments,
    exportSnapshot,
    tagContext
  };
}

function chapterCountFromMetadata(document: Document): number | undefined {
  const value = document.querySelector('dd.chapters')?.textContent?.trim();
  const match = value?.match(/^\d+\s*\/\s*(\d+)$/u);
  return match ? Number(match[1]) : undefined;
}

async function extractChapter(container: HTMLElement, workId: string, index: number): Promise<Ao3Chapter> {
  const story = container.querySelector<HTMLElement>(':scope > .userstuff[role="article"], :scope > .userstuff, .userstuff[role="article"]');
  if (!story) throw new Error(`AO3 chapter ${index + 1} has no story body.`);
  const chapterId = chapterIdFromElement(container) ?? (index === 0 ? `work-${workId}` : undefined);
  if (!chapterId) throw new Error(`AO3 chapter ${index + 1} has no stable identity.`);
  return chapterFromStory(container, story, chapterId, index + 1);
}

async function extractUnwrappedChapter(document: Document, workId: string): Promise<Ao3Chapter[]> {
  const story = document.querySelector<HTMLElement>(STORY_SELECTOR);
  if (!story) return [];
  const urlId = chapterIdFromUrl(document.URL);
  return [await chapterFromStory(document.querySelector<HTMLElement>('#chapters') ?? story, story, urlId ?? `work-${workId}`, 1)];
}

async function chapterFromStory(container: ParentNode, story: HTMLElement, chapterId: string, ordinal: number): Promise<Ao3Chapter> {
  const sourceText = storyText(story, false);
  const modelText = storyText(story, true);
  if (!sourceText) throw new Error(`AO3 chapter ${ordinal} has an empty story body.`);
  const title = normalizeSource([container.querySelector<HTMLElement>('.title')?.textContent ?? '']) || `Chapter ${ordinal}`;
  const notes = [...container.querySelectorAll<HTMLElement>('.notes')]
    .map((note) => normalizeSource([note.textContent ?? '']))
    .filter(Boolean);
  const segments = sourceSegments(story);
  const imageIdentity = segments
    .filter((segment): segment is Extract<StorySegment, { kind: 'image' }> => segment.kind === 'image')
    .map(({ src, alt }) => `${src}\n${alt}`);
  const beginningNotes = container instanceof Element
    ? noteContent(container.querySelector<HTMLElement>('.preface .notes .userstuff') ?? container.querySelector<HTMLElement>('.preface .notes'))
    : undefined;
  const endNotes = container instanceof Element
    ? noteContent(container.querySelector<HTMLElement>('.notes.end .userstuff') ?? container.querySelector<HTMLElement>('.notes.end'))
    : undefined;
  const fingerprint = await fingerprintSource([modelText, ...imageIdentity]);
  return {
    chapterId, ordinal, title, sourceText, modelText,
    fingerprint,
    notes,
    segments,
    exportContent: exportDocumentFromElement(story),
    ...(beginningNotes?.length ? { beginningNotes } : {}),
    ...(endNotes?.length ? { endNotes } : {})
  };
}

function ao3ExportSnapshot(document: Document, workId: string, workTitle: string, chapters: Ao3Chapter[], pageUrl: string, tagContext: TagContext): ExportSnapshot {
  const preface = document.querySelector<HTMLElement>('#workskin > .preface.group, #workskin > .preface');
  const authors = [...(preface?.querySelectorAll<HTMLElement>('.byline a[rel="author"]') ?? [])]
    .map((author) => normalizeSource([author.textContent ?? '']))
    .filter(Boolean);
  if (!authors.length) {
    const byline = normalizeSource([preface?.querySelector<HTMLElement>('.byline')?.textContent ?? '']).replace(/^by\s+/iu, '');
    if (byline) authors.push(byline);
  }
  const summary = noteContent(preface?.querySelector<HTMLElement>('.summary .userstuff') ?? preface?.querySelector<HTMLElement>('.summary'));
  const workNotes = noteContent(preface?.querySelector<HTMLElement>(':scope > .notes .userstuff') ?? preface?.querySelector<HTMLElement>(':scope > .notes'));
  const meta = document.querySelector<HTMLElement>('dl.work.meta');
  const tagGroups = tagContext.groups;
  const languageLabel = normalizeSource([meta?.querySelector<HTMLElement>('dd.language')?.textContent ?? '']);
  const canonical = new URL(`/works/${workId}`, new URL(pageUrl).origin).href;
  return {
    workId,
    metadata: {
      title: workTitle,
      authors,
      canonicalUrl: canonical,
      language: ao3Language(languageLabel),
      tagGroups,
      ...(summary?.length ? { summary } : {}),
      ...(workNotes?.length ? { workNotes } : {})
    },
    chapters: chapters.map((chapter) => ({
      chapterId: chapter.chapterId,
      ordinal: chapter.ordinal,
      title: chapter.title,
      fingerprint: chapter.fingerprint,
      source: chapter.exportContent ?? [],
      ...(chapter.beginningNotes?.length ? { beginningNotes: chapter.beginningNotes } : {}),
      ...(chapter.endNotes?.length ? { endNotes: chapter.endNotes } : {})
    }))
  };
}

function ao3TagContext(document: Document): TagContext {
  const meta = document.querySelector<HTMLElement>('dl.work.meta');
  const groups = meta ? [...meta.querySelectorAll<HTMLElement>('dt')].flatMap((term) => {
    const values = [...(term.nextElementSibling?.querySelectorAll<HTMLElement>('a.tag') ?? [])]
      .map((tag) => normalizeSource([tag.textContent ?? '']))
      .filter(Boolean);
    const label = normalizeSource([term.textContent ?? '']).replace(/:\s*$/u, '');
    return label && values.length ? [{ label, values }] : [];
  }) : [];
  return { groups };
}

function noteContent(element: Element | null | undefined): ExportNode[] | undefined {
  if (!element) return undefined;
  const content = withoutImages(exportDocumentFromElement(element));
  return content.length ? content : undefined;
}

function withoutImages(nodes: ExportNode[]): ExportNode[] {
  return nodes.map((node): ExportNode => {
    if (node.type === 'image') return { type: 'text', value: node.alt ? `[Image: ${node.alt}]` : '[Image]' };
    return 'children' in node ? { ...node, children: withoutImages(node.children) } : node;
  });
}

function ao3Language(value: string): string {
  const known: Record<string, string> = { English: 'en', Español: 'es', Français: 'fr', Deutsch: 'de', Italiano: 'it', Português: 'pt', 日本語: 'ja', 中文: 'zh', 한국어: 'ko' };
  return known[value] ?? 'und';
}

function chapterIdFromElement(element: HTMLElement): string | undefined {
  const linked = [...element.querySelectorAll<HTMLAnchorElement>('a[href*="/chapters/"]')]
    .map((anchor) => chapterIdFromUrl(anchor.href))
    .find(Boolean);
  if (linked) return linked;
  const match = /(?:^|-)chapter-(\d{1,32})$/u.exec(element.id) ?? /^(?:chapter-)?(\d{1,32})$/u.exec(element.dataset.chapterId ?? '');
  return match?.[1];
}

function chapterIdFromUrl(pageUrl: string): string | undefined {
  try { return /\/chapters\/(\d{1,32})(?:\/|$)/u.exec(new URL(pageUrl).pathname)?.[1]; } catch { return undefined; }
}

function storyText(story: HTMLElement, imagePlaceholders: boolean): string {
  const clone = story.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('script, style, .notes').forEach((node) => node.remove());
  [...clone.querySelectorAll('img')].forEach((image, index) => {
    image.replaceWith(clone.ownerDocument.createTextNode(imagePlaceholders ? `[[IMAGE:${index}]]` : ''));
  });
  return normalizeSource([...clone.childNodes].map((child) => child.textContent ?? ''));
}

function sourceSegments(story: HTMLElement): StorySegment[] {
  const segments: StorySegment[] = [];
  for (const child of [...story.childNodes]) appendSegment(child, segments);
  return segments;
}

function appendSegment(node: Node, segments: StorySegment[]): void {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent ?? '';
    if (text.trim()) segments.push({ kind: 'html', html: escapeHtml(text) });
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  const element = node as HTMLElement;
  if (element.matches('script, style, .notes')) return;
  if (element instanceof HTMLImageElement) {
    segments.push({ kind: 'image', src: element.src, alt: element.alt });
    return;
  }
  if (!element.querySelector('img')) {
    const clone = element.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('script, style, .notes').forEach((nested) => nested.remove());
    if (clone.textContent?.trim()) segments.push({ kind: 'html', html: clone.outerHTML });
    return;
  }
  for (const child of [...element.childNodes]) appendSegment(child, segments);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>]/gu, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[character] ?? character);
}
