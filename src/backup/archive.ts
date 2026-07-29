import { strFromU8, strToU8, unzipSync } from 'fflate';
import { isTransformationGuardrails } from '../presets';
import type { BackupSummary } from '../retention/service';
import type { ChapterDescriptor, ChapterVersion, ReadingSelection, SavedChapterResult, VersionCounter } from '../storage/story-data';
import { sanitizeTransformedHtml } from '../transformation/service';

const MAX_ARCHIVE_BYTES = 512 * 1024 * 1024;
const MAX_EXPANDED_BYTES = 512 * 1024 * 1024;
const MAX_ENTRY_BYTES = 100 * 1024 * 1024;
const MAX_SETTINGS_BYTES = 2 * 1024 * 1024;
const MAX_ENTRIES = 2002;
const MAX_COMPRESSION_RATIO = 100;

interface ManifestEntry { path: string; sha256: string; bytes: number }
interface BackupManifest {
  version: 4;
  createdAt: string;
  settingsPath: 'settings.json';
  workEnablement: Record<string, boolean>;
  entries: ManifestEntry[];
}

interface V5Manifest {
  version: 5;
  createdAt: string;
  settingsPath: 'settings.json';
  selectionsPath: 'selections.json';
  workEnablement: Record<string, boolean>;
  versionCounters: VersionCounter[];
  entries: ManifestEntry[];
}

interface V6Manifest {
  version: 6;
  createdAt: string;
  settingsPath: 'settings.json';
  selectionsPath: 'selections.json';
  descriptorsPath: 'descriptors.json';
  workEnablement: Record<string, boolean>;
  versionCounters: VersionCounter[];
  entries: ManifestEntry[];
}

export interface ReadV4Backup {
  summary: BackupSummary;
  settingsJson: string;
  chapterResults: SavedChapterResult[];
  workEnablement: Record<string, boolean>;
}

export interface ReadV5Backup {
  summary: BackupSummary;
  settingsJson: string;
  versions: ChapterVersion[];
  selections: ReadingSelection[];
  workEnablement: Record<string, boolean>;
  versionCounters: VersionCounter[];
}

export interface ReadV6Backup extends ReadV5Backup {
  descriptors: ChapterDescriptor[];
}

export async function createV6Backup(
  settingsJson: string,
  versions: ChapterVersion[],
  selections: ReadingSelection[],
  descriptors: ChapterDescriptor[],
  workEnablement: Record<string, boolean>,
  versionCounters: VersionCounter[] = countersFor(versions)
): Promise<ArrayBuffer> {
  validateVersionGraph(versions, selections);
  validateVersionCounters(versionCounters, versions);
  validateChapterDescriptors(descriptors, versions);
  const files: Record<string, Uint8Array> = {
    'settings.json': strToU8(settingsJson),
    'selections.json': strToU8(JSON.stringify(selections)),
    'descriptors.json': strToU8(JSON.stringify(descriptors))
  };
  if (Object.values(files).some((bytes) => bytes.byteLength > MAX_SETTINGS_BYTES)) throw new Error('V6 backup metadata exceeds its entry limit.');
  for (const version of versions) {
    assertChapterVersion(version);
    const path = versionPath(version);
    if (files[path]) throw new Error('Duplicate chapter version identity in V6 backup.');
    const bytes = strToU8(JSON.stringify(version));
    if (bytes.byteLength > MAX_ENTRY_BYTES) throw new Error('A chapter version exceeds the V6 backup entry limit.');
    files[path] = bytes;
  }
  const entries = await manifestEntries(files);
  if (Object.keys(files).length + 1 > MAX_ENTRIES) throw new Error('V6 backup contains too many entries.');
  const manifest: V6Manifest = {
    version: 6, createdAt: new Date().toISOString(), settingsPath: 'settings.json', selectionsPath: 'selections.json',
    descriptorsPath: 'descriptors.json', workEnablement, versionCounters, entries
  };
  files['manifest.json'] = strToU8(JSON.stringify(manifest));
  const archive = zipStored(files);
  if (archive.byteLength > MAX_ARCHIVE_BYTES) throw new Error('V6 backup exceeds the archive size limit.');
  return archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength) as ArrayBuffer;
}

