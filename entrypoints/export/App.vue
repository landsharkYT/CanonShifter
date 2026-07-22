<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue';
import { browser } from 'wxt/browser';
import type { ExportComposition, ExportFormat, ExportNode, ExportScope, ExportSnapshot } from '../../src/export/reading';

interface ExportState {
  snapshot: ExportSnapshot;
  composition: ExportComposition;
  key: string;
  currentChapterId: string;
  sourceTabId: number;
  locked: boolean;
  imageCount: number;
}

type ExportResponse =
  | { ok: true; filename: string; mimeType: string; data: string | ArrayBuffer; warnings: string[] }
  | { ok: false; error: string; changed?: boolean; state?: ExportState };

const state = shallowRef<ExportState>();
const scope = ref<ExportScope>('current-chapter');
const includeNotes = ref(true);
const busy = ref(false);
const error = ref('');
const notice = ref('');
const warnings = shallowRef<string[]>([]);
const authors = computed(() => state.value?.composition.metadata.authors.join(', ') ?? '');

onMounted(refresh);

async function refresh(): Promise<void> {
  busy.value = true;
  error.value = '';
  notice.value = '';
  warnings.value = [];
  try {
    state.value = await browser.runtime.sendMessage({ type: 'get-export-workspace-state', scope: scope.value, includeNotes: includeNotes.value }) as ExportState | undefined;
    if (!state.value) error.value = 'No work is prepared. Open Export from a supported work page.';
  } catch (cause) {
    state.value = undefined;
    error.value = cause instanceof Error ? cause.message : 'CanonShifter could not prepare this export.';
  } finally { busy.value = false; }
}

async function create(format: ExportFormat): Promise<void> {
  if (!state.value || busy.value) return;
  const printWindow = format === 'pdf' ? window.open('', '_blank') : undefined;
  if (format === 'pdf' && !printWindow) {
    error.value = 'Allow pop-up windows, then choose Print / Save PDF again.';
    return;
  }
  busy.value = true;
  error.value = '';
  notice.value = '';
  warnings.value = [];
  try {
    const response = await browser.runtime.sendMessage({
      type: 'create-reading-export', scope: scope.value, includeNotes: includeNotes.value,
      format, expectedKey: state.value.key
    }) as ExportResponse;
    if (!response.ok) {
      printWindow?.close();
      if (response.state) state.value = response.state;
      if (response.changed) notice.value = response.error;
      else error.value = response.error;
      return;
    }
    warnings.value = response.warnings;
    if (format === 'pdf') printHtml(response.data as string, printWindow!);
    else download(response.data, response.mimeType, response.filename);
  } catch (cause) {
    printWindow?.close();
    error.value = cause instanceof Error ? cause.message : 'CanonShifter could not create this export.';
  } finally { busy.value = false; }
}

function download(data: string | ArrayBuffer, mimeType: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([data], { type: mimeType }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function printHtml(html: string, printWindow: Window): void {
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
  printWindow.addEventListener('load', () => {
    printWindow.print();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }, { once: true });
  printWindow.location.href = url;
}

function nodeText(nodes: ExportNode[] | undefined): string {
  return (nodes ?? []).map((node) => node.type === 'text' ? node.value : node.type === 'image' ? (node.alt ? `[Image: ${node.alt}]` : '[Image]') : 'children' in node ? nodeText(node.children) : node.type === 'lineBreak' ? '\n' : '').join('').replace(/\s+/gu, ' ').trim();
}
</script>

<template>
  <main>
    <header><div><h1>Export reading copy</h1><p v-if="state">Review the live work and selected chapter versions before creating a file.</p></div><button :disabled="busy" @click="refresh">Refresh</button></header>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-if="notice" class="notice" role="status">{{ notice }}</p>
    <p v-for="warning in warnings" :key="warning" class="warning" role="status">{{ warning }}</p>
    <template v-if="state">
      <section class="metadata" aria-label="Work metadata">
        <h2>{{ state.composition.metadata.title }}</h2>
        <dl><dt>{{ state.composition.metadata.authors.length === 1 ? 'Author' : 'Authors' }}</dt><dd>{{ authors }}</dd><dt>Source</dt><dd>{{ state.composition.metadata.canonicalUrl }}</dd><template v-for="group in state.composition.metadata.tagGroups" :key="group.label"><dt>{{ group.label }}</dt><dd>{{ group.values.join(', ') }}</dd></template><template v-if="state.composition.metadata.summary?.length"><dt>Summary</dt><dd>{{ nodeText(state.composition.metadata.summary) }}</dd></template><template v-if="state.composition.metadata.workNotes?.length"><dt>Notes</dt><dd>{{ nodeText(state.composition.metadata.workNotes) }}</dd></template></dl>
      </section>
      <fieldset :disabled="busy">
        <legend>Scope</legend>
        <label><input v-model="scope" type="radio" value="current-chapter" @change="refresh"> Current chapter</label>
        <label><input v-model="scope" type="radio" value="entire-work" @change="refresh"> Entire work</label>
        <label><input v-model="includeNotes" type="checkbox" @change="refresh"> Include author notes</label>
      </fieldset>
      <section aria-labelledby="chapters-heading">
        <h2 id="chapters-heading">Chapters</h2>
        <ol><li v-for="chapter in state.composition.chapters" :key="chapter.chapterId"><span>{{ chapter.ordinal }}. {{ chapter.title }}</span><strong>{{ chapter.selection }}</strong></li></ol>
        <p>{{ state.imageCount }} story image{{ state.imageCount === 1 ? '' : 's' }} will be fetched only when you export. Unavailable images become alt-text markers.</p>
      </section>
      <p v-if="state.locked" class="warning">Export is temporarily unavailable while this work is being changed.</p>
      <div class="actions"><button :disabled="busy || state.locked" data-testid="export-pdf" @click="create('pdf')">Print / Save PDF</button><button :disabled="busy || state.locked" data-testid="export-epub" @click="create('epub')">Download EPUB</button><button :disabled="busy || state.locked" data-testid="export-md" @click="create('md')">Download Markdown</button><button :disabled="busy || state.locked" data-testid="export-txt" @click="create('txt')">Download TXT</button></div>
      <p class="legal">For personal reading use. You are responsible for respecting the work’s copyright and the source platform’s terms.</p>
    </template>
  </main>
</template>

<style>
:global(body){margin:0;font:16px system-ui;color:#251d19;background:#fffaf3}main{max-width:800px;margin:auto;padding:1.5rem;display:grid;gap:1rem}header{display:flex;justify-content:space-between;align-items:start;gap:1rem}h1,h2,p{margin:.2rem 0}.metadata,fieldset,section{border:1px solid #c9bdb2;border-radius:.45rem;background:#fff;padding:1rem}dl{display:grid;grid-template-columns:max-content 1fr;gap:.45rem 1rem}dt{font-weight:700}dd{margin:0}fieldset label{margin-right:1rem}ol{padding-left:1.5rem}li{display:flex;justify-content:space-between;gap:1rem;padding:.3rem}.actions{display:flex;flex-wrap:wrap;gap:.6rem}.actions button{padding:.6rem .8rem}.error{color:#a32618}.notice,.warning{padding:.7rem;border-left:4px solid #8b6b32;background:#fff}.legal{color:#675b54;font-size:.85rem}
</style>
