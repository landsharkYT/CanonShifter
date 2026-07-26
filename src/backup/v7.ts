import { strFromU8, strToU8, unzipSync } from 'fflate';
import { isTransformationGuardrails } from '../presets';
import type { BackupSummary } from '../retention/service';
import type { ChapterDescriptor, ChapterVersion, ReadingSelection, VersionCounter, WorkDescriptor } from '../storage/story-data';
import { sanitizeTransformedHtml } from '../transformation/service';
import { zipStored } from './archive';

const MAX_ARCHIVE_BYTES = 512 * 1024 * 1024;
const MAX_EXPANDED_BYTES = 512 * 1024 * 1024;
const MAX_ENTRY_BYTES = 100 * 1024 * 1024;
const MAX_METADATA_BYTES = 2 * 1024 * 1024;
const MAX_ENTRIES = 2004;

interface Entry { path: string; sha256: string; bytes: number }
interface Manifest {
  version: 7;
  createdAt: string;
  workEnablement: Record<string, boolean>;
  versionCounters: VersionCounter[];
  entries: Entry[];
}

export interface ReadV7Backup {
  summary: BackupSummary;
  settingsJson: string;
  versions: ChapterVersion[];
  selections: ReadingSelection[];
  descriptors: ChapterDescriptor[];
  workDescriptors: WorkDescriptor[];
  workEnablement: Record<string, boolean>;
  versionCounters: VersionCounter[];
}

export async function createV7Backup(
  settingsJson: string,
  versions: ChapterVersion[],
  selections: ReadingSelection[],
  descriptors: ChapterDescriptor[],
  workDescriptors: WorkDescriptor[],
  workEnablement: Record<string, boolean>,
  versionCounters: VersionCounter[]
): Promise<ArrayBuffer> {
  validateRecords(versions, selections, descriptors, workDescriptors, workEnablement, versionCounters);
  const files: Record<string, Uint8Array> = {
    'settings.json': strToU8(settingsJson),
    'selections.json': strToU8(JSON.stringify(selections)),
    'descriptors.json': strToU8(JSON.stringify(descriptors)),
    'works.json': strToU8(JSON.stringify(workDescriptors))
  };
  if (Object.values(files).some(({ byteLength }) => byteLength > MAX_METADATA_BYTES)) throw new Error('V7 backup metadata exceeds its entry limit.');
  versions.forEach((version, index) => {
    const bytes = strToU8(JSON.stringify(version));
    if (bytes.byteLength > MAX_ENTRY_BYTES) throw new Error('A chapter version exceeds the V7 backup entry limit.');
    files[recordPath(index)] = bytes;
  });
  if (Object.keys(files).length + 1 > MAX_ENTRIES) throw new Error('V7 backup contains too many entries.');
  const entries = await Promise.all(Object.entries(files).map(async ([path, bytes]) => ({
    path, bytes: bytes.byteLength, sha256: await sha256(bytes)
  })));
  const manifest: Manifest = {
    version: 7,
    createdAt: new Date().toISOString(),
    workEnablement,
    versionCounters,
    entries
  };
  files['manifest.json'] = strToU8(JSON.stringify(manifest));
  const archive = zipStored(files);
  if (archive.byteLength > MAX_ARCHIVE_BYTES) throw new Error('V7 backup exceeds the archive size limit.');
  return archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength) as ArrayBuffer;
}

export async function readV7Backup(input: ArrayBuffer | Uint8Array): Promise<ReadV7Backup> {
  const archive = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (archive.byteLength > MAX_ARCHIVE_BYTES) throw new Error('V7 backup exceeds the archive size limit.');
  const files = unzipSync(archive);
  const manifestBytes = files['manifest.json'];
  if (!manifestBytes) throw new Error('V7 backup manifest is missing.');
  const manifest = parseManifest(strFromU8(manifestBytes));
  const expected = new Set(['manifest.json', ...manifest.entries.map(({ path }) => path)]);
  if (Object.keys(files).length !== expected.size || Object.keys(files).some((path) => !expected.has(path))) throw new Error('V7 backup contains unknown or duplicate entries.');
  let expanded = 0;
  for (const entry of manifest.entries) {
    const bytes = files[entry.path];
    expanded += bytes?.byteLength ?? 0;
    if (!bytes || bytes.byteLength !== entry.bytes || await sha256(bytes) !== entry.sha256) throw new Error(`V7 backup hash or size mismatch for ${entry.path}.`);
  }
  if (expanded > MAX_EXPANDED_BYTES) throw new Error('V7 backup exceeds the total expanded-size limit.');
  const settingsJson = strFromU8(required(files, 'settings.json'));
  const settings = JSON.parse(settingsJson) as { version?: unknown; transformations?: unknown[]; userPresets?: unknown[] };
  if (settings.version !== 3 || !Array.isArray(settings.transformations) || settings.transformations.length || !Array.isArray(settings.userPresets)) throw new Error('Invalid V7 settings.');
  const selections = parseArray<ReadingSelection>(files, 'selections.json');
  const descriptors = parseArray<ChapterDescriptor>(files, 'descriptors.json');
  const workDescriptors = parseArray<WorkDescriptor>(files, 'works.json');
  const versions = manifest.entries.filter(({ path }) => /^records\/version-\d{6}\.json$/u.test(path))
    .map(({ path }) => JSON.parse(strFromU8(required(files, path))) as ChapterVersion);
  validateRecords(versions, selections, descriptors, workDescriptors, manifest.workEnablement, manifest.versionCounters);
  return {
    summary: { version: 7, transformations: versions.length, userPresets: settings.userPresets.length },
    settingsJson, versions, selections, descriptors, workDescriptors,
    workEnablement: manifest.workEnablement, versionCounters: manifest.versionCounters
  };
}

