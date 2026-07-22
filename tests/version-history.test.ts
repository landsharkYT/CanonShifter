import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../entrypoints/version-history/App.vue';
import { DEFAULT_TRANSFORMATION_GUARDRAILS } from '../src/transformation/service';

const browserMock = vi.hoisted(() => ({ runtime: { sendMessage: vi.fn() } }));
vi.mock('wxt/browser', () => ({ browser: browserMock }));

const base = {
  workId: '12345', chapterId: '1', sourceFingerprint: 'a'.repeat(64), instruction: 'Polish.',
  guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS, provider: 'NanoGPT', model: 'mimo',
  createdAt: '2026-07-22T12:00:00.000Z', rangeJobId: 'job', adherence: 'passed' as const
};
const first = { ...base, versionId: 'v1', versionNumber: 1, transformedHtml: '<p>First.</p>' };
const second = { ...base, versionId: 'v2', versionNumber: 2, parentVersionId: 'v1', transformedHtml: '<p>Second.</p>' };

describe('Version history', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-version-history-state') return {
        workId: '12345', workTitle: 'Example', currentChapterId: '1', sourceTabId: 7, locked: false,
        chapters: [{ chapterId: '1', ordinal: 1, title: 'One', fingerprint: 'a'.repeat(64) }],
        versions: [first, second], selections: [{ workId: '12345', chapterId: '1', versionId: 'v2' }]
      };
      return { ok: true };
    });
  });

  it('shows lineage metadata and selects exactly one chapter version', async () => {
    const wrapper = mount(App); await flushPromises();
    expect(wrapper.text()).toContain('AO3 work 12345 * Example * 1 chapter');
    expect(wrapper.text()).toContain('Based on V1');
    const radios = wrapper.findAll<HTMLInputElement>('input[type="radio"]');
    expect(radios.filter((radio) => radio.element.checked)).toHaveLength(1);
    await radios[1]!.setValue(true); await flushPromises();
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({ type: 'select-chapter-version', workId: '12345', chapterId: '1', versionId: 'v1', sourceTabId: 7 });
  });

  it('prepares iterative generation from a selected parent without starting a provider request', async () => {
    const wrapper = mount(App); await flushPromises();
    await wrapper.findAll('button').find((button) => button.text() === 'Generate from version')!.trigger('click');
    await flushPromises();
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({ type: 'generate-from-version', workId: '12345', chapterId: '1', versionId: 'v1', sourceTabId: 7 });
    expect(browserMock.runtime.sendMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'transform' }));
  });

  it('opens the shared export workspace', async () => {
    const wrapper = mount(App); await flushPromises();
    await wrapper.get('[data-testid="open-export-workspace"]').trigger('click');
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'open-export-workspace', workId: '12345', currentChapterId: '1', sourceTabId: 7
    });
  });
});
