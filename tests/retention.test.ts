import { describe, expect, it, vi } from 'vitest';
import { createMemoryStore, createRetentionService, type SavedTransformation } from '../src/retention/service';
import { DEFAULT_TRANSFORMATION_GUARDRAILS } from '../src/transformation/service';

const record: SavedTransformation = {
  workId: '12345',
  sourceFingerprint: 'a'.repeat(64),
  transformedHtml: '<p>Changed.</p>',
  instruction: 'Change it',
  guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS,
  provider: 'NanoGPT',
  model: 'test-model',
  createdAt: '2026-07-20T00:00:00.000Z',
  enabled: true
};

describe('retention service', () => {
  it('restores only a transformation whose source fingerprint still matches', async () => {
    const service = createRetentionService(createMemoryStore());
    await service.save(record);

    expect(await service.forSource('12345', 'a'.repeat(64))).toEqual({ status: 'saved', record });
    expect(await service.forSource('12345', 'b'.repeat(64))).toEqual({ status: 'stale', record });
  });

  it('exports a credential-free backup and rejects an unsupported restore', async () => {
    const service = createRetentionService(createMemoryStore());
    await service.save(record);
    await service.saveProvider({ baseUrl: 'https://nano-gpt.com/api/v1', apiKey: 'secret', model: 'test-model', contextLimit: 128000 });

    const backup = await service.exportBackup();
    expect(backup).not.toContain('secret');
    expect(JSON.parse(backup)).toMatchObject({
      version: 3, transformations: [{ enabled: true }], userPresets: [], provider: { contextProfile: '1m' }
    });
    await expect(service.restore('{"version":999}')).rejects.toThrow('Unsupported backup');
  });

  it('imports V1 transformations as enabled without a receipt', async () => {
    const service = createRetentionService(createMemoryStore());
    const v1Record = { ...record } as Partial<SavedTransformation>;
    delete v1Record.enabled;
    delete v1Record.guardrails;

    await service.restore(JSON.stringify({
      version: 1,
      transformations: [v1Record],
      paused: false,
      notesHidden: false,
      onboarded: true
    }));

    await expect(service.forSource(record.workId, record.sourceFingerprint)).resolves.toEqual({
      status: 'saved', record: { ...record, receipt: undefined }
    });
  });

  it('retains enablement and a provider usage receipt in a V3 backup', async () => {
    const service = createRetentionService(createMemoryStore());
    await service.save({
      ...record,
      enabled: false,
      receipt: {
        usage: { promptTokens: 100, completionTokens: 50, totalTokens: 150, cachedTokens: 10, reasoningTokens: 5 },
        pricing: { currency: 'USD', unit: 'per_million_tokens', inputPerMillion: 1, outputPerMillion: 2, retrievedAt: '2026-07-20T00:00:00.000Z' },
        calculatedTokenCostUsd: 0.0002
      }
    });

    const backup = await service.exportBackup();
    const target = createRetentionService(createMemoryStore());
    await target.restore(backup);

    await expect(target.forSource(record.workId, record.sourceFingerprint)).resolves.toMatchObject({
      status: 'saved', record: { enabled: false, receipt: { usage: { totalTokens: 150 }, calculatedTokenCostUsd: 0.0002 } }
    });
  });

  it('does not apply User preset placeholder rules to saved transformation instructions', async () => {
    const source = createRetentionService(createMemoryStore());
    await source.save({ ...record, instruction: 'Explain the literal token {{text}}.' });
    const target = createRetentionService(createMemoryStore());

    await target.restore(await source.exportBackup());

    await expect(target.forSource(record.workId, record.sourceFingerprint)).resolves.toMatchObject({
      status: 'saved', record: { instruction: 'Explain the literal token {{text}}.' }
    });
  });

  it('creates, sorts, updates, and deletes User presets with revision checks', async () => {
    const service = createRetentionService(createMemoryStore());
    const zebra = await service.createUserPreset({ name: 'Zebra', instruction: 'Change it.', guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS });
    const alpha = await service.createUserPreset({ name: 'alpha', instruction: 'Fix it.', guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS });

    expect((await service.userPresets()).map(({ name }) => name)).toEqual(['alpha', 'Zebra']);
    const updated = await service.updateUserPreset(zebra.id, zebra.revision, {
      name: 'Beta', instruction: 'Change it carefully.', guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS
    });
    expect(updated.revision).toBe(2);
    await expect(service.updateUserPreset(zebra.id, zebra.revision, {
      name: 'Stale', instruction: 'Overwrite it.', guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS
    })).rejects.toThrow('changed in another Preset library');
    await expect(service.createUserPreset({
      name: 'ALPHA', instruction: 'Duplicate.', guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS
    })).rejects.toThrow('already exists');

    await service.deleteUserPreset(alpha.id);
    expect((await service.userPresets()).map(({ name }) => name)).toEqual(['Beta']);
  });

  it('serializes User preset and preference writes without losing either update', async () => {
    const memory = createMemoryStore();
    const store = {
      get: memory.get,
      remove: memory.remove,
      async set<T>(key: string, value: T) {
        await Promise.resolve();
        await memory.set(key, value);
      }
    };
    const service = createRetentionService(store);

    await Promise.all([
      service.createUserPreset({ name: 'Concurrent', instruction: 'Keep both writes.', guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS }),
      service.setPaused(true)
    ]);

    expect((await service.userPresets()).map(({ name }) => name)).toEqual(['Concurrent']);
    expect(await service.preferences()).toMatchObject({ paused: true });
  });

  it('retains separate unapplied Instruction improvements for Quick and Range drafts without adding them to backups', async () => {
    const service = createRetentionService(createMemoryStore());
    const proposal = {
      workId: '12345',
      scopeId: 'quick:7',
      status: 'completed' as const,
      snapshot: { instruction: 'Make it warmer.', guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS },
      proposedInstruction: 'Increase the warmth of the prose while preserving its meaning.',
      startedAt: 1,
      updatedAt: 2
    };

    await service.saveInstructionImprovement(proposal);
    await service.saveInstructionImprovement({
      ...proposal,
      scopeId: 'range',
      proposedInstruction: 'Use one consistent emotional progression across the selected chapters.'
    });
    await service.setAiChargeConfirmationSuppressed(true);

    await expect(service.instructionImprovement('12345', 'quick:7')).resolves.toEqual(proposal);
    await expect(service.instructionImprovement('12345', 'range')).resolves.toMatchObject({
      scopeId: 'range',
      proposedInstruction: 'Use one consistent emotional progression across the selected chapters.'
    });
    const edited = await service.updateInstructionImprovementProposal(
      '12345',
      'quick:7',
      proposal.updatedAt,
      'Increase warmth while preserving meaning.'
    );
    await expect(service.instructionImprovement('12345', 'quick:7')).resolves.toEqual(edited);
    await expect(service.beginInstructionImprovement({
      ...proposal,
      status: 'active',
      proposedInstruction: undefined,
      updatedAt: 4
    }, edited.updatedAt - 1)).rejects.toThrow('changed after confirmation');
    await expect(service.instructionImprovement('12345', 'quick:7')).resolves.toEqual(edited);
    await expect(service.preferences()).resolves.toMatchObject({ aiChargeConfirmationSuppressed: true });
    const backup = await service.exportBackup();
    expect(backup).not.toContain('Increase the warmth');
    expect(backup).not.toContain('Increase warmth');

    await service.remove('12345');
    await expect(service.instructionImprovement('12345', 'quick:7')).resolves.toBeUndefined();
    await expect(service.instructionImprovement('12345', 'range')).resolves.toBeUndefined();
  });

  it('marks an orphaned active Instruction improvement as failed without retrying it', async () => {
    const service = createRetentionService(createMemoryStore());
    await service.saveInstructionImprovement({
      workId: '12345',
      scopeId: 'quick:7',
      status: 'active',
      snapshot: { instruction: 'Clarify this.', guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS },
      startedAt: 1,
      updatedAt: 1
    });

    await service.interruptInstructionImprovements();

    await expect(service.instructionImprovement('12345', 'quick:7')).resolves.toMatchObject({
      status: 'failed',
      error: 'Instruction improvement was interrupted. Try again to make a new provider request.'
    });
  });

  it('rejects retained User presets whose map key does not match their stable ID', async () => {
    const memory = createMemoryStore();
    const source = createRetentionService(memory);
    const preset = await source.createUserPreset({ name: 'Mapped', instruction: 'Keep the identity canonical.', guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS });
    const stored = await memory.get<Record<string, unknown>>('canonshifter-state-v1');
    await memory.set('canonshifter-state-v1', { ...stored, userPresets: { 'wrong-map-key': preset } });

    await expect(source.userPresets()).rejects.toThrow('Stored User presets are invalid');
  });

  it('backs up User presets in V3 and treats V2 as an empty preset collection', async () => {
    const service = createRetentionService(createMemoryStore());
    await service.createUserPreset({ name: 'Cleanup', instruction: 'Clean it.', guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS });
    const exported = JSON.parse(await service.exportBackup());
    expect(exported).toMatchObject({ version: 3, userPresets: [{ name: 'Cleanup', revision: 1 }] });

    const v2 = { ...exported, version: 2 };
    delete v2.userPresets;
    await service.restore(JSON.stringify(v2));
    expect(await service.userPresets()).toEqual([]);
  });

  it('rejects an invalid User preset without replacing current data', async () => {
    const service = createRetentionService(createMemoryStore());
    await service.createUserPreset({ name: 'Keep me', instruction: 'Keep it.', guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS });
    const backup = JSON.parse(await service.exportBackup());
    backup.userPresets = [{ ...backup.userPresets[0], instruction: '{{text}}' }];

    await expect(service.restore(JSON.stringify(backup))).rejects.toThrow('Unsupported backup');
    expect((await service.userPresets()).map(({ name }) => name)).toEqual(['Keep me']);
  });

  it('previews a valid backup before replacement', async () => {
    const service = createRetentionService(createMemoryStore());
    const backup = JSON.parse(await service.exportBackup());
    backup.userPresets = [];
    expect(await service.inspectBackup(JSON.stringify(backup))).toEqual({ version: 3, transformations: 0, userPresets: 0 });
  });

  it('changes enablement without deleting the saved transformation', async () => {
    const service = createRetentionService(createMemoryStore());
    await service.save(record);

    await service.setTransformationEnabled(record.workId, false);

    await expect(service.forSource(record.workId, record.sourceFingerprint)).resolves.toMatchObject({
      status: 'saved', record: { enabled: false }
    });
  });

  it('replaces and deletes a transformation explicitly', async () => {
    const service = createRetentionService(createMemoryStore());
    await service.save(record);
    await service.save({ ...record, transformedHtml: '<p>Replacement.</p>', instruction: 'Replace it' });
    await expect(service.forSource(record.workId, record.sourceFingerprint)).resolves.toMatchObject({
      status: 'saved', record: { transformedHtml: '<p>Replacement.</p>' }
    });
    await service.remove(record.workId);
    await expect(service.forSource(record.workId, record.sourceFingerprint)).resolves.toEqual({ status: 'none' });
  });

  it('keeps the previous record when a storage write fails', async () => {
    const memory = createMemoryStore();
    let rejectWrites = false;
    const store = {
      get: memory.get,
      remove: memory.remove,
      async set<T>(key: string, value: T) {
        if (rejectWrites) throw new Error('quota exceeded');
        await memory.set(key, value);
      }
    };
    const service = createRetentionService(store);
    await service.save(record);
    rejectWrites = true;

    await expect(service.save({ ...record, transformedHtml: '<p>Lost replacement.</p>' })).rejects.toThrow('quota exceeded');
    rejectWrites = false;
    await expect(service.forSource(record.workId, record.sourceFingerprint)).resolves.toEqual({ status: 'saved', record });
  });

  it('migrates existing local V1 state before use', async () => {
    const store = createMemoryStore();
    const v1Record = { ...record } as Partial<SavedTransformation>;
    delete v1Record.enabled;
    await store.set('canonshifter-state-v1', {
      transformations: { [record.workId]: v1Record }, paused: false, notesHidden: false, onboarded: true, diagnostics: []
    });
    const service = createRetentionService(store);

    await expect(service.forSource(record.workId, record.sourceFingerprint)).resolves.toMatchObject({
      status: 'saved', record: { enabled: true }
    });
  });

  it('imports provider configuration without importing a credential', async () => {
    const source = createRetentionService(createMemoryStore());
    await source.saveProvider({ baseUrl: 'https://nano-gpt.com/api/v1', apiKey: 'secret', model: 'test-model', contextLimit: 128000 });
    const backup = await source.exportBackup();

    const target = createRetentionService(createMemoryStore());
    await target.restore(backup);

    await expect(target.provider()).resolves.toEqual({
      baseUrl: 'https://nano-gpt.com/api/v1', apiKey: '', model: 'test-model', contextLimit: 128000, contextProfile: '1m', providerName: undefined
    });
  });

  it('does not carry a stored credential to a different provider origin during restore', async () => {
    const service = createRetentionService(createMemoryStore());
    await service.saveProvider({ baseUrl: 'https://old.example/v1', apiKey: 'old-secret', model: 'old', contextLimit: 8000 });
    const backup = JSON.stringify({
      version: 1,
      transformations: [],
      provider: { baseUrl: 'https://new.example/v1', model: 'new', contextLimit: 8000 },
      paused: false,
      notesHidden: false,
      onboarded: true
    });

    await service.restore(backup);

    await expect(service.provider()).resolves.toMatchObject({ baseUrl: 'https://new.example/v1', apiKey: '' });
  });

  it('does not run restore side effects when replacement storage fails', async () => {
    const memory = createMemoryStore();
    let rejectWrites = false;
    const store = {
      get: memory.get,
      remove: memory.remove,
      async set<T>(key: string, value: T) {
        if (rejectWrites) throw new Error('quota exceeded');
        await memory.set(key, value);
      }
    };
    const service = createRetentionService(store);
    await service.saveProvider({ baseUrl: 'https://old.example/v1', apiKey: 'secret', model: 'old', contextLimit: 8000 });
    const sideEffect = vi.fn(async () => undefined);
    rejectWrites = true;

    await expect(service.restore(JSON.stringify({
      version: 1,
      transformations: [],
      provider: { baseUrl: 'https://new.example/v1', model: 'new', contextLimit: 8000 },
      paused: false,
      notesHidden: false,
      onboarded: true
    }), sideEffect)).rejects.toThrow('quota exceeded');

    expect(sideEffect).not.toHaveBeenCalled();
    rejectWrites = false;
    await expect(service.provider()).resolves.toMatchObject({ baseUrl: 'https://old.example/v1', apiKey: 'secret' });
  });

  it('removes existing provider configuration when the restored backup omits it', async () => {
    const service = createRetentionService(createMemoryStore());
    await service.saveProvider({ baseUrl: 'https://old.example/v1', apiKey: 'old-secret', model: 'old', contextLimit: 8000 });

    await service.restore(JSON.stringify({
      version: 1,
      transformations: [],
      paused: false,
      notesHidden: false,
      onboarded: true
    }));

    await expect(service.provider()).resolves.toBeUndefined();
  });

  it('clears only the provider credential', async () => {
    const service = createRetentionService(createMemoryStore());
    await service.saveProvider({
      baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'fiction-model', contextLimit: 8000
    });
    await service.save(record);

    await service.clearProviderCredential();

    await expect(service.provider()).resolves.toEqual({
      baseUrl: 'https://provider.example/v1', apiKey: '', model: 'fiction-model', contextLimit: 8000,
      contextProfile: '1m', providerName: undefined
    });
    await expect(service.forSource(record.workId, record.sourceFingerprint)).resolves.toMatchObject({ status: 'saved' });
  });

  it('rejects a backup containing unknown or credential-like fields', async () => {
    const service = createRetentionService(createMemoryStore());
    const backup = JSON.stringify({
      version: 1,
      transformations: [{ ...record, apiKey: 'must-not-import' }],
      paused: false,
      notesHidden: false,
      onboarded: true
    });

    await expect(service.restore(backup)).rejects.toThrow('Unsupported backup');
  });

  it('rejects V2-only provider metadata when it is labeled as schema V1', async () => {
    const service = createRetentionService(createMemoryStore());
    await expect(service.restore(JSON.stringify({
      version: 1,
      transformations: [],
      provider: { baseUrl: 'https://nano-gpt.com/api/v1', model: 'model', contextLimit: 8000, maxOutputTokens: 1000 },
      paused: false,
      notesHidden: false,
      onboarded: true
    }))).rejects.toThrow('Unsupported backup');
  });

  it('rejects duplicate work IDs and insecure imported provider endpoints', async () => {
    const service = createRetentionService(createMemoryStore());
    const base = { version: 1, paused: false, notesHidden: false, onboarded: true };

    await expect(service.restore(JSON.stringify({ ...base, transformations: [record, record] }))).rejects.toThrow('Unsupported backup');
    await expect(service.restore(JSON.stringify({
      ...base,
      transformations: [],
      provider: { baseUrl: 'http://provider.example/v1', model: 'model', contextLimit: 8000 }
    }))).rejects.toThrow('Unsupported backup');
  });

  it('rejects a backup larger than 10 MiB before parsing it', async () => {
    const service = createRetentionService(createMemoryStore());
    const oversized = JSON.stringify({
      version: 1,
      transformations: [],
      paused: false,
      notesHidden: false,
      onboarded: true,
      padding: 'x'.repeat(10 * 1024 * 1024)
    });

    await expect(service.restore(oversized)).rejects.toThrow('Backup exceeds 10 MiB limit');
  });

  it('rejects imported transformed markup that is not already safe', async () => {
    const service = createRetentionService(createMemoryStore());
    const backup = JSON.stringify({
      version: 1,
      transformations: [{ ...record, transformedHtml: '<p onclick="steal()">Changed.</p>' }],
      paused: false,
      notesHidden: false,
      onboarded: true
    });

    await expect(service.restore(backup)).rejects.toThrow('Unsupported backup');
  });

  it('rejects a backup containing more than 1,000 transformations', async () => {
    const service = createRetentionService(createMemoryStore());
    const backup = JSON.stringify({
      version: 1,
      transformations: Array.from({ length: 1001 }, (_, index) => ({ ...record, workId: String(index + 1) })),
      paused: false,
      notesHidden: false,
      onboarded: true
    });

    await expect(service.restore(backup)).rejects.toThrow('Unsupported backup');
  });

  it('rejects transformed markup larger than 2 MiB in one record', async () => {
    const service = createRetentionService(createMemoryStore());
    const backup = JSON.stringify({
      version: 1,
      transformations: [{ ...record, transformedHtml: `<p>${'x'.repeat(2 * 1024 * 1024)}</p>` }],
      paused: false,
      notesHidden: false,
      onboarded: true
    });

    await expect(service.restore(backup)).rejects.toThrow('Unsupported backup');
  });
});
