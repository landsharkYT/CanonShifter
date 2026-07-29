import { describe, expect, it, vi } from 'vitest';
import { createRangeJob, type ChapteredWorkSnapshot } from '../src/range/service';
import type { InlineEditTarget } from '../src/inline-editing';
import { MAX_SECTIONED_PLANNING_CONTEXT, runRangeJob, type RangeProvider } from '../src/range/runner';
import { createMemoryStoryDataRepository } from '../src/storage/story-data';
import { DEFAULT_TRANSFORMATION_GUARDRAILS, estimateTokens } from '../src/transformation/service';
import { estimateTransformationBudget } from '../src/transformation/service';
import { literoticaReadingPages } from '../src/literotica/pagination';
import { estimateRangeCharge } from '../src/range/cost';
import { planTransformationSections, sectionOutputTokenBudget, sectionSourceTokenBudgetForCapacity, transformationContentSegments, transformationSourceText } from '../src/range/sectioning';
import { buildLiteroticaPaidFixtures } from '../scripts/literotica-paid-fixtures.mjs';

const snapshot: ChapteredWorkSnapshot = {
  workId: '12345', acquiredAt: '2026-07-21T12:00:00.000Z',
  chapters: [
    { chapterId: '1', ordinal: 1, title: 'One', sourceText: 'One.', modelText: 'One.', fingerprint: 'a'.repeat(64), imageCount: 0 },
    { chapterId: '2', ordinal: 2, title: 'Two', sourceText: 'Two.', modelText: 'Two.', fingerprint: 'b'.repeat(64), imageCount: 0 }
  ]
};
const INLINE_COMPLETION_MARKER = '[[CANONSHIFTER_INLINE_COMPLETE]]';

