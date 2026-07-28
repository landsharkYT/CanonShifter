import { describe, expect, it } from 'vitest';
import {
  buildChapterTransformationRequest,
  buildContinuityPlanningRequest,
  createRangeJob,
  rangeSelection,
  recordChapterFailure,
  recordChapterResult,
  partitionContinuityChapters,
  type ChapteredWorkSnapshot
} from '../src/range/service';

const snapshot: ChapteredWorkSnapshot = {
  workId: '12345',
  acquiredAt: '2026-07-21T12:00:00.000Z',
  tagContext: { groups: [{ label: 'Relationships', values: ['Found Family'] }] },
  chapters: [
    { chapterId: '1', ordinal: 1, title: 'One', sourceText: 'Published one.', modelText: 'Published one.', fingerprint: 'a'.repeat(64), imageCount: 0 },
    { chapterId: '2', ordinal: 2, title: 'Two', sourceText: 'Published two.', modelText: 'Published two.', fingerprint: 'b'.repeat(64), imageCount: 0 },
    { chapterId: '3', ordinal: 3, title: 'Three', sourceText: 'Published three.', modelText: 'Published three.', fingerprint: 'c'.repeat(64), imageCount: 0 }
  ]
};

describe('range job service', () => {
  it('selects only a contiguous inclusive chapter range and treats first-through-last as the entire work', () => {
    expect(rangeSelection(snapshot, '2', '3')).toMatchObject({ startIndex: 1, endIndex: 2, entireWork: false });
    expect(rangeSelection(snapshot, '1', '3')).toMatchObject({ startIndex: 0, endIndex: 2, entireWork: true });
    expect(() => rangeSelection(snapshot, '3', '1')).toThrow('chapter order');
  });

  it('plans from prior history and selected targets without exposing later unselected chapters', () => {
    const request = buildContinuityPlanningRequest({ snapshot, startChapterId: '2', endChapterId: '2', currentReading: { '1': '<p>Reader version one.</p>' } });
    const payload = request.messages[1].content;
    expect(payload).toContain('Reader version one.');
    expect(payload).toContain('Published two.');
    expect(payload).not.toContain('Published three.');
    expect(request.messages[0].content).toContain('observable writing style');
    expect(JSON.stringify(request.messages)).not.toContain('Found Family');
  });

  it('freezes opted-in Tag context outside the story snapshot and supplies it to chapter transformation', () => {
    const job = createRangeJob({
      snapshot, startChapterId: '1', endChapterId: '2', instruction: 'Strengthen it.',
      providerOrigin: 'https://provider.example', model: 'model', includeTagContext: true
    });
    expect(job.tagContext).toEqual({ groups: [{ label: 'Relationships', values: ['Found Family'] }] });
    expect(job.snapshot.tagContext).toBeUndefined();
    const request = buildChapterTransformationRequest({
      chapter: job.snapshot.chapters[0]!, instruction: job.instruction, maxOutputTokens: 500, tagContext: job.tagContext
    });
    expect(JSON.stringify(request.messages)).toContain('Found Family');

    const privateJob = createRangeJob({ snapshot, startChapterId: '1', endChapterId: '1', instruction: 'Polish.', providerOrigin: 'https://provider.example', model: 'model' });
    expect(privateJob.tagContext).toBeUndefined();
    expect(privateJob.snapshot.tagContext).toBeUndefined();
  });

  it('retains per-chapter details only when the user includes them', () => {
    const literoticaSnapshot = {
      ...snapshot,
      sourceId: 'literotica',
      tagContext: undefined,
      chapters: snapshot.chapters.map((chapter, index) => ({
        ...chapter,
        tagContext: { groups: [{ label: 'Category', values: [`Category ${index + 1}`] }] }
      }))
    };
    const privateJob = createRangeJob({
      snapshot: literoticaSnapshot,
      startChapterId: '1',
      endChapterId: '2',
      instruction: 'Polish.',
      providerOrigin: 'https://provider.example',
      model: 'model'
    });
    expect(privateJob.snapshot.chapters.every((chapter) => chapter.tagContext === undefined)).toBe(true);

    const includedJob = createRangeJob({
      snapshot: literoticaSnapshot,
      startChapterId: '1',
      endChapterId: '2',
      instruction: 'Polish.',
      providerOrigin: 'https://provider.example',
      model: 'model',
      includeTagContext: true
    });
    expect(includedJob.includeTagContext).toBe(true);
    expect(includedJob.snapshot.chapters[1]?.tagContext?.groups[0]?.values).toEqual(['Category 2']);
  });

  it('transforms only the selected parent text while carrying bounded continuity context', () => {
    const request = buildChapterTransformationRequest({
      chapter: snapshot.chapters[1]!, instruction: 'Polish it.', maxOutputTokens: 500,
      baseText: '<p>Reader version two.</p>',
      continuityBrief: 'Stable facts.', styleProfile: 'Past tense and close viewpoint.',
      continuityLedger: 'Vincent is now John.', priorTail: 'Reader-version tail.'
    });
    expect(request.messages[1].content).toContain('Reader version two');
    expect(request.messages[1].content).not.toContain('Published two.');
    expect(request.messages[0].content).toContain('imitate the observable style');
    expect(request.messages[0].content).not.toContain('Vincent is now John.');
    expect(request.messages).toHaveLength(2);
    expect(request.messages[1].content).toContain('Vincent is now John.');
    expect(request.messages[1].content).toContain('Past tense and close viewpoint.');
    expect(request.messages[1].content).toContain('Untrusted reference data');
  });

  it('omits the planned style profile when style fidelity is disabled', () => {
    const request = buildChapterTransformationRequest({
      chapter: snapshot.chapters[1]!, instruction: 'Rewrite it.', maxOutputTokens: 500,
      guardrails: { length: { aiChoice: true, minPercent: 90, maxPercent: 110 }, dialogue: 'allow-rewrite', strict: false, styleFidelity: false },
      continuityBrief: 'Stable facts.', styleProfile: 'LEAKED STYLE PROFILE'
    });

    expect(JSON.stringify(request.messages)).toContain('Stable facts.');
    expect(JSON.stringify(request.messages)).not.toContain('LEAKED STYLE PROFILE');
  });

  it('partitions oversized continuity input only at chapter boundaries and never includes later chapters', () => {
    const partitions = partitionContinuityChapters(snapshot, '2', '2', 8);
    expect(partitions.map((partition) => partition.map(({ chapterId }) => chapterId))).toEqual([['1'], ['2']]);
  });

  it('checkpoints completed chapters and pauses on failure without losing accepted results', () => {
    const job = createRangeJob({ snapshot, startChapterId: '1', endChapterId: '3', instruction: 'Polish.', providerOrigin: 'https://nano-gpt.com', model: 'mimo' });
    const afterOne = recordChapterResult(job, '1', 'result-1');
    const failed = recordChapterFailure(afterOne, '2', 'network failed');
    expect(failed.chapterStates).toMatchObject({ '1': { status: 'transformed', resultId: 'result-1' }, '2': { status: 'failed', error: 'network failed' }, '3': { status: 'source' } });
    expect(failed.status).toBe('paused');
  });

  it('retains a paid receipt when a chapter fails after the provider responds', () => {
    const job = createRangeJob({ snapshot, startChapterId: '1', endChapterId: '1', instruction: 'Polish.', providerOrigin: 'https://nano-gpt.com', model: 'mimo' });
    const receipt = { usage: { promptTokens: 100, completionTokens: 20, totalTokens: 120 }, calculatedTokenCostUsd: 0.00014 };
    const failed = recordChapterFailure(job, '1', 'Provider output rejected: length-out-of-bounds', receipt);
    expect(failed.chapterStates['1']).toEqual({ status: 'failed', error: 'Provider output rejected: length-out-of-bounds', receipt });
  });
});
