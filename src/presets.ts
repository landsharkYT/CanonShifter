import type { TransformationGuardrails } from './transformation/service';

export interface TransformationPreset {
  id: string;
  label: string;
  instruction: string;
  guardrails: TransformationGuardrails;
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
