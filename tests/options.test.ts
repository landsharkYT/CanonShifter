import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
      if (message.type === 'get-story-storage') return { totalBytes: 1536, works: [{ workId: '12345', bytes: 1024, chapters: 2 }] };
      if (message.type === 'get-provider-context-profile') return { configured: false, contextProfile: '1m' };
      if (message.type === 'get-source-access') return {
        granted: true, enabled: true, active: false
      };
      return { ok: true };
    });
    browserMock.permissions.contains.mockResolvedValue(false);
    browserMock.permissions.request.mockResolvedValue(true);
  });

  it('explains work-sized local storage and lets the reader delete one retained work', async () => {
    vi.stubGlobal('confirm', vi.fn(() => true));
    const wrapper = mount(App);
    await flushPromises();

    expect(wrapper.text()).toContain('selected chapters and causal prior chapters');
    expect(wrapper.text()).toContain('1.50 KiB');
    expect(wrapper.text()).toContain('Work 12345');
    await wrapper.get('[data-testid="delete-story-work-12345"]').trigger('click');
    await flushPromises();
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({ type: 'delete-story-work', workId: '12345' });
  });

  it('shows optional Source access and revokes it without deleting retained data', async () => {
    const wrapper = mount(App);
    await flushPromises();
    await wrapper.get('[data-testid="sources-menu"]').trigger('click');

    expect(wrapper.text()).toContain('FanFiction.net');
    expect(wrapper.text()).toContain('2 of 2 sites enabled');
    await wrapper.get('[data-testid="disable-fanfiction-net-desktop"]').trigger('click');
    await flushPromises();

    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'revoke-source-access', sourceId: 'fanfiction-net', pageFamilyId: 'fanfiction-net-desktop'
    });
    expect(wrapper.text()).toContain('www.fanfiction.net access was removed. Turn it back on to continue.');
  });

  it('shows independent desktop and mobile FanFiction.net controls in one Source section', async () => {
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-preferences') return { onboarded: true };
      if (message.type === 'get-diagnostics') return [];
      if (message.type === 'get-story-storage') return { totalBytes: 0, works: [] };
      if (message.type === 'get-provider-context-profile') return { configured: false, contextProfile: '1m' };
      if (message.type === 'get-source-access') {
        if (message.sourceId === 'ao3') return { granted: true, enabled: true, active: false };
        return message.pageFamilyId === 'fanfiction-net-desktop'
          ? { granted: true, enabled: true, active: false }
          : { granted: false, enabled: false, active: false };
      }
      return { granted: true, enabled: true };
    });
    const wrapper = mount(App);
    await flushPromises();
    await wrapper.get('[data-testid="sources-menu"]').trigger('click');

    expect(wrapper.text()).toContain('FanFiction.net · 1 of 2 sites enabled');
    expect(wrapper.get('[data-testid="disable-fanfiction-net-desktop"]').text()).toBe('Disable www.fanfiction.net');
    expect(wrapper.get('[data-testid="enable-fanfiction-net-mobile"]').text()).toBe('Enable m.fanfiction.net');

    await wrapper.get('[data-testid="enable-fanfiction-net-mobile"]').trigger('click');
    await flushPromises();

    expect(browserMock.permissions.request).toHaveBeenCalledWith({ origins: ['https://m.fanfiction.net/*'] });
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'enable-source-access',
      sourceId: 'fanfiction-net',
      pageFamilyId: 'fanfiction-net-mobile'
    });
  });

  it('refreshes family activity and confirms before stopping an active acquisition', async () => {
    let mobileReads = 0;
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-preferences') return { onboarded: true };
      if (message.type === 'get-diagnostics') return [];
      if (message.type === 'get-story-storage') return { totalBytes: 0, works: [] };
      if (message.type === 'get-provider-context-profile') return { configured: false, contextProfile: '1m' };
      if (message.type === 'get-source-access') {
        if (message.sourceId === 'ao3') return { granted: true, enabled: true, active: false };
        if (message.pageFamilyId === 'fanfiction-net-mobile') {
          mobileReads += 1;
          return { granted: true, enabled: true, active: mobileReads > 1 };
        }
        return { granted: true, enabled: true, active: false };
      }
      return { ok: true };
    });
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    const wrapper = mount(App);
    await flushPromises();
    await wrapper.get('[data-testid="sources-menu"]').trigger('click');
    await wrapper.get('[data-testid="disable-fanfiction-net-mobile"]').trigger('click');
    await flushPromises();

    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('active m.fanfiction.net request'));
    expect(browserMock.runtime.sendMessage).not.toHaveBeenCalledWith(expect.objectContaining({
      type: 'revoke-source-access',
      pageFamilyId: 'fanfiction-net-mobile'
    }));
  });

  it('hides all Source controls until the disclosure is acknowledged', async () => {
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-preferences') return { onboarded: false };
      if (message.type === 'get-diagnostics') return [];
      if (message.type === 'get-story-storage') return { totalBytes: 0, works: [] };
      if (message.type === 'get-provider-context-profile') return { configured: false, contextProfile: '1m' };
      if (message.type === 'get-source-access') return { granted: message.sourceId === 'ao3', enabled: message.sourceId === 'ao3', active: false };
      return { ok: true };
    });
    const wrapper = mount(App);
    await flushPromises();

    expect(wrapper.find('[data-testid="sources-menu"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('Enable FanFiction.net');
    expect(wrapper.text()).not.toContain('Disable AO3');

    await wrapper.findAll('button').find((button) => button.text() === 'I understand')?.trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="sources-menu"]').exists()).toBe(true);
  });

  it('requests FFN permission in the click gesture and refreshes the actual enabled state', async () => {
    let enabled = false;
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-preferences') return { onboarded: true };
      if (message.type === 'get-diagnostics') return [];
      if (message.type === 'get-story-storage') return { totalBytes: 0, works: [] };
      if (message.type === 'get-provider-context-profile') return { configured: false, contextProfile: '1m' };
      if (message.type === 'get-source-access') {
        if (message.sourceId === 'ao3') return { granted: true, enabled: true, active: false };
        if (message.pageFamilyId === 'fanfiction-net-mobile') return { granted: false, enabled: false, active: false };
        return { granted: enabled, enabled, active: false };
      }
      if (message.type === 'enable-source-access') {
        enabled = true;
        return { granted: true, enabled: true };
      }
      return { ok: true };
    });
    const wrapper = mount(App);
    await flushPromises();
    await wrapper.get('[data-testid="sources-menu"]').trigger('click');
    await wrapper.get('[data-testid="enable-fanfiction-net-desktop"]').trigger('click');
    await flushPromises();

    expect(browserMock.permissions.request).toHaveBeenCalledWith({ origins: ['https://www.fanfiction.net/*'] });
    expect(browserMock.permissions.contains).not.toHaveBeenCalled();
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'enable-source-access', sourceId: 'fanfiction-net', pageFamilyId: 'fanfiction-net-desktop'
    });
    expect(wrapper.text()).toContain('FanFiction.net · 1 of 2 sites enabled');
    expect(wrapper.find('[data-testid="disable-fanfiction-net-desktop"]').exists()).toBe(true);
  });

  it('shows AO3 in the Sources menu as enabled by default and allows disabling it', async () => {
    const wrapper = mount(App);
    await flushPromises();
    await wrapper.get('[data-testid="sources-menu"]').trigger('click');

    expect(wrapper.text()).toContain('Archive of Our Own · Enabled');
    await wrapper.get('[data-testid="disable-ao3"]').trigger('click');
    await flushPromises();

    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({ type: 'revoke-source-access', sourceId: 'ao3' });
    expect(wrapper.text()).toContain('Archive of Our Own · Disabled');
  });

  it('requests and manages Current and Classic Literotica through one Source control', async () => {
    let literoticaEnabled = false;
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-preferences') return { onboarded: true };
      if (message.type === 'get-diagnostics') return [];
      if (message.type === 'get-story-storage') return { totalBytes: 0, works: [] };
      if (message.type === 'get-provider-context-profile') return { configured: false, contextProfile: '1m' };
      if (message.type === 'get-source-access') {
        if (message.sourceId === 'ao3') return { granted: true, enabled: true, active: false };
        if (message.sourceId === 'literotica') return { granted: literoticaEnabled, enabled: literoticaEnabled, active: false };
        return { granted: false, enabled: false, active: false };
      }
      if (message.type === 'enable-source-access' && message.sourceId === 'literotica') {
        literoticaEnabled = true;
        return { granted: true, enabled: true };
      }
      return { ok: true };
    });
    const wrapper = mount(App);
    await flushPromises();
    await wrapper.get('[data-testid="sources-menu"]').trigger('click');

    expect(wrapper.text()).toContain('Literotica · Disabled');
    expect(wrapper.text()).toContain('Enables the English Current and Classic story readers.');
    await wrapper.get('[data-testid="enable-literotica"]').trigger('click');
    await flushPromises();

    expect(browserMock.permissions.request).toHaveBeenCalledWith({
      origins: ['https://www.literotica.com/*', 'https://classic.literotica.com/*']
    });
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'enable-source-access', sourceId: 'literotica'
    });
    expect(wrapper.text()).toContain('Literotica · Enabled');
    expect(wrapper.get('[data-testid="disable-literotica"]').text()).toBe('Disable Literotica');
  });

  afterEach(() => vi.unstubAllGlobals());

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

  it('saves provider settings without testing the connection', async () => {
    browserMock.permissions.request.mockResolvedValue(true);
    const wrapper = mount(App);
    await flushPromises();
    await wrapper.get('input[list="models"]').setValue('fixture-model');

    await wrapper.get('[data-testid="save-provider"]').trigger('click');
    await flushPromises();

    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'save-provider' }));
    expect(browserMock.runtime.sendMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'test-provider' }));
    expect(browserMock.runtime.sendMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'verify-and-save-provider' }));
  });

  it('tests the connection without saving provider settings', async () => {
    const wrapper = mount(App);
    await flushPromises();
    await wrapper.get('input[list="models"]').setValue('fixture-model');

    await wrapper.get('[data-testid="test-provider"]').trigger('click');
    await flushPromises();

    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'test-provider' }));
    expect(browserMock.runtime.sendMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'save-provider' }));
    expect(browserMock.runtime.sendMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'verify-and-save-provider' }));
  });

  it('lets the reader restore AI charge confirmations', async () => {
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-preferences') return { onboarded: true, aiChargeConfirmationSuppressed: true };
      if (message.type === 'get-diagnostics') return [];
      if (message.type === 'get-story-storage') return { totalBytes: 0, works: [] };
      if (message.type === 'get-provider-context-profile') return { configured: false, contextProfile: '1m' };
      if (message.type === 'get-source-access') return { granted: true, enabled: true, active: false };
      return { ok: true };
    });
    const wrapper = mount(App);
    await flushPromises();

    const confirmation = wrapper.get<HTMLInputElement>('[data-testid="show-ai-charge-confirmations"]');
    expect(confirmation.element.checked).toBe(false);
    expect(confirmation.element.closest('label')?.classList.contains('checkbox-label')).toBe(true);
    await confirmation.setValue(true);
    await flushPromises();

    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'set-ai-charge-confirmation-suppressed', suppressed: false
    });
  });

  it('offers only the three Context profiles and saves the reader selection', async () => {
    browserMock.permissions.request.mockResolvedValue(true);
    const wrapper = mount(App);
    await flushPromises();
    await wrapper.get('input[list="models"]').setValue('fixture-model');
    const profile = wrapper.get<HTMLSelectElement>('[data-testid="context-profile"]');
    expect(profile.findAll('option').map((option) => option.attributes('value'))).toEqual(['1m', '262k', '131k']);
    await profile.setValue('131k');
    await wrapper.get('[data-testid="save-provider"]').trigger('click');
    await flushPromises();

    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({
      type: 'save-provider', provider: expect.objectContaining({ contextProfile: '131k' })
    }));
  });

  it('loads and changes the saved Context profile without requesting the credential again', async () => {
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-preferences') return { onboarded: true };
      if (message.type === 'get-diagnostics') return [];
      if (message.type === 'get-story-storage') return { totalBytes: 0, works: [] };
      if (message.type === 'get-provider-context-profile') return { configured: true, contextProfile: '262k' };
      return { ok: true };
    });
    const wrapper = mount(App);
    await flushPromises();
    const profile = wrapper.get<HTMLSelectElement>('[data-testid="context-profile"]');
    expect(profile.element.value).toBe('262k');

    await profile.setValue('131k');
    await flushPromises();

    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({ type: 'set-provider-context-profile', contextProfile: '131k' });
    expect(wrapper.get<HTMLInputElement>('input[type="password"]').element.value).toBe('');
    expect(wrapper.text()).toContain('Context profile saved.');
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
    await wrapper.get('[data-testid="save-provider"]').trigger('click');
    await flushPromises();

    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({
      type: 'save-provider',
      provider: expect.objectContaining({ pricing: expect.objectContaining({ inputPerMillion: 1, outputPerMillion: 2 }) })
    }));
    expect(wrapper.text()).toContain('Provider settings saved locally. No connection test was made.');
  });

  it('previews a validated older backup and warns before replacing User presets', async () => {
    const confirmRestore = vi.fn<(message: string) => boolean>(() => true);
    vi.stubGlobal('confirm', confirmRestore);
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-preferences') return { onboarded: true };
      if (message.type === 'get-diagnostics') return [];
      if (message.type === 'inspect-backup') return { version: 2, transformations: 3, userPresets: 0 };
      if (message.type === 'list-user-presets') return [{ id: 'one' }];
      return { ok: true };
    });
    const wrapper = mount(App);
    await flushPromises();
    const input = wrapper.get<HTMLInputElement>('input[type="file"]');
    const file = new File(['{"version":2}'], 'backup.json', { type: 'application/json' });
    Object.defineProperty(file, 'text', { value: async () => '{"version":2}' });
    Object.defineProperty(input.element, 'files', { configurable: true, value: [file] });
    await input.trigger('change');
    await flushPromises();

    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({ type: 'inspect-backup', raw: '{"version":2}' });
    expect(confirmRestore.mock.calls[0]?.[0]).toContain('Schema V2 · 3 transformations · 0 User presets');
    expect(confirmRestore.mock.calls[0]?.[0]).toContain('will remove your 1 current User preset');
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({ type: 'restore-backup', raw: '{"version":2}' });
  });

  it('shows why all-data deletion is blocked during generation', async () => {
    vi.stubGlobal('confirm', vi.fn(() => true));
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-preferences') return { onboarded: true };
      if (message.type === 'get-diagnostics') return [];
      if (message.type === 'clear-data') throw new Error('Data deletion is locked while a transformation is active.');
      return { ok: true };
    });
    const wrapper = mount(App);
    await flushPromises();

    await wrapper.findAll('button').find((button) => button.text() === 'Delete all CanonShifter data')?.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('Data deletion is locked while a transformation is active.');
  });
});
