import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../entrypoints/presets/App.vue';
import { DEFAULT_TRANSFORMATION_GUARDRAILS } from '../src/transformation/service';

const cleanup = {
  id: 'cleanup-1', name: 'My cleanup', instruction: 'Clean up the prose.',
  guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS, revision: 1
};

const browserMock = vi.hoisted(() => ({
  runtime: { sendMessage: vi.fn() }
}));

vi.mock('wxt/browser', () => ({ browser: browserMock }));

describe('Preset library', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'list-user-presets') return [cleanup];
      if (message.type === 'consume-preset-library-handoff') return undefined;
      if (message.type === 'update-user-preset') return { ...cleanup, ...message.input, revision: 2 };
      return { ok: true };
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it('shows built-in and User presets and saves an edited User preset by revision', async () => {
    const wrapper = mount(App);
    await flushPromises();

    expect(wrapper.text()).toContain('Built-in presets');
    expect(wrapper.text()).toContain('Your presets');
    await wrapper.get('[data-testid="user-preset-cleanup-1"]').trigger('click');
    await wrapper.get<HTMLTextAreaElement>('[data-testid="preset-instruction"]').setValue('Clean it carefully.');
    await wrapper.get('[data-testid="save-preset"]').trigger('click');
    await flushPromises();

    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'update-user-preset', id: 'cleanup-1', expectedRevision: 1,
      input: { name: 'My cleanup', instruction: 'Clean it carefully.', guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS }
    });
    expect(wrapper.text()).toContain('Preset saved.');
  });

  it('stores the source-style checkbox with a User preset', async () => {
    const wrapper = mount(App);
    await flushPromises();
    await wrapper.get('[data-testid="user-preset-cleanup-1"]').trigger('click');
    await wrapper.get<HTMLInputElement>('[data-testid="style-fidelity-guardrail"]').setValue(false);
    await wrapper.get('[data-testid="save-preset"]').trigger('click');
    await flushPromises();

    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({
      type: 'update-user-preset',
      input: expect.objectContaining({ guardrails: expect.objectContaining({ styleFidelity: false }) })
    }));
  });

  it('blocks a pasted story placeholder and removes it without losing directions', async () => {
    const wrapper = mount(App);
    await flushPromises();
    await wrapper.get('[data-testid="new-preset"]').trigger('click');
    await wrapper.get<HTMLInputElement>('[data-testid="preset-name"]').setValue('Template');
    await wrapper.get<HTMLTextAreaElement>('[data-testid="preset-instruction"]').setValue('Rewrite carefully.\nText: {{text}}');

    expect(wrapper.get<HTMLButtonElement>('[data-testid="save-preset"]').element.disabled).toBe(true);
    expect(wrapper.text()).toContain('story is supplied separately');
    await wrapper.get('[data-testid="remove-placeholder"]').trigger('click');
    expect(wrapper.get<HTMLTextAreaElement>('[data-testid="preset-instruction"]').element.value).toContain('Rewrite carefully.');
    expect(wrapper.get<HTMLTextAreaElement>('[data-testid="preset-instruction"]').element.value).not.toContain('{{text}}');
  });

  it('preserves a local draft when an optimistic save conflicts', async () => {
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'list-user-presets') return [cleanup];
      if (message.type === 'update-user-preset') throw new Error('This preset changed in another Preset library.');
      return undefined;
    });
    const wrapper = mount(App);
    await flushPromises();
    await wrapper.get('[data-testid="user-preset-cleanup-1"]').trigger('click');
    await wrapper.get<HTMLTextAreaElement>('[data-testid="preset-instruction"]').setValue('My unsaved version.');
    await wrapper.get('[data-testid="save-preset"]').trigger('click');
    await flushPromises();

    expect(wrapper.get<HTMLTextAreaElement>('[data-testid="preset-instruction"]').element.value).toBe('My unsaved version.');
    expect(wrapper.text()).toContain('Reload latest');
    expect(wrapper.text()).toContain('Save as new preset');
  });

  it('treats a popup-prefilled new preset as unsaved and ready to name', async () => {
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'list-user-presets') return [];
      if (message.type === 'consume-preset-library-handoff') return {
        mode: 'create',
        input: { name: 'From popup', instruction: 'Expand this moment.', guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS }
      };
      return { ok: true };
    });
    const wrapper = mount(App);
    await flushPromises();

    expect(wrapper.get<HTMLTextAreaElement>('[data-testid="preset-instruction"]').element.value).toBe('Expand this moment.');
    expect(wrapper.get<HTMLButtonElement>('[data-testid="save-preset"]').element.disabled).toBe(false);
    expect(wrapper.text()).toContain('Unsaved');
  });

  it('prompts before discarding a dirty draft and confirms deletion by name', async () => {
    const confirmDelete = vi.fn(() => true);
    vi.stubGlobal('confirm', confirmDelete);
    const wrapper = mount(App);
    await flushPromises();
    await wrapper.get('[data-testid="user-preset-cleanup-1"]').trigger('click');
    await wrapper.get<HTMLTextAreaElement>('[data-testid="preset-instruction"]').setValue('Unsaved edit.');
    await wrapper.get('[data-testid="new-preset"]').trigger('click');

    expect(wrapper.get('[role="dialog"]').text()).toContain('Save preset changes?');
    await wrapper.findAll('[role="dialog"] button').find((button) => button.text() === 'Cancel')?.trigger('click');
    expect(wrapper.get<HTMLTextAreaElement>('[data-testid="preset-instruction"]').element.value).toBe('Unsaved edit.');

    await wrapper.findAll('button').find((button) => button.text() === 'Delete')?.trigger('click');
    await flushPromises();
    expect(confirmDelete).toHaveBeenCalledWith('Delete User preset “My cleanup”?');
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({ type: 'delete-user-preset', id: 'cleanup-1' });
  });

  it('prompts before Duplicate replaces a dirty User preset draft', async () => {
    const wrapper = mount(App);
    await flushPromises();
    await wrapper.get('[data-testid="user-preset-cleanup-1"]').trigger('click');
    await wrapper.get<HTMLTextAreaElement>('[data-testid="preset-instruction"]').setValue('Unsaved edit.');
    await wrapper.findAll('button').find((button) => button.text() === 'Duplicate')?.trigger('click');

    expect(wrapper.get('[role="dialog"]').text()).toContain('Save preset changes?');
    expect(wrapper.get<HTMLTextAreaElement>('[data-testid="preset-instruction"]').element.value).toBe('Unsaved edit.');
    await wrapper.findAll('[role="dialog"] button').find((button) => button.text() === 'Discard')?.trigger('click');
    expect(wrapper.get<HTMLInputElement>('[data-testid="preset-name"]').element.value).toBe('My cleanup Copy');
    expect(wrapper.get<HTMLTextAreaElement>('[data-testid="preset-instruction"]').element.value).toBe('Clean up the prose.');
  });

  it('uses the popup origin revision for an explicit update confirmation', async () => {
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'list-user-presets') return [{ ...cleanup, revision: 4 }];
      if (message.type === 'consume-preset-library-handoff') return {
        mode: 'update', presetId: 'cleanup-1', expectedRevision: 3,
        input: { name: 'My cleanup', instruction: 'My revision-three edit.', guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS }
      };
      if (message.type === 'update-user-preset') throw new Error('This preset changed in another Preset library.');
      return undefined;
    });
    const wrapper = mount(App);
    await flushPromises();

    expect(wrapper.get('[data-testid="save-preset"]').text()).toBe('Confirm update');
    expect(wrapper.text()).toContain('overwrite “My cleanup” revision 3');
    await wrapper.get('[data-testid="save-preset"]').trigger('click');
    await flushPromises();
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({
      type: 'update-user-preset', id: 'cleanup-1', expectedRevision: 3
    }));
    expect(wrapper.text()).toContain('Reload latest');
  });
});
