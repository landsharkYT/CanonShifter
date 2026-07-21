import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../entrypoints/options/App.vue';

const browserMock = vi.hoisted(() => ({
  runtime: { sendMessage: vi.fn() },
  permissions: { request: vi.fn(), contains: vi.fn() }
}));

vi.mock('wxt/browser', () => ({ browser: browserMock }));

describe('settings security controls', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-preferences') return { onboarded: true };
      if (message.type === 'get-diagnostics') return [];
      return { ok: true };
    });
  });

  it('clears the provider credential without deleting other data', async () => {
    const wrapper = mount(App);
    await flushPromises();
    await wrapper.get('input[type="password"]').setValue('secret');

    await wrapper.get('[data-testid="clear-api-key"]').trigger('click');
    await flushPromises();

    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({ type: 'clear-provider-credential' });
    expect(wrapper.get<HTMLInputElement>('input[type="password"]').element.value).toBe('');
    expect(wrapper.text()).toContain('Provider credential cleared');
  });

  it('tests and saves a provider as one background-owned operation', async () => {
    browserMock.permissions.request.mockResolvedValue(true);
    const wrapper = mount(App);
    await flushPromises();
    await wrapper.get('input[list="models"]').setValue('fixture-model');

    const testButton = wrapper.findAll('button').find((button) => button.text().includes('Test connection'));
    await testButton?.trigger('click');
    await flushPromises();

    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'verify-and-save-provider' }));
    expect(browserMock.runtime.sendMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'test-provider' }));
  });

  it('sends structured-cloneable pricing after selecting a catalog model', async () => {
    browserMock.permissions.request.mockResolvedValue(true);
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      structuredClone(message);
      if (message.type === 'get-preferences') return { onboarded: true };
      if (message.type === 'get-diagnostics') return [];
      if (message.type === 'list-models') return [{
        id: 'priced-model', name: 'Priced model', contextLimit: 128_000, maxOutputTokens: 16_000,
        pricing: {
          currency: 'USD', unit: 'per_million_tokens', inputPerMillion: 1, outputPerMillion: 2,
          retrievedAt: '2026-07-20T00:00:00.000Z'
        }
      }];
      return { ok: true };
    });
    const wrapper = mount(App);
    await flushPromises();

    const loadButton = wrapper.findAll('button').find((button) => button.text().includes('Load available models'));
    await loadButton?.trigger('click');
    await flushPromises();
    await wrapper.get('input[list="models"]').setValue('priced-model');
    await wrapper.get('input[list="models"]').trigger('change');
    expect(wrapper.get<HTMLInputElement>('[data-testid="context-limit"]').element.readOnly).toBe(true);
    expect(wrapper.text()).toContain('catalog verified');
    const testButton = wrapper.findAll('button').find((button) => button.text().includes('Test connection'));
    await testButton?.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('Provider verified and saved locally.');
  });
});
