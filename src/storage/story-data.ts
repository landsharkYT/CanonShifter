import type { TransformationGuardrails } from '../transformation/service';
import type { TransformationReceipt } from '../retention/service';

export const MAX_WORK_SNAPSHOT_BYTES = 50 * 1024 * 1024;
export const MAX_RETAINED_WORK_BYTES = 100 * 1024 * 1024;
export const MAX_STORY_DATA_BYTES = 500 * 1024 * 1024;

export interface SavedChapterResult {
  workId: string;
  chapterId: string;
  sourceFingerprint: string;
  transformedHtml: string;
  instruction: string;
  guardrails: TransformationGuardrails;
  provider: string;
  model: string;
  createdAt: string;
  rangeJobId: string;
  adherence: 'passed' | 'accepted-anyway' | 'not-checked';
  overrideReasons?: Array<'seam' | 'adherence' | 'length'>;
  receipt?: TransformationReceipt;
  inlineEdit?: {
    selectedCharacters: number;
    selectedWords: number;
    replacementCharacters: number;
    replacementWords: number;
    deleted: boolean;
  };
}

export interface ChapterVersion extends SavedChapterResult {
  versionId: string;
  versionNumber: number;
  parentVersionId?: string;
}

export interface ReadingSelection {
  workId: string;
  chapterId: string;
  versionId?: string;
}

export interface VersionCounter { workId: string; chapterId: string; nextVersionNumber: number }

export interface ChapterDescriptor {
  workId: string;
  chapterId: string;
  ordinal: number;
  title: string;
}

export interface WorkDescriptor {
  workId: string;
  sourceId: string;
  nativeWorkId: string;
  title: string;
}

export interface StoredRangeJob {
  id: string;
  workId: string;
  value: unknown;
  updatedAt: string;
}

export interface WorkRetention {
  workId: string;
  enabled: boolean;
}

export interface ChapterLineageAdoption {
  fromWorkId: string;
  toWorkId: string;
  chapterId: string;
  sourceFingerprint: string;
  ordinal: number;
  title: string;
}

export interface StoryDataRepository {
  saveChapterResult(result: SavedChapterResult): Promise<void>;
  chapterResult(workId: string, chapterId: string): Promise<SavedChapterResult | undefined>;
  resultsForWork(workId: string): Promise<SavedChapterResult[]>;
  allChapterResults(): Promise<SavedChapterResult[]>;
  deleteChapterResult(workId: string, chapterId: string): Promise<void>;
  deleteResultsForWork(workId: string): Promise<void>;
  saveRangeJob(job: StoredRangeJob): Promise<void>;
  checkpointChapter(result: SavedChapterResult, job: StoredRangeJob, enabled: boolean): Promise<void>;
  rangeJob(id: string): Promise<StoredRangeJob | undefined>;
  rangeJobs(): Promise<StoredRangeJob[]>;
  deleteRangeJob(id: string): Promise<void>;
  setWorkEnabled(workId: string, enabled: boolean): Promise<void>;
  workEnabled(workId: string): Promise<boolean>;
  workRetentions(): Promise<WorkRetention[]>;
  saveChapterDescriptors(descriptors: ChapterDescriptor[]): Promise<void>;
  chapterDescriptorsForWork(workId: string): Promise<ChapterDescriptor[]>;
  allChapterDescriptors(): Promise<ChapterDescriptor[]>;
  saveWorkDescriptor(descriptor: WorkDescriptor): Promise<void>;
  allWorkDescriptors(): Promise<WorkDescriptor[]>;
  replaceAll(chapterResults: SavedChapterResult[], workRetentions: WorkRetention[], descriptors?: ChapterDescriptor[], workDescriptors?: WorkDescriptor[]): Promise<void>;
  replaceVersionHistory(versions: ChapterVersion[], selections: ReadingSelection[], workRetentions: WorkRetention[], counters?: VersionCounter[], descriptors?: ChapterDescriptor[], workDescriptors?: WorkDescriptor[]): Promise<void>;
  checkpointChapterVersion(result: SavedChapterResult, parentVersionId: string | undefined, job: StoredRangeJob | undefined, enabled: boolean, jobWithVersion?: (version: ChapterVersion) => StoredRangeJob): Promise<ChapterVersion>;
  versionsForChapter(workId: string, chapterId: string): Promise<ChapterVersion[]>;
  versionsForWork(workId: string): Promise<ChapterVersion[]>;
  allChapterVersions(): Promise<ChapterVersion[]>;
  allVersionCounters(): Promise<VersionCounter[]>;
  selectChapterVersion(workId: string, chapterId: string, versionId: string | undefined): Promise<void>;
  deleteReadingSelection(workId: string, chapterId: string): Promise<void>;
  readingSelectionsForWork(workId: string): Promise<ReadingSelection[]>;
  deleteVersionBranch(versionId: string): Promise<number>;
  adoptChapterLineage(input: ChapterLineageAdoption): Promise<boolean>;
  clearAll(): Promise<void>;
}

