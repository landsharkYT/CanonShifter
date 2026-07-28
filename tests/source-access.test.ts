import { describe, expect, it, vi } from 'vitest';
import { createSourceAccessService } from '../src/adapters/source-access';

describe('optional Source access', () => {
  it('replaces the legacy desktop runtime registration during upgrade', async () => {
    const stored: Record<string, unknown> = {};
    const api = {
      storage: { local: {
        get: vi.fn(async (key: string) => ({ [key]: stored[key] })),
        set: vi.fn(async (value: Record<string, unknown>) => { Object.assign(stored, value); })
      } },
      permissions: {
        contains: vi.fn(async ({ origins }: { origins: string[] }) => origins.includes('https://www.fanfiction.net/*')),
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

    await createSourceAccessService(api).sync();

    expect(api.scripting.unregisterContentScripts).toHaveBeenCalledWith({
      ids: ['canonshifter:fanfiction-net']
    });
    expect(api.scripting.registerContentScripts).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'canonshifter:fanfiction-net-desktop' })
    ]);
  });

  it('manages mobile access independently from an existing desktop grant', async () => {
    const granted = new Set(['https://www.fanfiction.net/*']);
    const stored: Record<string, unknown> = {};
    const api = {
      storage: { local: {
        get: vi.fn(async (key: string) => ({ [key]: stored[key] })),
        set: vi.fn(async (value: Record<string, unknown>) => { Object.assign(stored, value); })
      } },
      permissions: {
        contains: vi.fn(async ({ origins }: { origins: string[] }) => origins.every((origin) => granted.has(origin))),
        request: vi.fn(async ({ origins }: { origins: string[] }) => { origins.forEach((origin) => granted.add(origin)); return true; }),
        remove: vi.fn(async ({ origins }: { origins: string[] }) => { origins.forEach((origin) => granted.delete(origin)); return true; })
      },
      scripting: {
        getRegisteredContentScripts: vi.fn(async () => []),
        registerContentScripts: vi.fn(async () => undefined),
        unregisterContentScripts: vi.fn(async () => undefined),
        executeScript: vi.fn(async () => [])
      }
    };
    const access = createSourceAccessService(api);

    await expect(access.state('fanfiction-net', 'fanfiction-net-desktop')).resolves.toMatchObject({ granted: true, enabled: true });
    await expect(access.state('fanfiction-net', 'fanfiction-net-mobile')).resolves.toMatchObject({ granted: false, enabled: false });
    granted.add('https://m.fanfiction.net/*');
    await expect(access.enable('fanfiction-net', 'fanfiction-net-mobile', 23)).resolves.toEqual({ granted: true, enabled: true });

    expect(api.permissions.request).not.toHaveBeenCalled();
    expect(api.scripting.registerContentScripts).toHaveBeenCalledWith([{
      id: 'canonshifter:fanfiction-net-mobile',
      matches: ['https://m.fanfiction.net/s/*'],
      js: ['content-scripts/fanfiction-net-mobile.js'],
      runAt: 'document_idle'
    }]);
    expect(api.scripting.executeScript).toHaveBeenCalledWith({
      target: { tabId: 23 },
      files: ['content-scripts/fanfiction-net-mobile.js']
    });

    await access.revoke('fanfiction-net', 'fanfiction-net-mobile');
    expect(api.permissions.remove).toHaveBeenCalledWith({ origins: ['https://m.fanfiction.net/*'] });
    await expect(access.state('fanfiction-net', 'fanfiction-net-desktop')).resolves.toMatchObject({ granted: true, enabled: true });
  });

  it('grants exact FFN access, registers its compiled adapter, and activates the current tab', async () => {
    let granted = true;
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

    expect(api.permissions.request).not.toHaveBeenCalled();
    expect(api.scripting.registerContentScripts).toHaveBeenCalledWith([{
      id: 'canonshifter:fanfiction-net-desktop',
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
        getRegisteredContentScripts: vi.fn(async () => [{ id: 'canonshifter:fanfiction-net-desktop' }]),
        registerContentScripts: vi.fn(async () => undefined),
        unregisterContentScripts: vi.fn(async () => undefined),
        executeScript: vi.fn(async () => [])
      }
    };
    const access = createSourceAccessService(api);

    await access.revoke('fanfiction-net');

    expect(api.scripting.unregisterContentScripts).toHaveBeenCalledWith({ ids: ['canonshifter:fanfiction-net-desktop'] });
    expect(api.permissions.remove).toHaveBeenCalledWith({ origins: ['https://www.fanfiction.net/*'] });
  });

  it('manages Current and Classic Literotica as one atomic optional Source grant', async () => {
    const granted = new Set<string>();
    const stored: Record<string, unknown> = {};
    const api = {
      storage: { local: {
        get: vi.fn(async (key: string) => ({ [key]: stored[key] })),
        set: vi.fn(async (value: Record<string, unknown>) => { Object.assign(stored, value); })
      } },
      permissions: {
        contains: vi.fn(async ({ origins }: { origins: string[] }) => origins.every((origin) => granted.has(origin))),
        request: vi.fn(async () => true),
        remove: vi.fn(async ({ origins }: { origins: string[] }) => { origins.forEach((origin) => granted.delete(origin)); return true; })
      },
      scripting: {
        getRegisteredContentScripts: vi.fn(async () => []),
        registerContentScripts: vi.fn(async () => undefined),
        unregisterContentScripts: vi.fn(async () => undefined),
        executeScript: vi.fn(async () => [])
      }
    };
    const access = createSourceAccessService(api);

    await expect(access.state('literotica')).resolves.toEqual({ granted: false, enabled: false });
    granted.add('https://www.literotica.com/*');
    granted.add('https://classic.literotica.com/*');
    await expect(access.enable('literotica', 31)).resolves.toEqual({ granted: true, enabled: true });

    expect(api.scripting.registerContentScripts).toHaveBeenCalledWith([{
      id: 'canonshifter:literotica',
      matches: ['https://www.literotica.com/s/*', 'https://classic.literotica.com/s/*'],
      js: ['content-scripts/literotica.js'],
      runAt: 'document_idle'
    }]);
    expect(api.scripting.executeScript).toHaveBeenCalledWith({
      target: { tabId: 31 },
      files: ['content-scripts/literotica.js']
    });

    await access.revoke('literotica');
    expect(api.permissions.remove).toHaveBeenCalledWith({
      origins: ['https://www.literotica.com/*', 'https://classic.literotica.com/*']
    });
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
