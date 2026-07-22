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
    guardrails: { length: { aiChoice: false, minPercent: 90, maxPercent: 110 }, dialogue: 'verbatim', strict: true },
    instruction: 'Remove clear author intrusions, including update messages, apologies, review requests, and author-to-reader asides. Preserve intentional narrator and character fourth-wall breaks.'
  },
  {
    id: 'soften-selected-content',
    label: 'Soften selected content',
    guardrails: { length: { aiChoice: true, minPercent: 90, maxPercent: 110 }, dialogue: 'preserve-meaning', strict: true },
    instruction: 'Soften the reader-specified content with non-explicit summary or fade-to-black treatment while preserving plot consequences. Content to avoid: '
  },
  {
    id: 'character-reader',
    label: 'Character × Reader adapter',
    guardrails: { length: { aiChoice: false, minPercent: 90, maxPercent: 110 }, dialogue: 'preserve-meaning', strict: true },
    instruction: [
      'Convert this reader-insert story into a third-person limited narrative.',
      'Replace all instances of “Y/N”, “Reader”, and second-person pronouns referring to the reader with the name “John” and he/him pronouns.',
      'Adjust verb conjugations so the result remains grammatical; for example, “You walk” becomes “John walks”.',
      'Remove disruptive placeholder tags such as “(e/c)” and “(h/c)” by deleting them or choosing a natural, consistent descriptive trait.',
      'Preserve the plot, dialogue meaning, characterization, and point-of-view limitations.'
    ].join(' ')
  },
  {
    id: 'epithet-eradicator',
    label: 'Epithet eradicator',
    guardrails: { length: { aiChoice: false, minPercent: 90, maxPercent: 110 }, dialogue: 'verbatim', strict: true },
    instruction: 'Replace unnatural character epithets such as “the taller male”, “the bluenette”, and “the younger girl” with the character’s actual name or an appropriate pronoun. Do not alter the plot, dialogue, or general pacing. Only fix the epithets and grammatical awkwardness they caused.'
  },
  {
    id: 'wall-of-text-breaker',
    label: 'Wall of text breaker',
    guardrails: { length: { aiChoice: false, minPercent: 90, maxPercent: 110 }, dialogue: 'verbatim', strict: true },
    instruction: 'Reformat the story for readability. Start a new paragraph whenever a different character speaks. Break monolithic internal monologue into digestible paragraphs of roughly three to five sentences. Do not rewrite, modernize, or delete the author’s words; only change paragraph boundaries and add clearly missing quotation marks.'
  },
  {
    id: 'tense-synchronizer',
    label: 'Tense synchronizer',
    guardrails: { length: { aiChoice: false, minPercent: 90, maxPercent: 110 }, dialogue: 'verbatim', strict: true },
    instruction: 'Rewrite the story into consistent past tense. Maintain the author’s vocabulary, stylistic choices, tone, plot, and dialogue. Modify only the verbs and closely related grammar required to eliminate unintended shifts between past and present tense.'
  },
  {
    id: 'low-stakes-pacing-balancer',
    label: 'Low-stakes pacing balancer',
    guardrails: { length: { aiChoice: false, minPercent: 60, maxPercent: 90 }, dialogue: 'verbatim', strict: true },
    instruction: 'Improve sluggish pacing by condensing repetitive, step-by-step descriptions of mundane actions into concise, atmospheric summaries. Preserve the low-stakes or slice-of-life tone without adding drama or conflict. Keep all character dialogue and meaningful emotional introspection intact.'
  },
  {
    id: 'sensory-dilation',
    label: 'Sensory dilation',
    guardrails: { length: { aiChoice: false, minPercent: 150, maxPercent: 200 }, dialogue: 'verbatim', strict: true },
    instruction: [
      'Expand the existing scene through temporal dilation and deeply magnified sensual, tactile, somatic, sensory, and emotional detail without advancing the plot or timeline.',
      'The result must begin and end at the exact same chronological points as the source.',
      'Do not introduce new events, complete or resolve existing actions, or move characters into new situations. Do not add new dialogue.',
      'Stretch the spaces between existing actions by attending to breath, temperature, pressure, texture and fabric friction, scent, sound, posture, and internal physical and emotional responses.',
      'Integrate additions seamlessly around the original actions and dialogue. Avoid repetitive or ornamental filler; every addition must deepen the existing moment.'
    ].join(' ')
  }
];
