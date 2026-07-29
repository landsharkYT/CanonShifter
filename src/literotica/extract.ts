import type { StorySegment } from '../adapters/types';
import { fingerprintSource, normalizeSource } from '../core/identity';
import { exportDocumentFromElement, type ExportNode, type ExportSnapshot } from '../export/reading';
import type { ChapteredWorkSnapshot } from '../range/service';
import type { TagContext } from '../tag-context';
import { literoticaPageBreak, literoticaPageBreaks } from './pagination';

export const LITEROTICA_SOURCE_ID = 'literotica' as const;
export const LITEROTICA_CURRENT_PAGE_FAMILY_ID = 'literotica-current' as const;
export const LITEROTICA_CLASSIC_PAGE_FAMILY_ID = 'literotica-classic' as const;

type LiteroticaPageFamilyId =
  | typeof LITEROTICA_CURRENT_PAGE_FAMILY_ID
  | typeof LITEROTICA_CLASSIC_PAGE_FAMILY_ID;
type EligibleLiteroticaExtraction = Extract<LiteroticaExtraction, { status: 'eligible' }>;
type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
interface LiteroticaSeriesPart {
  ordinal: number;
  title: string;
  submissionId?: string;
  url?: string;
  available: boolean;
}
interface LiteroticaContinuityGap {
  unavailable: true;
  chapterId: string;
  ordinal: number;
  title: string;
}

export interface LiteroticaReaderIdentity {
  submissionId: string;
  canonicalUrl: string;
  currentPage: number;
  pageCount: number;
  complete: boolean;
  series?: {
    seriesId: string;
    url: string;
    ordinal: number;
    count: number;
  };
}

export type LiteroticaExtraction =
  | {
      status: 'ineligible';
      reason:
        | 'not-literotica-story'
        | 'unsupported-host'
        | 'missing-stable-identity'
        | 'missing-story-body'
        | 'unsupported-language'
        | 'invalid-pagination'
        | 'reserved-page-boundary-collision'
        | 'complete-submission-unavailable'
        | 'challenge';
    }
  | {
      status: 'eligible';
      sourceId: typeof LITEROTICA_SOURCE_ID;
      pageFamilyId: LiteroticaPageFamilyId;
      nativeWorkId: string;
      workId: string;
      workTitle: string;
      chapters: LiteroticaChapter[];
      currentChapterId: string;
      entireWork: false;
      sourceText: string;
      modelText: string;
      fingerprint: string;
      notes: string[];
      segments: StorySegment[];
      exportSnapshot: ExportSnapshot;
      tagContext?: TagContext;
      reader: LiteroticaReaderIdentity;
    };

export interface LiteroticaChapter {
  chapterId: string;
  ordinal: number;
  title: string;
  sourceText: string;
  modelText: string;
  fingerprint: string;
  notes: string[];
  segments: StorySegment[];
  exportContent: ExportNode[];
  beginningNotes?: ExportNode[];
}

export interface LiteroticaAcquiredWork extends ChapteredWorkSnapshot {
  exportSnapshot: ExportSnapshot;
}

export class LiteroticaAcquisitionError extends Error {
  constructor(
    public readonly page: number,
    public readonly code: 'transient' | 'challenge' | 'invalid-response' | 'identity-mismatch' | 'pagination-changed' | 'cross-family',
    message = `Literotica reading page ${page} could not be acquired.`
  ) {
    super(message);
    this.name = 'LiteroticaAcquisitionError';
  }
}

