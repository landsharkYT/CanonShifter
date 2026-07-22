import { describe, expect, it } from 'vitest';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { createV4Backup, readV4Backup } from '../src/backup/archive';
import type { SavedChapterResult } from '../src/storage/story-data';
import { DEFAULT_TRANSFORMATION_GUARDRAILS } from '../src/transformation/service';

const result: SavedChapterResult = {
  workId: '12345', chapterId: '77', sourceFingerprint: 'a'.repeat(64), transformedHtml: '<p>Changed.</p>',
  instruction: 'Polish.', guardrails: { ...DEFAULT_TRANSFORMATION_GUARDRAILS }, provider: 'NanoGPT', model: 'mimo',
  createdAt: '2026-07-21T12:00:00.000Z', rangeJobId: 'job', adherence: 'passed'
};
const settings = JSON.stringify({ version: 3, transformations: [], userPresets: [], paused: false, notesHidden: false, onboarded: true });

describe('V4 backup archive', () => {
  it('round trips bounded chapter entries with hashes and work enablement', async () => {
    const archive = await createV4Backup(settings, [result], { '12345': false });
    expect(Object.keys(unzipSync(new Uint8Array(archive)))).toEqual(['settings.json', 'chapter-12345--77.json', 'manifest.json']);
    const restored = await readV4Backup(archive);
    expect(restored.summary).toEqual({ version: 4, transformations: 1, userPresets: 0 });
    expect(restored.chapterResults).toEqual([result]);
    expect(restored.workEnablement).toEqual({ '12345': false });
  });

  it('rejects unknown and traversal entries before restore', async () => {
    const malicious = zipSync({ '../escape.json': [strToU8('{}'), { level: 0 }] });
    await expect(readV4Backup(malicious)).rejects.toThrow('entry path');
  });

  it('rejects unknown chapter-result fields instead of silently accepting them', async () => {
    await expect(createV4Backup(settings, [{ ...result, unexpected: true } as typeof result], { '12345': true }))
      .rejects.toThrow('unknown fields');
  });
});
