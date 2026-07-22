import {
  MAX_LENGTH_PERCENT,
  MIN_LENGTH_PERCENT,
  type TransformationGuardrails
} from './transformation/service';

export interface TransformationPreset {
  id: string;
  label: string;
  instruction: string;
  guardrails: TransformationGuardrails;
}

export interface UserPreset {
  id: string;
  name: string;
  instruction: string;
  guardrails: TransformationGuardrails;
  revision: number;
}

export type UserPresetInput = Pick<UserPreset, 'name' | 'instruction' | 'guardrails'>;

export const MAX_USER_PRESETS = 200;
export const MAX_USER_PRESET_NAME_LENGTH = 80;
export const MAX_PRESET_INSTRUCTION_LENGTH = 10_000;
const SOFTEN_CONTENT_MARKER = 'content to avoid:';
const TAG_TARGET_MARKERS = ['tag to strengthen:', 'tag to add:', 'tag to remove:'] as const;

export type TransformationInstructionIssue = 'required' | 'softening-category-required' | 'tag-target-required';

export function transformationInstructionIssue(instruction: string): TransformationInstructionIssue | undefined {
  const normalized = instruction.trim().toLocaleLowerCase();
  if (!normalized) return 'required';
  if (normalized.endsWith(SOFTEN_CONTENT_MARKER)) return 'softening-category-required';
  if (TAG_TARGET_MARKERS.some((marker) => normalized.endsWith(marker))) return 'tag-target-required';
  return undefined;
}

export function transformationInstructionError(instruction: string): string | undefined {
  switch (transformationInstructionIssue(instruction)) {
    case 'required': return 'Enter a transformation instruction first.';
    case 'softening-category-required': return 'Specify the content to avoid before generating.';
    case 'tag-target-required': return 'Enter the target tag before generating.';
    case undefined: return undefined;
  }
}

export function validateUserPresetInput(input: UserPresetInput):
  | { ok: true; value: UserPresetInput }
  | { ok: false; field: 'name' | 'instruction' | 'guardrails'; reason: 'required' | 'too-long' | 'placeholder' | 'invalid' } {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name) return { ok: false, field: 'name', reason: 'required' };
  if (name.length > MAX_USER_PRESET_NAME_LENGTH) return { ok: false, field: 'name', reason: 'too-long' };
  if (typeof input.instruction !== 'string' || !input.instruction.trim()) {
    return { ok: false, field: 'instruction', reason: 'required' };
  }
  if (input.instruction.length > MAX_PRESET_INSTRUCTION_LENGTH) {
    return { ok: false, field: 'instruction', reason: 'too-long' };
  }
  if (/\{\{text\}\}/iu.test(input.instruction)) {
    return { ok: false, field: 'instruction', reason: 'placeholder' };
  }
  if (!isTransformationGuardrails(input.guardrails)) {
    return { ok: false, field: 'guardrails', reason: 'invalid' };
  }
  return { ok: true, value: { name, instruction: input.instruction, guardrails: cloneGuardrails(input.guardrails) } };
}

export function isUserPreset(value: unknown): value is UserPreset {
  if (!isRecord(value) || !hasOnlyKeys(value, ['id', 'name', 'instruction', 'guardrails', 'revision'])) return false;
  const validation = validateUserPresetInput(value as unknown as UserPresetInput);
  return validation.ok
    && value.name === validation.value.name
    && typeof value.id === 'string'
    && /^[a-zA-Z0-9_-]{1,128}$/u.test(value.id)
    && typeof value.revision === 'number'
    && Number.isSafeInteger(value.revision)
    && value.revision >= 1;
}

export function sortUserPresets<T extends Pick<UserPreset, 'name'>>(presets: readonly T[]): T[] {
  return [...presets].sort((left, right) => left.name.localeCompare(right.name, undefined, { sensitivity: 'base' }) || left.name.localeCompare(right.name));
}

export function nextUserPresetCopyName(name: string, existingNames: readonly string[]): string {
  const occupied = new Set(existingNames.map((candidate) => candidate.trim().toLocaleLowerCase()));
  const base = name.replace(/ Copy(?: \d+)?$/iu, '').trim();
  let sequence = 1;
  while (true) {
    const suffix = sequence === 1 ? ' Copy' : ` Copy ${sequence}`;
    const candidate = `${base.slice(0, MAX_USER_PRESET_NAME_LENGTH - suffix.length).trimEnd()}${suffix}`;
    if (!occupied.has(candidate.toLocaleLowerCase())) return candidate;
    sequence += 1;
  }
}