export async function extractLiteroticaPage(
  document: Document,
  pageUrl: string,
  allowLoopbackFixtureRoutes = false
): Promise<LiteroticaExtraction> {
  const page = readerPageFromUrl(pageUrl, allowLoopbackFixtureRoutes);
  if (!page) return { status: 'ineligible', reason: 'not-literotica-story' };
  if (isGatePage(document)) return { status: 'ineligible', reason: 'challenge' };
  const language = document.documentElement.lang.trim().toLowerCase();
  if (language && language !== 'en' && !language.startsWith('en-')) {
    return { status: 'ineligible', reason: 'unsupported-language' };
  }
  const story = storyBody(document, page.pageFamilyId);
  if (!story) return { status: 'ineligible', reason: 'missing-story-body' };
  const submissionId = submissionIdFrom(document);
  if (!submissionId) return { status: 'ineligible', reason: 'missing-stable-identity' };
  const pagination = paginationFrom(document, page.currentPage);
  if (!pagination) return { status: 'ineligible', reason: 'invalid-pagination' };
  const series = seriesFrom(document, page.url);
  const title = textOf(document.querySelector('h1')) || `Story ${submissionId}`;
  const authorNote = authorNoteFrom(document);
  const notes = authorNote ? [noteText(authorNote)].filter(Boolean) : [];
  const beginningNotes = authorNote ? noteDocument(authorNote) : undefined;
  const storyContent = storyWithoutAuthorNote(story);
  const sourceText = storyText(storyContent, false);
  const modelText = storyText(storyContent, true);
  if (!sourceText) return { status: 'ineligible', reason: 'missing-story-body' };
  if (literoticaPageBreaks(modelText).length > 0) {
    return { status: 'ineligible', reason: 'reserved-page-boundary-collision' };
  }
  const segments = sourceSegments(storyContent);
  const images = segments.filter((segment): segment is Extract<StorySegment, { kind: 'image' }> => segment.kind === 'image');
  const fingerprint = await fingerprintSource([
    modelText,
    ...images.map(({ src, alt }, index) => `image:${index}:${src}:${alt}`)
  ]);
  const nativeWorkId = series ? `series:${series.seriesId}` : `story:${submissionId}`;
  const workId = `${LITEROTICA_SOURCE_ID}:${nativeWorkId}`;
  const tagContext = submissionDetails(document);
  const chapter: LiteroticaChapter = {
    chapterId: submissionId,
    ordinal: series?.ordinal ?? 1,
    title,
    sourceText,
    modelText,
    fingerprint,
    notes,
    segments,
    exportContent: exportDocumentFromElement(storyContent),
    ...(beginningNotes?.length ? { beginningNotes } : {})
  };
  const canonicalUrl = page.url.href;
  const exportSnapshot: ExportSnapshot = {
    workId,
    metadata: {
      title,
      authors: authorFrom(document) ? [authorFrom(document)!] : [],
      canonicalUrl,
      language: 'en',
      tagGroups: tagContext?.groups ?? []
    },
    chapters: [{
      chapterId: chapter.chapterId,
      ordinal: chapter.ordinal,
      title: chapter.title,
      fingerprint,
      source: chapter.exportContent,
      ...(chapter.beginningNotes?.length ? { beginningNotes: chapter.beginningNotes } : {})
    }]
  };
  return {
    status: 'eligible',
    sourceId: LITEROTICA_SOURCE_ID,
    pageFamilyId: page.pageFamilyId,
    nativeWorkId,
    workId,
    workTitle: title,
    chapters: [chapter],
    currentChapterId: submissionId,
    entireWork: false,
    sourceText,
    modelText,
    fingerprint,
    notes,
    segments,
    exportSnapshot,
    ...(tagContext ? { tagContext } : {}),
    reader: {
      submissionId,
      canonicalUrl,
      currentPage: pagination.currentPage,
      pageCount: pagination.pageCount,
      complete: pagination.pageCount === 1,
      ...(series ? { series } : {})
    }
  };
}

