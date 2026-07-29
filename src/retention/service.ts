import { sanitizeTransformedHtml } from '../transformation/service';
import { normalizeTransformationGuardrails, type TransformationGuardrails } from '../transformation/service';
import {
  MAX_USER_PRESETS,
  isTransformationGuardrails,
  isUserPreset,
  sortUserPresets,
  userPresetNameExists,
  validateUserPresetInput,
  type UserPreset,
  type UserPresetInput
} from '../presets';
import { normalizeContextProfile, type ContextProfile } from '../provider/context-profile';

export interface SavedTransformation {
  workId: string;
  sourceFingerprint: string;
  transformedHtml: string;
  instruction: string;
  guardrails: TransformationGuardrails;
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
  calls?: TransformationCallReceipt[];
}

export interface TransformationCallReceipt {
  phase: 'chapter-planning' | 'chapter-generation' | 'section-generation' | 'seam-review' | 'seam-repair' | 'adherence-review' | 'adherence-repair';
  sectionOrdinal?: number;
  usage: TokenUsage;
  calculatedTokenCostUsd?: number;
  providerReportedChargeUsd?: number;
}

export interface ProviderSettings {
  baseUrl: string;
  apiKey: string;
  model: string;
  contextLimit: number;
  contextProfile?: ContextProfile;
  providerName?: string;
  maxOutputTokens?: number;
  observedMaxOutputTokens?: number;
  pricing?: PricingSnapshot;
}

export interface InstructionImprovement {
  workId: string;
  scopeId: string;
  status: 'active' | 'completed' | 'failed';
  snapshot: {
    instruction: string;
    guardrails: TransformationGuardrails;
    targetContext?: {
      targets: Array<{ chapterId: string; baseFingerprint: string }>;
    };
  };
  proposedInstruction?: string;
  startedAt: number;
  updatedAt: number;
  error?: string;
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
  aiChargeConfirmationSuppressed: boolean;
  diagnostics: DiagnosticRecord[];
  userPresets: Record<string, UserPreset>;
  instructionImprovements: Record<string, InstructionImprovement>;
}

interface BackupPayloadV3 {
  version: 3;
  transformations: SavedTransformation[];
  userPresets: UserPreset[];
  provider?: Omit<ProviderSettings, 'apiKey'>;
  paused: boolean;
  notesHidden: boolean;
  onboarded: boolean;
}

type LegacySavedTransformationV2 = Omit<SavedTransformation, 'guardrails'>;

interface BackupPayloadV2 extends Omit<BackupPayloadV3, 'version' | 'transformations' | 'userPresets'> {
  version: 2;
  transformations: LegacySavedTransformationV2[];
}

interface BackupPayloadV1 extends Omit<BackupPayloadV2, 'version' | 'transformations'> {
  version: 1;
  transformations: Array<Omit<LegacySavedTransformationV2, 'enabled' | 'receipt'>>;
}

type SupportedBackup = BackupPayloadV1 | BackupPayloadV2 | BackupPayloadV3;

export interface BackupSummary {
  version: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  transformations: number;
  userPresets: number;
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
  let stateMutation: Promise<unknown> = Promise.resolve();

  async function state(): Promise<PersistedState> {
    const stored = await store.get<PersistedState>(STATE_KEY);
    if (stored) return migratePersistedState(stored);
    return {
      transformations: {},
      paused: false,
      notesHidden: false,
      onboarded: false,
      aiChargeConfirmationSuppressed: false,
      diagnostics: [],
      userPresets: {},
      instructionImprovements: {}
    };
  }

  async function persist(next: PersistedState): Promise<void> {
    await store.set(STATE_KEY, next);
  }

  function serializeStateMutation<T>(operation: () => Promise<T>): Promise<T> {
    const result = stateMutation.then(operation, operation);
    stateMutation = result.then(() => undefined, () => undefined);
    return result;
  }

