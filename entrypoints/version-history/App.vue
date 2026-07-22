<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue';
import { browser } from 'wxt/browser';
import type { ChapterDescriptor, ChapterVersion, ReadingSelection } from '../../src/storage/story-data';

interface HistoryChapter { chapterId: string; ordinal: number; title: string; fingerprint: string; sourceText?: string; removed?: boolean }
interface HistoryState {
  workId: string; workTitle?: string; chapters: HistoryChapter[]; currentChapterId: string; sourceTabId: number;
  versions: ChapterVersion[]; descriptors: ChapterDescriptor[]; selections: ReadingSelection[]; locked: boolean; selectionLocked: boolean;
}

const state = shallowRef<HistoryState>();
const error = ref('');
const status = ref('');
const busy = ref(false);
const chapters = computed(() => {
  if (!state.value) return [];
  const active = new Set(state.value.chapters.map(({ chapterId }) => chapterId));
  const descriptors = new Map(state.value.descriptors.map((descriptor) => [descriptor.chapterId, descriptor]));
  const removed: HistoryChapter[] = [...new Set(state.value.versions.filter(({ chapterId }) => !active.has(chapterId)).map(({ chapterId }) => chapterId))]
    .map((chapterId, index) => {
      const descriptor = descriptors.get(chapterId);
      return { chapterId, ordinal: descriptor?.ordinal ?? state.value!.chapters.length + index + 1, title: descriptor?.title ?? `Chapter ${chapterId}`, fingerprint: '', removed: true };
    });
  return [...state.value.chapters, ...removed];
});
const removedChapters = computed(() => chapters.value.filter(({ removed }) => removed));
const activeChapters = computed(() => chapters.value.filter(({ removed }) => !removed));

onMounted(load);
async function load(): Promise<void> {
  error.value = '';
  state.value = await browser.runtime.sendMessage({ type: 'get-version-history-state' }) as HistoryState | undefined;
  if (!state.value) error.value = 'No AO3 work history is prepared. Open Version history from Quick controls.';
}
function versionsFor(chapterId: string): ChapterVersion[] { return state.value?.versions.filter((version) => version.chapterId === chapterId) ?? []; }
function selectedId(chapterId: string): string | undefined { return state.value?.selections.find((selection) => selection.chapterId === chapterId)?.versionId; }
function isStale(version: ChapterVersion, chapter: HistoryChapter): boolean { return chapter.removed || version.sourceFingerprint !== chapter.fingerprint; }
function parentLabel(version: ChapterVersion): string {
  if (!version.parentVersionId) return 'Source';
  const parent = state.value?.versions.find(({ versionId }) => versionId === version.parentVersionId);
  return parent ? `V${parent.versionNumber}` : 'missing version';
}
function instructionLabel(version: ChapterVersion): string {
  const clean = version.instruction.replace(/\s+/gu, ' ').trim();
  return clean.length > 80 ? `${clean.slice(0, 77)}…` : clean || 'Custom instruction';
}
function charge(version: ChapterVersion): string {
  const value = version.receipt?.providerReportedChargeUsd ?? version.receipt?.calculatedTokenCostUsd;
  return value === undefined ? 'charge unavailable' : `$${value < .01 ? value.toFixed(6) : value.toFixed(2)}`;
}
function descendants(versionId: string): number {
  const found = new Set([versionId]); let changed = true;
  while (changed) { changed = false; for (const version of state.value?.versions ?? []) if (version.parentVersionId && found.has(version.parentVersionId) && !found.has(version.versionId)) { found.add(version.versionId); changed = true; } }
  return found.size;
}
async function select(chapter: HistoryChapter, versionId?: string): Promise<void> {
  if (!state.value || chapter.removed) return;
  busy.value = true; error.value = '';
  try { await browser.runtime.sendMessage({ type: 'select-chapter-version', workId: state.value.workId, chapterId: chapter.chapterId, versionId, sourceTabId: state.value.sourceTabId }); await load(); }
  catch (cause) { error.value = cause instanceof Error ? cause.message : 'Unable to select this version.'; }
  finally { busy.value = false; }
}
async function remove(version: ChapterVersion): Promise<void> {
  const count = descendants(version.versionId);
  if (!confirm(count > 1 ? `Delete V${version.versionNumber} and its ${count - 1} descendant version${count === 2 ? '' : 's'}?` : `Delete V${version.versionNumber}?`)) return;
  busy.value = true; error.value = '';
  try { await browser.runtime.sendMessage({ type: 'delete-version-branch', versionId: version.versionId }); await load(); }
  catch (cause) { error.value = cause instanceof Error ? cause.message : 'Unable to delete this version branch.'; }
  finally { busy.value = false; }
}
async function generateFrom(version: ChapterVersion): Promise<void> {
  if (!state.value) return;
  busy.value = true; error.value = ''; status.value = '';
  try {
    const result = await browser.runtime.sendMessage({ type: 'generate-from-version', workId: version.workId, chapterId: version.chapterId, versionId: version.versionId, sourceTabId: state.value.sourceTabId }) as { popupOpened?: boolean };
    if (!result.popupOpened) status.value = 'Version selected. Open CanonShifter from the toolbar to continue.';
  }
  catch (cause) { error.value = cause instanceof Error ? cause.message : 'Unable to prepare this transformation base.'; }
  finally { busy.value = false; }
}
async function openExportWorkspace(): Promise<void> {
  if (!state.value) return;
  await browser.runtime.sendMessage({
    type: 'open-export-workspace', workId: state.value.workId,
    currentChapterId: state.value.currentChapterId, sourceTabId: state.value.sourceTabId
  });
}
</script>

