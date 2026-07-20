export interface SavedTransformation {
  workId: string;
  sourceFingerprint: string;
  transformedHtml: string;
  instruction: string;
  provider: string;
  model: string;
  createdAt: string;
}

export interface ProviderSettings {
  baseUrl: string;
  apiKey: string;
  model: string;
  contextLimit: number;
  providerName?: string;
}

export interface DiagnosticRecord {
  at: string;
  category: 'provider' | 'storage' | 'extraction' | 'page';
  code: string;
  httpStatus?: number;
}

interface PersistedState {
  transformations: Record<string, SavedTransformation>;
  provider?: ProviderSettings;
  paused: boolean;
  notesHidden: boolean;
  onboarded: boolean;
  diagnostics: DiagnosticRecord[];
}

interface BackupPayload {
  version: 1;
  transformations: SavedTransformation[];
  provider?: Omit<ProviderSettings, 'apiKey'>;
  paused: boolean;
  notesHidden: boolean;
  onboarded: boolean;
}

export interface KeyValueStore {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
  remove(key: string): Promise<void>;
}

const STATE_KEY = 'canonshifter-state-v1';

export function createMemoryStore(): KeyValueStore {
  const values = new Map<string, unknown>();
  return {
    async get<T>(key: string) { return values.get(key) as T | undefined; },
    async set<T>(key: string, value: T) { values.set(key, value); },
    async remove(key: string) { values.delete(key); }
  };
}

export function createRetentionService(store: KeyValueStore) {
  async function state(): Promise<PersistedState> {
    return (await store.get<PersistedState>(STATE_KEY)) ?? {
      transformations: {},
      paused: false,
      notesHidden: false,
      onboarded: false,
      diagnostics: []
    };
  }

  async function persist(next: PersistedState): Promise<void> {
    await store.set(STATE_KEY, next);
  }

  return {
    async save(record: SavedTransformation): Promise<void> {
      const current = await state();
      await persist({ ...current, transformations: { ...current.transformations, [record.workId]: record } });
    },

    async forSource(workId: string, fingerprint: string): Promise<
      { status: 'none' } | { status: 'saved'; record: SavedTransformation } | { status: 'stale'; record: SavedTransformation }
    > {
      const record = (await state()).transformations[workId];
      if (!record) return { status: 'none' };
      return record.sourceFingerprint === fingerprint ? { status: 'saved', record } : { status: 'stale', record };
    },

    async remove(workId: string): Promise<void> {
      const current = await state();
      const transformations = { ...current.transformations };
      delete transformations[workId];
      await persist({ ...current, transformations });
    },

    async saveProvider(provider: ProviderSettings): Promise<void> {
      const current = await state();
      await persist({ ...current, provider });
    },

    async provider(): Promise<ProviderSettings | undefined> {
      return (await state()).provider;
    },

    async setPaused(paused: boolean): Promise<void> {
      await persist({ ...(await state()), paused });
    },

    async preferences(): Promise<Pick<PersistedState, 'paused' | 'notesHidden' | 'onboarded'>> {
      const current = await state();
      return { paused: current.paused, notesHidden: current.notesHidden, onboarded: current.onboarded };
    },

    async setNotesHidden(notesHidden: boolean): Promise<void> {
      await persist({ ...(await state()), notesHidden });
    },

    async setOnboarded(onboarded: boolean): Promise<void> {
      await persist({ ...(await state()), onboarded });
    },

    async recordDiagnostic(record: Omit<DiagnosticRecord, 'at'>): Promise<void> {
      const current = await state();
      await persist({ ...current, diagnostics: [...current.diagnostics, { ...record, at: new Date().toISOString() }].slice(-50) });
    },

    async diagnostics(): Promise<DiagnosticRecord[]> {
      return (await state()).diagnostics;
    },

    async exportBackup(): Promise<string> {
      const current = await state();
      const provider = current.provider
        ? {
            baseUrl: current.provider.baseUrl,
            model: current.provider.model,
            contextLimit: current.provider.contextLimit,
            providerName: current.provider.providerName
          }
        : undefined;
      const backup: BackupPayload = {
        version: 1,
        transformations: Object.values(current.transformations),
        provider,
        paused: current.paused,
        notesHidden: current.notesHidden,
        onboarded: current.onboarded
      };
      return JSON.stringify(backup, null, 2);
    },

    async restore(raw: string): Promise<void> {
      let parsed: unknown;
      try { parsed = JSON.parse(raw); } catch { throw new Error('Invalid backup JSON'); }
      if (!isBackup(parsed)) throw new Error('Unsupported backup');
      const current = await state();
      const transformations = Object.fromEntries(parsed.transformations.map((record) => [record.workId, record]));
      await persist({
        transformations,
        // Credentials are deliberately never part of a backup. Preserve the
        // local credential when there is one; otherwise retain the imported
        // provider configuration and require the user to enter a key later.
        provider: parsed.provider
          ? { ...parsed.provider, apiKey: current.provider?.apiKey ?? '' }
          : current.provider,
        paused: parsed.paused,
        notesHidden: parsed.notesHidden,
        onboarded: parsed.onboarded,
        diagnostics: []
      });
    },

    async clearAll(): Promise<void> { await store.remove(STATE_KEY); }
  };
}

function isBackup(value: unknown): value is BackupPayload {
  if (!value || typeof value !== 'object') return false;
  const backup = value as Partial<BackupPayload>;
  return backup.version === 1 && Array.isArray(backup.transformations) && typeof backup.paused === 'boolean' && typeof backup.notesHidden === 'boolean' && typeof backup.onboarded === 'boolean';
}
