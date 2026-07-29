<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { browser } from 'wxt/browser';
import type {
  GenerationSession,
  InstructionImprovementTargetContext,
  InstructionImprovementTargetSnapshot,
  PageInfo,
  PresetDraftOrigin,
  WorkAcquisitionProgress
} from '../../src/messages';
import type { InstructionImprovement, ProviderSettings, TokenUsage } from '../../src/retention/service';
import {
  DEFAULT_TRANSFORMATION_GUARDRAILS,
  MAX_LENGTH_PERCENT,
  MIN_LENGTH_PERCENT,
  estimateTokens,
  estimateTransformationBudget,
  normalizeTransformationGuardrails,
  type DialogueGuardrail,
  type TransformationGuardrails
} from '../../src/transformation/service';
import { isNanoGptEndpoint } from '../../src/provider/client';
import { effectiveContextCapacity } from '../../src/provider/context-profile';
import { effectiveMaximumOutputTokens } from '../../src/provider/output-limit';
import { planTransformationSections, sectionOutputTokenBudget, sectionRequestFitsCapacity, sectionSourceTokenBudgetForCapacity, transformationContentSegments } from '../../src/range/sectioning';
import { estimateRangeCharge } from '../../src/range/cost';
import { TRANSFORMATION_PRESETS, cloneGuardrails, sameGuardrails, transformationInstructionError, transformationInstructionIssue, type UserPreset } from '../../src/presets';
import type { RangeJob } from '../../src/range/service';
import { tagCount } from '../../src/tag-context';
import { chapterWordCountComparison, wordCountDifferenceLabel } from '../../src/word-count';
import {
  INSTRUCTION_IMPROVEMENT_MAX_OUTPUT_TOKENS,
  instructionImprovementMessages
} from '../../src/instruction-improvement';
import { literoticaPageBreaks, withoutLiteroticaPageBreaks } from '../../src/literotica/pagination';
import { inlineContext, type InlineEditTarget, type InlineInsertionLength, type InlineTargetStatus } from '../../src/inline-editing';
import { estimateInlineTransformationCharge, planInlineTransformation } from '../../src/inline-plan';

declare const __CANONSHIFTER_SECTIONED_GENERATION__: boolean;

const page = shallowRef<PageInfo | null>(null);
const tabId = ref<number>();
const instruction = ref('');
const error = ref('');
const connectingToReader = ref(false);
const session = ref<GenerationSession>();
const rangeJob = shallowRef<RangeJob>();
const readerDetached = ref(false);
const otherActive = ref<GenerationSession>();
const now = ref(Date.now());
const paused = ref(false);
const notesHidden = ref(false);
const canReloadAo3 = ref(false);
const canEnableFanFictionNet = ref(false);
const canEnableLiterotica = ref(false);
const fanFictionPageFamily = shallowRef<{
  id: 'fanfiction-net-desktop' | 'fanfiction-net-mobile';
  hostname: 'www.fanfiction.net' | 'm.fanfiction.net';
}>();
const providerSummary = shallowRef<{ provider?: Omit<ProviderSettings, 'apiKey'>; available: boolean; pricingKnown: boolean; warning?: string }>();
const providerReady = ref(false);
const startingGeneration = ref(false);
const acquisitionProgress = shallowRef<WorkAcquisitionProgress>();
const aiChoosesLength = ref(DEFAULT_TRANSFORMATION_GUARDRAILS.length.aiChoice);
const minLengthPercent = ref(DEFAULT_TRANSFORMATION_GUARDRAILS.length.minPercent);
const maxLengthPercent = ref(DEFAULT_TRANSFORMATION_GUARDRAILS.length.maxPercent);
const dialogueGuardrail = ref<DialogueGuardrail>(DEFAULT_TRANSFORMATION_GUARDRAILS.dialogue);
const strictGuardrail = ref(DEFAULT_TRANSFORMATION_GUARDRAILS.strict);
const styleFidelityGuardrail = ref(DEFAULT_TRANSFORMATION_GUARDRAILS.styleFidelity !== false);
const includeTagContext = ref(false);
const userPresets = shallowRef<UserPreset[]>([]);
const presetOrigin = shallowRef<PresetDraftOrigin>();
const instructionImprovement = shallowRef<InstructionImprovement>();
const proposedInstruction = ref('');
const chargeConfirmationOpen = ref(false);
const suppressImprovementCharge = ref(false);
const aiChargeConfirmationSuppressed = ref(false);
const startingImprovement = ref(false);
const providerOperationBusy = ref(false);
const replacingInstructionImprovement = ref(false);
const replacingInstructionImprovementUpdatedAt = ref<number>();
const useImprovementTargetContext = ref(false);
const inlineMode = ref(false);
const inlineTargetStatus = shallowRef<InlineTargetStatus>();
const inlineMinimumWords = ref(0);
const inlineMaximumWords = ref(1000);
const instructionIssue = computed(() => transformationInstructionIssue(instruction.value));
const instructionValidationError = computed(() => instructionIssue.value && instructionIssue.value !== 'required'
  ? transformationInstructionError(instruction.value) : undefined);

function selectedGuardrails(): TransformationGuardrails {
  return normalizeTransformationGuardrails({
    length: { aiChoice: aiChoosesLength.value, minPercent: minLengthPercent.value, maxPercent: maxLengthPercent.value },
    dialogue: dialogueGuardrail.value,
    strict: strictGuardrail.value,
    styleFidelity: styleFidelityGuardrail.value
  });
}

function keepLengthRangeOrdered(changed: 'min' | 'max'): void {
  if (minLengthPercent.value <= maxLengthPercent.value) return;
  if (changed === 'min') maxLengthPercent.value = minLengthPercent.value;
  else minLengthPercent.value = maxLengthPercent.value;
}

const eligible = computed(() => page.value?.extraction.status === 'eligible');
const extracted = computed(() => page.value?.extraction.status === 'eligible' ? page.value.extraction : null);
const selectedChapterVersion = computed(() => {
  const chapterId = extracted.value?.currentChapterId;
  const selected = page.value?.chapterResults?.find((result) => result.chapterId === chapterId);
  return selected && 'versionNumber' in selected ? selected as import('../../src/storage/story-data').ChapterVersion : undefined;
});
const displayedReceipt = computed(() => selectedChapterVersion.value ?? page.value?.saved);
const transformationBaseText = computed(() => selectedChapterVersion.value?.transformedHtml ?? extracted.value?.modelText ?? '');
const generationBaseText = computed(() => inlineMode.value && inlineTargetStatus.value?.status === 'eligible'
  ? inlineTargetStatus.value.target.selectedHtml
  : transformationBaseText.value);
const visibleChapter = computed(() => {
  const extraction = extracted.value;
  if (!extraction) return undefined;
  const chapterId = page.value?.visibleChapterId ?? extraction.currentChapterId;
  return extraction.chapters?.find((chapter) => chapter.chapterId === chapterId) ?? {
    chapterId: extraction.currentChapterId,
    sourceText: extraction.sourceText,
    modelText: extraction.modelText,
    fingerprint: extraction.fingerprint
  };
});
const visibleReadingText = computed(() => {
  const info = page.value;
  const chapter = visibleChapter.value;
  if (!info || !chapter) return undefined;
  const visibleState = info.visibleChapterState ?? info.state;
  if (info.presentation === 'Source' || !['Transformed', 'Unsaved'].includes(visibleState)) return undefined;
  if (visibleState === 'Unsaved' && chapter.chapterId === extracted.value?.currentChapterId) return info.displayHtml;
  const result = info.chapterResults?.find(({ chapterId, sourceFingerprint }) =>
    chapterId === chapter.chapterId && sourceFingerprint === chapter.fingerprint
  );
  if (result) return result.transformedHtml;
  if (chapter.chapterId !== extracted.value?.currentChapterId) return undefined;
  return info.saved?.sourceFingerprint === chapter.fingerprint ? info.saved.transformedHtml : undefined;
});
const visibleWordCounts = computed(() => chapterWordCountComparison(
  visibleChapter.value?.sourceText ?? '',
  visibleReadingText.value,
  extracted.value?.sourceId
));
const availableTagCount = computed(() => tagCount(extracted.value?.tagContext));
const tagContextAvailable = computed(() => availableTagCount.value > 0);
const usesStoryDetails = computed(() => ['fanfiction-net', 'literotica'].includes(extracted.value?.sourceId ?? ''));
const literoticaSubmissionTooltip = computed(() => extracted.value?.sourceId === 'literotica'
  ? 'A Literotica submission is one CanonShifter chapter. CanonShifter reads every numbered story page before generation, so word counts, provider estimates, and charges cover the complete submission.'
  : undefined);
const contextNoun = computed(() => usesStoryDetails.value ? 'story details' : 'tags');
const contextControlLabel = computed(() => usesStoryDetails.value ? 'Include story details in context' : 'Include tags in context');
const tagContextTooltip = computed(() => extracted.value?.tagContext === undefined
  ? usesStoryDetails.value
    ? 'Story details are unavailable for this work because the page metadata could not be validated.'
    : `This site does not provide supported ${contextNoun.value} for transformation context.`
  : availableTagCount.value === 0
    ? `No supported ${contextNoun.value} are available for this work.`
    : `${availableTagCount.value} ${contextNoun.value} ${includeTagContext.value ? 'included' : 'available'}. The work’s ${contextNoun.value} will be sent to your AI provider along with the chapter.`);
const historyAvailable = computed(() => {
  const counts = new Map<string, number>();
  for (const version of page.value?.chapterVersions ?? []) counts.set(version.chapterId, (counts.get(version.chapterId) ?? 0) + 1);
  return [...counts.values()].some((count) => count >= 2);
});
const providerMaximumOutputTokens = computed(() => providerSummary.value?.provider
  ? effectiveMaximumOutputTokens(providerSummary.value.provider)
  : undefined);
