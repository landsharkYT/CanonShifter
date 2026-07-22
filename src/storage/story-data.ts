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
  receipt?: TransformationReceipt;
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
  replaceAll(chapterResults: SavedChapterResult[], workRetentions: WorkRetention[]): Promise<void>;
  clearAll(): Promise<void>;
}

export function createMemoryStoryDataRepository(): StoryDataRepository {
  const results = new Map<string, SavedChapterResult>();
  const jobs = new Map<string, StoredRangeJob>();
  const works = new Map<string, WorkRetention>();
  return {
    async saveChapterResult(result) { results.set(chapterKey(result.workId, result.chapterId), structuredClone(result)); },
    async chapterResult(workId, chapterId) { return clone(results.get(chapterKey(workId, chapterId))); },
    async resultsForWork(workId) { return sortResults([...results.values()].filter((result) => result.workId === workId).map((result) => structuredClone(result))); },
    async allChapterResults() { return [...results.values()].map((result) => structuredClone(result)); },
    async deleteChapterResult(workId, chapterId) { results.delete(chapterKey(workId, chapterId)); },
    async deleteResultsForWork(workId) { for (const [key, result] of results) if (result.workId === workId) results.delete(key); },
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
    async replaceAll(chapterResults, workRetentions) {
      results.clear(); jobs.clear(); works.clear();
      for (const result of chapterResults) results.set(chapterKey(result.workId, result.chapterId), structuredClone(result));
      for (const work of workRetentions) works.set(work.workId, structuredClone(work));
    },
    async clearAll() { results.clear(); jobs.clear(); works.clear(); }
  };
}

export function createIndexedDbStoryDataRepository(factory: IDBFactory = indexedDB): StoryDataRepository {
  const database = openDatabase(factory);
  return {
    saveChapterResult: (result) => put(database, 'chapterResults', { ...result, key: chapterKey(result.workId, result.chapterId) }),
    async chapterResult(workId, chapterId) {
      const record = await get<SavedChapterResult & { key: string }>(database, 'chapterResults', chapterKey(workId, chapterId));
      return record && withoutKey(record);
    },
    async resultsForWork(workId) {
      const records = await getAllFromIndex<SavedChapterResult & { key: string }>(database, 'chapterResults', 'workId', workId);
      return sortResults(records.map(withoutKey));
    },
    async allChapterResults() { return (await getAll<SavedChapterResult & { key: string }>(database, 'chapterResults')).map(withoutKey); },
    deleteChapterResult: (workId, chapterId) => remove(database, 'chapterResults', chapterKey(workId, chapterId)),
    async deleteResultsForWork(workId) {
      const records = await getAllFromIndex<SavedChapterResult & { key: string }>(database, 'chapterResults', 'workId', workId);
      await Promise.all(records.map((record) => remove(database, 'chapterResults', record.key)));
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
    async replaceAll(chapterResults, workRetentions) {
      const db = await database;
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(['chapterResults', 'rangeJobs', 'works'], 'readwrite');
        transaction.objectStore('chapterResults').clear();
        transaction.objectStore('rangeJobs').clear();
        transaction.objectStore('works').clear();
        for (const result of chapterResults) transaction.objectStore('chapterResults').put({ ...result, key: chapterKey(result.workId, result.chapterId) });
        for (const work of workRetentions) transaction.objectStore('works').put(work);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error ?? new Error('Unable to replace CanonShifter story data.'));
        transaction.onabort = () => reject(transaction.error ?? new Error('CanonShifter story-data replacement was aborted.'));
      });
    },
    async clearAll() {
      const db = await database;
      await Promise.all(['chapterResults', 'rangeJobs', 'works'].map((store) => requestResult(db.transaction(store, 'readwrite').objectStore(store).clear())));
    }
  };
}

export async function storyDataUsage(repository: StoryDataRepository): Promise<{ totalBytes: number; works: Array<{ workId: string; bytes: number }> }> {
  const byWork = new Map<string, number>();
  for (const result of await repository.allChapterResults()) {
    byWork.set(result.workId, (byWork.get(result.workId) ?? 0) + byteLength(JSON.stringify(result)));
  }
  for (const job of await repository.rangeJobs()) byWork.set(job.workId, (byWork.get(job.workId) ?? 0) + byteLength(JSON.stringify(job)));
  for (const work of await repository.workRetentions()) byWork.set(work.workId, (byWork.get(work.workId) ?? 0) + byteLength(JSON.stringify(work)));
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
  const all = await repository.allChapterResults();
  const retained = all.filter((result) => !(result.workId === candidate.workId && result.chapterId === candidate.chapterId));
  const candidateBytes = byteLength(JSON.stringify(candidate));
  const workBytes = retained.filter(({ workId }) => workId === candidate.workId)
    .reduce((total, result) => total + byteLength(JSON.stringify(result)), candidateBytes);
  if (workBytes > limits.workBytes) throw new Error('This chapter result would exceed CanonShifter’s per-work retained-data limit.');
  const totalBytes = retained.reduce((total, result) => total + byteLength(JSON.stringify(result)), candidateBytes);
  if (totalBytes > limits.totalBytes) throw new Error('This chapter result would exceed CanonShifter’s total story-data limit.');
}

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open('canonshifter-story-data', 2);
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
function sortResults(results: SavedChapterResult[]): SavedChapterResult[] { return results.sort((a, b) => a.chapterId.localeCompare(b.chapterId, undefined, { numeric: true })); }

function isRangeJobRecord(value: unknown): value is { status: string; chapterStates: Record<string, unknown>; [key: string]: unknown } {
  return Boolean(value && typeof value === 'object' && typeof (value as { status?: unknown }).status === 'string'
    && (value as { chapterStates?: unknown }).chapterStates && typeof (value as { chapterStates?: unknown }).chapterStates === 'object');
}

function isTransientChapterState(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const status = (value as { status?: unknown }).status;
  return status === 'generating' || status === 'needs-review';
}
