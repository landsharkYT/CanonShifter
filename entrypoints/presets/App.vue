<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import { browser } from 'wxt/browser';
import {
  MAX_PRESET_INSTRUCTION_LENGTH,
  MAX_USER_PRESETS,
  MAX_USER_PRESET_NAME_LENGTH,
  TRANSFORMATION_PRESETS,
  cloneGuardrails,
  nextUserPresetCopyName,
  userPresetNameExists,
  validateUserPresetInput,
  type TransformationPreset,
  type UserPreset,
  type UserPresetInput
} from '../../src/presets';
import {
  DEFAULT_TRANSFORMATION_GUARDRAILS,
  MAX_LENGTH_PERCENT,
  MIN_LENGTH_PERCENT,
  type DialogueGuardrail,
  type TransformationGuardrails
} from '../../src/transformation/service';

interface PresetLibraryHandoff {
  mode: 'create' | 'update';
  input: UserPresetInput;
  presetId?: string;
  expectedRevision?: number;
}

type Selection = { kind: 'builtin' | 'user'; id: string } | { kind: 'new' };
type PendingAction =
  | { type: 'selection'; selection: Selection }
  | { type: 'duplicate'; kind: 'builtin' | 'user'; id: string }
  | { type: 'settings' };

const userPresets = shallowRef<UserPreset[]>([]);
const selection = shallowRef<Selection>();
const name = ref('');
const instruction = ref('');
const aiChoice = ref(DEFAULT_TRANSFORMATION_GUARDRAILS.length.aiChoice);
const minPercent = ref(DEFAULT_TRANSFORMATION_GUARDRAILS.length.minPercent);
const maxPercent = ref(DEFAULT_TRANSFORMATION_GUARDRAILS.length.maxPercent);
const dialogue = ref<DialogueGuardrail>(DEFAULT_TRANSFORMATION_GUARDRAILS.dialogue);
const strict = ref(DEFAULT_TRANSFORMATION_GUARDRAILS.strict);
const styleFidelity = ref(DEFAULT_TRANSFORMATION_GUARDRAILS.styleFidelity !== false);
const original = ref('');
const message = ref('');
const conflict = ref(false);
const pendingAction = shallowRef<PendingAction>();
const loadedRevision = ref<number>();
const updateHandoff = ref(false);
const generationLocked = ref(false);
let lockTimer: ReturnType<typeof setInterval> | undefined;

const selectedBuiltIn = computed(() => {
  const current = selection.value;
  return current?.kind === 'builtin' ? TRANSFORMATION_PRESETS.find((preset) => preset.id === current.id) : undefined;
});
const selectedUser = computed(() => {
  const current = selection.value;
  return current?.kind === 'user' ? userPresets.value.find((preset) => preset.id === current.id) : undefined;
});
const editable = computed(() => selection.value?.kind === 'user' || selection.value?.kind === 'new');
const input = computed<UserPresetInput>(() => ({ name: name.value, instruction: instruction.value, guardrails: guardrails() }));
const validation = computed(() => validateUserPresetInput(input.value));
const placeholderError = computed(() => !validation.value.ok && validation.value.reason === 'placeholder');
const dirty = computed(() => editable.value && original.value !== serializedInput(input.value));
const duplicateName = computed(() => validation.value.ok && userPresetNameExists(
  validation.value.value.name,
  userPresets.value,
  selection.value?.kind === 'user' ? selection.value.id : undefined
));
const validationMessage = computed(() => {
  if (duplicateName.value) return 'A User preset with that name already exists.';
  if (selection.value?.kind === 'new' && userPresets.value.length >= MAX_USER_PRESETS) return `CanonShifter supports at most ${MAX_USER_PRESETS} User presets.`;
  if (validation.value.ok || validation.value.reason === 'placeholder') return '';
  if (validation.value.reason === 'required') return `${validation.value.field === 'name' ? 'Preset name' : 'Transformation instruction'} is required.`;
  if (validation.value.reason === 'too-long') return `${validation.value.field === 'name' ? 'Preset name' : 'Transformation instruction'} is too long.`;
  return 'Transformation guardrails are invalid.';
});
const canSave = computed(() => validation.value.ok && !duplicateName.value && !(selection.value?.kind === 'new' && userPresets.value.length >= MAX_USER_PRESETS));