const providerOutputLimitDisclosure = computed(() => {
  const provider = providerSummary.value?.provider;
  const maximum = providerMaximumOutputTokens.value;
  if (!provider || maximum === undefined || provider.maxOutputTokens === undefined || maximum >= provider.maxOutputTokens) return undefined;
  return `Effective route limit: ${maximum.toLocaleString()} output tokens (provider catalog: ${provider.maxOutputTokens.toLocaleString()}). Longer chapters use sectioned generation.`;
});
const inlinePlan = computed(() => {
  const extraction = extracted.value;
  const provider = providerSummary.value?.provider;
  const target = inlineTargetStatus.value?.status === 'eligible' ? inlineTargetStatus.value.target : undefined;
  if (!inlineMode.value || !extraction || !provider || !target) return undefined;
  try {
    return planInlineTransformation({
      target,
      instruction: instruction.value,
      model: provider.model,
      includeUsage: isNanoGptEndpoint(provider.baseUrl),
      contextLimit: effectiveContextCapacity(provider.contextProfile, provider.contextLimit),
      maximumOutputTokens: providerMaximumOutputTokens.value,
      guardrails: selectedGuardrails(),
      sourceId: extraction.sourceId
    });
  } catch { return undefined; }
});
const budget = computed(() => inlinePlan.value?.initial ?? (extracted.value && providerSummary.value?.provider
  ? estimateTransformationBudget({
      instruction: instruction.value,
      sourceText: generationBaseText.value,
      model: providerSummary.value.provider.model,
      includeUsage: isNanoGptEndpoint(providerSummary.value.provider.baseUrl),
      contextLimit: effectiveContextCapacity(providerSummary.value.provider.contextProfile, providerSummary.value.provider.contextLimit),
      maximumOutputTokens: providerMaximumOutputTokens.value,
      guardrails: selectedGuardrails(),
      tagContext: includeTagContext.value ? extracted.value.tagContext : undefined,
      sourceId: extracted.value.sourceId
    })
  : undefined));
const sectionPlan = computed(() => {
  const extraction = extracted.value;
  const provider = providerSummary.value?.provider;
  const maximumOutputTokens = providerMaximumOutputTokens.value;
  const requiresPagination = extraction?.sourceId === 'literotica' && literoticaPageBreaks(transformationBaseText.value).length > 0;
  if (inlineMode.value || (budget.value?.fits !== false && !requiresPagination) || !__CANONSHIFTER_SECTIONED_GENERATION__ || !extraction || !provider || maximumOutputTokens === undefined) return undefined;
  try {
    let imageIndex = 0;
    const sourceSegments = extraction.segments.map((segment) => segment.kind === 'html'
      ? segment
      : { kind: 'image' as const, imageIndex: imageIndex++ });
    const contextCapacity = effectiveContextCapacity(provider.contextProfile, provider.contextLimit);
    const variableTokens = estimateTokens(instruction.value + JSON.stringify(includeTagContext.value ? extraction.tagContext : undefined));
    const plan = planTransformationSections({
      segments: transformationContentSegments(transformationBaseText.value, transformationBaseText.value === extraction.modelText ? sourceSegments : undefined),
      maximumSourceTokens: sectionSourceTokenBudgetForCapacity(maximumOutputTokens, selectedGuardrails().length, contextCapacity, variableTokens),
      literoticaPagination: extraction.sourceId === 'literotica'
    });
    return plan.sections.every((section) => sectionRequestFitsCapacity(
      section,
      sectionOutputTokenBudget(section.sourceTokens, selectedGuardrails().length, maximumOutputTokens),
      contextCapacity,
      variableTokens
    )) ? plan : undefined;
  } catch { return undefined; }
});
const estimate = computed(() => budget.value?.inputTokens ?? (extracted.value ? Math.ceil((extracted.value.sourceText.length + instruction.value.length) / 4) : 0));
const maximumCost = computed(() => {
  const pricing = providerSummary.value?.pricingKnown ? providerSummary.value.provider?.pricing : undefined;
  if (!pricing || !budget.value) return undefined;
  if (inlinePlan.value) return estimateInlineTransformationCharge(inlinePlan.value, pricing).maximum * 1.05;
  const plan = sectionPlan.value;
  const maximumOutput = providerMaximumOutputTokens.value;
  const outputReserve = plan && maximumOutput !== undefined
    ? plan.sections.reduce((total, section) => total + sectionOutputTokenBudget(section.sourceTokens, selectedGuardrails().length, maximumOutput), 0)
    : budget.value.reservedOutputTokens;
  return estimateRangeCharge({
    budgets: [budget.value], sectionPlans: [plan], chapterOutputReserves: [outputReserve],
    sourceTokens: estimateTokens(transformationBaseText.value), planningPartitions: 0,
    verifyAdherence: false, maximumOutputTokens: maximumOutput, pricing
  }).maximum * 1.05;
});
const thinkingRouteSelected = computed(() => /:thinking(?:$|[-:])/iu.test(providerSummary.value?.provider?.model ?? ''));
const longContextPricingRisk = computed(() => isNanoGptEndpoint(providerSummary.value?.provider?.baseUrl ?? '') && (budget.value?.inputTokens ?? 0) >= 200_000);
const providerOrigin = computed(() => {
  const baseUrl = providerSummary.value?.provider?.baseUrl;
  if (!baseUrl) return 'Provider not configured';
  try { return new globalThis.URL(baseUrl).origin; } catch { return 'Invalid provider'; }
});
const sourceVisible = computed(() => page.value?.state === 'Generating'
  ? page.value.presentation !== 'Transformed' && !page.value.displayHtml
  : page.value?.state !== 'Transformed' && page.value?.state !== 'Unsaved');
const rangeNeedsReview = computed(() => isRangeJob(rangeJob.value)
  && Object.values(rangeJob.value.chapterStates).some(({ status }) => status === 'needs-review'));
const displayState = computed(() => session.value?.status === 'failed'
  ? rangeNeedsReview.value ? 'Needs review' : 'Failed'
  : session.value?.status === 'cancelled'
    ? 'Cancelled'
    : page.value?.state);
const hasSavedWork = computed(() => Boolean(page.value?.saved || page.value?.chapterResults?.length));
const savedWorkEnabled = computed(() => page.value?.saved?.enabled ?? page.value?.chapterResultsEnabled ?? true);
const generating = computed(() => session.value?.status === 'active');
const rangeJobOpen = computed(() => Boolean(isRangeJob(rangeJob.value) && !['completed', 'cancelled'].includes(rangeJob.value.status)));
const improvementActive = computed(() => instructionImprovement.value?.status === 'active');
const improvementScopeId = computed(() => tabId.value === undefined ? '' : `quick:${tabId.value}`);
const improvementTargetContext = computed<InstructionImprovementTargetContext | undefined>(() => {
  const extraction = extracted.value;
  if (!extraction) return undefined;
  const chapter = extraction.chapters?.find(({ chapterId }) => chapterId === extraction.currentChapterId);
  const inlineTarget = inlineMode.value && inlineTargetStatus.value?.status === 'eligible' ? inlineTargetStatus.value.target : undefined;
  const selectedContext = inlineTarget ? inlineContext(inlineTarget) : undefined;
  return {
    targets: [{
      chapterId: extraction.currentChapterId,
      ordinal: chapter?.ordinal ?? 1,
      title: chapter?.title ?? 'Chapter 1',
      baseText: inlineTarget
        ? [selectedContext?.beforeHtml, `[[SELECTED]]${inlineTarget.selectedHtml}[[/SELECTED]]`, selectedContext?.afterHtml].filter(Boolean).join('\n')
        : extraction.sourceId === 'literotica'
        ? withoutLiteroticaPageBreaks(transformationBaseText.value)
        : transformationBaseText.value,
      baseFingerprint: inlineTarget
        ? `inline:${inlineTarget.baseKind}:${inlineTarget.baseVersionId ?? inlineTarget.sourceFingerprint}:${inlineTarget.startHtmlOffset}:${inlineTarget.endHtmlOffset}`
        : selectedChapterVersion.value?.versionId
        ? `version:${selectedChapterVersion.value.versionId}`
        : `source:${chapter?.fingerprint ?? extraction.fingerprint}`
    }]
  };
});
const currentImprovementTargetSnapshot = computed<InstructionImprovementTargetSnapshot | undefined>(() =>
  instructionImprovement.value?.snapshot.targetContext
    ? improvementTargetContext.value && {
        targets: improvementTargetContext.value.targets.map(({ chapterId, baseFingerprint }) => ({
          chapterId,
          baseFingerprint
        }))
      }
    : undefined);
const improvementInstructionStale = computed(() => Boolean(instructionImprovement.value)
  && instruction.value.trim() !== instructionImprovement.value?.snapshot.instruction);
const improvementGuardrailsChanged = computed(() => Boolean(instructionImprovement.value)
  && !sameGuardrails(selectedGuardrails(), instructionImprovement.value!.snapshot.guardrails));
const improvementTargetChanged = computed(() => Boolean(instructionImprovement.value)
  && !sameImprovementTargetSnapshot(
    instructionImprovement.value!.snapshot.targetContext,
    currentImprovementTargetSnapshot.value
  ));