export async function readV6Backup(input: ArrayBuffer | Uint8Array): Promise<ReadV6Backup> {
  const archive = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (archive.byteLength > MAX_ARCHIVE_BYTES) throw new Error('V6 backup exceeds the archive size limit.');
  const central = inspectCentralDirectory(archive);
  const files = unzipSync(archive);
  const manifestBytes = files['manifest.json'];
  if (!manifestBytes) throw new Error('V6 backup manifest is missing.');
  const manifest = parseV6Manifest(strFromU8(manifestBytes));
  const expectedPaths = new Set(['manifest.json', ...manifest.entries.map(({ path }) => path)]);
  if (Object.keys(files).length !== expectedPaths.size || Object.keys(files).some((path) => !expectedPaths.has(path))) throw new Error('V6 backup contains unknown or duplicate entries.');
  for (const entry of manifest.entries) {
    const bytes = files[entry.path];
    if (!bytes || bytes.byteLength !== entry.bytes || await sha256(bytes) !== entry.sha256) throw new Error(`V6 backup hash or size mismatch for ${entry.path}.`);
  }
  if (central.expandedBytes !== Object.values(files).reduce((total, bytes) => total + bytes.byteLength, 0)) throw new Error('V6 backup expanded-size metadata is inconsistent.');
  const settingsJson = strFromU8(files[manifest.settingsPath]!);
  const settings = parseSettings(settingsJson);
  const selections: unknown = JSON.parse(strFromU8(files[manifest.selectionsPath]!));
  const descriptors: unknown = JSON.parse(strFromU8(files[manifest.descriptorsPath]!));
  if (!Array.isArray(selections)) throw new Error('Invalid V6 reading selections.');
  if (!Array.isArray(descriptors)) throw new Error('Invalid V6 chapter descriptors.');
  const versions = manifest.entries.filter(({ path }) => path.startsWith('version-')).map(({ path }) => {
    const value: unknown = JSON.parse(strFromU8(files[path]!));
    assertChapterVersion(value);
    if (versionPath(value) !== path) throw new Error('V6 version entry identity does not match its path.');
    return value;
  }).sort((a, b) => a.chapterId.localeCompare(b.chapterId, undefined, { numeric: true }) || a.versionNumber - b.versionNumber);
  validateVersionGraph(versions, selections as ReadingSelection[]);
  validateVersionCounters(manifest.versionCounters, versions);
  validateChapterDescriptors(descriptors as ChapterDescriptor[], versions);
  return {
    summary: { version: 6, transformations: versions.length, userPresets: Array.isArray(settings.userPresets) ? settings.userPresets.length : 0 },
    settingsJson, versions, selections: selections as ReadingSelection[], descriptors: descriptors as ChapterDescriptor[],
    workEnablement: manifest.workEnablement, versionCounters: manifest.versionCounters
  };
}

export async function createV5Backup(settingsJson: string, versions: ChapterVersion[], selections: ReadingSelection[], workEnablement: Record<string, boolean>, versionCounters: VersionCounter[] = countersFor(versions)): Promise<ArrayBuffer> {
  validateVersionGraph(versions, selections);
  validateVersionCounters(versionCounters, versions);
  const files: Record<string, Uint8Array> = {
    'settings.json': strToU8(settingsJson),
    'selections.json': strToU8(JSON.stringify(selections))
  };
  if (files['settings.json']!.byteLength > MAX_SETTINGS_BYTES || files['selections.json']!.byteLength > MAX_SETTINGS_BYTES) throw new Error('V5 backup metadata exceeds its entry limit.');
  const entries: ManifestEntry[] = [];
  for (const version of versions) {
    assertChapterVersion(version);
    const path = versionPath(version);
    if (files[path]) throw new Error('Duplicate chapter version identity in backup.');
    const bytes = strToU8(JSON.stringify(version));
    if (bytes.byteLength > MAX_ENTRY_BYTES) throw new Error('A chapter version exceeds the V5 backup entry limit.');
    files[path] = bytes;
  }
  for (const [path, bytes] of Object.entries(files)) entries.push({ path, sha256: await sha256(bytes), bytes: bytes.byteLength });
  if (Object.keys(files).length + 1 > MAX_ENTRIES) throw new Error('V5 backup contains too many entries.');
  const manifest: V5Manifest = { version: 5, createdAt: new Date().toISOString(), settingsPath: 'settings.json', selectionsPath: 'selections.json', workEnablement, versionCounters, entries };
  files['manifest.json'] = strToU8(JSON.stringify(manifest));
  const archive = zipStored(files);
  if (archive.byteLength > MAX_ARCHIVE_BYTES) throw new Error('V5 backup exceeds the archive size limit.');
  return archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength) as ArrayBuffer;
}

