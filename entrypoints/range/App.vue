<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef } from 'vue';
import { browser } from 'wxt/browser';
import type {
  InstructionImprovementTargetContext,
  InstructionImprovementTargetSnapshot,
  RuntimeMessage
} from '../../src/messages';
import { estimateRangeCharge } from '../../src/range/cost';
import { chapterPlanningTokens, continuityPlanningInputBudget, partitionContinuityChapters, type ChapteredWorkSnapshot, type RangeJob } from '../../src/range/service';
import type { InstructionImprovement, ProviderSettings } from '../../src/retention/service';
import { effectiveContextCapacity } from '../../src/provider/context-profile';
import { effectiveMaximumOutputTokens } from '../../src/provider/output-limit';
import { MAX_PROVIDER_ATTEMPTS } from '../../src/provider/retry-policy';
import { planTransformationSections, replanRemainingSectionsSmaller, sectionOutputTokenBudget, sectionRequestFitsCapacity, sectionSourceTokenBudgetForCapacity, transformationContentSegments } from '../../src/range/sectioning';
import type { ChapterVersion, ReadingSelection, SavedChapterResult } from '../../src/storage/story-data';
import { MAX_RETAINED_WORK_BYTES, MAX_STORY_DATA_BYTES, MAX_WORK_SNAPSHOT_BYTES } from '../../src/storage/story-data';
import { tagCount } from '../../src/tag-context';
import {
  DEFAULT_TRANSFORMATION_GUARDRAILS,
  MAX_LENGTH_PERCENT,
  MIN_LENGTH_PERCENT,
  estimateTokens,
  estimateTransformationBudget,
  type DialogueGuardrail,
  type TransformationGuardrails
} from '../../src/transformation/service';
import { TRANSFORMATION_PRESETS, sameGuardrails, transformationInstructionError, transformationInstructionIssue, type UserPreset } from '../../src/presets';
import { chapterWordCountComparison, wordCountDifferenceLabel } from '../../src/word-count';
import {
  INSTRUCTION_IMPROVEMENT_MAX_OUTPUT_TOKENS,
  instructionImprovementMessages
} from '../../src/instruction-improvement';
import { literoticaPageBreaks, withoutLiteroticaPageBreaks } from '../../src/literotica/pagination';

interface WorkspaceState {
  snapshot: ChapteredWorkSnapshot;
  currentChapterId: string;
  sourceTabId: number;
  job?: RangeJob;
  results: SavedChapterResult[];
  versions: ChapterVersion[];
  selections: ReadingSelection[];
  provider?: Omit<ProviderSettings, 'apiKey'>;
  sectionedGenerationAvailable?: boolean;
  storage?: { totalBytes: number; works: Array<{ workId: string; bytes: number }> };
}

const workspace = shallowRef<WorkspaceState>();
const job = shallowRef<RangeJob>();
const userPresets = shallowRef<UserPreset[]>([]);
const startIndex = ref(0);
const endIndex = ref(0);
const instruction = ref('');
const verifyAdherence = ref(true);
const contextBasis = ref<'current-reading' | 'published-source'>('current-reading');
const includeTagContext = ref(false);
const aiChoice = ref(DEFAULT_TRANSFORMATION_GUARDRAILS.length.aiChoice);
const minPercent = ref(DEFAULT_TRANSFORMATION_GUARDRAILS.length.minPercent);
const maxPercent = ref(DEFAULT_TRANSFORMATION_GUARDRAILS.length.maxPercent);
const dialogue = ref<DialogueGuardrail>(DEFAULT_TRANSFORMATION_GUARDRAILS.dialogue);
const strict = ref(DEFAULT_TRANSFORMATION_GUARDRAILS.strict);
const styleFidelity = ref(DEFAULT_TRANSFORMATION_GUARDRAILS.styleFidelity !== false);
const busy = ref(false);
const error = ref('');
const spendingCapUsd = ref<number>();
const unknownPricingAcknowledged = ref(false);
const providerReplanRequired = ref(false);
const now = ref(Date.now());
const instructionImprovement = shallowRef<InstructionImprovement>();
const proposedInstruction = ref('');
const useImprovementTargetContext = ref(false);
const startingImprovement = ref(false);
const chargeConfirmationOpen = ref(false);
const suppressImprovementCharge = ref(false);
const aiChargeConfirmationSuppressed = ref(false);
const replacingInstructionImprovement = ref(false);
const replacingInstructionImprovementUpdatedAt = ref<number>();
const instructionIssue = computed(() => transformationInstructionIssue(instruction.value));
const instructionValidationError = computed(() => instructionIssue.value
  ? transformationInstructionError(instruction.value)
  : undefined);
let clock: ReturnType<typeof setInterval> | undefined;
let proposalTimer: ReturnType<typeof setTimeout> | undefined;

const chapters = computed(() => workspace.value?.snapshot.chapters ?? []);
const workLabel = computed(() => {
  const snapshot = workspace.value?.snapshot;
  if (!snapshot) return '';
  const title = snapshot.workTitle ? ` * ${snapshot.workTitle}` : '';
  const source = snapshot.sourceId === 'literotica'
    ? 'Literotica Series'
    : snapshot.sourceId === 'fanfiction-net'
      ? 'FanFiction.net story'
      : 'AO3 work';
  return `${source} ${snapshot.workId}${title} * ${snapshot.chapters.length} chapters`;
});
const selected = computed(() => chapters.value.slice(startIndex.value, endIndex.value + 1));
const displayedSnapshot = computed(() => job.value?.snapshot ?? workspace.value?.snapshot);
function chapterTagContext(chapter: typeof chapters.value[number]) {
  return chapter.tagContext ?? displayedSnapshot.value?.tagContext;
}
const contextNoun = computed(() => ['fanfiction-net', 'literotica'].includes(workspace.value?.snapshot.sourceId ?? '') ? 'story details' : 'tags');
const availableTagCount = computed(() => selected.value.reduce((total, chapter) => total + tagCount(chapterTagContext(chapter)), 0));
const tagContextSupported = computed(() => displayedSnapshot.value?.tagContext !== undefined
  || displayedSnapshot.value?.chapters.some(({ tagContext }) => tagContext !== undefined));
const tagContextAvailable = computed(() => tagContextSupported.value && availableTagCount.value > 0);
const tagContextTooltip = computed(() => !tagContextSupported.value
  ? `This site does not provide supported ${contextNoun.value} for transformation context.`
  : availableTagCount.value === 0
    ? `No supported ${contextNoun.value} are available for the selected chapters.`
    : workspace.value?.snapshot.sourceId === 'literotica'
      ? `${availableTagCount.value} submission details ${includeTagContext.value ? 'included' : 'available'}. Each selected submission sends only its own Category, Tags, and Language to your AI provider.`
      : `${availableTagCount.value} ${contextNoun.value} ${includeTagContext.value ? 'included' : 'available'}. The work’s ${contextNoun.value} will be sent to your AI provider along with the chapter.`);