onMounted(async () => {
  await reloadPresets();
  await refreshLock();
  const token = new URLSearchParams(globalThis.location?.search ?? '').get('handoff') ?? undefined;
  const handoff = await browser.runtime.sendMessage({ type: 'consume-preset-library-handoff', token }) as PresetLibraryHandoff | undefined;
  if (handoff?.mode === 'update' && handoff.presetId && userPresets.value.some(({ id }) => id === handoff.presetId)) {
    loadUser(handoff.presetId, handoff.input, handoff.expectedRevision);
    updateHandoff.value = true;
  } else if (handoff?.mode === 'create') {
    loadNew(handoff.input);
  }
  globalThis.addEventListener?.('beforeunload', warnBeforeUnload);
  lockTimer = setInterval(() => { void refreshLock(); }, 1_000);
});

onBeforeUnmount(() => {
  globalThis.removeEventListener?.('beforeunload', warnBeforeUnload);
  if (lockTimer) clearInterval(lockTimer);
});

function guardrails(): TransformationGuardrails {
  return { length: { aiChoice: aiChoice.value, minPercent: minPercent.value, maxPercent: maxPercent.value }, dialogue: dialogue.value, strict: strict.value, styleFidelity: styleFidelity.value };
}

function assignInput(next: UserPresetInput): void {
  name.value = next.name;
  instruction.value = next.instruction;
  aiChoice.value = next.guardrails.length.aiChoice;
  minPercent.value = next.guardrails.length.minPercent;
  maxPercent.value = next.guardrails.length.maxPercent;
  dialogue.value = next.guardrails.dialogue;
  strict.value = next.guardrails.strict;
  styleFidelity.value = next.guardrails.styleFidelity !== false;
}

function choose(next: Selection): void {
  message.value = '';
  conflict.value = false;
  if (dirty.value) {
    pendingAction.value = { type: 'selection', selection: next };
    return;
  }
  applySelection(next);
}

function applySelection(next: Selection): void {
  pendingAction.value = undefined;
  updateHandoff.value = false;
  selection.value = next;
  if (next.kind === 'builtin') {
    const preset = TRANSFORMATION_PRESETS.find(({ id }) => id === next.id);
    if (preset) assignInput({ name: preset.label, instruction: preset.instruction, guardrails: cloneGuardrails(preset.guardrails) });
  } else if (next.kind === 'user') {
    loadUser(next.id);
    return;
  } else {
    loadNew();
    return;
  }
  original.value = serializedInput(input.value);
}

function loadUser(id: string, prefill?: UserPresetInput, expectedRevision?: number): void {
  const preset = userPresets.value.find((candidate) => candidate.id === id);
  if (!preset) return;
  selection.value = { kind: 'user', id };
  const stored = { name: preset.name, instruction: preset.instruction, guardrails: cloneGuardrails(preset.guardrails) };
  assignInput(prefill ?? stored);
  original.value = serializedInput(stored);
  loadedRevision.value = expectedRevision ?? preset.revision;
}

function loadNew(prefill: UserPresetInput = emptyPresetInput()): void {
  selection.value = { kind: 'new' };
  assignInput(prefill);
  original.value = serializedInput(emptyPresetInput());
  loadedRevision.value = undefined;
  updateHandoff.value = false;
}

function emptyPresetInput(): UserPresetInput {
  return { name: '', instruction: '', guardrails: cloneGuardrails(DEFAULT_TRANSFORMATION_GUARDRAILS) };
}

async function reloadPresets(): Promise<void> {
  userPresets.value = await browser.runtime.sendMessage({ type: 'list-user-presets' }) as UserPreset[];
}

async function refreshLock(): Promise<void> {
  const status = await browser.runtime.sendMessage({ type: 'get-preset-library-status' }) as { locked?: boolean } | undefined;
  generationLocked.value = Boolean(status?.locked);
}

