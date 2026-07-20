import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../entrypoints/popup/App.vue';

const browserMock = vi.hoisted(() => ({
  tabs: {
    query: vi.fn(),
    sendMessage: vi.fn(),
    reload: vi.fn()
  },
  runtime: { sendMessage: vi.fn() }
}));

vi.mock('wxt/browser', () => ({ browser: browserMock }));

const eligiblePage = {
  extraction: {
    status: 'eligible',
    workId: '12345',
    sourceText: 'Story text.',
    modelText: 'Story text.',
    fingerprint: 'a'.repeat(64),
    notes: [],
    segments: [{ kind: 'html', html: '<p>Story text.</p>' }]
  },
  state: 'Source'
};

const savedTransformation = {
  workId: '12345',
  sourceFingerprint: 'a'.repeat(64),
  transformedHtml: '<p>Transformed story.</p>',
  instruction: 'Rewrite the story.',
  provider: 'Test provider',
  model: 'test-model',
  createdAt: '2026-07-20T00:00:00.000Z'
};

describe('reader popup', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.resetAllMocks();
  });

  it('retries page discovery while the AO3 content script starts', async () => {
    vi.useFakeTimers();
    browserMock.tabs.query.mockResolvedValue([{ id: 7, url: 'https://archiveofourown.org/works/12345' }]);
    browserMock.tabs.sendMessage
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(eligiblePage);
    browserMock.runtime.sendMessage.mockResolvedValue({ paused: false, notesHidden: false });

    const wrapper = mount(App);
    await vi.runAllTimersAsync();
    await flushPromises();

    expect(browserMock.tabs.sendMessage).toHaveBeenCalledTimes(2);
    expect(wrapper.text()).toContain('Transformation instruction');
  });

  it('reconnects after reloading an AO3 tab whose content script was disconnected', async () => {
    vi.useFakeTimers();
    browserMock.tabs.query.mockResolvedValue([{ id: 7, url: 'https://archiveofourown.org/works/12345' }]);
    browserMock.tabs.sendMessage
      .mockRejectedValueOnce(new Error('Could not establish connection'))
      .mockRejectedValueOnce(new Error('Could not establish connection'))
      .mockRejectedValueOnce(new Error('Could not establish connection'))
      .mockRejectedValueOnce(new Error('Could not establish connection'))
      .mockRejectedValueOnce(new Error('Tab is still loading'))
      .mockResolvedValueOnce(eligiblePage);
    browserMock.tabs.reload.mockResolvedValue(undefined);
    browserMock.runtime.sendMessage.mockResolvedValue({ paused: false, notesHidden: false });

    const wrapper = mount(App);
    await vi.runAllTimersAsync();
    await flushPromises();

    const reload = wrapper.get('[data-testid="reload-ao3"]');
    await reload.trigger('click');
    await vi.runAllTimersAsync();
    await flushPromises();

    expect(browserMock.tabs.reload).toHaveBeenCalledWith(7);
    expect(wrapper.text()).toContain('Transformation instruction');
    expect(wrapper.find('[data-testid="reload-ao3"]').exists()).toBe(false);
  });

  it('toggles between source and a saved transformation with a checkbox', async () => {
    browserMock.tabs.query.mockResolvedValue([{ id: 7, url: 'https://archiveofourown.org/works/12345' }]);
    let currentPage = { ...eligiblePage, state: 'Transformed', saved: savedTransformation };
    browserMock.tabs.sendMessage.mockImplementation(async (_tabId, message) => {
      if (message.type === 'restore-source') currentPage = { ...currentPage, state: 'Source' };
      if (message.type === 'restore-saved') currentPage = { ...currentPage, state: 'Transformed' };
      return message.type === 'page-info' ? currentPage : { ok: true };
    });
    browserMock.runtime.sendMessage.mockResolvedValue({ paused: false, notesHidden: false });

    const wrapper = mount(App);
    await flushPromises();

    const toggle = wrapper.get<HTMLInputElement>('[data-testid="show-source"]');
    expect(toggle.element.checked).toBe(false);

    await toggle.setValue(true);
    await flushPromises();
    expect(toggle.element.checked).toBe(true);

    await toggle.setValue(false);
    await flushPromises();
    expect(toggle.element.checked).toBe(false);
  });
});