const selectionGap = computed(() => selected.value.find(({ availability }) => availability === 'unavailable'));
const historyAvailable = computed(() => {
  const counts = new Map<string, number>();
  for (const version of workspace.value?.versions ?? []) counts.set(version.chapterId, (counts.get(version.chapterId) ?? 0) + 1);
  return [...counts.values()].some((count) => count >= 2);
});
function transformationBase(chapter: typeof chapters.value[number]): string {
  return workspace.value?.results.find((result) => result.chapterId === chapter.chapterId && result.sourceFingerprint === chapter.fingerprint)?.transformedHtml ?? chapter.modelText;
}
function transformationBaseFingerprint(chapter: typeof chapters.value[number]): string {
  const result = workspace.value?.results.find((candidate) =>
    candidate.chapterId === chapter.chapterId && candidate.sourceFingerprint === chapter.fingerprint
  );
  if (!result) return `source:${chapter.fingerprint}`;
  return 'versionId' in result
    ? `version:${result.versionId}`
    : `result:${result.rangeJobId}:${result.createdAt}`;
}
const existingCount = computed(() => {
  const ids = new Set(selected.value.map(({ chapterId }) => chapterId));
  return workspace.value?.results.filter(({ chapterId }) => ids.has(chapterId)).length ?? 0;
});
const branchCount = computed(() => selected.value.filter((chapter) => {
  const versions = workspace.value?.versions?.filter(({ chapterId }) => chapterId === chapter.chapterId) ?? [];
  if (!versions.length) return false;
  const base = workspace.value?.results?.find(({ chapterId, sourceFingerprint }) => chapterId === chapter.chapterId && sourceFingerprint === chapter.fingerprint) as { versionId?: string } | undefined;
  return !base?.versionId || versions.some(({ parentVersionId }) => parentVersionId === base.versionId);
}).length);
const chapterWordCountRows = computed(() => chapters.value.map((chapter) => {
  const retained = workspace.value?.results.find((result) => result.chapterId === chapter.chapterId);
  const fresh = retained?.sourceFingerprint === chapter.fingerprint ? retained : undefined;
  const rangeStatus = job.value?.chapterStates[chapter.chapterId]?.status;
  const activeStatus = rangeStatus && !['source', 'transformed'].includes(rangeStatus) ? rangeStatus : undefined;
  const status = chapter.availability === 'unavailable'
    ? 'unavailable'
    : activeStatus
      ?? (retained && !fresh
      ? 'stale'
      : rangeStatus === 'transformed' || fresh
        ? 'transformed'
        : 'source');
  return {
    chapter,
    retained,
    comparison: chapterWordCountComparison(chapter.sourceText, fresh?.transformedHtml, workspace.value?.snapshot.sourceId),
    status
  };
}));
const guardrails = computed<TransformationGuardrails>(() => ({
  length: { aiChoice: aiChoice.value, minPercent: minPercent.value, maxPercent: maxPercent.value },
  dialogue: dialogue.value,
  strict: strict.value,
  styleFidelity: styleFidelity.value
}));
const improvementTargetContext = computed<InstructionImprovementTargetContext>(() => ({
  targets: selected.value.map((chapter) => ({
    chapterId: chapter.chapterId,
    ordinal: chapter.ordinal,
    title: chapter.title,
    baseText: workspace.value?.snapshot.sourceId === 'literotica'
      ? withoutLiteroticaPageBreaks(transformationBase(chapter))
      : transformationBase(chapter),
    baseFingerprint: transformationBaseFingerprint(chapter)
  }))
}));
const currentImprovementTargetSnapshot = computed<InstructionImprovementTargetSnapshot | undefined>(() =>
  instructionImprovement.value?.snapshot.targetContext
    ? {
        targets: improvementTargetContext.value.targets.map(({ chapterId, baseFingerprint }) => ({
          chapterId,
          baseFingerprint
        }))
      }
    : undefined);
const improvementActive = computed(() => instructionImprovement.value?.status === 'active');
const improvementInstructionStale = computed(() => Boolean(instructionImprovement.value)
  && instruction.value.trim() !== instructionImprovement.value!.snapshot.instruction);
const improvementGuardrailsChanged = computed(() => Boolean(instructionImprovement.value)
  && !sameGuardrails(guardrails.value, instructionImprovement.value!.snapshot.guardrails));
const improvementTargetChanged = computed(() => Boolean(instructionImprovement.value)
  && !sameImprovementTargetSnapshot(
    instructionImprovement.value!.snapshot.targetContext,
    currentImprovementTargetSnapshot.value
  ));
const improvementInapplicable = computed(() => improvementGuardrailsChanged.value || improvementTargetChanged.value);
const improvementMessages = computed(() => instructionImprovementMessages(
  instruction.value.trim(),
  guardrails.value,
  useImprovementTargetContext.value
    ? {
        targets: improvementTargetContext.value.targets.map(({ chapterId, ordinal, title, baseText }) => ({
          chapterId,
          ordinal,
          title,
          baseText
        }))
      }
    : undefined
));
const contextCapacity = computed(() => workspace.value?.provider
  ? effectiveContextCapacity(workspace.value.provider.contextProfile, workspace.value.provider.contextLimit)
  : 0);
const providerMaximumOutputTokens = computed(() => workspace.value?.provider
  ? effectiveMaximumOutputTokens(workspace.value.provider)
  : undefined);
const providerOutputLimitDisclosure = computed(() => {
  const provider = workspace.value?.provider;
  const maximum = providerMaximumOutputTokens.value;
  if (!provider || maximum === undefined || provider.maxOutputTokens === undefined || maximum >= provider.maxOutputTokens) return undefined;
  return `Effective route limit: ${maximum.toLocaleString()} output tokens (provider catalog: ${provider.maxOutputTokens.toLocaleString()}). Longer chapters use sectioned generation.`;
});
const improvementInputTokens = computed(() => estimateTokens(JSON.stringify(improvementMessages.value)) + 256);
const improvementOutputTokens = computed(() => Math.min(
  INSTRUCTION_IMPROVEMENT_MAX_OUTPUT_TOKENS,
  providerMaximumOutputTokens.value ?? INSTRUCTION_IMPROVEMENT_MAX_OUTPUT_TOKENS
));
const improvementFits = computed(() => Boolean(workspace.value?.provider)
  && Math.ceil((improvementInputTokens.value + improvementOutputTokens.value) * 1.1) <= contextCapacity.value);
