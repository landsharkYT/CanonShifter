import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../entrypoints/popup/App.vue';
import { DEFAULT_TRANSFORMATION_GUARDRAILS } from '../src/transformation/service';

const browserMock = vi.hoisted(() => ({
  tabs: {
    query: vi.fn(),
    sendMessage: vi.fn(),
    reload: vi.fn()
  },
  permissions: { contains: vi.fn(), request: vi.fn() },
  runtime: { sendMessage: vi.fn() }
}));

vi.mock('wxt/browser', () => ({ browser: browserMock }));

const eligiblePage = {
  extraction: {
    status: 'eligible',
    workId: '12345',
    currentChapterId: 'work-12345',
    tagContext: { groups: [{ label: 'Relationships', values: ['Found Family'] }, { label: 'Characters', values: ['Alice'] }] },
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
  createdAt: '2026-07-20T00:00:00.000Z',
  enabled: true
};

describe('reader popup', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });

  it('retries page discovery while the AO3 content script starts', async () => {
    vi.useFakeTimers();
    browserMock.tabs.query.mockResolvedValue([{ id: 7, url: 'https://archiveofourown.org/works/12345' }]);
    browserMock.tabs.sendMessage
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(eligiblePage);
    browserMock.runtime.sendMessage.mockImplementation(async (message) => (
      message.type === 'get-source-access'
        ? { granted: true }
        : { paused: false, notesHidden: false }
    ));

    const wrapper = mount(App);
    await vi.advanceTimersByTimeAsync(1_000);
    await flushPromises();

    expect(browserMock.tabs.sendMessage).toHaveBeenCalledTimes(2);
    expect(wrapper.text()).toContain('Transformation instruction');
  });

  it('recovers the most recent supported reader when popup.html is opened in a separate window', async () => {
    browserMock.tabs.query.mockImplementation(async (query) => {
      if (query.active) return [{ id: 99, url: 'moz-extension://fixture/popup.html' }];
      if (query.currentWindow) return [{ id: 99, url: 'moz-extension://fixture/popup.html' }];
      return [
        { id: 19, url: 'https://www.literotica.com/s/synthetic-story', lastAccessed: 20 },
        { id: 7, url: 'https://archiveofourown.org/works/12345', lastAccessed: 10 }
      ];
    });
    browserMock.tabs.sendMessage.mockResolvedValue({
      ...eligiblePage,
      extraction: {
        ...eligiblePage.extraction,
        sourceId: 'literotica',
        pageFamilyId: 'literotica-current',
        workId: 'literotica:story:7001'
      }
    });
    browserMock.runtime.sendMessage.mockImplementation(async (message) => (
      message.type === 'get-source-access'
        ? { granted: true }
        : { paused: false, notesHidden: false }
    ));

    const wrapper = mount(App);
    await flushPromises();

    expect(wrapper.text()).toContain('Transformation instruction');
    expect(browserMock.tabs.sendMessage).toHaveBeenCalledWith(19, { type: 'page-info' });
  });

  it('recovers the originating reader while a CanonShifter Range tab is active', async () => {
    browserMock.tabs.query.mockImplementation(async (query) => {
      if (query.active) return [{ id: 99, url: 'moz-extension://fixture/range.html' }];
      if (query.currentWindow) return [
        { id: 99, url: 'moz-extension://fixture/range.html', lastAccessed: 30 },
        { id: 19, url: 'https://www.literotica.com/s/synthetic-story', lastAccessed: 20 }
      ];
      return [];
    });
    browserMock.tabs.sendMessage.mockResolvedValue({
      ...eligiblePage,
      extraction: {
        ...eligiblePage.extraction,
        sourceId: 'literotica',
        pageFamilyId: 'literotica-current',
        workId: 'literotica:story:7001'
      }
    });
    browserMock.runtime.sendMessage.mockImplementation(async (message) => (
      message.type === 'get-source-access'
        ? { granted: true }
        : { paused: false, notesHidden: false }
    ));

    const wrapper = mount(App);
    await flushPromises();

    expect(wrapper.text()).toContain('Transformation instruction');
    expect(browserMock.tabs.sendMessage).toHaveBeenCalledWith(19, { type: 'page-info' });
  });

  it('shows a retained range job instead of an unsupported-story message when its reader is detached', async () => {
    browserMock.tabs.query.mockResolvedValue([]);
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-range-workspace-state') return {
        snapshot: { workId: 'literotica:story:7001', acquiredAt: '2026-07-21T12:00:00.000Z', chapters: [] },
        currentChapterId: '7001',
        sourceTabId: 19,
        results: [],
        versions: [],
        selections: [],
        job: {
          id: 'job', workId: 'literotica:story:7001', status: 'paused', phase: 'transforming',
          chapterStates: { '7001': { status: 'failed', failureKind: 'provider-output-limit', error: 'Provider limit.' } }
        }
      };
      return undefined;
    });

    const wrapper = mount(App);
    await flushPromises();

    expect(wrapper.text()).toContain('paused');
    expect(wrapper.text()).toContain('story tab was closed');
    expect(wrapper.text()).not.toContain('Open a supported story');
    expect(wrapper.get('[data-testid="open-detached-range"]').text()).toBe('Open job');
  });

  it('finds a retained range job even when its Range workspace draft is missing', async () => {
    browserMock.tabs.query.mockResolvedValue([]);
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-range-workspace-state') return undefined;
      if (message.type === 'get-retained-range-job') return {
        id: 'orphaned-job', workId: 'literotica:story:7001', status: 'interrupted', phase: 'transforming',
        snapshot: {
          workId: 'literotica:story:7001', acquiredAt: '2026-07-21T12:00:00.000Z',
          chapters: [{ chapterId: '7001', ordinal: 1, title: 'Story', sourceText: 'Text.', modelText: '<p>Text.</p>', fingerprint: 'f'.repeat(64), imageCount: 0 }]
        },
        startChapterId: '7001', endChapterId: '7001', instruction: 'Expand.',
        verifyAdherence: false, contextBasis: 'current-reading', providerOrigin: 'https://provider.example', model: 'model',
        chapterStates: { '7001': { status: 'generating' } },
        accumulatedChargeUsd: 0, createdAt: '2026-07-21T12:00:00.000Z', updatedAt: '2026-07-21T12:05:00.000Z'
      };
      return undefined;
    });

    const wrapper = mount(App);
    await flushPromises();

    expect(wrapper.text()).toContain('interrupted');
    expect(wrapper.text()).toContain('story tab was closed');
    await wrapper.get('[data-testid="open-detached-range"]').trigger('click');
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'reopen-range-workspace',
      workId: 'literotica:story:7001'
    });
  });

  it('shows determinate complete-submission progress until the Literotica reader is ready', async () => {
    vi.useFakeTimers();
    browserMock.tabs.query.mockResolvedValue([{ id: 19, url: 'https://www.literotica.com/s/synthetic-story' }]);
    let pageQueries = 0;
    browserMock.tabs.sendMessage.mockImplementation(async (_tabId, message) => {
      if (message.type !== 'page-info') return undefined;
      pageQueries += 1;
      if (pageQueries < 3) return {
        extraction: { status: 'ineligible', reason: 'acquiring-complete-submission' },
        state: 'Source',
        acquisition: { completed: pageQueries === 1 ? 1 : 3, total: 4, chapterOrdinal: 1 }
      };
      return {
        ...eligiblePage,
        extraction: {
          ...eligiblePage.extraction,
          sourceId: 'literotica',
          pageFamilyId: 'literotica-current',
          workId: 'literotica:story:7001'
        }
      };
    });
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-source-access') return { granted: true };
      if (message.type === 'get-preferences') return { paused: false, notesHidden: false };
      if (message.type === 'get-instruction-draft') return { instruction: '' };
      if (message.type === 'list-user-presets') return [];
      return undefined;
    });

    const wrapper = mount(App);
    await flushPromises();

    expect(wrapper.get<HTMLProgressElement>('[data-testid="reader-acquisition-progress"]').element.value).toBe(1);
    expect(wrapper.text()).toContain('1 of 4 pages');
    expect(wrapper.text()).not.toContain('Open a supported story');
    expect(wrapper.find('[data-testid="cancel-reader-acquisition"]').exists()).toBe(true);

    await vi.advanceTimersByTimeAsync(250);
    await flushPromises();
    expect(wrapper.get<HTMLProgressElement>('[data-testid="reader-acquisition-progress"]').element.value).toBe(3);
    expect(wrapper.text()).toContain('3 of 4 pages');

    await vi.advanceTimersByTimeAsync(250);
    await flushPromises();
    expect(wrapper.find('[data-testid="reader-acquisition-progress"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('Transformation instruction');
  });

  it('leaves popup width to Firefox instead of imposing a monitor-dependent fixed size', async () => {
    browserMock.tabs.query.mockResolvedValue([{ id: 7, url: 'https://archiveofourown.org/works/12345' }]);
    browserMock.tabs.sendMessage.mockResolvedValue(eligiblePage);
    browserMock.runtime.sendMessage.mockResolvedValue({ paused: false, notesHidden: false });

    const wrapper = mount(App);
    await flushPromises();

    expect(wrapper.element.style.width).toBe('');
    expect(document.body.style.width).toBe('');
    expect(wrapper.get('[data-testid="popup-width-anchor"]').text())
      .toBe('Estimated input: 00,000 tokens · Reserved output: 00,000 tokens.');
  });

  it('shows a terminal failure instead of a stale Generating page state and refreshes the page', async () => {
    vi.useFakeTimers();
    browserMock.tabs.query.mockResolvedValue([{ id: 7, url: 'https://archiveofourown.org/works/12345' }]);
    browserMock.tabs.sendMessage
      .mockResolvedValueOnce({ ...eligiblePage, state: 'Generating', displayHtml: '<p>Partial.</p>' })
      .mockResolvedValue({ ...eligiblePage, state: 'Source' });
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-generation-session') {
        return {
          session: {
            id: 'failed-session', tabId: 7, workId: '12345', instruction: 'Expand it.', phase: 'writing',
            status: 'failed', startedAt: 100, updatedAt: 200, characterCount: 20,
            error: 'The provider returned an incomplete result.'
          }
        };
      }
      if (message.type === 'get-instruction-draft') return { instruction: '' };
      if (message.type === 'list-user-presets') return [];
      if (message.type === 'get-preferences') return { paused: false, notesHidden: false };
      return undefined;
    });

    const wrapper = mount(App);
    await flushPromises();

    expect(wrapper.text()).toContain('Failed');
    expect(wrapper.text()).not.toMatch(/\bGenerating\b/u);
    expect(wrapper.text()).toContain('incomplete result');
    expect(wrapper.get<HTMLTextAreaElement>('#instruction').element.value).toBe('Expand it.');
    expect(browserMock.tabs.sendMessage).toHaveBeenCalledTimes(2);
  });

  it('opens the export workspace for every eligible work', async () => {
    browserMock.tabs.query.mockResolvedValue([{ id: 7, url: 'https://archiveofourown.org/works/12345' }]);
    browserMock.tabs.sendMessage.mockResolvedValue(eligiblePage);
    browserMock.runtime.sendMessage.mockResolvedValue({ paused: false, notesHidden: false });
    const wrapper = mount(App); await flushPromises();
    await wrapper.get('[data-testid="open-export-workspace"]').trigger('click');
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'open-export-workspace', workId: '12345', currentChapterId: 'work-12345', sourceTabId: 7
    });
  });

  it('confirms a charged Instruction improvement, previews it, and applies it without changing guardrails', async () => {
    vi.useFakeTimers();
    browserMock.tabs.query.mockResolvedValue([{ id: 7, url: 'https://archiveofourown.org/works/12345' }]);
    browserMock.tabs.sendMessage.mockResolvedValue(eligiblePage);
    let improvementStarted = false;
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-preferences') {
        return { paused: false, notesHidden: false, aiChargeConfirmationSuppressed: false };
      }
      if (message.type === 'get-instruction-draft') return { instruction: 'Make the dialogue sharper.' };
      if (message.type === 'list-user-presets') return [];
      if (message.type === 'refresh-provider-model') return {
        available: true,
        pricingKnown: true,
        provider: {
          baseUrl: 'https://provider.example/v1', model: 'model', contextLimit: 8000, maxOutputTokens: 4096,
          pricing: {
            currency: 'USD', unit: 'per_million_tokens', inputPerMillion: 1, outputPerMillion: 2,
            retrievedAt: '2026-07-20T00:00:00.000Z'
          }
        }
      };
      if (message.type === 'start-instruction-improvement') {
        improvementStarted = true;
        return {
          ok: true,
          improvement: {
            workId: '12345', scopeId: 'quick:7', status: 'active', snapshot: {
              instruction: 'Make the dialogue sharper.', guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS
            }, startedAt: 1, updatedAt: 1
          }
        };
      }
      if (message.type === 'get-instruction-improvement' && improvementStarted) return {
        workId: '12345', scopeId: 'quick:7', status: 'completed', snapshot: {
          instruction: 'Make the dialogue sharper.', guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS
        },
        proposedInstruction: 'Sharpen the dialogue while preserving each exchange’s meaning.',
        startedAt: 1, updatedAt: 2
      };
      if (message.type === 'update-instruction-improvement') return {
        workId: '12345', scopeId: 'quick:7', status: 'completed', snapshot: {
          instruction: 'Make the dialogue sharper.', guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS
        },
        proposedInstruction: message.proposedInstruction,
        startedAt: 1, updatedAt: 3
      };
      if (message.type === 'apply-instruction-improvement') return { ok: true };
      return undefined;
    });

    const wrapper = mount(App);
    await flushPromises();
    await wrapper.get('[data-testid="improve-instruction"]').trigger('click');
    expect(wrapper.get('[data-testid="improvement-charge-dialog"]').text()).toContain('Estimated cost: up to');
    await wrapper.get('[data-testid="suppress-improvement-charge"]').setValue(true);
    await wrapper.get('[data-testid="confirm-improvement"]').trigger('click');
    await flushPromises();

    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'set-ai-charge-confirmation-suppressed', suppressed: true
    });
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'start-instruction-improvement',
      workId: '12345',
      scopeId: 'quick:7',
      instruction: 'Make the dialogue sharper.',
      guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS,
      replaceExisting: false
    });

    await vi.advanceTimersByTimeAsync(500);
    await flushPromises();
    const proposal = wrapper.get<HTMLTextAreaElement>('[data-testid="improved-instruction"]');
    expect(proposal.element.value).toContain('Sharpen the dialogue');
    await proposal.setValue('Sharpen every exchange without changing its meaning.');
    await vi.advanceTimersByTimeAsync(300);
    await flushPromises();
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'update-instruction-improvement',
      workId: '12345',
      scopeId: 'quick:7',
      proposedInstruction: 'Sharpen every exchange without changing its meaning.',
      expectedUpdatedAt: 2
    });
    await wrapper.get('[data-testid="apply-improved-instruction"]').trigger('click');
    await flushPromises();

    expect(wrapper.get<HTMLTextAreaElement>('#instruction').element.value).toBe('Sharpen every exchange without changing its meaning.');
    expect(wrapper.get<HTMLButtonElement>('[data-testid="generate"]').element.disabled).toBe(false);
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'apply-instruction-improvement',
      tabId: 7,
      workId: '12345',
      scopeId: 'quick:7',
      proposedInstruction: 'Sharpen every exchange without changing its meaning.',
      expectedProposalUpdatedAt: 3,
      expectedCurrentInstruction: 'Make the dialogue sharper.',
      expectedCurrentGuardrails: DEFAULT_TRANSFORMATION_GUARDRAILS,
      expectedCurrentTargetContext: undefined,
      staleConfirmed: false
    });
  });

  it('optionally sends the complete current transformation base as Target context and resets the choice', async () => {
    browserMock.tabs.query.mockResolvedValue([{ id: 7, url: 'https://archiveofourown.org/works/12345' }]);
    browserMock.tabs.sendMessage.mockResolvedValue(eligiblePage);
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-preferences') {
        return { paused: false, notesHidden: false, aiChargeConfirmationSuppressed: true };
      }
      if (message.type === 'get-instruction-draft') return { instruction: 'Make the dialogue sharper.' };
      if (message.type === 'list-user-presets') return [];
      if (message.type === 'refresh-provider-model') return {
        available: true,
        pricingKnown: false,
        provider: { baseUrl: 'https://provider.example/v1', model: 'model', contextLimit: 8000, maxOutputTokens: 4096 }
      };
      if (message.type === 'start-instruction-improvement') return {
        ok: true,
        improvement: {
          workId: '12345', scopeId: 'quick:7', status: 'active',
          snapshot: {
            instruction: 'Make the dialogue sharper.',
            guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS,
            targetContext: { targets: [{ chapterId: 'work-12345', baseFingerprint: `source:${'a'.repeat(64)}` }] }
          },
          startedAt: 1,
          updatedAt: 1
        }
      };
      return undefined;
    });

    const wrapper = mount(App);
    await flushPromises();
    const group = wrapper.get('[data-testid="prompt-improvement-controls"]');
    expect(group.text()).toContain('AI prompt improvement');
    expect(group.find('[data-testid="improvement-target-context"]').exists()).toBe(true);
    expect(group.find('[data-testid="improve-instruction"]').exists()).toBe(true);
    expect(group.get('legend').attributes('title')).toContain('separate AI request');
    expect(group.get('[data-testid="improvement-target-context"]').element.closest('label')?.getAttribute('title')).toContain('current chapter');
    expect(group.get('[data-testid="improve-instruction"]').element.parentElement?.getAttribute('title')).toContain('only when the box above is checked');
    const context = wrapper.get<HTMLInputElement>('[data-testid="improvement-target-context"]');
    expect(context.element.checked).toBe(false);
    await context.setValue(true);
    await wrapper.get('[data-testid="improve-instruction"]').trigger('click');
    await flushPromises();

    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'start-instruction-improvement',
      workId: '12345',
      scopeId: 'quick:7',
      instruction: 'Make the dialogue sharper.',
      guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS,
      targetContext: {
        targets: [{
          chapterId: 'work-12345',
          ordinal: 1,
          title: 'Chapter 1',
          baseText: 'Story text.',
          baseFingerprint: `source:${'a'.repeat(64)}`
        }]
      },
      replaceExisting: false
    });
    expect(context.element.checked).toBe(false);
  });

  it('disables Instruction improvement while another provider operation is active', async () => {
    browserMock.tabs.query.mockResolvedValue([{ id: 7, url: 'https://archiveofourown.org/works/12345' }]);
    browserMock.tabs.sendMessage.mockResolvedValue(eligiblePage);
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-source-access') return { granted: true };
      if (message.type === 'get-preferences') return { paused: false, notesHidden: false };
      if (message.type === 'get-instruction-draft') return { instruction: 'Improve this.' };
      if (message.type === 'list-user-presets') return [];
      if (message.type === 'get-provider-operation-status') return { busy: true };
      if (message.type === 'refresh-provider-model') return {
        available: true,
        pricingKnown: false,
        provider: { baseUrl: 'https://provider.example/v1', model: 'model', contextLimit: 8000 }
      };
      return undefined;
    });

    const wrapper = mount(App);
    await flushPromises();

    expect(wrapper.get<HTMLButtonElement>('[data-testid="improve-instruction"]').element.disabled).toBe(true);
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
    await vi.advanceTimersByTimeAsync(1_000);
    await flushPromises();

    const reload = wrapper.get('[data-testid="reload-ao3"]');
    await reload.trigger('click');
    await vi.advanceTimersByTimeAsync(1_000);
    await flushPromises();

    expect(browserMock.tabs.reload).toHaveBeenCalledWith(7);
    expect(wrapper.text()).toContain('Transformation instruction');
    expect(wrapper.find('[data-testid="reload-ao3"]').exists()).toBe(false);
  });

  it('enables FanFiction.net only after the reader explicitly grants Source access', async () => {
    vi.useFakeTimers();
    const ffnPage = {
      ...eligiblePage,
      extraction: {
        ...eligiblePage.extraction,
        sourceId: 'fanfiction-net',
        nativeWorkId: '9001',
        workId: 'fanfiction-net:9001',
        currentChapterId: '2',
        tagContext: { groups: [{ label: 'Rating', values: ['T'] }, { label: 'Genres', values: ['Adventure'] }] }
      }
    };
    let enabled = false;
    browserMock.permissions.contains.mockResolvedValue(false);
    browserMock.permissions.request.mockResolvedValue(true);
    browserMock.tabs.query.mockResolvedValue([{ id: 17, url: 'https://www.fanfiction.net/s/9001/2/Synthetic-Story' }]);
    browserMock.tabs.sendMessage.mockImplementation(async () => {
      if (!enabled) throw new Error('Could not establish connection');
      return ffnPage;
    });
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-source-access') return { granted: false };
      if (message.type === 'enable-source-access') { enabled = true; return { granted: true }; }
      if (message.type === 'get-preferences') return { paused: false, notesHidden: false };
      if (message.type === 'get-instruction-draft') return { instruction: '' };
      return undefined;
    });

    const wrapper = mount(App);
    await vi.advanceTimersByTimeAsync(1_000);
    await flushPromises();
    await wrapper.get('[data-testid="enable-fanfiction-net"]').trigger('click');
    await flushPromises();

    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'enable-source-access',
      sourceId: 'fanfiction-net',
      pageFamilyId: 'fanfiction-net-desktop',
      tabId: 17
    });
    expect(browserMock.permissions.request).toHaveBeenCalledWith({ origins: ['https://www.fanfiction.net/*'] });
    expect(browserMock.permissions.contains).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('Transformation instruction');
    expect(wrapper.get('[data-testid="tag-context-control"]').text()).toContain('Include story details in context');
  });

  it('offers a separate mobile permission action on m.fanfiction.net', async () => {
    vi.useFakeTimers();
    let enabled = false;
    browserMock.permissions.request.mockResolvedValue(true);
    browserMock.tabs.query.mockResolvedValue([{ id: 18, url: 'https://m.fanfiction.net/s/9001/2/Synthetic-Story' }]);
    browserMock.tabs.sendMessage.mockImplementation(async () => {
      if (!enabled) throw new Error('Could not establish connection');
      return {
        ...eligiblePage,
        extraction: {
          ...eligiblePage.extraction,
          sourceId: 'fanfiction-net',
          pageFamilyId: 'fanfiction-net-mobile',
          nativeWorkId: '9001',
          workId: 'fanfiction-net:9001',
          currentChapterId: '2'
        }
      };
    });
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-source-access') return { granted: false };
      if (message.type === 'enable-source-access') { enabled = true; return { granted: true, enabled: true }; }
      if (message.type === 'get-preferences') return { paused: false, notesHidden: false };
      if (message.type === 'get-instruction-draft') return { instruction: '' };
      return undefined;
    });

    const wrapper = mount(App);
    await vi.advanceTimersByTimeAsync(1_000);
    await flushPromises();
    expect(wrapper.get('[data-testid="enable-fanfiction-net-mobile"]').text()).toBe('Enable m.fanfiction.net');

    await wrapper.get('[data-testid="enable-fanfiction-net-mobile"]').trigger('click');
    await flushPromises();

    expect(browserMock.permissions.request).toHaveBeenCalledWith({ origins: ['https://m.fanfiction.net/*'] });
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'enable-source-access',
      sourceId: 'fanfiction-net',
      pageFamilyId: 'fanfiction-net-mobile',
      tabId: 18
    });
  });

  it('enables both Literotica readers from one explicit story-page action', async () => {
    vi.useFakeTimers();
    let enabled = false;
    browserMock.permissions.request.mockResolvedValue(true);
    browserMock.tabs.query.mockResolvedValue([{ id: 19, url: 'https://www.literotica.com/s/synthetic-story' }]);
    browserMock.tabs.sendMessage.mockImplementation(async () => {
      if (!enabled) throw new Error('Could not establish connection');
      return {
        ...eligiblePage,
        extraction: {
          ...eligiblePage.extraction,
          sourceId: 'literotica',
          pageFamilyId: 'literotica-current',
          nativeWorkId: 'story:7001',
          workId: 'literotica:story:7001',
          currentChapterId: '7001'
        }
      };
    });
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-source-access') return { granted: false };
      if (message.type === 'enable-source-access') { enabled = true; return { granted: true, enabled: true }; }
      if (message.type === 'get-preferences') return { paused: false, notesHidden: false };
      if (message.type === 'get-instruction-draft') return { instruction: '' };
      return undefined;
    });

    const wrapper = mount(App);
    await vi.advanceTimersByTimeAsync(1_000);
    await flushPromises();
    await wrapper.get('[data-testid="enable-literotica"]').trigger('click');
    await flushPromises();

    expect(browserMock.permissions.request).toHaveBeenCalledWith({
      origins: ['https://www.literotica.com/*', 'https://classic.literotica.com/*']
    });
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'enable-source-access',
      sourceId: 'literotica',
      tabId: 19
    });
    expect(wrapper.get('[data-testid="tag-context-control"]').text()).toContain('Include story details in context');
    expect(wrapper.get('[data-testid="word-count-summary"]').attributes('title')).toContain('complete submission');
  });

  it('shows guidance without transformation controls on Literotica catalog pages', async () => {
    vi.useFakeTimers();
    browserMock.tabs.query.mockResolvedValue([{ id: 20, url: 'https://www.literotica.com/c/fiction' }]);
    browserMock.tabs.sendMessage.mockRejectedValue(new Error('Could not establish connection'));

    const wrapper = mount(App);
    await vi.advanceTimersByTimeAsync(1_000);
    await flushPromises();

    expect(wrapper.text()).toContain('Catalog, category, author, and series-list pages');
    expect(wrapper.text()).not.toContain('Transformation instruction');
    expect(wrapper.find('[data-testid="enable-literotica"]').exists()).toBe(false);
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
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'set-page-presentation', tabId: 7, workId: '12345', presentation: 'Source'
    });

    await toggle.setValue(false);
    await flushPromises();
    expect(toggle.element.checked).toBe(false);
  });

  it('shows Source and visible Reading word counts only when transformed text is visible', async () => {
    const fingerprint = 'b'.repeat(64);
    const transformedPage = {
      ...eligiblePage,
      visibleChapterId: '2',
      state: 'Generating',
      visibleChapterState: 'Transformed',
      generatingChapterIds: ['1'],
      presentation: 'Transformed',
      extraction: {
        ...eligiblePage.extraction,
        currentChapterId: '1',
        chapters: [
          { chapterId: '1', ordinal: 1, title: 'One', sourceText: 'first chapter', modelText: 'first chapter', fingerprint: 'a'.repeat(64), notes: [], segments: [] },
          { chapterId: '2', ordinal: 2, title: 'Two', sourceText: 'one two three four', modelText: 'one two three four', fingerprint, notes: [], segments: [] }
        ]
      },
      chapterResults: [{
        workId: '12345', chapterId: '2', sourceFingerprint: fingerprint,
        transformedHtml: '<p>one two three four five</p>'
      }]
    };
    browserMock.tabs.query.mockResolvedValue([{ id: 7, url: 'https://archiveofourown.org/works/12345' }]);
    browserMock.tabs.sendMessage.mockResolvedValue(transformedPage);
    browserMock.runtime.sendMessage.mockResolvedValue({ paused: false, notesHidden: false });

    const transformed = mount(App);
    await flushPromises();
    const summary = transformed.get('[data-testid="word-count-summary"]');
    expect(summary.text()).toContain('Source 4 words');
    expect(summary.text()).toContain('Reading 5 words');
    expect(summary.text()).toContain('25% larger');
    expect(summary.find('[data-direction="larger"]').exists()).toBe(true);
    transformed.unmount();

    browserMock.tabs.sendMessage.mockResolvedValue({
      ...transformedPage,
      state: 'Unsaved',
      visibleChapterState: 'Unsaved',
      displayHtml: '<p>one two three four five six</p>',
      extraction: { ...transformedPage.extraction, currentChapterId: '2' }
    });
    const unsaved = mount(App);
    await flushPromises();
    expect(unsaved.get('[data-testid="word-count-summary"]').text()).toContain('Reading 6 words');
    unsaved.unmount();

    browserMock.tabs.sendMessage.mockResolvedValue({ ...transformedPage, state: 'Source', visibleChapterState: 'Source', presentation: 'Source' });
    const source = mount(App);
    await flushPromises();
    expect(source.get('[data-testid="word-count-summary"]').text()).toBe('Source 4 words');
    source.unmount();
  });

  it('shows the same word-count summary for a FanFiction.net chapter', async () => {
    const fingerprint = 'f'.repeat(64);
    browserMock.tabs.query.mockResolvedValue([{ id: 17, url: 'https://www.fanfiction.net/s/9001/2/Synthetic-Story' }]);
    browserMock.tabs.sendMessage.mockResolvedValue({
      ...eligiblePage,
      visibleChapterId: '2',
      visibleChapterState: 'Transformed',
      state: 'Transformed',
      presentation: 'Transformed',
      extraction: {
        ...eligiblePage.extraction,
        sourceId: 'fanfiction-net',
        workId: 'fanfiction-net:9001',
        currentChapterId: '2',
        sourceText: 'one two',
        modelText: 'one two',
        fingerprint,
        chapters: [{ chapterId: '2', ordinal: 2, title: 'Chapter 2', sourceText: 'one two', modelText: 'one two', fingerprint, notes: [], segments: [] }]
      },
      chapterResults: [{ workId: 'fanfiction-net:9001', chapterId: '2', sourceFingerprint: fingerprint, transformedHtml: '<p>one two three</p>' }]
    });
    browserMock.runtime.sendMessage.mockResolvedValue({ paused: false, notesHidden: false });

    const wrapper = mount(App);
    await flushPromises();
    expect(wrapper.get('[data-testid="word-count-summary"]').text()).toContain('Reading 3 words');
    expect(wrapper.get('[data-testid="word-count-summary"]').text()).toContain('50% larger');
    wrapper.unmount();
  });

  it('changes automatic application separately from page presentation', async () => {
    browserMock.tabs.query.mockResolvedValue([{ id: 7, url: 'https://archiveofourown.org/works/12345' }]);
    browserMock.tabs.sendMessage.mockResolvedValue({ ...eligiblePage, state: 'Source', saved: savedTransformation });
    browserMock.runtime.sendMessage.mockResolvedValue({ paused: false, notesHidden: false });

    const wrapper = mount(App);
    await flushPromises();
    await wrapper.get<HTMLInputElement>('[data-testid="transformation-enabled"]').setValue(false);

    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'set-transformation-enabled', tabId: 7, workId: '12345', enabled: false
    });
  });

  it('exposes work controls when only chapter-scoped range results are saved', async () => {
    browserMock.tabs.query.mockResolvedValue([{ id: 7, url: 'https://archiveofourown.org/works/12345' }]);
    browserMock.tabs.sendMessage.mockResolvedValue({
      ...eligiblePage,
      state: 'Transformed',
      chapterResultsEnabled: true,
      chapterResults: [{ workId: '12345', chapterId: '1', transformedHtml: '<p>Changed.</p>' }]
    });
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-preferences') return { paused: false, notesHidden: false };
      if (message.type === 'get-instruction-draft') return { instruction: '' };
      if (message.type === 'refresh-provider-model') return { available: true, pricingKnown: false };
      return { ok: true };
    });

    const wrapper = mount(App);
    await flushPromises();

    expect(wrapper.get<HTMLInputElement>('[data-testid="show-source"]').element.disabled).toBe(false);
    expect(wrapper.get<HTMLInputElement>('[data-testid="transformation-enabled"]').element.checked).toBe(true);
    expect(wrapper.text()).toContain('Delete saved transformation');
  });

  it('shows a resumable range-job summary and locks quick generation', async () => {
    browserMock.tabs.query.mockResolvedValue([{ id: 7, url: 'https://archiveofourown.org/works/12345' }]);
    browserMock.tabs.sendMessage.mockResolvedValue(eligiblePage);
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-preferences') return { paused: false, notesHidden: false };
      if (message.type === 'get-instruction-draft') return { instruction: 'Polish it.' };
      if (message.type === 'get-range-job') return {
        id: 'range-1', workId: '12345', status: 'paused', chapterStates: {
          '1': { status: 'transformed' }, '2': { status: 'source' }
        }
      };
      if (message.type === 'refresh-provider-model') return {
        available: true, pricingKnown: false,
        provider: { baseUrl: 'https://provider.example/v1', model: 'model', contextLimit: 100_000 }
      };
      return undefined;
    });

    const wrapper = mount(App);
    await flushPromises();

    expect(wrapper.get('[data-testid="open-active-range"]').text()).toBe('Open job');
    expect(wrapper.text()).toContain('paused · 1 transformed · 0 skipped · 1 remaining');
    expect(wrapper.get<HTMLButtonElement>('.primary').element.disabled).toBe(true);

    browserMock.runtime.sendMessage.mockClear();
    browserMock.tabs.sendMessage.mockClear();
    await wrapper.get('[data-testid="open-active-range"]').trigger('click');
    await flushPromises();
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'reopen-range-workspace',
      workId: '12345'
    });
    expect(browserMock.tabs.sendMessage).not.toHaveBeenCalledWith(7, { type: 'prepare-range-snapshot' });
  });

  it('offers transformation presets from a separate menu and applies them as editable instructions', async () => {
    browserMock.tabs.query.mockResolvedValue([{ id: 7, url: 'https://archiveofourown.org/works/12345' }]);
    browserMock.tabs.sendMessage.mockResolvedValue(eligiblePage);
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-preferences') return { paused: false, notesHidden: false };
      if (message.type === 'get-generation-session') return undefined;
      if (message.type === 'get-instruction-draft') return { instruction: '' };
      if (message.type === 'refresh-provider-model') return { available: true, pricingKnown: false };
      if (message.type === 'list-user-presets') return [{
        id: 'my-cleanup', name: 'My cleanup', instruction: 'Clean this up.', revision: 1,
        guardrails: { length: { aiChoice: false, minPercent: 90, maxPercent: 110 }, dialogue: 'verbatim', strict: true }
      }];
      return undefined;
    });

    const wrapper = mount(App);
    await flushPromises();

    const menu = wrapper.get<HTMLSelectElement>('[data-testid="transformation-preset"]');
    const labels = menu.findAll('option').map((option) => option.text());
    expect(labels).toEqual([
      'Custom',
      'Remove author intrusions',
      'Soften selected content',
      'Character × Reader adapter',
      'Epithet eradicator',
      'Wall of text breaker',
      'Tense synchronizer',
      'Low-stakes pacing balancer',
      'Sensory dilation',
      'Strengthen a tag',
      'Add a tag',
      'Remove a tag',
      'My cleanup'
    ]);
    expect(menu.findAll('optgroup').map((group) => group.attributes('label'))).toEqual(['Built-in', 'Yours']);

    await menu.setValue('builtin:character-reader');
    const instruction = wrapper.get<HTMLTextAreaElement>('#instruction').element.value;
    expect(instruction).toContain('John');
    expect(instruction).toContain('he/him');
    expect(instruction).not.toContain('{{text}}');
    expect(wrapper.get<HTMLInputElement>('[data-testid="ai-length-choice"]').element.checked).toBe(false);
    expect(wrapper.get<HTMLInputElement>('[data-testid="min-length-percent"]').element.value).toBe('90');
    expect(wrapper.get<HTMLInputElement>('[data-testid="max-length-percent"]').element.value).toBe('110');
    expect(wrapper.get<HTMLSelectElement>('[data-testid="dialogue-guardrail"]').element.value).toBe('preserve-meaning');

    await menu.setValue('builtin:low-stakes-pacing-balancer');
    expect(wrapper.get<HTMLInputElement>('[data-testid="min-length-percent"]').element.value).toBe('60');
    expect(wrapper.get<HTMLInputElement>('[data-testid="max-length-percent"]').element.value).toBe('100');
    expect(wrapper.get<HTMLInputElement>('[data-testid="ai-length-choice"]').element.checked).toBe(true);
    expect(wrapper.get<HTMLSelectElement>('[data-testid="dialogue-guardrail"]').element.value).toBe('verbatim');
    expect(wrapper.get<HTMLInputElement>('[data-testid="strict-guardrail"]').element.checked).toBe(true);

    await menu.setValue('builtin:sensory-dilation');
    const minLength = wrapper.get<HTMLInputElement>('[data-testid="min-length-percent"]');
    const maxLength = wrapper.get<HTMLInputElement>('[data-testid="max-length-percent"]');
    expect(minLength.element.value).toBe('110');
    expect(maxLength.element.value).toBe('175');
    await minLength.setValue(125);
    await maxLength.setValue(175);
    expect(minLength.element.value).toBe('125');
    expect(maxLength.element.value).toBe('175');
    await wrapper.get<HTMLInputElement>('[data-testid="ai-length-choice"]').setValue(true);
    expect(minLength.element.disabled).toBe(true);
    expect(maxLength.element.disabled).toBe(true);

    expect(wrapper.text()).toContain('Modified');
    expect(wrapper.find('[data-testid="update-preset"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="save-as-preset"]').exists()).toBe(true);
  });

  it('shows supported Tag context, restores the explicit draft choice, and sends it with the request', async () => {
    browserMock.tabs.query.mockResolvedValue([{ id: 7, url: 'https://archiveofourown.org/works/12345' }]);
    browserMock.tabs.sendMessage.mockResolvedValue(eligiblePage);
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-preferences') return { paused: false, notesHidden: false };
      if (message.type === 'get-instruction-draft') return { instruction: 'Polish.', includeTagContext: true };
      if (message.type === 'list-user-presets') return [];
      if (message.type === 'refresh-provider-model') return { available: true, pricingKnown: false, provider: { baseUrl: 'https://provider.example/v1', model: 'model', contextLimit: 100_000 } };
      if (message.type === 'transform') return { ok: true, session: { id: 's', tabId: 7, workId: '12345', instruction: 'Polish.', phase: 'sending', status: 'active', startedAt: 1, updatedAt: 1, characterCount: 0, includeTagContext: true } };
      return undefined;
    });
    const wrapper = mount(App); await flushPromises();
    const checkbox = wrapper.get<HTMLInputElement>('[data-testid="include-tag-context"]');
    expect(checkbox.element.checked).toBe(true);
    expect(checkbox.element.disabled).toBe(false);
    expect(wrapper.text()).not.toContain('2 tags included');
    expect(wrapper.text()).not.toContain('The work’s tags will be sent to your AI provider along with the chapter.');
    expect(wrapper.get('[data-testid="tag-context-control"]').attributes('title')).toBe('2 tags included. The work’s tags will be sent to your AI provider along with the chapter.');
    await wrapper.get('.primary').trigger('click'); await flushPromises();
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'transform', includeTagContext: true }));
  });

  it('disables Tag context with distinct unsupported and empty-work explanations', async () => {
    browserMock.tabs.query.mockResolvedValue([{ id: 7, url: 'https://example.test/works/12345' }]);
    browserMock.runtime.sendMessage.mockImplementation(async (message) => message.type === 'get-preferences' ? { paused: false, notesHidden: false } : message.type === 'get-instruction-draft' ? { instruction: '' } : undefined);
    browserMock.tabs.sendMessage.mockResolvedValue({ ...eligiblePage, extraction: { ...eligiblePage.extraction, tagContext: undefined } });
    const unsupported = mount(App); await flushPromises();
    expect(unsupported.get('[data-testid="tag-context-control"]').attributes('title')).toBe('This site does not provide supported tags for transformation context.');
    unsupported.unmount();

    browserMock.tabs.sendMessage.mockResolvedValue({ ...eligiblePage, extraction: { ...eligiblePage.extraction, tagContext: { groups: [] } } });
    const empty = mount(App); await flushPromises();
    expect(empty.get('[data-testid="tag-context-control"]').attributes('title')).toBe('No supported tags are available for this work.');
  });

  it('describes unvalidated FanFiction.net Story details as unavailable', async () => {
    browserMock.tabs.query.mockResolvedValue([{ id: 7, url: 'https://m.fanfiction.net/s/9001/1/Story' }]);
    browserMock.runtime.sendMessage.mockImplementation(async (message) =>
      message.type === 'get-preferences'
        ? { paused: false, notesHidden: false }
        : message.type === 'get-instruction-draft'
          ? { instruction: '' }
          : undefined
    );
    browserMock.tabs.sendMessage.mockResolvedValue({
      ...eligiblePage,
      extraction: {
        ...eligiblePage.extraction,
        sourceId: 'fanfiction-net',
        pageFamilyId: 'fanfiction-net-mobile',
        workId: 'fanfiction-net:9001',
        tagContext: undefined
      }
    });

    const wrapper = mount(App);
    await flushPromises();

    expect(wrapper.get('[data-testid="tag-context-control"]').attributes('title')).toBe(
      'Story details are unavailable for this work because the page metadata could not be validated.'
    );
  });

  it('shows sectioned Quick preflight for a fitting paginated Literotica submission', async () => {
    const marker = '[[CANONSHIFTER_LITEROTICA_PAGE_BREAK:2]]';
    browserMock.tabs.query.mockResolvedValue([{ id: 7, url: 'https://www.literotica.com/s/story' }]);
    browserMock.tabs.sendMessage.mockResolvedValue({
      ...eligiblePage,
      extraction: {
        ...eligiblePage.extraction,
        sourceId: 'literotica', pageFamilyId: 'literotica-current', workId: 'literotica:story:7001',
        modelText: `<p>First page.</p>\n${marker}\n<p>Second page.</p>`,
        segments: [
          { kind: 'html', html: '<p>First page.</p>' },
          { kind: 'html', html: marker },
          { kind: 'html', html: '<p>Second page.</p>' }
        ]
      }
    });
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-source-access') return { granted: true };
      if (message.type === 'get-preferences') return { paused: false, notesHidden: false };
      if (message.type === 'get-instruction-draft') return { instruction: 'Polish both pages.' };
      if (message.type === 'list-user-presets') return [];
      if (message.type === 'refresh-provider-model') return {
        available: true, pricingKnown: false,
        provider: { baseUrl: 'https://provider.example/v1', model: 'model', contextLimit: 1_000_000, maxOutputTokens: 20_000 }
      };
      return undefined;
    });

    const wrapper = mount(App);
    await flushPromises();

    expect(wrapper.text()).toContain('Sectioned generation · 2 sections.');
    expect(wrapper.get<HTMLButtonElement>('[data-testid="generate"]').element.disabled).toBe(false);
  });

  it('requires a content category before running the softening preset', async () => {
    browserMock.tabs.query.mockResolvedValue([{ id: 7, url: 'https://archiveofourown.org/works/12345' }]);
    browserMock.tabs.sendMessage.mockResolvedValue(eligiblePage);
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-preferences') return { paused: false, notesHidden: false };
      if (message.type === 'get-generation-session') return undefined;
      if (message.type === 'get-instruction-draft') return { instruction: '' };
      if (message.type === 'refresh-provider-model') return {
        available: true, pricingKnown: false,
        provider: { baseUrl: 'https://nano-gpt.com/api/v1', apiKey: '', model: 'fixture-model', contextLimit: 128_000 }
      };
      if (message.type === 'list-user-presets') return [];
      return undefined;
    });

    const wrapper = mount(App);
    await flushPromises();
    expect(wrapper.text()).not.toContain('Enter a transformation instruction first.');
    await wrapper.get<HTMLSelectElement>('[data-testid="transformation-preset"]').setValue('builtin:soften-selected-content');

    expect(wrapper.text()).toContain('Specify the content to avoid');
    expect(wrapper.get<HTMLButtonElement>('.primary').element.disabled).toBe(true);

    const textarea = wrapper.get<HTMLTextAreaElement>('#instruction');
    await textarea.setValue(`${textarea.element.value}graphic violence`);
    expect(wrapper.text()).not.toContain('Specify the content to avoid');
    expect(wrapper.get<HTMLButtonElement>('.primary').element.disabled).toBe(false);
  });

  it('opens the Preset library with a copied draft or an explicit User preset update', async () => {
    browserMock.tabs.query.mockResolvedValue([{ id: 7, url: 'https://archiveofourown.org/works/12345' }]);
    browserMock.tabs.sendMessage.mockResolvedValue(eligiblePage);
    const userPreset = {
      id: 'cleanup-1', name: 'Cleanup', instruction: 'Clean this.', revision: 4,
      guardrails: { length: { aiChoice: false, minPercent: 90, maxPercent: 110 }, dialogue: 'verbatim', strict: true, styleFidelity: true }
    };
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-preferences') return { paused: false, notesHidden: false };
      if (message.type === 'get-instruction-draft') return { instruction: '' };
      if (message.type === 'list-user-presets') return [userPreset];
      if (message.type === 'refresh-provider-model') return { available: true, pricingKnown: false };
      return { ok: true };
    });
    const wrapper = mount(App);
    await flushPromises();

    await wrapper.get<HTMLSelectElement>('[data-testid="transformation-preset"]').setValue('user:cleanup-1');
    await wrapper.get<HTMLTextAreaElement>('#instruction').setValue('Clean this carefully.');
    expect(wrapper.text()).toContain('Modified');
    await wrapper.get('[data-testid="update-preset"]').trigger('click');
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'open-preset-library', mode: 'update', presetId: 'cleanup-1', expectedRevision: 4,
      input: { name: 'Cleanup', instruction: 'Clean this carefully.', guardrails: userPreset.guardrails }
    });

    await wrapper.get('[data-testid="save-as-preset"]').trigger('click');
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'open-preset-library', mode: 'create',
      input: { name: '', instruction: 'Clean this carefully.', guardrails: userPreset.guardrails }
    });
  });

  it('asks before replacing a modified draft with another preset', async () => {
    vi.stubGlobal('confirm', vi.fn(() => false));
    browserMock.tabs.query.mockResolvedValue([{ id: 7, url: 'https://archiveofourown.org/works/12345' }]);
    browserMock.tabs.sendMessage.mockResolvedValue(eligiblePage);
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-preferences') return { paused: false, notesHidden: false };
      if (message.type === 'get-instruction-draft') return { instruction: 'My custom direction.' };
      if (message.type === 'list-user-presets') return [];
      if (message.type === 'refresh-provider-model') return { available: true, pricingKnown: false };
      return undefined;
    });
    const wrapper = mount(App);
    await flushPromises();
    const menu = wrapper.get<HTMLSelectElement>('[data-testid="transformation-preset"]');
    await menu.setValue('builtin:epithet-eradicator');

    expect(confirm).toHaveBeenCalled();
    expect(wrapper.get<HTMLTextAreaElement>('#instruction').element.value).toBe('My custom direction.');
  });

  it('blocks Generate when provider metadata cannot be loaded', async () => {
    browserMock.tabs.query.mockResolvedValue([{ id: 7, url: 'https://archiveofourown.org/works/12345' }]);
    browserMock.tabs.sendMessage.mockResolvedValue(eligiblePage);
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-preferences') return { paused: false, notesHidden: false };
      if (message.type === 'refresh-provider-model') throw new Error('background unavailable');
      if (message.type === 'get-instruction-draft') return { instruction: 'Rewrite it.' };
      return undefined;
    });

    const wrapper = mount(App);
    await flushPromises();

    expect(wrapper.text()).toContain('Provider metadata could not be loaded');
    expect(wrapper.get<HTMLButtonElement>('.primary').element.disabled).toBe(true);
  });

  it('restores guardrails with the temporary instruction draft', async () => {
    browserMock.tabs.query.mockResolvedValue([{ id: 7, url: 'https://archiveofourown.org/works/12345' }]);
    browserMock.tabs.sendMessage.mockResolvedValue(eligiblePage);
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-preferences') return { paused: false, notesHidden: false };
      if (message.type === 'get-generation-session') return undefined;
      if (message.type === 'get-instruction-draft') return {
        instruction: 'Add more detail.',
        guardrails: {
          length: { aiChoice: false, minPercent: 100, maxPercent: 200 }, dialogue: 'allow-rewrite', strict: false
        }
      };
      if (message.type === 'refresh-provider-model') return { available: true, pricingKnown: false };
      return undefined;
    });

    const wrapper = mount(App);
    await flushPromises();

    expect(wrapper.get<HTMLTextAreaElement>('#instruction').element.value).toBe('Add more detail.');
    expect(wrapper.get<HTMLInputElement>('[data-testid="ai-length-choice"]').element.checked).toBe(false);
    expect(wrapper.get<HTMLInputElement>('[data-testid="min-length-percent"]').element.value).toBe('100');
    expect(wrapper.get<HTMLInputElement>('[data-testid="max-length-percent"]').element.value).toBe('200');
    expect(wrapper.get<HTMLSelectElement>('[data-testid="dialogue-guardrail"]').element.value).toBe('allow-rewrite');
    expect(wrapper.get<HTMLInputElement>('[data-testid="strict-guardrail"]').element.checked).toBe(false);
  });

  it('keeps the instruction visible when an active generation completes', async () => {
    vi.useFakeTimers();
    browserMock.tabs.query.mockResolvedValue([{ id: 7, url: 'https://archiveofourown.org/works/12345' }]);
    browserMock.tabs.sendMessage.mockResolvedValue(eligiblePage);
    let generationStatus: 'active' | 'completed' = 'active';
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-preferences') return { paused: false, notesHidden: false };
      if (message.type === 'get-generation-session') return {
        session: {
          id: 'session-1', tabId: 7, workId: '12345', instruction: 'Expand the added scene.',
          status: generationStatus, phase: generationStatus === 'active' ? 'writing' : 'saving',
          startedAt: 1, updatedAt: 2, characterCount: 20
        }
      };
      if (message.type === 'get-instruction-draft') return { instruction: 'Expand the added scene.' };
      if (message.type === 'list-user-presets') return [];
      if (message.type === 'refresh-provider-model') return { available: true, pricingKnown: false };
      return undefined;
    });

    const wrapper = mount(App);
    await flushPromises();
    expect(wrapper.get<HTMLTextAreaElement>('#instruction').element.value).toBe('Expand the added scene.');

    generationStatus = 'completed';
    await vi.advanceTimersByTimeAsync(500);
    await flushPromises();

    expect(wrapper.get<HTMLTextAreaElement>('#instruction').element.value).toBe('Expand the added scene.');
    wrapper.unmount();
  });

  it('shows a useful error when the background rejects Generate', async () => {
    browserMock.tabs.query.mockResolvedValue([{ id: 7, url: 'https://archiveofourown.org/works/12345' }]);
    browserMock.tabs.sendMessage.mockResolvedValue(eligiblePage);
    let rejectTransform: ((error: Error) => void) | undefined;
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-preferences') return { paused: false, notesHidden: false };
      if (message.type === 'get-generation-session') return undefined;
      if (message.type === 'get-instruction-draft') return { instruction: 'Soften selected content.' };
      if (message.type === 'refresh-provider-model') return {
        available: true,
        pricingKnown: false,
        provider: { baseUrl: 'https://nano-gpt.com/api/v1', apiKey: '', model: 'fixture-model', contextLimit: 128_000 }
      };
      if (message.type === 'transform') return new Promise((_resolve, reject) => { rejectTransform = reject; });
      return undefined;
    });

    const wrapper = mount(App);
    await flushPromises();
    expect(wrapper.get<HTMLButtonElement>('.primary').element.disabled).toBe(false);

    await wrapper.get<HTMLButtonElement>('.primary').trigger('click');
    expect(wrapper.get<HTMLButtonElement>('.primary').text()).toBe('Starting…');
    expect(wrapper.get<HTMLButtonElement>('.primary').element.disabled).toBe(true);
    rejectTransform?.(new Error('The background rejected the request.'));
    await flushPromises();

    expect(wrapper.text()).toContain('The background rejected the request.');
  });

  it('sends a structured-cloneable extraction when Generate is clicked', async () => {
    browserMock.tabs.query.mockResolvedValue([{ id: 7, url: 'https://archiveofourown.org/works/12345' }]);
    browserMock.tabs.sendMessage.mockResolvedValue(eligiblePage);
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      structuredClone(message);
      if (message.type === 'get-preferences') return { paused: false, notesHidden: false };
      if (message.type === 'get-generation-session') return undefined;
      if (message.type === 'get-instruction-draft') return { instruction: 'Rewrite it.' };
      if (message.type === 'refresh-provider-model') return {
        available: true, pricingKnown: false,
        provider: { baseUrl: 'https://nano-gpt.com/api/v1', apiKey: '', model: 'fixture-model', contextLimit: 128_000 }
      };
      if (message.type === 'transform') return {
        ok: true,
        session: {
          id: 'session-1', tabId: 7, workId: '12345', instruction: 'Rewrite it.', phase: 'sending', status: 'active',
          startedAt: Date.now(), updatedAt: Date.now(), characterCount: 0
        }
      };
      return undefined;
    });

    const wrapper = mount(App);
    await flushPromises();
    await wrapper.get<HTMLInputElement>('[data-testid="ai-length-choice"]').setValue(false);
    await wrapper.get<HTMLInputElement>('[data-testid="min-length-percent"]').setValue(80);
    await wrapper.get<HTMLInputElement>('[data-testid="max-length-percent"]').setValue(140);
    await wrapper.get<HTMLButtonElement>('.primary').trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('Cancel generation');
    expect(wrapper.text()).not.toContain('could not be cloned');
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({
      type: 'transform',
      guardrails: {
        length: { aiChoice: false, minPercent: 80, maxPercent: 140 }, dialogue: 'preserve-meaning', strict: true, styleFidelity: true
      }
    }));
  });

  it('requires a story selection in Inline editing mode and sends the frozen target on Generate', async () => {
    browserMock.tabs.query.mockResolvedValue([{ id: 7, url: 'https://archiveofourown.org/works/12345' }]);
    const target = {
      chapterId: 'work-12345', baseKind: 'source', sourceFingerprint: 'a'.repeat(64),
      baseHtml: '<p>Story text.</p>', startHtmlOffset: 3, endHtmlOffset: 8,
      selectedHtml: 'Story', selectedText: 'Story', selectedCharacters: 5, selectedWords: 1,
      insertion: false, preview: 'Story'
    };
    browserMock.tabs.sendMessage.mockImplementation(async (_tabId, message) =>
      message.type === 'get-inline-selection' ? { status: 'eligible', target } : eligiblePage);
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-preferences') return { paused: false, notesHidden: false };
      if (message.type === 'get-generation-session') return undefined;
      if (message.type === 'get-instruction-draft') return { instruction: 'Rewrite it.' };
      if (message.type === 'refresh-provider-model') return {
        available: true, pricingKnown: false,
        provider: { baseUrl: 'https://nano-gpt.com/api/v1', apiKey: '', model: 'fixture-model', contextLimit: 128_000 }
      };
      if (message.type === 'transform') return { ok: true, session: {
        id: 'inline-session', tabId: 7, workId: '12345', instruction: 'Rewrite it.', phase: 'sending', status: 'active',
        startedAt: Date.now(), updatedAt: Date.now(), characterCount: 0, inlineTarget: message.inlineTarget
      } };
      return undefined;
    });

    const wrapper = mount(App);
    await flushPromises();
    await wrapper.get<HTMLInputElement>('[data-testid="inline-editing-mode"]').setValue(true);
    await flushPromises();

    expect(wrapper.text()).toContain('Selected 1 word');
    expect(wrapper.text()).toContain('Reserved output: 512 tokens');
    expect(wrapper.get<HTMLButtonElement>('[data-testid="open-range-workspace"]').element.disabled).toBe(true);
    await wrapper.get<HTMLButtonElement>('[data-testid="generate"]').trigger('click');
    await flushPromises();
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'transform', inlineTarget: target }));
  });

  it('shows a retained usage and calculated-cost receipt when reopened', async () => {
    browserMock.tabs.query.mockResolvedValue([{ id: 7, url: 'https://archiveofourown.org/works/12345' }]);
    browserMock.tabs.sendMessage.mockResolvedValue({
      ...eligiblePage,
      saved: {
        ...savedTransformation,
        receipt: { usage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 }, calculatedTokenCostUsd: 0.0002 }
      }
    });
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-preferences') return { paused: false, notesHidden: false };
      if (message.type === 'get-instruction-draft') return { instruction: '' };
      if (message.type === 'refresh-provider-model') return { available: true, pricingKnown: false };
      return undefined;
    });

    const wrapper = mount(App);
    await flushPromises();

    expect(wrapper.text()).toContain('Saved receipt');
    expect(wrapper.text()).toContain('150 total');
    expect(wrapper.text()).toContain('Calculated token cost: $0.000200');
  });

  it('warns when a thinking route or long-context request can waste work or change pricing', async () => {
    browserMock.tabs.query.mockResolvedValue([{ id: 7, url: 'https://archiveofourown.org/works/12345' }]);
    browserMock.tabs.sendMessage.mockResolvedValue({
      ...eligiblePage,
      extraction: { ...eligiblePage.extraction, sourceText: 'x'.repeat(850_000), modelText: 'x'.repeat(850_000) }
    });
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-preferences') return { paused: false, notesHidden: false };
      if (message.type === 'get-generation-session') return undefined;
      if (message.type === 'get-instruction-draft') return { instruction: 'Rewrite it.' };
      if (message.type === 'refresh-provider-model') return {
        available: true, pricingKnown: true,
        provider: {
          baseUrl: 'https://nano-gpt.com/api/v1', model: 'xiaomi/mimo-v2.5-pro-crof:thinking', contextLimit: 1_000_000,
          maxOutputTokens: 400_000,
          pricing: { currency: 'USD', unit: 'per_million_tokens', inputPerMillion: 1, outputPerMillion: 2, retrievedAt: '2026-07-20T00:00:00.000Z' }
        }
      };
      return undefined;
    });

    const wrapper = mount(App);
    await flushPromises();

    expect(wrapper.text()).toContain('Thinking route selected');
    expect(wrapper.text()).toContain('Long-context pricing may apply');
    expect(wrapper.get('[data-testid="provider-output-limit"]').text()).toContain('Effective route limit: 8,192 output tokens');
    expect(wrapper.get('[data-testid="provider-output-limit"]').text()).toContain('provider catalog: 400,000');
  });

  it('reconnects to a background-owned generation session with live controls', async () => {
    browserMock.tabs.query.mockResolvedValue([{ id: 7, url: 'https://archiveofourown.org/works/12345' }]);
    browserMock.tabs.sendMessage.mockResolvedValue(eligiblePage);
    const active = {
      id: 'session-1', tabId: 7, workId: '12345', instruction: 'Rewrite this.',
      phase: 'writing', status: 'active', startedAt: Date.now() - 5_000,
      updatedAt: Date.now(), characterCount: 2341
    };
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-preferences') return { paused: false, notesHidden: false };
      if (message.type === 'get-generation-session') return { session: active };
      if (message.type === 'get-instruction-draft') return { instruction: '' };
      return { ok: true };
    });

    const wrapper = mount(App);
    await flushPromises();

    expect(wrapper.text()).toContain('Writing · 2,341 characters');
    expect(wrapper.text()).toContain('Cancel generation');
    expect(wrapper.get('.cancel > .button-content').find('.spinner').exists()).toBe(true);
    expect(wrapper.get<HTMLTextAreaElement>('#instruction').element.value).toBe('Rewrite this.');
    expect(wrapper.get<HTMLTextAreaElement>('#instruction').element.disabled).toBe(true);
  });
});