export function createMemoryStoryDataRepository(): StoryDataRepository {
  const results = new Map<string, SavedChapterResult>();
  const versions = new Map<string, ChapterVersion>();
  const selections = new Map<string, ReadingSelection>();
  const counters = new Map<string, VersionCounter>();
  const jobs = new Map<string, StoredRangeJob>();
  const works = new Map<string, WorkRetention>();
  const descriptors = new Map<string, ChapterDescriptor>();
  const workDescriptors = new Map<string, WorkDescriptor>();
  return {
    async saveChapterResult(result) { results.set(chapterKey(result.workId, result.chapterId), structuredClone(result)); },
    async chapterResult(workId, chapterId) {
      const selection = selections.get(chapterKey(workId, chapterId));
      if (selection) return selection.versionId ? clone(versions.get(selection.versionId)) : undefined;
      return clone(results.get(chapterKey(workId, chapterId)));
    },
    async resultsForWork(workId) {
      const selected = [...selections.values()].filter((selection) => selection.workId === workId && selection.versionId)
        .flatMap((selection) => versions.has(selection.versionId!) ? [structuredClone(versions.get(selection.versionId!)!)] : []);
      const selectedChapters = new Set([...selections.values()].filter((selection) => selection.workId === workId).map(({ chapterId }) => chapterId));
      const legacy = [...results.values()].filter((result) => result.workId === workId && !selectedChapters.has(result.chapterId)).map((result) => structuredClone(result));
      return sortResults([...selected, ...legacy]);
    },
    async allChapterResults() { return [...results.values()].map((result) => structuredClone(result)); },
    async deleteChapterResult(workId, chapterId) {
      results.delete(chapterKey(workId, chapterId));
      for (const [id, version] of versions) if (version.workId === workId && version.chapterId === chapterId) versions.delete(id);
      selections.delete(chapterKey(workId, chapterId));
      counters.delete(chapterKey(workId, chapterId));
      descriptors.delete(chapterKey(workId, chapterId));
    },
    async deleteResultsForWork(workId) {
      for (const [key, result] of results) if (result.workId === workId) results.delete(key);
      for (const [id, version] of versions) if (version.workId === workId) versions.delete(id);
      for (const [key, selection] of selections) if (selection.workId === workId) selections.delete(key);
      for (const [key, counter] of counters) if (counter.workId === workId) counters.delete(key);
      for (const [key, descriptor] of descriptors) if (descriptor.workId === workId) descriptors.delete(key);
      workDescriptors.delete(workId);
    },
    async saveRangeJob(job) {
      if ([...jobs.values()].some((stored) => stored.workId === job.workId && stored.id !== job.id)) throw new Error('This work already has a resumable range job.');
      jobs.set(job.id, structuredClone(job));
    },
    async checkpointChapter(result, job, enabled) {
      results.set(chapterKey(result.workId, result.chapterId), structuredClone(result));
      jobs.set(job.id, structuredClone(job));
      works.set(result.workId, { workId: result.workId, enabled });
    },
    async rangeJob(id) { return clone(jobs.get(id)); },
    async rangeJobs() { return [...jobs.values()].map((job) => structuredClone(job)); },
    async deleteRangeJob(id) { jobs.delete(id); },
    async setWorkEnabled(workId, enabled) { works.set(workId, { workId, enabled }); },
    async workEnabled(workId) { return works.get(workId)?.enabled ?? true; },
    async workRetentions() { return [...works.values()].map((work) => structuredClone(work)); },
    async saveChapterDescriptors(nextDescriptors) {
      for (const descriptor of nextDescriptors) descriptors.set(chapterKey(descriptor.workId, descriptor.chapterId), structuredClone(descriptor));
    },
    async chapterDescriptorsForWork(workId) { return sortDescriptors([...descriptors.values()].filter((descriptor) => descriptor.workId === workId).map((descriptor) => structuredClone(descriptor))); },
    async allChapterDescriptors() { return sortDescriptors([...descriptors.values()].map((descriptor) => structuredClone(descriptor))); },
    async saveWorkDescriptor(descriptor) { workDescriptors.set(descriptor.workId, structuredClone(descriptor)); },
    async allWorkDescriptors() { return [...workDescriptors.values()].map((descriptor) => structuredClone(descriptor)); },
    async replaceAll(chapterResults, workRetentions, nextDescriptors = [], nextWorkDescriptors = []) {
      results.clear(); versions.clear(); selections.clear(); counters.clear(); jobs.clear(); works.clear(); descriptors.clear(); workDescriptors.clear();
      for (const result of chapterResults) results.set(chapterKey(result.workId, result.chapterId), structuredClone(result));
      for (const work of workRetentions) works.set(work.workId, structuredClone(work));
      for (const descriptor of nextDescriptors) descriptors.set(chapterKey(descriptor.workId, descriptor.chapterId), structuredClone(descriptor));
      for (const descriptor of nextWorkDescriptors) workDescriptors.set(descriptor.workId, structuredClone(descriptor));
    },
    async replaceVersionHistory(nextVersions, nextSelections, workRetentions, nextCounters, nextDescriptors = [], nextWorkDescriptors = []) {
      results.clear(); versions.clear(); selections.clear(); counters.clear(); jobs.clear(); works.clear(); descriptors.clear(); workDescriptors.clear();
      for (const version of nextVersions) versions.set(version.versionId, structuredClone(version));
      for (const selection of nextSelections) selections.set(chapterKey(selection.workId, selection.chapterId), structuredClone(selection));
      for (const counter of nextCounters ?? inferredCounters(nextVersions)) counters.set(chapterKey(counter.workId, counter.chapterId), structuredClone(counter));
      for (const work of workRetentions) works.set(work.workId, structuredClone(work));
      for (const descriptor of nextDescriptors) descriptors.set(chapterKey(descriptor.workId, descriptor.chapterId), structuredClone(descriptor));
      for (const descriptor of nextWorkDescriptors) workDescriptors.set(descriptor.workId, structuredClone(descriptor));
    },
    async checkpointChapterVersion(result, parentVersionId, job, enabled, jobWithVersion) {
      assertParent(versions, result, parentVersionId);
      const key = chapterKey(result.workId, result.chapterId);
      const siblings = [...versions.values()].filter((version) => version.workId === result.workId && version.chapterId === result.chapterId);
      const number = counters.get(key)?.nextVersionNumber ?? Math.max(0, ...siblings.map(({ versionNumber }) => versionNumber)) + 1;
      const version: ChapterVersion = { ...structuredClone(result), versionId: newVersionId(), versionNumber: number, ...(parentVersionId ? { parentVersionId } : {}) };
      versions.set(version.versionId, version);
      counters.set(key, { workId: version.workId, chapterId: version.chapterId, nextVersionNumber: number + 1 });
      selections.set(key, { workId: version.workId, chapterId: version.chapterId, versionId: version.versionId });
      const exactJob = jobWithVersion?.(version) ?? job;
      if (exactJob) jobs.set(exactJob.id, structuredClone(exactJob));
      works.set(version.workId, { workId: version.workId, enabled });
      return structuredClone(version);
    },
    async versionsForChapter(workId, chapterId) { return sortVersions([...versions.values()].filter((version) => version.workId === workId && version.chapterId === chapterId).map((version) => structuredClone(version))); },
    async versionsForWork(workId) { return sortVersions([...versions.values()].filter((version) => version.workId === workId).map((version) => structuredClone(version))); },
    async allChapterVersions() { return sortVersions([...versions.values()].map((version) => structuredClone(version))); },
    async allVersionCounters() { return [...counters.values()].map((counter) => structuredClone(counter)); },
    async selectChapterVersion(workId, chapterId, versionId) {
      if (versionId) {
        const version = versions.get(versionId);
        if (!version || version.workId !== workId || version.chapterId !== chapterId) throw new Error('That chapter version does not belong to this chapter.');
      }
      selections.set(chapterKey(workId, chapterId), { workId, chapterId, versionId });
    },
    async readingSelectionsForWork(workId) { return [...selections.values()].filter((selection) => selection.workId === workId).map((selection) => structuredClone(selection)); },
    async deleteReadingSelection(workId, chapterId) { selections.delete(chapterKey(workId, chapterId)); },
    async deleteVersionBranch(versionId) {
      const root = versions.get(versionId);
      if (!root) return 0;
      const deleted = descendantIds(versions, versionId);
      for (const id of deleted) versions.delete(id);
      const key = chapterKey(root.workId, root.chapterId);
      const selected = selections.get(key)?.versionId;
      if (selected && deleted.has(selected)) {
        let fallback = root.parentVersionId;
        while (fallback && deleted.has(fallback)) fallback = versions.get(fallback)?.parentVersionId;
        selections.set(key, { workId: root.workId, chapterId: root.chapterId, versionId: fallback });
      }
      return deleted.size;
    },
    async adoptChapterLineage(input) {
      if (input.fromWorkId === input.toWorkId
        || [...jobs.values()].some(({ workId }) => workId === input.fromWorkId || workId === input.toWorkId)) return false;
      const fromKey = chapterKey(input.fromWorkId, input.chapterId);
      const toKey = chapterKey(input.toWorkId, input.chapterId);
      const sourceResult = results.get(fromKey);
      const sourceVersions = [...versions.values()].filter(({ workId, chapterId }) =>
        workId === input.fromWorkId && chapterId === input.chapterId);
      if ((!sourceResult && !sourceVersions.length)
        || results.has(toKey)
        || [...versions.values()].some(({ workId, chapterId }) => workId === input.toWorkId && chapterId === input.chapterId)
        || [sourceResult, ...sourceVersions].filter(Boolean).some((record) => record!.sourceFingerprint !== input.sourceFingerprint)) return false;
      if (sourceResult) {
        results.delete(fromKey);
        results.set(toKey, { ...sourceResult, workId: input.toWorkId });
      }
      for (const version of sourceVersions) versions.set(version.versionId, { ...version, workId: input.toWorkId });
      const selection = selections.get(fromKey);
      if (selection) {
        selections.delete(fromKey);
        selections.set(toKey, { ...selection, workId: input.toWorkId });
      }
      const counter = counters.get(fromKey);
      if (counter) {
        counters.delete(fromKey);
        counters.set(toKey, { ...counter, workId: input.toWorkId });
      }
      descriptors.delete(fromKey);
      descriptors.set(toKey, {
        workId: input.toWorkId,
        chapterId: input.chapterId,
        ordinal: input.ordinal,
        title: input.title
      });
      const enabled = works.get(input.fromWorkId)?.enabled;
      if (enabled !== undefined) {
        works.delete(input.fromWorkId);
        works.set(input.toWorkId, { workId: input.toWorkId, enabled });
      }
      workDescriptors.delete(input.fromWorkId);
      return true;
    },
    async clearAll() { results.clear(); versions.clear(); selections.clear(); counters.clear(); jobs.clear(); works.clear(); descriptors.clear(); workDescriptors.clear(); }
  };
}

