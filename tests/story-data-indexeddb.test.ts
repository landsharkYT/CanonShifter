import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { createIndexedDbStoryDataRepository, type SavedChapterResult } from '../src/storage/story-data';
import { DEFAULT_TRANSFORMATION_GUARDRAILS } from '../src/transformation/service';

function result(html: string): SavedChapterResult {
  return {
    workId: '12345', chapterId: '1', sourceFingerprint: 'a'.repeat(64), transformedHtml: html,
    instruction: 'Polish.', guardrails: { ...DEFAULT_TRANSFORMATION_GUARDRAILS }, provider: 'NanoGPT', model: 'mimo',
    createdAt: '2026-07-21T12:00:00.000Z', rangeJobId: 'job', adherence: 'passed'
  };
}

describe('IndexedDB story data repository', () => {
  it.each([1, 2, 3, 4])('opens schema %s data through schema 6 without losing the legacy result', async (schemaVersion) => {
    const factory = new IDBFactory();
    await seedHistoricalSchema(factory, schemaVersion);
    const repository = createIndexedDbStoryDataRepository(factory);

    await expect(repository.allChapterResults()).resolves.toMatchObject([{ workId: '12345', chapterId: '1', transformedHtml: '<p>Legacy.</p>' }]);
    await repository.saveChapterDescriptors([{ workId: '12345', chapterId: '1', ordinal: 1, title: 'One' }]);
    await expect(repository.allChapterDescriptors()).resolves.toHaveLength(1);
  });

  it('upgrades schema 4 without losing retained data and adds chapter descriptors', async () => {
    const factory = new IDBFactory();
    await seedSchema4(factory);
    const repository = createIndexedDbStoryDataRepository(factory);

    await expect(repository.workEnabled('12345')).resolves.toBe(false);
    await repository.saveChapterDescriptors([{ workId: '12345', chapterId: '1', ordinal: 1, title: 'One' }]);
    await expect(repository.chapterDescriptorsForWork('12345')).resolves.toEqual([
      { workId: '12345', chapterId: '1', ordinal: 1, title: 'One' }
    ]);
    await expect(repository.allWorkDescriptors()).resolves.toEqual([
      { workId: '12345', sourceId: 'ao3', nativeWorkId: '12345', title: 'Work 12345' }
    ]);
  });

  it('serializes concurrent checkpoints into distinct versions and selects the last commit', async () => {
    const repository = createIndexedDbStoryDataRepository(new IDBFactory());
    const [first, second] = await Promise.all([
      repository.checkpointChapterVersion(result('<p>First.</p>'), undefined, undefined, true),
      repository.checkpointChapterVersion(result('<p>Second.</p>'), undefined, undefined, true)
    ]);

    expect(new Set([first.versionNumber, second.versionNumber])).toEqual(new Set([1, 2]));
    await expect(repository.versionsForChapter('12345', '1')).resolves.toHaveLength(2);
    await expect(repository.chapterResult('12345', '1')).resolves.toMatchObject({ versionNumber: 2 });
    await expect(repository.allVersionCounters()).resolves.toEqual([
      { workId: '12345', chapterId: '1', nextVersionNumber: 3 }
    ]);
  });

  it('rolls back version, selection, counter, and enablement when a checkpoint transaction aborts', async () => {
    const repository = createIndexedDbStoryDataRepository(new IDBFactory());
    await repository.saveRangeJob({ id: 'existing', workId: '12345', value: {}, updatedAt: '2026-07-21T12:00:00.000Z' });

    await expect(repository.checkpointChapterVersion(
      result('<p>Rejected.</p>'), undefined,
      { id: 'conflict', workId: '12345', value: {}, updatedAt: '2026-07-21T12:01:00.000Z' },
      false
    )).rejects.toThrow();

    await expect(repository.versionsForChapter('12345', '1')).resolves.toEqual([]);
    await expect(repository.readingSelectionsForWork('12345')).resolves.toEqual([]);
    await expect(repository.allVersionCounters()).resolves.toEqual([]);
    await expect(repository.workEnabled('12345')).resolves.toBe(true);
  });

  it('deletes descriptors with their chapter or work retention data', async () => {
    const repository = createIndexedDbStoryDataRepository(new IDBFactory());
    await repository.saveChapterDescriptors([
      { workId: '12345', chapterId: '1', ordinal: 1, title: 'One' },
      { workId: '12345', chapterId: '2', ordinal: 2, title: 'Two' }
    ]);
    await repository.deleteChapterResult('12345', '1');
    await expect(repository.chapterDescriptorsForWork('12345')).resolves.toMatchObject([{ chapterId: '2' }]);
    await repository.deleteResultsForWork('12345');
    await expect(repository.chapterDescriptorsForWork('12345')).resolves.toEqual([]);
  });

  it('atomically adopts an exact standalone Literotica lineage into a Series work', async () => {
    const repository = createIndexedDbStoryDataRepository(new IDBFactory());
    const standalone = {
      ...result('<p>Standalone.</p>'),
      workId: 'literotica:story:7001',
      chapterId: '7001'
    };
    await repository.checkpointChapterVersion(standalone, undefined, undefined, true);

    await expect(repository.adoptChapterLineage({
      fromWorkId: standalone.workId,
      toWorkId: 'literotica:series:9001',
      chapterId: standalone.chapterId,
      sourceFingerprint: standalone.sourceFingerprint,
      ordinal: 1,
      title: 'Part One'
    })).resolves.toBe(true);
    await expect(repository.versionsForWork(standalone.workId)).resolves.toEqual([]);
    await expect(repository.versionsForChapter('literotica:series:9001', standalone.chapterId)).resolves.toHaveLength(1);
    await expect(repository.chapterDescriptorsForWork('literotica:series:9001')).resolves.toEqual([
      {
        workId: 'literotica:series:9001',
        chapterId: '7001',
        ordinal: 1,
        title: 'Part One'
      }
    ]);
  });
});

