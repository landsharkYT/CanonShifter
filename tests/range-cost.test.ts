import { describe, expect, it } from 'vitest';
import { estimateRangeCharge } from '../src/range/cost';

const pricing = {
  currency: 'USD' as const,
  unit: 'per_million_tokens' as const,
  inputPerMillion: 1,
  outputPerMillion: 1,
  retrievedAt: '2026-07-25T00:00:00.000Z'
};

describe('range charge estimates', () => {
  it('prices one required call in the minimum and all permitted attempts in the maximum', () => {
    expect(estimateRangeCharge({
      budgets: [{ inputTokens: 1_000, reservedOutputTokens: 500 }],
      sectionPlans: [undefined], chapterOutputReserves: [500], sourceTokens: 800,
      planningPartitions: 0, verifyAdherence: false, maximumOutputTokens: 1_000, pricing
    })).toEqual({ minimum: .0015, maximum: .0045000000000000005 });
  });

  it('includes planning, seam review, and possible repairs for a sectioned chapter', () => {
    const estimate = estimateRangeCharge({
      budgets: [{ inputTokens: 1_000, reservedOutputTokens: 500 }],
      sectionPlans: [{ sections: [{ sourceTokens: 400 }, { sourceTokens: 400 }] }],
      chapterOutputReserves: [1_200], sourceTokens: 800,
      planningPartitions: 0, verifyAdherence: false, maximumOutputTokens: 1_000, pricing
    });

    expect(estimate.minimum).toBeGreaterThan(.0015);
    expect(estimate.maximum).toBeGreaterThan(estimate.minimum);
  });
});
