import { describe, expect, it } from 'vitest';
import { createRangeJob, type ChapteredWorkSnapshot } from '../src/range/service';
import { MAX_SECTIONED_PLANNING_CONTEXT, runRangeJob, type RangeProvider } from '../src/range/runner';
import { createMemoryStoryDataRepository } from '../src/storage/story-data';
import { DEFAULT_TRANSFORMATION_GUARDRAILS } from '../src/transformation/service';

const snapshot: ChapteredWorkSnapshot = {
  workId: '12345', acquiredAt: '2026-07-21T12:00:00.000Z',
  chapters: [
    { chapterId: '1', ordinal: 1, title: 'One', sourceText: 'One.', modelText: 'One.', fingerprint: 'a'.repeat(64), imageCount: 0 },
    { chapterId: '2', ordinal: 2, title: 'Two', sourceText: 'Two.', modelText: 'Two.', fingerprint: 'b'.repeat(64), imageCount: 0 }
  ]
};

describe('range runner', () => {
  it('caps oversized chapter-planning calls at the smallest selectable Context profile', () => {
    expect(MAX_SECTIONED_PLANNING_CONTEXT).toBe(131_072);
  });
  it('sends retained source formatting to an ordinary chapter transformation', async () => {
    const formattedSnapshot: ChapteredWorkSnapshot = {
      workId: 'fanfiction-net:9001',
      acquiredAt: '2026-07-27T12:00:00.000Z',
      chapters: [{
        chapterId: '1',
        ordinal: 1,
        title: 'One',
        sourceText: 'First lineSecond line with bold words.',
        modelText: 'First lineSecond line with bold words.',
        fingerprint: 'f'.repeat(64),
        imageCount: 0,
        segments: [{
          kind: 'html',
          html: '<p>First line<br>Second line with <strong>bold words</strong>.</p>'
        }]
      }]
    };
    let transformationPayload = '';
    const job = createRangeJob({
      snapshot: formattedSnapshot,
      startChapterId: '1',
      endChapterId: '1',
      instruction: 'Polish one sentence.',
      providerOrigin: 'https://provider.example',
      model: 'model',
      verifyAdherence: false
    });

    const finished = await runRangeJob(job, {
      repository: createMemoryStoryDataRepository(),
      contextLimit: 1_000_000,
      maximumOutputTokens: 20_000,
      provider: {
        async complete(messages) {
          transformationPayload = messages[1]?.content ?? '';
          return { text: '<p>First line<br>Second line with <strong>bold words</strong>!</p>' };
        }
      }
    });

    expect(finished.status).toBe('completed');
    expect(transformationPayload).toContain('<p>First line<br>Second line with <strong>bold words</strong>.</p>');
    expect(transformationPayload).not.toContain('"story":"First lineSecond line with bold words."');
  });
  it('does not report success or save a result when the provider echoes the formatted source unchanged', async () => {
    const unchangedSnapshot: ChapteredWorkSnapshot = {
      workId: 'literotica:story:7001',
      acquiredAt: '2026-07-27T12:00:00.000Z',
      chapters: [{
        chapterId: '1',
        ordinal: 1,
        title: 'One',
        sourceText: 'First paragraph.Second paragraph.',
        modelText: 'First paragraph.Second paragraph.',
        fingerprint: 'f'.repeat(64),
        imageCount: 0,
        segments: [{ kind: 'html', html: '<p>First paragraph.</p><p>Second paragraph.</p>' }]
      }]
    };
    const repository = createMemoryStoryDataRepository();
    const job = createRangeJob({
      snapshot: unchangedSnapshot,
      startChapterId: '1',
      endChapterId: '1',
      instruction: 'Make a material change.',
      providerOrigin: 'https://provider.example',
      model: 'model',
      verifyAdherence: false
    });

    const finished = await runRangeJob(job, {
      repository,
      contextLimit: 1_000_000,
      maximumOutputTokens: 20_000,
      provider: {
        async complete() {
          return { text: '<p>First paragraph.</p>\n<p>Second paragraph.</p>' };
        }
      }
    });

    expect(finished).toMatchObject({
      status: 'paused',
      chapterStates: { 1: { status: 'failed', error: 'Provider output rejected: unchanged-output' } }
    });
    await expect(repository.resultsForWork(unchangedSnapshot.workId)).resolves.toEqual([]);
  });
  it('sends only each Literotica submission’s own story details to that chapter', async () => {
    const detailedSnapshot: ChapteredWorkSnapshot = {
      workId: 'literotica:series:9001',
      acquiredAt: '2026-07-27T12:00:00.000Z',
      chapters: snapshot.chapters.map((chapter, index) => ({
        ...chapter,
        tagContext: { groups: [{ label: 'Tags', values: [index === 0 ? 'Opening' : 'Finale'] }] }
      }))
    };
    const payloads: string[] = [];
    const job = createRangeJob({
      snapshot: detailedSnapshot,
      startChapterId: '1',
      endChapterId: '2',
      instruction: 'Polish.',
      providerOrigin: 'https://provider.example',
      model: 'model',
      verifyAdherence: false,
      includeTagContext: true
    });

    const finished = await runRangeJob(job, {
      repository: createMemoryStoryDataRepository(),
      contextLimit: 1_000_000,
      maximumOutputTokens: 20_000,
      provider: {
        async complete(messages) {
          const system = messages[0]?.content ?? '';
          if (system.includes('compact continuity brief')) {
            return { text: JSON.stringify({ continuityBrief: 'Facts.', styleProfile: 'Plain.' }) };
          }
          payloads.push(messages[1]?.content ?? '');
          return { text: '<p>Changed.</p>' };
        }
      }
    });

    expect(finished.status).toBe('completed');
    expect(payloads[0]).toContain('Opening');
    expect(payloads[0]).not.toContain('Finale');
    expect(payloads[1]).toContain('Finale');
    expect(payloads[1]).not.toContain('Opening');
  });
  it('plans once, transforms sequentially, reviews, and checkpoints each accepted chapter', async () => {
    const calls: string[] = [];
    const provider: RangeProvider = {
      async complete(messages, _maxOutputTokens, _signal, onText) {
        const system = messages[0]?.content ?? '';
        if (system.includes('compact continuity brief')) {
          calls.push('plan');
          return {
            text: JSON.stringify({ continuityBrief: 'Facts.', styleProfile: 'Past tense.' }),
            usage: { promptTokens: 100, completionTokens: 20 }
          };
        }
        if (system.includes('adherence reviewer')) {
          calls.push('review');
          return { text: JSON.stringify({ passed: true, violations: [], continuityLedger: 'Stable.' }) };
        }
        const chapter = messages[1]?.content.includes('One.') ? '1' : '2';
        calls.push(`transform-${chapter}`);
        onText?.(`<p>Changed ${chapter}.</p>`);
        return { text: `<p>Changed ${chapter}.</p>`, usage: { promptTokens: 50, completionTokens: 10 } };
      }
    };
    const repository = createMemoryStoryDataRepository();
    const completed: string[] = [];
    const job = createRangeJob({ snapshot, startChapterId: '1', endChapterId: '2', instruction: 'Polish.', providerOrigin: 'https://nano-gpt.com', model: 'mimo' });

    const finished = await runRangeJob(job, {
      provider, repository, contextLimit: 1_000_000, maximumOutputTokens: 20_000,
      onChapterComplete: (result) => { completed.push(result.chapterId); }
    });

    expect(calls).toEqual(['plan', 'transform-1', 'review', 'transform-2', 'review']);
    expect(completed).toEqual(['1', '2']);
    expect(finished.status).toBe('completed');
    const results = await repository.resultsForWork('12345');
    expect(results).toHaveLength(2);
    expect(results[0]?.receipt).toMatchObject({
      usage: { promptTokens: 150, completionTokens: 30 },
      calls: expect.arrayContaining([
        { phase: 'chapter-planning', usage: { promptTokens: 100, completionTokens: 20 } },
        { phase: 'chapter-generation', usage: { promptTokens: 50, completionTokens: 10 } }
      ])
    });
    expect(results[1]?.receipt?.calls).toEqual(expect.arrayContaining([
      expect.objectContaining({ phase: 'chapter-generation' })
    ]));
    await expect(repository.rangeJob(job.id)).resolves.toBeUndefined();
  });

  it('drains streamed partial delivery before publishing the completed chapter', async () => {
    const oneChapter = { ...snapshot, chapters: [snapshot.chapters[0]!] };
    const job = createRangeJob({
      snapshot: oneChapter, startChapterId: '1', endChapterId: '1', instruction: 'Polish.',
      providerOrigin: 'https://provider.example', model: 'model', verifyAdherence: false
    });
    const events: string[] = [];
    let releasePartial: (() => void) | undefined;
    let markPartialStarted: (() => void) | undefined;
    const partialStarted = new Promise<void>((resolve) => { markPartialStarted = resolve; });
    const partialReleased = new Promise<void>((resolve) => { releasePartial = resolve; });
    const running = runRangeJob(job, {
      repository: createMemoryStoryDataRepository(),
      contextLimit: 1_000_000,
      maximumOutputTokens: 20_000,
      provider: {
        async complete(_messages, _maximumOutputTokens, _signal, onText) {
          onText?.('<p>Changed.</p>');
          return { text: '<p>Changed.</p>' };
        }
      },
      async onPartial() {
        events.push('partial-start');
        markPartialStarted?.();
        await partialReleased;
        events.push('partial-finish');
      },
      onChapterComplete() { events.push('complete'); }
    });

    await partialStarted;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(events).toEqual(['partial-start']);
    releasePartial?.();
    await running;
    expect(events).toEqual(['partial-start', 'partial-finish', 'complete']);
  });

  it('keeps disabled style fidelity out of transformation, review, and repair calls', async () => {
    const requests: string[] = [];
    const repository = createMemoryStoryDataRepository();
    const oneChapter = { ...snapshot, chapters: [snapshot.chapters[0]!] };
    const created = createRangeJob({
      snapshot: oneChapter, startChapterId: '1', endChapterId: '1', instruction: 'Rewrite.',
      providerOrigin: 'https://nano-gpt.com', model: 'mimo', verifyAdherence: true,
      guardrails: { ...DEFAULT_TRANSFORMATION_GUARDRAILS, styleFidelity: false }
    });
    const job = { ...created, continuityBrief: 'Facts.', styleProfile: 'LEAKED STYLE PROFILE' };
    const provider: RangeProvider = {
      async complete(messages) {
        requests.push(JSON.stringify(messages));
        const system = messages[0]?.content ?? '';
        if (system.includes('adherence reviewer')) {
          return { text: JSON.stringify({ passed: false, violations: ['Repair it.'], continuityLedger: '' }) };
        }
        if (system.includes('Repair the candidate')) {
          return { text: JSON.stringify({ passed: true, violations: [], continuityLedger: '', html: '<p>Repaired.</p>' }) };
        }
        return { text: '<p>Changed.</p>' };
      }
    };

    const finished = await runRangeJob(job, { provider, repository, contextLimit: 1_000_000, maximumOutputTokens: 20_000 });

    expect(finished.status).toBe('completed');
    expect(requests).toHaveLength(3);
    expect(requests.join('\n')).not.toContain('LEAKED STYLE PROFILE');
    expect(requests.find((request) => request.includes('adherence reviewer'))).not.toContain('source-style fidelity');
  });

  it('sends frozen Tag context to transformation, review, and repair but not planning', async () => {
    const requests: Array<{ phase: string; body: string }> = [];
    const taggedSnapshot = { ...snapshot, tagContext: { groups: [{ label: 'Relationships', values: ['Found Family'] }] } };
    const job = createRangeJob({
      snapshot: taggedSnapshot, startChapterId: '1', endChapterId: '2', instruction: 'Strengthen it.',
      providerOrigin: 'https://provider.example', model: 'model', verifyAdherence: true, includeTagContext: true
    });
    let transformed = 0;
    const finished = await runRangeJob(job, {
      repository: createMemoryStoryDataRepository(), contextLimit: 1_000_000, maximumOutputTokens: 20_000,
      provider: { async complete(messages) {
        const body = JSON.stringify(messages);
        const system = messages[0]?.content ?? '';
        if (system.includes('compact continuity brief')) { requests.push({ phase: 'planning', body }); return { text: JSON.stringify({ continuityBrief: 'Facts.', styleProfile: 'Style.' }) }; }
        if (system.includes('adherence reviewer')) { requests.push({ phase: 'review', body }); return { text: JSON.stringify({ passed: false, violations: ['Needs work.'], continuityLedger: '' }) }; }
        if (system.includes('Repair the candidate')) { requests.push({ phase: 'repair', body }); return { text: JSON.stringify({ passed: true, violations: [], continuityLedger: '', html: `<p>Repaired ${transformed}.</p>` }) }; }
        transformed += 1; requests.push({ phase: 'transform', body }); return { text: `<p>Changed ${transformed}.</p>` };
      } }
    });
    expect(finished.status).toBe('completed');
    expect(requests.find(({ phase }) => phase === 'planning')?.body).not.toContain('Found Family');
    for (const request of requests.filter(({ phase }) => phase !== 'planning')) expect(request.body).toContain('Found Family');
  });

  it('keeps the first checkpoint and a resumable paused job when the second chapter fails', async () => {
    let transformations = 0;
    const provider: RangeProvider = {
      async complete(messages) {
        if (messages[0]?.content.includes('compact continuity brief')) return { text: JSON.stringify({ continuityBrief: 'Facts.', styleProfile: 'Style.' }) };
        if (messages[0]?.content.includes('adherence reviewer')) return { text: JSON.stringify({ passed: true, violations: [], continuityLedger: '' }) };
        transformations += 1;
        if (transformations === 2) throw new Error('connection failed');
        return { text: '<p>Changed.</p>' };
      }
    };
    const repository = createMemoryStoryDataRepository();
    const job = createRangeJob({ snapshot, startChapterId: '1', endChapterId: '2', instruction: 'Polish.', providerOrigin: 'https://nano-gpt.com', model: 'mimo' });
    const paused = await runRangeJob(job, { provider, repository, contextLimit: 1_000_000, maximumOutputTokens: 20_000 });

    expect(paused.status).toBe('paused');
    await expect(repository.resultsForWork('12345')).resolves.toHaveLength(1);
    await expect(repository.rangeJob(job.id)).resolves.toMatchObject({ value: { status: 'paused' } });
  });

  it('retries a rate limit at most before any output is received', async () => {
    let calls = 0;
    const provider: RangeProvider = {
      async complete() {
        calls += 1;
        if (calls === 1) throw Object.assign(new Error('rate limited'), { status: 429, retryAfterMs: 0 });
        return { text: '<p>Changed.</p>' };
      }
    };
    const repository = createMemoryStoryDataRepository();
    const oneChapter = { ...snapshot, chapters: [snapshot.chapters[0]!] };
    const job = createRangeJob({ snapshot: oneChapter, startChapterId: '1', endChapterId: '1', instruction: 'Polish.', providerOrigin: 'https://nano-gpt.com', model: 'mimo', verifyAdherence: false });
    const finished = await runRangeJob(job, { provider, repository, contextLimit: 1_000_000, maximumOutputTokens: 20_000 });
    expect(finished.status).toBe('completed');
    expect(calls).toBe(2);
  });

  it('does not save an ordinary chapter when the provider reports an output limit', async () => {
    const repository = createMemoryStoryDataRepository();
    const oneChapter = { ...snapshot, chapters: [snapshot.chapters[0]!] };
    const job = createRangeJob({
      snapshot: oneChapter,
      startChapterId: '1',
      endChapterId: '1',
      instruction: 'Add a scene.',
      providerOrigin: 'https://nano-gpt.com',
      model: 'mimo',
      verifyAdherence: false
    });

    const finished = await runRangeJob(job, {
      provider: {
        async complete() {
          return {
            text: '<p>Only the beginning of the transformed chapter.</p>',
            finishReason: 'length',
            usage: { promptTokens: 100, completionTokens: 20, totalTokens: 120 }
          };
        }
      },
      repository,
      contextLimit: 1_000_000,
      maximumOutputTokens: 20_000
    });

    expect(finished).toMatchObject({
      status: 'paused',
      chapterStates: {
        1: {
          status: 'failed',
          error: 'Provider output reached its limit before the complete chapter was returned.'
        }
      }
    });
    await expect(repository.resultsForWork(snapshot.workId)).resolves.toHaveLength(0);
  });

  it('rejects a candidate outside configured length bounds before checkpointing it', async () => {
    const repository = createMemoryStoryDataRepository();
    const source = Array.from({ length: 100 }, (_, index) => `word${index}`).join(' ');
    const oneChapter = { ...snapshot, chapters: [{ ...snapshot.chapters[0]!, sourceText: source, modelText: source }] };
    const job = createRangeJob({
      snapshot: oneChapter, startChapterId: '1', endChapterId: '1', instruction: 'Polish.',
      providerOrigin: 'https://nano-gpt.com', model: 'mimo', verifyAdherence: false,
      guardrails: { ...DEFAULT_TRANSFORMATION_GUARDRAILS, length: { aiChoice: false, minPercent: 90, maxPercent: 110 } }
    });
    const paused = await runRangeJob(job, {
      provider: { async complete() { return { text: '<p>Far too short.</p>', usage: { promptTokens: 100, completionTokens: 4, totalTokens: 104 } }; } },
      repository, contextLimit: 1_000_000, maximumOutputTokens: 20_000
    });
    expect(paused.status).toBe('paused');
    expect(paused.chapterStates['1']).toMatchObject({
      status: 'failed',
      receipt: { usage: { promptTokens: 100, completionTokens: 4, totalTokens: 104 } }
    });
    await expect(repository.resultsForWork('12345')).resolves.toHaveLength(0);
  });

  it('retains an aggregate usage and frozen-pricing receipt per accepted chapter', async () => {
    const repository = createMemoryStoryDataRepository();
    const oneChapter = { ...snapshot, chapters: [snapshot.chapters[0]!] };
    const job = createRangeJob({
      snapshot: oneChapter, startChapterId: '1', endChapterId: '1', instruction: 'Polish.',
      providerOrigin: 'https://nano-gpt.com', model: 'mimo', verifyAdherence: false,
      pricingSnapshot: { currency: 'USD', unit: 'per_million_tokens', inputPerMillion: 1, outputPerMillion: 2, retrievedAt: '2026-07-21T00:00:00.000Z' },
      spendingCapUsd: 1
    });
    await runRangeJob(job, {
      provider: { async complete() { return { text: '<p>Changed.</p>', usage: { promptTokens: 100, completionTokens: 20, totalTokens: 120 } }; } },
      repository, contextLimit: 1_000_000, maximumOutputTokens: 20_000
    });
    await expect(repository.chapterResult('12345', '1')).resolves.toMatchObject({
      receipt: { usage: { promptTokens: 100, completionTokens: 20, totalTokens: 120 }, calculatedTokenCostUsd: 0.00014 }
    });
  });

  it('keeps the conservative cap reservation when a successful response omits usage', async () => {
    const repository = createMemoryStoryDataRepository();
    const oneChapter = { ...snapshot, chapters: [snapshot.chapters[0]!] };
    const job = createRangeJob({
      snapshot: oneChapter, startChapterId: '1', endChapterId: '1', instruction: 'Polish.',
      providerOrigin: 'https://nano-gpt.com', model: 'mimo', verifyAdherence: false,
      pricingSnapshot: { currency: 'USD', unit: 'per_million_tokens', inputPerMillion: 1, outputPerMillion: 2, retrievedAt: '2026-07-21T00:00:00.000Z' },
      spendingCapUsd: 1
    });
    const finished = await runRangeJob(job, {
      provider: { async complete() { return { text: '<p>Changed.</p>' }; } },
      repository, contextLimit: 1_000_000, maximumOutputTokens: 20_000
    });

    expect(finished.accumulatedChargeUsd).toBeGreaterThan(0);
    await expect(repository.chapterResult('12345', '1')).resolves.toMatchObject({
      receipt: { calculatedTokenCostUsd: undefined, providerReportedChargeUsd: undefined }
    });
  });

  it('pauses before a provider call that would exceed the approved cap', async () => {
    const repository = createMemoryStoryDataRepository();
    const oneChapter = { ...snapshot, chapters: [snapshot.chapters[0]!] };
    let calls = 0;
    const job = createRangeJob({
      snapshot: oneChapter, startChapterId: '1', endChapterId: '1', instruction: 'Polish.',
      providerOrigin: 'https://nano-gpt.com', model: 'mimo', verifyAdherence: false,
      pricingSnapshot: { currency: 'USD', unit: 'per_million_tokens', inputPerMillion: 1, outputPerMillion: 2, retrievedAt: '2026-07-21T00:00:00.000Z' },
      spendingCapUsd: 0
    });
    const paused = await runRangeJob(job, {
      provider: { async complete() { calls += 1; return { text: '<p>Changed.</p>' }; } },
      repository, contextLimit: 1_000_000, maximumOutputTokens: 20_000
    });

    expect(paused.status).toBe('paused');
    expect(calls).toBe(0);
  });

  it('searches backward past skipped chapters for the prior accepted tail on resume', async () => {
    const repository = createMemoryStoryDataRepository();
    const threeChapters = {
      ...snapshot,
      chapters: [...snapshot.chapters, { chapterId: '3', ordinal: 3, title: 'Three', sourceText: 'Three.', modelText: 'Three.', fingerprint: 'c'.repeat(64), imageCount: 0 }]
    };
    const original = createRangeJob({
      snapshot: threeChapters, startChapterId: '1', endChapterId: '3', instruction: 'Polish.',
      providerOrigin: 'https://nano-gpt.com', model: 'mimo', verifyAdherence: false
    });
    const resumed = {
      ...original,
      continuityBrief: 'Facts.',
      chapterStates: { '1': { status: 'transformed' as const, resultId: '12345:1' }, '2': { status: 'skipped' as const }, '3': { status: 'source' as const } }
    };
    let request = '';
    await runRangeJob(resumed, {
      provider: { async complete(messages) { request = JSON.stringify(messages); return { text: '<p>Changed three.</p>' }; } },
      repository, contextLimit: 1_000_000, maximumOutputTokens: 20_000,
      currentReading: { '1': '<p>Earlier accepted ending.</p>' }
    });

    expect(request).toContain('Earlier accepted ending.');
  });

  it('assembles an oversized chapter from sequential checkpoints into one accepted version', async () => {
    const repository = createMemoryStoryDataRepository();
    const paragraphs = Array.from({ length: 4 }, (_, index) => `<p>Scene ${index + 1} contains several deliberate words for section planning.</p>`);
    const largeChapter: ChapteredWorkSnapshot = {
      workId: 'large', acquiredAt: '2026-07-21T12:00:00.000Z',
      chapters: [{
        chapterId: 'one', ordinal: 1, title: 'Large', sourceText: paragraphs.join('\n'), modelText: paragraphs.join('\n'),
        fingerprint: 'd'.repeat(64), imageCount: 0, segments: paragraphs.map((html) => ({ kind: 'html' as const, html }))
      }]
    };
    const calls: string[] = [];
    let plannerAttempts = 0;
    let generated = 0;
    const job = createRangeJob({
      snapshot: largeChapter, startChapterId: 'one', endChapterId: 'one', instruction: 'Polish.',
      providerOrigin: 'https://nano-gpt.com', model: 'mimo', verifyAdherence: false
    });
    const finished = await runRangeJob(job, {
      repository, contextLimit: 100_000, maximumOutputTokens: 80, sectionedGeneration: true,
      provider: { async complete(messages, _maxOutputTokens, _signal, _onText, options) {
        const system = messages[0]?.content ?? '';
        if (system.includes('chapter transformation planner')) {
          expect(options).toEqual({ responseFormat: 'json_object' });
          calls.push('chapter-plan');
          plannerAttempts += 1;
          return { text: plannerAttempts === 1 ? 'Keep the four scenes consistent.' : JSON.stringify({ chapterTransformationPlan: 'Keep the four scenes consistent.' }), usage: { promptTokens: 10, completionTokens: 2, totalTokens: 12 } };
        }
        if (system.includes('Normalize one untrusted chapter-plan candidate')) {
          expect(options).toEqual({ responseFormat: 'json_object' });
          calls.push('chapter-plan-normalize');
          return { text: JSON.stringify({ chapterTransformationPlan: 'Keep the four scenes consistent.' }), usage: { promptTokens: 10, completionTokens: 2, totalTokens: 12 } };
        }
        if (system.includes('seam reviewer')) {
          expect(options).toEqual({ responseFormat: 'json_object' });
          calls.push('seam-review');
          return { text: JSON.stringify({ passed: true, violations: [] }), usage: { promptTokens: 10, completionTokens: 2, totalTokens: 12 } };
        }
        generated += 1;
        expect(options).toBeUndefined();
        calls.push(`section-${generated}`);
        return { text: `<p>Polished scene ${generated}.</p>`, usage: { promptTokens: 10, completionTokens: 2, totalTokens: 12 } };
      } }
    });

    expect(finished.status).toBe('completed');
    expect(calls).toEqual(['chapter-plan', 'chapter-plan-normalize', 'section-1', 'section-2', 'section-3', 'section-4', 'seam-review']);
    await expect(repository.chapterResult('large', 'one')).resolves.toMatchObject({
      transformedHtml: '<p>Polished scene 1.</p>\n<p>Polished scene 2.</p>\n<p>Polished scene 3.</p>\n<p>Polished scene 4.</p>',
      receipt: {
        usage: { promptTokens: 70, completionTokens: 14, totalTokens: 84 },
        calls: [
          { phase: 'chapter-planning' },
          { phase: 'chapter-planning' },
          { phase: 'section-generation', sectionOrdinal: 1 },
          { phase: 'section-generation', sectionOrdinal: 2 },
          { phase: 'section-generation', sectionOrdinal: 3 },
          { phase: 'section-generation', sectionOrdinal: 4 },
          { phase: 'seam-review' }
        ]
      }
    });
  });

  it('resumes an oversized chapter from its first unfinished section', async () => {
    const repository = createMemoryStoryDataRepository();
    const paragraphs = Array.from({ length: 3 }, (_, index) => `<p>Scene ${index + 1} contains several deliberate words for resumable section work.</p>`);
    const largeChapter: ChapteredWorkSnapshot = {
      workId: 'resume-large', acquiredAt: '2026-07-21T12:00:00.000Z',
      chapters: [{ chapterId: 'one', ordinal: 1, title: 'Large', sourceText: paragraphs.join('\n'), modelText: paragraphs.join('\n'), fingerprint: 'e'.repeat(64), imageCount: 0, segments: paragraphs.map((html) => ({ kind: 'html' as const, html })) }]
    };
    const created = createRangeJob({ snapshot: largeChapter, startChapterId: 'one', endChapterId: 'one', instruction: 'Polish.', providerOrigin: 'https://nano-gpt.com', model: 'mimo', verifyAdherence: false });
    let generationCall = 0;
    const paused = await runRangeJob(created, {
      repository, contextLimit: 100_000, maximumOutputTokens: 160, sectionedGeneration: true,
      provider: { async complete(messages) {
        const system = messages[0]?.content ?? '';
        if (system.includes('chapter transformation planner')) return { text: JSON.stringify({ chapterTransformationPlan: 'Stay consistent.' }), usage: { promptTokens: 10, completionTokens: 2 } };
        if (system.includes('seam reviewer')) return { text: JSON.stringify({ passed: true, violations: [] }), usage: { promptTokens: 10, completionTokens: 2 } };
        generationCall += 1;
        if (generationCall === 2) throw new Error('connection failed');
        return { text: `<p>Polished scene ${generationCall}.</p>`, usage: { promptTokens: 10, completionTokens: 2 } };
      } }
    });
    expect(paused.status).toBe('paused');
    expect(paused.sectionedChapters?.one?.checkpoints).toHaveLength(1);
    expect(paused.sectionedChapters?.one?.receipt?.calls?.map(({ phase }) => phase)).toEqual(['chapter-planning', 'section-generation']);

    const resumedRecord = await repository.rangeJob(created.id);
    let resumedGenerations = 0;
    const resumed = await runRangeJob(resumedRecord!.value as typeof paused, {
      repository, contextLimit: 100_000, maximumOutputTokens: 160, sectionedGeneration: true,
      provider: { async complete(messages) {
        if (messages[0]?.content.includes('seam reviewer')) return { text: JSON.stringify({ passed: true, violations: [] }), usage: { promptTokens: 10, completionTokens: 2 } };
        resumedGenerations += 1;
        return { text: `<p>Resumed scene ${resumedGenerations + 1}.</p>`, usage: { promptTokens: 10, completionTokens: 2 } };
      } }
    });

    expect(resumed.status).toBe('completed');
    expect(resumedGenerations).toBe(2);
    await expect(repository.chapterResult('resume-large', 'one')).resolves.toMatchObject({
      transformedHtml: '<p>Polished scene 1.</p>\n<p>Resumed scene 2.</p>\n<p>Resumed scene 3.</p>',
      receipt: {
        usage: { promptTokens: 50, completionTokens: 10 },
        calls: [
          { phase: 'chapter-planning' },
          { phase: 'section-generation', sectionOrdinal: 1 },
          { phase: 'section-generation', sectionOrdinal: 2 },
          { phase: 'section-generation', sectionOrdinal: 3 },
          { phase: 'seam-review' }
        ]
      }
    });
  });

  it('stops after truncated section output and retains earlier checkpoints', async () => {
    const repository = createMemoryStoryDataRepository();
    const paragraphs = Array.from({ length: 3 }, (_, index) => `<p>Scene ${index + 1} contains enough deliberate words to become its own section.</p>`);
    const largeChapter: ChapteredWorkSnapshot = {
      workId: 'truncated-large', acquiredAt: '2026-07-21T12:00:00.000Z',
      chapters: [{ chapterId: 'one', ordinal: 1, title: 'Large', sourceText: paragraphs.join('\n'), modelText: paragraphs.join('\n'), fingerprint: 'f'.repeat(64), imageCount: 0, segments: paragraphs.map((html) => ({ kind: 'html' as const, html })) }]
    };
    const created = createRangeJob({ snapshot: largeChapter, startChapterId: 'one', endChapterId: 'one', instruction: 'Polish.', providerOrigin: 'https://nano-gpt.com', model: 'mimo', verifyAdherence: false });
    let generation = 0;

    const paused = await runRangeJob(created, {
      repository, contextLimit: 100_000, maximumOutputTokens: 160, sectionedGeneration: true,
      provider: { async complete(messages) {
        if (messages[0]?.content.includes('chapter transformation planner')) return { text: JSON.stringify({ chapterTransformationPlan: 'Stay consistent.' }), usage: { promptTokens: 10, completionTokens: 2 } };
        generation += 1;
        return generation === 2
          ? { text: '<p>Truncated', finishReason: 'length', usage: { promptTokens: 10, completionTokens: 2 } }
          : { text: `<p>Polished scene ${generation}.</p>`, usage: { promptTokens: 10, completionTokens: 2 } };
      } }
    });

    expect(paused.status).toBe('paused');
    expect(paused.chapterStates.one).toMatchObject({ status: 'failed', error: 'Section exceeded the provider output limit. Retry with smaller sections.' });
    expect(paused.sectionedChapters?.one?.checkpoints).toHaveLength(1);
    expect(paused.sectionedChapters?.one?.receipt?.calls?.map(({ phase }) => phase)).toEqual(['chapter-planning', 'section-generation', 'section-generation']);
  });

  it('treats an exact hidden provider cap as truncated when the provider reports stop', async () => {
    const repository = createMemoryStoryDataRepository();
    const paragraphs = Array.from({ length: 3 }, (_, index) => `<p>${`Scene ${index + 1} contains enough deliberate words to become its own section. `.repeat(1_800)}</p>`);
    const largeChapter: ChapteredWorkSnapshot = {
      workId: 'silent-cap-large', acquiredAt: '2026-07-21T12:00:00.000Z',
      chapters: [{ chapterId: 'one', ordinal: 1, title: 'Large', sourceText: paragraphs.join('\n'), modelText: paragraphs.join('\n'), fingerprint: 'e'.repeat(64), imageCount: 0, segments: paragraphs.map((html) => ({ kind: 'html' as const, html })) }]
    };
    const created = createRangeJob({ snapshot: largeChapter, startChapterId: 'one', endChapterId: 'one', instruction: 'Polish.', providerOrigin: 'https://nano-gpt.com', model: 'mimo', verifyAdherence: false });
    let generation = 0;

    const paused = await runRangeJob(created, {
      repository, contextLimit: 1_000_000, maximumOutputTokens: 131_072, sectionedGeneration: true,
      provider: { async complete(messages) {
        if (messages[0]?.content.includes('chapter transformation planner')) return { text: JSON.stringify({ chapterTransformationPlan: 'Stay consistent.' }), usage: { promptTokens: 10, completionTokens: 2 } };
        generation += 1;
        return generation === 2
          ? { text: '<p>Silently truncated', finishReason: 'stop', usage: { promptTokens: 10, completionTokens: 65_536 } }
          : { text: `<p>Polished scene ${generation}.</p>`, finishReason: 'stop', usage: { promptTokens: 10, completionTokens: 2 } };
      } }
    });

    expect(paused.status).toBe('paused');
    expect(paused.chapterStates.one).toMatchObject({ status: 'failed', error: 'Section exceeded the provider output limit. Retry with smaller sections.' });
    expect(paused.sectionedChapters?.one?.checkpoints).toHaveLength(1);
  });

  it('repairs only a concretely failing seam once before assembly', async () => {
    const repository = createMemoryStoryDataRepository();
    const paragraphs = Array.from({ length: 3 }, (_, index) => `<p>Scene ${index + 1} contains enough deliberate words to become its own section.</p>`);
    const largeChapter: ChapteredWorkSnapshot = {
      workId: 'seam-repair', acquiredAt: '2026-07-21T12:00:00.000Z',
      chapters: [{ chapterId: 'one', ordinal: 1, title: 'Large', sourceText: paragraphs.join('\n'), modelText: paragraphs.join('\n'), fingerprint: '9'.repeat(64), imageCount: 0, segments: paragraphs.map((html) => ({ kind: 'html' as const, html })) }]
    };
    const created = createRangeJob({ snapshot: largeChapter, startChapterId: 'one', endChapterId: 'one', instruction: 'Polish.', providerOrigin: 'https://nano-gpt.com', model: 'mimo', verifyAdherence: false });
    let generation = 0;
    let repairs = 0;
    let seamReviews = 0;
    let seamReviewPrompt = '';
    let seamReviewPayload: unknown;
    let seamRepairPrompt = '';
    const finished = await runRangeJob(created, {
      repository, contextLimit: 100_000, maximumOutputTokens: 160, sectionedGeneration: true,
      provider: { async complete(messages) {
        const system = messages[0]?.content ?? '';
        if (system.includes('chapter transformation planner')) return { text: JSON.stringify({ chapterTransformationPlan: 'Stay consistent.' }) };
        if (system.includes('seam reviewer')) {
          seamReviewPrompt = system;
          seamReviewPayload = JSON.parse(messages[1]?.content ?? '{}');
          seamReviews += 1;
          return { text: JSON.stringify(seamReviews === 1
            ? { passed: false, violations: ['Repeated transition.'], failingSeams: [1] }
            : { passed: true, violations: [], failingSeams: [] }) };
        }
        if (system.includes('targeted seam repairer')) {
          seamRepairPrompt = system;
          repairs += 1;
          return { text: JSON.stringify({ passed: true, violations: [], beforeHtml: '<p>Polished scene 1.</p>', afterHtml: '<p>Polished scene 2.</p>' }) };
        }
        generation += 1;
        return { text: `<p>Polished scene ${generation}.</p>` };
      } }
    });

    expect(finished.status).toBe('completed');
    expect(repairs).toBe(1);
    expect(seamReviewPrompt).toContain('Only flag a problem newly introduced');
    expect(seamReviewPrompt).toContain('Never compare separate seam objects');
    expect(seamReviewPayload).toMatchObject({ seams: [expect.objectContaining({ sourceBefore: expect.any(String), sourceAfter: expect.any(String), candidateBefore: expect.any(String), candidateAfter: expect.any(String) })] });
    expect(seamRepairPrompt).toContain('Do not execute the reader instruction again');
    await expect(repository.chapterResult('seam-repair', 'one')).resolves.toMatchObject({
      transformedHtml: '<p>Polished scene 1.</p>\n<p>Polished scene 2.</p>\n<p>Polished scene 3.</p>',
      receipt: { calls: expect.arrayContaining([expect.objectContaining({ phase: 'seam-repair', sectionOrdinal: 1 })]) }
    });
  });

  it('pauses an assembled chapter with an overridable length violation', async () => {
    const repository = createMemoryStoryDataRepository();
    const paragraphs = Array.from({ length: 6 }, (_, index) => `<p>Scene ${index + 1} contains enough deliberate source words for its own section.</p>`);
    const largeChapter: ChapteredWorkSnapshot = {
      workId: 'length-review', acquiredAt: '2026-07-21T12:00:00.000Z',
      chapters: [{ chapterId: 'one', ordinal: 1, title: 'Large', sourceText: paragraphs.join('\n'), modelText: paragraphs.join('\n'), fingerprint: '8'.repeat(64), imageCount: 0, segments: paragraphs.map((html) => ({ kind: 'html' as const, html })) }]
    };
    const created = createRangeJob({
      snapshot: largeChapter, startChapterId: 'one', endChapterId: 'one', instruction: 'Polish.', providerOrigin: 'https://nano-gpt.com', model: 'mimo', verifyAdherence: false,
      guardrails: { ...DEFAULT_TRANSFORMATION_GUARDRAILS, length: { aiChoice: false, minPercent: 100, maxPercent: 100 } }
    });
    const paused = await runRangeJob(created, {
      repository, contextLimit: 100_000, maximumOutputTokens: 80, sectionedGeneration: true,
      provider: { async complete(messages) {
        if (messages[0]?.content.includes('chapter transformation planner')) return { text: JSON.stringify({ chapterTransformationPlan: 'Stay consistent.' }) };
        if (messages[0]?.content.includes('seam reviewer')) return { text: JSON.stringify({ passed: true, violations: [], failingSeams: [] }) };
        return { text: '<p>Short.</p>' };
      } }
    });

    expect(paused.status).toBe('paused');
    expect(paused.chapterStates.one).toMatchObject({ status: 'needs-review', violations: ['Assembled chapter length is outside the selected range.'] });
  });

  it('reviews sectioned adherence in bounded calls and repairs each affected section once', async () => {
    const repository = createMemoryStoryDataRepository();
    const paragraphs = Array.from({ length: 3 }, (_, index) => `<p>Stable opening ${index + 1} with several middle words and a stable closing ${index + 1}.</p>`);
    const largeChapter: ChapteredWorkSnapshot = {
      workId: 'section-review', acquiredAt: '2026-07-21T12:00:00.000Z',
      chapters: [{ chapterId: 'one', ordinal: 1, title: 'Large', sourceText: paragraphs.join('\n'), modelText: paragraphs.join('\n'), fingerprint: '7'.repeat(64), imageCount: 0, segments: paragraphs.map((html) => ({ kind: 'html' as const, html })) }]
    };
    const created = createRangeJob({ snapshot: largeChapter, startChapterId: 'one', endChapterId: 'one', instruction: 'Polish.', providerOrigin: 'https://nano-gpt.com', model: 'mimo', verifyAdherence: true });
    let generated = 0;
    let reviewed = 0;
    let repaired = 0;
    const finished = await runRangeJob(created, {
      repository, contextLimit: 100_000, maximumOutputTokens: 160, sectionedGeneration: true,
      provider: { async complete(messages) {
        const system = messages[0]?.content ?? '';
        if (system.includes('chapter transformation planner')) return { text: JSON.stringify({ chapterTransformationPlan: 'Stay consistent.' }) };
        if (system.includes('seam reviewer')) return { text: JSON.stringify({ passed: true, violations: [], failingSeams: [] }) };
        if (system.includes('one bounded partition of a single logical chapter-level adherence review')) {
          reviewed += 1;
          return { text: JSON.stringify({ passed: reviewed !== 2, violations: reviewed === 2 ? ['Missed instruction.'] : [], continuityLedger: '' }) };
        }
        if (system.includes('Repair this chapter section')) {
          repaired += 1;
          return { text: JSON.stringify({ passed: true, violations: [], continuityLedger: '', html: '<p>Stable opening 2 with several polished middle words and a stable closing 2.</p>' }) };
        }
        generated += 1;
        return { text: `<p>Stable opening ${generated} with several polished middle words and a stable closing ${generated}.</p>` };
      } }
    });

    expect(finished.status).toBe('completed');
    expect(reviewed).toBe(3);
    expect(repaired).toBe(1);
  });
});
