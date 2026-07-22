import { describe, expect, it } from 'vitest';
import { CONTEXT_PROFILES, effectiveContextCapacity, normalizeContextProfile } from '../src/provider/context-profile';

describe('Context profiles', () => {
  it('offers only the three approved capacities with 1M as the migration default', () => {
    expect(CONTEXT_PROFILES).toEqual({ '1m': 1_000_000, '262k': 262_144, '131k': 131_072 });
    expect(normalizeContextProfile(undefined)).toBe('1m');
    expect(normalizeContextProfile('anything-else')).toBe('1m');
  });

  it('never raises a lower provider-reported limit', () => {
    expect(effectiveContextCapacity('1m', 400_000)).toBe(400_000);
    expect(effectiveContextCapacity('262k', 1_000_000)).toBe(262_144);
    expect(effectiveContextCapacity('131k', 1_000_000)).toBe(131_072);
  });
});