export function userPresetNameExists(name: string, presets: readonly UserPreset[], exceptId?: string): boolean {
  const canonical = name.trim().toLocaleLowerCase();
  return presets.some((preset) => preset.id !== exceptId && preset.name.toLocaleLowerCase() === canonical);
}

export function cloneGuardrails(guardrails: TransformationGuardrails): TransformationGuardrails {
  return { length: { ...guardrails.length }, dialogue: guardrails.dialogue, strict: guardrails.strict, styleFidelity: guardrails.styleFidelity !== false };
}

export function sameGuardrails(left: TransformationGuardrails, right: TransformationGuardrails): boolean {
  return left.length.aiChoice === right.length.aiChoice
    && left.length.minPercent === right.length.minPercent
    && left.length.maxPercent === right.length.maxPercent
    && left.dialogue === right.dialogue
    && left.strict === right.strict
    && (left.styleFidelity !== false) === (right.styleFidelity !== false);
}

export function isTransformationGuardrails(value: unknown): value is TransformationGuardrails {
  if (!isRecord(value) || !hasOnlyKeys(value, ['length', 'dialogue', 'strict', 'styleFidelity']) || !isRecord(value.length)) return false;
  if (!hasOnlyKeys(value.length, ['aiChoice', 'minPercent', 'maxPercent'])) return false;
  return typeof value.length.aiChoice === 'boolean'
    && isPercent(value.length.minPercent)
    && isPercent(value.length.maxPercent)
    && value.length.minPercent <= value.length.maxPercent
    && (value.dialogue === 'preserve-meaning' || value.dialogue === 'verbatim' || value.dialogue === 'allow-rewrite')
    && typeof value.strict === 'boolean'
    && (value.styleFidelity === undefined || typeof value.styleFidelity === 'boolean');
}