async function save(): Promise<boolean> {
  if (generationLocked.value) { message.value = 'Presets are locked while a transformation is active.'; return false; }
  if (!canSave.value || !validation.value.ok) return false;
  message.value = 'Saving…';
  conflict.value = false;
  try {
    let saved: UserPreset;
    if (selection.value?.kind === 'user') {
      const preset = selectedUser.value;
      if (!preset) throw new Error('That User preset no longer exists.');
      saved = await browser.runtime.sendMessage({
        type: 'update-user-preset', id: preset.id, expectedRevision: loadedRevision.value ?? preset.revision, input: validation.value.value
      }) as UserPreset;
    } else {
      saved = await browser.runtime.sendMessage({ type: 'create-user-preset', input: validation.value.value }) as UserPreset;
    }
    await reloadPresets();
    selection.value = { kind: 'user', id: saved.id };
    assignInput({ name: saved.name, instruction: saved.instruction, guardrails: cloneGuardrails(saved.guardrails) });
    original.value = serializedInput(input.value);
    loadedRevision.value = saved.revision;
    updateHandoff.value = false;
    message.value = 'Preset saved.';
    return true;
  } catch (error) {
    message.value = error instanceof Error ? error.message : 'Preset could not be saved.';
    conflict.value = /changed in another Preset library/iu.test(message.value);
    return false;
  }
}

async function savePendingAndContinue(): Promise<void> {
  const action = pendingAction.value;
  if (action && await save()) performPending(action);
}

function discardPendingAndContinue(): void {
  const action = pendingAction.value;
  if (action) performPending(action);
}

function performPending(action: PendingAction): void {
  pendingAction.value = undefined;
  if (action.type === 'selection') applySelection(action.selection);
  else if (action.type === 'duplicate') {
    const preset = action.kind === 'builtin'
      ? TRANSFORMATION_PRESETS.find(({ id }) => id === action.id)
      : userPresets.value.find(({ id }) => id === action.id);
    if (preset) startDuplicate(preset);
  } else globalThis.location.href = '/options.html';
}

function requestSettings(): void {
  if (dirty.value) pendingAction.value = { type: 'settings' };
  else globalThis.location.href = '/options.html';
}

function duplicate(preset: TransformationPreset | UserPreset): void {
  const action: PendingAction = { type: 'duplicate', kind: 'label' in preset ? 'builtin' : 'user', id: preset.id };
  if (dirty.value) {
    pendingAction.value = action;
    return;
  }
  startDuplicate(preset);
}

function startDuplicate(preset: TransformationPreset | UserPreset): void {
  const sourceName = 'label' in preset ? preset.label : preset.name;
  loadNew({
    name: nextUserPresetCopyName(sourceName, userPresets.value.map(({ name: candidate }) => candidate)),
    instruction: preset.instruction,
    guardrails: cloneGuardrails(preset.guardrails)
  });
}

async function remove(): Promise<void> {
  const preset = selectedUser.value;
  if (generationLocked.value) return;
  if (!preset || !globalThis.confirm(`Delete User preset “${preset.name}”?`)) return;
  await browser.runtime.sendMessage({ type: 'delete-user-preset', id: preset.id });
  await reloadPresets();
  selection.value = undefined;
  original.value = '';
  message.value = 'Preset deleted.';
}

async function reloadLatest(): Promise<void> {
  const id = selection.value?.kind === 'user' ? selection.value.id : undefined;
  if (!id) return;
  await reloadPresets();
  loadUser(id);
  updateHandoff.value = false;
  conflict.value = false;
  message.value = 'Latest preset loaded.';
}

function saveConflictAsNew(): void {
  const current = input.value;
  loadNew({ ...current, name: nextUserPresetCopyName(current.name, userPresets.value.map(({ name }) => name)) });
  conflict.value = false;
  message.value = 'Save this draft with a new name.';
}

function removePlaceholder(): void {
  instruction.value = instruction.value.replace(/\{\{text\}\}/giu, '').replace(/^\s*Text(?: to edit)?:\s*$/gimu, '').trimEnd();
}

