import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RuntimeMessage } from '../src/messages';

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

vi.mock('../src/literotica/extract', () => ({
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
});