const improvementMaximumCost = computed(() => {
  const pricing = workspace.value?.provider?.pricing;
  if (!pricing) return undefined;
  return (improvementInputTokens.value * pricing.inputPerMillion
    + improvementOutputTokens.value * pricing.outputPerMillion) / 1_000_000;
});
const budgets = computed(() => {
  const provider = workspace.value?.provider;
  if (!provider) return [];
  return selected.value.map((chapter) => estimateTransformationBudget({
    instruction: instruction.value,
    sourceText: transformationBase(chapter),
    model: provider.model,
    contextLimit: contextCapacity.value,
    maximumOutputTokens: providerMaximumOutputTokens.value,
    guardrails: guardrails.value,
    tagContext: includeTagContext.value ? chapterTagContext(chapter) : undefined,
    sourceId: workspace.value?.snapshot.sourceId
  }));
});
const sectionPlans = computed(() => selected.value.map((chapter, index) => {
  const base = transformationBase(chapter);
  if (budgets.value[index]?.fits && (workspace.value?.snapshot.sourceId !== 'literotica' || literoticaPageBreaks(base).length === 0)) return undefined;
  const maximumOutputTokens = providerMaximumOutputTokens.value;
  if (!workspace.value?.sectionedGenerationAvailable || maximumOutputTokens === undefined) return undefined;
  try {
    const variableTokens = estimateTokens(instruction.value + JSON.stringify(includeTagContext.value ? chapterTagContext(chapter) : undefined));
    const plan = planTransformationSections({
      segments: transformationContentSegments(base, base === chapter.modelText ? chapter.segments : undefined),
      maximumSourceTokens: sectionSourceTokenBudgetForCapacity(maximumOutputTokens, guardrails.value.length, contextCapacity.value, variableTokens),
      literoticaPagination: workspace.value?.snapshot.sourceId === 'literotica'
    });
    return plan.sections.every((section) => sectionRequestFitsCapacity(
      section,
      sectionOutputTokenBudget(section.sourceTokens, guardrails.value.length, maximumOutputTokens),
      contextCapacity.value,
      variableTokens
    )) ? plan : undefined;
  } catch { return undefined; }
}));
const sectionCount = computed(() => sectionPlans.value.reduce((total, plan) => total + (plan?.sections.length ?? 0), 0));
const sourceTokens = computed(() => selected.value.reduce((total, chapter) => total + Math.ceil(transformationBase(chapter).length / 4), 0));
const chapterOutputReserves = computed(() => budgets.value.map((budget, index) => {
  const plan = sectionPlans.value[index];
  const maximum = providerMaximumOutputTokens.value;
  if (!plan || maximum === undefined) return budget.reservedOutputTokens;
  return plan.sections.reduce((sum, section) => sum + sectionOutputTokenBudget(section.sourceTokens, guardrails.value.length, maximum), 0);
}));
const reservedOutput = computed(() => chapterOutputReserves.value.reduce((total, tokens) => total + tokens, 0));
const planningPartitions = computed(() => {
  const snapshot = workspace.value?.snapshot;
  const provider = workspace.value?.provider;
  if (!snapshot || !provider || selected.value.length <= 1 || selectionGap.value) return 0;
  const planningBudget = continuityPlanningInputBudget(contextCapacity.value);
  return partitionContinuityChapters(snapshot, chapters.value[startIndex.value]!.chapterId, chapters.value[endIndex.value]!.chapterId, planningBudget).length;
});
const planningCalls = computed(() => planningPartitions.value <= 1 ? planningPartitions.value : planningPartitions.value + 1);
const planningOversized = computed(() => {
  const provider = workspace.value?.provider;
  if (!provider || selected.value.length <= 1 || selectionGap.value) return false;
  if (workspace.value?.sectionedGenerationAvailable) return false;
  const budget = continuityPlanningInputBudget(contextCapacity.value);
  return chapters.value.slice(0, endIndex.value + 1).some((chapter) => chapterPlanningTokens(chapter) > budget);
});
const guaranteedCalls = computed(() => budgets.value.reduce((total, budget, index) => {
  const sections = sectionPlans.value[index]?.sections.length;
  return total + (sections ? 1 + sections + 1 + (verifyAdherence.value ? sections : 0) : (verifyAdherence.value ? 2 : 1));
}, planningCalls.value));
const possibleCalls = computed(() => guaranteedCalls.value + budgets.value.reduce((total, _budget, index) => {
  const sections = sectionPlans.value[index]?.sections.length;
  return total + (sections ? sections + Math.max(0, sections - 1) * 2 + (verifyAdherence.value ? sections : 0) : (verifyAdherence.value ? 1 : 0));
}, 0));
const chargeRange = computed(() => {
  const pricing = workspace.value?.provider?.pricing;
  if (!pricing) return undefined;
  return estimateRangeCharge({
    budgets: budgets.value,
    sectionPlans: sectionPlans.value,
    chapterOutputReserves: chapterOutputReserves.value,
    sourceTokens: sourceTokens.value,
    planningPartitions: planningPartitions.value,
    verifyAdherence: verifyAdherence.value,
    maximumOutputTokens: providerMaximumOutputTokens.value,
    pricing
  });
});
const maximumCharge = computed(() => chargeRange.value?.maximum);
const snapshotBytes = computed(() => {
  const snapshot = workspace.value?.snapshot;
  if (!snapshot) return 0;
  const retainedSnapshot = includeTagContext.value
    ? snapshot
    : {
        workId: snapshot.workId,
        workTitle: snapshot.workTitle,
        acquiredAt: snapshot.acquiredAt,
        chapters: snapshot.chapters.map((chapter) => ({ ...chapter, tagContext: undefined }))
      };
  return new TextEncoder().encode(JSON.stringify(retainedSnapshot)).byteLength;
});
const estimatedStorageBytes = computed(() => budgets.value.reduce((total, _budget, index) => {
  const output = chapterOutputReserves.value[index] ?? 0;
  return total + output * 4 * (sectionPlans.value[index] ? 3 : 1) + (sectionPlans.value[index] ? 44_096 : 4_096);
}, 0));
const storageBlocked = computed(() => {
  const storage = workspace.value?.storage;
  if (!storage) return snapshotBytes.value > MAX_WORK_SNAPSHOT_BYTES;
  const currentWorkBytes = storage.works.find(({ workId }) => workId === workspace.value?.snapshot.workId)?.bytes ?? 0;
  return snapshotBytes.value > MAX_WORK_SNAPSHOT_BYTES
    || currentWorkBytes + snapshotBytes.value + estimatedStorageBytes.value > MAX_RETAINED_WORK_BYTES
    || storage.totalBytes + snapshotBytes.value + estimatedStorageBytes.value > MAX_STORY_DATA_BYTES;
});
const blocked = computed(() => budgets.value.some((budget, index) => ((!budget.fits || (workspace.value?.snapshot.sourceId === 'literotica' && literoticaPageBreaks(transformationBase(selected.value[index]!)).length > 0)) && !sectionPlans.value[index]) || (
  budget.fits && verifyAdherence.value
  && Math.ceil((budget.inputTokens + budget.reservedOutputTokens * 2 + 20_000) * 1.1) > contextCapacity.value
)));
const active = computed(() => job.value && ['preparing', 'planning', 'active'].includes(job.value.status));
const frozen = computed(() => Boolean(job.value && !['completed', 'cancelled'].includes(job.value.status)));
const needsReview = computed(() => {
  if (!job.value) return undefined;
  return chapters.value.map((chapter) => ({ chapter, state: job.value!.chapterStates[chapter.chapterId] }))
    .find((entry) => entry.state?.status === 'needs-review') as { chapter: typeof chapters.value[number]; state: Extract<RangeJob['chapterStates'][string], { status: 'needs-review' }> } | undefined;
});
const outputLimitFailure = computed(() => Object.values(job.value?.chapterStates ?? {})
  .some((state) => state.status === 'failed' && (
    state.failureKind === 'provider-output-limit'
    || state.error.includes('Retry with smaller sections')
  )));
const reviewRetryLabel = computed(() => {
  if (!needsReview.value || !job.value) return 'Retry chapter';
  const sectioned = job.value.sectionedChapters?.[needsReview.value.chapter.chapterId];
  const keepCount = Math.max(0, (needsReview.value.state.retryFromSection ?? 1) - 1);
  const count = Math.max(0, (sectioned?.checkpoints.length ?? 0) - keepCount);
  return count ? `Retry affected section (discard ${count} dependent checkpoint${count === 1 ? '' : 's'})` : 'Retry affected section';
});
const reviewRetryDisclosure = computed(() => {
  if (!needsReview.value || !job.value) return '';
  const sectioned = job.value.sectionedChapters?.[needsReview.value.chapter.chapterId];
  if (!sectioned) return 'Retrying regenerates the chapter; review the preflight maximum before continuing.';
  const start = Math.max(0, (needsReview.value.state.retryFromSection ?? 1) - 1);
  const remaining = sectioned.sections.slice(start);
  const dependent = Math.max(0, sectioned.checkpoints.length - start);
  const calls = remaining.length + 1 + (job.value.verifyAdherence ? remaining.length * 2 : 0) + Math.max(0, remaining.length - 1) * 2;
  const pricing = workspace.value?.provider?.pricing;
  const maximum = providerMaximumOutputTokens.value;
  if (!pricing || maximum === undefined) return `Retrying discards ${dependent} dependent checkpoint${dependent === 1 ? '' : 's'} and may make up to ${calls} provider calls; cost is unknown.`;
  const output = remaining.reduce((total, section) => total + Math.min(
    maximum,
    section.outputTokenBudget ?? sectionOutputTokenBudget(section.sourceTokens, guardrails.value.length, maximum)
  ), 0);
  const input = remaining.reduce((total, section) => total + section.sourceTokens + 10_000, 0) + output * 2;
  const charge = (input * pricing.inputPerMillion + (output * 2 + calls * Math.min(2_048, maximum)) * pricing.outputPerMillion) / 1_000_000;
  return `Retrying discards ${dependent} dependent checkpoint${dependent === 1 ? '' : 's'} and may make up to ${calls} provider calls · maximum additional estimated charge ${formatUsd(charge)}.`;
});
const reviewPreviewHtml = computed(() => {
  if (!needsReview.value || !job.value) return '';
  const section = job.value.sectionedChapters?.[needsReview.value.chapter.chapterId]?.checkpoints[(needsReview.value.state.retryFromSection ?? 1) - 1]?.html;
  if (!section) return needsReview.value.state.candidateHtml;
  const location = needsReview.value.state.candidateHtml.indexOf(section);
  return location < 0 ? needsReview.value.state.candidateHtml : needsReview.value.state.candidateHtml.slice(location);
});
const smallerSectionDisclosure = computed(() => {
  if (!outputLimitFailure.value || !job.value) return '';
  const entry = Object.entries(job.value.sectionedChapters ?? {}).find(([chapterId]) => job.value?.chapterStates[chapterId]?.status === 'failed');
  if (!entry) return '';
  try {
    const replanned = replanRemainingSectionsSmaller(entry[1].sections, entry[1].checkpoints.length);
    return `The retry keeps ${entry[1].checkpoints.length} completed checkpoints and replans ${replanned.length - entry[1].checkpoints.length} smaller sections. Review the updated maximum charge above.`;
  } catch { return 'The remaining passage will be checked for smaller safe sections before another provider call.'; }
});
const progress = computed(() => {
  if (!job.value) return '';
  const states = Object.values(job.value.chapterStates);
  const complete = states.filter(({ status }) => status === 'transformed').length;
  const skipped = states.filter(({ status }) => status === 'skipped').length;
  const failed = states.filter(({ status }) => status === 'failed').length;
  const remaining = selected.value.length - complete - skipped;
  const current = chapters.value.find(({ chapterId }) => job.value?.chapterStates[chapterId]?.status === 'generating');
  const phase = ({
    'preparing-snapshot': 'Preparing snapshot', 'planning-context': 'Planning context', transforming: 'Transforming',
    'replanning-sections': 'Provider limit reached—replanning smaller sections',
    'retrying-duplicate-section': 'Repeated section rejected—retrying',
    reviewing: 'Reviewing', repairing: 'Repairing', saving: 'Saving'
  })[job.value.phase];
  const elapsed = Math.max(0, Math.floor((now.value - Date.parse(job.value.createdAt)) / 1000));
  const cap = job.value.spendingCapUsd;
  const spent = job.value.accumulatedChargeUsd ?? 0;
  return `${phase}${current ? ` chapter ${current.ordinal}/${chapters.value.length}` : ''}${job.value.currentSection ? ` · section ${job.value.currentSection.ordinal}/${job.value.currentSection.total}` : ''} · ${complete} transformed · ${skipped} skipped · ${failed} failed · ${remaining} remaining · ${job.value.receivedCharacters ?? 0} received characters · ${elapsed}s · ${formatUsd(spent)} spent${cap === undefined ? '' : ` · ${formatUsd(Math.max(0, cap - spent))} cap remaining`}`;
});