export async function readV5Backup(input: ArrayBuffer | Uint8Array): Promise<ReadV5Backup> {
  const archive = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (archive.byteLength > MAX_ARCHIVE_BYTES) throw new Error('V5 backup exceeds the archive size limit.');
  const central = inspectCentralDirectory(archive);
  const files = unzipSync(archive);
  const manifestBytes = files['manifest.json'];
  if (!manifestBytes) throw new Error('V5 backup manifest is missing.');
  const manifest = parseV5Manifest(strFromU8(manifestBytes));
  const expectedPaths = new Set(['manifest.json', ...manifest.entries.map(({ path }) => path)]);
  if (Object.keys(files).length !== expectedPaths.size || Object.keys(files).some((path) => !expectedPaths.has(path))) throw new Error('V5 backup contains unknown or duplicate entries.');
  for (const entry of manifest.entries) {
    const bytes = files[entry.path];
    if (!bytes || bytes.byteLength !== entry.bytes || await sha256(bytes) !== entry.sha256) throw new Error(`V5 backup hash or size mismatch for ${entry.path}.`);
  }
  if (central.expandedBytes !== Object.values(files).reduce((total, bytes) => total + bytes.byteLength, 0)) throw new Error('V5 backup expanded-size metadata is inconsistent.');
  const settingsJson = strFromU8(files[manifest.settingsPath]!);
  const settings = parseSettings(settingsJson);
  const selections = JSON.parse(strFromU8(files[manifest.selectionsPath]!)) as unknown;
  if (!Array.isArray(selections)) throw new Error('Invalid V5 reading selections.');
  const versions = manifest.entries.filter(({ path }) => path.startsWith('version-')).map(({ path }) => {
    const value: unknown = JSON.parse(strFromU8(files[path]!));
    assertChapterVersion(value);
    if (versionPath(value) !== path) throw new Error('V5 version entry identity does not match its path.');
    return value;
  }).sort((a, b) => a.chapterId.localeCompare(b.chapterId, undefined, { numeric: true }) || a.versionNumber - b.versionNumber);
  validateVersionGraph(versions, selections as ReadingSelection[]);
  validateVersionCounters(manifest.versionCounters, versions);
  return { summary: { version: 5, transformations: versions.length, userPresets: Array.isArray(settings.userPresets) ? settings.userPresets.length : 0 }, settingsJson, versions, selections: selections as ReadingSelection[], workEnablement: manifest.workEnablement, versionCounters: manifest.versionCounters };
}

export async function createV4Backup(
  settingsJson: string,
  chapterResults: SavedChapterResult[],
  workEnablement: Record<string, boolean>
): Promise<ArrayBuffer> {
  const files: Record<string, Uint8Array> = { 'settings.json': strToU8(settingsJson) };
  const entries: ManifestEntry[] = [];
  for (const result of chapterResults) {
    assertChapterResult(result);
    const path = chapterPath(result.workId, result.chapterId);
    if (files[path]) throw new Error('Duplicate chapter result identity in backup.');
    const bytes = strToU8(JSON.stringify(result));
    if (bytes.byteLength > MAX_ENTRY_BYTES) throw new Error('A chapter result exceeds the V4 backup entry limit.');
    files[path] = bytes;
    entries.push({ path, sha256: await sha256(bytes), bytes: bytes.byteLength });
  }
  const settingsBytes = files['settings.json']!;
  if (settingsBytes.byteLength > MAX_SETTINGS_BYTES) throw new Error('Backup settings exceed the V4 entry limit.');
  entries.unshift({ path: 'settings.json', sha256: await sha256(settingsBytes), bytes: settingsBytes.byteLength });
  const manifest: BackupManifest = {
    version: 4,
    createdAt: new Date().toISOString(),
    settingsPath: 'settings.json',
    workEnablement,
    entries
  };
  files['manifest.json'] = strToU8(JSON.stringify(manifest));
  const archive = zipStored(files);
  if (archive.byteLength > MAX_ARCHIVE_BYTES) throw new Error('V4 backup exceeds the archive size limit.');
  return archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength) as ArrayBuffer;
}

export async function readV4Backup(input: ArrayBuffer | Uint8Array): Promise<ReadV4Backup> {
  const archive = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (archive.byteLength > MAX_ARCHIVE_BYTES) throw new Error('V4 backup exceeds the archive size limit.');
  const central = inspectCentralDirectory(archive);
  const files = unzipSync(archive);
  const manifestBytes = files['manifest.json'];
  if (!manifestBytes) throw new Error('V4 backup manifest is missing.');
  const manifest = parseManifest(strFromU8(manifestBytes));
  const expectedPaths = new Set(['manifest.json', ...manifest.entries.map(({ path }) => path)]);
  if (Object.keys(files).length !== expectedPaths.size || Object.keys(files).some((path) => !expectedPaths.has(path))) {
    throw new Error('V4 backup contains unknown or duplicate entries.');
  }
  for (const entry of manifest.entries) {
    const bytes = files[entry.path];
    if (!bytes || bytes.byteLength !== entry.bytes || await sha256(bytes) !== entry.sha256) throw new Error(`V4 backup hash or size mismatch for ${entry.path}.`);
  }
  if (central.expandedBytes !== Object.values(files).reduce((total, bytes) => total + bytes.byteLength, 0)) throw new Error('V4 backup expanded-size metadata is inconsistent.');
  const settingsBytes = files[manifest.settingsPath]!;
  const settingsJson = strFromU8(settingsBytes);
  const settings = parseSettings(settingsJson);
  const chapterResults = manifest.entries.filter(({ path }) => path.startsWith('chapter-')).map(({ path }) => {
    const parsed: unknown = JSON.parse(strFromU8(files[path]!));
    assertChapterResult(parsed);
    if (chapterPath(parsed.workId, parsed.chapterId) !== path) throw new Error('V4 chapter entry identity does not match its path.');
    return parsed;
  });
  return {
    summary: { version: 4, transformations: chapterResults.length, userPresets: Array.isArray(settings.userPresets) ? settings.userPresets.length : 0 },
    settingsJson,
    chapterResults,
    workEnablement: manifest.workEnablement
  };
}

