import { describe, expect, it } from 'vitest';
import { createMemoryStore, createRetentionService, type SavedTransformation } from '../src/retention/service';

const record: SavedTransformation = {
  workId: '12345',
  sourceFingerprint: 'a'.repeat(64),
  transformedHtml: '<p>Changed.</p>',
  instruction: 'Change it',
  provider: 'NanoGPT',
  model: 'test-model',
  createdAt: '2026-07-20T00:00:00.000Z'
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
    expect(JSON.parse(backup).transformations).toHaveLength(1);
    await expect(service.restore('{"version":999}')).rejects.toThrow('Unsupported backup');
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
});
