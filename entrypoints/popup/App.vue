<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { browser } from 'wxt/browser';
import type { PageInfo } from '../../src/messages';

const page = ref<PageInfo | null>(null);
const tabId = ref<number>();
const instruction = ref('');
const error = ref('');
const busy = ref(false);
const paused = ref(false);
const notesHidden = ref(false);
const canReloadAo3 = ref(false);

const eligible = computed(() => page.value?.extraction.status === 'eligible');
const extracted = computed(() => page.value?.extraction.status === 'eligible' ? page.value.extraction : null);
const estimate = computed(() => extracted.value ? Math.ceil((extracted.value.sourceText.length + instruction.value.length) / 4) : 0);
const sourceVisible = computed(() => page.value?.state !== 'Transformed' && page.value?.state !== 'Unsaved');

onMounted(async () => {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;
  tabId.value = tab.id;
  try {
    page.value = await discoverPage(tab.id);
    const preferences = await browser.runtime.sendMessage({ type: 'get-preferences' }) as { paused: boolean; notesHidden: boolean };
    paused.value = preferences.paused;
    notesHidden.value = preferences.notesHidden;
  } catch {
    canReloadAo3.value = Boolean(tab.url?.startsWith('https://archiveofourown.org/works/'));
    error.value = canReloadAo3.value
      ? 'CanonShifter is not connected to this tab. Reload the AO3 page to activate it.'
      : 'Open a publicly accessible, single-chapter AO3 work to use CanonShifter.';
  }
});

async function discoverPage(targetTabId: number, attempts = 4, delayMs = 150): Promise<PageInfo> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await browser.tabs.sendMessage(targetTabId, { type: 'page-info' }) as PageInfo | undefined;
      if (!response?.extraction) throw new Error('The AO3 content script returned no page information.');
      return response;
    } catch (error) {
      lastError = error;
      if (attempt < attempts - 1) await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

async function refreshPage(): Promise<void> {
  if (tabId.value) page.value = await browser.tabs.sendMessage(tabId.value, { type: 'page-info' }) as PageInfo;
}

async function reloadAo3Page(): Promise<void> {
  if (!tabId.value) return;
  error.value = 'Reloading the AO3 page…';
  canReloadAo3.value = false;
  try {
    await browser.tabs.reload(tabId.value);
    page.value = await discoverPage(tabId.value, 40, 250);
    const preferences = await browser.runtime.sendMessage({ type: 'get-preferences' }) as { paused: boolean; notesHidden: boolean };
    paused.value = preferences.paused;
    notesHidden.value = preferences.notesHidden;
    error.value = '';
  } catch {
    canReloadAo3.value = true;
    error.value = 'CanonShifter still could not connect after reloading. Reload the extension from about:debugging, then try again.';
  }
}

async function generate(): Promise<void> {
  if (!tabId.value || !page.value || page.value.extraction.status !== 'eligible' || !instruction.value.trim()) return;
  busy.value = true;
  error.value = '';
  const result = await browser.runtime.sendMessage({ type: 'transform', tabId: tabId.value, extraction: page.value.extraction, instruction: instruction.value.trim() }) as { ok: boolean; error?: string };
  busy.value = false;
  if (!result.ok) error.value = result.error ?? 'Transformation failed.';
  else await refreshPage();
}

async function cancel(): Promise<void> {
  await browser.runtime.sendMessage({ type: 'cancel-transformation' });
  busy.value = false;
}

async function togglePaused(): Promise<void> {
  paused.value = !paused.value;
  await browser.runtime.sendMessage({ type: 'set-paused', paused: paused.value });
}

async function toggleNotes(): Promise<void> {
  notesHidden.value = !notesHidden.value;
  await browser.runtime.sendMessage({ type: 'set-notes-hidden', hidden: notesHidden.value });
  if (tabId.value) await browser.tabs.sendMessage(tabId.value, { type: 'set-notes-hidden', hidden: notesHidden.value });
}

async function showSource(): Promise<void> {
  if (tabId.value) {
    await browser.tabs.sendMessage(tabId.value, { type: 'restore-source' });
    await refreshPage();
  }
}

async function showTransformed(): Promise<void> {
  if (tabId.value) {
    await browser.tabs.sendMessage(tabId.value, { type: 'restore-saved' });
    await refreshPage();
  }
}

async function toggleSource(event: Event): Promise<void> {
  const checked = (event.target as HTMLInputElement).checked;
  if (checked) await showSource();
  else await showTransformed();
}

async function deleteTransformation(): Promise<void> {
  if (!page.value?.saved || !confirm('Delete the saved transformation for this work?')) return;
  await browser.runtime.sendMessage({ type: 'delete-transformation', workId: page.value.saved.workId });
  await showSource();
  await refreshPage();
}
</script>

<template>
  <main>
    <header><h1>CanonShifter</h1><button @click="togglePaused">{{ paused ? 'Resume' : 'Pause' }}</button></header>
    <template v-if="error">
      <p class="error">{{ error }}</p>
      <button v-if="canReloadAo3" data-testid="reload-ao3" @click="reloadAo3Page">Reload AO3 page</button>
    </template>
    <template v-else-if="eligible">
      <p class="status">{{ page?.state }}</p>
      <label><input data-testid="show-source" type="checkbox" :checked="sourceVisible" :disabled="sourceVisible && !page?.saved" @change="toggleSource"> Show source</label>
      <button v-if="page?.saved" @click="deleteTransformation">Delete saved transformation</button>
      <label><input type="checkbox" :checked="notesHidden" @change="toggleNotes"> Hide author notes</label>
      <div class="presets">
        <button @click="instruction = 'Remove clear author intrusions, including update messages, apologies, review requests, and author-to-reader asides. Preserve intentional narrator and character fourth-wall breaks.'">Remove author intrusions</button>
        <button @click="instruction = 'Soften the reader-selected content below with non-explicit summary or fade-to-black treatment while preserving plot consequences. Content to avoid: '">Soften selected content</button>
      </div>
      <label for="instruction">Transformation instruction</label>
      <textarea id="instruction" v-model="instruction" rows="5" placeholder="Describe the change you want"></textarea>
      <p class="estimate">Estimated input: {{ estimate }} tokens. Cost unknown—check your provider.</p>
      <button v-if="busy" @click="cancel">Cancel</button>
      <button v-else class="primary" :disabled="paused || !instruction.trim()" @click="generate">Generate</button>
      <a href="/options.html" target="_blank">Settings, provider, backups</a>
    </template>
    <p v-else-if="page?.extraction.status === 'ineligible'">This work is not eligible: {{ page.extraction.reason }}.</p>
    <p v-else>Open a supported AO3 work.</p>
  </main>
</template>

<style>
:global(body) { margin: 0; min-width: 320px; font: 14px system-ui; color: #241d18; background: #fffaf3; }
main { display: grid; gap: .7rem; padding: 1rem; }
header { display: flex; justify-content: space-between; align-items: center; gap: 1rem; }
h1 { font-size: 1.05rem; margin: 0; } button, textarea { font: inherit; } button { cursor: pointer; } textarea { resize: vertical; } .presets { display: grid; gap: .4rem; } .primary { background: #7a263a; color: white; border: 0; border-radius: .3rem; padding: .55rem; } .error { color: #8a1f11; } .status, .estimate { margin: 0; color: #63584e; font-size: .9rem; }
</style>