function inspectCentralDirectory(archive: Uint8Array): { expandedBytes: number } {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  let eocd = -1;
  for (let offset = archive.byteLength - 22; offset >= Math.max(0, archive.byteLength - 65_557); offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) { eocd = offset; break; }
  }
  if (eocd < 0) throw new Error('Invalid V4 ZIP archive.');
  const count = view.getUint16(eocd + 10, true);
  const centralOffset = view.getUint32(eocd + 16, true);
  if (count < 2 || count > MAX_ENTRIES) throw new Error('V4 backup entry count is outside allowed bounds.');
  const names = new Set<string>();
  let expandedBytes = 0;
  let offset = centralOffset;
  for (let index = 0; index < count; index += 1) {
    if (offset + 46 > archive.byteLength || view.getUint32(offset, true) !== 0x02014b50) throw new Error('Invalid V4 ZIP central directory.');
    const compressed = view.getUint32(offset + 20, true);
    const expanded = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const nameStart = offset + 46;
    const name = new TextDecoder().decode(archive.subarray(nameStart, nameStart + nameLength));
    assertEntryPath(name);
    if (names.has(name)) throw new Error('V4 backup contains duplicate entries.');
    names.add(name);
    const limit = name === 'manifest.json' || name === 'settings.json' ? MAX_SETTINGS_BYTES : MAX_ENTRY_BYTES;
    if (expanded > limit) throw new Error(`V4 backup entry ${name} exceeds its expanded-size limit.`);
    if (expanded > 0 && compressed === 0 || compressed > 0 && expanded / compressed > MAX_COMPRESSION_RATIO) throw new Error(`V4 backup entry ${name} exceeds the compression-ratio limit.`);
    expandedBytes += expanded;
    if (expandedBytes > MAX_EXPANDED_BYTES) throw new Error('V4 backup exceeds the total expanded-size limit.');
    offset = nameStart + nameLength + extraLength + commentLength;
  }
  return { expandedBytes };
}

function assertEntryPath(path: string): void {
  if (path === 'manifest.json' || path === 'settings.json' || path === 'selections.json' || path === 'descriptors.json'
    || /^chapter-\d{1,32}--(?:\d{1,32}|work-\d{1,32})\.json$/u.test(path)
    || /^version-\d{1,32}--(?:\d{1,32}|work-\d{1,32})--[a-zA-Z0-9._-]{1,128}\.json$/u.test(path)) return;
  throw new Error(`V4 backup contains an invalid entry path: ${path || '(empty)'}.`);
}

function parseV6Manifest(raw: string): V6Manifest {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new Error('Invalid V6 backup manifest JSON.'); }
  if (!isRecord(parsed) || parsed.version !== 6 || parsed.settingsPath !== 'settings.json' || parsed.selectionsPath !== 'selections.json'
    || parsed.descriptorsPath !== 'descriptors.json' || typeof parsed.createdAt !== 'string' || !Array.isArray(parsed.entries)
    || !Array.isArray(parsed.versionCounters) || !isRecord(parsed.workEnablement)) throw new Error('Invalid V6 backup manifest schema.');
  assertExactKeys(parsed, ['version', 'createdAt', 'settingsPath', 'selectionsPath', 'descriptorsPath', 'workEnablement', 'versionCounters', 'entries'], 'manifest');
  for (const entry of parsed.entries) {
    if (!isRecord(entry) || typeof entry.path !== 'string' || typeof entry.sha256 !== 'string' || !/^[a-f\d]{64}$/u.test(entry.sha256)
      || !Number.isInteger(entry.bytes) || (entry.bytes as number) < 0) throw new Error('Invalid V6 backup manifest entries.');
    assertExactKeys(entry, ['path', 'sha256', 'bytes'], 'manifest entry');
    assertEntryPath(entry.path);
  }
  if (new Set((parsed.entries as ManifestEntry[]).map(({ path }) => path)).size !== parsed.entries.length) throw new Error('V6 backup manifest contains duplicate entries.');
  if (!Object.entries(parsed.workEnablement).every(([workId, enabled]) => /^\d{1,32}$/u.test(workId) && typeof enabled === 'boolean')) throw new Error('Invalid V6 work enablement.');
  return parsed as unknown as V6Manifest;
}