function keepRangeOrdered(changed: 'min' | 'max'): void {
  if (minPercent.value <= maxPercent.value) return;
  if (changed === 'min') maxPercent.value = minPercent.value;
  else minPercent.value = maxPercent.value;
}

function warnBeforeUnload(event: BeforeUnloadEvent): void {
  if (!dirty.value) return;
  event.preventDefault();
  event.returnValue = '';
}

function serializedInput(value: UserPresetInput): string {
  return JSON.stringify(value);
}
</script>

<template>
  <main>
    <header><div><h1>Preset library</h1><p>Create reusable transformation directions and guardrails.</p></div><a href="/options.html" @click.prevent="requestSettings">Settings</a></header>
    <div class="library">
      <nav aria-label="Preset list">
        <button data-testid="new-preset" class="new" :disabled="generationLocked" @click="choose({ kind: 'new' })">New preset</button>
        <h2>Built-in presets</h2>
        <button v-for="preset in TRANSFORMATION_PRESETS" :key="preset.id" :class="{ selected: selection?.kind === 'builtin' && selection.id === preset.id }" @click="choose({ kind: 'builtin', id: preset.id })">{{ preset.label }}</button>
        <h2>Your presets</h2>
        <p v-if="!userPresets.length" class="muted">No User presets yet.</p>
        <button v-for="preset in userPresets" :key="preset.id" :data-testid="`user-preset-${preset.id}`" :class="{ selected: selection?.kind === 'user' && selection.id === preset.id }" @click="choose({ kind: 'user', id: preset.id })">{{ preset.name }}</button>
      </nav>

      <section class="editor" aria-label="Preset editor">
        <p v-if="!selection" class="empty">Choose a preset or create a new one.</p>
        <template v-else>
          <p v-if="generationLocked" class="validation" role="status">Presets are read-only while a transformation is active.</p>
          <div class="editor-heading"><h2>{{ selectedBuiltIn ? selectedBuiltIn.label : selection.kind === 'new' ? 'New User preset' : selectedUser?.name }}</h2><span v-if="dirty" class="modified">Unsaved</span></div>
          <label>Name <input v-model="name" data-testid="preset-name" :disabled="!editable || generationLocked" :maxlength="MAX_USER_PRESET_NAME_LENGTH"></label>
          <label>Transformation instruction <textarea v-model="instruction" data-testid="preset-instruction" :disabled="!editable || generationLocked" rows="11" :maxlength="MAX_PRESET_INSTRUCTION_LENGTH"></textarea></label>
          <div v-if="placeholderError" class="validation" role="alert">The story is supplied separately and must not be inserted into a preset. <button data-testid="remove-placeholder" @click="removePlaceholder">Remove placeholder</button></div>
          <p v-else-if="editable && validationMessage" class="validation" role="alert">{{ validationMessage }}</p>
          <p v-if="updateHandoff && selectedUser" class="validation">Confirming Save will overwrite “{{ selectedUser.name }}” revision {{ loadedRevision }}.</p>
          <fieldset :disabled="!editable || generationLocked">
            <legend>Transformation guardrails</legend>
            <div class="length-heading"><span>Length</span><label><input v-model="aiChoice" type="checkbox"> AI’s choice</label></div>
            <div class="ranges" :class="{ disabled: aiChoice }">
              <label>Minimum <output>{{ minPercent }}%</output><input v-model.number="minPercent" type="range" :min="MIN_LENGTH_PERCENT" :max="MAX_LENGTH_PERCENT" step="5" :disabled="aiChoice" @input="keepRangeOrdered('min')"></label>
              <label>Maximum <output>{{ maxPercent }}%</output><input v-model.number="maxPercent" type="range" :min="MIN_LENGTH_PERCENT" :max="MAX_LENGTH_PERCENT" step="5" :disabled="aiChoice" @input="keepRangeOrdered('max')"></label>
            </div>
            <label>Dialogue <select v-model="dialogue"><option value="preserve-meaning">Preserve meaning</option><option value="verbatim">Keep verbatim</option><option value="allow-rewrite">Allow rewriting</option></select></label>
            <label class="check"><input v-model="strict" type="checkbox"> Change only what the instruction requires</label>
            <label class="check"><input v-model="styleFidelity" data-testid="style-fidelity-guardrail" type="checkbox"> Preserve source writing style</label>
          </fieldset>
          <div class="actions">
            <button v-if="editable" data-testid="save-preset" class="primary" :disabled="generationLocked || !canSave || !dirty" @click="save">{{ updateHandoff ? 'Confirm update' : 'Save' }}</button>
            <button v-if="selectedBuiltIn" :disabled="generationLocked" @click="duplicate(selectedBuiltIn)">Duplicate as User preset</button>
            <button v-if="selectedUser" :disabled="generationLocked" @click="duplicate(selectedUser)">Duplicate</button>
            <button v-if="selectedUser" class="danger" :disabled="generationLocked" @click="remove">Delete</button>
          </div>
          <div v-if="conflict" class="conflict" role="alert"><button @click="reloadLatest">Reload latest</button><button @click="saveConflictAsNew">Save as new preset</button></div>
        </template>
        <p role="status" aria-live="polite">{{ message }}</p>
      </section>
    </div>

    <div v-if="pendingAction" class="scrim" role="dialog" aria-modal="true" aria-labelledby="unsaved-title">
      <div class="dialog"><h2 id="unsaved-title">Save preset changes?</h2><p>Your current preset has unsaved changes.</p><div class="actions"><button class="primary" @click="savePendingAndContinue">Save</button><button @click="discardPendingAndContinue">Discard</button><button @click="pendingAction = undefined">Cancel</button></div></div>
    </div>
  </main>
