import type { GenerationSession, PresetDraftOrigin } from '../messages';
import type { KeyValueStore } from '../retention/service';
import { DEFAULT_TRANSFORMATION_GUARDRAILS, normalizeTransformationGuardrails, type TransformationGuardrails } from '../transformation/service';
import type { InlineInsertionLength } from '../inline-editing';

export interface StoredGeneration {
  session: GenerationSession;
  baselineState: 'Source' | 'Transformed' | 'Unsaved';
  baselineHtml?: string;
  latestHtml?: string;
}

interface SessionState {
  generation?: StoredGeneration;
  drafts: Record<string, string | TransformationDraft>;
  presentations: Record<string, 'Source' | 'Transformed'>;
}

export interface TransformationDraft {
  instruction: string;
  guardrails: TransformationGuardrails;
  presetOrigin?: PresetDraftOrigin;
  includeTagContext?: boolean;
  inlineMode?: boolean;
  inlineInsertionLength?: InlineInsertionLength;
}

const STATE_KEY = 'canonshifter-generation-session-v1';

export function createGenerationSessionService(store: KeyValueStore) {
  let mutation: Promise<void> = Promise.resolve();

  async function state(): Promise<SessionState> {
    const stored = await store.get<SessionState>(STATE_KEY);
    return stored ? { ...stored, drafts: stored.drafts ?? {}, presentations: stored.presentations ?? {} } : { drafts: {}, presentations: {} };
  }

  async function update(change: (current: SessionState) => void): Promise<void> {
    mutation = mutation.catch(() => undefined).then(async () => {
      const current = await state();
      change(current);
      await store.set(STATE_KEY, current);
    });
    return mutation;
  }

  return {
    async generation(): Promise<StoredGeneration | undefined> {
      return (await state()).generation;
    },

    async forPage(tabId: number, workId: string): Promise<StoredGeneration | undefined> {
      const generation = (await state()).generation;
      return generation?.session.workId === workId ? generation : undefined;
    },

    async saveGeneration(generation: StoredGeneration, retainInstruction = false): Promise<void> {
      await update((current) => {
        current.generation = generation;
        if (retainInstruction) current.drafts[draftKey(generation.session.tabId, generation.session.workId)] = {
          instruction: generation.session.instruction,
          guardrails: normalizeTransformationGuardrails(generation.session.guardrails),
          presetOrigin: generation.session.presetOrigin,
          ...(generation.session.inlineTarget ? { inlineMode: true } : {})
        };
      });
    },

    async clearCompleted(id: string): Promise<void> {
      await update((current) => {
        if (current.generation?.session.id === id && current.generation.session.status === 'completed') delete current.generation;
      });
    },

    async draft(tabId: number, workId: string): Promise<TransformationDraft> {
      const stored = (await state()).drafts[draftKey(tabId, workId)];
      if (typeof stored === 'string') return { instruction: stored, guardrails: normalizeTransformationGuardrails(undefined) };
      return stored
        ? { instruction: stored.instruction, guardrails: normalizeTransformationGuardrails(stored.guardrails), presetOrigin: stored.presetOrigin, ...(stored.includeTagContext ? { includeTagContext: true } : {}), ...(stored.inlineMode ? { inlineMode: true } : {}), ...(stored.inlineInsertionLength ? { inlineInsertionLength: stored.inlineInsertionLength } : {}) }
        : { instruction: '', guardrails: normalizeTransformationGuardrails(undefined) };
    },

    async saveDraft(tabId: number, workId: string, instruction: string, guardrails: TransformationGuardrails = { ...DEFAULT_TRANSFORMATION_GUARDRAILS }, presetOrigin?: PresetDraftOrigin, includeTagContext = false, inlineMode = false, inlineInsertionLength?: InlineInsertionLength): Promise<void> {
      await update((current) => {
        const key = draftKey(tabId, workId);
        if (instruction || includeTagContext || inlineMode) current.drafts[key] = { instruction, guardrails: normalizeTransformationGuardrails(guardrails), presetOrigin, ...(includeTagContext ? { includeTagContext: true } : {}), ...(inlineMode ? { inlineMode: true } : {}), ...(inlineInsertionLength ? { inlineInsertionLength } : {}) };
        else delete current.drafts[key];
      });
    },

    async presentation(tabId: number, workId: string): Promise<'Source' | 'Transformed' | undefined> {
      return (await state()).presentations[presentationKey(tabId, workId)];
    },

    async savePresentation(tabId: number, workId: string, presentation: 'Source' | 'Transformed'): Promise<void> {
      await update((current) => { current.presentations[presentationKey(tabId, workId)] = presentation; });
    },

    async clearPresentationsForWork(workId: string): Promise<void> {
      await update((current) => {
        for (const key of Object.keys(current.presentations)) if (key.endsWith(`:${workId}`)) delete current.presentations[key];
      });
    },

    async clearDraft(tabId: number, workId: string): Promise<void> {
      await update((current) => { delete current.drafts[draftKey(tabId, workId)]; });
    },

    async reconcilePage(tabId: number, workId: string): Promise<StoredGeneration | undefined> {
      await update((current) => {
        for (const key of Object.keys(current.drafts)) {
          if (key.startsWith(`${tabId}:`) && key !== draftKey(tabId, workId)) delete current.drafts[key];
        }
        for (const key of Object.keys(current.presentations)) {
          if (key.startsWith(`${tabId}:`) && key !== presentationKey(tabId, workId)) delete current.presentations[key];
        }
      });
      return undefined;
    },

    async clearTab(tabId: number): Promise<StoredGeneration | undefined> {
      const generation = (await state()).generation;
      const displaced = generation?.session.tabId === tabId ? generation : undefined;
      await update((current) => {
        for (const key of Object.keys(current.drafts)) if (key.startsWith(`${tabId}:`)) delete current.drafts[key];
        for (const key of Object.keys(current.presentations)) if (key.startsWith(`${tabId}:`)) delete current.presentations[key];
      });
      return displaced;
    },

    async recoverInterrupted(): Promise<StoredGeneration | undefined> {
      const generation = (await state()).generation;
      if (generation?.session.status !== 'active') return undefined;
      const interrupted: StoredGeneration = { ...generation, session: { ...generation.session } };
      await update((current) => {
        if (current.generation?.session.id !== interrupted.session.id) return;
        current.generation.session.status = 'failed';
        current.generation.session.error = 'Generation was interrupted when the extension background restarted. Retry to start a new request.';
        current.generation.session.updatedAt = Date.now();
        current.generation.latestHtml = undefined;
      });
      return interrupted;
    }
  };
}

function draftKey(tabId: number, workId: string): string {
  return `${tabId}:${workId}`;
}

function presentationKey(tabId: number, workId: string): string {
  return `${tabId}:${workId}`;
}