function parseV5Manifest(raw: string): V5Manifest {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new Error('Invalid V5 backup manifest JSON.'); }
  if (!isRecord(parsed) || parsed.version !== 5 || parsed.settingsPath !== 'settings.json' || parsed.selectionsPath !== 'selections.json'
    || typeof parsed.createdAt !== 'string' || !Array.isArray(parsed.entries) || !Array.isArray(parsed.versionCounters) || !isRecord(parsed.workEnablement)) throw new Error('Invalid V5 backup manifest schema.');
  assertExactKeys(parsed, ['version', 'createdAt', 'settingsPath', 'selectionsPath', 'workEnablement', 'versionCounters', 'entries'], 'manifest');
  for (const entry of parsed.entries) {
    if (!isRecord(entry) || typeof entry.path !== 'string' || typeof entry.sha256 !== 'string' || !/^[a-f\d]{64}$/u.test(entry.sha256)
      || !Number.isInteger(entry.bytes) || (entry.bytes as number) < 0) throw new Error('Invalid V5 backup manifest entries.');
    assertExactKeys(entry, ['path', 'sha256', 'bytes'], 'manifest entry');
    assertEntryPath(entry.path);
  }
  if (new Set((parsed.entries as ManifestEntry[]).map(({ path }) => path)).size !== parsed.entries.length) throw new Error('V5 backup manifest contains duplicate entries.');
  if (!Object.entries(parsed.workEnablement).every(([workId, enabled]) => /^\d{1,32}$/u.test(workId) && typeof enabled === 'boolean')) throw new Error('Invalid V5 work enablement.');
  return parsed as unknown as V5Manifest;
}

function countersFor(versions: ChapterVersion[]): VersionCounter[] {
  const values = new Map<string, VersionCounter>();
  for (const version of versions) {
    const key = `${version.workId}:${version.chapterId}`;
    const nextVersionNumber = version.versionNumber + 1;
    if ((values.get(key)?.nextVersionNumber ?? 0) < nextVersionNumber) values.set(key, { workId: version.workId, chapterId: version.chapterId, nextVersionNumber });
  }
  return [...values.values()];
}

function validateVersionCounters(counters: VersionCounter[], versions: ChapterVersion[]): void {
  const seen = new Set<string>();
  for (const counter of counters) {
    if (!counter || typeof counter.workId !== 'string' || typeof counter.chapterId !== 'string' || !Number.isSafeInteger(counter.nextVersionNumber) || counter.nextVersionNumber < 1) throw new Error('Invalid V5 version counter.');
    assertExactKeys(counter as unknown as Record<string, unknown>, ['workId', 'chapterId', 'nextVersionNumber'], 'version counter');
    const key = `${counter.workId}:${counter.chapterId}`;
    if (seen.has(key)) throw new Error('Duplicate V5 version counter.');
    seen.add(key);
    if (versions.some((version) => version.workId === counter.workId && version.chapterId === counter.chapterId && version.versionNumber >= counter.nextVersionNumber)) throw new Error('V5 version counter would reuse a version number.');
  }
  if (versions.some((version) => !seen.has(`${version.workId}:${version.chapterId}`))) throw new Error('V5 backup is missing a version counter.');
}

function validateChapterDescriptors(descriptors: ChapterDescriptor[], versions: ChapterVersion[]): void {
  const lineageKeys = new Set(versions.map(({ workId, chapterId }) => `${workId}:${chapterId}`));
  const descriptorKeys = new Set<string>();
  for (const descriptor of descriptors) {
    if (!isRecord(descriptor) || !/^\d{1,32}$/u.test(String(descriptor.workId)) || !/^(?:\d{1,32}|work-\d{1,32})$/u.test(String(descriptor.chapterId))
      || !Number.isSafeInteger(descriptor.ordinal) || descriptor.ordinal < 1 || typeof descriptor.title !== 'string'
      || !descriptor.title.trim() || descriptor.title.length > 10_000) throw new Error('Invalid V6 chapter descriptor.');
    assertExactKeys(descriptor as unknown as Record<string, unknown>, ['workId', 'chapterId', 'ordinal', 'title'], 'chapter descriptor');
    const key = `${descriptor.workId}:${descriptor.chapterId}`;
    if (descriptorKeys.has(key)) throw new Error('Duplicate V6 chapter descriptor.');
    descriptorKeys.add(key);
  }
  if (descriptorKeys.size !== lineageKeys.size || [...lineageKeys].some((key) => !descriptorKeys.has(key)) || [...descriptorKeys].some((key) => !lineageKeys.has(key))) {
    throw new Error('V6 chapter descriptors must match retained chapter lineages exactly.');
  }
}

