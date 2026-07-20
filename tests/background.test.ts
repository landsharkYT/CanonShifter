import { beforeEach, describe, expect, it, vi } from 'vitest';
import background from '../entrypoints/background';
import type { RuntimeMessage } from '../src/messages';

const browserMock = vi.hoisted(() => {
  const values = new Map<string, unknown>();
  return {
    values,
    runtime: { onMessage: { addListener: vi.fn() }, onInstalled: { addListener: vi.fn() }, openOptionsPage: vi.fn() },
    storage: {
      local: {
        get: vi.fn(async (key: string) => ({ [key]: values.get(key) })),
        set: vi.fn(async (entries: Record<string, unknown>) => { for (const [key, value] of Object.entries(entries)) values.set(key, value); }),
        remove: vi.fn(async (key: string) => { values.delete(key); })
      }
    },
    permissions: { contains: vi.fn(), remove: vi.fn() },
    tabs: { query: vi.fn().mockResolvedValue([]), sendMessage: vi.fn() }
  };
});

vi.mock('wxt/browser', () => ({ browser: browserMock }));

describe('background provider access', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.unstubAllGlobals();
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), { status: 200 })));
    browserMock.values.clear();
    browserMock.tabs.query.mockResolvedValue([]);
    browserMock.permissions.contains.mockResolvedValue(true);
    background.main();
  });

  it('revokes the previous provider origin when replacing or clearing the provider credential', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    expect(listener).toBeTypeOf('function');
    await listener?.({ type: 'acknowledge-onboarding' });

    await listener?.({
      type: 'verify-and-save-provider',
      provider: { baseUrl: 'https://old.example/v1', apiKey: 'old-secret', model: 'old-model', contextLimit: 8000 }
    });
    await listener?.({
      type: 'verify-and-save-provider',
      provider: { baseUrl: 'https://new.example/v1', apiKey: 'new-secret', model: 'new-model', contextLimit: 8000 }
    });
    expect(browserMock.permissions.remove).toHaveBeenCalledWith({ origins: ['https://old.example/*'] });

    await listener?.({ type: 'clear-provider-credential' });
    expect(browserMock.permissions.remove).toHaveBeenCalledWith({ origins: ['https://new.example/*'] });
  });

  it('revokes the previous provider origin when a backup changes provider origin', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });
    await listener?.({
      type: 'verify-and-save-provider',
      provider: { baseUrl: 'https://old.example/v1', apiKey: 'secret', model: 'old', contextLimit: 8000 }
    });

    await listener?.({
      type: 'restore-backup',
      raw: JSON.stringify({
        version: 1,
        transformations: [],
        provider: { baseUrl: 'https://new.example/v1', model: 'new', contextLimit: 8000 },
        paused: false,
        notesHidden: false,
        onboarded: true
      })
    });

    expect(browserMock.permissions.remove).toHaveBeenCalledWith({ origins: ['https://old.example/*'] });
  });

  it('revokes a newly granted candidate origin when provider verification fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { message: 'Rejected' } }), { status: 401 })));
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });

    await expect(listener?.({
      type: 'verify-and-save-provider',
      provider: { baseUrl: 'https://failed.example/v1', apiKey: 'bad', model: 'model', contextLimit: 8000 }
    })).rejects.toThrow('Rejected');

    expect(browserMock.permissions.remove).toHaveBeenCalledWith({ origins: ['https://failed.example/*'] });
    vi.unstubAllGlobals();
  });

  it('does not persist restored provider configuration when old permission revocation fails', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });
    await listener?.({
      type: 'verify-and-save-provider',
      provider: { baseUrl: 'https://old.example/v1', apiKey: 'secret', model: 'old', contextLimit: 8000 }
    });
    browserMock.permissions.remove.mockRejectedValueOnce(new Error('permission failure'));

    await expect(listener?.({
      type: 'restore-backup',
      raw: JSON.stringify({
        version: 1,
        transformations: [],
        provider: { baseUrl: 'https://new.example/v1', model: 'new', contextLimit: 8000 },
        paused: false,
        notesHidden: false,
        onboarded: true
      })
    })).rejects.toThrow('permission failure');

    const stored = browserMock.values.get('canonshifter-state-v1') as { provider?: { baseUrl: string } };
    expect(stored.provider?.baseUrl).toBe('https://old.example/v1');
  });
});