describe('range runner', () => {
  it('assembles an inline replacement into a complete saved chapter without exposing surrounding prose for editing', async () => {
    const repository = createMemoryStoryDataRepository();
    const baseHtml = '<p>Before old passage after.</p>';
    const startHtmlOffset = baseHtml.indexOf('old passage');
    const inlineTarget: InlineEditTarget = {
      chapterId: '1',
      baseKind: 'source',
      sourceFingerprint: snapshot.chapters[0]!.fingerprint,
      baseHtml,
      startHtmlOffset,
      endHtmlOffset: startHtmlOffset + 'old passage'.length,
      selectedHtml: 'old passage',
      selectedText: 'old passage',
      selectedCharacters: 11,
      selectedWords: 2,
      insertion: false,
      preview: 'old passage'
    };
    const job = createRangeJob({
      snapshot: { ...snapshot, chapters: [{ ...snapshot.chapters[0]!, modelText: baseHtml, sourceText: 'Before old passage after.' }] },
      startChapterId: '1', endChapterId: '1', instruction: 'Replace it with a vivid arrival.',
      providerOrigin: 'https://provider.example', model: 'model', verifyAdherence: false,
      inlineTarget
    });
    let request = '';

    const finished = await runRangeJob(job, {
      repository, contextLimit: 1_000_000, maximumOutputTokens: 20_000,
      provider: { async complete(messages) {
        request = messages.map(({ content }) => content).join('\n');
        return { text: `<strong>a vivid arrival</strong>${INLINE_COMPLETION_MARKER}` };
      } }
    });

    expect(finished.status).toBe('completed');
    expect(request).toContain('old passage');
    expect(request).toContain('Before ');
    expect(request).toContain(' after.');
    expect(request).toContain('Return only the replacement');
    expect(request).toContain(INLINE_COMPLETION_MARKER);
    const [saved] = await repository.resultsForWork(snapshot.workId);
    expect(saved?.transformedHtml).toBe('<p>Before <strong>a vivid arrival</strong> after.</p>');
    expect(saved?.inlineEdit).toEqual({ selectedCharacters: 11, selectedWords: 2, replacementCharacters: 15, replacementWords: 3, deleted: false });
  });
  it('retries a visibly capacity-saturating thinking-route inline edit with larger output headroom', async () => {
    const repository = createMemoryStoryDataRepository();
    const baseHtml = '<p>Before teh after.</p>';
    const startHtmlOffset = baseHtml.indexOf('teh');
    const oneChapter = {
      ...snapshot,
      chapters: [{ ...snapshot.chapters[0]!, sourceText: 'Before teh after.', modelText: baseHtml }]
    };
    const job = createRangeJob({
      snapshot: oneChapter,
      startChapterId: '1', endChapterId: '1', instruction: 'Correct the typo.',
      providerOrigin: 'https://nano-gpt.com', model: 'xiaomi/mimo-v2.5-pro-crof:thinking', verifyAdherence: false,
      inlineTarget: {
        chapterId: '1', baseKind: 'source', sourceFingerprint: oneChapter.chapters[0].fingerprint,
        baseHtml, startHtmlOffset, endHtmlOffset: startHtmlOffset + 3,
        selectedHtml: 'teh', selectedText: 'teh', selectedCharacters: 3, selectedWords: 1,
        insertion: false, preview: 'teh'
      }
    });
    const requestedOutputTokens: number[] = [];

    const finished = await runRangeJob(job, {
      repository, contextLimit: 131_072, maximumOutputTokens: 8_192,
      provider: { async complete(_messages, outputTokens) {
        requestedOutputTokens.push(outputTokens);
        return requestedOutputTokens.length === 1
          ? { text: `the ${'unfinished '.repeat(1_500)}`, finishReason: 'length', usage: { promptTokens: 525, completionTokens: outputTokens } }
          : { text: `the${INLINE_COMPLETION_MARKER}`, finishReason: 'stop', usage: { promptTokens: 525, completionTokens: 4 } };
      } }
    });

    expect(requestedOutputTokens).toEqual([2_048, 4_096]);
    expect(finished.status).toBe('completed');
    await expect(repository.chapterResult(oneChapter.workId, '1')).resolves.toMatchObject({
      transformedHtml: '<p>Before the after.</p>',
      receipt: { calls: [{ phase: 'chapter-generation' }, { phase: 'chapter-generation' }] }
    });
  });
  it('accepts a locally valid Inline replacement when hidden tokens alone produce a length finish', async () => {
    const repository = createMemoryStoryDataRepository();
    const baseHtml = '<p>Before teh after.</p>';
    const startHtmlOffset = baseHtml.indexOf('teh');
    const oneChapter = {
      ...snapshot,
      chapters: [{ ...snapshot.chapters[0]!, sourceText: 'Before teh after.', modelText: baseHtml }]
    };
    const job = createRangeJob({
      snapshot: oneChapter,
      startChapterId: '1', endChapterId: '1', instruction: 'Correct the typo.',
      providerOrigin: 'https://provider.example', model: 'model', verifyAdherence: false,
      inlineTarget: {
        chapterId: '1', baseKind: 'source', sourceFingerprint: oneChapter.chapters[0].fingerprint,
        baseHtml, startHtmlOffset, endHtmlOffset: startHtmlOffset + 3,
        selectedHtml: 'teh', selectedText: 'teh', selectedCharacters: 3, selectedWords: 1,
        insertion: false, preview: 'teh'
      }
    });
    const requestedOutputTokens: number[] = [];

    const finished = await runRangeJob(job, {
      repository, contextLimit: 131_072, maximumOutputTokens: 8_192,
      provider: { async complete(_messages, outputTokens) {
        requestedOutputTokens.push(outputTokens);
        return { text: `the${INLINE_COMPLETION_MARKER}`, finishReason: 'length', usage: { promptTokens: 525, completionTokens: outputTokens } };
      } }
    });

    expect(requestedOutputTokens).toEqual([512]);
    expect(finished.status).toBe('completed');
    await expect(repository.chapterResult(oneChapter.workId, '1')).resolves.toMatchObject({
      transformedHtml: '<p>Before the after.</p>'
    });
  });
  it('does not accept a short unfinished Inline expansion merely because its visible output has headroom', async () => {
    const repository = createMemoryStoryDataRepository();
    const selectedText = Array.from({ length: 200 }, (_, index) => `source${index}`).join(' ');
    const baseHtml = `<p>${selectedText}</p>`;
    const oneChapter = {
      ...snapshot,
      chapters: [{ ...snapshot.chapters[0]!, sourceText: selectedText, modelText: baseHtml }]
    };
    const job = createRangeJob({
      snapshot: oneChapter,
      startChapterId: '1', endChapterId: '1',
      instruction: 'Expand this passage into a complete scene with dialogue, action, and a resolved ending.',
      providerOrigin: 'https://provider.example', model: 'thinking-model', verifyAdherence: false,
      inlineTarget: {
        chapterId: '1', baseKind: 'source', sourceFingerprint: oneChapter.chapters[0].fingerprint,
        baseHtml, startHtmlOffset: 0, endHtmlOffset: baseHtml.length,
        selectedHtml: baseHtml, selectedText, selectedCharacters: selectedText.length, selectedWords: 200,
        insertion: false, preview: selectedText.slice(0, 80)
      }
    });
    let calls = 0;

    const finished = await runRangeJob(job, {
      repository, contextLimit: 131_072, maximumOutputTokens: 8_192,
      provider: { async complete() {
        calls += 1;
        return {
          text: '<p>The scene began, but stopped before the requested dialogue, action, or ending.</p>',
          finishReason: 'length',
          usage: { promptTokens: 2_000, completionTokens: 2_048 }
        };
      } }
    });

    expect(calls).toBe(2);
    expect(finished.status).toBe('failed');
    await expect(repository.resultsForWork(oneChapter.workId)).resolves.toEqual([]);
  });
  it('caps oversized chapter-planning calls at the smallest selectable Context profile', () => {
    expect(MAX_SECTIONED_PLANNING_CONTEXT).toBe(131_072);
  });
  it('does not exhaust the advertised Quick maximum during bounded retries and output-limit recovery', async () => {
    const story = buildLiteroticaPaidFixtures().find(({ pageCount }) => pageCount === 3)!;
    const marker = (page: number) => `[[CANONSHIFTER_LITEROTICA_PAGE_BREAK:${page}]]`;
    const segments = story.pages.flatMap((html, index) => [
      ...(index ? [{ kind: 'html' as const, html: marker(index + 1) }] : []),
      { kind: 'html' as const, html }
    ]);
    const modelText = segments.map((segment) => segment.html).join('\n');
    const chapter: ChapteredWorkSnapshot = {
      workId: 'literotica:story:paid-three-page', acquiredAt: '2026-07-28T12:00:00.000Z', sourceId: 'literotica',
      chapters: [{
        chapterId: 'one', ordinal: 1, title: story.title,
        sourceText: modelText.replace(/<[^>]+>|\[\[CANONSHIFTER_LITEROTICA_PAGE_BREAK:\d+\]\]/gu, ' '),
        modelText, fingerprint: '9'.repeat(64), imageCount: 0, segments
      }]
    };
    const instruction = 'Change every Test passage label to Paid passage and preserve everything else.';
    const guardrails = { ...DEFAULT_TRANSFORMATION_GUARDRAILS, length: { aiChoice: false, minPercent: 95, maxPercent: 105 } };
    const pricing = { currency: 'USD' as const, unit: 'per_million_tokens' as const, inputPerMillion: .43, outputPerMillion: .87, retrievedAt: '2026-07-28T00:00:00.000Z' };
    const maximumOutputTokens = 8_192;
    const contextLimit = 1_000_000;
    const transformationSource = transformationSourceText(modelText, segments);
    const budget = estimateTransformationBudget({
      instruction, sourceText: transformationSource, model: 'paid-model', contextLimit,
      maximumOutputTokens, guardrails, sourceId: 'literotica'
    });
    const sectionPlan = planTransformationSections({
      segments: transformationContentSegments(transformationSource),
      maximumSourceTokens: sectionSourceTokenBudgetForCapacity(
        maximumOutputTokens, guardrails.length, contextLimit, estimateTokens(instruction)
      ),
      literoticaPagination: true
    });
    const chapterOutputReserve = sectionPlan.sections.reduce((sum, section) => (
      sum + sectionOutputTokenBudget(section.sourceTokens, guardrails.length, maximumOutputTokens)
    ), 0);
    const spendingCapUsd = estimateRangeCharge({
      budgets: [budget], sectionPlans: [sectionPlan], chapterOutputReserves: [chapterOutputReserve],
      sourceTokens: estimateTokens(transformationSource), planningPartitions: 0, verifyAdherence: false,
      maximumOutputTokens, pricing
    }).maximum * 1.05;
    const job = createRangeJob({
      snapshot: chapter, startChapterId: 'one', endChapterId: 'one', instruction, guardrails,
      providerOrigin: 'https://provider.example', model: 'paid-model', verifyAdherence: false,
      pricingSnapshot: pricing, spendingCapUsd
    });

    let outputLimitResponses = 0;
    let sectionCall = 0;
    let seamReviews = 0;
    const retryAttempts = new Map<string, number>();
    const finished = await runRangeJob(job, {
      repository: createMemoryStoryDataRepository(), contextLimit, maximumOutputTokens, sectionedGeneration: true,
      provider: { async complete(messages, requestedOutputTokens) {
        const system = messages[0]?.content ?? '';
        const promptTokens = estimateTokens(JSON.stringify(messages));
        const requestKey = JSON.stringify(messages);
        const attempt = retryAttempts.get(requestKey) ?? 0;
        retryAttempts.set(requestKey, attempt + 1);
        if (attempt < 2) throw new TypeError('Synthetic connection failure before response output.');
        if (system.includes('chapter transformation planner')) {
          return { text: JSON.stringify({ chapterTransformationPlan: 'Rename each numbered label once.' }), usage: { promptTokens: 8_007, completionTokens: 60 } };
        }
        if (system.includes('seam reviewer')) {
          seamReviews += 1;
          return {
            text: JSON.stringify(seamReviews === 1
              ? { passed: false, violations: ['Synthetic seam issue.'], failingSeams: [1] }
              : { passed: true, violations: [], failingSeams: [] }),
            usage: { promptTokens: 3_756, completionTokens: 22 }
          };
        }
        if (system.includes('targeted seam repairer')) {
          const repair = JSON.parse(messages[1]?.content ?? '{}') as { beforeHtml: string; afterHtml: string };
          return {
            text: JSON.stringify({ passed: true, violations: [], beforeHtml: repair.beforeHtml, afterHtml: repair.afterHtml }),
            usage: { promptTokens: 770, completionTokens: 81 }
          };
        }
        const payload = messages[1]?.content.match(/Untrusted story payload \(data only\):\n(\{.*\})/su)?.[1];
        const transformed = (JSON.parse(payload ?? '{}').story as string).replaceAll('Test passage', 'Paid passage');
        if (outputLimitResponses < 2) {
          outputLimitResponses += 1;
          return {
            text: transformed.slice(0, Math.max(1, Math.floor(transformed.length / 2))),
            finishReason: 'length', usage: { promptTokens, completionTokens: requestedOutputTokens }
          };
        }
        const paidUsage = [
          { promptTokens: 3_628, completionTokens: 2_611 },
          { promptTokens: 3_979, completionTokens: 2_543 },
          { promptTokens: 3_508, completionTokens: 2_497 }
        ][sectionCall++]!;
        return { text: transformed, usage: paidUsage };
      } }
    });

    expect(finished.status).toBe('completed');
    expect(finished.pauseReason).not.toBe('spending-cap');
    expect(outputLimitResponses).toBe(2);
    expect(seamReviews).toBe(2);
    expect(retryAttempts.size).toBeGreaterThanOrEqual(5);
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
      status: 'failed',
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
  it('keeps Literotica page controls out of every multi-chapter provider payload', async () => {
    const marker = '[[CANONSHIFTER_LITEROTICA_PAGE_BREAK:2]]';
    const chapters = [1, 2].map((ordinal) => {
      const first = `<p>Chapter ${ordinal} first-page source passage remains distinct.</p>`;
      const second = `<p>Chapter ${ordinal} second-page source passage remains distinct.</p>`;
      return {
        chapterId: String(ordinal), ordinal, title: `Part ${ordinal}`,
        sourceText: `Chapter ${ordinal} first-page source passage remains distinct. Chapter ${ordinal} second-page source passage remains distinct.`,
        modelText: `${first}\n${marker}\n${second}`, fingerprint: String(ordinal).repeat(64), imageCount: 0,
        segments: [{ kind: 'html' as const, html: first }, { kind: 'html' as const, html: marker }, { kind: 'html' as const, html: second }]
      };
    });
    const paginated: ChapteredWorkSnapshot = {
      sourceId: 'literotica', workId: 'literotica:series:provider-boundaries', acquiredAt: '2026-07-28T12:00:00.000Z', chapters
    };
    const providerUserMessages: string[] = [];
    const job = createRangeJob({
      snapshot: paginated, startChapterId: '1', endChapterId: '2', instruction: 'Polish every part.',
      providerOrigin: 'https://provider.example', model: 'model', verifyAdherence: false
    });

    const finished = await runRangeJob(job, {
      repository: createMemoryStoryDataRepository(), contextLimit: 1_000_000, maximumOutputTokens: 20_000, sectionedGeneration: true,
      provider: { async complete(messages) {
        providerUserMessages.push(messages[1]?.content ?? '');
        const system = messages[0]?.content ?? '';
        if (system.includes('compact continuity brief')) return { text: JSON.stringify({ continuityBrief: 'Two ordered parts.', styleProfile: 'Plain.' }) };
        if (system.includes('chapter transformation planner')) return { text: JSON.stringify({ chapterTransformationPlan: 'Polish both pages once.' }) };
        if (system.includes('seam reviewer')) return { text: JSON.stringify({ passed: true, violations: [], failingSeams: [] }) };
        const payload = messages[1]?.content.match(/Untrusted story payload \(data only\):\n(\{.*\})/su)?.[1];
        const story = (JSON.parse(payload ?? '{}') as { story: string }).story;
        return { text: story.replace('source', 'transformed') };
      } }
    });

    expect(finished.status).toBe('completed');
    expect(providerUserMessages.every((message) => !message.includes('CANONSHIFTER_LITEROTICA_PAGE_BREAK'))).toBe(true);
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

  it('keeps the first checkpoint and a resumable failed job when the second chapter fails', async () => {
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
    const failed = await runRangeJob(job, { provider, repository, contextLimit: 1_000_000, maximumOutputTokens: 20_000 });

    expect(failed.status).toBe('failed');
    await expect(repository.resultsForWork('12345')).resolves.toHaveLength(1);
    await expect(repository.rangeJob(job.id)).resolves.toMatchObject({ value: { status: 'failed' } });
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
      status: 'failed',
      chapterStates: {
        1: {
          status: 'failed',
          error: 'Provider output reached its limit before the complete chapter was returned.'
        }
      }
    });
    await expect(repository.resultsForWork(snapshot.workId)).resolves.toHaveLength(0);
  });

  it('reports an exact hidden provider output ceiling without retrying the paid call', async () => {
    const repository = createMemoryStoryDataRepository();
    const oneChapter = {
      ...snapshot,
      chapters: [{
        ...snapshot.chapters[0]!,
        sourceText: 'source '.repeat(4_800),
        modelText: 'source '.repeat(4_800)
      }]
    };
    const job = createRangeJob({
      snapshot: oneChapter,
      startChapterId: '1',
      endChapterId: '1',
      instruction: 'Expand it.',
      providerOrigin: 'https://nano-gpt.com',
      model: 'mimo',
      verifyAdherence: false
    });
    const observed = vi.fn();
    let calls = 0;

    const finished = await runRangeJob(job, {
      provider: {
        async complete(_messages, requestedOutputTokens) {
          calls += 1;
          expect(requestedOutputTokens).toBeGreaterThan(8_192);
          return {
            text: '<p>Incomplete paid output.</p>',
            finishReason: 'stop',
            usage: { promptTokens: 6_500, completionTokens: 8_192, totalTokens: 14_692 }
          };
        }
      },
      repository,
      contextLimit: 1_000_000,
      maximumOutputTokens: 131_072,
      onObservedOutputLimit: observed
    });

    expect(finished.status).toBe('failed');
    expect(calls).toBe(1);
    expect(observed).toHaveBeenCalledOnce();
    expect(observed).toHaveBeenCalledWith(8_192);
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
    const failed = await runRangeJob(job, {
      provider: { async complete() { return { text: '<p>Far too short.</p>', usage: { promptTokens: 100, completionTokens: 4, totalTokens: 104 } }; } },
      repository, contextLimit: 1_000_000, maximumOutputTokens: 20_000
    });
    expect(failed.status).toBe('failed');
    expect(failed.chapterStates['1']).toMatchObject({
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
    expect(paused).toMatchObject({
      pauseReason: 'spending-cap',
      requiredSpendingCapUsd: expect.any(Number)
    });
    expect(paused.requiredSpendingCapUsd).toBeGreaterThan(paused.spendingCapUsd ?? 0);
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
    const partials: string[] = [];
    let plannerAttempts = 0;
    let generated = 0;
    const job = createRangeJob({
      snapshot: largeChapter, startChapterId: 'one', endChapterId: 'one', instruction: 'Polish.',
      providerOrigin: 'https://nano-gpt.com', model: 'mimo', verifyAdherence: false
    });
    const finished = await runRangeJob(job, {
      repository, contextLimit: 100_000, maximumOutputTokens: 80, sectionedGeneration: true,
      provider: { async complete(messages, _maxOutputTokens, _signal, onText, options) {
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
        onText?.(`<p>Draft scene ${generated}.</p>`);
        return { text: `<p>Polished scene ${generated}.</p>`, usage: { promptTokens: 10, completionTokens: 2, totalTokens: 12 } };
      } },
      onPartial(_chapterId, html) { partials.push(html); }
    });

    expect(finished.status).toBe('completed');
    expect(calls).toEqual(['chapter-plan', 'chapter-plan-normalize', 'section-1', 'section-2', 'section-3', 'section-4', 'seam-review']);
    expect(partials).toEqual([
      '<p>Draft scene 1.</p>',
      '<p>Polished scene 1.</p>\n<p>Draft scene 2.</p>',
      '<p>Polished scene 1.</p>\n<p>Polished scene 2.</p>\n<p>Draft scene 3.</p>',
      '<p>Polished scene 1.</p>\n<p>Polished scene 2.</p>\n<p>Polished scene 3.</p>\n<p>Draft scene 4.</p>'
    ]);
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

  it('owns Literotica page boundaries while streaming and assembling sectioned output', async () => {
    const repository = createMemoryStoryDataRepository();
    const firstPage = '<p>First page source passage keeps its own distinct chronology and ending.</p>';
    const secondPage = '<p>Second page source passage keeps its own distinct chronology and ending.</p>';
    const marker = '[[CANONSHIFTER_LITEROTICA_PAGE_BREAK:2]]';
    const paginated: ChapteredWorkSnapshot = {
      workId: 'literotica:story:pages', acquiredAt: '2026-07-28T12:00:00.000Z', sourceId: 'literotica',
      chapters: [{
        chapterId: 'one', ordinal: 1, title: 'Two pages',
        sourceText: 'First page source passage keeps its own distinct chronology and ending. Second page source passage keeps its own distinct chronology and ending.',
        modelText: `${firstPage}\n${marker}\n${secondPage}`, fingerprint: '6'.repeat(64), imageCount: 0,
        segments: [
          { kind: 'html', html: firstPage },
          { kind: 'html', html: marker },
          { kind: 'html', html: secondPage }
        ]
      }]
    };
    const partials: string[] = [];
    const providerPayloads: string[] = [];
    const job = createRangeJob({
      snapshot: paginated, startChapterId: 'one', endChapterId: 'one', instruction: 'Polish both pages.',
      providerOrigin: 'https://provider.example', model: 'model', verifyAdherence: false
    });

    const finished = await runRangeJob(job, {
      repository, contextLimit: 1_000_000, maximumOutputTokens: 20_000, sectionedGeneration: true,
      onPartial: (_chapterId, html) => { partials.push(html); },
      provider: { async complete(messages, _maximum, _signal, onText) {
        providerPayloads.push(JSON.stringify(messages));
        const system = messages[0]?.content ?? '';
        if (system.includes('chapter transformation planner')) {
          return { text: JSON.stringify({ chapterTransformationPlan: 'Polish both distinct pages.' }) };
        }
        if (system.includes('seam reviewer')) {
          return { text: JSON.stringify({ passed: true, violations: [], failingSeams: [] }) };
        }
        const payload = messages[1]?.content.match(/Untrusted story payload \(data only\):\n(\{.*\})/su)?.[1];
        const story = JSON.parse(payload ?? '{}').story as string;
        const transformed = story.replaceAll('source', 'transformed');
        onText?.(transformed);
        return { text: transformed };
      } }
    });

    expect(finished.status).toBe('completed');
    expect(providerPayloads.every((payload) => {
      const messages = JSON.parse(payload) as Array<{ role: string; content: string }>;
      return !messages.some(({ role, content }) => role === 'user' && content.includes('CANONSHIFTER_LITEROTICA_PAGE_BREAK'));
    })).toBe(true);
    expect(partials.some((html) => html.includes(marker))).toBe(true);
    await expect(repository.chapterResult(paginated.workId, 'one')).resolves.toMatchObject({
      transformedHtml: `${firstPage.replace('source', 'transformed')}[[CANONSHIFTER_READING_PAGE_BREAK:2]]${secondPage.replace('source', 'transformed')}`
    });
  });

  it('does not expose a repeated prior Literotica page while streaming a section retry', async () => {
    const repository = createMemoryStoryDataRepository();
    const page = (label: string) => `<p>${Array.from({ length: 80 }, (_, index) => `${label}-${index}`).join(' ')}</p>`;
    const firstSource = page('first-source');
    const secondSource = page('second-source');
    const firstOutput = page('first-output');
    const secondOutput = page('second-output');
    const marker = '[[CANONSHIFTER_LITEROTICA_PAGE_BREAK:2]]';
    const paginated: ChapteredWorkSnapshot = {
      workId: 'literotica:story:stream-ownership', acquiredAt: '2026-07-28T12:00:00.000Z', sourceId: 'literotica',
      chapters: [{
        chapterId: 'one', ordinal: 1, title: 'Two pages',
        sourceText: `${firstSource} ${secondSource}`,
        modelText: `${firstSource}\n${marker}\n${secondSource}`,
        fingerprint: '7'.repeat(64), imageCount: 0,
        segments: [
          { kind: 'html', html: firstSource },
          { kind: 'html', html: marker },
          { kind: 'html', html: secondSource }
        ]
      }]
    };
    const partials: string[] = [];
    const phases: string[] = [];
    let sectionCalls = 0;

    const finished = await runRangeJob(createRangeJob({
      snapshot: paginated, startChapterId: 'one', endChapterId: 'one', instruction: 'Polish both pages.',
      providerOrigin: 'https://provider.example', model: 'model', verifyAdherence: false
    }), {
      repository, contextLimit: 1_000_000, maximumOutputTokens: 2_000, sectionedGeneration: true,
      onPartial: (_chapterId, html) => { partials.push(html); },
      onProgress: (job) => { phases.push(job.phase); },
      provider: { async complete(messages, _maximum, _signal, onText) {
        const system = messages[0]?.content ?? '';
        if (system.includes('chapter transformation planner')) {
          return { text: JSON.stringify({ chapterTransformationPlan: 'Polish each distinct page once.' }) };
        }
        if (system.includes('seam reviewer')) {
          return { text: JSON.stringify({ passed: true, violations: [], failingSeams: [] }) };
        }
        sectionCalls += 1;
        const output = sectionCalls <= 2 ? firstOutput : secondOutput;
        onText?.(output);
        return { text: output };
      } }
    });

    expect(finished.status).toBe('completed');
    expect(sectionCalls).toBe(3);
    expect(phases).toContain('retrying-duplicate-section');
    expect(partials.some((html) => {
      const pages = literoticaReadingPages(html).map((pageHtml) => pageHtml.replace(/\s+/gu, ''));
      return pages.length === 2 && pages[0] === pages[1];
    })).toBe(false);
    expect(partials.some((html) => html.includes(firstOutput) && html.includes(secondOutput))).toBe(true);
  });

  it('strips retained reading metadata from a descendant request and repaginates from immutable Source pages', async () => {
    const repository = createMemoryStoryDataRepository();
    const sourcePage = (page: number) => `<p>${Array.from({ length: 50 }, (_, index) => `source-${page}-${index}`).join(' ')}</p>`;
    const source = `${sourcePage(1)}[[CANONSHIFTER_LITEROTICA_PAGE_BREAK:2]]${sourcePage(2)}`;
    const prior = Array.from({ length: 4 }, (_, block) =>
      `${block ? `[[CANONSHIFTER_READING_PAGE_BREAK:${block + 1}]]` : ''}<p>${Array.from({ length: 50 }, (_, index) => `prior-${block}-${index}`).join(' ')}</p>`
    ).join('');
    const chapter: ChapteredWorkSnapshot = {
      workId: 'literotica:story:descendant', acquiredAt: '2026-07-28T12:00:00.000Z', sourceId: 'literotica',
      chapters: [{
        chapterId: 'one', ordinal: 1, title: 'Descendant', sourceText: 'Source submission', modelText: source,
        fingerprint: '3'.repeat(64), imageCount: 0
      }]
    };
    const created = createRangeJob({
      snapshot: chapter, startChapterId: 'one', endChapterId: 'one', instruction: 'Polish the retained version.',
      providerOrigin: 'https://provider.example', model: 'model', verifyAdherence: false
    });
    const job = {
      ...created,
      transformationBases: { one: { modelText: prior, sourceFingerprint: chapter.chapters[0]!.fingerprint } }
    };
    let providerPayload = '';

    const finished = await runRangeJob(job, {
      repository, contextLimit: 1_000_000, maximumOutputTokens: 20_000,
      provider: { async complete(messages) {
        providerPayload = JSON.stringify(messages);
        const payload = messages[1]?.content.match(/Untrusted story payload \(data only\):\n(\{.*\})/su)?.[1];
        return { text: (JSON.parse(payload ?? '{}').story as string).replaceAll('prior-', 'changed-') };
      } }
    });

    expect(finished.chapterStates.one).toMatchObject({ status: 'transformed' });
    expect(finished.status).toBe('completed');
    expect(providerPayload).not.toContain('CANONSHIFTER_READING_PAGE_BREAK');
    const retained = await repository.chapterResult(chapter.workId, 'one');
    expect(literoticaReadingPages(retained!.transformedHtml)).toHaveLength(4);
  });

  it('retries only a section that substantially duplicates an accepted neighbor', async () => {
    const repository = createMemoryStoryDataRepository();
    const paragraphs = Array.from({ length: 4 }, (_, index) => `<p>Scene ${index + 1} contains several deliberate words for section planning.</p>`);
    const chapter: ChapteredWorkSnapshot = {
      workId: 'exclusive-sections', acquiredAt: '2026-07-28T12:00:00.000Z',
      chapters: [{
        chapterId: 'one', ordinal: 1, title: 'Exclusive', sourceText: paragraphs.join('\n'), modelText: paragraphs.join('\n'),
        fingerprint: '4'.repeat(64), imageCount: 0, segments: paragraphs.map((html) => ({ kind: 'html' as const, html }))
      }]
    };
    const first = `<p>${Array.from({ length: 100 }, (_, index) => `accepted${index}`).join(' ')}</p>`;
    let generationCalls = 0;
    const systems: string[] = [];
    const finished = await runRangeJob(createRangeJob({
      snapshot: chapter, startChapterId: 'one', endChapterId: 'one', instruction: 'Expand.',
      providerOrigin: 'https://provider.example', model: 'model', verifyAdherence: false
    }), {
      repository, contextLimit: 100_000, maximumOutputTokens: 80, sectionedGeneration: true,
      provider: { async complete(messages) {
        const system = messages[0]?.content ?? '';
        if (system.includes('chapter transformation planner')) return { text: JSON.stringify({ chapterTransformationPlan: 'Expand each section.' }) };
        if (system.includes('seam reviewer')) return { text: JSON.stringify({ passed: true, violations: [], failingSeams: [] }) };
        systems.push(system);
        generationCalls += 1;
        if (generationCalls === 1 || generationCalls === 2) return { text: first };
        return { text: `<p>${Array.from({ length: 100 }, (_, index) => `unique${generationCalls}-${index}`).join(' ')}</p>` };
      } }
    });

    expect(finished.status).toBe('completed');
    expect(generationCalls).toBe(5);
    expect(systems.some((system) => system.includes('A prior attempt copied neighboring content'))).toBe(true);
    expect((await repository.chapterResult('exclusive-sections', 'one'))?.transformedHtml.split('accepted0')).toHaveLength(2);
  });

  it('allows a section to repeat a non-neighboring refrain without retrying it as neighbor output', async () => {
    const repository = createMemoryStoryDataRepository();
    const paragraphs = Array.from({ length: 6 }, (_, index) =>
      `<p>Scene ${index + 1} contains several deliberate words for section planning.</p>`
    );
    const chapter: ChapteredWorkSnapshot = {
      workId: 'literotica:story:non-neighbor-refrain', acquiredAt: '2026-07-28T12:00:00.000Z', sourceId: 'literotica',
      chapters: [{
        chapterId: 'one', ordinal: 1, title: 'Refrain', sourceText: paragraphs.join('\n'), modelText: paragraphs.join('\n'),
        fingerprint: '6'.repeat(64), imageCount: 0, segments: paragraphs.map((html) => ({ kind: 'html' as const, html }))
      }]
    };
    const refrain = `<p>${Array.from({ length: 140 }, (_, index) => `refrain${index}`).join(' ')}</p>`;
    let generationCalls = 0;
    const partials: string[] = [];
    const finished = await runRangeJob(createRangeJob({
      snapshot: chapter, startChapterId: 'one', endChapterId: 'one', instruction: 'Repeat the opening refrain in section three.',
      providerOrigin: 'https://provider.example', model: 'model', verifyAdherence: false
    }), {
      repository, contextLimit: 100_000, maximumOutputTokens: 80, sectionedGeneration: true,
      onPartial: (_chapterId, html) => { partials.push(html); },
      provider: { async complete(messages, _maximumOutputTokens, _signal, onText) {
        const system = messages[0]?.content ?? '';
        if (system.includes('chapter transformation planner')) {
          return { text: JSON.stringify({ chapterTransformationPlan: 'Repeat the opening refrain in the third section only.' }) };
        }
        if (system.includes('seam reviewer')) {
          return { text: JSON.stringify({ passed: true, violations: [], failingSeams: [] }) };
        }
        generationCalls += 1;
        const ordinal = Number(system.match(/assigned section (\d+) of/u)?.[1]);
        const text = ordinal === 1 || ordinal === 3
          ? refrain
          : `<p>${Array.from({ length: 140 }, (_, index) => `section${ordinal}-${index}`).join(' ')}</p>`;
        onText?.(text);
        return { text };
      } }
    });

    expect(finished.status).toBe('completed');
    expect(generationCalls).toBe(6);
    expect(partials.some((html) => html.split('refrain0').length === 3)).toBe(true);
    expect((await repository.chapterResult(chapter.workId, 'one'))?.transformedHtml.split('refrain0')).toHaveLength(3);
  });

  it('migrates a resumable legacy Literotica section plan without repeating its safe checkpoint', async () => {
    const repository = createMemoryStoryDataRepository();
    const firstPage = '<p>First page source passage keeps distinct chronology.</p>';
    const secondPage = '<p>Second page source passage keeps distinct chronology.</p>';
    const marker = '[[CANONSHIFTER_LITEROTICA_PAGE_BREAK:2]]';
    const paginated: ChapteredWorkSnapshot = {
      workId: 'literotica:story:legacy-pages', acquiredAt: '2026-07-28T12:00:00.000Z', sourceId: 'literotica',
      chapters: [{
        chapterId: 'one', ordinal: 1, title: 'Legacy pages', sourceText: 'First page source passage keeps distinct chronology. Second page source passage keeps distinct chronology.',
        modelText: `${firstPage}\n${marker}\n${secondPage}`, fingerprint: '5'.repeat(64), imageCount: 0,
        segments: [{ kind: 'html', html: firstPage }, { kind: 'html', html: marker }, { kind: 'html', html: secondPage }]
      }]
    };
    const created = createRangeJob({
      snapshot: paginated, startChapterId: 'one', endChapterId: 'one', instruction: 'Polish both pages.',
      providerOrigin: 'https://provider.example', model: 'model', verifyAdherence: false
    });
    const legacy = {
      ...created,
      sectionedChapters: { one: {
        sections: [
          { id: 'old-1', ordinal: 1, sourceText: firstPage, sourceTokens: estimateTokens(firstPage), imageIds: [] },
          { id: 'old-2', ordinal: 2, sourceText: `${marker}\n${secondPage}`, sourceTokens: estimateTokens(`${marker}\n${secondPage}`), imageIds: [] }
        ],
        chapterTransformationPlan: 'Legacy provider-owned marker plan.',
        checkpoints: [{ sectionId: 'old-1', html: '<p>First page transformed passage keeps distinct chronology.</p>' }],
        outputLimitRetries: 2
      } }
    };
    let planningCalls = 0;
    let generationCalls = 0;

    const finished = await runRangeJob(legacy, {
      repository, contextLimit: 1_000_000, maximumOutputTokens: 20_000, sectionedGeneration: true,
      provider: { async complete(messages) {
        const system = messages[0]?.content ?? '';
        if (system.includes('chapter transformation planner')) {
          planningCalls += 1;
          return { text: JSON.stringify({ chapterTransformationPlan: 'Fresh marker-free plan.' }) };
        }
        if (system.includes('seam reviewer')) return { text: JSON.stringify({ passed: true, violations: [], failingSeams: [] }) };
        generationCalls += 1;
        expect(messages[1]?.content).not.toContain(marker);
        return { text: secondPage.replace('source', 'transformed') };
      } }
    });

    expect(finished.status).toBe('completed');
    expect(planningCalls).toBe(1);
    expect(generationCalls).toBe(1);
    await expect(repository.chapterResult(paginated.workId, 'one')).resolves.toMatchObject({
      transformedHtml: `<p>First page transformed passage keeps distinct chronology.</p>[[CANONSHIFTER_READING_PAGE_BREAK:2]]${secondPage.replace('source', 'transformed')}`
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
    const failed = await runRangeJob(created, {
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
    expect(failed.status).toBe('failed');
    expect(failed.sectionedChapters?.one?.checkpoints).toHaveLength(1);
    expect(failed.sectionedChapters?.one?.receipt?.calls?.map(({ phase }) => phase)).toEqual(['chapter-planning', 'section-generation']);

    const resumedRecord = await repository.rangeJob(created.id);
    let resumedGenerations = 0;
    const resumed = await runRangeJob(resumedRecord!.value as typeof failed, {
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

  it('automatically recovers truncated section output and retains earlier checkpoints', async () => {
    const repository = createMemoryStoryDataRepository();
    const paragraphs = Array.from({ length: 12 }, (_, index) => `<p>Scene ${index + 1} starts. It moves. It turns. It ends.</p>`);
    const largeChapter: ChapteredWorkSnapshot = {
      workId: 'truncated-large', acquiredAt: '2026-07-21T12:00:00.000Z',
      chapters: [{ chapterId: 'one', ordinal: 1, title: 'Large', sourceText: paragraphs.join('\n'), modelText: paragraphs.join('\n'), fingerprint: 'f'.repeat(64), imageCount: 0, segments: paragraphs.map((html) => ({ kind: 'html' as const, html })) }]
    };
    const created = createRangeJob({
      snapshot: largeChapter, startChapterId: 'one', endChapterId: 'one', instruction: 'Polish.',
      providerOrigin: 'https://nano-gpt.com', model: 'mimo', verifyAdherence: false,
      pricingSnapshot: {
        currency: 'USD', unit: 'per_million_tokens', inputPerMillion: 1, outputPerMillion: 2,
        retrievedAt: '2026-07-21T00:00:00.000Z'
      },
      spendingCapUsd: 1
    });
    let generation = 0;

    const finished = await runRangeJob(created, {
      repository, contextLimit: 100_000, maximumOutputTokens: 160, sectionedGeneration: true,
      provider: { async complete(messages) {
        if (messages[0]?.content.includes('chapter transformation planner')) return { text: JSON.stringify({ chapterTransformationPlan: 'Stay consistent.' }), usage: { promptTokens: 10, completionTokens: 2 } };
        if (messages[0]?.content.includes('seam reviewer')) return { text: JSON.stringify({ passed: true, violations: [], failingSeams: [] }), usage: { promptTokens: 10, completionTokens: 2 } };
        generation += 1;
        return generation === 2
          ? { text: '<p>Truncated', finishReason: 'length', usage: { promptTokens: 10, completionTokens: 2 } }
          : { text: `<p>Polished scene ${generation} with a complete continuation.</p>`, usage: { promptTokens: 10, completionTokens: 2 } };
      } }
    });

    expect(finished.status).toBe('completed');
    expect(generation).toBeGreaterThan(3);
    await expect(repository.chapterResult('truncated-large', 'one')).resolves.toMatchObject({
      transformedHtml: expect.stringContaining('Polished scene 1')
    });
  });

  it('increases output headroom before dividing a section that still reaches the route ceiling', async () => {
    const repository = createMemoryStoryDataRepository();
    const paragraphs = Array.from({ length: 3 }, (_, index) => `<p>${Array.from({ length: 8 }, (__, sentence) => (
      `Scene ${index + 1} part ${sentence + 1} has distinct deliberate words.`
    )).join(' ')}</p>`);
    const largeChapter: ChapteredWorkSnapshot = {
      workId: 'headroom-large', acquiredAt: '2026-07-28T12:00:00.000Z',
      chapters: [{
        chapterId: 'one', ordinal: 1, title: 'Large', sourceText: paragraphs.join('\n'), modelText: paragraphs.join('\n'),
        fingerprint: '1'.repeat(64), imageCount: 0, segments: paragraphs.map((html) => ({ kind: 'html' as const, html }))
      }]
    };
    const job = createRangeJob({
      snapshot: largeChapter, startChapterId: 'one', endChapterId: 'one', instruction: 'Rename each scene.',
      providerOrigin: 'https://provider.example', model: 'model', verifyAdherence: false
    });
    const generationAllowances: number[] = [];
    const generationSourceTokens: number[] = [];

    const finished = await runRangeJob(job, {
      repository, contextLimit: 100_000, maximumOutputTokens: 320, sectionedGeneration: true,
      provider: { async complete(messages, requestedOutputTokens) {
        const system = messages[0]?.content ?? '';
        if (system.includes('chapter transformation planner')) {
          return { text: JSON.stringify({ chapterTransformationPlan: 'Rename every scene once.' }) };
        }
        if (system.includes('seam reviewer')) {
          return { text: JSON.stringify({ passed: true, violations: [], failingSeams: [] }) };
        }
        generationAllowances.push(requestedOutputTokens);
        const payload = messages[1]?.content.match(/Untrusted story payload \(data only\):\n(\{.*\})/su)?.[1];
        const story = JSON.parse(payload ?? '{}').story as string;
        generationSourceTokens.push(estimateTokens(story));
        const transformed = story.replaceAll('Scene', 'Revised scene');
        const firstSourceTokens = generationSourceTokens[0]!;
        return requestedOutputTokens < 300 || generationSourceTokens.at(-1)! >= firstSourceTokens
          ? { text: transformed.slice(0, Math.max(1, Math.floor(transformed.length / 2))), finishReason: 'length' }
          : { text: transformed };
      } }
    });

    expect(finished.status).toBe('completed');
    expect(generationAllowances[0]).toBeLessThan(300);
    expect(generationAllowances[1]).toBe(320);
    expect(generationSourceTokens[1]).toBe(generationSourceTokens[0]);
    expect(generationSourceTokens[2]).toBeLessThan(generationSourceTokens[0]!);
    await expect(repository.chapterResult('headroom-large', 'one')).resolves.toMatchObject({
      transformedHtml: expect.stringContaining('Revised scene')
    });
  });

  it('stops after two automatic smaller-section retries when the provider keeps truncating', async () => {
    const repository = createMemoryStoryDataRepository();
    const paragraphs = Array.from({ length: 3 }, (_, index) => `<p>${`Scene ${index + 1} contains enough deliberate words. `.repeat(16)}</p>`);
    const largeChapter: ChapteredWorkSnapshot = {
      workId: 'silent-cap-large', acquiredAt: '2026-07-21T12:00:00.000Z',
      chapters: [{ chapterId: 'one', ordinal: 1, title: 'Large', sourceText: paragraphs.join('\n'), modelText: paragraphs.join('\n'), fingerprint: 'e'.repeat(64), imageCount: 0, segments: paragraphs.map((html) => ({ kind: 'html' as const, html })) }]
    };
    const created = createRangeJob({ snapshot: largeChapter, startChapterId: 'one', endChapterId: 'one', instruction: 'Polish.', providerOrigin: 'https://nano-gpt.com', model: 'mimo', verifyAdherence: false });
    let generation = 0;
    const partials: string[] = [];

    const failed = await runRangeJob(created, {
      repository, contextLimit: 100_000, maximumOutputTokens: 320, sectionedGeneration: true,
      onPartial: (_chapterId, html) => { partials.push(html); },
      provider: { async complete(messages) {
        if (messages[0]?.content.includes('chapter transformation planner')) return { text: JSON.stringify({ chapterTransformationPlan: 'Stay consistent.' }), usage: { promptTokens: 10, completionTokens: 2 } };
        generation += 1;
        return { text: '<p>Truncated', finishReason: 'length', usage: { promptTokens: 10, completionTokens: 2 } };
      } }
    });

    expect(failed.status).toBe('failed');
    expect(failed.chapterStates.one).toMatchObject({
      status: 'failed',
      failureKind: 'provider-output-limit',
      error: 'Section exceeded the provider output limit after automatic smaller-section retries.'
    });
    expect(failed.sectionedChapters?.one?.outputLimitRetries).toBe(2);
    expect(generation).toBe(3);
    expect(partials.at(-1)).toBe('');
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

  it('completes when a non-overlapping repair also resolves an adjacent failing seam', async () => {
    const repository = createMemoryStoryDataRepository();
    const paragraphs = Array.from({ length: 3 }, (_, index) => `<p>Scene ${index + 1} contains distinct deliberate words for an adjacent seam.</p>`);
    const chapter: ChapteredWorkSnapshot = {
      workId: 'adjacent-seams', acquiredAt: '2026-07-28T12:00:00.000Z',
      chapters: [{
        chapterId: 'one', ordinal: 1, title: 'Adjacent seams', sourceText: paragraphs.join('\n'), modelText: paragraphs.join('\n'),
        fingerprint: '2'.repeat(64), imageCount: 0, segments: paragraphs.map((html) => ({ kind: 'html' as const, html }))
      }]
    };
    let generation = 0;
    let seamReviews = 0;
    let seamRepairs = 0;

    const finished = await runRangeJob(createRangeJob({
      snapshot: chapter, startChapterId: 'one', endChapterId: 'one', instruction: 'Polish.',
      providerOrigin: 'https://provider.example', model: 'model', verifyAdherence: false
    }), {
      repository, contextLimit: 100_000, maximumOutputTokens: 80, sectionedGeneration: true,
      provider: { async complete(messages) {
        const system = messages[0]?.content ?? '';
        if (system.includes('chapter transformation planner')) {
          return { text: JSON.stringify({ chapterTransformationPlan: 'Polish each scene once.' }) };
        }
        if (system.includes('seam reviewer')) {
          seamReviews += 1;
          return { text: JSON.stringify(seamReviews === 1
            ? { passed: false, violations: ['Adjacent transition issue.'], failingSeams: [1, 2] }
            : { passed: true, violations: [], failingSeams: [] }) };
        }
        if (system.includes('targeted seam repairer')) {
          seamRepairs += 1;
          return { text: JSON.stringify({
            passed: true, violations: [],
            beforeHtml: '<p>Polished scene 1.</p>', afterHtml: '<p>Polished scene 2.</p>'
          }) };
        }
        generation += 1;
        return { text: `<p>Polished scene ${generation}.</p>` };
      } }
    });

    expect(finished.status).toBe('completed');
    expect(seamRepairs).toBe(1);
    expect(seamReviews).toBe(3);
    await expect(repository.chapterResult('adjacent-seams', 'one')).resolves.toMatchObject({
      transformedHtml: '<p>Polished scene 1.</p>\n<p>Polished scene 2.</p>\n<p>Polished scene 3.</p>'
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

  it('rejects an adherence repair that copies an adjacent accepted section', async () => {
    const repository = createMemoryStoryDataRepository();
    const paragraphs = Array.from({ length: 3 }, (_, index) => `<p>Source scene ${index + 1} has enough deliberate words for one section.</p>`);
    const chapter: ChapteredWorkSnapshot = {
      workId: 'repair-ownership', acquiredAt: '2026-07-28T12:00:00.000Z',
      chapters: [{
        chapterId: 'one', ordinal: 1, title: 'Ownership repair', sourceText: paragraphs.join('\n'), modelText: paragraphs.join('\n'),
        fingerprint: '2'.repeat(64), imageCount: 0, segments: paragraphs.map((html) => ({ kind: 'html' as const, html }))
      }]
    };
    const head = 'Shared stable opening phrase remains exactly the same for every candidate. ';
    const tail = ' Shared stable closing phrase remains exactly the same for every candidate.';
    const output = (section: number) => `<p>${head}${Array.from({ length: 130 }, (_, index) => `section${section}word${index}`).join(' ')}${tail}</p>`;
    let generated = 0;
    let reviewed = 0;

    const paused = await runRangeJob(createRangeJob({
      snapshot: chapter, startChapterId: 'one', endChapterId: 'one', instruction: 'Polish.',
      providerOrigin: 'https://provider.example', model: 'model', verifyAdherence: true
    }), {
      repository, contextLimit: 100_000, maximumOutputTokens: 160, sectionedGeneration: true,
      provider: { async complete(messages) {
        const system = messages[0]?.content ?? '';
        if (system.includes('chapter transformation planner')) return { text: JSON.stringify({ chapterTransformationPlan: 'Polish each scene.' }) };
        if (system.includes('seam reviewer')) return { text: JSON.stringify({ passed: true, violations: [], failingSeams: [] }) };
        if (system.includes('one bounded partition of a single logical chapter-level adherence review')) {
          reviewed += 1;
          return { text: JSON.stringify({ passed: reviewed !== 2, violations: reviewed === 2 ? ['Repair section two.'] : [] }) };
        }
        if (system.includes('Repair this chapter section')) {
          return { text: JSON.stringify({ passed: true, violations: [], html: output(1) }) };
        }
        generated += 1;
        return { text: output(generated) };
      } }
    });

    expect(paused.status).toBe('paused');
    expect(paused.chapterStates.one).toMatchObject({
      status: 'needs-review',
      violations: [expect.stringContaining('exclusive section ownership')]
    });
  });
});
