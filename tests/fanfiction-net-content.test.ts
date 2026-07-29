import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RuntimeMessage } from '../src/messages';
import type { InlineTargetStatus } from '../src/inline-editing';

const extraction = vi.hoisted(() => ({
  status: 'eligible' as const,
  sourceId: 'fanfiction-net' as const,
  pageFamilyId: 'fanfiction-net-desktop' as 'fanfiction-net-desktop' | 'fanfiction-net-mobile',
  nativeWorkId: '9001',
  workId: 'fanfiction-net:9001',
  workTitle: 'Synthetic Story',
  chapters: [{
    chapterId: '1', ordinal: 1, title: 'Chapter 1',
    sourceText: 'Morning light filled the room. Nothing had changed.',
    modelText: 'Morning light filled the room. Nothing had changed.',
    fingerprint: 'a'.repeat(64), notes: [],
    segments: [
      { kind: 'html' as const, html: '<p>Morning light filled the room.</p>' },
      { kind: 'html' as const, html: '<p>Nothing had changed.</p>' }
    ]
  }],
  currentChapterId: '1', entireWork: false,
  sourceText: 'Morning light filled the room. Nothing had changed.',
  modelText: 'Morning light filled the room. Nothing had changed.',
  fingerprint: 'a'.repeat(64), notes: [],
  segments: [
    { kind: 'html' as const, html: '<p>Morning light filled the room.</p>' },
    { kind: 'html' as const, html: '<p>Nothing had changed.</p>' }
  ],
  inventory: { count: 1, chapters: [{ chapterId: '1', ordinal: 1, title: 'Chapter 1' }] },
  exportSnapshot: { workId: 'fanfiction-net:9001', metadata: { title: 'Synthetic Story', authors: [], canonicalUrl: 'https://www.fanfiction.net/s/9001/1/', language: 'en', tagGroups: [] }, chapters: [] }
}));

vi.mock('../src/fanfiction-net/extract', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/fanfiction-net/extract')>(),
  extractFanFictionPage: vi.fn().mockImplementation(async () => extraction)
}));

const browserMock = vi.hoisted(() => ({
  runtime: {
    onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
    sendMessage: vi.fn()
  }
}));
vi.mock('wxt/browser', () => ({ browser: browserMock }));

import desktopContentScript from '../entrypoints/fanfiction-net.content';
import mobileContentScript from '../entrypoints/fanfiction-net-mobile.content';

describe.each([
  {
    family: 'desktop',
    pageFamilyId: 'fanfiction-net-desktop' as const,
    contentScript: desktopContentScript,
    container: '<div id="content_wrapper_inner"><div id="storytextp"><div id="storytext" class="storytext xcontrast_txt nocopy">\n<p>Morning light filled the room.</p>\n<p>Nothing had changed.</p>\n</div></div></div>'
  },
  {
    family: 'mobile',
    pageFamilyId: 'fanfiction-net-mobile' as const,
    contentScript: mobileContentScript,
    container: '<main id="story"><div id="storytextp" class="storytextp"><div id="storytext" class="storytext nocopy">\n<p>Morning light filled the room.</p>\n<p>Nothing had changed.</p>\n</div></div></main>'
  }
])('FanFiction.net $family content reader', ({ pageFamilyId, contentScript, container }) => {
  beforeEach(() => {
    vi.clearAllMocks();
    extraction.pageFamilyId = pageFamilyId;
    document.head.innerHTML = '<style>.nocopy { user-select: none !important; -webkit-user-select: none !important; }</style>';
    document.body.innerHTML = container;
    browserMock.runtime.sendMessage.mockImplementation(async (message: RuntimeMessage) => message.type === 'get-source-access'
      ? { enabled: true }
      : { preferences: { paused: false, notesHidden: false, onboarded: true }, result: { status: 'none' } });
  });

  it('restores mouse text selection and maps a realistic cross-paragraph Inline target', async () => {
    const story = document.querySelector<HTMLElement>('#storytext')!;
    expect(getComputedStyle(story).userSelect).toBe('none');

    await contentScript.main?.({ onInvalidated: vi.fn() } as never);
    expect(story.style.getPropertyValue('user-select')).toBe('text');
    expect(getComputedStyle(story).userSelect).toBe('text');

    const paragraphs = story.querySelectorAll('p');
    const first = paragraphs[0]!.firstChild as Text;
    const second = paragraphs[1]!.firstChild as Text;
    const range = document.createRange();
    range.setStart(first, first.data.indexOf('light'));
    range.setEnd(second, second.data.indexOf('changed') + 'changed'.length);
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => unknown) | undefined;
    const inline = await listener?.({ type: 'get-inline-selection' }) as InlineTargetStatus | undefined;

    expect(inline).toMatchObject({ status: 'eligible', target: { chapterId: '1', baseKind: 'source' } });
    if (inline?.status === 'eligible') {
      expect(inline.target.selectedText.replace(/\s+/gu, ' ').trim()).toBe('light filled the room. Nothing had changed');
    }
  });
});