  return {
    async save(record: SavedTransformation): Promise<void> {
      await serializeStateMutation(async () => {
        const current = await state();
        await persist({ ...current, transformations: { ...current.transformations, [record.workId]: record } });
      });
    },

    async forSource(workId: string, fingerprint: string): Promise<
      { status: 'none' } | { status: 'saved'; record: SavedTransformation } | { status: 'stale'; record: SavedTransformation }
    > {
      const record = (await state()).transformations[workId];
      if (!record) return { status: 'none' };
      return record.sourceFingerprint === fingerprint ? { status: 'saved', record } : { status: 'stale', record };
    },

    async remove(workId: string): Promise<void> {
      await serializeStateMutation(async () => {
        const current = await state();
        const transformations = { ...current.transformations };
        const instructionImprovements = Object.fromEntries(
          Object.entries(current.instructionImprovements)
            .filter(([, improvement]) => improvement.workId !== workId)
        );
        delete transformations[workId];
        await persist({ ...current, transformations, instructionImprovements });
      });
    },

    async setTransformationEnabled(workId: string, enabled: boolean): Promise<SavedTransformation | undefined> {
      return serializeStateMutation(async () => {
        const current = await state();
        const record = current.transformations[workId];
        if (!record) return undefined;
        const updated = { ...record, enabled };
        await persist({ ...current, transformations: { ...current.transformations, [workId]: updated } });
        return updated;
      });
    },

    async saveProvider(provider: ProviderSettings): Promise<void> {
      await serializeStateMutation(async () => {
        const current = await state();
        await persist({ ...current, provider: normalizeProviderSettings(provider) });
      });
    },

    async provider(): Promise<ProviderSettings | undefined> {
      const provider = (await state()).provider;
      return provider ? normalizeProviderSettings(provider) : undefined;
    },

    async clearProviderCredential(): Promise<void> {
      await serializeStateMutation(async () => {
        const current = await state();
        if (!current.provider) return;
        await persist({ ...current, provider: { ...current.provider, apiKey: '' } });
      });
    },

    async setPaused(paused: boolean): Promise<void> {
      await serializeStateMutation(async () => persist({ ...(await state()), paused }));
    },

    async preferences(): Promise<Pick<PersistedState, 'paused' | 'notesHidden' | 'onboarded' | 'aiChargeConfirmationSuppressed'>> {
      const current = await state();
      return {
        paused: current.paused,
        notesHidden: current.notesHidden,
        onboarded: current.onboarded,
        aiChargeConfirmationSuppressed: current.aiChargeConfirmationSuppressed
      };
    },

    async setNotesHidden(notesHidden: boolean): Promise<void> {
      await serializeStateMutation(async () => persist({ ...(await state()), notesHidden }));
    },

    async setOnboarded(onboarded: boolean): Promise<void> {
      await serializeStateMutation(async () => persist({ ...(await state()), onboarded }));
    },

    async setAiChargeConfirmationSuppressed(aiChargeConfirmationSuppressed: boolean): Promise<void> {
      await serializeStateMutation(async () => persist({ ...(await state()), aiChargeConfirmationSuppressed }));
    },

    async instructionImprovement(workId: string, scopeId: string): Promise<InstructionImprovement | undefined> {
      return (await state()).instructionImprovements[instructionImprovementKey(workId, scopeId)];
    },

    async saveInstructionImprovement(improvement: InstructionImprovement): Promise<void> {
      await serializeStateMutation(async () => {
        const current = await state();
        await persist({
          ...current,
          instructionImprovements: {
            ...current.instructionImprovements,
            [instructionImprovementKey(improvement.workId, improvement.scopeId)]: improvement
          }
        });
      });
    },

    async beginInstructionImprovement(
      improvement: InstructionImprovement,
      expectedExistingUpdatedAt?: number
    ): Promise<void> {
      await serializeStateMutation(async () => {
        const current = await state();
        const key = instructionImprovementKey(improvement.workId, improvement.scopeId);
        const existing = current.instructionImprovements[key];
        if (existing?.status === 'completed') {
          if (expectedExistingUpdatedAt === undefined) {
            throw new Error('Confirm replacement of the existing unapplied improved instruction first.');
          }
          if (existing.updatedAt !== expectedExistingUpdatedAt) {
            throw new Error('The unapplied improved instruction changed after confirmation. Review it and try again.');
          }
        }
        await persist({
          ...current,
          instructionImprovements: { ...current.instructionImprovements, [key]: improvement }
        });
      });
    },

    async updateInstructionImprovementProposal(
      workId: string,
      scopeId: string,
      expectedUpdatedAt: number,
      proposedInstruction: string
    ): Promise<InstructionImprovement> {
      return serializeStateMutation(async () => {
        const proposal = proposedInstruction.trim();
        if (!proposal || proposal.length > 10_000) throw new Error('The improved instruction must contain 1–10,000 characters.');
        const current = await state();
        const key = instructionImprovementKey(workId, scopeId);
        const existing = current.instructionImprovements[key];
        if (!existing || existing.status !== 'completed') throw new Error('That Instruction improvement is no longer available.');
        if (existing.updatedAt !== expectedUpdatedAt) throw new Error('That Instruction improvement changed in another popup.');
        const updated = {
          ...existing,
          proposedInstruction: proposal,
          updatedAt: Math.max(Date.now(), existing.updatedAt + 1)
        };
        await persist({
          ...current,
          instructionImprovements: { ...current.instructionImprovements, [key]: updated }
        });
        return updated;
      });
    },

    async removeInstructionImprovement(workId: string, scopeId: string): Promise<void> {
      await serializeStateMutation(async () => {
        const current = await state();
        const instructionImprovements = { ...current.instructionImprovements };
        delete instructionImprovements[instructionImprovementKey(workId, scopeId)];
        await persist({ ...current, instructionImprovements });
      });
    },

    async interruptInstructionImprovements(): Promise<void> {
      await serializeStateMutation(async () => {
        const current = await state();
        const now = Date.now();
        const instructionImprovements = Object.fromEntries(
          Object.entries(current.instructionImprovements).map(([workId, improvement]) => [
            workId,
            improvement.status === 'active'
              ? {
                  ...improvement,
                  status: 'failed' as const,
                  error: 'Instruction improvement was interrupted. Try again to make a new provider request.',
                  updatedAt: now
                }
              : improvement
          ])
        );
        await persist({ ...current, instructionImprovements });
      });
    },

    async recordDiagnostic(record: Omit<DiagnosticRecord, 'at'>): Promise<void> {
      await serializeStateMutation(async () => {
        const current = await state();
        await persist({ ...current, diagnostics: [...current.diagnostics, { ...record, at: new Date().toISOString() }].slice(-50) });
      });
    },

    async diagnostics(): Promise<DiagnosticRecord[]> {
      return (await state()).diagnostics;
    },

    async userPresets(): Promise<UserPreset[]> {
      return sortUserPresets(Object.values((await state()).userPresets));
    },

    async createUserPreset(input: UserPresetInput): Promise<UserPreset> {
      return serializeStateMutation(async () => {
        const validated = validateUserPresetInput(input);
        if (!validated.ok) throw presetValidationError(validated);
        const current = await state();
        const presets = Object.values(current.userPresets);
        if (presets.length >= MAX_USER_PRESETS) throw new Error(`CanonShifter supports at most ${MAX_USER_PRESETS} User presets.`);
        if (userPresetNameExists(validated.value.name, presets)) throw new Error('A User preset with that name already exists.');
        const preset: UserPreset = {
          id: createPresetId(),
          ...validated.value,
          revision: 1
        };
        await persist({ ...current, userPresets: { ...current.userPresets, [preset.id]: preset } });
        return preset;
      });
    },

    async updateUserPreset(id: string, expectedRevision: number, input: UserPresetInput): Promise<UserPreset> {
      return serializeStateMutation(async () => {
        const validated = validateUserPresetInput(input);
        if (!validated.ok) throw presetValidationError(validated);
        const current = await state();
        const existing = current.userPresets[id];
        if (!existing) throw new Error('That User preset no longer exists.');
        if (existing.revision !== expectedRevision) throw new Error('This preset changed in another Preset library. Reload it or save your draft as a new preset.');
        if (userPresetNameExists(validated.value.name, Object.values(current.userPresets), id)) {
          throw new Error('A User preset with that name already exists.');
        }
        const preset: UserPreset = { id, ...validated.value, revision: existing.revision + 1 };
        await persist({ ...current, userPresets: { ...current.userPresets, [id]: preset } });
        return preset;
      });
    },

    async deleteUserPreset(id: string): Promise<boolean> {
      return serializeStateMutation(async () => {
        const current = await state();
        if (!current.userPresets[id]) return false;
        const userPresets = { ...current.userPresets };
        delete userPresets[id];
        await persist({ ...current, userPresets });
        return true;
      });
    },

    async exportBackup(): Promise<string> {
      const current = await state();
      const provider = current.provider
        ? {
            baseUrl: current.provider.baseUrl,
            model: current.provider.model,
            contextLimit: current.provider.contextLimit,
            contextProfile: normalizeContextProfile(current.provider.contextProfile),
            providerName: current.provider.providerName,
            maxOutputTokens: current.provider.maxOutputTokens,
            pricing: current.provider.pricing
          }
        : undefined;
      const backup: BackupPayloadV3 = {
        version: 3,
        transformations: Object.values(current.transformations),
        userPresets: sortUserPresets(Object.values(current.userPresets)),
        provider,
        paused: current.paused,
        notesHidden: current.notesHidden,
        onboarded: current.onboarded
      };
      return JSON.stringify(backup, null, 2);
    },

    async inspectBackup(raw: string): Promise<BackupSummary> {
      const parsed = parseBackup(raw);
      return {
        version: parsed.version,
        transformations: parsed.transformations.length,
        userPresets: parsed.version === 3 ? parsed.userPresets.length : 0
      };
    },

    async restore(raw: string, afterPersist?: (provider: ProviderSettings | undefined, previousProvider: ProviderSettings | undefined) => Promise<void>): Promise<void> {
      const parsed = parseBackup(raw);
      const migrated: SavedTransformation[] = parsed.version === 1
        ? parsed.transformations.map((record) => ({ ...record, enabled: true, receipt: undefined, guardrails: normalizeTransformationGuardrails(undefined) }))
        : parsed.version === 2
          ? parsed.transformations.map((record) => ({ ...record, guardrails: normalizeTransformationGuardrails(undefined) }))
          : parsed.transformations;
      const transformations = Object.fromEntries(migrated.map((record) => [record.workId, record]));
      const userPresets = parsed.version === 3
        ? Object.fromEntries(parsed.userPresets.map((preset) => [preset.id, preset]))
        : {};
      await serializeStateMutation(async () => {
        const current = await state();
        const provider = parsed.provider
          ? normalizeProviderSettings({
              ...parsed.provider,
              apiKey: current.provider && providerOrigin(current.provider.baseUrl) === providerOrigin(parsed.provider.baseUrl)
                ? current.provider.apiKey
                : '',
              providerName: parsed.provider.providerName
            })
          : undefined;
        const next: PersistedState = {
          transformations,
          // Credentials are deliberately never part of a backup. Preserve the
          // local credential when there is one; otherwise retain the imported
          // provider configuration and require the user to enter a key later.
          provider,
          paused: parsed.paused,
          notesHidden: parsed.notesHidden,
          onboarded: parsed.onboarded,
          aiChargeConfirmationSuppressed: current.aiChargeConfirmationSuppressed,
          diagnostics: [],
          userPresets,
          instructionImprovements: {}
        };
        await persist(next);
        try {
          await afterPersist?.(provider, current.provider);
        } catch (error) {
          await persist(current);
          throw error;
        }
      });
    },

    async clearAll(): Promise<void> {
      await serializeStateMutation(async () => store.remove(STATE_KEY));
    }
  };
}

