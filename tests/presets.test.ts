import { describe, expect, it } from 'vitest';
import { TRANSFORMATION_PRESETS } from '../src/presets';

describe('transformation presets', () => {
  it('uses unique IDs and instruction-only templates', () => {
    expect(new Set(TRANSFORMATION_PRESETS.map((preset) => preset.id)).size).toBe(TRANSFORMATION_PRESETS.length);
    expect(TRANSFORMATION_PRESETS).toHaveLength(7);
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
      ['remove-author-intrusions', { length: 'preserve', dialogue: 'verbatim', strict: true }],
      ['soften-selected-content', { length: 'automatic', dialogue: 'preserve-meaning', strict: true }],
      ['character-reader', { length: 'preserve', dialogue: 'preserve-meaning', strict: true }],
      ['epithet-eradicator', { length: 'preserve', dialogue: 'verbatim', strict: true }],
      ['wall-of-text-breaker', { length: 'preserve', dialogue: 'verbatim', strict: true }],
      ['tense-synchronizer', { length: 'preserve', dialogue: 'verbatim', strict: true }],
      ['low-stakes-pacing-balancer', { length: 'shorter', dialogue: 'verbatim', strict: true }]
    ]);
  });
});
