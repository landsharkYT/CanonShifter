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
});
