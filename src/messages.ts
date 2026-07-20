import type { Ao3Extraction } from './ao3/extract';
import type { ProviderSettings, SavedTransformation } from './retention/service';

export type RuntimeMessage =
  | { type: 'restore'; extraction: Extract<Ao3Extraction, { status: 'eligible' }> }
  | { type: 'page-info' }
  | { type: 'apply'; html: string; unsaved?: boolean; saved?: SavedTransformation }
  | { type: 'apply-state'; state: 'Generating' | 'Stale' }
  | { type: 'restore-source' }
  | { type: 'restore-saved' }
  | { type: 'set-notes-hidden'; hidden: boolean }
  | { type: 'get-preferences' }
  | { type: 'get-diagnostics' }
  | { type: 'acknowledge-onboarding' }
  | { type: 'set-paused'; paused: boolean }
  | { type: 'save-provider'; provider: ProviderSettings }
  | { type: 'test-provider'; provider: ProviderSettings }
  | { type: 'list-models'; provider: ProviderSettings }
  | { type: 'transform'; extraction: Extract<Ao3Extraction, { status: 'eligible' }>; instruction: string; tabId: number }
  | { type: 'cancel-transformation' }
  | { type: 'delete-transformation'; workId: string }
  | { type: 'forget-saved'; workId: string }
  | { type: 'export-backup' }
  | { type: 'restore-backup'; raw: string }
  | { type: 'clear-data' };

export interface PageInfo {
  extraction: Ao3Extraction;
  state: 'Source' | 'Generating' | 'Transformed' | 'Stale' | 'Unsaved';
  saved?: SavedTransformation;
}
