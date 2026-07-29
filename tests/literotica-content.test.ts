import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RuntimeMessage } from '../src/messages';
import { inlineTargetIsConsistent, type InlineTargetStatus } from '../src/inline-editing';

const extraction = vi.hoisted(() => ({
  status: 'eligible' as const,
  sourceId: 'literotica' as const,
  pageFamilyId: 'literotica-current' as const,
  nativeWorkId: 'story:7001',
  workId: 'literotica:story:7001',
  workTitle: 'Synthetic Story',
  chapters: [{
    chapterId: '7001',
    ordinal: 1,
    title: 'Synthetic Story',
    sourceText: 'First page.',
    modelText: 'First page.',
    fingerprint: 'a'.repeat(64),
    notes: [],
    segments: [{ kind: 'html' as const, html: '<p>First page.</p>' }]
  }],
  currentChapterId: '7001',
  entireWork: false,
  sourceText: 'First page.',
  modelText: 'First page.',
  fingerprint: 'a'.repeat(64),
  notes: [],
  segments: [{ kind: 'html' as const, html: '<p>First page.</p>' }],
  reader: {
    submissionId: '7001',
    canonicalUrl: 'https://www.literotica.com/s/synthetic-story',
    currentPage: 1,
    pageCount: 4,
    complete: false
  }
}));

const acquisitionMock = vi.hoisted(() => {
  let resolve: ((value: unknown) => void) | undefined;
  let report: ((update: { completed: number; total: number; page?: number }) => void) | undefined;
  return {
    reset() {
      resolve = undefined;
      report = undefined;
    },
    acquire: vi.fn((_current, options: { onProgress?(update: { completed: number; total: number; page?: number }): void }) => {
      report = options.onProgress;
      report?.({ completed: 1, total: 4, page: 1 });
      return new Promise((next) => { resolve = next; });
    }),
    report(update: { completed: number; total: number; page?: number }) { report?.(update); },
    finish(value: unknown) { resolve?.(value); }
  };
});

vi.mock('../src/literotica/extract', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/literotica/extract')>(),
  extractLiteroticaPage: vi.fn().mockResolvedValue(extraction),
  acquireLiteroticaSubmission: acquisitionMock.acquire,
  acquireLiteroticaWork: vi.fn()
}));

const browserMock = vi.hoisted(() => ({
  runtime: {
    onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
    sendMessage: vi.fn()
  }
}));
vi.mock('wxt/browser', () => ({ browser: browserMock }));

import contentScript from '../entrypoints/literotica.content';

let invalidationCallbacks: Array<() => void> = [];
const contentContext = {
  onInvalidated(callback: () => void) { invalidationCallbacks.push(callback); }
};

