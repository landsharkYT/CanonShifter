import { describe, expect, it } from 'vitest';
import { createMemoryStore, createRetentionService, type SavedTransformation } from '../src/retention/service';

const record: SavedTransformation = {
  workId: '12345',
  sourceFingerprint: 'a'.repeat(64),
  transformedHtml: '<p>Changed.</p>',
  instruction: 'Change it',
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
    expect(JSON.parse(backup)).toMatchObject({ version: 2, transformations: [{ enabled: true }] });
    await expect(service.restore('{"version":999}')).rejects.toThrow('Unsupported backup');
  });

  it('imports V1 transformations as enabled without a receipt', async () => {
    const service = createRetentionService(createMemoryStore());
    const v1Record = { ...record } as Partial<SavedTransformation>;
    delete v1Record.enabled;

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

  it('retains enablement and a provider usage receipt in a V2 backup', async () => {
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
      baseUrl: 'https://nano-gpt.com/api/v1', apiKey: '', model: 'test-model', contextLimit: 128000, providerName: undefined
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
      baseUrl: 'https://provider.example/v1', apiKey: '', model: 'fiction-model', contextLimit: 8000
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