function isPercent(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= MIN_LENGTH_PERCENT && value <= MAX_LENGTH_PERCENT;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function hasOnlyKeys(value: Record<string, unknown>, allowed: string[]): boolean {
  const keys = new Set(allowed);
  return Object.keys(value).every((key) => keys.has(key));
}

export const TRANSFORMATION_PRESETS: readonly TransformationPreset[] = [
  {
    id: 'remove-author-intrusions',
    label: 'Remove author intrusions',
    guardrails: { length: { aiChoice: true, minPercent: 90, maxPercent: 110 }, dialogue: 'verbatim', strict: true },
    instruction: 'Remove only clear extradiegetic author intrusions from the story body, including A/N or Author’s Note markers, update messages, apologies, review requests, and direct author-to-reader asides. Preserve narrator or character fourth-wall breaks and every passage that belongs to the fiction. If uncertain whether text is author commentary, leave it unchanged.'
  },
  {
    id: 'soften-selected-content',
    label: 'Soften selected content',
    guardrails: { length: { aiChoice: true, minPercent: 90, maxPercent: 110 }, dialogue: 'preserve-meaning', strict: true },
    instruction: 'Rewrite only the specified content non-explicitly. Use a brief summary when its plot consequences must remain clear; otherwise fade to black. Preserve the lead-in, aftermath, character knowledge, and later consequences. Content to avoid: '
  },
  {
    id: 'character-reader',
    label: 'Character × Reader adapter',
    guardrails: { length: { aiChoice: false, minPercent: 90, maxPercent: 110 }, dialogue: 'preserve-meaning', strict: true },
    instruction: [
      'Convert this reader-insert story into a third-person limited narrative.',
      'Replace “Y/N” and “Reader” only when they name the reader character, and replace second-person narration that refers to that character, with “John” and he/him pronouns. Do not change second-person speech addressed to someone else.',
      'Adjust verb conjugations so the result remains grammatical; for example, “You walk” becomes “John walks”.',
      'Remove disruptive placeholder tags such as “(e/c)” and “(h/c)”. Use a descriptive trait only when the source establishes one; otherwise delete the placeholder cleanly.',
      'Preserve the plot, dialogue meaning, characterization, and point-of-view limitations.'
    ].join(' ')
  },
  {
    id: 'epithet-eradicator',
    label: 'Epithet eradicator',
    guardrails: { length: { aiChoice: false, minPercent: 90, maxPercent: 110 }, dialogue: 'verbatim', strict: true },
    instruction: 'Replace unnatural character epithets such as “the taller male”, “the bluenette”, and “the younger girl” with an established name or an appropriate pronoun only when the referent is unambiguous. Preserve purposeful epithets and descriptions when a name is unknown. Do not alter the plot, dialogue, or pacing; fix only qualifying epithets and the grammatical awkwardness they caused.'
  },
  {
    id: 'wall-of-text-breaker',
    label: 'Wall of text breaker',
    guardrails: { length: { aiChoice: false, minPercent: 90, maxPercent: 110 }, dialogue: 'verbatim', strict: true },
    instruction: 'Change only paragraph boundaries to improve readability. Start a new paragraph whenever the speaker changes, and divide monolithic internal monologue at natural thought transitions, usually after three to five sentences. Preserve every word, punctuation mark, and event in its original order; do not rewrite, modernize, add, or delete text.'
  },
  {
    id: 'tense-synchronizer',
    label: 'Tense synchronizer',
    guardrails: { length: { aiChoice: false, minPercent: 90, maxPercent: 110 }, dialogue: 'verbatim', strict: true },
    instruction: 'Correct unintended narrative shifts between present and past tense so the surrounding narrative remains consistently in past tense. Preserve dialogue, quotations, universal statements, flashbacks, interior thoughts, and other intentional tense shifts. Maintain the source vocabulary, style, tone, plot, and dialogue; modify only verbs and closely related grammar that require correction.'
  },
  {
    id: 'low-stakes-pacing-balancer',
    label: 'Low-stakes pacing balancer',
    guardrails: { length: { aiChoice: true, minPercent: 60, maxPercent: 100 }, dialogue: 'verbatim', strict: true },
    instruction: 'Condense only repetitive, step-by-step descriptions of mundane actions into concise, atmospheric prose. Preserve the low-stakes or slice-of-life tone without adding drama or conflict, and keep all dialogue, distinct events, and meaningful emotional introspection intact. If a passage is already concise or contributes meaningfully to mood, characterization, or continuity, leave it unchanged.'
  },
  {
    id: 'sensory-dilation',
    label: 'Sensory dilation',
    guardrails: { length: { aiChoice: false, minPercent: 110, maxPercent: 175 }, dialogue: 'verbatim', strict: true },
    instruction: [
      'Expand the existing scene through temporal dilation and closely observed tactile, somatic, sensory, and emotional detail without advancing the plot or timeline.',
      'The result must begin and end at the exact same chronological points as the source.',
      'Do not introduce new events, complete or resolve existing actions, or move characters into new situations. Do not add new dialogue.',
      'Stretch the spaces between existing actions by attending to breath, temperature, pressure, texture and fabric friction, scent, sound, posture, and internal physical and emotional responses.',
      'Do not invent memories, beliefs, desires, or sensations unsupported by the scene and viewpoint. Integrate additions seamlessly around the original actions and dialogue. Avoid repetitive or ornamental filler; every addition must deepen the existing moment.'
    ].join(' ')
  },
  {
    id: 'strengthen-tag',
    label: 'Strengthen a tag',
    guardrails: { length: { aiChoice: true, minPercent: 90, maxPercent: 110 }, dialogue: 'preserve-meaning', strict: true, styleFidelity: true },
    instruction: 'Strengthen the target tag within the selected prose by deepening material already supported there. Make the revised story genuinely earn the tag through organic events, details, emotions, or character dynamics rather than merely mentioning its wording. Change plot facts only where the target requires it, and preserve unrelated plot, chronology, characterization, continuity, and dialogue meaning. Do not claim to change source-site metadata or material outside the selected prose. Return only the revised story, without analysis, rationale, a tag list, or a changelog. Tag to strengthen: '
  },
  {
    id: 'add-tag',
    label: 'Add a tag',
    guardrails: { length: { aiChoice: true, minPercent: 90, maxPercent: 110 }, dialogue: 'preserve-meaning', strict: true, styleFidelity: true },
    instruction: 'Organically add the target tag within the selected prose by introducing or altering only the events, details, emotions, or character dynamics needed to make it genuinely present. Do not insert the tag wording as a label or force unrelated work tags into the chapter. Preserve unrelated plot, chronology, characterization, continuity, and dialogue meaning. Do not claim to change source-site metadata or material outside the selected prose. Return only the revised story, without analysis, rationale, a tag list, or a changelog. Tag to add: '
  },
  {
    id: 'remove-tag',
    label: 'Remove a tag',
    guardrails: { length: { aiChoice: true, minPercent: 90, maxPercent: 110 }, dialogue: 'preserve-meaning', strict: true, styleFidelity: true },
    instruction: 'Organically remove manifestations of the target tag from the selected prose. Rewrite or remove tagged material and repair its immediate consequences only as needed, while preserving unrelated plot, chronology, characterization, continuity, and dialogue meaning. Do not claim that the tag no longer applies elsewhere in the work or that source-site metadata changed. Return only the revised story, without analysis, rationale, a tag list, or a changelog. Tag to remove: '
  }
];
