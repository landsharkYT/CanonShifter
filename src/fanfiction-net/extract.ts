import { fingerprintSource, normalizeSource } from '../core/identity';
import { exportDocumentFromElement, type ExportSnapshot } from '../export/reading';
import type { StorySegment } from '../adapters/types';
import type { ChapteredWorkSnapshot } from '../range/service';
import type { TagContext } from '../tag-context';

export const FANFICTION_NET_SOURCE_ID = 'fanfiction-net' as const;
export const FANFICTION_NET_DESKTOP_PAGE_FAMILY_ID = 'fanfiction-net-desktop' as const;
export const FANFICTION_NET_MOBILE_PAGE_FAMILY_ID = 'fanfiction-net-mobile' as const;
export type FanFictionPageFamilyId =
  | typeof FANFICTION_NET_DESKTOP_PAGE_FAMILY_ID
  | typeof FANFICTION_NET_MOBILE_PAGE_FAMILY_ID;

export type FanFictionExtraction =
  | { status: 'ineligible'; reason: 'not-fanfiction-story' | 'missing-story-body' | 'ambiguous-chapters' | 'invalid-metadata' }
  | {
      status: 'eligible';
      sourceId: typeof FANFICTION_NET_SOURCE_ID;
      pageFamilyId: FanFictionPageFamilyId;
      nativeWorkId: string;
      workId: string;
      workTitle: string;
      chapters: FanFictionChapter[];
      currentChapterId: string;
      entireWork: false;
      sourceText: string;
      modelText: string;
      fingerprint: string;
      notes: [];
      segments: StorySegment[];
      exportSnapshot: ExportSnapshot;
      tagContext?: TagContext;
      inventory: FanFictionInventory;
    };

export interface FanFictionChapter {
  chapterId: string;
  ordinal: number;
  title: string;
  sourceText: string;
  modelText: string;
  fingerprint: string;
  notes: [];
  segments: StorySegment[];
}

export interface FanFictionInventory {
  count: number;
  chapters: Array<{ chapterId: string; ordinal: number; title: string }>;
}

interface StoryMetadata {
  rating: string;
  language: string;
  genres: string[];
  characters: string[];
  pairings: string[];
  status: 'Complete' | 'In progress';
  chapterCount?: number;
}

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export class FanFictionAcquisitionError extends Error {
  constructor(
    public readonly chapterOrdinal: number,
    public readonly code: 'transient' | 'challenge' | 'invalid-response' | 'identity-mismatch' | 'inventory-changed' | 'cross-family',
    message = `FanFiction.net chapter ${chapterOrdinal} could not be acquired.`
  ) {
    super(message);
    this.name = 'FanFictionAcquisitionError';
  }
}

export interface FanFictionAcquiredWork extends ChapteredWorkSnapshot {
  exportSnapshot: ExportSnapshot;
}