describe('Literotica content acquisition lifecycle', () => {
  beforeEach(() => {
    invalidationCallbacks = [];
    vi.clearAllMocks();
    acquisitionMock.reset();
    window.history.replaceState({}, '', '/s/synthetic-story');
    document.body.innerHTML = '<article><div data-story-body><p>First page.</p></div></article>';
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-source-access') return { enabled: true };
      if (message.type === 'restore') return { preferences: { paused: false, notesHidden: false }, result: { status: 'none' } };
      return undefined;
    });
  });

  afterEach(() => {
    for (const callback of invalidationCallbacks) callback();
  });

  it('answers popup progress queries while complete-submission acquisition is still pending', async () => {
    const run = contentScript.main?.(contentContext as never);
    await vi.waitFor(() => expect(acquisitionMock.acquire).toHaveBeenCalledOnce());

    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => unknown) | undefined;
    expect(listener).toBeTypeOf('function');
    await expect(listener?.({ type: 'page-info' })).resolves.toMatchObject({
      extraction: { status: 'ineligible', reason: 'acquiring-complete-submission' },
      acquisition: { completed: 1, total: 4 }
    });

    acquisitionMock.report({ completed: 3, total: 4, page: 3 });
    await expect(listener?.({ type: 'get-work-acquisition' })).resolves.toEqual({
      completed: 3,
      total: 4,
      chapterOrdinal: 1
    });

    acquisitionMock.finish({ ...extraction, reader: { ...extraction.reader, complete: true } });
    await run;
    expect(browserMock.runtime.onMessage.removeListener).toHaveBeenCalledWith(listener);
  });

  it('renders only the transformed slice for the active numbered page', async () => {
    extraction.reader.currentPage = 2;
    extraction.reader.pageCount = 2;
    extraction.reader.complete = true;
    document.body.insertAdjacentHTML('beforeend', '<nav class="_pagination_fixture"><a href="?page=1">1</a><a href="?page=2">2</a></nav>');
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-source-access') return { enabled: true };
      if (message.type === 'restore') return {
        preferences: { paused: false, notesHidden: false },
        result: { status: 'none' },
        presentation: 'Transformed',
        chapterResultsEnabled: true,
        chapterResults: [{
          workId: extraction.workId,
          chapterId: '7001',
          sourceFingerprint: extraction.fingerprint,
          transformedHtml: '<p>Changed page one.</p>[[CANONSHIFTER_READING_PAGE_BREAK:2]]<p>Changed page two.</p>',
          instruction: 'Change page two.',
          guardrails: { length: { aiChoice: true, minPercent: 90, maxPercent: 110 }, dialogue: 'preserve-meaning', strict: true },
          provider: 'Test',
          model: 'test',
          createdAt: '2026-07-28T00:00:00.000Z',
          adherence: 'not-checked'
        }]
      };
      return undefined;
    });

    try {
      await contentScript.main?.(contentContext as never);
      expect(document.querySelector('[data-story-body]')?.textContent).toContain('Changed page two.');
      expect(document.querySelector('[data-story-body]')?.textContent).not.toContain('Changed page one.');
      const statusRow = document.querySelector<HTMLElement>('#canonshifter-status-row');
      expect(statusRow).not.toBeNull();
      expect(statusRow?.querySelector('.canonshifter-chapter-status')).not.toBeNull();
      expect(statusRow?.querySelector('#canonshifter-indicator')).not.toBeNull();
      expect(statusRow?.style.display).toBe('flex');
      expect(statusRow?.style.alignItems).toBe('center');
      expect(statusRow?.querySelector('#canonshifter-indicator')?.shadowRoot?.textContent).toContain('Page 2 of 2');
      expect(document.querySelector<HTMLElement>('nav._pagination_fixture')?.hidden).toBe(true);
    } finally {
      extraction.reader.currentPage = 1;
      extraction.reader.pageCount = 4;
      extraction.reader.complete = false;
    }
  });

  it('keeps the native Report control outside transformed story rendering', async () => {
    extraction.reader.complete = true;
    extraction.reader.pageCount = 1;
    document.body.innerHTML = '<article><div data-story-body><div><p>First page.</p><button type="button" aria-label="Report"><svg></svg><span>REPORT</span></button></div></div></article>';
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-source-access') return { enabled: true };
      if (message.type === 'restore') return {
        preferences: { paused: false, notesHidden: false },
        result: { status: 'none' },
        presentation: 'Transformed',
        chapterResultsEnabled: true,
        chapterResults: [{
          workId: extraction.workId,
          chapterId: '7001',
          sourceFingerprint: extraction.fingerprint,
          transformedHtml: '<p>Changed ending.</p>',
          instruction: 'Change the ending.',
          guardrails: { length: { aiChoice: true, minPercent: 90, maxPercent: 110 }, dialogue: 'preserve-meaning', strict: true },
          provider: 'Test',
          model: 'test',
          createdAt: '2026-07-29T00:00:00.000Z',
          adherence: 'not-checked'
        }]
      };
      return undefined;
    });

    try {
      await contentScript.main?.(contentContext as never);
      expect(document.querySelector('[data-story-body]')?.textContent).toContain('Changed ending.');
      expect(document.querySelector<HTMLButtonElement>('[data-story-body] button[aria-label="Report"]')).not.toBeNull();
      expect(document.querySelector('[data-story-body]')?.textContent?.match(/REPORT/gu)).toHaveLength(1);
    } finally {
      extraction.reader.complete = false;
      extraction.reader.pageCount = 4;
    }
  });

  it('maps highlighted legacy formatting through the canonical Literotica source', async () => {
    const originalChapter = structuredClone(extraction.chapters[0]!);
    const originalModelText = extraction.modelText;
    const originalSourceText = extraction.sourceText;
    const originalSegments = structuredClone(extraction.segments);
    extraction.reader.complete = true;
    extraction.sourceText = 'Before chosen words after.';
    extraction.modelText = 'Before chosen words after.';
    extraction.segments = [{ kind: 'html', html: '<p>Before <b><i>chosen words</i></b> after.</p>' }];
    extraction.chapters[0] = {
      ...extraction.chapters[0]!,
      sourceText: extraction.sourceText,
      modelText: extraction.modelText,
      segments: structuredClone(extraction.segments)
    };
    document.querySelector('[data-story-body]')!.innerHTML = '<p>Before <b><i>chosen words</i></b> after.</p>';

    try {
      await contentScript.main?.(contentContext as never);
      const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
        ((message: RuntimeMessage) => unknown) | undefined;
      const text = document.querySelector('[data-story-body] i')!.firstChild as Text;
      const range = document.createRange();
      range.setStart(text, 0);
      range.setEnd(text, 12);
      const selection = document.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);

      await expect(listener?.({ type: 'get-inline-selection' })).resolves.toMatchObject({
        status: 'eligible',
        target: {
          chapterId: '7001',
          selectedText: 'chosen words',
          baseHtml: '<p>Before <strong><em>chosen words</em></strong> after.</p>'
        }
      });
    } finally {
      extraction.reader.complete = false;
      extraction.sourceText = originalSourceText;
      extraction.modelText = originalModelText;
      extraction.segments = originalSegments;
      extraction.chapters[0] = originalChapter;
    }
  });

  it('maps a Current reader page-two selection through acquired native boundaries and site block wrappers', async () => {
    const originalExtraction = structuredClone(extraction);
    extraction.reader.currentPage = 2;
    extraction.reader.pageCount = 2;
    extraction.reader.complete = true;
    extraction.sourceText = 'First native page.\nSecond native page chosen words.';
    extraction.modelText = 'First native page.\n[[CANONSHIFTER_LITEROTICA_PAGE_BREAK:2]]\nSecond native page chosen words.';
    extraction.segments = [
      { kind: 'html', html: '<p>First native page.</p>' },
      { kind: 'html', html: '[[CANONSHIFTER_LITEROTICA_PAGE_BREAK:2]]' },
      { kind: 'html', html: '<p>Second native page chosen words.</p>' }
    ];
    extraction.chapters[0] = {
      ...extraction.chapters[0]!,
      sourceText: extraction.sourceText,
      modelText: extraction.modelText,
      segments: structuredClone(extraction.segments)
    };
    document.querySelector('[data-story-body]')!.innerHTML = '<div><div>Second native page <span class="site-emphasis">chosen words</span>.</div></div>';

    try {
      await contentScript.main?.(contentContext as never);
      const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
        ((message: RuntimeMessage) => unknown) | undefined;
      const text = document.querySelector('[data-story-body] .site-emphasis')!.firstChild as Text;
      const range = document.createRange();
      range.setStart(text, 0);
      range.setEnd(text, 12);
      const selection = document.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);

      const result = await listener?.({ type: 'get-inline-selection' }) as InlineTargetStatus | undefined;
      expect(result, JSON.stringify(result)).toMatchObject({
        status: 'eligible',
        target: { selectedText: 'chosen words', baseKind: 'source' }
      });
      if (!result || result.status !== 'eligible') return;
      expect(inlineTargetIsConsistent(result.target)).toBe(true);
    } finally {
      Object.assign(extraction, originalExtraction);
    }
  });
});