export function createIndexedDbStoryDataRepository(factory: IDBFactory = indexedDB): StoryDataRepository {
  const database = openDatabase(factory);
  return {
    saveChapterResult: (result) => put(database, 'chapterResults', { ...result, key: chapterKey(result.workId, result.chapterId) }),
    async chapterResult(workId, chapterId) {
      const selected = await selectedVersion(database, workId, chapterId);
      if (selected.found) return selected.version;
      const record = await get<SavedChapterResult & { key: string }>(database, 'chapterResults', chapterKey(workId, chapterId));
      return record && withoutKey(record);
    },
    async resultsForWork(workId) {
      const selected = await selectedVersionsForWork(database, workId);
      const selections = await getAllFromIndex<ReadingSelection & { key: string }>(database, 'readingSelections', 'workId', workId);
      const records = await getAllFromIndex<SavedChapterResult & { key: string }>(database, 'chapterResults', 'workId', workId);
      const selectedChapters = new Set(selections.map(({ chapterId }) => chapterId));
      return sortResults([...selected, ...records.map(withoutKey).filter(({ chapterId }) => !selectedChapters.has(chapterId))]);
    },
    async allChapterResults() { return (await getAll<SavedChapterResult & { key: string }>(database, 'chapterResults')).map(withoutKey); },
    async deleteChapterResult(workId, chapterId) {
      const db = await database;
      const versions = await getAllFromIndex<ChapterVersion & { chapterKey: string }>(database, 'chapterVersions', 'chapterKey', chapterKey(workId, chapterId));
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(['chapterResults', 'chapterVersions', 'readingSelections', 'versionCounters', 'chapterDescriptors', 'workDescriptors'], 'readwrite');
        transaction.objectStore('chapterResults').delete(chapterKey(workId, chapterId));
        for (const version of versions) transaction.objectStore('chapterVersions').delete(version.versionId);
        transaction.objectStore('readingSelections').delete(chapterKey(workId, chapterId));
        transaction.objectStore('versionCounters').delete(chapterKey(workId, chapterId));
        transaction.objectStore('chapterDescriptors').delete(chapterKey(workId, chapterId));
        transaction.oncomplete = () => resolve(); transaction.onerror = () => reject(transaction.error);
      });
    },
    async deleteResultsForWork(workId) {
      const records = await getAllFromIndex<SavedChapterResult & { key: string }>(database, 'chapterResults', 'workId', workId);
      const versions = await getAllFromIndex<ChapterVersion & { chapterKey: string }>(database, 'chapterVersions', 'workId', workId);
      const selections = await getAllFromIndex<ReadingSelection & { key: string }>(database, 'readingSelections', 'workId', workId);
      const counters = (await getAll<VersionCounter & { key: string }>(database, 'versionCounters')).filter((counter) => counter.workId === workId);
      const descriptors = await getAllFromIndex<ChapterDescriptor & { key: string }>(database, 'chapterDescriptors', 'workId', workId);
      const db = await database;
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(['chapterResults', 'chapterVersions', 'readingSelections', 'versionCounters', 'chapterDescriptors', 'workDescriptors'], 'readwrite');
        for (const record of records) transaction.objectStore('chapterResults').delete(record.key);
        for (const version of versions) transaction.objectStore('chapterVersions').delete(version.versionId);
        for (const selection of selections) transaction.objectStore('readingSelections').delete(selection.key);
        for (const counter of counters) transaction.objectStore('versionCounters').delete(counter.key);
        for (const descriptor of descriptors) transaction.objectStore('chapterDescriptors').delete(descriptor.key);
        transaction.objectStore('workDescriptors').delete(workId);
        transaction.oncomplete = () => resolve(); transaction.onerror = () => reject(transaction.error);
      });
    },
    async saveRangeJob(job) {
      const existing = await getAllFromIndex<StoredRangeJob>(database, 'rangeJobs', 'workId', job.workId);
      if (existing.some(({ id }) => id !== job.id)) throw new Error('This work already has a resumable range job.');
      await put(database, 'rangeJobs', job);
    },
    async checkpointChapter(result, job, enabled) {
      const db = await database;
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(['chapterResults', 'rangeJobs', 'works'], 'readwrite');
        transaction.objectStore('chapterResults').put({ ...result, key: chapterKey(result.workId, result.chapterId) });
        transaction.objectStore('rangeJobs').put(job);
        transaction.objectStore('works').put({ workId: result.workId, enabled });
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error ?? new Error('Unable to checkpoint this chapter result.'));
        transaction.onabort = () => reject(transaction.error ?? new Error('Chapter checkpoint was aborted.'));
      });
    },
    rangeJob: (id) => get(database, 'rangeJobs', id),
    rangeJobs: () => getAll(database, 'rangeJobs'),
    deleteRangeJob: (id) => remove(database, 'rangeJobs', id),
    setWorkEnabled: (workId, enabled) => put(database, 'works', { workId, enabled }),
    async workEnabled(workId) { return (await get<WorkRetention>(database, 'works', workId))?.enabled ?? true; },
    workRetentions: () => getAll(database, 'works'),
    async saveChapterDescriptors(descriptors) {
      const db = await database;
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction('chapterDescriptors', 'readwrite');
        for (const descriptor of descriptors) transaction.objectStore('chapterDescriptors').put({ ...descriptor, key: chapterKey(descriptor.workId, descriptor.chapterId) });
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error ?? new Error('Unable to retain chapter descriptors.'));
        transaction.onabort = () => reject(transaction.error ?? new Error('Chapter descriptor retention was aborted.'));
      });
    },
    async chapterDescriptorsForWork(workId) {
      return sortDescriptors((await getAllFromIndex<ChapterDescriptor & { key: string }>(database, 'chapterDescriptors', 'workId', workId)).map(withoutKey));
    },
    async allChapterDescriptors() { return sortDescriptors((await getAll<ChapterDescriptor & { key: string }>(database, 'chapterDescriptors')).map(withoutKey)); },
    saveWorkDescriptor: (descriptor) => put(database, 'workDescriptors', descriptor),
    allWorkDescriptors: () => getAll(database, 'workDescriptors'),
    async replaceAll(chapterResults, workRetentions, descriptors = [], workDescriptors = []) {
      const db = await database;
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(['chapterResults', 'chapterVersions', 'readingSelections', 'versionCounters', 'rangeJobs', 'works', 'chapterDescriptors', 'workDescriptors'], 'readwrite');
        for (const store of ['chapterResults', 'chapterVersions', 'readingSelections', 'versionCounters', 'rangeJobs', 'works', 'chapterDescriptors', 'workDescriptors']) transaction.objectStore(store).clear();
        for (const result of chapterResults) transaction.objectStore('chapterResults').put({ ...result, key: chapterKey(result.workId, result.chapterId) });
        for (const work of workRetentions) transaction.objectStore('works').put(work);
        for (const descriptor of descriptors) transaction.objectStore('chapterDescriptors').put({ ...descriptor, key: chapterKey(descriptor.workId, descriptor.chapterId) });
        for (const descriptor of workDescriptors) transaction.objectStore('workDescriptors').put(descriptor);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error ?? new Error('Unable to replace CanonShifter story data.'));
        transaction.onabort = () => reject(transaction.error ?? new Error('CanonShifter story-data replacement was aborted.'));
      });
    },
    async replaceVersionHistory(nextVersions, nextSelections, workRetentions, counters, descriptors = [], workDescriptors = []) {
      const db = await database;
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(['chapterResults', 'chapterVersions', 'readingSelections', 'versionCounters', 'rangeJobs', 'works', 'chapterDescriptors', 'workDescriptors'], 'readwrite');
        for (const store of ['chapterResults', 'chapterVersions', 'readingSelections', 'versionCounters', 'rangeJobs', 'works', 'chapterDescriptors', 'workDescriptors']) transaction.objectStore(store).clear();
        for (const version of nextVersions) transaction.objectStore('chapterVersions').put({ ...version, chapterKey: chapterKey(version.workId, version.chapterId) });
        for (const selection of nextSelections) transaction.objectStore('readingSelections').put({ ...selection, key: chapterKey(selection.workId, selection.chapterId) });
        for (const counter of counters ?? inferredCounters(nextVersions)) transaction.objectStore('versionCounters').put({ ...counter, key: chapterKey(counter.workId, counter.chapterId) });
        for (const work of workRetentions) transaction.objectStore('works').put(work);
        for (const descriptor of descriptors) transaction.objectStore('chapterDescriptors').put({ ...descriptor, key: chapterKey(descriptor.workId, descriptor.chapterId) });
        for (const descriptor of workDescriptors) transaction.objectStore('workDescriptors').put(descriptor);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error ?? new Error('Unable to replace CanonShifter version history.'));
        transaction.onabort = () => reject(transaction.error ?? new Error('CanonShifter version-history replacement was aborted.'));
      });
    },
    async checkpointChapterVersion(result, parentVersionId, job, enabled, jobWithVersion) {
      const db = await database;
      return new Promise<ChapterVersion>((resolve, reject) => {
        const transaction = db.transaction(['chapterVersions', 'readingSelections', 'versionCounters', 'rangeJobs', 'works'], 'readwrite');
        const versionStore = transaction.objectStore('chapterVersions');
        const request = versionStore.index('chapterKey').getAll(chapterKey(result.workId, result.chapterId));
        let created: ChapterVersion;
        request.onsuccess = () => {
          const existing = request.result as ChapterVersion[];
          if (parentVersionId) {
            const parent = existing.find(({ versionId }) => versionId === parentVersionId);
            if (!parent || parent.sourceFingerprint !== result.sourceFingerprint) { transaction.abort(); return; }
          }
          const key = chapterKey(result.workId, result.chapterId);
          const counterRequest = transaction.objectStore('versionCounters').get(key);
          counterRequest.onsuccess = () => {
            const number = (counterRequest.result as (VersionCounter & { key: string }) | undefined)?.nextVersionNumber ?? Math.max(0, ...existing.map(({ versionNumber }) => versionNumber)) + 1;
            created = { ...structuredClone(result), versionId: newVersionId(), versionNumber: number, ...(parentVersionId ? { parentVersionId } : {}) };
            versionStore.put({ ...created, chapterKey: key });
            transaction.objectStore('versionCounters').put({ key, workId: created.workId, chapterId: created.chapterId, nextVersionNumber: number + 1 });
            transaction.objectStore('readingSelections').put({ key, workId: created.workId, chapterId: created.chapterId, versionId: created.versionId });
            const exactJob = jobWithVersion?.(created) ?? job;
            if (exactJob) transaction.objectStore('rangeJobs').put(exactJob);
            transaction.objectStore('works').put({ workId: created.workId, enabled });
          };
          counterRequest.onerror = () => transaction.abort();
        };
        request.onerror = () => transaction.abort();
        transaction.oncomplete = () => resolve(created!);
        transaction.onerror = () => reject(transaction.error ?? new Error('Unable to checkpoint this chapter version.'));
        transaction.onabort = () => reject(transaction.error ?? new Error('The transformation base is missing or stale.'));
      });
    },
    async versionsForChapter(workId, chapterId) {
      return sortVersions((await getAllFromIndex<ChapterVersion & { chapterKey: string }>(database, 'chapterVersions', 'chapterKey', chapterKey(workId, chapterId))).map(withoutChapterKey));
    },
    async versionsForWork(workId) { return sortVersions((await getAllFromIndex<ChapterVersion & { chapterKey: string }>(database, 'chapterVersions', 'workId', workId)).map(withoutChapterKey)); },
    async allChapterVersions() { return sortVersions((await getAll<ChapterVersion & { chapterKey: string }>(database, 'chapterVersions')).map(withoutChapterKey)); },
    async allVersionCounters() {
      const stored = (await getAll<VersionCounter & { key: string }>(database, 'versionCounters')).map(withoutKey);
      const keys = new Set(stored.map(({ workId, chapterId }) => chapterKey(workId, chapterId)));
      const versions = (await getAll<ChapterVersion & { chapterKey: string }>(database, 'chapterVersions')).map(withoutChapterKey);
      const inferred = inferredCounters(versions).filter(({ workId, chapterId }) => !keys.has(chapterKey(workId, chapterId)));
      return [...stored, ...inferred];
    },
    async selectChapterVersion(workId, chapterId, versionId) {
      if (versionId) {
        const version = await get<ChapterVersion & { chapterKey: string }>(database, 'chapterVersions', versionId);
        if (!version || version.workId !== workId || version.chapterId !== chapterId) throw new Error('That chapter version does not belong to this chapter.');
      }
      await put(database, 'readingSelections', { key: chapterKey(workId, chapterId), workId, chapterId, versionId });
    },
    async readingSelectionsForWork(workId) {
      return (await getAllFromIndex<ReadingSelection & { key: string }>(database, 'readingSelections', 'workId', workId)).map(withoutKey);
    },
    deleteReadingSelection: (workId, chapterId) => remove(database, 'readingSelections', chapterKey(workId, chapterId)),
    async deleteVersionBranch(versionId) {
      const db = await database;
      const all = (await getAll<ChapterVersion & { chapterKey: string }>(database, 'chapterVersions')).map(withoutChapterKey);
      const root = all.find((version) => version.versionId === versionId);
      if (!root) return 0;
      const map = new Map(all.map((version) => [version.versionId, version]));
      const deleted = descendantIds(map, versionId);
      const selection = await get<ReadingSelection & { key: string }>(database, 'readingSelections', chapterKey(root.workId, root.chapterId));
      let fallback = root.parentVersionId;
      while (fallback && deleted.has(fallback)) fallback = map.get(fallback)?.parentVersionId;
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(['chapterVersions', 'readingSelections'], 'readwrite');
        for (const id of deleted) transaction.objectStore('chapterVersions').delete(id);
        if (selection?.versionId && deleted.has(selection.versionId)) transaction.objectStore('readingSelections').put({ key: chapterKey(root.workId, root.chapterId), workId: root.workId, chapterId: root.chapterId, versionId: fallback });
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error ?? new Error('Unable to delete this version branch.'));
      });
      return deleted.size;
    },
    async adoptChapterLineage(input) {
      if (input.fromWorkId === input.toWorkId) return false;
      const fromKey = chapterKey(input.fromWorkId, input.chapterId);
      const toKey = chapterKey(input.toWorkId, input.chapterId);
      const [sourceResult, targetResult, sourceVersions, targetVersions, sourceSelection, sourceCounter, jobs] = await Promise.all([
        get<SavedChapterResult & { key: string }>(database, 'chapterResults', fromKey),
        get<SavedChapterResult & { key: string }>(database, 'chapterResults', toKey),
        getAllFromIndex<ChapterVersion & { chapterKey: string }>(database, 'chapterVersions', 'chapterKey', fromKey),
        getAllFromIndex<ChapterVersion & { chapterKey: string }>(database, 'chapterVersions', 'chapterKey', toKey),
        get<ReadingSelection & { key: string }>(database, 'readingSelections', fromKey),
        get<VersionCounter & { key: string }>(database, 'versionCounters', fromKey),
        getAll<StoredRangeJob>(database, 'rangeJobs')
      ]);
      const records = [
        ...(sourceResult ? [withoutKey(sourceResult)] : []),
        ...sourceVersions.map(withoutChapterKey)
      ];
      if (!records.length || targetResult || targetVersions.length
        || jobs.some(({ workId }) => workId === input.fromWorkId || workId === input.toWorkId)
        || records.some(({ sourceFingerprint }) => sourceFingerprint !== input.sourceFingerprint)) return false;
      const sourceWork = await get<WorkRetention>(database, 'works', input.fromWorkId);
      const db = await database;
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(
          ['chapterResults', 'chapterVersions', 'readingSelections', 'versionCounters', 'works', 'chapterDescriptors', 'workDescriptors'],
          'readwrite'
        );
        const resultStore = transaction.objectStore('chapterResults');
        if (sourceResult) {
          resultStore.delete(fromKey);
          resultStore.put({ ...withoutKey(sourceResult), workId: input.toWorkId, key: toKey });
        }
        const versionStore = transaction.objectStore('chapterVersions');
        for (const version of sourceVersions) versionStore.put({ ...version, workId: input.toWorkId, chapterKey: toKey });
        if (sourceSelection) {
          transaction.objectStore('readingSelections').delete(fromKey);
          transaction.objectStore('readingSelections').put({ ...sourceSelection, key: toKey, workId: input.toWorkId });
        }
        if (sourceCounter) {
          transaction.objectStore('versionCounters').delete(fromKey);
          transaction.objectStore('versionCounters').put({ ...sourceCounter, key: toKey, workId: input.toWorkId });
        }
        const descriptorStore = transaction.objectStore('chapterDescriptors');
        descriptorStore.delete(fromKey);
        descriptorStore.put({
          key: toKey,
          workId: input.toWorkId,
          chapterId: input.chapterId,
          ordinal: input.ordinal,
          title: input.title
        });
        if (sourceWork) {
          transaction.objectStore('works').delete(input.fromWorkId);
          transaction.objectStore('works').put({ workId: input.toWorkId, enabled: sourceWork.enabled });
        }
        transaction.objectStore('workDescriptors').delete(input.fromWorkId);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error ?? new Error('Unable to adopt the standalone chapter lineage.'));
        transaction.onabort = () => reject(transaction.error ?? new Error('Standalone lineage adoption was aborted.'));
      });
      return true;
    },
    async clearAll() {
      const db = await database;
      await Promise.all(['chapterResults', 'chapterVersions', 'readingSelections', 'versionCounters', 'rangeJobs', 'works', 'chapterDescriptors', 'workDescriptors'].map((store) => requestResult(db.transaction(store, 'readwrite').objectStore(store).clear())));
    }
  };
}