const improvementStale = improvementInstructionStale;
const improvementInapplicable = computed(() => improvementGuardrailsChanged.value || improvementTargetChanged.value);
const improvementMessages = computed(() => instructionImprovementMessages(
  instruction.value.trim(),
  selectedGuardrails(),
  useImprovementTargetContext.value && improvementTargetContext.value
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
const improvementInputTokens = computed(() => estimateTokens(JSON.stringify(improvementMessages.value)) + 256);
const improvementOutputTokens = computed(() => {
  const provider = providerSummary.value?.provider;
  return Math.min(
    INSTRUCTION_IMPROVEMENT_MAX_OUTPUT_TOKENS,
    provider ? effectiveMaximumOutputTokens(provider) ?? INSTRUCTION_IMPROVEMENT_MAX_OUTPUT_TOKENS : INSTRUCTION_IMPROVEMENT_MAX_OUTPUT_TOKENS
  );
});
const improvementFits = computed(() => {
  const provider = providerSummary.value?.provider;
  if (!provider) return false;
  return Math.ceil((improvementInputTokens.value + improvementOutputTokens.value) * 1.1)
    <= effectiveContextCapacity(provider.contextProfile, provider.contextLimit);
});
const improvementMaximumCost = computed(() => {
  const provider = providerSummary.value?.provider;
  const pricing = providerSummary.value?.pricingKnown ? provider?.pricing : undefined;
  if (!provider || !pricing) return undefined;
  return (improvementInputTokens.value * pricing.inputPerMillion
    + improvementOutputTokens.value * pricing.outputPerMillion) / 1_000_000;
});
const controlsLocked = computed(() => generating.value || rangeJobOpen.value || startingGeneration.value || Boolean(acquisitionProgress.value) || !draftReady.value);
const rangeProgress = computed(() => {
  if (!isRangeJob(rangeJob.value)) return '';
  const states = Object.values(rangeJob.value.chapterStates);
  const transformed = states.filter(({ status }) => status === 'transformed').length;
  const skipped = states.filter(({ status }) => status === 'skipped').length;
  return `${rangeJob.value.status} · ${transformed} transformed · ${skipped} skipped · ${states.length - transformed - skipped} remaining`;
});
const presetValue = computed(() => presetOrigin.value ? `${presetOrigin.value.kind}:${presetOrigin.value.id}` : '');
const presetModified = computed(() => Boolean(presetOrigin.value) && (
  instruction.value !== presetOrigin.value?.instruction
  || !sameGuardrails(selectedGuardrails(), presetOrigin.value.guardrails)
));
const draftHasManualChanges = computed(() => presetOrigin.value
  ? presetModified.value
  : Boolean(instruction.value.trim()) || !sameGuardrails(selectedGuardrails(), DEFAULT_TRANSFORMATION_GUARDRAILS));
const elapsed = computed(() => session.value ? Math.max(0, Math.floor((now.value - session.value.startedAt) / 1000)) : 0);
const progressText = computed(() => {
  if (!session.value) return '';
  if (session.value.status === 'completed') {
    const duration = Math.max(0, Math.floor((session.value.updatedAt - session.value.startedAt) / 1000));
    return `Completed · ${session.value.characterCount.toLocaleString()} characters · ${formatElapsed(duration)}`;
  }
  if (session.value.status === 'failed' || session.value.status === 'cancelled') return session.value.error ?? 'Transformation stopped.';
  const label = session.value.phase === 'waiting' && elapsed.value >= 15
    ? 'Still waiting'
    : ({ sending: 'Sending request', waiting: 'Waiting for first text', writing: 'Writing', finalizing: 'Finalizing', saving: 'Saving' })[session.value.phase];
  return `${label} · ${session.value.characterCount.toLocaleString()} characters · ${formatElapsed(elapsed.value)}`;
});
let pollTimer: ReturnType<typeof setInterval> | undefined;
let acquisitionTimer: ReturnType<typeof setInterval> | undefined;
let draftTimer: ReturnType<typeof setTimeout> | undefined;
let proposalTimer: ReturnType<typeof setTimeout> | undefined;
const draftReady = ref(false);

onMounted(async () => {
  const tab = await activeReaderTab();
  if (!tab?.id) {
    await restoreDetachedRangeJob();
    return;
  }
  tabId.value = tab.id;
  const preparingLiterotica = Boolean(tab.url?.match(/^https:\/\/(?:www|classic)\.literotica\.com\/s\/[^/?#]+/u));
  if (preparingLiterotica) {
    const access = await browser.runtime.sendMessage({
      type: 'get-source-access',
      sourceId: 'literotica'
    }).catch(() => ({ granted: false })) as { granted: boolean };
    if (!access.granted) {
      canEnableLiterotica.value = true;
      error.value = 'Enable Literotica to let CanonShifter read complete English submissions in the Current and Classic readers.';
      return;
    }
  }
  connectingToReader.value = preparingLiterotica;
  try {
    page.value = await discoverPage(tab.id, preparingLiterotica ? 240 : 4, 250);
    connectingToReader.value = false;
    const preferences = await browser.runtime.sendMessage({ type: 'get-preferences' }) as { paused: boolean; notesHidden: boolean; aiChargeConfirmationSuppressed?: boolean };
    paused.value = preferences.paused;
    notesHidden.value = preferences.notesHidden;
    aiChargeConfirmationSuppressed.value = preferences.aiChargeConfirmationSuppressed === true;
    await initializeEligiblePage();
    await refreshProviderSummary();
  } catch {
    connectingToReader.value = false;
    if (await restoreDetachedRangeJob()) return;
    const literoticaStory = Boolean(tab.url?.match(/^https:\/\/(?:www|classic)\.literotica\.com\/s\/[^/?#]+/u));
    const literoticaSite = Boolean(tab.url?.match(/^https:\/\/(?:www|classic)\.literotica\.com\//u));
    if (literoticaStory) {
      const access = await browser.runtime.sendMessage({
        type: 'get-source-access',
        sourceId: 'literotica'
      }).catch(() => ({ granted: false })) as { granted: boolean };
      canEnableLiterotica.value = !access.granted;
      error.value = access.granted
        ? 'CanonShifter lost its connection to this Literotica story. Reopen the page and try again.'
        : 'Enable Literotica to let CanonShifter read complete English submissions in the Current and Classic readers.';
      return;
    }
    if (literoticaSite) {
      error.value = 'Open an English Literotica story to use CanonShifter. Catalog, category, author, and series-list pages do not show transformation controls.';
      return;
    }
    fanFictionPageFamily.value = tab.url?.startsWith('https://www.fanfiction.net/s/')
      ? { id: 'fanfiction-net-desktop', hostname: 'www.fanfiction.net' }
      : tab.url?.startsWith('https://m.fanfiction.net/s/')
        ? { id: 'fanfiction-net-mobile', hostname: 'm.fanfiction.net' }
        : undefined;
    if (fanFictionPageFamily.value) {
      const access = await browser.runtime.sendMessage({
        type: 'get-source-access',
        sourceId: 'fanfiction-net',
        pageFamilyId: fanFictionPageFamily.value.id
      }).catch(() => ({ granted: false })) as { granted: boolean };
      canEnableFanFictionNet.value = !access.granted;
      error.value = access.granted
        ? `CanonShifter lost its connection to this ${fanFictionPageFamily.value.hostname} tab. Reopen the page and try again.`
        : `Enable ${fanFictionPageFamily.value.hostname} to let CanonShifter read and transform stories on this site.`;
      return;
    }
    canReloadAo3.value = Boolean(tab.url?.startsWith('https://archiveofourown.org/works/'));
    error.value = canReloadAo3.value
      ? 'CanonShifter lost its connection to this tab. Reload the AO3 page to reconnect it.'
      : 'Open a publicly accessible, single-chapter AO3 work to use CanonShifter.';
  }
});

async function restoreDetachedRangeJob(): Promise<boolean> {
  const [state, retained] = await Promise.all([
    Promise.resolve(browser.runtime.sendMessage({ type: 'get-range-workspace-state' })).catch(() => undefined) as Promise<{ job?: RangeJob } | undefined>,
    Promise.resolve(browser.runtime.sendMessage({ type: 'get-retained-range-job' })).catch(() => undefined) as Promise<RangeJob | undefined>
  ]);
  const candidate = isRangeJob(state?.job) && !['completed', 'cancelled'].includes(state.job.status)
    ? state.job
    : retained;
  if (!isRangeJob(candidate) || ['completed', 'cancelled'].includes(candidate.status)) return false;
  rangeJob.value = candidate;
  readerDetached.value = true;
  error.value = '';
  return true;
}

async function activeReaderTab() {
  const [activeTab] = await browser.tabs.query({ active: true, currentWindow: true });
  const extensionDocument = activeTab?.url?.startsWith('moz-extension://')
    || activeTab?.url?.startsWith('chrome-extension://');
  if (activeTab && !extensionDocument) return activeTab;
  const currentWindowTabs = await browser.tabs.query({ currentWindow: true });
  const currentReader = mostRecentReaderTab(currentWindowTabs);
  if (currentReader) return currentReader;
  return mostRecentReaderTab(await browser.tabs.query({}));
}

function mostRecentReaderTab<T extends { url?: string; lastAccessed?: number }>(tabs: T[]): T | undefined {
  return tabs
    .filter((tab) => tab.url?.startsWith('https://archiveofourown.org/works/')
      || tab.url?.startsWith('https://www.fanfiction.net/s/')
      || tab.url?.startsWith('https://m.fanfiction.net/s/')
      || tab.url?.startsWith('https://www.literotica.com/')
      || tab.url?.startsWith('https://classic.literotica.com/')
      || tab.url?.startsWith('http://127.0.0.1'))
    .sort((left, right) => (right.lastAccessed ?? 0) - (left.lastAccessed ?? 0))[0];
}

onUnmounted(() => {
  if (pollTimer) clearInterval(pollTimer);
  if (acquisitionTimer) clearInterval(acquisitionTimer);
  if (draftTimer) clearTimeout(draftTimer);
  if (proposalTimer) {
    clearTimeout(proposalTimer);
    void persistEditedProposal();
  }
  void persistDraft();
});

watch([instruction, aiChoosesLength, minLengthPercent, maxLengthPercent, dialogueGuardrail, strictGuardrail, styleFidelityGuardrail, includeTagContext, inlineMode, inlineMinimumWords, inlineMaximumWords], () => {
  if (!draftReady.value || !tabId.value || !extracted.value || generating.value) return;
  if (draftTimer) clearTimeout(draftTimer);
  draftTimer = setTimeout(() => {
    void browser.runtime.sendMessage({
      type: 'save-instruction-draft', tabId: tabId.value, workId: extracted.value?.workId,
      instruction: instruction.value, guardrails: selectedGuardrails(), presetOrigin: presetOrigin.value, includeTagContext: includeTagContext.value, inlineMode: inlineMode.value,
      inlineInsertionLength: { minimumWords: inlineMinimumWords.value, maximumWords: inlineMaximumWords.value }
    });
  }, 300);
});

async function discoverPage(targetTabId: number, attempts = 4, delayMs = 150): Promise<PageInfo> {
  let lastError: unknown;
  let remainingAttempts = attempts;
  let lastAcquisitionStep = '';
  while (remainingAttempts > 0) {
    try {
      const response = await browser.tabs.sendMessage(targetTabId, { type: 'page-info' }) as PageInfo | undefined;
      if (!response?.extraction) throw new Error('The AO3 content script returned no page information.');
      if (response.acquisition) {
        acquisitionProgress.value = response.acquisition;
        const step = `${response.acquisition.completed}/${response.acquisition.total}`;
        remainingAttempts = step === lastAcquisitionStep ? remainingAttempts - 1 : attempts;
        lastAcquisitionStep = step;
        if (remainingAttempts > 0) {
          await new Promise((resolve) => setTimeout(resolve, delayMs));
          continue;
        }
        throw new Error('Complete-submission acquisition did not finish in time.');
      }
      acquisitionProgress.value = undefined;
      return response;
    } catch (error) {
      lastError = error;
      remainingAttempts -= 1;
      if (remainingAttempts > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

async function refreshPage(): Promise<void> {
  if (tabId.value) page.value = await browser.tabs.sendMessage(tabId.value, { type: 'page-info' }) as PageInfo;
}

async function reloadAo3Page(): Promise<void> {
  if (!tabId.value) return;
  error.value = 'Reloading the AO3 page…';
  canReloadAo3.value = false;
  try {
    await browser.tabs.reload(tabId.value);
    page.value = await discoverPage(tabId.value, 40, 250);
    const preferences = await browser.runtime.sendMessage({ type: 'get-preferences' }) as { paused: boolean; notesHidden: boolean };
    paused.value = preferences.paused;
    notesHidden.value = preferences.notesHidden;
    await initializeEligiblePage();
    await refreshProviderSummary();
    error.value = '';
  } catch {
    canReloadAo3.value = true;
    error.value = 'CanonShifter is still disconnected. Reload the extension from about:debugging, then try again.';
  }
}

async function enableFanFictionNet(): Promise<void> {
  if (!tabId.value || !fanFictionPageFamily.value) return;
  const family = fanFictionPageFamily.value;
  let granted = false;
  try {
    const permission = { origins: [`https://${family.hostname}/*`] };
    granted = await browser.permissions.request(permission);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : `${family.hostname} access could not be requested.`;
    return;
  }
  if (!granted) {
    error.value = `${family.hostname} access was not granted.`;
    return;
  }
  const result = await browser.runtime.sendMessage({
    type: 'enable-source-access',
    sourceId: 'fanfiction-net',
    pageFamilyId: family.id,
    tabId: tabId.value
  }) as { granted: boolean; enabled?: boolean };
  if (!result.granted || result.enabled === false) {
    error.value = `${family.hostname} access was not granted.`;
    return;
  }
  canEnableFanFictionNet.value = false;
  try {
    page.value = await discoverPage(tabId.value, 20, 150);
    const preferences = await browser.runtime.sendMessage({ type: 'get-preferences' }) as { paused: boolean; notesHidden: boolean };
    paused.value = preferences.paused;
    notesHidden.value = preferences.notesHidden;
    await initializeEligiblePage();
    await refreshProviderSummary();
    error.value = '';
  } catch {
    error.value = `Access is enabled, but CanonShifter cannot read this ${family.hostname} page. Reopen it and try again.`;
  }
}

async function enableLiterotica(): Promise<void> {
  if (!tabId.value) return;
  const permission = {
    origins: ['https://www.literotica.com/*', 'https://classic.literotica.com/*']
  };
  let granted = false;
  try {
    granted = await browser.permissions.request(permission);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Literotica access could not be requested.';
    return;
  }
  if (!granted) {
    error.value = 'Literotica access was not granted.';
    return;
  }
  const result = await browser.runtime.sendMessage({
    type: 'enable-source-access',
    sourceId: 'literotica',
    tabId: tabId.value
  }) as { granted: boolean; enabled?: boolean };
  if (!result.granted || result.enabled === false) {
    error.value = 'Literotica access was not enabled.';
    return;
  }
  canEnableLiterotica.value = false;
  connectingToReader.value = true;
  try {
    page.value = await discoverPage(tabId.value, 240, 250);
    connectingToReader.value = false;
    const preferences = await browser.runtime.sendMessage({ type: 'get-preferences' }) as { paused: boolean; notesHidden: boolean };
    paused.value = preferences.paused;
    notesHidden.value = preferences.notesHidden;
    await initializeEligiblePage();
    await refreshProviderSummary();
    error.value = '';
  } catch {
    connectingToReader.value = false;
    error.value = 'Access is enabled, but CanonShifter cannot read this Literotica story. Reopen it and try again.';
  }
}

async function generate(): Promise<void> {
  if (startingGeneration.value || !tabId.value || !page.value || page.value.extraction.status !== 'eligible') return;
  if (instructionIssue.value) {
    error.value = transformationInstructionError(instruction.value) ?? 'Enter a transformation instruction first.';
    return;
  }
  error.value = '';
  otherActive.value = undefined;
  startingGeneration.value = true;
  try {
    let inlineTarget: InlineEditTarget | undefined;
    if (inlineMode.value) {
      const targetStatus = await refreshInlineTarget();
      if (targetStatus?.status !== 'eligible') {
        error.value = targetStatus?.reason ?? 'Highlight one continuous passage inside the visible story before generating.';
        return;
      }
      inlineTarget = targetStatus.target;
    }
    const result = await browser.runtime.sendMessage({
      type: 'transform',
      tabId: tabId.value,
      extraction: page.value.extraction,
      instruction: instruction.value.trim(),
      guardrails: selectedGuardrails(),
      presetOrigin: presetOrigin.value,
      includeTagContext: includeTagContext.value,
      inlineTarget,
      ...(inlineTarget?.insertion ? { inlineInsertionLength: { minimumWords: inlineMinimumWords.value, maximumWords: inlineMaximumWords.value } } : {}),
      baselineState: page.value.state === 'Transformed' || page.value.state === 'Unsaved' ? page.value.state : 'Source',
      baselineHtml: page.value.displayHtml
    }) as { ok: boolean; error?: string; session?: GenerationSession; active?: GenerationSession } | undefined;
    if (!result) throw new Error('CanonShifter lost its background connection. Reopen the popup and try again.');
    if (!result.ok) {
      error.value = result.error ?? 'Transformation failed.';
      otherActive.value = result.active;
    } else if (!result.session) {
      error.value = 'Generation did not start. Reopen the popup and try again.';
    } else {
      session.value = result.session;
      includeTagContext.value = result.session.includeTagContext === true;
      if (inlineMode.value) inlineTargetStatus.value = { status: 'missing', reason: 'This selection is frozen for generation. Highlight another passage after it finishes.' };
    }
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'CanonShifter lost its background connection. Reopen the popup and try again.';
  } finally {
    startingGeneration.value = false;
  }
}

async function cancel(): Promise<void> {
  await browser.runtime.sendMessage({ type: 'cancel-transformation', tabId: tabId.value });
  await refreshGeneration();
}

async function refreshGeneration(): Promise<void> {
  if (!tabId.value || !extracted.value) return;
  now.value = Date.now();
  const response = await browser.runtime.sendMessage({
    type: 'get-generation-session', tabId: tabId.value, workId: extracted.value.workId
  }) as { session: GenerationSession } | undefined;
  session.value = response?.session;
  const retainedRangeJob = await browser.runtime.sendMessage({ type: 'get-range-job', workId: extracted.value.workId });
  rangeJob.value = isRangeJob(retainedRangeJob) ? retainedRangeJob : undefined;
  const providerStatus = await browser.runtime.sendMessage({ type: 'get-provider-operation-status' }) as { busy?: boolean } | undefined;
  providerOperationBusy.value = providerStatus?.busy === true;
  await refreshInstructionImprovement();
  if (extracted.value.entireWork || (session.value && session.value.status !== 'active')) {
    await refreshPage().catch(() => undefined);
  }
}

async function focusActiveTab(): Promise<void> {
  await browser.runtime.sendMessage({ type: 'focus-generation-tab' });
}

async function initializeEligiblePage(): Promise<void> {
  if (!tabId.value || !extracted.value) return;
  const [generation, draft, retainedPresets, retainedRangeJob, retainedImprovement, providerStatus] = await Promise.all([
    browser.runtime.sendMessage({ type: 'get-generation-session', tabId: tabId.value, workId: extracted.value.workId }) as Promise<{ session: GenerationSession } | undefined>,
    browser.runtime.sendMessage({ type: 'get-instruction-draft', tabId: tabId.value, workId: extracted.value.workId }) as Promise<{ instruction: string; guardrails?: TransformationGuardrails; presetOrigin?: PresetDraftOrigin; includeTagContext?: boolean; inlineMode?: boolean; inlineInsertionLength?: InlineInsertionLength }>,
    browser.runtime.sendMessage({ type: 'list-user-presets' }) as Promise<UserPreset[] | undefined>,
    browser.runtime.sendMessage({ type: 'get-range-job', workId: extracted.value.workId }) as Promise<RangeJob | undefined>,
    browser.runtime.sendMessage({
      type: 'get-instruction-improvement',
      workId: extracted.value.workId,
      scopeId: improvementScopeId.value
    }) as Promise<InstructionImprovement | undefined>,
    browser.runtime.sendMessage({ type: 'get-provider-operation-status' }) as Promise<{ busy?: boolean } | undefined>
  ]);
  userPresets.value = retainedPresets ?? [];
  session.value = generation?.session;
  rangeJob.value = isRangeJob(retainedRangeJob) ? retainedRangeJob : undefined;
  setInstructionImprovement(retainedImprovement);
  providerOperationBusy.value = providerStatus?.busy === true;
  instruction.value = generation?.session?.instruction ?? draft?.instruction ?? '';
  presetOrigin.value = generation?.session?.presetOrigin ?? draft?.presetOrigin;
  includeTagContext.value = tagContextAvailable.value && (generation?.session?.includeTagContext ?? draft?.includeTagContext ?? false);
  inlineMode.value = Boolean(generation?.session?.inlineTarget ?? draft?.inlineMode);
  inlineMinimumWords.value = draft?.inlineInsertionLength?.minimumWords ?? 0;
  inlineMaximumWords.value = draft?.inlineInsertionLength?.maximumWords ?? 1000;
  if (inlineMode.value && !generation?.session?.inlineTarget) await refreshInlineTarget();
  if (presetOrigin.value?.kind === 'user' && !userPresets.value.some(({ id }) => id === presetOrigin.value?.id)) {
    presetOrigin.value = undefined;
  }
  const restoredGuardrails = normalizeTransformationGuardrails(generation?.session?.guardrails ?? draft?.guardrails);
  aiChoosesLength.value = restoredGuardrails.length.aiChoice;
  maxLengthPercent.value = restoredGuardrails.length.maxPercent;
  minLengthPercent.value = restoredGuardrails.length.minPercent;
  dialogueGuardrail.value = restoredGuardrails.dialogue;
  strictGuardrail.value = restoredGuardrails.strict;
  styleFidelityGuardrail.value = restoredGuardrails.styleFidelity !== false;
  draftReady.value = true;
  if (session.value && session.value.status !== 'active') await refreshPage().catch(() => undefined);
  if (!pollTimer) pollTimer = setInterval(() => { void refreshGeneration(); }, 500);
}

function setInstructionImprovement(next: InstructionImprovement | undefined): void {
  const changed = next?.updatedAt !== instructionImprovement.value?.updatedAt
    || next?.status !== instructionImprovement.value?.status;
  instructionImprovement.value = next;
  if (changed && next?.status === 'completed') proposedInstruction.value = next.proposedInstruction ?? '';
}

async function refreshInstructionImprovement(): Promise<void> {
  if (!extracted.value) return;
  const retained = await browser.runtime.sendMessage({
    type: 'get-instruction-improvement',
    workId: extracted.value.workId,
    scopeId: improvementScopeId.value
  }) as InstructionImprovement | undefined;
  setInstructionImprovement(retained);
}

async function requestInstructionImprovement(): Promise<void> {
  if (!instruction.value.trim() || improvementActive.value || startingImprovement.value) return;
  replacingInstructionImprovement.value = instructionImprovement.value?.status === 'completed';
  replacingInstructionImprovementUpdatedAt.value = replacingInstructionImprovement.value
    ? instructionImprovement.value?.updatedAt
    : undefined;
  if (replacingInstructionImprovement.value
    && !globalThis.confirm('Replace the existing unapplied improved instruction with a new charged request?')) {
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
  if (!extracted.value || startingImprovement.value) return;
  error.value = '';
  startingImprovement.value = true;
  const targetContext = useImprovementTargetContext.value ? improvementTargetContext.value : undefined;
  try {
    await persistDraft();
    const result = await browser.runtime.sendMessage({
      type: 'start-instruction-improvement',
      workId: extracted.value.workId,
      scopeId: improvementScopeId.value,
      instruction: instruction.value.trim(),
      guardrails: selectedGuardrails(),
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
    error.value = cause instanceof Error ? cause.message : 'CanonShifter lost its background connection. Reopen the popup and try again.';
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
  if (!extracted.value || retained?.status !== 'completed' || !proposedInstruction.value.trim()) return;
  try {
    instructionImprovement.value = await browser.runtime.sendMessage({
      type: 'update-instruction-improvement',
      workId: extracted.value.workId,
      scopeId: improvementScopeId.value,
      proposedInstruction: proposedInstruction.value,
      expectedUpdatedAt: retained.updatedAt
    }) as InstructionImprovement;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'The edited improved instruction could not be retained.';
  }
}

async function applyInstructionImprovement(): Promise<void> {
  if (!tabId.value || !extracted.value || !proposedInstruction.value.trim()) return;
  if (improvementInapplicable.value) return;
  const stale = improvementStale.value;
  if (stale
    && !globalThis.confirm('The instruction changed after this proposal started. Replace the newer instruction with this proposal?')) return;
  await persistDraft();
  if (proposalTimer) await persistEditedProposal();
  const retained = instructionImprovement.value;
  if (retained?.status !== 'completed') return;
  const nextInstruction = proposedInstruction.value.trim();
  const result = await browser.runtime.sendMessage({
    type: 'apply-instruction-improvement',
    tabId: tabId.value,
    workId: extracted.value.workId,
    scopeId: improvementScopeId.value,
    proposedInstruction: nextInstruction,
    expectedProposalUpdatedAt: retained.updatedAt,
    expectedCurrentInstruction: instruction.value,
    expectedCurrentGuardrails: selectedGuardrails(),
    expectedCurrentTargetContext: currentImprovementTargetSnapshot.value,
    staleConfirmed: stale
  }) as { ok: boolean; error?: string } | undefined;
  if (!result?.ok) {
    error.value = result?.error ?? 'The improved instruction could not be applied.';
    return;
  }
  instruction.value = nextInstruction;
  presetOrigin.value = undefined;
  setInstructionImprovement(undefined);
  proposedInstruction.value = '';
  const providerStatus = await browser.runtime.sendMessage({ type: 'get-provider-operation-status' }) as { busy?: boolean } | undefined;
  providerOperationBusy.value = providerStatus?.busy === true;
}

async function discardInstructionImprovement(): Promise<void> {
  if (!extracted.value || improvementActive.value) return;
  if (proposalTimer) clearTimeout(proposalTimer);
  proposalTimer = undefined;
  await browser.runtime.sendMessage({
    type: 'discard-instruction-improvement',
    workId: extracted.value.workId,
    scopeId: improvementScopeId.value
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

async function persistDraft(): Promise<void> {
  if (!draftReady.value || !tabId.value || !extracted.value || generating.value) return;
  await browser.runtime.sendMessage({
    type: 'save-instruction-draft', tabId: tabId.value, workId: extracted.value.workId,
    instruction: instruction.value, guardrails: selectedGuardrails(), presetOrigin: presetOrigin.value, includeTagContext: includeTagContext.value, inlineMode: inlineMode.value,
    inlineInsertionLength: { minimumWords: inlineMinimumWords.value, maximumWords: inlineMaximumWords.value }
  });
}

async function refreshInlineTarget(): Promise<InlineTargetStatus | undefined> {
  if (!tabId.value) return undefined;
  try {
    const status = await browser.tabs.sendMessage(tabId.value, { type: 'get-inline-selection' }) as InlineTargetStatus;
    inlineTargetStatus.value = status;
    return status;
  } catch {
    const status: InlineTargetStatus = { status: 'ineligible', reason: 'CanonShifter could not map the current selection. Reopen the story and select it again.' };
    inlineTargetStatus.value = status;
    return status;
  }
}

async function toggleInlineMode(): Promise<void> {
  if (inlineMode.value) await refreshInlineTarget();
  else inlineTargetStatus.value = undefined;
}

async function togglePaused(): Promise<void> {
  paused.value = !paused.value;
  await browser.runtime.sendMessage({ type: 'set-paused', paused: paused.value });
}

async function toggleNotes(): Promise<void> {
  notesHidden.value = !notesHidden.value;
  await browser.runtime.sendMessage({ type: 'set-notes-hidden', hidden: notesHidden.value });
  if (tabId.value) await browser.tabs.sendMessage(tabId.value, { type: 'set-notes-hidden', hidden: notesHidden.value });
}

async function showSource(): Promise<void> {
  if (tabId.value && extracted.value) {
    await browser.runtime.sendMessage({ type: 'set-page-presentation', tabId: tabId.value, workId: extracted.value.workId, presentation: 'Source' });
    await refreshPage();
  }
}

async function showTransformed(): Promise<void> {
  if (tabId.value && extracted.value) {
    await browser.runtime.sendMessage({ type: 'set-page-presentation', tabId: tabId.value, workId: extracted.value.workId, presentation: 'Transformed' });
    await refreshPage();
  }
}

async function toggleEnabled(event: Event): Promise<void> {
  if (!tabId.value || !extracted.value || !hasSavedWork.value) return;
  const enabled = (event.target as HTMLInputElement).checked;
  await browser.runtime.sendMessage({ type: 'set-transformation-enabled', tabId: tabId.value, workId: extracted.value.workId, enabled });
  await refreshPage();
}

async function refreshProviderSummary(): Promise<void> {
  providerReady.value = false;
  try {
    const response = await browser.runtime.sendMessage({ type: 'refresh-provider-model' }) as typeof providerSummary.value;
    if (response?.provider || response?.warning) providerSummary.value = response;
  } catch {
    providerSummary.value = { available: false, pricingKnown: false, warning: 'Provider metadata could not be loaded. Reopen CanonShifter or check settings.' };
  } finally {
    providerReady.value = true;
  }
}

async function toggleSource(event: Event): Promise<void> {
  const checked = (event.target as HTMLInputElement).checked;
  if (checked) await showSource();
  else await showTransformed();
}

function applyPreset(event: Event): void {
  const select = event.target as HTMLSelectElement;
  const [kind, id] = select.value.split(':') as ['builtin' | 'user', string];
  const preset = kind === 'builtin'
    ? TRANSFORMATION_PRESETS.find((candidate) => candidate.id === id)
    : userPresets.value.find((candidate) => candidate.id === id);
  if (!preset) { select.value = presetValue.value; return; }
  if (draftHasManualChanges.value && !globalThis.confirm('Replace the modified instruction draft and guardrails with this preset?')) {
    select.value = presetValue.value;
    return;
  }
  instruction.value = preset.instruction;
  aiChoosesLength.value = preset.guardrails.length.aiChoice;
  maxLengthPercent.value = preset.guardrails.length.maxPercent;
  minLengthPercent.value = preset.guardrails.length.minPercent;
  dialogueGuardrail.value = preset.guardrails.dialogue;
  strictGuardrail.value = preset.guardrails.strict;
  styleFidelityGuardrail.value = preset.guardrails.styleFidelity !== false;
  presetOrigin.value = {
    kind, id: preset.id, name: kind === 'builtin' ? (preset as typeof TRANSFORMATION_PRESETS[number]).label : (preset as UserPreset).name,
    revision: kind === 'user' ? (preset as UserPreset).revision : undefined,
    instruction: preset.instruction, guardrails: cloneGuardrails(preset.guardrails)
  };
}

async function openPresetLibrary(mode: 'manage' | 'create' | 'update'): Promise<void> {
  await persistDraft();
  if (mode === 'manage') {
    await browser.runtime.sendMessage({ type: 'open-preset-library', mode });
    return;
  }
  const origin = presetOrigin.value;
  await browser.runtime.sendMessage({
    type: 'open-preset-library', mode,
    ...(mode === 'update' && origin?.kind === 'user' ? { presetId: origin.id, expectedRevision: origin.revision } : {}),
    input: {
      name: mode === 'update' && origin?.kind === 'user' ? origin.name : '',
      instruction: instruction.value,
      guardrails: cloneGuardrails(selectedGuardrails())
    }
  });
}

async function deleteTransformation(): Promise<void> {
  if (!extracted.value || !hasSavedWork.value || !confirm('Delete all saved chapter transformations for this work?')) return;
  await browser.runtime.sendMessage({ type: 'delete-transformation', workId: extracted.value.workId });
  await showSource();
  await refreshPage();
}

async function openRangeWorkspace(): Promise<void> {
  if (rangeJobOpen.value) {
    await browser.runtime.sendMessage({ type: 'reopen-range-workspace', workId: rangeJob.value?.workId });
    return;
  }
  if (!tabId.value || !extracted.value) return;
  error.value = '';
  try {
    const prepared = await prepareEntireWork() as {
      snapshot: import('../../src/range/service').ChapteredWorkSnapshot;
      currentChapterId: string;
    };
    await browser.runtime.sendMessage({
      type: 'open-range-workspace', snapshot: prepared.snapshot,
      currentChapterId: prepared.currentChapterId, sourceTabId: tabId.value
    });
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'CanonShifter could not prepare this entire work.';
  }
}

async function prepareEntireWork(): Promise<unknown> {
  if (!tabId.value) throw new Error('The source tab is no longer available.');
  const targetTabId = tabId.value;
  const extraction = extracted.value;
  if (extraction?.sourceId && ['fanfiction-net', 'literotica'].includes(extraction.sourceId)) {
    const total = (extraction as typeof extraction & { inventory?: { count?: number } }).inventory?.count;
    acquisitionProgress.value = { completed: 1, total: total ?? Math.max(1, extraction.chapters.length) };
    acquisitionTimer = setInterval(() => {
      void browser.tabs.sendMessage(targetTabId, { type: 'get-work-acquisition' })
        .then((progress) => {
          if (progress) acquisitionProgress.value = progress as typeof acquisitionProgress.value;
        })
        .catch(() => undefined);
    }, 200);
  }
  try {
    return await browser.tabs.sendMessage(targetTabId, { type: 'prepare-range-snapshot' });
  } finally {
    if (acquisitionTimer) clearInterval(acquisitionTimer);
    acquisitionTimer = undefined;
    acquisitionProgress.value = undefined;
  }
}

async function cancelAcquisition(): Promise<void> {
  if (!tabId.value) return;
  await browser.tabs.sendMessage(tabId.value, { type: 'cancel-work-acquisition' }).catch(() => undefined);
}

async function openVersionHistory(): Promise<void> {
  if (!tabId.value || !extracted.value || !historyAvailable.value) return;
  try {
    const prepared = await prepareEntireWork() as { snapshot: import('../../src/range/service').ChapteredWorkSnapshot; currentChapterId: string };
    await browser.runtime.sendMessage({
      type: 'open-version-history', workId: prepared.snapshot.workId, workTitle: prepared.snapshot.workTitle,
      chapters: prepared.snapshot.chapters.map(({ chapterId, ordinal, title, fingerprint }) => ({ chapterId, ordinal, title, fingerprint })),
      currentChapterId: prepared.currentChapterId, sourceTabId: tabId.value
    });
  } catch (cause) { error.value = cause instanceof Error ? cause.message : 'CanonShifter could not prepare version history.'; }
}

async function openExportWorkspace(): Promise<void> {
  if (!tabId.value || !extracted.value) return;
  await browser.runtime.sendMessage({
    type: 'open-export-workspace', workId: extracted.value.workId,
    currentChapterId: extracted.value.currentChapterId, sourceTabId: tabId.value
  });
}

function formatElapsed(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return minutes ? `${minutes}m ${remainder}s` : `${remainder}s`;
}

function isRangeJob(value: unknown): value is RangeJob {
  return Boolean(value && typeof value === 'object'
    && typeof (value as { status?: unknown }).status === 'string'
    && (value as { chapterStates?: unknown }).chapterStates
    && typeof (value as { chapterStates?: unknown }).chapterStates === 'object');
}

function formatUsd(value: number): string {
  return value < 0.01 ? `$${value.toFixed(6)}` : `$${value.toFixed(2)}`;
}

function usageText(usage: TokenUsage): string {
  return [
    usage.promptTokens !== undefined ? `${usage.promptTokens.toLocaleString()} prompt` : '',
    usage.completionTokens !== undefined ? `${usage.completionTokens.toLocaleString()} completion` : '',
    usage.totalTokens !== undefined ? `${usage.totalTokens.toLocaleString()} total` : '',
    usage.cachedTokens !== undefined ? `${usage.cachedTokens.toLocaleString()} cached` : '',
    usage.reasoningTokens !== undefined ? `${usage.reasoningTokens.toLocaleString()} reasoning` : ''
  ].filter(Boolean).join(' · ');
}
</script>

<template>
  <main>
    <header><h1>CanonShifter</h1><button @click="togglePaused">{{ paused ? 'Resume' : 'Pause' }}</button></header>
    <div v-if="connectingToReader" class="reader-acquisition" role="status" aria-live="polite">
      <div class="acquisition-progress">
        <p class="progress">Reading the complete Literotica submission<span v-if="acquisitionProgress"> · {{ acquisitionProgress.completed }} of {{ acquisitionProgress.total }} pages</span>…</p>
        <progress
          data-testid="reader-acquisition-progress"
          :value="acquisitionProgress?.completed"
          :max="acquisitionProgress?.total ?? 1"
          aria-label="Complete Literotica submission reading progress"
        ></progress>
      </div>
      <button v-if="acquisitionProgress" data-testid="cancel-reader-acquisition" @click="cancelAcquisition">Cancel</button>
    </div>
    <template v-else-if="error">
      <p class="error">{{ error }}</p>
      <button v-if="canReloadAo3" data-testid="reload-ao3" @click="reloadAo3Page">Reload AO3 page</button>
      <button
        v-if="canEnableFanFictionNet && fanFictionPageFamily"
        :data-testid="fanFictionPageFamily.id === 'fanfiction-net-mobile' ? 'enable-fanfiction-net-mobile' : 'enable-fanfiction-net'"
        @click="enableFanFictionNet"
      >
        Enable {{ fanFictionPageFamily.hostname }}
      </button>
      <button v-if="canEnableLiterotica" data-testid="enable-literotica" @click="enableLiterotica">
        Enable Literotica
      </button>
      <button v-if="otherActive" @click="focusActiveTab">Focus work {{ otherActive.workId }}</button>
    </template>
    <template v-else-if="eligible">
      <p class="status">{{ displayState }}</p>
      <div v-if="acquisitionProgress" class="range-summary" role="status" aria-live="polite">
        <div class="acquisition-progress"><p>Preparing chapters · {{ acquisitionProgress.completed }} of {{ acquisitionProgress.total }}</p><progress :value="acquisitionProgress.completed" :max="acquisitionProgress.total" aria-label="Work preparation progress"></progress></div>
        <button data-testid="cancel-work-acquisition" @click="cancelAcquisition">Cancel</button>
      </div>
      <p v-if="session" class="progress" role="status" aria-live="polite"><span v-if="generating" class="spinner" aria-hidden="true"></span>{{ progressText }}</p>
      <div v-if="rangeJobOpen" class="range-summary" role="status" aria-live="polite"><p>Multi-chapter job · {{ rangeProgress }}</p><button data-testid="open-active-range" @click="openRangeWorkspace">Open job</button></div>
      <label><input data-testid="show-source" type="checkbox" :checked="sourceVisible" :disabled="controlsLocked || paused || !hasSavedWork || !savedWorkEnabled || (page?.state === 'Stale' && !page?.chapterResults?.length)" @change="toggleSource"> Show source</label>
      <label v-if="hasSavedWork"><input data-testid="transformation-enabled" type="checkbox" :checked="savedWorkEnabled" :disabled="controlsLocked" @change="toggleEnabled"> Apply automatically on future visits</label>
      <button v-if="hasSavedWork" :disabled="controlsLocked" @click="deleteTransformation">Delete saved transformation</button>
      <label><input type="checkbox" :checked="notesHidden" :disabled="controlsLocked" @change="toggleNotes"> Hide author notes</label>
      <span data-testid="tag-context-control" :title="tagContextTooltip"><label><input v-model="includeTagContext" data-testid="include-tag-context" type="checkbox" :disabled="controlsLocked || !tagContextAvailable"> {{ contextControlLabel }}</label></span>
      <label class="presets" for="transformation-preset">Preset
        <select id="transformation-preset" data-testid="transformation-preset" :value="presetValue" :disabled="controlsLocked" @change="applyPreset">
          <option value="">Custom</option>
          <optgroup label="Built-in">
            <option v-for="preset in TRANSFORMATION_PRESETS" :key="preset.id" :value="`builtin:${preset.id}`">{{ preset.label }}</option>
          </optgroup>
          <optgroup v-if="userPresets.length" label="Yours">
            <option v-for="preset in userPresets" :key="preset.id" :value="`user:${preset.id}`">{{ preset.name }}</option>
          </optgroup>
        </select>
      </label>
      <div class="preset-meta"><span>{{ presetOrigin?.name || 'Custom' }}<span v-if="presetModified"> · Modified</span></span><span class="preset-actions"><button v-if="instruction.trim()" data-testid="save-as-preset" :disabled="controlsLocked" @click="openPresetLibrary('create')">Save as preset…</button><button v-if="presetOrigin?.kind === 'user' && presetModified" data-testid="update-preset" :disabled="controlsLocked" @click="openPresetLibrary('update')">Update preset…</button><button data-testid="manage-presets" :disabled="controlsLocked" @click="openPresetLibrary('manage')">Manage presets…</button></span></div>
      <label for="instruction">Transformation instruction</label>
      <p class="status">Transformation base: {{ selectedChapterVersion ? `V${selectedChapterVersion.versionNumber}` : 'Source' }}</p>
      <textarea id="instruction" v-model="instruction" :disabled="controlsLocked" rows="5" placeholder="Describe the change you want"></textarea>
      <p v-if="instructionValidationError" class="error" role="alert">{{ instructionValidationError }}</p>
      <fieldset class="inline-edit-controls" data-testid="inline-edit-controls">
        <legend title="Restrict this transformation to one exact selection in the visible story while saving the result as a complete chapter version.">Inline editing</legend>
        <label class="inline-control" title="Highlight one continuous passage in the visible story. Highlight a space to insert text at that position.">
          <input v-model="inlineMode" data-testid="inline-editing-mode" type="checkbox" :disabled="controlsLocked" @change="toggleInlineMode">
          Inline editing mode
        </label>
        <template v-if="inlineMode">
          <p v-if="inlineTargetStatus?.status === 'eligible'" class="inline-target-status" role="status">
            Selected {{ inlineTargetStatus.target.selectedWords.toLocaleString() }} {{ inlineTargetStatus.target.selectedWords === 1 ? 'word' : 'words' }} from {{ inlineTargetStatus.target.baseKind === 'version' ? 'the visible transformed version' : 'Source' }}: “{{ inlineTargetStatus.target.preview }}”
          </p>
          <p v-else class="error" role="alert">{{ inlineTargetStatus?.reason || 'Highlight one continuous passage inside the visible story.' }}</p>
          <div v-if="inlineTargetStatus?.status === 'eligible' && inlineTargetStatus.target.insertion" class="inline-insertion-length" title="You highlighted a space, so set the word limits for the text you want to add.">
            <label>Minimum new words <input v-model.number="inlineMinimumWords" type="number" min="0" :max="inlineMaximumWords"></label>
            <label>Maximum new words <input v-model.number="inlineMaximumWords" type="number" :min="inlineMinimumWords" max="100000"></label>
          </div>
          <button type="button" :disabled="controlsLocked" title="Capture the selection currently highlighted in the story." @click="refreshInlineTarget">Refresh selection</button>
          <p class="inline-help">The AI can change only the highlighted text. It sees the surrounding passage for context. Highlight a space to insert new text there.</p>
        </template>
      </fieldset>
      <fieldset data-testid="prompt-improvement-controls" class="prompt-improvement-controls">
        <legend title="These controls configure a separate AI request that improves the instruction before story generation.">AI prompt improvement</legend>
        <label class="inline-control" :title="inlineMode ? 'Include the selected passage and nearby context in this prompt-improvement request.' : 'Include the current chapter in this prompt-improvement request.'">
          <input v-model="useImprovementTargetContext" data-testid="improvement-target-context" type="checkbox" :disabled="controlsLocked || improvementActive || startingImprovement">
          {{ inlineMode ? 'Use inline selection and nearby context' : 'Use current chapter as context' }}
        </label>
        <p v-if="useImprovementTargetContext && !improvementFits" class="error" role="alert">This chapter is too large for the selected model. Choose a larger context profile or leave chapter context off.</p>
        <span class="improve-button-tooltip" title="Ask your AI provider to make this instruction clearer. Story context is sent only when the box above is checked. Your provider may charge for this request.">
          <button
            data-testid="improve-instruction"
            :disabled="paused || controlsLocked || providerOperationBusy || improvementActive || startingImprovement || Boolean(instructionIssue) || !providerReady || !providerSummary?.provider || providerSummary.available === false || !improvementFits"
            @click="requestInstructionImprovement"
          >
            {{ improvementActive || startingImprovement ? 'Improving prompt…' : 'Improve prompt with AI…' }}
          </button>
        </span>
      </fieldset>
      <p v-if="improvementActive" class="progress" role="status" aria-live="polite"><span class="spinner" aria-hidden="true"></span>Improving instruction…</p>
      <section v-else-if="instructionImprovement?.status === 'failed'" class="improvement-panel" aria-labelledby="improvement-failed-heading">
        <h2 id="improvement-failed-heading">Instruction improvement failed</h2>
        <p class="error">{{ instructionImprovement.error }}</p>
        <div class="dialog-actions">
          <button @click="requestInstructionImprovement">Try again…</button>
          <button @click="discardInstructionImprovement">Dismiss</button>
        </div>
      </section>
      <section v-else-if="instructionImprovement?.status === 'completed'" class="improvement-panel" aria-labelledby="improvement-preview-heading">
        <h2 id="improvement-preview-heading">Improved instruction preview</h2>
        <p v-if="improvementGuardrailsChanged" class="error" role="alert">The transformation guardrails changed after this proposal started. Request a new improvement for the current controls.</p>
        <p v-else-if="improvementTargetChanged" class="error" role="alert">The current chapter or its transformation base changed after this proposal started. Request a new improvement for the current chapter.</p>
        <p v-else-if="improvementStale" class="warning" role="alert">The instruction changed after this proposal started. Applying it will replace the newer instruction; guardrails will remain unchanged.</p>
        <label>Current instruction
          <textarea :value="instruction" readonly rows="4"></textarea>
        </label>
        <label>Improved instruction
          <textarea v-model="proposedInstruction" data-testid="improved-instruction" rows="6" maxlength="10000" @input="scheduleProposalPersistence"></textarea>
        </label>
        <div class="dialog-actions">
          <button class="primary" data-testid="apply-improved-instruction" :disabled="controlsLocked || improvementInapplicable || !proposedInstruction.trim()" @click="applyInstructionImprovement">{{ improvementStale ? 'Replace current instruction' : 'Use improved instruction' }}</button>
          <button @click="discardInstructionImprovement">Keep current instruction</button>
        </div>
      </section>
      <fieldset class="guardrails" :disabled="controlsLocked">
        <legend>Transformation guardrails</legend>
        <div class="length-heading"><span>Length</span><label><input v-model="aiChoosesLength" data-testid="ai-length-choice" type="checkbox"> AI’s choice</label></div>
        <div class="length-sliders" :class="{ disabled: aiChoosesLength }">
          <label>Minimum <output>{{ minLengthPercent }}%</output>
            <input v-model.number="minLengthPercent" data-testid="min-length-percent" type="range" :min="MIN_LENGTH_PERCENT" :max="MAX_LENGTH_PERCENT" step="5" :disabled="aiChoosesLength" @input="keepLengthRangeOrdered('min')">
          </label>
          <label>Maximum <output>{{ maxLengthPercent }}%</output>
            <input v-model.number="maxLengthPercent" data-testid="max-length-percent" type="range" :min="MIN_LENGTH_PERCENT" :max="MAX_LENGTH_PERCENT" step="5" :disabled="aiChoosesLength" @input="keepLengthRangeOrdered('max')">
          </label>
        </div>
        <label>Dialogue
          <select v-model="dialogueGuardrail" data-testid="dialogue-guardrail">
            <option value="preserve-meaning">Preserve meaning</option>
            <option value="verbatim">Keep verbatim</option>
            <option value="allow-rewrite">Allow rewriting</option>
          </select>
        </label>
        <label><input v-model="strictGuardrail" data-testid="strict-guardrail" type="checkbox"> Change only what the instruction requires</label>
        <label><input v-model="styleFidelityGuardrail" data-testid="style-fidelity-guardrail" type="checkbox"> Preserve source writing style</label>
      </fieldset>
      <div v-if="displayedReceipt?.receipt && !instruction.trim()" class="estimate receipt" aria-label="Saved transformation receipt">
        <p>Saved receipt · {{ displayedReceipt.provider }} · {{ displayedReceipt.model }}</p>
        <p>{{ usageText(displayedReceipt.receipt.usage) || 'Token usage unavailable' }}</p>
        <p v-if="displayedReceipt.receipt.calculatedTokenCostUsd !== undefined">Calculated token cost: {{ formatUsd(displayedReceipt.receipt.calculatedTokenCostUsd) }}</p>
        <p v-else>Charge unavailable.</p>
      </div>
      <div v-else class="estimate" aria-label="Generation estimate">
        <span data-testid="popup-width-anchor" class="popup-width-anchor" aria-hidden="true">Estimated input: 00,000 tokens · Reserved output: 00,000 tokens.</span>
        <p>{{ providerOrigin }} · {{ providerSummary?.provider?.model || 'No model' }}</p>
        <p>Estimated input: {{ estimate.toLocaleString() }} tokens<span v-if="budget"> · Reserved output: {{ budget.reservedOutputTokens.toLocaleString() }} tokens</span>.</p><p v-if="sectionPlan">Sectioned generation · {{ sectionPlan.sections.length }} sections.</p>
        <p v-if="providerOutputLimitDisclosure" data-testid="provider-output-limit">{{ providerOutputLimitDisclosure }}</p>
        <p v-if="maximumCost !== undefined">Estimated cost: up to {{ formatUsd(maximumCost) }}</p><p v-else>Cost unknown. Check your provider.</p>
        <p v-if="thinkingRouteSelected">Thinking route selected. It may take longer than the standard MiMo route for routine transformations.</p>
        <p v-if="longContextPricingRisk">Long-context pricing may apply above the provider’s model-specific threshold; verify the current NanoGPT rate before generating.</p>
        <p v-if="providerSummary?.warning">{{ providerSummary.warning }}</p>
      </div>
      <button v-if="generating" class="cancel" @click="cancel"><span class="button-content"><span class="spinner" aria-hidden="true"></span><span>Cancel generation</span></span></button>
      <span v-else :title="literoticaSubmissionTooltip">
        <button data-testid="generate" class="primary" :disabled="paused || rangeJobOpen || providerOperationBusy || improvementActive || startingImprovement || startingGeneration || Boolean(instructionIssue) || !providerReady || providerSummary?.available === false || (inlineMode && inlineTargetStatus?.status !== 'eligible') || (budget?.fits === false && !sectionPlan)" @click="generate">{{ startingGeneration ? 'Starting…' : providerReady ? 'Generate' : 'Refreshing model…' }}</button>
      </span>
      <button :title="inlineMode ? 'Turn off Inline editing mode before opening the multi-chapter workspace.' : literoticaSubmissionTooltip" :disabled="controlsLocked || paused || inlineMode" data-testid="open-range-workspace" @click="openRangeWorkspace">Transform multiple chapters…</button>
      <button data-testid="open-version-history" :disabled="!historyAvailable" @click="openVersionHistory">Version history…</button>
      <button data-testid="open-export-workspace" @click="openExportWorkspace">Export reading copy…</button>
      <div class="popup-footer">
        <a href="/options.html" target="_blank">Settings, provider, backups</a>
        <p data-testid="word-count-summary" class="word-count-summary" :title="literoticaSubmissionTooltip">
          <span>Source {{ visibleWordCounts.sourceWords.toLocaleString() }} {{ visibleWordCounts.sourceWords === 1 ? 'word' : 'words' }}</span>
          <template v-if="'readingWords' in visibleWordCounts">
            <span aria-hidden="true">→</span>
            <span>Reading {{ visibleWordCounts.readingWords.toLocaleString() }} {{ visibleWordCounts.readingWords === 1 ? 'word' : 'words' }}</span>
            <span class="word-count-difference" :data-direction="visibleWordCounts.direction">{{ wordCountDifferenceLabel(visibleWordCounts) }}</span>
          </template>
        </p>
      </div>
      <div v-if="chargeConfirmationOpen" class="modal-backdrop">
        <section data-testid="improvement-charge-dialog" class="modal" role="dialog" aria-modal="true" aria-labelledby="improvement-charge-heading">
          <h2 id="improvement-charge-heading">Improve this prompt with AI?</h2>
          <p>This sends your instruction and guardrails<span v-if="useImprovementTargetContext">, plus {{ inlineMode ? 'the selected passage and nearby context' : 'the current chapter' }}</span>, to your AI provider.</p>
          <p v-if="improvementMaximumCost !== undefined">Estimated cost: up to {{ formatUsd(improvementMaximumCost) }}.</p>
          <p v-else>Cost unknown. Check your provider before continuing.</p>
          <label><input v-model="suppressImprovementCharge" data-testid="suppress-improvement-charge" type="checkbox"> Don’t show me again</label>
          <div class="dialog-actions">
            <button class="primary" data-testid="confirm-improvement" @click="confirmInstructionImprovement">Continue</button>
            <button @click="cancelInstructionImprovementConfirmation">Cancel</button>
          </div>
        </section>
      </div>
    </template>
    <section v-else-if="rangeJobOpen && readerDetached" class="range-summary" role="status" aria-live="polite">
      <p>Multi-chapter job · {{ rangeProgress }}</p>
      <p>The story tab was closed, but the job is still saved.</p>
      <button data-testid="open-detached-range" @click="openRangeWorkspace">Open job</button>
    </section>
    <p v-else-if="page?.extraction.status === 'ineligible'">This work is not eligible: {{ page.extraction.reason }}.</p>
    <p v-else>Open a supported story.</p>
  </main>
</template>

<style>
:global(body) { margin: 0; min-width: 320px; font: 14px system-ui; color: #241d18; background: #fffaf3; }
main { display: grid; gap: .7rem; padding: 1rem; }
.popup-footer { display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: .5rem 1rem; }
.word-count-summary { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: .25rem .4rem; margin: 0; color: #63584e; font-size: .85rem; }
.word-count-difference[data-direction="larger"] { color: #245f91; }
.word-count-difference[data-direction="smaller"] { color: #8a5200; }
.word-count-difference[data-direction="same"] { color: #63584e; }
.range-summary { display: flex; justify-content: space-between; align-items: center; gap: .5rem; padding: .5rem; border: 1px solid #c9bdb2; border-radius: .3rem; background: #fff; }
.range-summary p { margin: 0; }
.reader-acquisition { display: flex; align-items: end; gap: .5rem; }
.acquisition-progress { display: grid; gap: .35rem; min-width: 0; width: 100%; }
.acquisition-progress progress { display: block; width: 100%; height: .7rem; overflow: hidden; border: 1px solid #a99b90; border-radius: 999px; background: #eadfd6; accent-color: #7a263a; }
.acquisition-progress progress::-moz-progress-bar { border-radius: 999px; background: #7a263a; }
.improvement-panel, .modal { display: grid; gap: .55rem; padding: .7rem; border: 1px solid #c9bdb2; border-radius: .3rem; background: #fff; }
.improvement-panel h2, .modal h2 { margin: 0; font-size: 1rem; }
.improvement-panel label { display: grid; gap: .25rem; }
.prompt-improvement-controls { display: grid; gap: .55rem; margin: 0; padding: .65rem; border: 1px solid #9d9187; background: #fffdf9; }
.inline-edit-controls { display: grid; gap: .5rem; margin: 0; padding: .65rem; border: 1px solid #9d9187; background: #fffdf9; }
.inline-edit-controls legend { padding: 0 .3rem; color: #63584e; font-size: .9rem; }
.inline-edit-controls p { margin: 0; }
.inline-target-status { color: #315d3b; }
.inline-help { color: #63584e; font-size: .85rem; }
.inline-insertion-length { display: grid; grid-template-columns: 1fr 1fr; gap: .5rem; }
.inline-insertion-length label { display: grid; gap: .25rem; }
.button-content { display: inline-flex; align-items: center; justify-content: center; gap: .55rem; }
.prompt-improvement-controls legend { padding: 0 .3rem; color: #63584e; font-size: .9rem; }
.prompt-improvement-controls button, .improve-button-tooltip { display: block; width: 100%; }
.prompt-improvement-controls p { margin: 0; }
.inline-control { display: flex; align-items: center; gap: .4rem; }
.dialog-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: .45rem; }
.warning { margin: 0; color: #8a5200; }
.popup-width-anchor { display: block; height: 0; overflow: hidden; visibility: hidden; white-space: nowrap; }
.modal-backdrop { position: fixed; inset: 0; display: grid; place-items: center; padding: 1rem; background: rgb(36 29 24 / .45); z-index: 10; }
.modal { width: min(28rem, calc(100vw - 2rem)); box-sizing: border-box; box-shadow: 0 .5rem 2rem rgb(36 29 24 / .25); }
.modal p { margin: 0; }
header { display: flex; justify-content: space-between; align-items: center; gap: 1rem; }
h1 { font-size: 1.05rem; margin: 0; } button, textarea, select { font: inherit; } button { cursor: pointer; } button:disabled, textarea:disabled, select:disabled { cursor: not-allowed; opacity: .6; } textarea { resize: vertical; } .presets, .guardrails > label, .length-sliders label { display: grid; gap: .25rem; } .preset-meta { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: .35rem; color: #63584e; font-size: .85rem; } .preset-actions { display: flex; flex-wrap: wrap; gap: .35rem; } .preset-actions button { padding: .25rem .4rem; } .guardrails { display: grid; gap: .55rem; margin: 0; padding: .65rem; } .guardrails > label:last-child, .length-heading, .length-heading label { display: flex; align-items: center; } .length-heading { justify-content: space-between; gap: .75rem; } .length-sliders { display: grid; grid-template-columns: 1fr 1fr; gap: .6rem; } .length-sliders output { justify-self: end; margin-top: -1.25rem; } .length-sliders input { width: 100%; margin: 0; } .length-sliders.disabled { opacity: .45; } .primary, .cancel { background: #7a263a; color: white; border: 0; border-radius: .3rem; padding: .55rem; } .cancel { display: flex; align-items: center; justify-content: center; gap: .55rem; background: #571a28; } .error { color: #8a1f11; } .status, .estimate, .progress { margin: 0; color: #63584e; font-size: .9rem; } .estimate p { margin: .15rem 0; } .receipt { border-left: 3px solid #7a263a; padding-left: .55rem; } .progress { display: flex; align-items: center; gap: .45rem; } .spinner { display: inline-block; flex: 0 0 auto; box-sizing: border-box; width: .8rem; height: .8rem; border: 2px solid currentColor; border-right-color: transparent; border-radius: 50%; animation: spin .8s linear infinite; } @keyframes spin { to { transform: rotate(360deg); } } @media (prefers-reduced-motion: reduce) { .spinner { animation: none; border-right-color: currentColor; } }
</style>