onMounted(async () => {
  const [state, presets, preferences] = await Promise.all([
    browser.runtime.sendMessage({ type: 'get-range-workspace-state' }) as Promise<WorkspaceState | undefined>,
    browser.runtime.sendMessage({ type: 'list-user-presets' }) as Promise<UserPreset[] | undefined>,
    browser.runtime.sendMessage({ type: 'get-preferences' }) as Promise<{ aiChargeConfirmationSuppressed?: boolean } | undefined>
  ]);
  if (!state) { error.value = 'No multi-chapter range is prepared. Open this workspace from a supported story.'; return; }
  workspace.value = state;
  job.value = state.job;
  userPresets.value = presets ?? [];
  aiChargeConfirmationSuppressed.value = preferences?.aiChargeConfirmationSuppressed === true;
  const current = Math.max(0, state.snapshot.chapters.findIndex(({ chapterId }) => chapterId === state.currentChapterId));
  startIndex.value = state.job ? Math.max(0, state.snapshot.chapters.findIndex(({ chapterId }) => chapterId === state.job?.startChapterId)) : current;
  endIndex.value = state.job ? Math.max(0, state.snapshot.chapters.findIndex(({ chapterId }) => chapterId === state.job?.endChapterId)) : current;
  if (state.job) {
    includeTagContext.value = state.job.includeTagContext === true || Boolean(state.job.tagContext);
    instruction.value = state.job.instruction;
    verifyAdherence.value = state.job.verifyAdherence;
    contextBasis.value = state.job.contextBasis;
    const retained = state.job.guardrails ?? DEFAULT_TRANSFORMATION_GUARDRAILS;
    aiChoice.value = retained.length.aiChoice; minPercent.value = retained.length.minPercent; maxPercent.value = retained.length.maxPercent;
    dialogue.value = retained.dialogue; strict.value = retained.strict; styleFidelity.value = retained.styleFidelity !== false;
    spendingCapUsd.value = resumableSpendingCap(state.job);
  } else if (state.provider?.pricing) spendingCapUsd.value = maximumCharge.value === undefined ? 0 : maximumCharge.value * 1.05;
  await refreshInstructionImprovement();
  browser.runtime.onMessage.addListener(onMessage);
  clock = setInterval(() => {
    now.value = Date.now();
    void refreshInstructionImprovement();
  }, 1_000);
});

onUnmounted(() => {
  browser.runtime.onMessage.removeListener(onMessage);
  if (clock) clearInterval(clock);
  if (proposalTimer) clearTimeout(proposalTimer);
});

function onMessage(message: RuntimeMessage): Promise<void> | undefined {
  if (message.type !== 'range-job-updated' || message.job.workId !== workspace.value?.snapshot.workId) return undefined;
  return handleRangeJobUpdated(message);
}

async function handleRangeJobUpdated(message: Extract<RuntimeMessage, { type: 'range-job-updated' }>): Promise<void> {
  const missingCheckpoint = Object.values(message.job.chapterStates).some((state) =>
    state.status === 'transformed'
    && !workspace.value?.results.some((result) => 'versionId' in result && result.versionId === state.resultId)
  );
  job.value = message.job;
  if (message.job.pauseReason === 'spending-cap') spendingCapUsd.value = resumableSpendingCap(message.job);
  if (!missingCheckpoint || !workspace.value) return;
  const refreshed = await browser.runtime.sendMessage({ type: 'get-range-workspace-state' }) as WorkspaceState | undefined;
  if (refreshed?.snapshot.workId !== workspace.value.snapshot.workId) return;
  workspace.value = {
    ...workspace.value,
    results: refreshed.results,
    versions: refreshed.versions,
    selections: refreshed.selections
  };
}

function resumableSpendingCap(job: RangeJob): number | undefined {
  let cap = Math.max(job.spendingCapUsd ?? 0, job.requiredSpendingCapUsd ?? 0);
  if (job.pauseReason === 'spending-cap' && job.requiredSpendingCapUsd === undefined) {
    cap += maximumCharge.value && maximumCharge.value > 0
      ? maximumCharge.value
      : Math.max(0.01, cap * 0.1);
  }
  return cap ? Math.ceil(cap * 1_000_000) / 1_000_000 : job.spendingCapUsd;
}

function keepRangeOrdered(changed: 'start' | 'end'): void {
  if (startIndex.value <= endIndex.value) return;
  if (changed === 'start') endIndex.value = startIndex.value;
  else startIndex.value = endIndex.value;
}

function applyPreset(event: Event): void {
  const value = (event.target as HTMLSelectElement).value;
  const preset = value.startsWith('user:')
    ? userPresets.value.find(({ id }) => id === value.slice(5))
    : TRANSFORMATION_PRESETS.find(({ id }) => id === value.replace(/^builtin:/u, ''));
  if (!preset) return;
  instruction.value = preset.instruction;
  aiChoice.value = preset.guardrails.length.aiChoice;
  minPercent.value = preset.guardrails.length.minPercent;
  maxPercent.value = preset.guardrails.length.maxPercent;
  dialogue.value = preset.guardrails.dialogue;
  strict.value = preset.guardrails.strict;
  styleFidelity.value = preset.guardrails.styleFidelity !== false;
}

function setInstructionImprovement(next: InstructionImprovement | undefined): void {
  const changed = next?.updatedAt !== instructionImprovement.value?.updatedAt
    || next?.status !== instructionImprovement.value?.status;
  instructionImprovement.value = next;
  if (changed && next?.status === 'completed') proposedInstruction.value = next.proposedInstruction ?? '';
}

async function refreshInstructionImprovement(): Promise<void> {
  const workId = workspace.value?.snapshot.workId;
  if (!workId) return;
  const retained = await browser.runtime.sendMessage({
    type: 'get-instruction-improvement',
    workId,
    scopeId: 'range'
  }) as InstructionImprovement | undefined;
  setInstructionImprovement(retained);
}

