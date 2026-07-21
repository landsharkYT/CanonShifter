import { describe, expect, it } from 'vitest';
import { TRANSFORMATION_PRESETS } from '../src/presets';

describe('transformation presets', () => {
  it('uses unique IDs and instruction-only templates', () => {
    expect(new Set(TRANSFORMATION_PRESETS.map((preset) => preset.id)).size).toBe(TRANSFORMATION_PRESETS.length);
    expect(TRANSFORMATION_PRESETS).toHaveLength(8);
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
      ['remove-author-intrusions', { length: { aiChoice: false, minPercent: 90, maxPercent: 110 }, dialogue: 'verbatim', strict: true }],
      ['soften-selected-content', { length: { aiChoice: true, minPercent: 90, maxPercent: 110 }, dialogue: 'preserve-meaning', strict: true }],
      ['character-reader', { length: { aiChoice: false, minPercent: 90, maxPercent: 110 }, dialogue: 'preserve-meaning', strict: true }],
      ['epithet-eradicator', { length: { aiChoice: false, minPercent: 90, maxPercent: 110 }, dialogue: 'verbatim', strict: true }],
      ['wall-of-text-breaker', { length: { aiChoice: false, minPercent: 90, maxPercent: 110 }, dialogue: 'verbatim', strict: true }],
      ['tense-synchronizer', { length: { aiChoice: false, minPercent: 90, maxPercent: 110 }, dialogue: 'verbatim', strict: true }],
      ['low-stakes-pacing-balancer', { length: { aiChoice: false, minPercent: 60, maxPercent: 90 }, dialogue: 'verbatim', strict: true }],
      ['sensory-dilation', { length: { aiChoice: false, minPercent: 150, maxPercent: 200 }, dialogue: 'verbatim', strict: true }]
    ]);
  });

  it('expands sensory detail without advancing the story', () => {
    const preset = TRANSFORMATION_PRESETS.find((candidate) => candidate.id === 'sensory-dilation');
    expect(preset?.instruction).toContain('exact same chronological points');
    expect(preset?.instruction).toContain('Do not add new dialogue');
    expect(preset?.instruction).toContain('somatic');
  });
});
