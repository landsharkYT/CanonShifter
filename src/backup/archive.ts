import { strFromU8, strToU8, unzipSync } from 'fflate';
import { isTransformationGuardrails } from '../presets';
import type { BackupSummary } from '../retention/service';
import type { SavedChapterResult } from '../storage/story-data';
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

export interface ReadV4Backup {
  summary: BackupSummary;
  settingsJson: string;
  chapterResults: SavedChapterResult[];
  workEnablement: Record<string, boolean>;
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
  if (path === 'manifest.json' || path === 'settings.json' || /^chapter-\d{1,32}--(?:\d{1,32}|work-\d{1,32})\.json$/u.test(path)) return;
  throw new Error(`V4 backup contains an invalid entry path: ${path || '(empty)'}.`);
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
  assertExactKeys(value, ['workId', 'chapterId', 'sourceFingerprint', 'transformedHtml', 'instruction', 'guardrails', 'provider', 'model', 'createdAt', 'rangeJobId', 'adherence', 'receipt'], 'chapter result');
  if (value.instruction.length > 100_000 || value.provider.length > 1_000 || value.model.length > 1_000 || value.rangeJobId.length > 256) {
    throw new Error('Invalid V4 chapter result field bounds.');
  }
  assertGuardrailsShape(value.guardrails as unknown as Record<string, unknown>);
  if (value.receipt !== undefined) assertReceipt(value.receipt);
}

function chapterPath(workId: string, chapterId: string): string { return `chapter-${workId}--${chapterId}.json`; }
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
  assertExactKeys(value, ['usage', 'pricing', 'calculatedTokenCostUsd', 'providerReportedChargeUsd'], 'chapter receipt');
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
}
async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function zipStored(files: Record<string, Uint8Array>): Uint8Array {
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