async function requestInstructionImprovement(): Promise<void> {
  if (!instruction.value.trim() || improvementActive.value || startingImprovement.value || !improvementFits.value) return;
  replacingInstructionImprovement.value = instructionImprovement.value?.status === 'completed';
  replacingInstructionImprovementUpdatedAt.value = replacingInstructionImprovement.value
    ? instructionImprovement.value?.updatedAt
    : undefined;
  if (replacingInstructionImprovement.value
    && !globalThis.confirm('Replace the existing unapplied Range improved instruction with a new charged request?')) {
    replacingInstructionImprovement.value = false;
    replacingInstructionImprovementUpdatedAt.value = undefined;
    return;
  }
  if (aiChargeConfirmationSuppressed.value) {
    await startInstructionImprovement();
    return;
  }
  suppressImprovementCharge.value = false;
  chargeConfirmationOpen.value = true;
}

async function confirmInstructionImprovement(): Promise<void> {
  if (suppressImprovementCharge.value) {
    await browser.runtime.sendMessage({ type: 'set-ai-charge-confirmation-suppressed', suppressed: true });
    aiChargeConfirmationSuppressed.value = true;
  }
  chargeConfirmationOpen.value = false;
  await startInstructionImprovement();
}

function cancelInstructionImprovementConfirmation(): void {
  chargeConfirmationOpen.value = false;
  replacingInstructionImprovement.value = false;
  replacingInstructionImprovementUpdatedAt.value = undefined;
}

async function startInstructionImprovement(): Promise<void> {
  const workId = workspace.value?.snapshot.workId;
  if (!workId || startingImprovement.value) return;
  error.value = '';
  startingImprovement.value = true;
  const targetContext = useImprovementTargetContext.value ? improvementTargetContext.value : undefined;
  try {
    const result = await browser.runtime.sendMessage({
      type: 'start-instruction-improvement',
      workId,
      scopeId: 'range',
      instruction: instruction.value.trim(),
      guardrails: guardrails.value,
      ...(targetContext ? { targetContext } : {}),
      replaceExisting: replacingInstructionImprovement.value,
      ...(replacingInstructionImprovement.value
        ? { expectedExistingUpdatedAt: replacingInstructionImprovementUpdatedAt.value }
        : {})
    }) as { ok: boolean; error?: string; improvement?: InstructionImprovement } | undefined;
    if (!result?.ok || !result.improvement) {
      error.value = result?.error ?? 'Instruction improvement could not start.';
      return;
    }
    setInstructionImprovement(result.improvement);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'CanonShifter could not contact the background process.';
  } finally {
    useImprovementTargetContext.value = false;
    startingImprovement.value = false;
    replacingInstructionImprovement.value = false;
    replacingInstructionImprovementUpdatedAt.value = undefined;
  }
}

function scheduleProposalPersistence(): void {
  if (proposalTimer) clearTimeout(proposalTimer);
  proposalTimer = setTimeout(() => { void persistEditedProposal(); }, 300);
}

async function persistEditedProposal(): Promise<void> {
  if (proposalTimer) clearTimeout(proposalTimer);
  proposalTimer = undefined;
  const retained = instructionImprovement.value;
  const workId = workspace.value?.snapshot.workId;
  if (!workId || retained?.status !== 'completed' || !proposedInstruction.value.trim()) return;
  try {
    instructionImprovement.value = await browser.runtime.sendMessage({
      type: 'update-instruction-improvement',
      workId,
      scopeId: 'range',
      proposedInstruction: proposedInstruction.value,
      expectedUpdatedAt: retained.updatedAt
    }) as InstructionImprovement;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'The edited improved instruction could not be retained.';
  }
}

async function applyInstructionImprovement(): Promise<void> {
  const workId = workspace.value?.snapshot.workId;
  if (!workId || improvementInapplicable.value || !proposedInstruction.value.trim()) return;
  const stale = improvementInstructionStale.value;
  if (stale && !globalThis.confirm(
    'The Range instruction changed after this proposal started. Replace the newer instruction with this proposal?'
  )) return;
  if (proposalTimer) await persistEditedProposal();
  const retained = instructionImprovement.value;
  if (retained?.status !== 'completed') return;
  const nextInstruction = proposedInstruction.value.trim();
  const result = await browser.runtime.sendMessage({
    type: 'apply-instruction-improvement',
    workId,
    scopeId: 'range',
    proposedInstruction: nextInstruction,
    expectedProposalUpdatedAt: retained.updatedAt,
    expectedCurrentInstruction: instruction.value,
    expectedCurrentGuardrails: guardrails.value,
    expectedCurrentTargetContext: currentImprovementTargetSnapshot.value,
    staleConfirmed: stale
  }) as { ok: boolean; error?: string } | undefined;
  if (!result?.ok) {
    error.value = result?.error ?? 'The improved instruction could not be applied.';
    return;
  }
  instruction.value = nextInstruction;
  setInstructionImprovement(undefined);
  proposedInstruction.value = '';
}

async function discardInstructionImprovement(): Promise<void> {
  const workId = workspace.value?.snapshot.workId;
  if (!workId || improvementActive.value) return;
  if (proposalTimer) clearTimeout(proposalTimer);
  proposalTimer = undefined;
  await browser.runtime.sendMessage({
    type: 'discard-instruction-improvement',
    workId,
    scopeId: 'range'
  });
  setInstructionImprovement(undefined);
  proposedInstruction.value = '';
}

function sameImprovementTargetSnapshot(
  left: InstructionImprovementTargetSnapshot | undefined,
  right: InstructionImprovementTargetSnapshot | undefined
): boolean {
  if (!left || !right) return left === right;
  return left.targets.length === right.targets.length
    && left.targets.every((target, index) => {
      const other = right.targets[index];
      return target.chapterId === other?.chapterId && target.baseFingerprint === other.baseFingerprint;
    });
}

async function start(): Promise<void> {
  if (!workspace.value || active.value) return;
  if (instructionIssue.value) {
    error.value = transformationInstructionError(instruction.value) ?? 'Enter a transformation instruction first.';
    return;
  }
  busy.value = true;
  error.value = '';
  try {
    if (selectionGap.value) throw new Error('The selected range crosses an unavailable Literotica submission. Choose chapters on only one side of the gap.');
    const startChapterId = chapters.value[startIndex.value]!.chapterId;
    const endChapterId = chapters.value[endIndex.value]!.chapterId;
    const snapshot = await acquireFreshSnapshot();
    if (tagCount(snapshot.tagContext) === 0 && !snapshot.chapters.some(({ tagContext }) => tagCount(tagContext) > 0)) includeTagContext.value = false;
    if (!snapshot.chapters.some(({ chapterId }) => chapterId === startChapterId)
      || !snapshot.chapters.some(({ chapterId }) => chapterId === endChapterId)) {
      throw new Error('The selected chapter range changed. Review the fresh chapter list and try again.');
    }
    const response = await browser.runtime.sendMessage({
      type: 'start-range-job', snapshot,
      startChapterId,
      endChapterId,
      instruction: instruction.value.trim(), guardrails: guardrails.value,
      verifyAdherence: verifyAdherence.value, contextBasis: contextBasis.value,
      includeTagContext: includeTagContext.value,
      spendingCapUsd: workspace.value.provider?.pricing ? spendingCapUsd.value : undefined,
      unknownPricingAcknowledged: workspace.value.provider?.pricing ? undefined : unknownPricingAcknowledged.value
    }) as { ok: boolean; error?: string; job?: RangeJob };
    if (!response?.ok || !response.job) throw new Error(response?.error ?? 'The range job did not start.');
    job.value = response.job;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'The range job did not start.';
  } finally { busy.value = false; }
}

async function openVersionHistory(): Promise<void> {
  if (!workspace.value || !historyAvailable.value) return;
  await browser.runtime.sendMessage({
    type: 'open-version-history', workId: workspace.value.snapshot.workId, workTitle: workspace.value.snapshot.workTitle,
    chapters: workspace.value.snapshot.chapters.map(({ chapterId, ordinal, title, fingerprint }) => ({ chapterId, ordinal, title, fingerprint })),
    currentChapterId: workspace.value.currentChapterId, sourceTabId: workspace.value.sourceTabId
  });
}

