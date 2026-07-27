import { sourceManifest } from './registry';
import type { SourceIdentity } from './types';

interface SourceAccessApi {
  storage: {
    local: {
      get(key: string): Promise<Record<string, unknown>>;
      set(value: Record<string, unknown>): Promise<void>;
    };
  };
  permissions: {
    contains(permissions: { origins: string[] }): Promise<boolean>;
    request(permissions: { origins: string[] }): Promise<boolean>;
    remove(permissions: { origins: string[] }): Promise<boolean>;
  };
  scripting: {
    getRegisteredContentScripts(): Promise<Array<{ id: string }>>;
    registerContentScripts(scripts: Array<{
      id: string;
      matches: string[];
      js: string[];
      runAt: 'document_idle';
    }>): Promise<void>;
    unregisterContentScripts(filter: { ids: string[] }): Promise<void>;
    executeScript(details: { target: { tabId: number }; files: string[] }): Promise<unknown>;
  };
}

const SOURCE_STATES_KEY = 'canonshifter-source-states-v1';

const definitions = {
  'fanfiction-net': {
    id: 'canonshifter:fanfiction-net',
    matches: ['https://www.fanfiction.net/s/*'],
    files: ['content-scripts/fanfiction-net.js']
  }
} as const;

export function createSourceAccessService(api: SourceAccessApi) {
  return {
    async state(sourceId: SourceIdentity): Promise<{ granted: boolean; enabled: boolean }> {
      const manifest = requiredManifest(sourceId);
      const granted = manifest.required
        || await api.permissions.contains({ origins: manifest.permissionPatterns });
      const stored = await sourceStates(api);
      return {
        granted,
        enabled: stored[sourceId] ?? (manifest.required || granted)
      };
    },

    async enable(sourceId: SourceIdentity, tabId?: number): Promise<{ granted: boolean; enabled: boolean }> {
      const manifest = requiredManifest(sourceId);
      if (manifest.required) {
        await setSourceEnabled(api, sourceId, true);
        return { granted: true, enabled: true };
      }
      const granted = await api.permissions.contains({ origins: manifest.permissionPatterns })
        || await api.permissions.request({ origins: manifest.permissionPatterns });
      if (!granted) {
        await setSourceEnabled(api, sourceId, false);
        return { granted: false, enabled: false };
      }
      await setSourceEnabled(api, sourceId, true);
      await ensureRegistered(api, sourceId);
      const definition = definitionFor(sourceId);
      if (tabId !== undefined) {
        await api.scripting.executeScript({ target: { tabId }, files: [...definition.files] });
      }
      return { granted: true, enabled: true };
    },

    async revoke(sourceId: SourceIdentity): Promise<{ revoked: boolean; enabled: false }> {
      const manifest = requiredManifest(sourceId);
      await setSourceEnabled(api, sourceId, false);
      if (manifest.required) return { revoked: true, enabled: false };
      const definition = definitionFor(sourceId);
      const registered = await api.scripting.getRegisteredContentScripts();
      if (registered.some(({ id }) => id === definition.id)) {
        await api.scripting.unregisterContentScripts({ ids: [definition.id] });
      }
      return { revoked: await api.permissions.remove({ origins: manifest.permissionPatterns }), enabled: false };
    },

    async sync(): Promise<void> {
      for (const sourceId of Object.keys(definitions) as Array<keyof typeof definitions>) {
        const manifest = optionalManifest(sourceId);
        const granted = await api.permissions.contains({ origins: manifest.permissionPatterns });
        const enabled = (await sourceStates(api))[sourceId] ?? granted;
        const definition = definitionFor(sourceId);
        const registered = await api.scripting.getRegisteredContentScripts();
        const present = registered.some(({ id }) => id === definition.id);
        if (granted && enabled && !present) await ensureRegistered(api, sourceId);
        if ((!granted || !enabled) && present) await api.scripting.unregisterContentScripts({ ids: [definition.id] });
      }
    }
  };
}

async function ensureRegistered(api: SourceAccessApi, sourceId: SourceIdentity): Promise<void> {
  const definition = definitionFor(sourceId);
  const registered = await api.scripting.getRegisteredContentScripts();
  if (registered.some(({ id }) => id === definition.id)) return;
  await api.scripting.registerContentScripts([{
    id: definition.id,
    matches: [...definition.matches],
    js: [...definition.files],
    runAt: 'document_idle'
  }]);
}

function optionalManifest(sourceId: SourceIdentity) {
  const manifest = requiredManifest(sourceId);
  if (!manifest || manifest.required) throw new Error('That Source does not use optional access.');
  return manifest;
}

function requiredManifest(sourceId: SourceIdentity) {
  const manifest = sourceManifest(sourceId);
  if (!manifest) throw new Error('That Source is not compiled into this release.');
  return manifest;
}

async function sourceStates(api: SourceAccessApi): Promise<Record<string, boolean>> {
  const value = (await api.storage.local.get(SOURCE_STATES_KEY))[SOURCE_STATES_KEY];
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean'));
}

async function setSourceEnabled(api: SourceAccessApi, sourceId: SourceIdentity, enabled: boolean): Promise<void> {
  await api.storage.local.set({
    [SOURCE_STATES_KEY]: { ...await sourceStates(api), [sourceId]: enabled }
  });
}

function definitionFor(sourceId: SourceIdentity) {
  const definition = definitions[sourceId as keyof typeof definitions];
  if (!definition) throw new Error('That optional Source has no compiled content script.');
  return definition;
}
