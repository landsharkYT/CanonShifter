import { describe, expect, it } from 'vitest';
import { unzipSync } from 'fflate';
import { createV7Backup, readV7Backup } from '../src/backup/v7';
import type { ChapterVersion } from '../src/storage/story-data';
import { DEFAULT_TRANSFORMATION_GUARDRAILS } from '../src/transformation/service';

const settings = JSON.stringify({ version: 3, transformations: [], userPresets: [], paused: false, notesHidden: false, onboarded: true });
const version: ChapterVersion = {
  workId: 'fanfiction-net:9001',
  chapterId: '2',
  versionId: '11111111-1111-4111-8111-111111111111',
  versionNumber: 1,
  sourceFingerprint: 'a'.repeat(64),
  transformedHtml: '<p>Changed.</p>',
  instruction: 'Polish.',
  guardrails: { ...DEFAULT_TRANSFORMATION_GUARDRAILS },
  provider: 'NanoGPT',
  model: 'mimo',
  createdAt: '2026-07-26T12:00:00.000Z',
  rangeJobId: 'job',
  adherence: 'passed'
};

describe('V7 source-qualified backup archive', () => {
  it('round trips FFN identity through generated archive paths', async () => {
    const archive = await createV7Backup(
      settings,
      [version],
      [{ workId: version.workId, chapterId: '2', versionId: version.versionId }],
      [{ workId: version.workId, chapterId: '2', ordinal: 2, title: 'Chapter Two' }],
      [{ workId: version.workId, sourceId: 'fanfiction-net', nativeWorkId: '9001', title: 'Synthetic Story' }],
      { [version.workId]: true },
      [{ workId: version.workId, chapterId: '2', nextVersionNumber: 2 }]
    );
    const paths = Object.keys(unzipSync(new Uint8Array(archive)));
    expect(paths).toContain('records/version-000001.json');
    expect(paths.every((path) => !path.includes('fanfiction-net') && !path.includes('9001'))).toBe(true);

    const restored = await readV7Backup(archive);
    expect(restored.summary).toEqual({ version: 7, transformations: 1, userPresets: 0 });
    expect(restored.versions).toEqual([version]);
    expect(restored.workDescriptors).toEqual([
      { workId: version.workId, sourceId: 'fanfiction-net', nativeWorkId: '9001', title: 'Synthetic Story' }
    ]);
  });

  it('preserves a valid unknown source as inert descriptor data', async () => {
    const dormant = { ...version, workId: 'future-source:opaque-work' };
    const archive = await createV7Backup(
      settings,
      [dormant],
      [],
      [{ workId: dormant.workId, chapterId: '2', ordinal: 2, title: 'Dormant Chapter' }],
      [{ workId: dormant.workId, sourceId: 'future-source', nativeWorkId: 'opaque-work', title: 'Dormant Work' }],
      { [dormant.workId]: false },
      [{ workId: dormant.workId, chapterId: '2', nextVersionNumber: 2 }]
    );

    await expect(readV7Backup(archive)).resolves.toMatchObject({
      workDescriptors: [{ sourceId: 'future-source', nativeWorkId: 'opaque-work' }]
    });
  });
});