async function seedHistoricalSchema(factory: IDBFactory, version: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const request = factory.open('canonshifter-story-data', version);
    request.onupgradeneeded = () => {
      const database = request.result;
      database.createObjectStore('chapterResults', { keyPath: 'key' }).createIndex('workId', 'workId');
      request.transaction!.objectStore('chapterResults').put({ ...result('<p>Legacy.</p>'), key: '12345:1' });
      if (version >= 2) {
        database.createObjectStore('rangeJobs', { keyPath: 'id' }).createIndex('workId', 'workId', { unique: true });
        database.createObjectStore('works', { keyPath: 'workId' });
      }
      if (version >= 3) database.createObjectStore('readingSelections', { keyPath: 'key' }).createIndex('workId', 'workId');
      if (version >= 4) {
        database.createObjectStore('versionCounters', { keyPath: 'key' });
        const versions = database.createObjectStore('chapterVersions', { keyPath: 'versionId' });
        versions.createIndex('workId', 'workId');
        versions.createIndex('chapterKey', 'chapterKey');
      }
    };
    request.onsuccess = () => { request.result.close(); resolve(); };
    request.onerror = () => reject(request.error);
  });
}

async function seedSchema4(factory: IDBFactory): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const request = factory.open('canonshifter-story-data', 4);
    request.onupgradeneeded = () => {
      const database = request.result;
      database.createObjectStore('chapterResults', { keyPath: 'key' }).createIndex('workId', 'workId');
      database.createObjectStore('rangeJobs', { keyPath: 'id' }).createIndex('workId', 'workId', { unique: true });
      database.createObjectStore('works', { keyPath: 'workId' }).put({ workId: '12345', enabled: false });
      database.createObjectStore('readingSelections', { keyPath: 'key' }).createIndex('workId', 'workId');
      database.createObjectStore('versionCounters', { keyPath: 'key' });
      const versions = database.createObjectStore('chapterVersions', { keyPath: 'versionId' });
      versions.createIndex('workId', 'workId');
      versions.createIndex('chapterKey', 'chapterKey');
    };
    request.onsuccess = () => { request.result.close(); resolve(); };
    request.onerror = () => reject(request.error);
  });
}
