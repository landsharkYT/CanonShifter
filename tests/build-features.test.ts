import { describe, expect, it } from 'vitest';
import { sectionedGenerationEnabled } from '../src/build/features';

describe('production build features', () => {
  it('enables sectioned generation by default and permits an explicit development opt-out', () => {
    expect(sectionedGenerationEnabled({})).toBe(true);
    expect(sectionedGenerationEnabled({ CANONSHIFTER_SECTIONED_GENERATION: '1' })).toBe(true);
    expect(sectionedGenerationEnabled({ CANONSHIFTER_SECTIONED_GENERATION: '0' })).toBe(false);
  });
});
