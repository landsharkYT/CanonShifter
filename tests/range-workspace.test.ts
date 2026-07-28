import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../entrypoints/range/App.vue';
import { DEFAULT_TRANSFORMATION_GUARDRAILS } from '../src/transformation/service';

const browserMock = vi.hoisted(() => ({
  tabs: { sendMessage: vi.fn() },
  runtime: {
    sendMessage: vi.fn(),
    onMessage: { addListener: vi.fn(), removeListener: vi.fn() }
  }
}));
vi.mock('wxt/browser', () => ({ browser: browserMock }));

const chapters = [
  { chapterId: '1', ordinal: 1, title: 'One', sourceText: 'One.', modelText: 'One.', fingerprint: 'a'.repeat(64), imageCount: 0 },
  { chapterId: '2', ordinal: 2, title: 'Two', sourceText: 'Two.', modelText: 'Two.', fingerprint: 'b'.repeat(64), imageCount: 0 },
  { chapterId: '3', ordinal: 3, title: 'Three', sourceText: 'Three.', modelText: 'Three.', fingerprint: 'c'.repeat(64), imageCount: 0 }
];

describe('Range workspace', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    browserMock.tabs.sendMessage.mockResolvedValue({
      snapshot: { workId: '12345', workTitle: 'Example Work', acquiredAt: '2026-07-21T12:01:00.000Z', tagContext: { groups: [{ label: 'Relationships', values: ['Found Family', 'Alice/Bob'] }] }, chapters }, currentChapterId: '2'
    });
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-range-workspace-state') return {
        snapshot: { workId: '12345', workTitle: 'Example Work', acquiredAt: '2026-07-21T12:00:00.000Z', tagContext: { groups: [{ label: 'Relationships', values: ['Found Family', 'Alice/Bob'] }] }, chapters },
        currentChapterId: '2', sourceTabId: 7, results: [],
        provider: { baseUrl: 'https://nano-gpt.com/api/v1', model: 'mimo', contextLimit: 1_000_000, maxOutputTokens: 20_000 }
      };
      if (message.type === 'list-user-presets') return [];
      if (message.type === 'start-range-job') return {
        ok: true,
        job: {
          id: 'job', workId: '12345', snapshot: message.snapshot, startChapterId: message.startChapterId, endChapterId: message.endChapterId,
          instruction: message.instruction, verifyAdherence: true, contextBasis: 'current-reading', providerOrigin: 'https://nano-gpt.com', model: 'mimo',
          status: 'planning', phase: 'planning-context', chapterStates: Object.fromEntries(chapters.map((chapter) => [chapter.chapterId, { status: 'source' }])),
          createdAt: '2026-07-21T12:00:00.000Z', updatedAt: '2026-07-21T12:00:00.000Z'
        }
      };
      return undefined;
    });
  });

  it('defaults to the current chapter and sends an inclusive entire-work range when expanded', async () => {
    const wrapper = mount(App);
    await flushPromises();
    expect(wrapper.text()).toContain('AO3 work 12345 * Example Work * 3 chapters');
    expect(wrapper.text()).toContain('1 selected');
    expect(wrapper.get<HTMLInputElement>('[data-testid="include-tag-context"]').element.checked).toBe(false);
    expect(wrapper.text()).not.toContain('2 tags available');
    expect(wrapper.text()).not.toContain('The work’s tags will be sent to your AI provider along with the chapter.');
    expect(wrapper.get('[data-testid="tag-context-control"]').attributes('title')).toBe('2 tags available. The work’s tags will be sent to your AI provider along with the chapter.');

    const selects = wrapper.findAll('section[aria-labelledby="range-heading"] select');
    await selects[0]!.setValue('0');
    await selects[1]!.setValue('2');
    await wrapper.get('textarea').setValue('Polish every chapter.');
    await wrapper.get<HTMLInputElement>('[data-testid="include-tag-context"]').setValue(true);
    await wrapper.findAll<HTMLInputElement>('input[type="checkbox"]').at(-1)!.setValue(true);
    await wrapper.get<HTMLButtonElement>('.primary').trigger('click');
    await flushPromises();

    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({
      type: 'start-range-job', startChapterId: '1', endChapterId: '3', instruction: 'Polish every chapter.',
      verifyAdherence: true, contextBasis: 'current-reading', includeTagContext: true
    }));
    expect(browserMock.tabs.sendMessage).toHaveBeenCalledWith(7, { type: 'prepare-range-snapshot' });
  });

  it('improves the range instruction with optional complete selected-chapter context in a separate draft', async () => {
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-range-workspace-state') return {
        snapshot: { workId: '12345', workTitle: 'Example Work', acquiredAt: '2026-07-21T12:00:00.000Z', chapters },
        currentChapterId: '2', sourceTabId: 7, results: [], versions: [], selections: [],
        provider: { baseUrl: 'https://nano-gpt.com/api/v1', model: 'mimo', contextLimit: 1_000_000, maxOutputTokens: 20_000 }
      };
      if (message.type === 'list-user-presets') return [];
      if (message.type === 'get-preferences') return { aiChargeConfirmationSuppressed: true };
      if (message.type === 'start-instruction-improvement') return {
        ok: true,
        improvement: {
          workId: '12345',
          scopeId: 'range',
          status: 'active',
          snapshot: {
            instruction: 'Sharpen the dialogue.',
            guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS,
            targetContext: { targets: [{ chapterId: '2', baseFingerprint: `source:${chapters[1]!.fingerprint}` }] }
          },
          startedAt: 1,
          updatedAt: 1
        }
      };
      return undefined;
    });
    const wrapper = mount(App);
    await flushPromises();
    await wrapper.get('textarea').setValue('Sharpen the dialogue.');
    const context = wrapper.get<HTMLInputElement>('[data-testid="range-improvement-target-context"]');
    expect(context.element.checked).toBe(false);
    await context.setValue(true);
    await wrapper.get('[data-testid="range-improve-instruction"]').trigger('click');
    await flushPromises();

    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'start-instruction-improvement',
      workId: '12345',
      scopeId: 'range',
      instruction: 'Sharpen the dialogue.',
      guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS,
      targetContext: {
        targets: [{
          chapterId: '2',
          ordinal: 2,
          title: 'Two',
          baseText: 'Two.',
          baseFingerprint: `source:${chapters[1]!.fingerprint}`
        }]
      },
      replaceExisting: false
    });
    expect(context.element.checked).toBe(false);
  });

  it('previews and applies a retained Range proposal without changing its guardrails', async () => {
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-range-workspace-state') return {
        snapshot: { workId: '12345', workTitle: 'Example Work', acquiredAt: '2026-07-21T12:00:00.000Z', chapters },
        currentChapterId: '2', sourceTabId: 7, results: [], versions: [], selections: [],
        provider: { baseUrl: 'https://nano-gpt.com/api/v1', model: 'mimo', contextLimit: 1_000_000, maxOutputTokens: 20_000 }
      };
      if (message.type === 'list-user-presets') return [];
      if (message.type === 'get-instruction-improvement') return {
        workId: '12345',
        scopeId: 'range',
        status: 'completed',
        snapshot: { instruction: '', guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS },
        proposedInstruction: 'Make every exchange concise and distinct.',
        startedAt: 1,
        updatedAt: 2
      };
      if (message.type === 'apply-instruction-improvement') return { ok: true };
      return undefined;
    });

    const wrapper = mount(App);
    await flushPromises();
    expect(wrapper.get<HTMLTextAreaElement>('[data-testid="range-improved-instruction"]').element.value)
      .toBe('Make every exchange concise and distinct.');
    await wrapper.get('[data-testid="range-apply-improved-instruction"]').trigger('click');
    await flushPromises();

    expect(wrapper.findAll<HTMLTextAreaElement>('textarea')[0]!.element.value)
      .toBe('Make every exchange concise and distinct.');
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'apply-instruction-improvement',
      workId: '12345',
      scopeId: 'range',
      proposedInstruction: 'Make every exchange concise and distinct.',
      expectedProposalUpdatedAt: 2,
      expectedCurrentInstruction: '',
      expectedCurrentGuardrails: DEFAULT_TRANSFORMATION_GUARDRAILS,
      expectedCurrentTargetContext: undefined,
      staleConfirmed: false
    });
  });

  it('deletes a retained chapter explicitly without deleting sibling results', async () => {
    vi.stubGlobal('confirm', vi.fn(() => true));
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-range-workspace-state') return {
        snapshot: { workId: '12345', acquiredAt: '2026-07-21T12:00:00.000Z', chapters },
        currentChapterId: '2', sourceTabId: 7,
        results: [
          { workId: '12345', chapterId: '1', transformedHtml: '<p>One changed.</p>' },
          { workId: '12345', chapterId: '2', transformedHtml: '<p>Two changed.</p>' }
        ],
        provider: { baseUrl: 'https://nano-gpt.com/api/v1', model: 'mimo', contextLimit: 1_000_000, maxOutputTokens: 20_000 }
      };
      if (message.type === 'list-user-presets') return [];
      if (message.type === 'delete-chapter-results') return { ok: true };
      return undefined;
    });
    const wrapper = mount(App);
    await flushPromises();

    await wrapper.get('[data-testid="delete-chapter-1"]').trigger('click');
    await flushPromises();
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'delete-chapter-results', workId: '12345', chapterIds: ['1']
    });
    expect(wrapper.find('[data-testid="delete-chapter-1"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="delete-chapter-2"]').exists()).toBe(true);
  });

  it('shows Source, fresh Reading, and Stale chapter word-count rows', async () => {
    const countedChapters = [
      { ...chapters[0]!, sourceText: 'one two three', modelText: 'one two three' },
      { ...chapters[1]!, sourceText: 'one two three four', modelText: 'one two three four' },
      { ...chapters[2]!, sourceText: 'one two', modelText: 'one two' }
    ];
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-range-workspace-state') return {
        snapshot: { workId: '12345', acquiredAt: '2026-07-21T12:00:00.000Z', chapters: countedChapters },
        currentChapterId: '2', sourceTabId: 7,
        results: [
          { workId: '12345', chapterId: '2', sourceFingerprint: countedChapters[1]!.fingerprint, transformedHtml: '<p>one two three four five</p>' },
          { workId: '12345', chapterId: '3', sourceFingerprint: 'stale', transformedHtml: '<p>one two three</p>' }
        ],
        versions: [], selections: [],
        provider: { baseUrl: 'https://nano-gpt.com/api/v1', model: 'mimo', contextLimit: 1_000_000, maxOutputTokens: 20_000 }
      };
      if (message.type === 'list-user-presets') return [];
      return undefined;
    });

    const wrapper = mount(App);
    await flushPromises();

    expect(wrapper.get('[data-testid="chapter-word-count-1"]').text()).toContain('3');
    expect(wrapper.get('[data-testid="chapter-word-count-1"]').text()).toContain('Source');
    const fresh = wrapper.get('[data-testid="chapter-word-count-2"]');
    expect(fresh.text()).toContain('4');
    expect(fresh.text()).toContain('5');
    expect(fresh.text()).toContain('25% larger');
    expect(fresh.find('[data-direction="larger"]').exists()).toBe(true);
    const stale = wrapper.get('[data-testid="chapter-word-count-3"]');
    expect(stale.text()).toContain('Stale');
    expect(stale.text()).not.toContain('50% larger');

    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: unknown) => unknown) | undefined;
    await listener?.({
      type: 'range-job-updated',
      job: {
        id: 'old-job', workId: '12345', status: 'completed', phase: 'saving',
        chapterStates: { '3': { status: 'transformed', resultId: 'old-version' } }
      }
    });
    await flushPromises();
    expect(wrapper.get('[data-testid="chapter-word-count-3"] [data-column="status"]').text()).toBe('Stale');
  });

  it('updates a chapter word-count row when its Reading version is checkpointed', async () => {
    let checkpointed = false;
    const result = {
      workId: '12345', chapterId: '2', sourceFingerprint: chapters[1]!.fingerprint,
      transformedHtml: '<p>Two changed with more words.</p>', versionId: 'version-2'
    };
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-range-workspace-state') return {
        snapshot: { workId: '12345', acquiredAt: '2026-07-21T12:00:00.000Z', chapters },
        currentChapterId: '2', sourceTabId: 7, results: checkpointed ? [result] : [], versions: [], selections: [],
        provider: { baseUrl: 'https://nano-gpt.com/api/v1', model: 'mimo', contextLimit: 1_000_000, maxOutputTokens: 20_000 }
      };
      if (message.type === 'list-user-presets') return [];
      return undefined;
    });
    const wrapper = mount(App);
    await flushPromises();
    expect(wrapper.get('[data-testid="chapter-word-count-2"]').text()).not.toContain('Reading');

    checkpointed = true;
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: unknown) => unknown) | undefined;
    await listener?.({
      type: 'range-job-updated',
      job: {
        id: 'job', workId: '12345', status: 'active', phase: 'saving',
        chapterStates: { '1': { status: 'source' }, '2': { status: 'transformed', resultId: 'version-2' }, '3': { status: 'source' } }
      }
    });
    await flushPromises();

    expect(wrapper.get('[data-testid="chapter-word-count-2"] [data-column="reading"]').text()).toBe('5');
  });

  it('opens the shared export workspace', async () => {
    const wrapper = mount(App); await flushPromises();
    await wrapper.findAll('button').find((button) => button.text() === 'Export…')!.trigger('click');
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'open-export-workspace', workId: '12345', currentChapterId: '2', sourceTabId: 7
    });
  });

  it('shows per-submission Literotica details and blocks ranges across an unavailable part', async () => {
    const literoticaChapters = [
      { ...chapters[0]!, tagContext: { groups: [{ label: 'Category', values: ['Romance'] }] } },
      { ...chapters[1]!, availability: 'unavailable' as const, unavailableReason: 'The submission could not be acquired.' },
      { ...chapters[2]!, tagContext: { groups: [{ label: 'Category', values: ['Fantasy'] }] } }
    ];
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-range-workspace-state') return {
        snapshot: {
          sourceId: 'literotica',
          workId: 'literotica:series:9001',
          workTitle: 'Example Series',
          acquiredAt: '2026-07-21T12:00:00.000Z',
          chapters: literoticaChapters
        },
        currentChapterId: '1',
        sourceTabId: 19,
        results: [],
        versions: [],
        selections: [],
        provider: { baseUrl: 'https://nano-gpt.com/api/v1', model: 'mimo', contextLimit: 1_000_000, maxOutputTokens: 20_000 }
      };
      if (message.type === 'list-user-presets') return [];
      return undefined;
    });

    const wrapper = mount(App);
    await flushPromises();
    expect(wrapper.text()).toContain('Literotica Series literotica:series:9001');
    expect(wrapper.get('[data-testid="tag-context-control"]').attributes('title')).toContain('only its own Category, Tags, and Language');
    expect(wrapper.get('[data-testid="chapter-word-count-2"]').text()).toContain('Unavailable');
    expect(wrapper.get('[data-testid="chapter-word-count-2"] [data-column="source"]').text()).toBe('—');

    const selects = wrapper.findAll('section[aria-labelledby="range-heading"] select');
    await selects[1]!.setValue('2');
    expect(wrapper.get('[data-testid="continuity-gap"]').text()).toContain('Continuity restarts after this gap');
    expect(wrapper.get<HTMLButtonElement>('.actions .primary').element.disabled).toBe(true);
    expect(wrapper.text()).not.toContain('· Entire work');
  });
});
