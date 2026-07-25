import { describe, expect, it } from 'vitest';
import {
  TRANSFORMATION_PRESETS,
  transformationInstructionIssue,
  isUserPreset,
  nextUserPresetCopyName,
  sortUserPresets,
  validateUserPresetInput,
  type UserPreset
} from '../src/presets';
import { DEFAULT_TRANSFORMATION_GUARDRAILS } from '../src/transformation/service';

describe('transformation presets', () => {
  it('uses unique IDs and instruction-only templates', () => {
    expect(new Set(TRANSFORMATION_PRESETS.map((preset) => preset.id)).size).toBe(TRANSFORMATION_PRESETS.length);
    expect(TRANSFORMATION_PRESETS).toHaveLength(11);
    for (const preset of TRANSFORMATION_PRESETS) {
      expect(preset.instruction.trim().length).toBeGreaterThan(40);
      expect(preset.instruction).not.toContain('{{text}}');
      expect(preset.instruction).not.toContain('System Objective:');
    }
  });

  it('defaults the Character × Reader adapter to John with he/him pronouns', () => {
    const preset = TRANSFORMATION_PRESETS.find((candidate) => candidate.id === 'character-reader');
    expect(preset?.instruction).toContain('John');
    expect(preset?.instruction).toContain('he/him');
  });

  it('selects conservative guardrails suited to each preset', () => {
    expect(TRANSFORMATION_PRESETS.map(({ id, guardrails }) => [id, guardrails])).toEqual([
      ['remove-author-intrusions', { length: { aiChoice: true, minPercent: 90, maxPercent: 110 }, dialogue: 'verbatim', strict: true }],
      ['soften-selected-content', { length: { aiChoice: true, minPercent: 90, maxPercent: 110 }, dialogue: 'preserve-meaning', strict: true }],
      ['character-reader', { length: { aiChoice: false, minPercent: 90, maxPercent: 110 }, dialogue: 'preserve-meaning', strict: true }],
      ['epithet-eradicator', { length: { aiChoice: false, minPercent: 90, maxPercent: 110 }, dialogue: 'verbatim', strict: true }],
      ['wall-of-text-breaker', { length: { aiChoice: false, minPercent: 90, maxPercent: 110 }, dialogue: 'verbatim', strict: true }],
      ['tense-synchronizer', { length: { aiChoice: false, minPercent: 90, maxPercent: 110 }, dialogue: 'verbatim', strict: true }],
      ['low-stakes-pacing-balancer', { length: { aiChoice: true, minPercent: 60, maxPercent: 100 }, dialogue: 'verbatim', strict: true }],
      ['sensory-dilation', { length: { aiChoice: false, minPercent: 110, maxPercent: 175 }, dialogue: 'verbatim', strict: true }],
      ['strengthen-tag', { length: { aiChoice: true, minPercent: 90, maxPercent: 110 }, dialogue: 'preserve-meaning', strict: true, styleFidelity: true }],
      ['add-tag', { length: { aiChoice: true, minPercent: 90, maxPercent: 110 }, dialogue: 'preserve-meaning', strict: true, styleFidelity: true }],
      ['remove-tag', { length: { aiChoice: true, minPercent: 90, maxPercent: 110 }, dialogue: 'preserve-meaning', strict: true, styleFidelity: true }]
    ]);
  });

  it('requires the reader to finish the softening instruction', () => {
    const preset = TRANSFORMATION_PRESETS.find((candidate) => candidate.id === 'soften-selected-content');
    expect(transformationInstructionIssue('')).toBe('required');
    expect(transformationInstructionIssue(preset!.instruction)).toBe('softening-category-required');
    expect(transformationInstructionIssue(`${preset!.instruction}graphic violence`)).toBeUndefined();
  });

  it('ships three scope-local tag-directed presets with required free-text targets', () => {
    const byId = new Map(TRANSFORMATION_PRESETS.map((preset) => [preset.id, preset]));
    expect([...byId.keys()]).toEqual(expect.arrayContaining(['strengthen-tag', 'add-tag', 'remove-tag']));
    for (const [id, suffix] of [['strengthen-tag', 'Tag to strengthen: '], ['add-tag', 'Tag to add: '], ['remove-tag', 'Tag to remove: ']]) {
      const preset = byId.get(id)!;
      expect(preset.instruction).toContain('selected prose');
      expect(preset.instruction).toContain('Return only the revised story');
      expect(preset.instruction.endsWith(suffix)).toBe(true);
      expect(transformationInstructionIssue(preset.instruction)).toBe('tag-target-required');
      expect(transformationInstructionIssue(`${preset.instruction}Found Family`)).toBeUndefined();
    }
  });

  it('gives ambiguous cleanup presets conservative decision rules', () => {
    const byId = new Map(TRANSFORMATION_PRESETS.map((preset) => [preset.id, preset.instruction]));
    expect(byId.get('remove-author-intrusions')).toContain('If uncertain');
    expect(byId.get('epithet-eradicator')).toContain('unambiguous');
    expect(byId.get('tense-synchronizer')).toContain('intentional tense shifts');
    expect(byId.get('low-stakes-pacing-balancer')).toContain('leave it unchanged');
  });

  it('expands sensory detail without advancing the story', () => {
    const preset = TRANSFORMATION_PRESETS.find((candidate) => candidate.id === 'sensory-dilation');
    expect(preset?.instruction).toContain('exact same chronological points');
    expect(preset?.instruction).toContain('Do not add new dialogue');
    expect(preset?.instruction).toContain('125% to 150%');
    expect(preset?.instruction).toContain('one or two relevant details');
  });

  it('validates direction-only User preset data', () => {
    expect(validateUserPresetInput({
      name: '  My cleanup  ', instruction: 'Keep the plot intact.\n\nImprove the prose.',
      guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS
    })).toEqual({
      ok: true,
      value: { name: 'My cleanup', instruction: 'Keep the plot intact.\n\nImprove the prose.', guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS }
    });
    expect(validateUserPresetInput({
      name: 'Template', instruction: 'Rewrite this: {{text}}', guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS
    })).toEqual({ ok: false, field: 'instruction', reason: 'placeholder' });
    expect(validateUserPresetInput({ name: 'Blank', instruction: '   ', guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS })).toEqual({
      ok: false, field: 'instruction', reason: 'required'
    });
  });

  it('sorts User presets and derives collision-free copy names', () => {
    const presets = [
      userPreset('2', 'zebra'), userPreset('1', 'Alpha'), userPreset('3', 'alpha Copy')
    ];
    expect(sortUserPresets(presets).map(({ name }) => name)).toEqual(['Alpha', 'alpha Copy', 'zebra']);
    expect(nextUserPresetCopyName('Alpha', presets.map(({ name }) => name))).toBe('Alpha Copy 2');
  });

  it('keeps deterministic copy names within the User preset name limit', () => {
    const longName = 'A'.repeat(80);
    const first = `${'A'.repeat(75)} Copy`;
    expect(nextUserPresetCopyName(longName, [])).toBe(first);
    expect(nextUserPresetCopyName(longName, [first])).toBe(`${'A'.repeat(73)} Copy 2`);
  });

  it('requires canonical trimmed names in retained User preset records', () => {
    expect(isUserPreset(userPreset('1', 'Cleanup'))).toBe(true);
    expect(isUserPreset(userPreset('1', ' Cleanup '))).toBe(false);
  });
});

function userPreset(id: string, name: string): UserPreset {
  return { id, name, instruction: 'Change it.', guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS, revision: 1 };
}
