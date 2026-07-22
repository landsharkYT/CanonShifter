import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync } from 'fflate';
import { createV6Backup, readV6Backup, zipStored } from '../src/backup/archive';
import type { ChapterDescriptor, ChapterVersion } from '../src/storage/story-data';
import { DEFAULT_TRANSFORMATION_GUARDRAILS } from '../src/transformation/service';

const settings = JSON.stringify({ version: 3, transformations: [], userPresets: [], paused: false, notesHidden: false, onboarded: true });
const version: ChapterVersion = {
  workId: '12345', chapterId: '77', versionId: '11111111-1111-4111-8111-111111111111', versionNumber: 1,
  sourceFingerprint: 'a'.repeat(64), transformedHtml: '<p>First.</p>', instruction: 'Polish.',
  guardrails: { ...DEFAULT_TRANSFORMATION_GUARDRAILS }, provider: 'NanoGPT', model: 'mimo',
  createdAt: '2026-07-21T12:00:00.000Z', rangeJobId: 'job', adherence: 'passed'
};
const descriptor: ChapterDescriptor = { workId: '12345', chapterId: '77', ordinal: 4, title: 'The Last-Seen Title' };

describe('V6 backup archive', () => {
  it('round trips chapter descriptors with exact version history', async () => {
    const archive = await createV6Backup(
      settings, [version], [{ workId: '12345', chapterId: '77', versionId: version.versionId }], [descriptor], { '12345': true }
    );
    const restored = await readV6Backup(archive);

    expect(restored.summary).toEqual({ version: 6, transformations: 1, userPresets: 0 });
    expect(restored.versions).toEqual([version]);
    expect(restored.descriptors).toEqual([descriptor]);
    expect(restored.versionCounters).toEqual([{ workId: '12345', chapterId: '77', nextVersionNumber: 2 }]);
  });

  it('requires exactly one bounded descriptor for every retained chapter lineage', async () => {
    await expect(createV6Backup(settings, [version], [], [], { '12345': true })).rejects.toThrow('descriptor');
    await expect(createV6Backup(settings, [version], [], [descriptor, descriptor], { '12345': true })).rejects.toThrow('descriptor');
    await expect(createV6Backup(settings, [version], [], [{ ...descriptor, title: 'x'.repeat(10_001) }], { '12345': true })).rejects.toThrow('descriptor');
  });

  it('rejects hostile archives after validating their hashes', async () => {
    const second = { ...version, chapterId: '88', versionId: '22222222-2222-4222-8222-222222222222' };
    const archive = await createV6Backup(
      settings, [version, second], [], [descriptor, { workId: '12345', chapterId: '88', ordinal: 5, title: 'Next' }], { '12345': true }
    );

    await expect(readV6Backup(await rewriteJson(archive, 'descriptors.json', (items: ChapterDescriptor[]) => [...items, items[0]!]))).rejects.toThrow('descriptor');
    await expect(readV6Backup(await rewriteJson(archive, 'selections.json', () => [{ workId: '12345', chapterId: '77', versionId: 'missing' }]))).rejects.toThrow('selection');
    await expect(readV6Backup(await rewriteJson(archive, 'manifest.json', (manifest: { versionCounters: Array<{ nextVersionNumber: number }> }) => ({
      ...manifest, versionCounters: manifest.versionCounters.map((counter) => ({ ...counter, nextVersionNumber: 1 }))
    })))).rejects.toThrow('counter');

    const firstPath = `version-12345--77--${version.versionId}.json`;
    await expect(readV6Backup(await rewriteJson(archive, firstPath, (record: ChapterVersion) => ({ ...record, parentVersionId: second.versionId })))).rejects.toThrow('different lineage');

    const sibling = { ...version, versionId: second.versionId, versionNumber: 2 };
    let cyclic = await createV6Backup(settings, [version, sibling], [], [descriptor], { '12345': true });
    cyclic = await rewriteJson(cyclic, firstPath, (record: ChapterVersion) => ({ ...record, parentVersionId: sibling.versionId }));
    const siblingPath = `version-12345--77--${sibling.versionId}.json`;
    cyclic = await rewriteJson(cyclic, siblingPath, (record: ChapterVersion) => ({ ...record, parentVersionId: version.versionId }));
    await expect(readV6Backup(cyclic)).rejects.toThrow('cycle');
  });
});

async function rewriteJson<T>(archive: ArrayBuffer, path: string, change: (value: T) => unknown): Promise<ArrayBuffer> {
  const files = unzipSync(new Uint8Array(archive));
  files[path] = strToU8(JSON.stringify(change(JSON.parse(strFromU8(files[path]!)) as T)));
  if (path !== 'manifest.json') {
    const manifest = JSON.parse(strFromU8(files['manifest.json']!)) as { entries: Array<{ path: string; sha256: string; bytes: number }> };
    const entry = manifest.entries.find((candidate) => candidate.path === path)!;
    entry.bytes = files[path]!.byteLength;
    entry.sha256 = await digest(files[path]!);
    files['manifest.json'] = strToU8(JSON.stringify(manifest));
  }
  const output = zipStored(files);
  return output.buffer.slice(output.byteOffset, output.byteOffset + output.byteLength) as ArrayBuffer;
}

async function digest(bytes: Uint8Array): Promise<string> {
  const value = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(value)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