function parseBackup(raw: string): SupportedBackup {
  if (new TextEncoder().encode(raw).byteLength > MAX_BACKUP_BYTES) throw new Error('Backup exceeds 10 MiB limit');
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new Error('Invalid backup JSON'); }
  if (!isBackupV1(parsed) && !isBackupV2(parsed) && !isBackupV3(parsed)) throw new Error('Unsupported backup');
  return parsed;
}

function isBackupV3(value: unknown): value is BackupPayloadV3 {
  if (!isRecord(value) || !hasOnlyKeys(value, ['version', 'transformations', 'userPresets', 'provider', 'paused', 'notesHidden', 'onboarded'])) return false;
  const backup = value as Partial<BackupPayloadV3>;
  return backup.version === 3
    && isTransformationCollection(backup.transformations, isSavedTransformation)
    && isUserPresetCollection(backup.userPresets)
    && hasValidBackupSettings(backup);
}

function isBackupV2(value: unknown): value is BackupPayloadV2 {
  if (!isRecord(value) || !hasOnlyKeys(value, ['version', 'transformations', 'provider', 'paused', 'notesHidden', 'onboarded'])) return false;
  const backup = value as Partial<BackupPayloadV2>;
  return backup.version === 2
    && Array.isArray(backup.transformations)
    && backup.transformations.length <= 1000
    && new Set(backup.transformations.map((record) => isRecord(record) ? record.workId : undefined)).size === backup.transformations.length
    && backup.transformations.every(isV2SavedTransformation)
    && hasValidBackupSettings(backup);
}