export async function acquireLiteroticaSubmission(
  current: EligibleLiteroticaExtraction,
  options: {
    fetcher?: FetchLike;
    delay?: (milliseconds: number) => Promise<void>;
    signal?: AbortSignal;
    allowLoopbackFixtureRoutes?: boolean;
    onProgress?(update: { completed: number; total: number; page?: number }): void;
  } = {}
): Promise<EligibleLiteroticaExtraction> {
  if (current.reader.complete) return current;
  const fetcher = options.fetcher ?? globalThis.fetch;
  const delay = options.delay ?? ((milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  const pages = new Map<number, EligibleLiteroticaExtraction>([[current.reader.currentPage, current]]);
  options.onProgress?.({ completed: 1, total: current.reader.pageCount, page: current.reader.currentPage });
  let successfulFetchPending = false;
  for (let page = 1; page <= current.reader.pageCount; page += 1) {
    if (pages.has(page)) continue;
    if (successfulFetchPending) await wait(delay, 500, options.signal);
    options.signal?.throwIfAborted();
    const url = new URL(current.reader.canonicalUrl);
    if (page > 1) url.searchParams.set('page', String(page));
    const response = await fetchReaderResponse(url.href, page, fetcher, delay, options.signal);
    successfulFetchPending = true;
    if (!response.ok || !response.headers.get('content-type')?.toLowerCase().includes('text/html')) {
      throw new LiteroticaAcquisitionError(page, response.status === 429 || response.status >= 500 ? 'transient' : 'invalid-response');
    }
    const responseUrl = response.url || url.href;
    const responsePage = readerPageFromUrl(responseUrl, options.allowLoopbackFixtureRoutes);
    if (!responsePage || responsePage.currentPage !== page) {
      throw new LiteroticaAcquisitionError(page, 'identity-mismatch');
    }
    if (responsePage.pageFamilyId !== current.pageFamilyId) {
      throw new LiteroticaAcquisitionError(page, 'cross-family');
    }
    const parsed = new DOMParser().parseFromString(await response.text(), 'text/html');
    const extraction = await extractLiteroticaPage(parsed, responseUrl, options.allowLoopbackFixtureRoutes);
    if (extraction.status !== 'eligible') {
      throw new LiteroticaAcquisitionError(page, extraction.reason === 'challenge' ? 'challenge' : 'invalid-response');
    }
    if (extraction.reader.submissionId !== current.reader.submissionId
      || extraction.reader.pageCount !== current.reader.pageCount
      || extraction.nativeWorkId !== current.nativeWorkId) {
      throw new LiteroticaAcquisitionError(
        page,
        extraction.reader.pageCount !== current.reader.pageCount ? 'pagination-changed' : 'identity-mismatch'
      );
    }
    pages.set(page, extraction);
    options.onProgress?.({ completed: pages.size, total: current.reader.pageCount, page });
  }
  return combineSubmissionPages(current, pages);
}

export async function acquireLiteroticaWork(
  current: EligibleLiteroticaExtraction,
  options: {
    fetcher?: FetchLike;
    delay?: (milliseconds: number) => Promise<void>;
    signal?: AbortSignal;
    allowLoopbackFixtureRoutes?: boolean;
    onProgress?(update: { completed: number; total: number; chapterOrdinal?: number; page?: number }): void;
  } = {}
): Promise<LiteroticaAcquiredWork> {
  const fetcher = options.fetcher ?? globalThis.fetch;
  const delay = options.delay ?? ((milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  const completeCurrent = await acquireLiteroticaSubmission(current, {
    fetcher,
    delay,
    signal: options.signal,
    allowLoopbackFixtureRoutes: options.allowLoopbackFixtureRoutes,
    onProgress: options.onProgress
  });
  if (!completeCurrent.reader.series) {
    return acquiredWorkFrom(
      completeCurrent,
      completeCurrent.workTitle,
      completeCurrent.reader.canonicalUrl,
      [completeCurrent]
    );
  }

  options.signal?.throwIfAborted();
  const seriesResponse = await fetchReaderResponse(
    completeCurrent.reader.series.url,
    completeCurrent.reader.series.ordinal,
    fetcher,
    delay,
    options.signal
  );
  if (!seriesResponse.ok || !seriesResponse.headers.get('content-type')?.toLowerCase().includes('text/html')) {
    throw new LiteroticaAcquisitionError(completeCurrent.reader.series.ordinal, 'invalid-response', 'The Literotica Series index could not be acquired.');
  }
  const seriesUrl = seriesResponse.url || completeCurrent.reader.series.url;
  const seriesDocument = new DOMParser().parseFromString(await seriesResponse.text(), 'text/html');
  if (isGatePage(seriesDocument)) {
    throw new LiteroticaAcquisitionError(completeCurrent.reader.series.ordinal, 'challenge', 'The Literotica Series index is unavailable.');
  }
  const inventory = seriesInventoryFrom(
    seriesDocument,
    seriesUrl,
    completeCurrent.reader.series.seriesId,
    completeCurrent.reader.series.count
  );
  if (!inventory) {
    throw new LiteroticaAcquisitionError(completeCurrent.reader.series.ordinal, 'pagination-changed', 'The Literotica Series inventory could not be validated.');
  }

  const submissions = new Map<string, EligibleLiteroticaExtraction>([[completeCurrent.reader.submissionId, completeCurrent]]);
  options.onProgress?.({ completed: 1, total: inventory.parts.length, chapterOrdinal: completeCurrent.reader.series.ordinal });
  let completed = 1;
  for (const descriptor of inventory.parts) {
    if (!descriptor.available || !descriptor.url) continue;
    if (descriptor.ordinal === completeCurrent.reader.series.ordinal || submissions.has(descriptor.submissionId ?? '')) continue;
    if (descriptor.ordinal !== 1 || completeCurrent.reader.series.ordinal !== 1) await wait(delay, 500, options.signal);
    options.signal?.throwIfAborted();
    const response = await fetchReaderResponse(
      descriptor.url,
      descriptor.ordinal,
      fetcher,
      delay,
      options.signal
    );
    if (!response.ok || !response.headers.get('content-type')?.toLowerCase().includes('text/html')) {
      throw new LiteroticaAcquisitionError(descriptor.ordinal, 'invalid-response', `Literotica Series part ${descriptor.ordinal} could not be acquired.`);
    }
    const responseUrl = response.url || descriptor.url;
    const parsed = new DOMParser().parseFromString(await response.text(), 'text/html');
    const extraction = await extractLiteroticaPage(parsed, responseUrl, options.allowLoopbackFixtureRoutes);
    if (extraction.status !== 'eligible') {
      throw new LiteroticaAcquisitionError(descriptor.ordinal, extraction.reason === 'challenge' ? 'challenge' : 'invalid-response');
    }
    if (!extraction.reader.series
      || extraction.reader.series.seriesId !== completeCurrent.reader.series.seriesId
      || extraction.reader.series.ordinal !== descriptor.ordinal
      || extraction.reader.series.count !== inventory.parts.length
      || (descriptor.submissionId && extraction.reader.submissionId !== descriptor.submissionId)) {
      throw new LiteroticaAcquisitionError(descriptor.ordinal, 'identity-mismatch');
    }
    const complete = await acquireLiteroticaSubmission(extraction, {
      fetcher,
      delay,
      signal: options.signal,
      allowLoopbackFixtureRoutes: options.allowLoopbackFixtureRoutes
    });
    submissions.set(complete.reader.submissionId, complete);
    completed += 1;
    options.onProgress?.({ completed, total: inventory.parts.length, chapterOrdinal: descriptor.ordinal });
  }

  const ordered = inventory.parts.map((descriptor) => {
    if (!descriptor.available) {
      return {
        unavailable: true as const,
        chapterId: descriptor.submissionId!,
        ordinal: descriptor.ordinal,
        title: descriptor.title
      };
    }
    if (descriptor.submissionId) return submissions.get(descriptor.submissionId);
    return [...submissions.values()].find((submission) => submission.reader.series?.ordinal === descriptor.ordinal);
  });
  if (ordered.some((submission) => !submission)) {
    throw new LiteroticaAcquisitionError(1, 'invalid-response', 'The Literotica Series acquisition was incomplete.');
  }
  return acquiredWorkFrom(
    completeCurrent,
    inventory.title,
    inventory.url,
    ordered as Array<EligibleLiteroticaExtraction | LiteroticaContinuityGap>
  );
}

function acquiredWorkFrom(
  current: EligibleLiteroticaExtraction,
  workTitle: string,
  canonicalUrl: string,
  submissions: Array<EligibleLiteroticaExtraction | LiteroticaContinuityGap>
): LiteroticaAcquiredWork {
  const chapters = submissions.map((submission) => {
    if ('unavailable' in submission) {
      return {
        chapterId: submission.chapterId,
        ordinal: submission.ordinal,
        title: submission.title,
        sourceText: '',
        modelText: '',
        fingerprint: `unavailable:${submission.chapterId}`,
        imageCount: 0,
        availability: 'unavailable' as const,
        unavailableReason: 'This Literotica Series part is currently unavailable.'
      };
    }
    const chapter = submission.chapters[0]!;
    let imageIndex = 0;
    return {
      chapterId: chapter.chapterId,
      ordinal: submission.reader.series?.ordinal ?? 1,
      title: chapter.title,
      sourceText: chapter.sourceText,
      modelText: chapter.modelText,
      fingerprint: chapter.fingerprint,
      imageCount: chapter.segments.filter((segment) => segment.kind === 'image').length,
      images: chapter.segments
        .filter((segment): segment is Extract<StorySegment, { kind: 'image' }> => segment.kind === 'image')
        .map(({ src, alt }) => ({ src, alt })),
      segments: chapter.segments.map((segment) => segment.kind === 'html'
        ? segment
        : { kind: 'image' as const, imageIndex: imageIndex++ }),
      ...(submission.tagContext ? { tagContext: structuredClone(submission.tagContext) } : {})
    };
  });
  const exportChapters = submissions.flatMap((submission) => 'unavailable' in submission ? [] : [{
    ...submission.exportSnapshot.chapters[0]!,
    ordinal: submission.reader.series?.ordinal ?? 1
  }]);
  return {
    sourceId: current.sourceId,
    pageFamilyId: current.pageFamilyId,
    nativeWorkId: current.nativeWorkId,
    workId: current.workId,
    workTitle,
    acquiredAt: new Date().toISOString(),
    chapters,
    exportSnapshot: {
      metadata: {
        ...structuredClone(current.exportSnapshot.metadata),
        title: workTitle,
        canonicalUrl
      },
      workId: current.workId,
      chapters: exportChapters
    }
  };
}

function seriesInventoryFrom(
  document: Document,
  value: string,
  expectedSeriesId: string,
  expectedCount: number
): {
  title: string;
  url: string;
  parts: LiteroticaSeriesPart[];
} | undefined {
  let url: URL;
  try { url = new URL(value); } catch { return undefined; }
  if (url.protocol !== 'https:' || !['www.literotica.com', 'classic.literotica.com'].includes(url.hostname)) return undefined;
  const seriesId = /^\/series\/se\/([1-9]\d{0,31})(?:\/|$)/u.exec(url.pathname)?.[1];
  if (seriesId !== expectedSeriesId) return undefined;
  const itemSelectors = [
    '[data-series-parts] [data-series-part]',
    'section li[class^="_item_"]'
  ];
  const items = [...document.querySelectorAll<HTMLElement>(itemSelectors.join(', '))];
  const parts = items.map((item, index): LiteroticaSeriesPart | undefined => {
    const anchor = item.querySelector<HTMLAnchorElement>('a[href*="/s/"]');
    const submissionId = item.dataset.storyId ?? anchor?.dataset.storyId;
    if (!anchor) {
      if (!boundedId(submissionId)) return undefined;
      return {
        ordinal: index + 1,
        title: textOf(item.querySelector('span')) || `Part ${index + 1}`,
        submissionId,
        available: false
      };
    }
    let partUrl: URL;
    try { partUrl = new URL(anchor.getAttribute('href') ?? '', url); } catch { return undefined; }
    if (!readerPageFromUrl(partUrl.href)) return undefined;
    return {
      ordinal: index + 1,
      title: textOf(anchor) || `Part ${index + 1}`,
      url: partUrl.href,
      ...(boundedId(submissionId) ? { submissionId } : {}),
      available: true
    };
  });
  if (parts.length !== expectedCount || parts.some((part) => !part)) return undefined;
  url.search = '';
  url.hash = '';
  return {
    title: textOf(document.querySelector('h1')) || `Series ${expectedSeriesId}`,
    url: url.href,
    parts: parts as LiteroticaSeriesPart[]
  };
}

async function fetchReaderResponse(
  url: string,
  page: number,
  fetcher: FetchLike,
  delay: (milliseconds: number) => Promise<void>,
  signal?: AbortSignal
): Promise<Response> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    signal?.throwIfAborted();
    try {
      const response = await fetchWithDeadline(fetcher, url, {
        credentials: 'include',
        redirect: 'manual',
        headers: { accept: 'text/html' },
        signal
      }, 10_000);
      if (response.status !== 429 && response.status < 500) return response;
      if (attempt === 2) return response;
      await wait(delay, retryDelay(response.headers.get('retry-after'), attempt), signal);
    } catch (error) {
      if (signal?.aborted) throw error;
      if (attempt === 2) throw new LiteroticaAcquisitionError(page, 'transient');
      await wait(delay, attempt === 0 ? 2000 : 8000, signal);
    }
  }
  throw new LiteroticaAcquisitionError(page, 'transient');
}

async function fetchWithDeadline(
  fetcher: FetchLike,
  url: string,
  init: RequestInit,
  timeoutMilliseconds: number
): Promise<Response> {
  const upstreamSignal = init.signal;
  upstreamSignal?.throwIfAborted();
  const controller = new AbortController();
  const forwardAbort = () => controller.abort(upstreamSignal?.reason);
  upstreamSignal?.addEventListener('abort', forwardAbort, { once: true });
  let rejectAbort: ((reason: unknown) => void) | undefined;
  const aborted = new Promise<never>((_resolve, reject) => { rejectAbort = reject; });
  const rejectOnAbort = () => rejectAbort?.(controller.signal.reason);
  controller.signal.addEventListener('abort', rejectOnAbort, { once: true });
  const timer = setTimeout(() => {
    const reason = new DOMException('The Literotica page request timed out.', 'TimeoutError');
    controller.abort(reason);
  }, timeoutMilliseconds);
  try {
    return await Promise.race([
      fetcher(url, { ...init, signal: controller.signal }),
      aborted
    ]);
  } finally {
    clearTimeout(timer);
    upstreamSignal?.removeEventListener('abort', forwardAbort);
    controller.signal.removeEventListener('abort', rejectOnAbort);
  }
}

async function combineSubmissionPages(
  current: EligibleLiteroticaExtraction,
  pages: Map<number, EligibleLiteroticaExtraction>
): Promise<EligibleLiteroticaExtraction> {
  const ordered = Array.from({ length: current.reader.pageCount }, (_value, index) => pages.get(index + 1));
  if (ordered.some((page) => !page)) throw new LiteroticaAcquisitionError(1, 'invalid-response');
  const complete = ordered as EligibleLiteroticaExtraction[];
  const pageBodies = new Map<string, number>();
  for (const [index, page] of complete.entries()) {
    const body = page.modelText.replace(/\s+/gu, ' ').trim().toLocaleLowerCase('en-US');
    const duplicateOf = pageBodies.get(body);
    if (body.length >= 100 && duplicateOf !== undefined) {
      throw new LiteroticaAcquisitionError(index + 1, 'invalid-response', `Reading page ${index + 1} duplicates page ${duplicateOf}.`);
    }
    pageBodies.set(body, index + 1);
  }
  const segments = complete.flatMap((page, index) => [
    ...(index ? [{ kind: 'html' as const, html: literoticaPageBreak(index + 1) }] : []),
    ...page.segments
  ]);
  const sourceText = normalizeSource(complete.map((page) => page.sourceText));
  let imageOffset = 0;
  const modelText = normalizeSource(complete.flatMap((page, index) => {
    const shifted = page.modelText.replace(/\[\[IMAGE:(\d+)\]\]/gu, (_match, index: string) => `[[IMAGE:${imageOffset + Number(index)}]]`);
    imageOffset += page.segments.filter((segment) => segment.kind === 'image').length;
    return [...(index ? [literoticaPageBreak(index + 1)] : []), shifted];
  }));
  const images = segments.filter((segment): segment is Extract<StorySegment, { kind: 'image' }> => segment.kind === 'image');
  const fingerprint = await fingerprintSource([
    modelText,
    ...images.map(({ src, alt }, index) => `image:${index}:${src}:${alt}`)
  ]);
  const firstChapter = current.chapters[0]!;
  const chapter: LiteroticaChapter = {
    ...firstChapter,
    sourceText,
    modelText,
    fingerprint,
    segments,
    exportContent: complete.flatMap((page) => page.chapters[0]?.exportContent ?? [])
  };
  return {
    ...current,
    chapters: [chapter],
    sourceText,
    modelText,
    fingerprint,
    segments,
    reader: { ...current.reader, complete: true },
    exportSnapshot: {
      ...current.exportSnapshot,
      chapters: [{
        ...current.exportSnapshot.chapters[0]!,
        fingerprint,
        source: chapter.exportContent
      }]
    }
  };
}

function readerPageFromUrl(value: string, allowLoopbackFixtureRoutes = false): {
  url: URL;
  pageFamilyId: LiteroticaPageFamilyId;
  currentPage: number;
} | undefined {
  try {
    const parsed = new URL(value);
    const loopbackFixture = allowLoopbackFixtureRoutes
      && parsed.protocol === 'http:'
      && parsed.hostname === '127.0.0.1'
      ? /^\/literotica-(current|classic)\/s\/[a-zA-Z0-9_-]+\/?$/u.exec(parsed.pathname)
      : undefined;
    const pageFamilyId = parsed.protocol === 'https:' && parsed.hostname === 'www.literotica.com'
      ? LITEROTICA_CURRENT_PAGE_FAMILY_ID
      : parsed.protocol === 'https:' && parsed.hostname === 'classic.literotica.com'
        ? LITEROTICA_CLASSIC_PAGE_FAMILY_ID
        : loopbackFixture?.[1] === 'current'
          ? LITEROTICA_CURRENT_PAGE_FAMILY_ID
          : loopbackFixture?.[1] === 'classic'
            ? LITEROTICA_CLASSIC_PAGE_FAMILY_ID
        : undefined;
    const productionRoute = /^\/s\/[a-zA-Z0-9_-]+\/?$/u.test(parsed.pathname);
    if (!pageFamilyId || (!productionRoute && !loopbackFixture)) return undefined;
    const rawPage = parsed.searchParams.get('page');
    const currentPage = rawPage === null ? 1 : Number(rawPage);
    if (!Number.isSafeInteger(currentPage) || currentPage < 1 || currentPage > 100_000) return undefined;
    parsed.search = '';
    parsed.hash = '';
    return { url: parsed, pageFamilyId, currentPage };
  } catch {
    return undefined;
  }
}

function submissionIdFrom(document: Document): string | undefined {
  const attributed = document.querySelector<HTMLElement>('[data-story-id]')?.dataset.storyId
    ?? document.querySelector<HTMLMetaElement>('meta[name="literotica:story-id"]')?.content;
  if (boundedId(attributed)) return attributed;
  const report = [...document.querySelectorAll<HTMLAnchorElement>(
    'a[href*="report"][href*="id="], a[href*="problem"][href*="id="], a[title*="report" i][href*="id="]'
  )]
    .map((anchor) => {
      try { return new URL(anchor.href, document.baseURI).searchParams.get('id') ?? undefined; } catch { return undefined; }
    })
    .find((candidate) => boundedId(candidate));
  if (report) return report;
  for (const script of document.scripts) {
    const source = script.textContent ?? '';
    const match = /(?:workData|storyData)[\s\S]{0,800}?\bid\s*:\s*["']?([1-9]\d{0,31})/u.exec(source)
      ?? /["'](?:work|story)_?id["']\s*:\s*["']?([1-9]\d{0,31})/iu.exec(source);
    if (match?.[1]) return match[1];
  }
  return undefined;
}

function seriesFrom(document: Document, pageUrl: URL): LiteroticaReaderIdentity['series'] | undefined {
  const links = [...document.querySelectorAll<HTMLAnchorElement>('a[href*="/series/se/"]')];
  for (const link of links) {
    let url: URL;
    try { url = new URL(link.getAttribute('href') ?? '', pageUrl); } catch { continue; }
    const seriesId = /^\/series\/se\/([1-9]\d{0,31})(?:\/|$)/u.exec(url.pathname)?.[1];
    const membership = /Part\s+(\d+)\s+of\s+(?:the\s+)?(\d+)\s+part\s+series/iu.exec(textOf(link))
      ?? /Part\s+(\d+)\s+of\s+(\d+)/iu.exec(textOf(link.closest('p, div, section') ?? link));
    if (!seriesId || !membership) continue;
    const ordinal = Number(membership[1]);
    const count = Number(membership[2]);
    if (!Number.isSafeInteger(ordinal) || !Number.isSafeInteger(count) || ordinal < 1 || count < ordinal) continue;
    url.search = '';
    url.hash = '';
    return { seriesId, url: url.href, ordinal, count };
  }
  return undefined;
}

function paginationFrom(document: Document, currentPage: number): { currentPage: number; pageCount: number } | undefined {
  const candidates = [currentPage];
  for (const element of document.querySelectorAll<HTMLElement>('[data-pages-count], [data-page-count], [data-total-pages]')) {
    for (const value of [element.dataset.pagesCount, element.dataset.pageCount, element.dataset.totalPages]) {
      const page = Number(value);
      if (Number.isSafeInteger(page) && page >= 1 && page <= 100_000) candidates.push(page);
    }
  }
  for (const script of document.scripts) {
    const source = script.textContent ?? '';
    for (const match of source.matchAll(
      /["']?(?:pages_count|pagesCount|page_count|pageCount|total_pages|totalPages)["']?\s*:\s*(\d{1,6})/gu
    )) {
      const page = Number(match[1]);
      if (Number.isSafeInteger(page) && page >= 1 && page <= 100_000) candidates.push(page);
    }
  }
  for (const anchor of document.querySelectorAll<HTMLAnchorElement>('nav[class*="_pagination_"] a[href], nav[aria-label*="page" i] a[href], .b-pager a[href]')) {
    try {
      const value = Number(new URL(anchor.href, document.baseURI).searchParams.get('page'));
      if (Number.isSafeInteger(value) && value >= 1 && value <= 100_000) candidates.push(value);
    } catch {
      // Ignore malformed, non-authoritative navigation links.
    }
  }
  const pageCount = Math.max(...candidates);
  return currentPage <= pageCount ? { currentPage, pageCount } : undefined;
}

function storyBody(document: Document, pageFamilyId: LiteroticaPageFamilyId): HTMLElement | undefined {
  const container = pageFamilyId === LITEROTICA_CURRENT_PAGE_FAMILY_ID
    ? document.querySelector<HTMLElement>('[data-story-body], div[class^="_article__content_"]')
    : document.querySelector<HTMLElement>('[data-story-body], div.aa_ht, div.b-story-body-x');
  if (!container) return undefined;
  const controls = new Set(literoticaStoryControlBoundaries(container));
  const contentChildren = [...container.children].filter((child) => !controls.has(child as HTMLElement));
  const onlyElement = contentChildren.length === 1 ? contentChildren[0] : undefined;
  return onlyElement instanceof HTMLElement && onlyElement.tagName === 'DIV' ? onlyElement : container;
}

function authorNoteFrom(document: Document): HTMLElement | undefined {
  const explicit = document.querySelector<HTMLElement>('[data-author-note], .author-note, [class*="_author_note_"], [class*="_author-note_"]');
  if (explicit) return explicit;
  return [...document.querySelectorAll<HTMLElement>('section, aside, div')].find((element) => {
    const heading = element.querySelector<HTMLElement>(':scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > strong');
    return /^Author(?:'|’)?s Note:?$/iu.test(textOf(heading));
  });
}

function noteDocument(note: HTMLElement): ExportNode[] | undefined {
  const clone = noteBody(note);
  const content = exportDocumentFromElement(clone);
  return content.length ? content : undefined;
}

function noteText(note: HTMLElement): string {
  return textOf(noteBody(note));
}

function noteBody(note: HTMLElement): HTMLElement {
  const clone = note.cloneNode(true) as HTMLElement;
  const heading = clone.querySelector<HTMLElement>('h1, h2, h3, h4, strong');
  if (heading && /^Author(?:'|’)?s Note:?$/iu.test(textOf(heading))) heading.remove();
  return clone;
}

function submissionDetails(document: Document): TagContext | undefined {
  const groups: TagContext['groups'] = [];
  const breadcrumbs = document.querySelector<HTMLElement>('#BreadCrumbComponent, nav[class^="_breadcrumbs_"], ul[class^="_breadcrumbs_list_"]');
  const breadcrumbValues = breadcrumbs
    ? [...breadcrumbs.querySelectorAll('a')].map((anchor) => textOf(anchor)).filter(Boolean)
    : [];
  const category = breadcrumbValues.at(-1);
  if (category && !/^Home$/iu.test(category)) groups.push({ label: 'Category', values: [category] });
  const tags = unique([
    ...document.querySelectorAll<HTMLElement>('#tabpanel-tags a.av_as, div[class^="_widget__tags_"] a[class^="_tag_item_"], [data-story-tags] a')
  ].map((tag) => textOf(tag)).filter(Boolean));
  if (tags.length) groups.push({ label: 'Tags', values: tags });
  const language = document.documentElement.lang.toLowerCase();
  if (language === 'en' || language.startsWith('en-')) groups.push({ label: 'Language', values: ['English'] });
  return groups.length ? { groups } : undefined;
}

function authorFrom(document: Document): string | undefined {
  return textOf(document.querySelector(
    'a[class^="_author__title"], span.b-story-user-y a, a[data-story-author]'
  )) || undefined;
}

function storyText(story: HTMLElement, imagePlaceholders: boolean): string {
  const clone = story.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('script, style, iframe, object, embed, svg, math').forEach((node) => node.remove());
  clone.querySelectorAll('br').forEach((lineBreak) => {
    lineBreak.replaceWith(clone.ownerDocument.createTextNode('\uE000'));
  });
  [...clone.querySelectorAll('img')].forEach((image, index) => {
    image.replaceWith(clone.ownerDocument.createTextNode(imagePlaceholders ? `[[IMAGE:${index}]]` : ''));
  });
  return normalizeSource([...clone.childNodes].map((child) => child.textContent ?? ''))
    .split('\uE000')
    .map((line) => line.trim())
    .join('\n');
}

function storyWithoutAuthorNote(story: HTMLElement): HTMLElement {
  const clone = story.cloneNode(true) as HTMLElement;
  for (const control of literoticaStoryControlBoundaries(clone)) control.remove();
  clone.querySelectorAll('[data-author-note], .author-note, [class*="_author_note_"], [class*="_author-note_"]')
    .forEach((note) => note.remove());
  for (const container of clone.querySelectorAll<HTMLElement>('section, aside, div')) {
    const heading = container.querySelector<HTMLElement>(':scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > strong');
    if (/^Author(?:'|’)?s Note:?$/iu.test(textOf(heading))) container.remove();
  }
  return clone;
}

export function literoticaStoryControlBoundaries(story: HTMLElement): HTMLElement[] {
  const boundaries = [...story.querySelectorAll<HTMLElement>('a, button, [role="button"]')]
    .filter((element) => {
      const label = (element.getAttribute('aria-label') ?? element.getAttribute('title') ?? element.textContent ?? '')
        .replace(/\s+/gu, ' ')
        .trim();
      const href = element instanceof HTMLAnchorElement ? element.getAttribute('href') ?? '' : '';
      return /^report$/iu.test(label) || /(?:report|problem)/iu.test(href);
    })
    .map((control) => compactControlBoundary(control, story));
  return boundaries.filter((boundary, index) => boundaries.indexOf(boundary) === index);
}

function compactControlBoundary(control: HTMLElement, story: HTMLElement): HTMLElement {
  let boundary = control;
  while (boundary.parentElement && boundary.parentElement !== story) {
    const parent = boundary.parentElement;
    const otherContent = [...parent.childNodes].some((node) => node !== boundary && (
      node.nodeType !== Node.TEXT_NODE || Boolean(node.textContent?.trim())
    ));
    if (otherContent) break;
    boundary = parent;
  }
  return boundary;
}

function sourceSegments(story: HTMLElement): StorySegment[] {
  const segments: StorySegment[] = [];
  for (const child of [...story.childNodes]) appendSegment(child, segments);
  return segments;
}

export function projectLiteroticaInlinePage(story: HTMLElement): string {
  return sourceSegments(storyWithoutAuthorNote(story))
    .map((segment) => segment.kind === 'html' ? segment.html : '')
    .filter(Boolean)
    .join('\n');
}

function appendSegment(node: Node, segments: StorySegment[]): void {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent ?? '';
    if (text.trim()) segments.push({ kind: 'html', html: escapeHtml(text) });
    return;
  }
  if (!(node instanceof HTMLElement) || node.matches('script, style, iframe, object, embed, svg, math')) return;
  if (node instanceof HTMLImageElement) {
    const src = node.src || node.getAttribute('src') || '';
    if (/^https?:\/\//u.test(src)) segments.push({ kind: 'image', src, alt: node.alt ?? '' });
    return;
  }
  if (node.querySelector('img')) {
    for (const child of [...node.childNodes]) appendSegment(child, segments);
    return;
  }
  const safe = safeElement(node);
  if (safe && (safe.textContent?.trim() || safe.matches('br, hr'))) {
    segments.push({ kind: 'html', html: safe.outerHTML });
  }
}

function safeElement(element: HTMLElement): HTMLElement | undefined {
  const mapped = ({
    P: 'p',
    BR: 'br',
    B: 'strong',
    STRONG: 'strong',
    I: 'em',
    EM: 'em',
    H1: 'h1',
    H2: 'h2',
    H3: 'h3',
    H4: 'h4',
    H5: 'h5',
    H6: 'h6',
    BLOCKQUOTE: 'blockquote',
    HR: 'hr'
  } as const)[element.tagName];
  const safe = element.ownerDocument.createElement(mapped ?? 'p');
  appendSafeChildren(element, safe);
  return safe;
}

function appendSafeChildren(source: HTMLElement, target: HTMLElement): void {
  for (const child of [...source.childNodes]) {
    if (child.nodeType === Node.TEXT_NODE) {
      target.append(child.textContent ?? '');
      continue;
    }
    if (!(child instanceof HTMLElement) || child.matches('script, style, iframe, object, embed, svg, math, img')) continue;
    const mapped = ({
      BR: 'br',
      B: 'strong',
      STRONG: 'strong',
      I: 'em',
      EM: 'em',
      H1: 'h1',
      H2: 'h2',
      H3: 'h3',
      H4: 'h4',
      H5: 'h5',
      H6: 'h6',
      BLOCKQUOTE: 'blockquote',
      HR: 'hr',
      P: 'p'
    } as const)[child.tagName];
    if (!mapped) {
      appendSafeChildren(child, target);
      continue;
    }
    const nested = target.ownerDocument.createElement(mapped);
    appendSafeChildren(child, nested);
    target.append(nested);
  }
}

function isGatePage(document: Document): boolean {
  const title = document.title.toLowerCase();
  const text = normalizeSource([document.body?.textContent ?? '']).toLowerCase();
  return title.includes('just a moment')
    || Boolean(document.querySelector(
      '[id*="challenge" i], [class*="challenge" i], form[action*="challenge" i], form[action*="captcha" i]'
    ))
    || (/^(?:please )?verify you are human\b/u.test(text) && text.length < 2_000)
    || (/^(?:this )?(?:story|content) is (?:awaiting moderator|unavailable)\b/u.test(text) && text.length < 2_000);
}

function textOf(element: Element | null | undefined): string {
  return normalizeSource([element?.textContent ?? '']);
}

function boundedId(value: string | null | undefined): value is string {
  return Boolean(value && /^[1-9]\d{0,31}$/u.test(value));
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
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

function escapeHtml(value: string): string {
  return value.replace(/[&<>]/gu, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[character] ?? character);
}
