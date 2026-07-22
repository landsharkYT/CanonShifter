import { describe, expect, it } from 'vitest';
import { createRangeJob, type ChapteredWorkSnapshot } from '../src/range/service';
import { runRangeJob, type RangeProvider } from '../src/range/runner';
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
  it('plans once, transforms sequentially, reviews, and checkpoints each accepted chapter', async () => {
    const calls: string[] = [];
    const provider: RangeProvider = {
      async complete(messages, _maxOutputTokens, _signal, onText) {
        const system = messages[0]?.content ?? '';
        if (system.includes('compact continuity brief')) {
          calls.push('plan');
          return { text: JSON.stringify({ continuityBrief: 'Facts.', styleProfile: 'Past tense.' }) };
        }
        if (system.includes('adherence reviewer')) {
          calls.push('review');
          return { text: JSON.stringify({ passed: true, violations: [], continuityLedger: 'Stable.' }) };
        }
        const chapter = messages[1]?.content.includes('One.') ? '1' : '2';
        calls.push(`transform-${chapter}`);
        onText?.(`<p>Changed ${chapter}.</p>`);
        return { text: `<p>Changed ${chapter}.</p>` };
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
    await expect(repository.resultsForWork('12345')).resolves.toHaveLength(2);
    await expect(repository.rangeJob(job.id)).resolves.toBeUndefined();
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
      provider: { async complete() { return { text: '<p>Far too short.</p>' }; } },
      repository, contextLimit: 1_000_000, maximumOutputTokens: 20_000
    });
    expect(paused.status).toBe('paused');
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
});