async function manifestEntries(files: Record<string, Uint8Array>): Promise<ManifestEntry[]> {
  return Promise.all(Object.entries(files).map(async ([path, bytes]) => ({ path, sha256: await sha256(bytes), bytes: bytes.byteLength })));
}

function parseManifest(raw: string): BackupManifest {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new Error('Invalid V4 backup manifest JSON.'); }
  if (!isRecord(parsed) || parsed.version !== 4 || parsed.settingsPath !== 'settings.json' || typeof parsed.createdAt !== 'string'
    || !Array.isArray(parsed.entries) || !isRecord(parsed.workEnablement)) throw new Error('Invalid V4 backup manifest schema.');
  assertExactKeys(parsed, ['version', 'createdAt', 'settingsPath', 'workEnablement', 'entries'], 'manifest');
  const entries = parsed.entries as unknown[];
  if (entries.length > MAX_ENTRIES - 1 || entries.some((entry) => !isRecord(entry) || typeof entry.path !== 'string'
    || typeof entry.sha256 !== 'string' || !/^[a-f\d]{64}$/u.test(entry.sha256) || !Number.isInteger(entry.bytes) || (entry.bytes as number) < 0)) {
    throw new Error('Invalid V4 backup manifest entries.');
  }
  for (const path of entries.map((entry) => (entry as ManifestEntry).path)) assertEntryPath(path);
  for (const entry of entries) assertExactKeys(entry as Record<string, unknown>, ['path', 'sha256', 'bytes'], 'manifest entry');
  if (new Set(entries.map((entry) => (entry as ManifestEntry).path)).size !== entries.length) throw new Error('V4 backup manifest contains duplicate entries.');
  if (!Object.entries(parsed.workEnablement).every(([workId, enabled]) => /^\d{1,32}$/u.test(workId) && typeof enabled === 'boolean')) throw new Error('Invalid V4 work enablement.');
  return parsed as unknown as BackupManifest;
}

function parseSettings(raw: string): Record<string, unknown> {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new Error('Invalid V4 settings JSON.'); }
  if (!isRecord(parsed) || parsed.version !== 3 || !Array.isArray(parsed.transformations) || parsed.transformations.length !== 0 || !Array.isArray(parsed.userPresets)) {
    throw new Error('Invalid V4 settings schema.');
  }
  return parsed;
}

function assertChapterResult(value: unknown): asserts value is SavedChapterResult {
  if (!isRecord(value) || !/^\d{1,32}$/u.test(String(value.workId)) || !/^(?:\d{1,32}|work-\d{1,32})$/u.test(String(value.chapterId))
    || !/^[a-f\d]{64}$/u.test(String(value.sourceFingerprint)) || typeof value.transformedHtml !== 'string'
    || sanitizeTransformedHtml(value.transformedHtml) !== value.transformedHtml || typeof value.instruction !== 'string'
    || !isTransformationGuardrails(value.guardrails) || typeof value.provider !== 'string' || typeof value.model !== 'string'
    || typeof value.createdAt !== 'string' || typeof value.rangeJobId !== 'string'
    || !['passed', 'accepted-anyway', 'not-checked'].includes(String(value.adherence))) throw new Error('Invalid V4 chapter result.');
  assertExactKeys(value, ['workId', 'chapterId', 'sourceFingerprint', 'transformedHtml', 'instruction', 'guardrails', 'provider', 'model', 'createdAt', 'rangeJobId', 'adherence', 'overrideReasons', 'receipt', 'inlineEdit'], 'chapter result');
  if (value.instruction.length > 100_000 || value.provider.length > 1_000 || value.model.length > 1_000 || value.rangeJobId.length > 256) {
    throw new Error('Invalid V4 chapter result field bounds.');
  }
  assertGuardrailsShape(value.guardrails as unknown as Record<string, unknown>);
  if (value.overrideReasons !== undefined && (!Array.isArray(value.overrideReasons) || !value.overrideReasons.every((reason) => ['seam', 'adherence', 'length'].includes(String(reason))))) {
    throw new Error('Invalid V4 chapter override reasons.');
  }
  if (value.receipt !== undefined) assertReceipt(value.receipt);
  if (value.inlineEdit !== undefined) {
    if (!isRecord(value.inlineEdit)) throw new Error('Invalid inline edit metadata.');
    const inlineEdit = value.inlineEdit as Record<string, unknown>;
    assertExactKeys(inlineEdit, ['selectedCharacters', 'selectedWords', 'replacementCharacters', 'replacementWords', 'deleted'], 'inline edit metadata');
    if (!['selectedCharacters', 'selectedWords', 'replacementCharacters', 'replacementWords'].every((key) => Number.isSafeInteger(inlineEdit[key]) && Number(inlineEdit[key]) >= 0)
      || typeof inlineEdit.deleted !== 'boolean') throw new Error('Invalid inline edit metadata.');
  }
}