<template>
  <main>
    <header><div><h1>Version history</h1><p v-if="state">AO3 work {{ state.workId }}<template v-if="state.workTitle"> * {{ state.workTitle }}</template> * {{ activeChapters.length }} chapter{{ activeChapters.length === 1 ? '' : 's' }}</p></div><div v-if="state" class="actions"><button data-testid="open-export-workspace" @click="openExportWorkspace">Export reading copy…</button></div></header>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-if="status" class="notice" role="status">{{ status }}</p>
    <p v-if="state?.locked" class="notice">History is read-only while this work has active or resumable generation.</p>
    <section v-if="state" aria-label="Active chapters">
      <details v-for="chapter in activeChapters" :key="chapter.chapterId" :open="chapter.chapterId === state.currentChapterId || versionsFor(chapter.chapterId).length > 1">
        <summary>{{ chapter.ordinal }}. {{ chapter.title }} · {{ versionsFor(chapter.chapterId).length }} version{{ versionsFor(chapter.chapterId).length === 1 ? '' : 's' }}</summary>
        <label class="version source"><input type="radio" :name="`chapter-${chapter.chapterId}`" :checked="!selectedId(chapter.chapterId)" :disabled="busy || state.selectionLocked" @change="select(chapter)"> <strong>Source</strong></label>
        <article v-for="version in versionsFor(chapter.chapterId)" :key="version.versionId" class="version" :class="{ stale: isStale(version, chapter) }">
          <label><input type="radio" :name="`chapter-${chapter.chapterId}`" :checked="selectedId(chapter.chapterId) === version.versionId" :disabled="busy || state.selectionLocked || isStale(version, chapter)" @change="select(chapter, version.versionId)"> <strong>V{{ version.versionNumber }}</strong></label>
          <p>Based on {{ parentLabel(version) }} · {{ new Date(version.createdAt).toLocaleString() }} · {{ version.provider }} / {{ version.model }}</p>
          <p>{{ instructionLabel(version) }}</p><p>{{ version.adherence }} · {{ charge(version) }}<span v-if="isStale(version, chapter)"> · Stale</span></p>
          <details><summary>Preview V{{ version.versionNumber }}</summary><iframe class="preview" sandbox="" :title="`Preview V${version.versionNumber}`" :srcdoc="version.transformedHtml"></iframe></details><div class="actions"><button :disabled="busy || state.locked || isStale(version, chapter)" @click="generateFrom(version)">Generate from version</button><button class="danger" :disabled="busy || state.locked" @click="remove(version)">{{ descendants(version.versionId) > 1 ? 'Delete branch' : 'Delete' }}</button></div>
        </article>
      </details>
    </section>
    <section v-if="state && removedChapters.length"><h2>Removed from published work</h2><details v-for="chapter in removedChapters" :key="chapter.chapterId"><summary>{{ chapter.title }} · {{ versionsFor(chapter.chapterId).length }} versions</summary><article v-for="version in versionsFor(chapter.chapterId)" :key="version.versionId" class="version stale"><strong>V{{ version.versionNumber }}</strong><p>Based on {{ parentLabel(version) }} · {{ new Date(version.createdAt).toLocaleString() }}</p><p>{{ instructionLabel(version) }}</p><details><summary>Preview V{{ version.versionNumber }}</summary><iframe class="preview" sandbox="" :title="`Preview V${version.versionNumber}`" :srcdoc="version.transformedHtml"></iframe></details><button class="danger" :disabled="busy || state.locked" @click="remove(version)">{{ descendants(version.versionId) > 1 ? 'Delete branch' : 'Delete' }}</button></article></details></section>
  </main>
</template>

<style>
:global(body){margin:0;font:16px system-ui;color:#251d19;background:#fffaf3}main{max-width:960px;margin:auto;padding:1.5rem;display:grid;gap:1rem}h1,p{margin:.25rem 0}details{border:1px solid #c9bdb2;border-radius:.45rem;background:#fff;padding:.8rem;margin:.7rem 0}summary{font-weight:700;cursor:pointer}.version{display:block;border-top:1px solid #ddd;padding:.75rem .25rem}.version.source{border-top:0}.version p{color:#675b54;font-size:.9rem}.actions{display:flex;gap:.5rem}.danger{color:#8e1f14}.stale{opacity:.72}.error{color:#a32618}.notice{padding:.7rem;border-left:4px solid #8b6b32;background:#fff}.preview{width:100%;min-height:18rem;border:1px solid #ddd}
</style>
