import { describe, expect, it, vi } from 'vitest';
import { createSourceAccessService } from '../src/adapters/source-access';

describe('optional Source access', () => {
  it('grants exact FFN access, registers its compiled adapter, and activates the current tab', async () => {
    let granted = false;
    const stored: Record<string, unknown> = {};
    const api = {
      storage: { local: {
        get: vi.fn(async (key: string) => ({ [key]: stored[key] })),
        set: vi.fn(async (value: Record<string, unknown>) => { Object.assign(stored, value); })
      } },
      permissions: {
        contains: vi.fn(async () => granted),
        request: vi.fn(async () => { granted = true; return true; }),
        remove: vi.fn(async () => { granted = false; return true; })
      },
      scripting: {
        getRegisteredContentScripts: vi.fn(async () => []),
        registerContentScripts: vi.fn(async () => undefined),
        unregisterContentScripts: vi.fn(async () => undefined),
        executeScript: vi.fn(async () => [])
      }
    };
    const access = createSourceAccessService(api);

    await expect(access.enable('fanfiction-net', 17)).resolves.toEqual({ granted: true, enabled: true });

    expect(api.permissions.request).toHaveBeenCalledWith({ origins: ['https://www.fanfiction.net/*'] });
    expect(api.scripting.registerContentScripts).toHaveBeenCalledWith([{
      id: 'canonshifter:fanfiction-net',
      matches: ['https://www.fanfiction.net/s/*'],
      js: ['content-scripts/fanfiction-net.js'],
      runAt: 'document_idle'
    }]);
    expect(api.scripting.executeScript).toHaveBeenCalledWith({
      target: { tabId: 17 },
      files: ['content-scripts/fanfiction-net.js']
    });
  });

  it('unregisters the adapter and removes access without touching retained data', async () => {
    const stored: Record<string, unknown> = {};
    const api = {
      storage: { local: {
        get: vi.fn(async (key: string) => ({ [key]: stored[key] })),
        set: vi.fn(async (value: Record<string, unknown>) => { Object.assign(stored, value); })
      } },
      permissions: {
        contains: vi.fn(async () => true),
        request: vi.fn(async () => true),
        remove: vi.fn(async () => true)
      },
      scripting: {
        getRegisteredContentScripts: vi.fn(async () => [{ id: 'canonshifter:fanfiction-net' }]),
        registerContentScripts: vi.fn(async () => undefined),
        unregisterContentScripts: vi.fn(async () => undefined),
        executeScript: vi.fn(async () => [])
      }
    };
    const access = createSourceAccessService(api);

    await access.revoke('fanfiction-net');

    expect(api.scripting.unregisterContentScripts).toHaveBeenCalledWith({ ids: ['canonshifter:fanfiction-net'] });
    expect(api.permissions.remove).toHaveBeenCalledWith({ origins: ['https://www.fanfiction.net/*'] });
  });

  it('defaults AO3 on and persists a source-level disable without removing its required permission', async () => {
    const stored: Record<string, unknown> = {};
    const api = {
      storage: { local: {
        get: vi.fn(async (key: string) => ({ [key]: stored[key] })),
        set: vi.fn(async (value: Record<string, unknown>) => { Object.assign(stored, value); })
      } },
      permissions: {
        contains: vi.fn(async () => false),
        request: vi.fn(async () => false),
        remove: vi.fn(async () => false)
      },
      scripting: {
        getRegisteredContentScripts: vi.fn(async () => []),
        registerContentScripts: vi.fn(async () => undefined),
        unregisterContentScripts: vi.fn(async () => undefined),
        executeScript: vi.fn(async () => [])
      }
    };
    const access = createSourceAccessService(api);

    await expect(access.state('ao3')).resolves.toEqual({ granted: true, enabled: true });
    await expect(access.revoke('ao3')).resolves.toEqual({ revoked: true, enabled: false });
    await expect(access.state('ao3')).resolves.toEqual({ granted: true, enabled: false });
    expect(api.permissions.remove).not.toHaveBeenCalled();
  });
});
