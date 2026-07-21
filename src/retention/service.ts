import { sanitizeTransformedHtml } from '../transformation/service';

export interface SavedTransformation {
  workId: string;
  sourceFingerprint: string;
  transformedHtml: string;
  instruction: string;
  provider: string;
  model: string;
  createdAt: string;
  enabled: boolean;
  receipt?: TransformationReceipt;
}

export interface TokenUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  cachedTokens?: number;
  reasoningTokens?: number;
}

export interface PricingSnapshot {
  currency: 'USD';
  unit: 'per_million_tokens';
  inputPerMillion: number;
  outputPerMillion: number;
  retrievedAt: string;
}

export interface TransformationReceipt {
  usage: TokenUsage;
  pricing?: PricingSnapshot;
  calculatedTokenCostUsd?: number;
  providerReportedChargeUsd?: number;
}

export interface ProviderSettings {
  baseUrl: string;
  apiKey: string;
  model: string;
  contextLimit: number;
  providerName?: string;
  maxOutputTokens?: number;
  pricing?: PricingSnapshot;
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

interface BackupPayloadV2 {
  version: 2;
  transformations: SavedTransformation[];
  provider?: Omit<ProviderSettings, 'apiKey'>;
  paused: boolean;
  notesHidden: boolean;
  onboarded: boolean;
}

interface BackupPayloadV1 extends Omit<BackupPayloadV2, 'version' | 'transformations'> {
  version: 1;
  transformations: Array<Omit<SavedTransformation, 'enabled' | 'receipt'>>;
}

export interface KeyValueStore {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
  remove(key: string): Promise<void>;
}

const STATE_KEY = 'canonshifter-state-v1';
const MAX_BACKUP_BYTES = 10 * 1024 * 1024;
const MAX_TRANSFORMED_MARKUP_BYTES = 2 * 1024 * 1024;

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
    const stored = await store.get<PersistedState>(STATE_KEY);
    if (stored) return migratePersistedState(stored);
    return {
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

    async setTransformationEnabled(workId: string, enabled: boolean): Promise<SavedTransformation | undefined> {
      const current = await state();
      const record = current.transformations[workId];
      if (!record) return undefined;
      const updated = { ...record, enabled };
      await persist({ ...current, transformations: { ...current.transformations, [workId]: updated } });
      return updated;
    },

    async saveProvider(provider: ProviderSettings): Promise<void> {
      const current = await state();
      await persist({ ...current, provider });
    },

    async provider(): Promise<ProviderSettings | undefined> {
      return (await state()).provider;
    },

    async clearProviderCredential(): Promise<void> {
      const current = await state();
      if (!current.provider) return;
      await persist({ ...current, provider: { ...current.provider, apiKey: '' } });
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
            providerName: current.provider.providerName,
            maxOutputTokens: current.provider.maxOutputTokens,
            pricing: current.provider.pricing
          }
        : undefined;
      const backup: BackupPayloadV2 = {
        version: 2,
        transformations: Object.values(current.transformations),
        provider,
        paused: current.paused,
        notesHidden: current.notesHidden,
        onboarded: current.onboarded
      };
      return JSON.stringify(backup, null, 2);
    },

    async restore(raw: string, beforePersist?: (provider: ProviderSettings | undefined) => Promise<void>): Promise<void> {
      if (new TextEncoder().encode(raw).byteLength > MAX_BACKUP_BYTES) throw new Error('Backup exceeds 10 MiB limit');
      let parsed: unknown;
      try { parsed = JSON.parse(raw); } catch { throw new Error('Invalid backup JSON'); }
      if (!isBackupV1(parsed) && !isBackupV2(parsed)) throw new Error('Unsupported backup');
      const current = await state();
      const migrated = parsed.version === 1
        ? parsed.transformations.map((record) => ({ ...record, enabled: true, receipt: undefined }))
        : parsed.transformations;
      const transformations = Object.fromEntries(migrated.map((record) => [record.workId, record]));
      const provider = parsed.provider
        ? {
            ...parsed.provider,
            apiKey: current.provider && providerOrigin(current.provider.baseUrl) === providerOrigin(parsed.provider.baseUrl)
              ? current.provider.apiKey
              : ''
          }
        : undefined;
      await beforePersist?.(provider);
      await persist({
        transformations,
        // Credentials are deliberately never part of a backup. Preserve the
        // local credential when there is one; otherwise retain the imported
        // provider configuration and require the user to enter a key later.
        provider,
        paused: parsed.paused,
        notesHidden: parsed.notesHidden,
        onboarded: parsed.onboarded,
        diagnostics: []
      });
    },

