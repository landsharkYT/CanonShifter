import { describe, expect, it } from 'vitest';
import { createGenerationSessionService, type StoredGeneration } from '../src/generation/service';
import { createMemoryStore } from '../src/retention/service';
import { DEFAULT_TRANSFORMATION_GUARDRAILS } from '../src/transformation/service';

const generation: StoredGeneration = {
  session: {
    id: 'session-1', tabId: 7, workId: '12345', instruction: 'Rewrite.', phase: 'writing', status: 'active',
    startedAt: 1, updatedAt: 2, characterCount: 20
  },
  baselineState: 'Transformed',
  baselineHtml: '<p>Previous.</p>',
  latestHtml: '<p>Partial.</p>'
};

describe('generation session service', () => {
  it('clears tab-scoped drafts but keeps a background-owned session when its tab closes', async () => {
    const service = createGenerationSessionService(createMemoryStore());
    await service.saveGeneration(generation, true);

    await expect(service.draft(7, '12345')).resolves.toEqual({
      instruction: 'Rewrite.', guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS
    });
    await expect(service.clearTab(7)).resolves.toMatchObject({ session: { id: 'session-1' } });
    await expect(service.generation()).resolves.toMatchObject({ session: { id: 'session-1', status: 'active' } });
    await expect(service.draft(7, '12345')).resolves.toEqual({
      instruction: '', guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS
    });
  });

  it('retains guardrails with an instruction draft', async () => {
    const service = createGenerationSessionService(createMemoryStore());
    const guardrails = {
      length: { aiChoice: false, minPercent: 100, maxPercent: 200 }, dialogue: 'allow-rewrite', strict: false
    } as const;

    await service.saveDraft(7, '12345', 'Add detail.', guardrails);

    await expect(service.draft(7, '12345')).resolves.toEqual({
      instruction: 'Add detail.',
      guardrails: { ...guardrails, styleFidelity: true },
      presetOrigin: undefined
    });
  });

  it('retains Tag-context inclusion only in the current draft and resets the next draft when generation starts', async () => {
    const service = createGenerationSessionService(createMemoryStore());
    await service.saveDraft(7, '12345', 'Strengthen it.', DEFAULT_TRANSFORMATION_GUARDRAILS, undefined, true);
    await expect(service.draft(7, '12345')).resolves.toMatchObject({ instruction: 'Strengthen it.', includeTagContext: true });

    await service.saveGeneration({ ...generation, session: { ...generation.session, includeTagContext: true } }, true);
    await expect(service.generation()).resolves.toMatchObject({ session: { includeTagContext: true } });
    await expect(service.draft(7, '12345')).resolves.not.toHaveProperty('includeTagContext');
  });

  it('retains copy-on-apply preset origin with a temporary draft', async () => {
    const service = createGenerationSessionService(createMemoryStore());
    const origin = {
      kind: 'user' as const, id: 'cleanup-1', name: 'Cleanup', revision: 3, instruction: 'Clean this.',
      guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS
    };
    await service.saveDraft(7, '12345', 'Clean this carefully.', DEFAULT_TRANSFORMATION_GUARDRAILS, origin);

    await expect(service.draft(7, '12345')).resolves.toEqual({
      instruction: 'Clean this carefully.', guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS, presetOrigin: origin
    });
  });

  it('migrates a draft saved with the previous fixed length modes', async () => {
    const store = createMemoryStore();
    await store.set('canonshifter-generation-session-v1', {
      drafts: {
        '7:12345': { instruction: 'Add detail.', guardrails: { length: 'expanded', dialogue: 'verbatim', strict: true } }
      },
      presentations: {}
    });
    const service = createGenerationSessionService(store);

    await expect(service.draft(7, '12345')).resolves.toEqual({
      instruction: 'Add detail.',
      guardrails: { length: { aiChoice: false, minPercent: 100, maxPercent: 200 }, dialogue: 'verbatim', strict: true, styleFidelity: true },
      presetOrigin: undefined
    });
  });

  it('marks an interrupted session failed without retaining its partial snapshot', async () => {
    const service = createGenerationSessionService(createMemoryStore());
    await service.saveGeneration(structuredClone(generation), true);

    await expect(service.recoverInterrupted()).resolves.toMatchObject({ latestHtml: '<p>Partial.</p>' });
    await expect(service.generation()).resolves.toMatchObject({
      session: { status: 'failed' }, latestHtml: undefined, baselineHtml: '<p>Previous.</p>'
    });
  });

  it('retains presentation per tab and work while clearing it on navigation', async () => {
    const service = createGenerationSessionService(createMemoryStore());
    await service.savePresentation(7, '12345', 'Source');
    await service.savePresentation(8, '12345', 'Transformed');

    await expect(service.presentation(7, '12345')).resolves.toBe('Source');
    await expect(service.presentation(8, '12345')).resolves.toBe('Transformed');
    await service.reconcilePage(7, '99999');
    await expect(service.presentation(7, '12345')).resolves.toBeUndefined();
    await expect(service.presentation(8, '12345')).resolves.toBe('Transformed');
  });

  it('reattaches a background-owned active generation by work on a replacement tab', async () => {
    const service = createGenerationSessionService(createMemoryStore());
    await service.saveGeneration(generation, true);
    await expect(service.forPage(99, '12345')).resolves.toMatchObject({ session: { id: 'session-1' } });
    await expect(service.forPage(99, '99999')).resolves.toBeUndefined();
  });
});