function assertChapterVersion(value: unknown): asserts value is ChapterVersion {
  if (!isRecord(value) || typeof value.versionId !== 'string' || !/^[a-zA-Z0-9._-]{1,128}$/u.test(value.versionId)
    || !Number.isInteger(value.versionNumber) || (value.versionNumber as number) < 1
    || value.parentVersionId !== undefined && (typeof value.parentVersionId !== 'string' || !/^[a-zA-Z0-9._-]{1,128}$/u.test(value.parentVersionId))) {
    throw new Error('Invalid V5 chapter version identity.');
  }
  const result = { ...value };
  delete result.versionId; delete result.versionNumber; delete result.parentVersionId;
  assertChapterResult(result);
  assertExactKeys(value, ['workId', 'chapterId', 'sourceFingerprint', 'transformedHtml', 'instruction', 'guardrails', 'provider', 'model', 'createdAt', 'rangeJobId', 'adherence', 'overrideReasons', 'receipt', 'inlineEdit', 'versionId', 'versionNumber', 'parentVersionId'], 'chapter version');
}

function validateVersionGraph(versions: ChapterVersion[], selections: ReadingSelection[]): void {
  const byId = new Map<string, ChapterVersion>();
  const numbers = new Set<string>();
  for (const version of versions) {
    assertChapterVersion(version);
    if (byId.has(version.versionId)) throw new Error('Duplicate V5 version ID.');
    const numberKey = `${version.workId}:${version.chapterId}:${version.versionNumber}`;
    if (numbers.has(numberKey)) throw new Error('Duplicate V5 chapter version number.');
    numbers.add(numberKey); byId.set(version.versionId, version);
  }
  for (const version of versions) if (version.parentVersionId) {
    const parent = byId.get(version.parentVersionId);
    if (!parent) throw new Error('V5 version parent is missing.');
    if (parent.workId !== version.workId || parent.chapterId !== version.chapterId || parent.sourceFingerprint !== version.sourceFingerprint) throw new Error('V5 version parent belongs to a different lineage.');
    const seen = new Set([version.versionId]);
    let cursor: ChapterVersion | undefined = parent;
    while (cursor) {
      if (seen.has(cursor.versionId)) throw new Error('V5 version graph contains a cycle.');
      seen.add(cursor.versionId); cursor = cursor.parentVersionId ? byId.get(cursor.parentVersionId) : undefined;
    }
  }
  const selectionKeys = new Set<string>();
  for (const selection of selections) {
    if (!isRecord(selection) || !/^\d{1,32}$/u.test(String(selection.workId)) || !/^(?:\d{1,32}|work-\d{1,32})$/u.test(String(selection.chapterId))
      || selection.versionId !== undefined && typeof selection.versionId !== 'string') throw new Error('Invalid V5 reading selection.');
    assertExactKeys(selection as unknown as Record<string, unknown>, ['workId', 'chapterId', 'versionId'], 'reading selection');
    const key = `${selection.workId}:${selection.chapterId}`;
    if (selectionKeys.has(key)) throw new Error('Duplicate V5 reading selection.');
    selectionKeys.add(key);
    if (selection.versionId) {
      const selected = byId.get(selection.versionId);
      if (!selected || selected.workId !== selection.workId || selected.chapterId !== selection.chapterId) throw new Error('V5 reading selection references a missing version.');
    }
  }
}