    async clearAll(): Promise<void> { await store.remove(STATE_KEY); }
  };
}

function isBackupV2(value: unknown): value is BackupPayloadV2 {
  if (!isRecord(value) || !hasOnlyKeys(value, ['version', 'transformations', 'provider', 'paused', 'notesHidden', 'onboarded'])) return false;
  const backup = value as Partial<BackupPayloadV2>;
  return backup.version === 2
    && Array.isArray(backup.transformations)
    && backup.transformations.length <= 1000
    && new Set(backup.transformations.map((record) => isRecord(record) ? record.workId : undefined)).size === backup.transformations.length
    && backup.transformations.every(isSavedTransformation)
    && (backup.provider === undefined || isBackupProvider(backup.provider))
    && typeof backup.paused === 'boolean'
    && typeof backup.notesHidden === 'boolean'
    && typeof backup.onboarded === 'boolean';
}

function isBackupV1(value: unknown): value is BackupPayloadV1 {
  if (!isRecord(value) || !hasOnlyKeys(value, ['version', 'transformations', 'provider', 'paused', 'notesHidden', 'onboarded'])) return false;
  const backup = value as Partial<BackupPayloadV1>;
  return backup.version === 1
    && Array.isArray(backup.transformations)
    && backup.transformations.length <= 1000
    && new Set(backup.transformations.map((record) => isRecord(record) ? record.workId : undefined)).size === backup.transformations.length
    && backup.transformations.every(isV1SavedTransformation)
    && (backup.provider === undefined || isBackupProviderV1(backup.provider))
    && typeof backup.paused === 'boolean'
    && typeof backup.notesHidden === 'boolean'
    && typeof backup.onboarded === 'boolean';
}

function isSavedTransformation(value: unknown): value is SavedTransformation {
  if (!isRecord(value) || !hasOnlyKeys(value, ['workId', 'sourceFingerprint', 'transformedHtml', 'instruction', 'provider', 'model', 'createdAt', 'enabled', 'receipt'])) return false;
  return isSavedTransformationBase(value)
    && typeof value.enabled === 'boolean'
    && (value.receipt === undefined || isReceipt(value.receipt));
}

function isV1SavedTransformation(value: unknown): value is Omit<SavedTransformation, 'enabled' | 'receipt'> {
  return isRecord(value)
    && hasOnlyKeys(value, ['workId', 'sourceFingerprint', 'transformedHtml', 'instruction', 'provider', 'model', 'createdAt'])
    && isSavedTransformationBase(value);
}

function isSavedTransformationBase(value: Record<string, unknown>): boolean {
  return typeof value.workId === 'string'
    && /^\d{1,32}$/u.test(value.workId)
    && typeof value.sourceFingerprint === 'string'
    && /^[a-f\d]{64}$/u.test(value.sourceFingerprint)
    && typeof value.transformedHtml === 'string'
    && byteLength(value.transformedHtml) <= MAX_TRANSFORMED_MARKUP_BYTES
    && sanitizeTransformedHtml(value.transformedHtml) === value.transformedHtml
    && typeof value.instruction === 'string'
    && value.instruction.length <= 10_000
    && typeof value.provider === 'string'
    && value.provider.length <= 1000
    && typeof value.model === 'string'
    && value.model.length <= 1000
    && typeof value.createdAt === 'string'
    && isIsoTimestamp(value.createdAt);
}