function isTransformationCollection<T>(value: unknown, validate: (record: unknown) => record is T): value is T[] {
  return Array.isArray(value)
    && value.length <= 1000
    && new Set(value.map((record) => isRecord(record) ? record.workId : undefined)).size === value.length
    && value.every(validate);
}

function isUserPresetCollection(value: unknown): value is UserPreset[] {
  if (!Array.isArray(value) || value.length > MAX_USER_PRESETS || !value.every(isUserPreset)) return false;
  const ids = new Set(value.map(({ id }) => id));
  const names = new Set(value.map(({ name }) => name.toLocaleLowerCase()));
  return ids.size === value.length && names.size === value.length;
}

function hasValidBackupSettings(value: Partial<BackupPayloadV3 | BackupPayloadV2 | BackupPayloadV1>): boolean {
  return (value.provider === undefined || isBackupProvider(value.provider))
    && typeof value.paused === 'boolean'
    && typeof value.notesHidden === 'boolean'
    && typeof value.onboarded === 'boolean';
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
  if (!isRecord(value) || !hasOnlyKeys(value, ['workId', 'sourceFingerprint', 'transformedHtml', 'instruction', 'guardrails', 'provider', 'model', 'createdAt', 'enabled', 'receipt'])) return false;
  return isSavedTransformationBase(value)
    && isTransformationGuardrails(value.guardrails)
    && typeof value.enabled === 'boolean'
    && (value.receipt === undefined || isReceipt(value.receipt));
}

