import type { SourceIdentity } from './adapters/types';
import { inlineContext, type InlineEditTarget } from './inline-editing';
import { MAX_PROVIDER_ATTEMPTS } from './provider/retry-policy';
import type { PricingSnapshot } from './retention/service';
import {
  estimateTransformationBudget,
  inlineOutputTokenFloor,
  type TransformationBudget,
  type TransformationGuardrails
} from './transformation/service';

export interface InlineReferenceData {
  readOnlyContextBefore: string;
  readOnlyContextAfter: string;
  bounded: boolean;
  contextMode: 'bounded-nearby' | 'complete-chapter';
}

export interface InlineTransformationPlan {
  referenceData: InlineReferenceData;
  initial: TransformationBudget;
  contractRepair: TransformationBudget;
  outputLimitRetry?: TransformationBudget;
}

export function planInlineTransformation(input: {
  target: InlineEditTarget;
  instruction: string;
  model?: string;
  includeUsage?: boolean;
  contextLimit: number;
  maximumOutputTokens?: number;
  guardrails?: TransformationGuardrails;
  sourceId?: SourceIdentity;
}): InlineTransformationPlan {
  const context = inlineContext(input.target);
  if (!context) throw new Error('The inline edit target can no longer be mapped safely.');
  const referenceData = boundedInlineReferenceData(context);
  const common = {
    instruction: input.instruction,
    sourceText: input.target.selectedHtml,
    model: input.model,
    includeUsage: input.includeUsage,
    contextLimit: input.contextLimit,
    maximumOutputTokens: input.maximumOutputTokens,
    guardrails: input.guardrails,
    sourceId: input.sourceId,
    referenceData
  };
  const initial = estimateTransformationBudget({
    ...common,
    minimumOutputTokens: inlineOutputTokenFloor(input.model),
    scope: { kind: 'inline-replacement' }
  });
  const contractRepair = estimateTransformationBudget({
    ...common,
    minimumOutputTokens: initial.reservedOutputTokens,
    scope: { kind: 'inline-replacement', correction: 'contract-violation' }
  });
  const largerOutputTokens = Math.min(
    input.maximumOutputTokens ?? initial.reservedOutputTokens * 2,
    initial.reservedOutputTokens * 2
  );
  const outputLimitRetry = largerOutputTokens > initial.reservedOutputTokens
    ? estimateTransformationBudget({
        ...common,
        minimumOutputTokens: largerOutputTokens,
        scope: { kind: 'inline-replacement' }
      })
    : undefined;
  return { referenceData, initial, contractRepair, outputLimitRetry };
}

export function estimateInlineTransformationCharge(
  plan: InlineTransformationPlan,
  pricing: PricingSnapshot
): { minimum: number; maximum: number } {
  const charge = ({ inputTokens, reservedOutputTokens }: TransformationBudget) => (
    inputTokens * pricing.inputPerMillion + reservedOutputTokens * pricing.outputPerMillion
  ) / 1_000_000;
  const initial = charge(plan.initial);
  const recovery = Math.max(charge(plan.contractRepair), plan.outputLimitRetry ? charge(plan.outputLimitRetry) : 0);
  return {
    minimum: initial,
    maximum: (initial + recovery) * MAX_PROVIDER_ATTEMPTS
  };
}

function boundedInlineReferenceData(context: { beforeHtml: string; afterHtml: string }): InlineReferenceData {
  const maximumCharactersEachSide = 24_000;
  const before = new DOMParser().parseFromString(context.beforeHtml, 'text/html').body.textContent ?? '';
  const after = new DOMParser().parseFromString(context.afterHtml, 'text/html').body.textContent ?? '';
  const bounded = before.length > maximumCharactersEachSide || after.length > maximumCharactersEachSide;
  return {
    readOnlyContextBefore: before.slice(-maximumCharactersEachSide),
    readOnlyContextAfter: after.slice(0, maximumCharactersEachSide),
    bounded,
    contextMode: bounded ? 'bounded-nearby' : 'complete-chapter'
  };
}