export async function storyDataUsage(repository: StoryDataRepository): Promise<{ totalBytes: number; works: Array<{ workId: string; bytes: number }> }> {
  const byWork = new Map<string, number>();
  const versions = await repository.allChapterVersions();
  const versionChapters = new Set(versions.map(({ workId, chapterId }) => chapterKey(workId, chapterId)));
  const retained = [...versions, ...(await repository.allChapterResults()).filter(({ workId, chapterId }) => !versionChapters.has(chapterKey(workId, chapterId)))];
  for (const result of retained) {
    byWork.set(result.workId, (byWork.get(result.workId) ?? 0) + byteLength(JSON.stringify(result)));
  }
  for (const job of await repository.rangeJobs()) byWork.set(job.workId, (byWork.get(job.workId) ?? 0) + byteLength(JSON.stringify(job)));
  for (const work of await repository.workRetentions()) byWork.set(work.workId, (byWork.get(work.workId) ?? 0) + byteLength(JSON.stringify(work)));
  for (const counter of await repository.allVersionCounters()) byWork.set(counter.workId, (byWork.get(counter.workId) ?? 0) + byteLength(JSON.stringify(counter)));
  for (const descriptor of await repository.allChapterDescriptors()) byWork.set(descriptor.workId, (byWork.get(descriptor.workId) ?? 0) + byteLength(JSON.stringify(descriptor)));
  for (const workId of [...byWork.keys()]) {
    for (const selection of await repository.readingSelectionsForWork(workId)) byWork.set(workId, (byWork.get(workId) ?? 0) + byteLength(JSON.stringify(selection)));
  }
  const works = [...byWork].map(([workId, bytes]) => ({ workId, bytes })).sort((a, b) => b.bytes - a.bytes);
  return { totalBytes: works.reduce((total, work) => total + work.bytes, 0), works };
}