function parseManifest(raw: string): Manifest {
  const value = JSON.parse(raw) as Partial<Manifest>;
  if (value.version !== 7 || typeof value.createdAt !== 'string' || !Array.isArray(value.entries)
    || !Array.isArray(value.versionCounters) || !value.workEnablement || typeof value.workEnablement !== 'object') throw new Error('Invalid V7 backup manifest.');
  if (Object.keys(value).some((key) => !['version', 'createdAt', 'workEnablement', 'versionCounters', 'entries'].includes(key))) throw new Error('Invalid V7 backup manifest.');
  for (const entry of value.entries) {
    if (!entry || !/^(?:settings|selections|descriptors|works)\.json$|^records\/version-\d{6}\.json$/u.test(entry.path)
      || !/^[a-f\d]{64}$/u.test(entry.sha256) || !Number.isSafeInteger(entry.bytes) || entry.bytes < 0) throw new Error('Invalid V7 backup entry.');
  }
  if (new Set(value.entries.map(({ path }) => path)).size !== value.entries.length) throw new Error('Duplicate V7 backup entry.');
  return value as Manifest;
}

function validateRecords(
  versions: ChapterVersion[],
  selections: ReadingSelection[],
  descriptors: ChapterDescriptor[],
  works: WorkDescriptor[],
  enablement: Record<string, boolean>,
  counters: VersionCounter[]
): void {
  const workIds = new Set<string>();
  for (const work of works) {
    if (!work || !validWorkId(work.workId) || !/^[a-z][a-z0-9-]{0,63}$/u.test(work.sourceId)
      || typeof work.nativeWorkId !== 'string' || !work.nativeWorkId || work.nativeWorkId.length > 256
      || typeof work.title !== 'string' || !work.title.trim() || work.title.length > 10_000
      || workIds.has(work.workId)) throw new Error('Invalid or duplicate V7 Work descriptor.');
    workIds.add(work.workId);
  }
  const lineage = new Set<string>();
  const versionIds = new Set<string>();
  for (const version of versions) {
    const key = identityKey(version);
    validateVersion(version);
    if (!workIds.has(version.workId) || versionIds.has(version.versionId)) throw new Error('Invalid V7 version identity.');
    versionIds.add(version.versionId);
    lineage.add(key);
  }
  const descriptorKeys = new Set<string>();
  for (const descriptor of descriptors) {
    const key = identityKey(descriptor);
    if (!workIds.has(descriptor.workId) || !validChapterId(descriptor.chapterId) || !Number.isSafeInteger(descriptor.ordinal)
      || descriptor.ordinal < 1 || typeof descriptor.title !== 'string' || !descriptor.title.trim() || descriptor.title.length > 10_000
      || descriptorKeys.has(key)) throw new Error('Invalid or duplicate V7 chapter descriptor.');
    descriptorKeys.add(key);
  }
  if (lineage.size !== descriptorKeys.size || [...lineage].some((key) => !descriptorKeys.has(key))) throw new Error('V7 chapter descriptors must match retained lineages.');
  const selectionKeys = new Set<string>();
  for (const selection of selections) {
    const key = identityKey(selection);
    if (!lineage.has(key) || selectionKeys.has(key) || selection.versionId && !versions.some((version) => version.versionId === selection.versionId && identityKey(version) === key)) throw new Error('Invalid V7 reading selection.');
    selectionKeys.add(key);
  }
  for (const [workId, enabled] of Object.entries(enablement)) if (!workIds.has(workId) || typeof enabled !== 'boolean') throw new Error('Invalid V7 work enablement.');
  for (const counter of counters) if (!lineage.has(identityKey(counter)) || !Number.isSafeInteger(counter.nextVersionNumber) || counter.nextVersionNumber < 1) throw new Error('Invalid V7 version counter.');
}

function validateVersion(value: ChapterVersion): void {
  if (!validWorkId(value.workId) || !validChapterId(value.chapterId) || !/^[a-zA-Z0-9._-]{1,128}$/u.test(value.versionId)
    || !Number.isSafeInteger(value.versionNumber) || value.versionNumber < 1 || !/^[a-f\d]{64}$/u.test(value.sourceFingerprint)
    || typeof value.transformedHtml !== 'string' || sanitizeTransformedHtml(value.transformedHtml) !== value.transformedHtml
    || typeof value.instruction !== 'string' || !isTransformationGuardrails(value.guardrails)) throw new Error('Invalid V7 chapter version.');
}

function validWorkId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z][a-z0-9-]{0,63}:[^\s:][^\s]{0,255}$|^\d{1,32}$/u.test(value);
}
function validChapterId(value: unknown): value is string { return typeof value === 'string' && /^[^\s/\\]{1,256}$/u.test(value); }
function identityKey(value: { workId: string; chapterId: string }): string { return JSON.stringify([value.workId, value.chapterId]); }
function recordPath(index: number): string { return `records/version-${String(index + 1).padStart(6, '0')}.json`; }
function required(files: Record<string, Uint8Array>, path: string): Uint8Array {
  const value = files[path];
  if (!value) throw new Error(`V7 backup is missing ${path}.`);
  return value;
}
function parseArray<T>(files: Record<string, Uint8Array>, path: string): T[] {
  const value: unknown = JSON.parse(strFromU8(required(files, path)));
  if (!Array.isArray(value)) throw new Error(`Invalid V7 ${path}.`);
  return value as T[];
}
async function sha256(bytes: Uint8Array): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>))].map((value) => value.toString(16).padStart(2, '0')).join('');
}
