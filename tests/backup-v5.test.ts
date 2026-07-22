import { describe, expect, it } from 'vitest';
import { createV5Backup, readV5Backup } from '../src/backup/archive';
import type { ChapterVersion } from '../src/storage/story-data';
import { DEFAULT_TRANSFORMATION_GUARDRAILS } from '../src/transformation/service';

const settings = JSON.stringify({ version: 3, transformations: [], userPresets: [], paused: false, notesHidden: false, onboarded: true });
const first: ChapterVersion = {
  workId: '12345', chapterId: '77', versionId: '11111111-1111-4111-8111-111111111111', versionNumber: 1,
  sourceFingerprint: 'a'.repeat(64), transformedHtml: '<p>First.</p>', instruction: 'Polish.',
  guardrails: { ...DEFAULT_TRANSFORMATION_GUARDRAILS }, provider: 'NanoGPT', model: 'mimo',
  createdAt: '2026-07-21T12:00:00.000Z', rangeJobId: 'job', adherence: 'passed'
};
const second: ChapterVersion = { ...first, versionId: '22222222-2222-4222-8222-222222222222', versionNumber: 2, parentVersionId: first.versionId, transformedHtml: '<p>Second.</p>' };

describe('V5 backup archive', () => {
  it('round trips exact lineage and reading selections', async () => {
    const archive = await createV5Backup(settings, [first, second], [{ workId: '12345', chapterId: '77', versionId: second.versionId }], { '12345': false });
    const restored = await readV5Backup(archive);
    expect(restored.summary).toEqual({ version: 5, transformations: 2, userPresets: 0 });
    expect(restored.versions).toEqual([first, second]);
    expect(restored.selections).toEqual([{ workId: '12345', chapterId: '77', versionId: second.versionId }]);
    expect(restored.workEnablement).toEqual({ '12345': false });
  });

  it('rejects a dangling parent before export', async () => {
    await expect(createV5Backup(settings, [{ ...second, parentVersionId: 'missing' }], [], { '12345': true })).rejects.toThrow('parent');
  });

  it('rejects hostile metadata, identities, graphs, counters, and selections', async () => {
    await expect(createV5Backup(JSON.stringify({ version: 3, transformations: [], userPresets: [], padding: 'x'.repeat(2 * 1024 * 1024) }), [], [], {})).rejects.toThrow('metadata');
    await expect(createV5Backup(settings, [first, { ...second, versionId: first.versionId }], [], { '12345': true })).rejects.toThrow('Duplicate');
    await expect(createV5Backup(settings, [
      { ...first, parentVersionId: second.versionId },
      { ...second, parentVersionId: first.versionId }
    ], [], { '12345': true })).rejects.toThrow('cycle');
    await expect(createV5Backup(settings, [first, { ...second, chapterId: '88', parentVersionId: first.versionId }], [], { '12345': true })).rejects.toThrow('different lineage');
    await expect(createV5Backup(settings, [first], [], { '12345': true }, [{ workId: '12345', chapterId: '77', nextVersionNumber: 1 }])).rejects.toThrow('counter');
    await expect(createV5Backup(settings, [first], [{ workId: '12345', chapterId: '77', versionId: 'missing' }], { '12345': true })).rejects.toThrow('selection');
  });
});