export async function interruptOrphanedRangeJobs(repository: StoryDataRepository): Promise<number> {
  let interrupted = 0;
  for (const stored of await repository.rangeJobs()) {
    if (!isRangeJobRecord(stored.value) || !['preparing', 'planning', 'active'].includes(stored.value.status)) continue;
    const chapterStates = Object.fromEntries(Object.entries(stored.value.chapterStates).map(([chapterId, state]) => [
      chapterId,
      isTransientChapterState(state) ? { status: 'source' as const } : state
    ]));
    await repository.saveRangeJob({
      ...stored,
      updatedAt: new Date().toISOString(),
      value: { ...stored.value, status: 'interrupted', chapterStates, updatedAt: new Date().toISOString() }
    });
    interrupted += 1;
  }
  return interrupted;
}

export async function ensureChapterResultCapacity(
  repository: StoryDataRepository,
  candidate: SavedChapterResult,
  limits: { workBytes: number; totalBytes: number } = { workBytes: MAX_RETAINED_WORK_BYTES, totalBytes: MAX_STORY_DATA_BYTES }
): Promise<void> {
  const candidateBytes = byteLength(JSON.stringify(candidate));
  const usage = await storyDataUsage(repository);
  const workBytes = (usage.works.find(({ workId }) => workId === candidate.workId)?.bytes ?? 0) + candidateBytes;
  if (workBytes > limits.workBytes) throw new Error('This chapter result would exceed CanonShifter’s per-work retained-data limit.');
  const totalBytes = usage.totalBytes + candidateBytes;
  if (totalBytes > limits.totalBytes) throw new Error('This chapter result would exceed CanonShifter’s total story-data limit.');
}

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open('canonshifter-story-data', 6);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains('chapterResults')) {
        database.createObjectStore('chapterResults', { keyPath: 'key' }).createIndex('workId', 'workId');
      }
      const rangeJobs = database.objectStoreNames.contains('rangeJobs')
        ? request.transaction!.objectStore('rangeJobs')
        : database.createObjectStore('rangeJobs', { keyPath: 'id' });
      if (!rangeJobs.indexNames.contains('workId')) rangeJobs.createIndex('workId', 'workId', { unique: true });
      if (!database.objectStoreNames.contains('works')) database.createObjectStore('works', { keyPath: 'workId' });
      if (!database.objectStoreNames.contains('readingSelections')) {
        const selections = database.createObjectStore('readingSelections', { keyPath: 'key' });
        selections.createIndex('workId', 'workId');
      }
      if (!database.objectStoreNames.contains('versionCounters')) database.createObjectStore('versionCounters', { keyPath: 'key' });
      if (!database.objectStoreNames.contains('chapterVersions')) {
        const versions = database.createObjectStore('chapterVersions', { keyPath: 'versionId' });
        versions.createIndex('workId', 'workId');
        versions.createIndex('chapterKey', 'chapterKey');
        if (database.objectStoreNames.contains('chapterResults')) {
          const legacy = request.transaction!.objectStore('chapterResults').openCursor();
          legacy.onsuccess = () => {
            const cursor = legacy.result;
            if (!cursor) return;
            const { key: legacyKey, ...result } = cursor.value as SavedChapterResult & { key: string };
            const versionId = `legacy-${result.workId}-${result.chapterId}`;
            versions.put({ ...result, versionId, versionNumber: 1, chapterKey: legacyKey });
            request.transaction!.objectStore('readingSelections').put({ key: legacyKey, workId: result.workId, chapterId: result.chapterId, versionId });
            cursor.continue();
          };
        }
      }
      if (!database.objectStoreNames.contains('chapterDescriptors')) {
        database.createObjectStore('chapterDescriptors', { keyPath: 'key' }).createIndex('workId', 'workId');
      }
      if (!database.objectStoreNames.contains('workDescriptors')) {
        const workDescriptors = database.createObjectStore('workDescriptors', { keyPath: 'workId' });
        if (database.objectStoreNames.contains('works')) {
          const legacyWorks = request.transaction!.objectStore('works').openCursor();
          legacyWorks.onsuccess = () => {
            const cursor = legacyWorks.result;
            if (!cursor) return;
            const workId = String((cursor.value as WorkRetention).workId);
            workDescriptors.put({ workId, sourceId: 'ao3', nativeWorkId: workId, title: `Work ${workId}` });
            cursor.continue();
          };
        }
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Unable to open CanonShifter story storage.'));
  });
}

