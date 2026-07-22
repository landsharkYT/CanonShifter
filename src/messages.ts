import type { Ao3Extraction } from './ao3/extract';
import type { ProviderSettings, SavedTransformation } from './retention/service';
import type { TransformationGuardrails } from './transformation/service';
import type { UserPresetInput } from './presets';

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
  instruction: string;
  guardrails?: TransformationGuardrails;
  phase: GenerationPhase;
  status: GenerationStatus;
  startedAt: number;
  updatedAt: number;
  characterCount: number;
  error?: string;
  presetOrigin?: PresetDraftOrigin;
}

export type RuntimeMessage =
  | { type: 'restore'; extraction: Extract<Ao3Extraction, { status: 'eligible' }> }
  | { type: 'page-info' }
  | { type: 'apply'; html: string; unsaved?: boolean; saved?: SavedTransformation }
  | { type: 'apply-generation'; html?: string; session: GenerationSession }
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
  | { type: 'verify-and-save-provider'; provider: ProviderSettings }
  | { type: 'clear-provider-credential' }
  | { type: 'list-models'; provider: ProviderSettings }
  | { type: 'refresh-provider-model' }
  | { type: 'transform'; extraction: Extract<Ao3Extraction, { status: 'eligible' }>; instruction: string; guardrails?: TransformationGuardrails; presetOrigin?: PresetDraftOrigin; tabId: number; baselineState: 'Source' | 'Transformed' | 'Unsaved'; baselineHtml?: string }
  | { type: 'cancel-transformation'; tabId?: number }
  | { type: 'get-generation-session'; tabId: number; workId: string }
  | { type: 'get-instruction-draft'; tabId: number; workId: string }
  | { type: 'save-instruction-draft'; tabId: number; workId: string; instruction: string; guardrails?: TransformationGuardrails; presetOrigin?: PresetDraftOrigin }
  | { type: 'list-user-presets' }
  | { type: 'get-preset-library-status' }
  | { type: 'create-user-preset'; input: UserPresetInput }
  | { type: 'update-user-preset'; id: string; expectedRevision: number; input: UserPresetInput }
  | { type: 'delete-user-preset'; id: string }
  | { type: 'open-preset-library'; mode: 'manage' | 'create' | 'update'; input?: UserPresetInput; presetId?: string; expectedRevision?: number }
  | { type: 'consume-preset-library-handoff'; token?: string }
  | { type: 'focus-generation-tab' }
  | { type: 'delete-transformation'; workId: string }
  | { type: 'forget-saved'; workId: string }
  | { type: 'sync-saved-transformation'; workId: string; saved?: SavedTransformation; stale: boolean; presentation: 'Source' | 'Transformed' }
  | { type: 'export-backup' }
  | { type: 'inspect-backup'; raw: string }
  | { type: 'restore-backup'; raw: string }
  | { type: 'clear-data' };

export interface PageInfo {
  extraction: Ao3Extraction;
  state: 'Source' | 'Generating' | 'Transformed' | 'Stale' | 'Unsaved';
  saved?: SavedTransformation;
  displayHtml?: string;
  presentation?: 'Source' | 'Transformed';
}