function isBackupProvider(value: unknown): value is Omit<ProviderSettings, 'apiKey'> {
  if (!isRecord(value) || !hasOnlyKeys(value, ['baseUrl', 'model', 'contextLimit', 'providerName', 'maxOutputTokens', 'pricing'])) return false;
  return typeof value.baseUrl === 'string'
    && value.baseUrl.length <= 2048
    && isSecureProviderUrl(value.baseUrl)
    && typeof value.model === 'string'
    && value.model.length > 0
    && value.model.length <= 1000
    && typeof value.contextLimit === 'number'
    && Number.isInteger(value.contextLimit)
    && value.contextLimit >= 256
    && value.contextLimit <= 10_000_000
    && (value.providerName === undefined || (typeof value.providerName === 'string' && value.providerName.length <= 1000))
    && (value.maxOutputTokens === undefined || isPositiveInteger(value.maxOutputTokens))
    && (value.pricing === undefined || isPricing(value.pricing));
}

function isBackupProviderV1(value: unknown): value is Omit<ProviderSettings, 'apiKey' | 'maxOutputTokens' | 'pricing'> {
  if (!isRecord(value) || !hasOnlyKeys(value, ['baseUrl', 'model', 'contextLimit', 'providerName'])) return false;
  return isBackupProvider(value);
}

function isReceipt(value: unknown): value is TransformationReceipt {
  return isRecord(value)
    && hasOnlyKeys(value, ['usage', 'pricing', 'calculatedTokenCostUsd', 'providerReportedChargeUsd'])
    && isUsage(value.usage)
    && (value.pricing === undefined || isPricing(value.pricing))
    && (value.calculatedTokenCostUsd === undefined || isNonNegativeFinite(value.calculatedTokenCostUsd))
    && (value.providerReportedChargeUsd === undefined || isNonNegativeFinite(value.providerReportedChargeUsd));
}

function isUsage(value: unknown): value is TokenUsage {
  return isRecord(value)
    && hasOnlyKeys(value, ['promptTokens', 'completionTokens', 'totalTokens', 'cachedTokens', 'reasoningTokens'])
    && Object.values(value).every((token) => token === undefined || isNonNegativeInteger(token));
}

function isPricing(value: unknown): value is PricingSnapshot {
  return isRecord(value)
    && hasOnlyKeys(value, ['currency', 'unit', 'inputPerMillion', 'outputPerMillion', 'retrievedAt'])
    && value.currency === 'USD'
    && value.unit === 'per_million_tokens'
    && isNonNegativeFinite(value.inputPerMillion)
    && isNonNegativeFinite(value.outputPerMillion)
    && typeof value.retrievedAt === 'string'
    && isIsoTimestamp(value.retrievedAt);
}

function isNonNegativeFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isNonNegativeInteger(value: unknown): value is number {
  return isNonNegativeFinite(value) && Number.isInteger(value);
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 10_000_000;
}

function migratePersistedState(stored: PersistedState): PersistedState {
  return {
    ...stored,
    transformations: Object.fromEntries(Object.entries(stored.transformations ?? {}).map(([workId, record]) => [
      workId,
      { ...record, enabled: typeof record.enabled === 'boolean' ? record.enabled : true }
    ])),
    diagnostics: stored.diagnostics ?? []
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function hasOnlyKeys(value: Record<string, unknown>, allowed: string[]): boolean {
  const allowedKeys = new Set(allowed);
  return Object.keys(value).every((key) => allowedKeys.has(key));
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function isIsoTimestamp(value: string): boolean {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value;
}

function providerOrigin(baseUrl: string): string {
  return new URL(baseUrl).origin;
}

function isSecureProviderUrl(baseUrl: string): boolean {
  try {
    const url = new URL(baseUrl);
    if (url.username || url.password) return false;
    return url.protocol === 'https:'
      || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
  } catch {
    return false;
  }
}