async function put(database: Promise<IDBDatabase>, storeName: string, value: unknown): Promise<void> {
  const db = await database;
  await requestResult(db.transaction(storeName, 'readwrite').objectStore(storeName).put(value));
}

async function get<T>(database: Promise<IDBDatabase>, storeName: string, key: IDBValidKey): Promise<T | undefined> {
  const db = await database;
  return requestResult<T | undefined>(db.transaction(storeName).objectStore(storeName).get(key));
}

async function getAll<T>(database: Promise<IDBDatabase>, storeName: string): Promise<T[]> {
  const db = await database;
  return requestResult<T[]>(db.transaction(storeName).objectStore(storeName).getAll());
}

async function getAllFromIndex<T>(database: Promise<IDBDatabase>, storeName: string, indexName: string, key: IDBValidKey): Promise<T[]> {
  const db = await database;
  return requestResult<T[]>(db.transaction(storeName).objectStore(storeName).index(indexName).getAll(key));
}

async function remove(database: Promise<IDBDatabase>, storeName: string, key: IDBValidKey): Promise<void> {
  const db = await database;
  await requestResult(db.transaction(storeName, 'readwrite').objectStore(storeName).delete(key));
}

function requestResult<T = IDBValidKey>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('CanonShifter story storage failed.'));
  });
}