export async function acquireFanFictionWork(
  current: Extract<FanFictionExtraction, { status: 'eligible' }>,
  options: {
    fetcher?: FetchLike;
    delay?: (milliseconds: number) => Promise<void>;
    signal?: AbortSignal;
    onProgress?(update: { completed: number; total: number; chapterOrdinal?: number }): void;
  } = {}
): Promise<FanFictionAcquiredWork> {
  const fetcher = options.fetcher ?? globalThis.fetch;
  const delay = options.delay ?? ((milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  const pages = new Map<number, Extract<FanFictionExtraction, { status: 'eligible' }>>([[Number(current.currentChapterId), current]]);
  options.onProgress?.({
    completed: 1,
    total: current.inventory.count,
    chapterOrdinal: Number(current.currentChapterId)
  });
  let successfulFetchPending = false;
  for (const descriptor of current.inventory.chapters) {
    if (pages.has(descriptor.ordinal)) continue;
    if (successfulFetchPending) await wait(delay, 1000, options.signal);
    options.signal?.throwIfAborted();
    const response = await fetchChapterResponse(
      current.nativeWorkId,
      descriptor.ordinal,
      current.pageFamilyId,
      fetcher,
      delay,
      options.signal
    );
    successfulFetchPending = true;
    const responseIdentity = identityFromUrl(response.url);
    if (responseIdentity && responseIdentity.pageFamilyId !== current.pageFamilyId) {
      throw new FanFictionAcquisitionError(descriptor.ordinal, 'cross-family');
    }
    if (response.status >= 300 && response.status < 400) {
      const redirectedIdentity = identityFromUrl(new URL(response.headers.get('location') ?? '', response.url).href);
      throw new FanFictionAcquisitionError(
        descriptor.ordinal,
        redirectedIdentity && redirectedIdentity.pageFamilyId !== current.pageFamilyId ? 'cross-family' : 'invalid-response'
      );
    }
    if (!responseIdentity || responseIdentity.nativeWorkId !== current.nativeWorkId || responseIdentity.chapterOrdinal !== descriptor.ordinal) {
      throw new FanFictionAcquisitionError(descriptor.ordinal, 'identity-mismatch');
    }
    if (!response.ok || !response.headers.get('content-type')?.toLowerCase().includes('text/html')) {
      throw new FanFictionAcquisitionError(descriptor.ordinal, response.status === 429 || response.status >= 500 ? 'transient' : 'invalid-response');
    }
    const parsed = new DOMParser().parseFromString(await response.text(), 'text/html');
    const extraction = await extractFanFictionPage(parsed, response.url);
    if (extraction.status !== 'eligible') {
      throw new FanFictionAcquisitionError(descriptor.ordinal, isGatePage(parsed) ? 'challenge' : 'invalid-response');
    }
    if (extraction.nativeWorkId !== current.nativeWorkId || extraction.currentChapterId !== String(descriptor.ordinal)) {
      throw new FanFictionAcquisitionError(descriptor.ordinal, 'identity-mismatch');
    }
    if (extraction.pageFamilyId !== current.pageFamilyId) {
      throw new FanFictionAcquisitionError(descriptor.ordinal, 'cross-family');
    }
    if (!sameInventory(current.inventory, extraction.inventory)) {
      throw new FanFictionAcquisitionError(descriptor.ordinal, 'inventory-changed');
    }
    pages.set(descriptor.ordinal, extraction);
    options.onProgress?.({
      completed: pages.size,
      total: current.inventory.count,
      chapterOrdinal: descriptor.ordinal
    });
  }

  const chapters = current.inventory.chapters.map((descriptor) => {
    const page = pages.get(descriptor.ordinal);
    if (!page) throw new FanFictionAcquisitionError(descriptor.ordinal, 'invalid-response');
    const chapter = page.chapters[0]!;
    return {
      chapterId: chapter.chapterId,
      ordinal: chapter.ordinal,
      title: descriptor.title,
      sourceText: chapter.sourceText,
      modelText: chapter.modelText,
      fingerprint: chapter.fingerprint,
      imageCount: 0,
      segments: chapter.segments.map((segment) => ({ kind: 'html' as const, html: segment.kind === 'html' ? segment.html : '' })).filter(({ html }) => html)
    };
  });
  const exportChapters = current.inventory.chapters.map((descriptor) => {
    const page = pages.get(descriptor.ordinal);
    if (!page) throw new FanFictionAcquisitionError(descriptor.ordinal, 'invalid-response');
    return { ...page.exportSnapshot.chapters[0]!, title: descriptor.title };
  });
  return {
    sourceId: current.sourceId,
    pageFamilyId: current.pageFamilyId,
    nativeWorkId: current.nativeWorkId,
    workId: current.workId,
    workTitle: current.workTitle,
    acquiredAt: new Date().toISOString(),
    ...(current.tagContext ? { tagContext: structuredClone(current.tagContext) } : {}),
    chapters,
    exportSnapshot: {
      ...structuredClone(current.exportSnapshot),
      chapters: exportChapters
    }
  };
}

export async function extractFanFictionPage(
  document: Document,
  pageUrl: string,
  loopbackFixturePageFamilyId?: FanFictionPageFamilyId
): Promise<FanFictionExtraction> {
  const identity = identityFromUrl(pageUrl, loopbackFixturePageFamilyId);
  if (!identity) return { status: 'ineligible', reason: 'not-fanfiction-story' };
  const story = fanFictionStoryElement(document, identity.pageFamilyId);
  if (!story || isGatePage(document)) return { status: 'ineligible', reason: 'missing-story-body' };
  const metadata = storyMetadata(document, identity.pageFamilyId, identity.nativeWorkId);
  if (!metadata && identity.pageFamilyId === FANFICTION_NET_DESKTOP_PAGE_FAMILY_ID) {
    return { status: 'ineligible', reason: 'invalid-metadata' };
  }
  const inventory = chapterInventory(document, identity.chapterOrdinal, metadata?.chapterCount, identity.pageFamilyId);
  if (!inventory) return { status: 'ineligible', reason: 'ambiguous-chapters' };
  const descriptor = inventory.chapters.find(({ ordinal }) => ordinal === identity.chapterOrdinal);
  if (!descriptor) return { status: 'ineligible', reason: 'ambiguous-chapters' };

  const sourceText = normalizeSource([...story.childNodes].map((node) => node.textContent ?? ''));
  if (!sourceText) return { status: 'ineligible', reason: 'missing-story-body' };
  const segments = storySegments(story);
  const safeStory = safeStoryClone(story);
  const fingerprint = await fingerprintSource([sourceText, safeStory.innerHTML]);
  const workId = `${FANFICTION_NET_SOURCE_ID}:${identity.nativeWorkId}`;
  const workTitle = workTitleFrom(document, identity.pageFamilyId) || `Work ${identity.nativeWorkId}`;
  const tagContext = metadata ? storyDetails(document, metadata, identity.pageFamilyId) : undefined;
  const author = authorFrom(document);
  const canonicalUrl = new URL(`/s/${identity.nativeWorkId}/${identity.chapterOrdinal}/`, 'https://www.fanfiction.net').href;
  const chapter: FanFictionChapter = {
    chapterId: String(identity.chapterOrdinal),
    ordinal: identity.chapterOrdinal,
    title: descriptor.title,
    sourceText,
    modelText: sourceText,
    fingerprint,
    notes: [],
    segments
  };
  const exportSnapshot: ExportSnapshot = {
    workId,
    metadata: {
      title: workTitle,
      authors: author ? [author] : [],
      canonicalUrl,
      language: metadata ? languageCode(metadata.language) : 'und',
      tagGroups: tagContext?.groups ?? []
    },
    chapters: [{
      chapterId: chapter.chapterId,
      ordinal: chapter.ordinal,
      title: chapter.title,
      fingerprint,
      source: exportDocumentFromElement(safeStory)
    }]
  };
  return {
    status: 'eligible',
    sourceId: FANFICTION_NET_SOURCE_ID,
    pageFamilyId: identity.pageFamilyId,
    nativeWorkId: identity.nativeWorkId,
    workId,
    workTitle,
    chapters: [chapter],
    currentChapterId: chapter.chapterId,
    entireWork: false,
    sourceText,
    modelText: sourceText,
    fingerprint,
    notes: [],
    segments,
    exportSnapshot,
    ...(tagContext ? { tagContext } : {}),
    inventory
  };
}

export function fanFictionStoryElement(
  root: ParentNode,
  pageFamilyId: FanFictionPageFamilyId
): HTMLElement | null {
  const selectors = pageFamilyId === FANFICTION_NET_MOBILE_PAGE_FAMILY_ID
    ? ['#storytext', '#storytextp', '#storycontent', '.storycontent']
    : ['#storytext'];
  for (const selector of selectors) {
    const story = root.querySelector<HTMLElement>(selector);
    if (story) return story;
  }
  return null;
}

async function fetchChapterResponse(
  nativeWorkId: string,
  ordinal: number,
  pageFamilyId: FanFictionPageFamilyId,
  fetcher: FetchLike,
  delay: (milliseconds: number) => Promise<void>,
  signal?: AbortSignal
): Promise<Response> {
  const origin = pageFamilyId === FANFICTION_NET_MOBILE_PAGE_FAMILY_ID
    ? 'https://m.fanfiction.net'
    : 'https://www.fanfiction.net';
  const url = new URL(`/s/${nativeWorkId}/${ordinal}/`, origin).href;
  let requestUrl = url;
  let redirects = 0;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    signal?.throwIfAborted();
    let response: Response;
    try {
      response = await fetcher(requestUrl, {
        credentials: 'include',
        redirect: 'manual',
        headers: { accept: 'text/html' },
        signal
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        const redirectedIdentity = location ? identityFromUrl(new URL(location, response.url || requestUrl).href) : undefined;
        if (!redirectedIdentity) return response;
        if (redirectedIdentity.pageFamilyId !== pageFamilyId) {
          throw new FanFictionAcquisitionError(ordinal, 'cross-family');
        }
        if (redirectedIdentity.nativeWorkId !== nativeWorkId || redirectedIdentity.chapterOrdinal !== ordinal) {
          throw new FanFictionAcquisitionError(ordinal, 'identity-mismatch');
        }
        if (redirects >= 2) return response;
        requestUrl = new URL(location!, response.url || requestUrl).href;
        redirects += 1;
        attempt -= 1;
        continue;
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      if (error instanceof FanFictionAcquisitionError) throw error;
      if (attempt === 2) throw new FanFictionAcquisitionError(ordinal, 'transient');
      await wait(delay, attempt === 0 ? 2000 : 8000, signal);
      continue;
    }
    if (response.status !== 429 && response.status < 500) return response;
    if (attempt === 2) throw new FanFictionAcquisitionError(ordinal, 'transient');
    await wait(delay, retryDelay(response.headers.get('retry-after'), attempt), signal);
  }
  throw new FanFictionAcquisitionError(ordinal, 'transient');
}

async function wait(
  delay: (milliseconds: number) => Promise<void>,
  milliseconds: number,
  signal?: AbortSignal
): Promise<void> {
  signal?.throwIfAborted();
  if (!signal) return delay(milliseconds);
  let stopListening: (() => void) | undefined;
  const aborted = new Promise<never>((_resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new DOMException('Work preparation was cancelled.', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    stopListening = () => signal.removeEventListener('abort', onAbort);
  });
  try {
    await Promise.race([delay(milliseconds), aborted]);
  } finally {
    stopListening?.();
  }
}

function retryDelay(value: string | null, attempt: number): number {
  if (value) {
    const seconds = Number(value);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.min(60_000, seconds * 1000);
    const at = Date.parse(value);
    if (Number.isFinite(at)) return Math.min(60_000, Math.max(0, at - Date.now()));
  }
  return attempt === 0 ? 2000 : 8000;
}

function sameInventory(left: FanFictionInventory, right: FanFictionInventory): boolean {
  return left.count === right.count
    && left.chapters.length === right.chapters.length
    && left.chapters.every((chapter, index) => chapter.ordinal === right.chapters[index]?.ordinal);
}

function identityFromUrl(value: string, loopbackFixturePageFamilyId?: FanFictionPageFamilyId): {
  nativeWorkId: string;
  chapterOrdinal: number;
  pageFamilyId: FanFictionPageFamilyId;
} | undefined {
  try {
    const url = new URL(value);
    const realPageFamilyId = url.protocol === 'https:' && url.hostname === 'www.fanfiction.net'
      ? FANFICTION_NET_DESKTOP_PAGE_FAMILY_ID
      : url.protocol === 'https:' && url.hostname === 'm.fanfiction.net'
        ? FANFICTION_NET_MOBILE_PAGE_FAMILY_ID
        : undefined;
    const fixturePrefix = loopbackFixturePageFamilyId === FANFICTION_NET_MOBILE_PAGE_FAMILY_ID
      ? '/fanfiction-net-mobile'
      : '/fanfiction-net-desktop';
    const isAllowedFixture = Boolean(loopbackFixturePageFamilyId)
      && url.protocol === 'http:'
      && url.hostname === '127.0.0.1'
      && url.pathname.startsWith(`${fixturePrefix}/s/`);
    if (!realPageFamilyId && !isAllowedFixture) return undefined;
    const storyPath = isAllowedFixture ? url.pathname.slice(fixturePrefix.length) : url.pathname;
    const match = /^\/s\/([1-9]\d{0,31})\/([1-9]\d{0,8})(?:\/|$)/u.exec(storyPath);
    if (!match) return undefined;
    return {
      nativeWorkId: match[1]!,
      chapterOrdinal: Number(match[2]),
      pageFamilyId: realPageFamilyId ?? loopbackFixturePageFamilyId!
    };
  } catch {
    return undefined;
  }
}

function isGatePage(document: Document): boolean {
  const title = document.title.toLowerCase();
  const text = normalizeSource([document.body?.textContent ?? '']).toLowerCase();
  return title.includes('just a moment')
    || text.includes('verify you are human')
    || text.includes('checking your browser before accessing');
}

function chapterInventory(
  document: Document,
  currentOrdinal: number,
  metadataCount: number | undefined,
  pageFamilyId: FanFictionPageFamilyId
): FanFictionInventory | undefined {
  const select = pageFamilyId === FANFICTION_NET_MOBILE_PAGE_FAMILY_ID
    ? document.querySelector<HTMLSelectElement>('select[name="chapter"]')
    : document.querySelector<HTMLSelectElement>('#chap_select');
  if (!select) {
    if (currentOrdinal !== 1
      || (pageFamilyId === FANFICTION_NET_MOBILE_PAGE_FAMILY_ID && metadataCount !== 1)
      || (metadataCount !== undefined && metadataCount !== 1)) return undefined;
    return { count: 1, chapters: [{ chapterId: '1', ordinal: 1, title: 'Chapter 1' }] };
  }
  const chapters = [...select.options].map((option) => {
    const ordinal = Number(option.value);
    const label = normalizeSource([option.textContent ?? '']);
    const title = label.replace(/^\d+\.\s*/u, '') || `Chapter ${ordinal}`;
    return { chapterId: String(ordinal), ordinal, title };
  });
  if (!chapters.length
    || new Set(chapters.map(({ ordinal }) => ordinal)).size !== chapters.length
    || chapters.some(({ ordinal }, index) => ordinal !== index + 1)
    || (metadataCount !== undefined && metadataCount !== chapters.length)) return undefined;
  return { count: chapters.length, chapters };
}

function storyMetadata(
  document: Document,
  pageFamilyId: FanFictionPageFamilyId,
  nativeWorkId: string
): StoryMetadata | undefined {
  const raw = normalizeSource([
    pageFamilyId === FANFICTION_NET_MOBILE_PAGE_FAMILY_ID
      ? document.querySelector<HTMLElement>('#profile_top .xgray, #profile_top, .story-meta, #storymeta')?.textContent ?? ''
      : document.querySelector<HTMLElement>('#profile_top .xgray')?.textContent
        ?? document.querySelector<HTMLElement>('#profile_top')?.textContent
        ?? ''
  ]);
  if (!new RegExp(`(?:^|\\s+-\\s+)id:\\s*${nativeWorkId}(?:\\s+-|$)`, 'u').test(raw)) return undefined;
  const explicitStatus = /(?:^|\s+-\s+)Status:\s*([^-]+?)(?=\s+-|$)/u.exec(raw)?.[1]?.trim();
  if (explicitStatus !== undefined && explicitStatus !== 'Complete') return undefined;
  const start = /Rated:\s*Fiction\s+([KTM+]+)\s+-\s+([^-]+?)\s+-\s+(.+?)(?=\s+-\s+(?:Chapters|Words|Reviews|Favs|Follows|Updated|Published|Status|id):)/u.exec(raw);
  if (!start) return undefined;
  const rating = start[1]!.trim();
  const language = start[2]!.trim();
  const taxonomy = start[3]!.trim();
  const chapterMatch = /(?:^|\s+-\s+)Chapters:\s*(\d+)/u.exec(raw);
  const chapterCount = chapterMatch ? Number(chapterMatch[1]) : undefined;
  const status: StoryMetadata['status'] = /(?:^|\s+-\s+)Status:\s*Complete(?:\s+-|$)/u.test(raw) ? 'Complete' : 'In progress';

  const tokens = taxonomy.split(/\s+-\s+/u);
  const genreToken = tokens.shift() ?? '';
  const genres = genreToken.split('/').map((value) => value.trim()).filter(Boolean);
  const characterText = tokens.join(' - ').trim();
  const pairings: string[] = [];
  const charactersText = characterText.replace(/\[([^\]]+)\]/gu, (_whole, members: string) => {
    const values = members.split(',').map((value) => value.trim()).filter(Boolean);
    if (values.length >= 2) pairings.push(values.join(' / '));
    return ' ';
  });
  const characters = charactersText.split(',').map((value) => value.trim()).filter(Boolean);
  return { rating, language, genres, characters, pairings, status, chapterCount };
}

function storyDetails(
  document: Document,
  metadata: StoryMetadata,
  pageFamilyId: FanFictionPageFamilyId
): TagContext | undefined {
  const groups: TagContext['groups'] = [];
  const category = normalizeSource([
    pageFamilyId === FANFICTION_NET_MOBILE_PAGE_FAMILY_ID
      ? document.querySelector<HTMLElement>('#pre_story_links a:last-of-type, .story-category a')?.textContent ?? ''
      : document.querySelector<HTMLElement>('#pre_story_links a:last-of-type')?.textContent ?? ''
  ]);
  if (pageFamilyId === FANFICTION_NET_MOBILE_PAGE_FAMILY_ID && !category) return undefined;
  if (category) groups.push({ label: 'Category', values: [category] });
  groups.push({ label: 'Rating', values: [metadata.rating] });
  groups.push({ label: 'Language', values: [metadata.language] });
  if (metadata.genres.length) groups.push({ label: 'Genres', values: metadata.genres });
  if (metadata.characters.length) groups.push({ label: 'Characters', values: metadata.characters });
  if (metadata.pairings.length) groups.push({ label: 'Pairings', values: metadata.pairings });
  groups.push({ label: 'Status', values: [metadata.status] });
  return { groups };
}

function workTitleFrom(document: Document, pageFamilyId: FanFictionPageFamilyId): string {
  const candidates = pageFamilyId === FANFICTION_NET_MOBILE_PAGE_FAMILY_ID ? [
    document.querySelector<HTMLElement>('#profile_top b.xcontrast_txt'),
    document.querySelector<HTMLElement>('a.xcontrast_txt[href^="/s/"]'),
    document.querySelector<HTMLElement>('#story h1 a[href^="/s/"]'),
    document.querySelector<HTMLElement>('h1 a[href^="/s/"]')
  ] : [
    document.querySelector<HTMLElement>('#profile_top b.xcontrast_txt'),
    document.querySelector<HTMLElement>('a.xcontrast_txt[href^="/s/"]'),
    document.querySelector<HTMLElement>('#profile_top .xcontrast_txt')
  ];
  return normalizeSource(candidates.map((element) => element?.textContent ?? ''));
}

function authorFrom(document: Document): string {
  return normalizeSource([
    document.querySelector<HTMLElement>('#profile_top a[href^="/u/"]')?.textContent
      ?? document.querySelector<HTMLElement>('a[href^="/u/"]')?.textContent
      ?? ''
  ]);
}

function storySegments(story: HTMLElement): StorySegment[] {
  return [...safeStoryClone(story).childNodes].flatMap((node): StorySegment[] => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? '';
      return text.trim() ? [{ kind: 'html', html: escapeHtml(text) }] : [];
    }
    return node instanceof HTMLElement && (node.textContent?.trim() || node.matches('hr'))
      ? [{ kind: 'html', html: node.outerHTML }]
      : [];
  });
}

function safeStoryClone(story: HTMLElement): HTMLElement {
  const wrapper = story.ownerDocument.createElement('div');
  for (const child of [...story.childNodes]) appendSafeNode(child, wrapper);
  return wrapper;
}

function appendSafeNode(node: Node, parent: HTMLElement): void {
  if (node.nodeType === Node.TEXT_NODE) {
    if (node.textContent?.trim() && followsBlockBoundary(node)) appendHardBoundary(parent);
    parent.append(node.textContent ?? '');
    return;
  }
  if (!(node instanceof HTMLElement)) return;
  if (node.matches('script, style, iframe, object, embed, svg, math, img')) return;
  const tag = ({ P: 'p', BR: 'br', B: 'strong', STRONG: 'strong', I: 'em', EM: 'em', H1: 'h1', H2: 'h2', H3: 'h3', H4: 'h4', H5: 'h5', H6: 'h6', BLOCKQUOTE: 'blockquote', HR: 'hr' } as const)[node.tagName];
  if (!tag) {
    if (isBlockBoundary(node)) appendHardBoundary(parent);
    else if (followsBlockBoundary(node)) appendHardBoundary(parent);
    for (const child of [...node.childNodes]) appendSafeNode(child, parent);
    return;
  }
  const safe = parent.ownerDocument.createElement(tag);
  for (const child of [...node.childNodes]) appendSafeNode(child, safe);
  parent.append(safe);
}

function isBlockBoundary(node: Element): boolean {
  return ['ADDRESS', 'ARTICLE', 'ASIDE', 'DD', 'DIV', 'DL', 'DT', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'HEADER', 'LI', 'MAIN', 'NAV', 'OL', 'PRE', 'SECTION', 'TABLE', 'TBODY', 'TD', 'TFOOT', 'TH', 'THEAD', 'TR', 'UL'].includes(node.tagName);
}

function followsBlockBoundary(node: Node): boolean {
  let previous = node.previousSibling;
  while (previous?.nodeType === Node.TEXT_NODE && !previous.textContent?.trim()) previous = previous.previousSibling;
  return previous instanceof Element && isBlockBoundary(previous);
}

function appendHardBoundary(parent: HTMLElement): void {
  const previous = [...parent.childNodes].reverse().find((node) => node.nodeType !== Node.TEXT_NODE || Boolean(node.textContent?.trim()));
  if (!previous) return;
  if (previous instanceof Element && previous.matches('p, br, h1, h2, h3, h4, h5, h6, blockquote, hr')) return;
  parent.append(parent.ownerDocument.createElement('br'));
}

function languageCode(value: string): string {
  const known: Record<string, string> = { English: 'en', Spanish: 'es', French: 'fr', German: 'de', Italian: 'it', Portuguese: 'pt', Japanese: 'ja', Chinese: 'zh', Korean: 'ko' };
  return known[value] ?? 'und';
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>]/gu, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[character] ?? character);
}
