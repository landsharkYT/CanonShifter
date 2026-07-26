import { sourceManifest } from './registry';
import type { SourceIdentity } from './types';

interface SourceAccessApi {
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

const definitions = {
  'fanfiction-net': {
    id: 'canonshifter:fanfiction-net',
    matches: ['https://www.fanfiction.net/s/*'],
    files: ['content-scripts/fanfiction-net.js']
  }
} as const;

export function createSourceAccessService(api: SourceAccessApi) {
  return {
    async state(sourceId: SourceIdentity): Promise<{ granted: boolean }> {
      const manifest = optionalManifest(sourceId);
      return { granted: await api.permissions.contains({ origins: manifest.permissionPatterns }) };
    },

    async enable(sourceId: SourceIdentity, tabId?: number): Promise<{ granted: boolean }> {
      const manifest = optionalManifest(sourceId);
      const granted = await api.permissions.contains({ origins: manifest.permissionPatterns })
        || await api.permissions.request({ origins: manifest.permissionPatterns });
      if (!granted) return { granted: false };
      await ensureRegistered(api, sourceId);
      const definition = definitionFor(sourceId);
      if (tabId !== undefined) {
        await api.scripting.executeScript({ target: { tabId }, files: [...definition.files] });
      }
      return { granted: true };
    },

    async revoke(sourceId: SourceIdentity): Promise<{ revoked: boolean }> {
      const manifest = optionalManifest(sourceId);
      const definition = definitionFor(sourceId);
      const registered = await api.scripting.getRegisteredContentScripts();
      if (registered.some(({ id }) => id === definition.id)) {
        await api.scripting.unregisterContentScripts({ ids: [definition.id] });
      }
      return { revoked: await api.permissions.remove({ origins: manifest.permissionPatterns }) };
    },

    async sync(): Promise<void> {
      for (const sourceId of Object.keys(definitions) as Array<keyof typeof definitions>) {
        const manifest = optionalManifest(sourceId);
        const granted = await api.permissions.contains({ origins: manifest.permissionPatterns });
        const definition = definitionFor(sourceId);
        const registered = await api.scripting.getRegisteredContentScripts();
        const present = registered.some(({ id }) => id === definition.id);
        if (granted && !present) await ensureRegistered(api, sourceId);
        if (!granted && present) await api.scripting.unregisterContentScripts({ ids: [definition.id] });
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
  const manifest = sourceManifest(sourceId);
  if (!manifest || manifest.required) throw new Error('That Source does not use optional access.');
  return manifest;
}

function definitionFor(sourceId: SourceIdentity) {
  const definition = definitions[sourceId as keyof typeof definitions];
  if (!definition) throw new Error('That optional Source has no compiled content script.');
  return definition;
}