async function openExportWorkspace(): Promise<void> {
  if (!workspace.value) return;
  await browser.runtime.sendMessage({
    type: 'open-export-workspace', workId: workspace.value.snapshot.workId,
    currentChapterId: workspace.value.currentChapterId, sourceTabId: workspace.value.sourceTabId
  });
}

async function cancel(): Promise<void> {
  if (!workspace.value || !confirm('Cancel remaining chapters? Completed chapter results will be kept.')) return;
  await browser.runtime.sendMessage({ type: 'cancel-range-job', workId: workspace.value.snapshot.workId });
  job.value = undefined;
}

async function resume(): Promise<void> {
  if (!workspace.value) return;
  busy.value = true;
  error.value = '';
  try {
    const snapshot = await acquireFreshSnapshot();
    const response = await browser.runtime.sendMessage({
      type: 'resume-range-job', workId: workspace.value.snapshot.workId, snapshot,
      spendingCapUsd: workspace.value.provider?.pricing ? spendingCapUsd.value : undefined,
      unknownPricingAcknowledged: workspace.value.provider?.pricing ? undefined : unknownPricingAcknowledged.value,
      replanForProviderLimit: providerReplanRequired.value || undefined
    }) as { ok: boolean; error?: string; job?: RangeJob; requiresProviderReplan?: boolean };
    if (response.requiresProviderReplan) providerReplanRequired.value = true;
    if (!response.ok || !response.job) throw new Error(response.error ?? 'The range job could not resume.');
    job.value = response.job;
  } catch (cause) { error.value = cause instanceof Error ? cause.message : 'The range job could not resume.'; }
  finally { busy.value = false; }
}

async function acquireFreshSnapshot(): Promise<ChapteredWorkSnapshot> {
  if (!workspace.value) throw new Error('No supported work is attached to this workspace.');
  const prepared = await browser.runtime.sendMessage({
    type: 'acquire-range-snapshot',
    workId: workspace.value.snapshot.workId
  }) as {
    ok: boolean;
    snapshot?: ChapteredWorkSnapshot;
    currentChapterId?: string;
    sourceTabId?: number;
    error?: string;
  } | undefined;
  if (!prepared?.ok || !prepared.snapshot || prepared.snapshot.workId !== workspace.value.snapshot.workId) {
    throw new Error(prepared?.error ?? 'Reopen this supported story, then retry. CanonShifter kept the Range job and completed checkpoints.');
  }
  workspace.value = {
    ...workspace.value,
    snapshot: prepared.snapshot,
    currentChapterId: prepared.currentChapterId ?? workspace.value.currentChapterId,
    sourceTabId: prepared.sourceTabId ?? workspace.value.sourceTabId
  };
  return prepared.snapshot;
}

async function resolveReview(action: 'accept' | 'retry' | 'skip' | 'cancel'): Promise<void> {
  if (!workspace.value || !needsReview.value) return;
  if ((action === 'accept' || action === 'skip' || action === 'cancel') && !confirm({ accept: 'Accept this candidate despite the listed adherence violations?', skip: 'Discard this candidate, keep source, and continue?', cancel: 'Cancel remaining chapters and keep completed results?', retry: '' }[action])) return;
  const response = await browser.runtime.sendMessage({
    type: 'resolve-range-review', workId: workspace.value.snapshot.workId,
    chapterId: needsReview.value.chapter.chapterId, action
  }) as { ok: boolean; error?: string; job?: RangeJob };
  if (!response.ok) error.value = response.error ?? 'The review decision could not be applied.';
  else job.value = response.job;
}

async function deleteChapterResult(chapterId: string): Promise<void> {
  if (!workspace.value || !confirm('Delete this transformed chapter and restore its source text?')) return;
  await browser.runtime.sendMessage({ type: 'delete-chapter-results', workId: workspace.value.snapshot.workId, chapterIds: [chapterId] });
  workspace.value = { ...workspace.value, results: workspace.value.results.filter((result) => result.chapterId !== chapterId) };
}

async function deleteSelectedResults(): Promise<void> {
  if (!workspace.value) return;
  const retained = new Set(workspace.value.results.map(({ chapterId }) => chapterId));
  const chapterIds = selected.value.map(({ chapterId }) => chapterId).filter((chapterId) => retained.has(chapterId));
  if (!chapterIds.length || !confirm(`Delete ${chapterIds.length} transformed chapter result${chapterIds.length === 1 ? '' : 's'} in the selected range?`)) return;
  await browser.runtime.sendMessage({ type: 'delete-chapter-results', workId: workspace.value.snapshot.workId, chapterIds });
  workspace.value = { ...workspace.value, results: workspace.value.results.filter((result) => !chapterIds.includes(result.chapterId)) };
}

function formatUsd(value: number): string { return value < .01 ? `$${value.toFixed(6)}` : `$${value.toFixed(2)}`; }
function formatBytes(value: number): string { return value < 1024 * 1024 ? `${(value / 1024).toFixed(1)} KiB` : `${(value / (1024 * 1024)).toFixed(2)} MiB`; }
function formatChapterStatus(value: string): string {
  const label = value.replaceAll('-', ' ');
  return label.charAt(0).toUpperCase() + label.slice(1);
}
</script>