function chapterKey(workId: string, chapterId: string): string { return `${workId}:${chapterId}`; }
function byteLength(value: string): number { return new TextEncoder().encode(value).byteLength; }
function clone<T>(value: T | undefined): T | undefined { return value === undefined ? undefined : structuredClone(value); }
function withoutKey<T extends { key: string }>(value: T): Omit<T, 'key'> {
  const rest: Partial<T> = { ...value };
  delete rest.key;
  return rest as Omit<T, 'key'>;
}
function withoutChapterKey<T extends { chapterKey: string }>(value: T): Omit<T, 'chapterKey'> {
  const rest: Partial<T> = { ...value };
  delete rest.chapterKey;
  return rest as Omit<T, 'chapterKey'>;
}
async function selectedVersion(database: Promise<IDBDatabase>, workId: string, chapterId: string): Promise<{ found: boolean; version?: ChapterVersion }> {
  const selection = await get<ReadingSelection & { key: string }>(database, 'readingSelections', chapterKey(workId, chapterId));
  if (!selection) return { found: false };
  if (!selection.versionId) return { found: true };
  const version = await get<ChapterVersion & { chapterKey: string }>(database, 'chapterVersions', selection.versionId);
  return { found: true, version: version && withoutChapterKey(version) };
}
async function selectedVersionsForWork(database: Promise<IDBDatabase>, workId: string): Promise<ChapterVersion[]> {
  const selections = await getAllFromIndex<ReadingSelection & { key: string }>(database, 'readingSelections', 'workId', workId);
  const versions = await Promise.all(selections.flatMap((selection) => selection.versionId
    ? [get<ChapterVersion & { chapterKey: string }>(database, 'chapterVersions', selection.versionId)]
    : []));
  return versions.flatMap((version) => version ? [withoutChapterKey(version)] : []);
}
function sortResults(results: SavedChapterResult[]): SavedChapterResult[] { return results.sort((a, b) => a.chapterId.localeCompare(b.chapterId, undefined, { numeric: true })); }
function sortVersions(versions: ChapterVersion[]): ChapterVersion[] {
  return versions.sort((a, b) => a.chapterId.localeCompare(b.chapterId, undefined, { numeric: true }) || a.versionNumber - b.versionNumber);
}
function sortDescriptors(descriptors: ChapterDescriptor[]): ChapterDescriptor[] {
  return descriptors.sort((a, b) => a.ordinal - b.ordinal || a.chapterId.localeCompare(b.chapterId, undefined, { numeric: true }));
}
function inferredCounters(versions: ChapterVersion[]): VersionCounter[] {
  const counters = new Map<string, VersionCounter>();
  for (const version of versions) {
    const key = chapterKey(version.workId, version.chapterId);
    const nextVersionNumber = version.versionNumber + 1;
    if ((counters.get(key)?.nextVersionNumber ?? 0) < nextVersionNumber) counters.set(key, { workId: version.workId, chapterId: version.chapterId, nextVersionNumber });
  }
  return [...counters.values()];
}
function newVersionId(): string { return globalThis.crypto?.randomUUID?.() ?? `version-${Date.now()}-${Math.random().toString(36).slice(2)}`; }
function assertParent(versions: Map<string, ChapterVersion>, result: SavedChapterResult, parentVersionId?: string): void {
  if (!parentVersionId) return;
  const parent = versions.get(parentVersionId);
  if (!parent || parent.workId !== result.workId || parent.chapterId !== result.chapterId) throw new Error('The transformation base does not belong to this chapter.');
  if (parent.sourceFingerprint !== result.sourceFingerprint) throw new Error('A stale chapter version cannot be used as a transformation base.');
}
function descendantIds(versions: Map<string, ChapterVersion>, rootId: string): Set<string> {
  const found = new Set([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const version of versions.values()) if (version.parentVersionId && found.has(version.parentVersionId) && !found.has(version.versionId)) {
      found.add(version.versionId); changed = true;
    }
  }
  return found;
}

function isRangeJobRecord(value: unknown): value is { status: string; chapterStates: Record<string, unknown>; [key: string]: unknown } {
  return Boolean(value && typeof value === 'object' && typeof (value as { status?: unknown }).status === 'string'
    && (value as { chapterStates?: unknown }).chapterStates && typeof (value as { chapterStates?: unknown }).chapterStates === 'object');
}

function isTransientChapterState(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const status = (value as { status?: unknown }).status;
  return status === 'generating' || status === 'needs-review';
}
