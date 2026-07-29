import { sourceManifest } from './registry';
import type { PageFamilyIdentity, SourceIdentity } from './types';

declare const __CANONSHIFTER_E2E__: boolean;

interface SourceAccessApi {
  storage: {
    local: {
      get(key: string): Promise<Record<string, unknown>>;
      set(value: Record<string, unknown>): Promise<void>;
    };
  };
  permissions: {
    contains(permissions: { origins: string[] }): Promise<boolean>;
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
  'fanfiction-net-desktop': {
    sourceId: 'fanfiction-net',
    id: 'canonshifter:fanfiction-net-desktop',
    matches: [
      'https://www.fanfiction.net/s/*',
      ...(__CANONSHIFTER_E2E__ ? ['http://127.0.0.1/fanfiction-net-desktop/s/*'] : [])
    ],
    origins: ['https://www.fanfiction.net/*'],
    files: ['content-scripts/fanfiction-net.js']
  },
  'fanfiction-net-mobile': {
    sourceId: 'fanfiction-net',
    id: 'canonshifter:fanfiction-net-mobile',
    matches: [
      'https://m.fanfiction.net/s/*',
      ...(__CANONSHIFTER_E2E__ ? ['http://127.0.0.1/fanfiction-net-mobile/s/*'] : [])
    ],
    origins: ['https://m.fanfiction.net/*'],
    files: ['content-scripts/fanfiction-net-mobile.js']
  },
  literotica: {
    sourceId: 'literotica',
    id: 'canonshifter:literotica',
    matches: [
      'https://www.literotica.com/s/*',
      'https://classic.literotica.com/s/*',
      ...(__CANONSHIFTER_E2E__
        ? ['http://127.0.0.1/literotica-current/s/*', 'http://127.0.0.1/literotica-classic/s/*']
        : [])
    ],
    origins: ['https://www.literotica.com/*', 'https://classic.literotica.com/*'],
    files: ['content-scripts/literotica.js']
  }
} as const;

export function createSourceAccessService(api: SourceAccessApi) {
  return {
    async state(sourceId: SourceIdentity, pageFamilyId?: PageFamilyIdentity): Promise<{ granted: boolean; enabled: boolean }> {
      const manifest = requiredManifest(sourceId);
      const stored = await sourceStates(api);
      if (manifest.required) {
        return { granted: true, enabled: stored[sourceId] ?? true };
      }
      const definition = definitionFor(sourceId, pageFamilyId);
      const granted = await api.permissions.contains({ origins: [...definition.origins] });
      const legacyEnabled = definition.sourceId === 'fanfiction-net' && definition === definitions['fanfiction-net-desktop']
        ? stored[sourceId]
        : undefined;
      return {
        granted,
        enabled: granted && (stored[definitionKey(definition)] ?? legacyEnabled ?? (definition === definitions['fanfiction-net-desktop'] && granted))
      };
    },

    async enable(
      sourceId: SourceIdentity,
      pageFamilyOrTabId?: PageFamilyIdentity | number,
      targetTabId?: number
    ): Promise<{ granted: boolean; enabled: boolean }> {
      const manifest = requiredManifest(sourceId);
      if (manifest.required) {
        await setSourceEnabled(api, sourceId, true);
        return { granted: true, enabled: true };
      }
      const pageFamilyId = typeof pageFamilyOrTabId === 'string' ? pageFamilyOrTabId : undefined;
      const tabId = typeof pageFamilyOrTabId === 'number' ? pageFamilyOrTabId : targetTabId;
      const definition = definitionFor(sourceId, pageFamilyId);
      const granted = await api.permissions.contains({ origins: [...definition.origins] });
      if (!granted) {
        await setSourceEnabled(api, definitionKey(definition), false);
        return { granted: false, enabled: false };
      }
      await setSourceEnabled(api, definitionKey(definition), true);
      await ensureRegistered(api, definition);
      if (tabId !== undefined) {
        await api.scripting.executeScript({ target: { tabId }, files: [...definition.files] });
      }
      return { granted: true, enabled: true };
    },

    async revoke(sourceId: SourceIdentity, pageFamilyId?: PageFamilyIdentity): Promise<{ revoked: boolean; enabled: false }> {
      const manifest = requiredManifest(sourceId);
      if (manifest.required) {
        await setSourceEnabled(api, sourceId, false);
        return { revoked: true, enabled: false };
      }
      const definition = definitionFor(sourceId, pageFamilyId);
      await setSourceEnabled(api, definitionKey(definition), false);
      const registered = await api.scripting.getRegisteredContentScripts();
      if (registered.some(({ id }) => id === definition.id)) {
        await api.scripting.unregisterContentScripts({ ids: [definition.id] });
      }
      return { revoked: await api.permissions.remove({ origins: [...definition.origins] }), enabled: false };
    },

    async sync(): Promise<void> {
      const legacyRegistrationId = 'canonshifter:fanfiction-net';
      const existing = await api.scripting.getRegisteredContentScripts();
      if (existing.some(({ id }) => id === legacyRegistrationId)) {
        await api.scripting.unregisterContentScripts({ ids: [legacyRegistrationId] });
      }
      for (const definition of Object.values(definitions)) {
        optionalManifest(definition.sourceId);
        const granted = await api.permissions.contains({ origins: [...definition.origins] });
        const stored = await sourceStates(api);
        const legacyEnabled = definition === definitions['fanfiction-net-desktop'] ? stored[definition.sourceId] : undefined;
        const enabled = stored[definitionKey(definition)] ?? legacyEnabled ?? (definition === definitions['fanfiction-net-desktop'] && granted);
        const registered = await api.scripting.getRegisteredContentScripts();
        const present = registered.some(({ id }) => id === definition.id);
        if (granted && enabled && !present) await ensureRegistered(api, definition);
        if ((!granted || !enabled) && present) await api.scripting.unregisterContentScripts({ ids: [definition.id] });
      }
    }
  };
}

type OptionalDefinition = typeof definitions[keyof typeof definitions];

async function ensureRegistered(api: SourceAccessApi, definition: OptionalDefinition): Promise<void> {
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

function definitionFor(sourceId: SourceIdentity, pageFamilyId?: PageFamilyIdentity): OptionalDefinition {
  const resolvedPageFamilyId = pageFamilyId
    ?? (sourceId === 'fanfiction-net' ? 'fanfiction-net-desktop' : sourceId);
  const definition = definitions[resolvedPageFamilyId as keyof typeof definitions];
  if (definition?.sourceId !== sourceId) throw new Error('That Page family does not belong to this Source.');
  if (!definition) throw new Error('That optional Source has no compiled content script.');
  return definition;
}

function definitionKey(definition: OptionalDefinition): string {
  return Object.entries(definitions).find(([, candidate]) => candidate === definition)?.[0] ?? definition.id;
}