<template>
  <main>
    <header><div><h1>Transform multiple chapters</h1><p v-if="workspace">{{ workLabel }}</p></div><span><a href="/popup.html">Quick controls</a> <button v-if="workspace" @click="openExportWorkspace">Export…</button> <button :disabled="!historyAvailable" @click="openVersionHistory">Version history…</button></span></header>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <template v-if="workspace">
      <section aria-labelledby="range-heading">
        <h2 id="range-heading">Chapter range</h2>
        <div class="selects">
          <label>From chapter<select v-model.number="startIndex" :disabled="frozen" @change="keepRangeOrdered('start')"><option v-for="(chapter, index) in chapters" :key="chapter.chapterId" :value="index" :disabled="chapter.availability === 'unavailable'">{{ chapter.ordinal }}. {{ chapter.title }}{{ chapter.availability === 'unavailable' ? ' — Unavailable' : '' }}</option></select></label>
          <label>Through chapter<select v-model.number="endIndex" :disabled="frozen" @change="keepRangeOrdered('end')"><option v-for="(chapter, index) in chapters" :key="chapter.chapterId" :value="index" :disabled="chapter.availability === 'unavailable'">{{ chapter.ordinal }}. {{ chapter.title }}{{ chapter.availability === 'unavailable' ? ' — Unavailable' : '' }}</option></select></label>
        </div>
        <div class="sliders" aria-label="Chapter range sliders">
          <input v-model.number="startIndex" type="range" min="0" :max="chapters.length - 1" :disabled="frozen" aria-label="From chapter" @input="keepRangeOrdered('start')">
          <input v-model.number="endIndex" type="range" min="0" :max="chapters.length - 1" :disabled="frozen" aria-label="Through chapter" @input="keepRangeOrdered('end')">
        </div>
        <p>{{ selected.length }} selected<span v-if="startIndex === 0 && endIndex === chapters.length - 1 && !selectionGap"> · Entire work</span><span v-if="existingCount"> · {{ existingCount }} version bases</span></p>
        <p v-if="selectionGap" class="error" data-testid="continuity-gap">Submission {{ selectionGap.ordinal }} is unavailable, so a transformation range cannot cross it. Continuity restarts after this gap.</p>
        <button v-if="existingCount" :disabled="frozen" @click="deleteSelectedResults">Delete all versions in selected range</button>
      </section>
      <section aria-labelledby="instruction-heading">
        <h2 id="instruction-heading">Transformation</h2>
        <label>Preset<select :disabled="frozen" @change="applyPreset"><option value="">Choose a preset…</option><optgroup label="Built-in"><option v-for="preset in TRANSFORMATION_PRESETS" :key="preset.id" :value="`builtin:${preset.id}`">{{ preset.label }}</option></optgroup><optgroup v-if="userPresets.length" label="Yours"><option v-for="preset in userPresets" :key="preset.id" :value="`user:${preset.id}`">{{ preset.name }}</option></optgroup></select></label>
        <label>Instruction<textarea v-model="instruction" rows="7" :disabled="frozen" placeholder="Describe the change you want"></textarea></label>
        <p v-if="instructionValidationError" class="error" role="alert">{{ instructionValidationError }}</p>
        <label class="inline-control" title="Sends the complete transformation base for every selected chapter to the provider for this one prompt-improvement request. This choice resets after the request.">
          <input v-model="useImprovementTargetContext" data-testid="range-improvement-target-context" type="checkbox" :disabled="frozen || improvementActive || startingImprovement">
          Use selected chapters as context
        </label>
        <p v-if="useImprovementTargetContext && !improvementFits" class="error" role="alert">The complete selected chapters do not fit this model’s effective context capacity. Turn off Target context, select fewer chapters, or choose a larger context profile or model.</p>
        <button
          data-testid="range-improve-instruction"
          :disabled="frozen || busy || improvementActive || startingImprovement || Boolean(selectionGap) || Boolean(instructionIssue) || !workspace.provider || !improvementFits"
          @click="requestInstructionImprovement"
        >
          {{ improvementActive || startingImprovement ? 'Improving prompt…' : 'Improve prompt with AI…' }}
        </button>
        <p v-if="improvementActive" role="status" aria-live="polite">Improving instruction…</p>
        <section v-else-if="instructionImprovement?.status === 'failed'" class="improvement-panel" aria-labelledby="range-improvement-failed-heading">
          <h3 id="range-improvement-failed-heading">Instruction improvement failed</h3>
          <p class="error">{{ instructionImprovement.error }}</p>
          <div class="dialog-actions"><button @click="requestInstructionImprovement">Try again…</button><button @click="discardInstructionImprovement">Dismiss</button></div>
        </section>
        <section v-else-if="instructionImprovement?.status === 'completed'" class="improvement-panel" aria-labelledby="range-improvement-preview-heading">
          <h3 id="range-improvement-preview-heading">Improved Range instruction preview</h3>
          <p v-if="improvementGuardrailsChanged" class="error" role="alert">The transformation guardrails changed after this proposal started. Request a new improvement for the current controls.</p>
          <p v-else-if="improvementTargetChanged" class="error" role="alert">The selected chapters or one of their transformation bases changed after this proposal started. Request a new improvement for the current selection.</p>
          <p v-else-if="improvementInstructionStale" class="warning" role="alert">The Range instruction changed after this proposal started. Applying it will replace the newer instruction.</p>
          <label>Current instruction<textarea :value="instruction" readonly rows="4"></textarea></label>
          <label>Improved instruction<textarea v-model="proposedInstruction" data-testid="range-improved-instruction" rows="7" maxlength="10000" @input="scheduleProposalPersistence"></textarea></label>
          <div class="dialog-actions">
            <button class="primary" data-testid="range-apply-improved-instruction" :disabled="frozen || improvementInapplicable || !proposedInstruction.trim()" @click="applyInstructionImprovement">{{ improvementInstructionStale ? 'Replace current instruction' : 'Use improved instruction' }}</button>
            <button @click="discardInstructionImprovement">Keep current instruction</button>
          </div>
        </section>
        <fieldset :disabled="frozen">
          <legend>Guardrails</legend>
          <label><input v-model="aiChoice" type="checkbox"> AI’s choice for length</label>
          <div class="selects" :class="{ muted: aiChoice }"><label>Minimum {{ minPercent }}%<input v-model.number="minPercent" type="range" :min="MIN_LENGTH_PERCENT" :max="MAX_LENGTH_PERCENT" step="5" :disabled="aiChoice"></label><label>Maximum {{ maxPercent }}%<input v-model.number="maxPercent" type="range" :min="MIN_LENGTH_PERCENT" :max="MAX_LENGTH_PERCENT" step="5" :disabled="aiChoice"></label></div>
          <label>Dialogue<select v-model="dialogue"><option value="preserve-meaning">Preserve meaning</option><option value="verbatim">Keep verbatim</option><option value="allow-rewrite">Allow rewriting</option></select></label>
          <label><input v-model="strict" type="checkbox"> Change only what the instruction requires</label>
          <label><input v-model="styleFidelity" type="checkbox"> Preserve source writing style</label>
        </fieldset>
        <fieldset :disabled="frozen">
          <legend>Context and adherence</legend><label><input v-model="verifyAdherence" type="checkbox"> Verify adherence (up to one repair)</label><label>Prior context<select v-model="contextBasis"><option value="current-reading">Current reading</option><option value="published-source">Published source only</option></select></label>
          <span data-testid="tag-context-control" :title="tagContextTooltip"><label><input v-model="includeTagContext" data-testid="include-tag-context" type="checkbox" :disabled="frozen || !tagContextAvailable"> Include {{ contextNoun }} in context</label></span>
        </fieldset>
      </section>
      <section aria-labelledby="preflight-heading"><h2 id="preflight-heading">Preflight</h2><p>{{ selected.length }} new versions · {{ branchCount }} new branch{{ branchCount === 1 ? '' : 'es' }} · {{ existingCount }} based on selected versions · {{ selected.length - existingCount }} based on Source</p><p>{{ sourceTokens.toLocaleString() }} estimated base tokens · {{ reservedOutput.toLocaleString() }} reserved output tokens</p><p v-if="sectionCount">Sectioned generation · {{ sectionCount }} sections</p><p v-if="providerOutputLimitDisclosure" data-testid="provider-output-limit">{{ providerOutputLimitDisclosure }}</p><p>{{ planningPartitions }} planning partition{{ planningPartitions === 1 ? '' : 's' }} · {{ guaranteedCalls }} guaranteed calls · up to {{ possibleCalls }} logical calls with repairs · up to {{ MAX_PROVIDER_ATTEMPTS }} attempts per call</p><p>{{ formatBytes(snapshotBytes) }} temporary snapshot · up to {{ formatBytes(estimatedStorageBytes) }} peak additional storage</p><template v-if="chargeRange"><p>Estimated charge: {{ formatUsd(chargeRange.minimum) }} minimum · {{ formatUsd(chargeRange.maximum) }} maximum</p><label>Job spending cap (USD)<input v-model.number="spendingCapUsd" type="number" min="0" step="0.000001" :disabled="active"></label></template><label v-else><input v-model="unknownPricingAcknowledged" type="checkbox" :disabled="active"> I understand pricing is unknown and CanonShifter cannot enforce a reliable spending cap.</label><p v-if="blocked" class="error">{{ includeTagContext ? `The selected ${contextNoun} do not fit with this transformation. Uncheck Include ${contextNoun} in context or reduce the selected range.` : 'At least one selected chapter cannot be divided into safe sections for this provider.' }}</p><p v-if="planningOversized" class="error">At least one causal chapter is too large for bounded continuity planning.</p><p v-if="storageBlocked" class="error">This range exceeds CanonShifter’s temporary, per-work, or total story-data storage limit.</p></section>
      <section v-if="job" aria-labelledby="progress-heading"><h2 id="progress-heading">Job</h2><p role="status" aria-live="polite">{{ job.status }} · {{ progress }}</p><details v-if="job.continuityBrief || job.styleProfile"><summary>Continuity and style plan</summary><h3>Continuity brief</h3><pre>{{ job.continuityBrief }}</pre><h3>Style profile</h3><pre>{{ job.styleProfile }}</pre></details></section>
      <section v-if="needsReview" aria-labelledby="review-heading"><h2 id="review-heading">Chapter {{ needsReview.chapter.ordinal }} needs review</h2><p v-if="needsReview.state.retryFromSection">Issue location: section or seam {{ needsReview.state.retryFromSection }}.</p><ul><li v-for="violation in needsReview.state.violations" :key="violation">{{ violation }}</li></ul><details><summary>Preview candidate at issue location</summary><iframe class="preview" sandbox="" :title="`Candidate chapter preview near section ${needsReview.state.retryFromSection ?? 1}`" :srcdoc="reviewPreviewHtml"></iframe></details><p>{{ reviewRetryDisclosure }}</p><div class="review-actions"><button @click="resolveReview('accept')">Accept chapter anyway</button><button @click="resolveReview('retry')">{{ reviewRetryLabel }}</button><button @click="resolveReview('skip')">Keep source and skip</button><button class="danger" @click="resolveReview('cancel')">Cancel remaining</button></div></section>
      <p v-if="smallerSectionDisclosure">{{ smallerSectionDisclosure }}</p>
      <div class="actions"><button v-if="active" class="danger" @click="cancel">Cancel remaining</button><button v-else-if="job && ['paused', 'interrupted', 'failed'].includes(job.status)" class="primary" :disabled="busy || planningOversized || (maximumCharge === undefined && !unknownPricingAcknowledged) || (maximumCharge !== undefined && spendingCapUsd === undefined)" @click="resume">{{ busy ? 'Resuming…' : providerReplanRequired ? 'Replan remaining sections' : outputLimitFailure ? 'Retry smaller' : job.pauseReason === 'spending-cap' ? 'Increase cap and continue' : 'Resume range job' }}</button><button v-else-if="!needsReview" class="primary" :disabled="busy || Boolean(selectionGap) || blocked || planningOversized || storageBlocked || Boolean(instructionIssue) || !workspace.provider || (maximumCharge === undefined && !unknownPricingAcknowledged) || (maximumCharge !== undefined && spendingCapUsd === undefined)" @click="start">{{ busy ? 'Starting…' : 'Start range job' }}</button></div>
      <div v-if="chargeConfirmationOpen" class="modal-backdrop">
        <section data-testid="range-improvement-charge-dialog" class="modal" role="dialog" aria-modal="true" aria-labelledby="range-improvement-charge-heading">
          <h2 id="range-improvement-charge-heading">Provider charge</h2>
          <p>Improving this prompt makes one request to your configured AI provider and may incur a provider charge.</p>
          <p>This request sends your Range instruction and the current structured guardrails<span v-if="useImprovementTargetContext">, plus the complete transformation bases for {{ selected.length }} selected chapter{{ selected.length === 1 ? '' : 's' }}</span>. It does not change the guardrails or send chapters outside the selected range.</p>
          <p v-if="improvementMaximumCost !== undefined">The maximum estimated charge is {{ formatUsd(improvementMaximumCost) }}. This is an estimate; final billing may differ.</p>
          <p v-else>Provider charge amount unavailable. Check your provider’s pricing before continuing.</p>
          <label class="inline-control"><input v-model="suppressImprovementCharge" data-testid="range-suppress-improvement-charge" type="checkbox"> Don’t show me again</label>
          <div class="dialog-actions">
            <button class="primary" data-testid="range-confirm-improvement" @click="confirmInstructionImprovement">Improve prompt</button>
            <button @click="cancelInstructionImprovementConfirmation">Cancel</button>
          </div>
        </section>
      </div>
      <section aria-labelledby="chapter-word-counts-heading">
        <h2 id="chapter-word-counts-heading">Chapter word counts</h2>
        <table class="chapter-word-counts">
          <thead><tr><th scope="col">Chapter</th><th scope="col">Source</th><th scope="col">Reading</th><th scope="col">Difference</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
          <tbody>
            <tr v-for="row in chapterWordCountRows" :key="row.chapter.chapterId" :data-testid="`chapter-word-count-${row.chapter.chapterId}`">
              <th scope="row" data-label="Chapter">{{ row.chapter.ordinal }}. {{ row.chapter.title }}</th>
              <td data-label="Source" data-column="source">{{ row.chapter.availability === 'unavailable' ? '—' : row.comparison.sourceWords.toLocaleString() }}</td>
              <td data-label="Reading" data-column="reading">{{ 'readingWords' in row.comparison ? row.comparison.readingWords.toLocaleString() : '—' }}</td>
              <td data-label="Difference" data-column="difference"><span v-if="'readingWords' in row.comparison" :data-direction="row.comparison.direction">{{ wordCountDifferenceLabel(row.comparison) }}</span><span v-else>—</span></td>
              <td data-label="Status" data-column="status" :title="row.chapter.unavailableReason"><strong>{{ formatChapterStatus(row.status) }}</strong></td>
              <td data-label="Actions"><button v-if="row.retained" :data-testid="`delete-chapter-${row.chapter.chapterId}`" :disabled="frozen" @click="deleteChapterResult(row.chapter.chapterId)">Delete</button><span v-else>—</span></td>
            </tr>
          </tbody>
        </table>
      </section>
    </template>
  </main>
