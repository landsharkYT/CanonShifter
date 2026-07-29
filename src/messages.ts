import type { PageExtraction } from './adapters/types';
import type { ProviderSettings, SavedTransformation, TransformationReceipt } from './retention/service';
import type { TransformationGuardrails } from './transformation/service';
import type { ContextProfile } from './provider/context-profile';
import type { UserPresetInput } from './presets';
import type { ChapteredWorkSnapshot, RangeJob } from './range/service';
import type { ChapterVersion, ReadingSelection, SavedChapterResult } from './storage/story-data';
import type { ExportFormat, ExportScope } from './export/reading';
import type { PageFamilyIdentity, SourceIdentity } from './adapters/types';
import type { InlineEditTarget, InlineInsertionLength, InlineTargetStatus } from './inline-editing';

export interface PresetDraftOrigin {
  kind: 'builtin' | 'user';
  id: string;
  name: string;
  revision?: number;
  instruction: string;
  guardrails: TransformationGuardrails;
}

export type GenerationPhase = 'sending' | 'waiting' | 'writing' | 'finalizing' | 'saving';
export type GenerationStatus = 'active' | 'completed' | 'failed' | 'cancelled';

export interface GenerationSession {
  id: string;
  tabId: number;
  workId: string;
  pageFamilyId?: PageFamilyIdentity;
  instruction: string;
  guardrails?: TransformationGuardrails;
  phase: GenerationPhase;
  status: GenerationStatus;
  startedAt: number;
  updatedAt: number;
  characterCount: number;
  error?: string;
  receipt?: TransformationReceipt;
  presetOrigin?: PresetDraftOrigin;
  includeTagContext?: boolean;
  inlineTarget?: InlineEditTarget;
}

