import type { PricingSnapshot } from '../retention/service';
import { MAX_PROVIDER_ATTEMPTS } from '../provider/retry-policy';

interface TransformationBudgetCostInput {
  inputTokens: number;
  reservedOutputTokens: number;
}

interface SectionPlanCostInput {
  sections: Array<{ sourceTokens: number }>;
}

export interface RangeChargeEstimateInput {
  budgets: TransformationBudgetCostInput[];
  sectionPlans: Array<SectionPlanCostInput | undefined>;
  chapterOutputReserves: number[];
  sourceTokens: number;
  planningPartitions: number;
  verifyAdherence: boolean;
  maximumOutputTokens?: number;
  pricing: PricingSnapshot;
}

export function estimateRangeCharge(input: RangeChargeEstimateInput): { minimum: number; maximum: number } {
  const planningCalls = input.planningPartitions <= 1 ? input.planningPartitions : input.planningPartitions + 1;
  const reservedOutput = input.chapterOutputReserves.reduce((total, tokens) => total + tokens, 0);
  const transformInput = input.budgets.reduce((total, budget, index) => total + (input.sectionPlans[index]
    ? Math.ceil((budget.inputTokens + input.sectionPlans[index]!.sections.length * 5_000) * 1.1)
    : budget.inputTokens), 0);
  const planningInput = planningCalls ? Math.ceil(input.sourceTokens * 1.1) + planningCalls * 2_000 : 0;
  const planningOutput = input.planningPartitions <= 1 ? planningCalls * 8_192 : input.planningPartitions * 4_096 + 8_192;
  const maximumProviderOutput = input.maximumOutputTokens ?? 4_096;
  const chapterPlanMinimumInput = input.sectionPlans.reduce((total, plan) => total + (plan ? plan.sections.reduce((sum, section) => sum + section.sourceTokens, 0) + 5_000 : 0), 0);
  const chapterPlanMinimumOutput = input.sectionPlans.reduce((total, plan) => total + (plan ? Math.min(4_096, maximumProviderOutput) : 0), 0);
  const chapterPlanExtraCalls = input.sectionPlans.reduce((total, plan) => total + (plan ? plan.sections.length : 0), 0);
  const chapterPlanExtraInput = chapterPlanExtraCalls ? chapterPlanExtraCalls * 5_000 + input.sourceTokens : 0;
  const chapterPlanExtraOutput = chapterPlanExtraCalls * Math.min(4_096, maximumProviderOutput);
  const reviewInput = input.verifyAdherence
    ? input.budgets.reduce((total, budget, index) => total + budget.inputTokens + input.chapterOutputReserves[index]! + (input.sectionPlans[index]?.sections.length ?? 1) * 5_000, 0)
    : 0;
  const minimumInput = transformInput + planningInput + chapterPlanMinimumInput + reviewInput;
  const minimumOutput = reservedOutput + planningOutput + chapterPlanMinimumOutput + (input.verifyAdherence
    ? input.sectionPlans.reduce((total, plan) => total + (plan?.sections.length ?? 1) * 2_048, 0)
    : 0) + input.sectionPlans.reduce((total, plan) => total + (plan ? 2_048 : 0), 0);
  const seamCount = input.sectionPlans.reduce((total, plan) => total + Math.max(0, (plan?.sections.length ?? 0) - 1), 0);
  const seamRepairInput = input.sectionPlans.reduce((total, plan, index) => total + (plan ? input.chapterOutputReserves[index]! * 2 + Math.max(0, plan.sections.length - 1) * 5_000 : 0), 0);
  const seamRepairOutput = seamCount * (Math.min(4_096, maximumProviderOutput) + Math.min(2_048, maximumProviderOutput));
  const repairInput = (input.verifyAdherence ? reviewInput : 0) + seamRepairInput + chapterPlanExtraInput;
  const repairOutput = (input.verifyAdherence ? reservedOutput : 0) + seamRepairOutput + chapterPlanExtraOutput;
  const cost = (tokensIn: number, tokensOut: number) => (tokensIn * input.pricing.inputPerMillion + tokensOut * input.pricing.outputPerMillion) / 1_000_000;
  return {
    minimum: cost(minimumInput, minimumOutput),
    maximum: cost(minimumInput + repairInput, minimumOutput + repairOutput) * MAX_PROVIDER_ATTEMPTS
  };
}