function chapterPath(workId: string, chapterId: string): string { return `chapter-${workId}--${chapterId}.json`; }
function versionPath(version: Pick<ChapterVersion, 'workId' | 'chapterId' | 'versionId'>): string { return `version-${version.workId}--${version.chapterId}--${version.versionId}.json`; }
function isRecord(value: unknown): value is Record<string, unknown> { return Boolean(value) && typeof value === 'object' && !Array.isArray(value); }
function assertExactKeys(value: Record<string, unknown>, allowed: string[], label: string): void {
  const allowedSet = new Set(allowed);
  if (Object.keys(value).some((key) => !allowedSet.has(key))) throw new Error(`V4 ${label} contains unknown fields.`);
}
function assertGuardrailsShape(value: Record<string, unknown>): void {
  assertExactKeys(value, ['length', 'dialogue', 'strict', 'styleFidelity'], 'chapter guardrails');
  if (!isRecord(value.length)) throw new Error('Invalid V4 chapter guardrails.');
  assertExactKeys(value.length, ['aiChoice', 'minPercent', 'maxPercent'], 'chapter length guardrail');
}
function assertReceipt(value: unknown): void {
  if (!isRecord(value) || !isRecord(value.usage)) throw new Error('Invalid V4 chapter receipt.');
  assertExactKeys(value, ['usage', 'pricing', 'calculatedTokenCostUsd', 'providerReportedChargeUsd', 'calls'], 'chapter receipt');
  assertExactKeys(value.usage, ['promptTokens', 'completionTokens', 'totalTokens', 'cachedTokens', 'reasoningTokens'], 'chapter usage');
  if (!Object.values(value.usage).every((item) => typeof item === 'number' && Number.isFinite(item) && item >= 0)) throw new Error('Invalid V4 chapter usage.');
  if (value.pricing !== undefined) {
    if (!isRecord(value.pricing)) throw new Error('Invalid V4 chapter pricing.');
    assertExactKeys(value.pricing, ['currency', 'unit', 'inputPerMillion', 'outputPerMillion', 'retrievedAt'], 'chapter pricing');
    if (value.pricing.currency !== 'USD' || value.pricing.unit !== 'per_million_tokens'
      || typeof value.pricing.inputPerMillion !== 'number' || !Number.isFinite(value.pricing.inputPerMillion) || value.pricing.inputPerMillion < 0
      || typeof value.pricing.outputPerMillion !== 'number' || !Number.isFinite(value.pricing.outputPerMillion) || value.pricing.outputPerMillion < 0
      || typeof value.pricing.retrievedAt !== 'string') throw new Error('Invalid V4 chapter pricing.');
  }
  for (const key of ['calculatedTokenCostUsd', 'providerReportedChargeUsd'] as const) {
    const amount = value[key];
    if (amount !== undefined && (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0)) throw new Error('Invalid V4 chapter receipt charge.');
  }
  if (value.calls !== undefined) {
    if (!Array.isArray(value.calls) || value.calls.length > 1000) throw new Error('Invalid V4 chapter receipt calls.');
    for (const call of value.calls) {
      if (!isRecord(call) || !isRecord(call.usage)) throw new Error('Invalid V4 chapter receipt call.');
      assertExactKeys(call, ['phase', 'sectionOrdinal', 'usage', 'calculatedTokenCostUsd', 'providerReportedChargeUsd'], 'chapter receipt call');
      if (!['chapter-planning', 'chapter-generation', 'section-generation', 'seam-review', 'seam-repair', 'adherence-review', 'adherence-repair'].includes(String(call.phase))
        || (call.sectionOrdinal !== undefined && (typeof call.sectionOrdinal !== 'number' || !Number.isInteger(call.sectionOrdinal) || call.sectionOrdinal < 1))) {
        throw new Error('Invalid V4 chapter receipt call.');
      }
      assertExactKeys(call.usage, ['promptTokens', 'completionTokens', 'totalTokens', 'cachedTokens', 'reasoningTokens'], 'chapter receipt call usage');
      if (!Object.values(call.usage).every((item) => typeof item === 'number' && Number.isFinite(item) && item >= 0)) throw new Error('Invalid V4 chapter receipt call usage.');
      for (const key of ['calculatedTokenCostUsd', 'providerReportedChargeUsd'] as const) {
        const amount = call[key];
        if (amount !== undefined && (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0)) throw new Error('Invalid V4 chapter receipt call charge.');
      }
    }
  }
}
async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function zipStored(files: Record<string, Uint8Array>): Uint8Array {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let localOffset = 0;
  for (const [path, data] of Object.entries(files)) {
    const name = new TextEncoder().encode(path);
    const checksum = crc32(data);
    const local = new Uint8Array(30 + name.length + data.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint32(14, checksum, true);
    localView.setUint32(18, data.length, true);
    localView.setUint32(22, data.length, true);
    localView.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(data, 30 + name.length);
    locals.push(local);

    const central = new Uint8Array(46 + name.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint32(16, checksum, true);
    centralView.setUint32(20, data.length, true);
    centralView.setUint32(24, data.length, true);
    centralView.setUint16(28, name.length, true);
    centralView.setUint32(42, localOffset, true);
    central.set(name, 46);
    centrals.push(central);
    localOffset += local.length;
  }
  const centralSize = centrals.reduce((total, central) => total + central.length, 0);
  const eocd = new Uint8Array(22);
  const view = new DataView(eocd.buffer);
  view.setUint32(0, 0x06054b50, true);
  view.setUint16(8, centrals.length, true);
  view.setUint16(10, centrals.length, true);
  view.setUint32(12, centralSize, true);
  view.setUint32(16, localOffset, true);
  const output = new Uint8Array(localOffset + centralSize + eocd.length);
  let offset = 0;
  for (const part of [...locals, ...centrals, eocd]) { output.set(part, offset); offset += part.length; }
  return output;
}

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