function isV2SavedTransformation(value: unknown): value is LegacySavedTransformationV2 {
  return isRecord(value)
    && hasOnlyKeys(value, ['workId', 'sourceFingerprint', 'transformedHtml', 'instruction', 'provider', 'model', 'createdAt', 'enabled', 'receipt'])
    && isSavedTransformationBase(value)
    && typeof value.enabled === 'boolean'
    && (value.receipt === undefined || isReceipt(value.receipt));
}

function isV1SavedTransformation(value: unknown): value is Omit<LegacySavedTransformationV2, 'enabled' | 'receipt'> {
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
  if (!isRecord(value) || !hasOnlyKeys(value, ['baseUrl', 'model', 'contextLimit', 'contextProfile', 'providerName', 'maxOutputTokens', 'pricing'])) return false;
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
    && (value.contextProfile === undefined || normalizeContextProfile(value.contextProfile) === value.contextProfile)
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
    && hasOnlyKeys(value, ['usage', 'pricing', 'calculatedTokenCostUsd', 'providerReportedChargeUsd', 'calls'])
    && isUsage(value.usage)
    && (value.pricing === undefined || isPricing(value.pricing))
    && (value.calculatedTokenCostUsd === undefined || isNonNegativeFinite(value.calculatedTokenCostUsd))
    && (value.providerReportedChargeUsd === undefined || isNonNegativeFinite(value.providerReportedChargeUsd))
    && (value.calls === undefined || (Array.isArray(value.calls) && value.calls.length <= 1000 && value.calls.every(isCallReceipt)));
}

