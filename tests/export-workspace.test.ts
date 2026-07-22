import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../entrypoints/export/App.vue';

const browserMock = vi.hoisted(() => ({ runtime: { sendMessage: vi.fn() } }));
vi.mock('wxt/browser', () => ({ browser: browserMock }));

const snapshot = {
  workId: '12345',
  metadata: {
    title: 'Example Work', authors: ['Example Author'], canonicalUrl: 'https://example.test/works/12345', language: 'en',
    tagGroups: [{ label: 'Tags', values: ['Adventure'] }],
    summary: [{ type: 'paragraph' as const, children: [{ type: 'text' as const, value: 'A summary.' }] }],
    workNotes: [{ type: 'paragraph' as const, children: [{ type: 'text' as const, value: 'A note.' }] }]
  },
  chapters: [
    { chapterId: '1', ordinal: 1, title: 'One', fingerprint: 'a'.repeat(64), source: [{ type: 'text' as const, value: 'One.' }] },
    { chapterId: '2', ordinal: 2, title: 'Two', fingerprint: 'b'.repeat(64), source: [{ type: 'text' as const, value: 'Two.' }] }
  ]
};

function state(scope = 'current-chapter') {
  const chapters = scope === 'entire-work' ? snapshot.chapters : snapshot.chapters.slice(1);
  return {
    snapshot, key: `key-${scope}`, currentChapterId: '2', sourceTabId: 7, locked: false, imageCount: 0,
    composition: { workId: '12345', scope, currentChapterId: '2', includeNotes: true, metadata: snapshot.metadata, chapters: chapters.map((chapter) => ({ ...chapter, content: chapter.source, selection: 'Source' })) }
  };
}

describe('Export workspace', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-export-workspace-state') return state(message.scope);
      if (message.type === 'create-reading-export') return { ok: false, changed: true, error: 'The selected versions changed.', state: state(message.scope) };
      return undefined;
    });
  });

  it('defaults to the current chapter and refreshes the preflight for Entire work', async () => {
    const wrapper = mount(App); await flushPromises();
    expect(wrapper.text()).toContain('Example Work');
    expect(wrapper.findAll('ol li')).toHaveLength(1);
    expect(wrapper.text()).toContain('TwoSource');
    await wrapper.find<HTMLInputElement>('input[value="entire-work"]').setValue(true);
    await flushPromises();
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({ type: 'get-export-workspace-state', scope: 'entire-work', includeNotes: true });
    expect(wrapper.findAll('ol li')).toHaveLength(2);
  });

  it('requires a second export action after live composition changes', async () => {
    const wrapper = mount(App); await flushPromises();
    await wrapper.get('[data-testid="export-txt"]').trigger('click'); await flushPromises();
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'create-reading-export', scope: 'current-chapter', includeNotes: true, format: 'txt', expectedKey: 'key-current-chapter'
    });
    expect(wrapper.text()).toContain('The selected versions changed.');
  });
});