</template>

<style>
:global(body) { margin: 0; font: 16px/1.45 system-ui; color: #281f1a; background: #fffaf3; } main { max-width: 860px; margin: auto; padding: 1.5rem; display: grid; gap: 1rem; } header, .actions { display: flex; justify-content: space-between; align-items: center; gap: 1rem; } h1, h2, h3, p { margin: 0; } h1 { font-size: 1.6rem; } h2 { font-size: 1.15rem; margin-bottom: .65rem; } section { border: 1px solid #c9bdb2; border-radius: .45rem; padding: 1rem; display: grid; gap: .7rem; background: #fff; } label { display: grid; gap: .25rem; } textarea, select, button, input { font: inherit; } textarea, select { box-sizing: border-box; width: 100%; } fieldset { display: grid; gap: .65rem; margin: 0; } fieldset > label:has(input[type=checkbox]), .inline-control { display: flex; align-items: center; gap: .45rem; } .selects { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; } .sliders { display: grid; gap: .25rem; } .sliders input { width: 100%; } .muted { opacity: .45; } .primary, .danger { border: 0; border-radius: .35rem; color: white; padding: .65rem 1rem; cursor: pointer; } .primary { background: #7a263a; margin-left: auto; } .danger { background: #571a28; } button:disabled { opacity: .55; cursor: not-allowed; } .error { color: #9b2415; } .warning { color: #8a5200; } .improvement-panel { background: #fffaf3; } .dialog-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: .45rem; } .modal-backdrop { position: fixed; inset: 0; display: grid; place-items: center; padding: 1rem; background: rgb(36 29 24 / .45); z-index: 10; } .modal { width: min(32rem, calc(100vw - 2rem)); box-sizing: border-box; box-shadow: 0 .5rem 2rem rgb(36 29 24 / .25); } pre { white-space: pre-wrap; max-height: 16rem; overflow: auto; } .preview { box-sizing: border-box; border: 1px solid #ddd; width: 100%; min-height: 24rem; } .review-actions { display: flex; flex-wrap: wrap; gap: .5rem; } .chapter-word-counts { width: 100%; border-collapse: collapse; } .chapter-word-counts th, .chapter-word-counts td { padding: .55rem .6rem; border-bottom: 1px solid #ddd; text-align: left; } .chapter-word-counts thead th { border-bottom-color: #9f9185; } .chapter-word-counts td:nth-child(2), .chapter-word-counts td:nth-child(3), .chapter-word-counts td:nth-child(4) { text-align: right; white-space: nowrap; } .chapter-word-counts tbody tr:last-child > * { border-bottom: 0; } .chapter-word-counts [data-direction="larger"] { color: #245f91; } .chapter-word-counts [data-direction="smaller"] { color: #8a5200; } .chapter-word-counts [data-direction="same"] { color: #63584e; } @media (max-width: 620px) { .selects { grid-template-columns: 1fr; } .chapter-word-counts thead { display: none; } .chapter-word-counts, .chapter-word-counts tbody, .chapter-word-counts tr, .chapter-word-counts th, .chapter-word-counts td { display: block; width: auto; } .chapter-word-counts tr { display: grid; grid-template-columns: minmax(7rem, 1fr) 2fr; padding: .6rem 0; border-bottom: 1px solid #ddd; } .chapter-word-counts tr:last-child { border-bottom: 0; } .chapter-word-counts th, .chapter-word-counts td, .chapter-word-counts td:nth-child(2), .chapter-word-counts td:nth-child(3), .chapter-word-counts td:nth-child(4) { display: grid; grid-template-columns: subgrid; grid-column: 1 / -1; padding: .2rem 0; border: 0; text-align: left; white-space: normal; } .chapter-word-counts th::before, .chapter-word-counts td::before { content: attr(data-label); font-weight: 600; } }
</style>