</template>

<style>
:global(body) { margin: 0; font: 16px system-ui; color: #241d18; background: #fffaf3; }
main { max-width: 76rem; margin: auto; padding: 1.5rem; }
header, .editor-heading, .actions, .length-heading { display: flex; align-items: center; justify-content: space-between; gap: 1rem; }
header h1, header p, .editor h2 { margin: 0; } header p, .muted, .empty { color: #6b6057; }
.library { display: grid; grid-template-columns: minmax(14rem, 19rem) 1fr; gap: 1.5rem; margin-top: 1.5rem; }
nav, .editor { border: 1px solid #cfc4ba; border-radius: .5rem; background: white; padding: 1rem; }
nav { display: flex; flex-direction: column; align-items: stretch; gap: .35rem; } nav h2 { margin: 1rem 0 .25rem; font-size: .9rem; text-transform: uppercase; color: #6b6057; } nav button { text-align: left; }
button, input, textarea, select { font: inherit; } button { cursor: pointer; padding: .45rem .65rem; } button.selected { background: #7a263a; color: white; border-color: #7a263a; } button:disabled { cursor: not-allowed; opacity: .55; }
.editor { display: grid; align-content: start; gap: .9rem; } .editor > label, fieldset > label, .ranges label { display: grid; gap: .3rem; } input, textarea, select { padding: .45rem; } textarea { resize: vertical; line-height: 1.45; }
fieldset { display: grid; gap: .8rem; margin: 0; } .ranges { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; } .ranges output { justify-self: end; margin-top: -1.5rem; } .ranges input { width: 100%; box-sizing: border-box; } .ranges.disabled { opacity: .45; } .check { display: flex; align-items: center; }
.actions { justify-content: flex-start; flex-wrap: wrap; } .primary { background: #7a263a; border-color: #7a263a; color: white; } .danger { color: #8a1f11; margin-left: auto; } .modified { color: #7a263a; } .validation, .conflict { padding: .7rem; background: #fff3d6; border-left: 3px solid #a86a00; } .conflict { display: flex; gap: .6rem; }
.scrim { position: fixed; inset: 0; display: grid; place-items: center; padding: 1rem; background: rgb(0 0 0 / .45); } .dialog { max-width: 28rem; background: white; border-radius: .5rem; padding: 1.25rem; box-shadow: 0 .5rem 2rem rgb(0 0 0 / .25); }
@media (max-width: 700px) { .library { grid-template-columns: 1fr; } .ranges { grid-template-columns: 1fr; } }
</style>