export type RuntimeMessage =
  | { type: 'restore'; extraction: Extract<PageExtraction, { status: 'eligible' }> }
  | { type: 'prepare-range-snapshot' }
  | { type: 'get-inline-selection' }
  | { type: 'prepare-export-snapshot'; scope?: ExportScope }
  | { type: 'get-work-acquisition' }
  | { type: 'cancel-work-acquisition' }
  | { type: 'open-range-workspace'; snapshot: ChapteredWorkSnapshot; currentChapterId: string; sourceTabId?: number }
  | { type: 'open-export-workspace'; workId: string; currentChapterId: string; sourceTabId?: number }
  | { type: 'get-export-workspace-state'; scope: ExportScope; includeNotes: boolean }
  | { type: 'create-reading-export'; scope: ExportScope; includeNotes: boolean; format: ExportFormat; expectedKey: string }
  | { type: 'open-version-history'; workId: string; workTitle?: string; chapters: Array<{ chapterId: string; ordinal: number; title: string; fingerprint: string }>; currentChapterId: string; sourceTabId?: number }
  | { type: 'get-version-history-state' }
  | { type: 'select-chapter-version'; workId: string; chapterId: string; versionId?: string; sourceTabId?: number }
  | { type: 'delete-version-branch'; versionId: string }
  | { type: 'generate-from-version'; workId: string; chapterId: string; versionId: string; sourceTabId?: number }
  | { type: 'chapter-selection-changed'; workId: string; chapterId: string; result?: ChapterVersion }
  | { type: 'get-range-workspace-state' }
  | { type: 'get-retained-range-job' }
  | { type: 'acquire-range-snapshot'; workId: string }
  | { type: 'reopen-range-workspace'; workId?: string }
  | { type: 'start-range-job'; snapshot: ChapteredWorkSnapshot; startChapterId: string; endChapterId: string; instruction: string; guardrails?: TransformationGuardrails; verifyAdherence: boolean; contextBasis: 'current-reading' | 'published-source'; includeTagContext?: boolean; spendingCapUsd?: number; unknownPricingAcknowledged?: boolean }
  | { type: 'get-range-job'; workId: string }
  | { type: 'resume-range-job'; workId: string; snapshot: ChapteredWorkSnapshot; spendingCapUsd?: number; unknownPricingAcknowledged?: boolean; replanForProviderLimit?: boolean }
  | { type: 'retry-range-job-smaller'; workId: string }
  | { type: 'resolve-range-review'; workId: string; chapterId: string; action: 'accept' | 'retry' | 'skip' | 'cancel' }
  | { type: 'cancel-range-job'; workId: string }
  | { type: 'range-job-updated'; job: RangeJob }
  | { type: 'apply-chapter-generation'; workId: string; chapterId: string; html?: string; reset?: boolean; job: RangeJob }
  | { type: 'apply-chapter-result'; result: SavedChapterResult }
  | { type: 'page-info' }
  | { type: 'background-activity' }
  | { type: 'get-source-access'; sourceId: SourceIdentity; pageFamilyId?: PageFamilyIdentity }
  | { type: 'enable-source-access'; sourceId: SourceIdentity; pageFamilyId?: PageFamilyIdentity; tabId?: number }
  | { type: 'revoke-source-access'; sourceId: SourceIdentity; pageFamilyId?: PageFamilyIdentity }
  | { type: 'source-access-revoked'; sourceId: SourceIdentity; pageFamilyId?: PageFamilyIdentity }
  | { type: 'apply'; html: string; unsaved?: boolean; saved?: SavedTransformation }
  | {
      type: 'apply-generation';
      html?: string;
      session: GenerationSession;
      baselineState?: 'Source' | 'Transformed' | 'Unsaved';
      baselineHtml?: string;
    }
  | { type: 'apply-state'; state: 'Generating' | 'Stale' }
  | { type: 'restore-baseline'; state: 'Source' | 'Transformed' | 'Unsaved'; html?: string }
  | { type: 'restore-source' }
  | { type: 'restore-saved' }
  | { type: 'global-pause-changed'; paused: boolean }
  | { type: 'set-page-presentation'; tabId: number; workId: string; presentation: 'Source' | 'Transformed' }
  | { type: 'page-presentation-changed'; workId: string; presentation: 'Source' | 'Transformed' }
  | { type: 'set-transformation-enabled'; tabId: number; workId: string; enabled: boolean }
  | { type: 'transformation-enabled-changed'; workId: string; enabled: boolean; present: boolean }
  | { type: 'set-notes-hidden'; hidden: boolean }
  | { type: 'get-preferences' }
  | { type: 'get-diagnostics' }
  | { type: 'acknowledge-onboarding' }
  | { type: 'set-paused'; paused: boolean }
  | { type: 'save-provider'; provider: ProviderSettings }
  | { type: 'test-provider'; provider: ProviderSettings }
  | { type: 'verify-and-save-provider'; provider: ProviderSettings }
  | { type: 'clear-provider-credential' }
  | { type: 'list-models'; provider: ProviderSettings }
  | { type: 'refresh-provider-model' }
  | { type: 'get-provider-context-profile' }
  | { type: 'set-provider-context-profile'; contextProfile: ContextProfile }
  | { type: 'transform'; extraction: Extract<PageExtraction, { status: 'eligible' }>; instruction: string; guardrails?: TransformationGuardrails; presetOrigin?: PresetDraftOrigin; includeTagContext?: boolean; inlineTarget?: InlineEditTarget; inlineInsertionLength?: InlineInsertionLength; tabId: number; baselineState: 'Source' | 'Transformed' | 'Unsaved'; baselineHtml?: string }
  | { type: 'cancel-transformation'; tabId?: number }
  | { type: 'get-generation-session'; tabId: number; workId: string }
  | { type: 'get-instruction-draft'; tabId: number; workId: string }
  | { type: 'save-instruction-draft'; tabId: number; workId: string; instruction: string; guardrails?: TransformationGuardrails; presetOrigin?: PresetDraftOrigin; includeTagContext?: boolean; inlineMode?: boolean; inlineInsertionLength?: InlineInsertionLength }
  | { type: 'get-instruction-improvement'; workId: string; scopeId: string }
  | {
      type: 'start-instruction-improvement';
      workId: string;
      scopeId: string;
      instruction: string;
      guardrails: TransformationGuardrails;
      targetContext?: InstructionImprovementTargetContext;
      replaceExisting?: boolean;
      expectedExistingUpdatedAt?: number;
    }
  | { type: 'update-instruction-improvement'; workId: string; scopeId: string; proposedInstruction: string; expectedUpdatedAt: number }
  | {
      type: 'apply-instruction-improvement';
      tabId?: number;
      workId: string;
      scopeId: string;
      proposedInstruction: string;
      expectedProposalUpdatedAt: number;
      expectedCurrentInstruction: string;
      expectedCurrentGuardrails: TransformationGuardrails;
      expectedCurrentTargetContext?: InstructionImprovementTargetSnapshot;
      staleConfirmed: boolean;
    }
  | { type: 'discard-instruction-improvement'; workId: string; scopeId: string }
  | { type: 'get-provider-operation-status' }
  | { type: 'set-ai-charge-confirmation-suppressed'; suppressed: boolean }
  | { type: 'list-user-presets' }
  | { type: 'get-preset-library-status' }
  | { type: 'create-user-preset'; input: UserPresetInput }
  | { type: 'update-user-preset'; id: string; expectedRevision: number; input: UserPresetInput }
  | { type: 'delete-user-preset'; id: string }
  | { type: 'open-preset-library'; mode: 'manage' | 'create' | 'update'; input?: UserPresetInput; presetId?: string; expectedRevision?: number }
  | { type: 'consume-preset-library-handoff'; token?: string }
  | { type: 'focus-generation-tab' }
  | { type: 'delete-transformation'; workId: string }
  | { type: 'get-story-storage' }
  | { type: 'delete-story-work'; workId: string }
  | { type: 'delete-chapter-results'; workId: string; chapterIds: string[] }
  | { type: 'forget-saved'; workId: string }
  | { type: 'forget-chapter-results'; workId: string; chapterIds: string[] }
  | { type: 'sync-saved-transformation'; workId: string; saved?: SavedTransformation; stale: boolean; presentation: 'Source' | 'Transformed' }
  | { type: 'export-backup' }
  | { type: 'inspect-backup'; raw: string | ArrayBuffer }
  | { type: 'restore-backup'; raw: string | ArrayBuffer }
  | { type: 'clear-data' };

export interface PageInfo {
  extraction: PageExtraction;
  acquisition?: WorkAcquisitionProgress;
  visibleChapterId?: string;
  visibleChapterState?: 'Source' | 'Generating' | 'Transformed' | 'Stale' | 'Unsaved' | 'Failed' | 'Needs review' | 'Skipped';
  state: 'Source' | 'Generating' | 'Transformed' | 'Stale' | 'Unsaved';
  saved?: SavedTransformation;
  displayHtml?: string;
  presentation?: 'Source' | 'Transformed';
  chapterResults?: SavedChapterResult[];
  chapterVersions?: ChapterVersion[];
  readingSelections?: ReadingSelection[];
  chapterResultsEnabled?: boolean;
}

export type InlineSelectionResponse = InlineTargetStatus;

export interface WorkAcquisitionProgress {
  completed: number;
  total: number;
  chapterOrdinal?: number;
}

export interface InstructionImprovementTargetSnapshot {
  targets: Array<{ chapterId: string; baseFingerprint: string }>;
}

export interface InstructionImprovementTargetContext extends InstructionImprovementTargetSnapshot {
  targets: Array<{
    chapterId: string;
    ordinal: number;
    title: string;
    baseText: string;
    baseFingerprint: string;
  }>;
}