function isCallReceipt(value: unknown): boolean {
  return isRecord(value)
    && hasOnlyKeys(value, ['phase', 'sectionOrdinal', 'usage', 'calculatedTokenCostUsd', 'providerReportedChargeUsd'])
    && ['chapter-planning', 'chapter-generation', 'section-generation', 'seam-review', 'seam-repair', 'adherence-review', 'adherence-repair'].includes(String(value.phase))
    && (value.sectionOrdinal === undefined || isPositiveInteger(value.sectionOrdinal))
    && isUsage(value.usage)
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
  const userPresets = stored.userPresets ?? {};
  const presetEntries = Object.entries(userPresets);
  if (!isUserPresetCollection(presetEntries.map(([, preset]) => preset))
    || presetEntries.some(([key, preset]) => key !== preset.id)) {
    throw new Error('Stored User presets are invalid. Restore a valid backup or clear CanonShifter data.');
  }
  return {
    ...stored,
    transformations: Object.fromEntries(Object.entries(stored.transformations ?? {}).map(([workId, record]) => [
      workId,
      { ...record, enabled: typeof record.enabled === 'boolean' ? record.enabled : true, guardrails: normalizeTransformationGuardrails(record.guardrails) }
    ])),
    diagnostics: stored.diagnostics ?? [],
    userPresets,
    aiChargeConfirmationSuppressed: stored.aiChargeConfirmationSuppressed === true,
    instructionImprovements: Object.fromEntries(
      Object.entries(stored.instructionImprovements ?? {}).filter(([key, improvement]) =>
        typeof improvement.scopeId === 'string'
        && improvement.scopeId.length > 0
        && improvement.scopeId.length <= 200
        && key === instructionImprovementKey(improvement.workId, improvement.scopeId)
        && improvement.snapshot?.instruction?.trim()
        && improvement.snapshot.instruction.length <= 10_000
        && isTransformationGuardrails(improvement.snapshot.guardrails)
        && (improvement.snapshot.targetContext === undefined
          || isInstructionImprovementTargetSnapshot(improvement.snapshot.targetContext))
        && ['active', 'completed', 'failed'].includes(improvement.status)
      )
    ),
    provider: stored.provider ? normalizeProviderSettings(stored.provider) : undefined
  };
}

function normalizeProviderSettings(provider: ProviderSettings): ProviderSettings {
  const observedMaxOutputTokens = isPositiveInteger(provider.observedMaxOutputTokens)
    ? provider.maxOutputTokens === undefined
      ? provider.observedMaxOutputTokens
      : Math.min(provider.maxOutputTokens, provider.observedMaxOutputTokens)
    : undefined;
  return {
    ...provider,
    contextProfile: normalizeContextProfile(provider.contextProfile),
    providerName: provider.providerName,
    observedMaxOutputTokens
  };
}

function instructionImprovementKey(workId: string, scopeId: string): string {
  return JSON.stringify([workId, scopeId]);
}

function isInstructionImprovementTargetSnapshot(value: unknown): boolean {
  if (!isRecord(value) || !hasOnlyKeys(value, ['targets']) || !Array.isArray(value.targets) || value.targets.length === 0) {
    return false;
  }
  const chapterIds = new Set<string>();
  return value.targets.every((target) => {
    if (!isRecord(target)
      || !hasOnlyKeys(target, ['chapterId', 'baseFingerprint'])
      || typeof target.chapterId !== 'string'
      || !target.chapterId
      || target.chapterId.length > 1_000
      || typeof target.baseFingerprint !== 'string'
      || !target.baseFingerprint
      || target.baseFingerprint.length > 1_000
      || chapterIds.has(target.chapterId)) return false;
    chapterIds.add(target.chapterId);
    return true;
  });
}

function presetValidationError(validation: Exclude<ReturnType<typeof validateUserPresetInput>, { ok: true }>): Error {
  if (validation.reason === 'placeholder') return new Error('Remove the {{text}} placeholder; CanonShifter supplies story text separately.');
  if (validation.reason === 'required') return new Error(`${validation.field === 'name' ? 'Preset name' : 'Preset instruction'} is required.`);
  if (validation.reason === 'too-long') return new Error(`${validation.field === 'name' ? 'Preset name' : 'Preset instruction'} is too long.`);
  return new Error('Preset guardrails are invalid.');
}

function createPresetId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `preset-${Date.now()}-${Math.random().toString(36).slice(2)}`;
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
