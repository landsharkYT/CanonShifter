import { describe, expect, it } from 'vitest';
import { createMemoryStoryDataRepository, ensureChapterResultCapacity, interruptOrphanedRangeJobs, storyDataUsage, type SavedChapterResult } from '../src/storage/story-data';
import { DEFAULT_TRANSFORMATION_GUARDRAILS } from '../src/transformation/service';

function result(chapterId: string, html: string): SavedChapterResult {
  return {
    workId: '12345', chapterId, sourceFingerprint: chapterId.repeat(64).slice(0, 64), transformedHtml: html,
    instruction: 'Polish.', guardrails: { ...DEFAULT_TRANSFORMATION_GUARDRAILS }, provider: 'NanoGPT', model: 'mimo',
    createdAt: '2026-07-21T12:00:00.000Z', rangeJobId: 'job-1', adherence: 'passed'
  };
}

describe('story data repository', () => {
  it('checkpoints and replaces one chapter without disturbing sibling results', async () => {
    const repository = createMemoryStoryDataRepository();
    await repository.saveChapterResult(result('1', '<p>First.</p>'));
    await repository.saveChapterResult(result('2', '<p>Second.</p>'));
    await repository.saveChapterResult(result('1', '<p>Replacement.</p>'));

    await expect(repository.resultsForWork('12345')).resolves.toEqual([
      expect.objectContaining({ chapterId: '1', transformedHtml: '<p>Replacement.</p>' }),
      expect.objectContaining({ chapterId: '2', transformedHtml: '<p>Second.</p>' })
    ]);
  });

  it('retains resumable job state separately from accepted chapter results', async () => {
    const repository = createMemoryStoryDataRepository();
    await repository.saveChapterResult(result('1', '<p>Accepted.</p>'));
    await repository.saveRangeJob({ id: 'job-1', workId: '12345', value: { status: 'paused' }, updatedAt: '2026-07-21T12:00:00.000Z' });
    await repository.deleteRangeJob('job-1');

    await expect(repository.chapterResult('12345', '1')).resolves.toMatchObject({ transformedHtml: '<p>Accepted.</p>' });
    await expect(repository.rangeJob('job-1')).resolves.toBeUndefined();
  });

  it('atomically checkpoints a chapter result with its matching job state', async () => {
    const repository = createMemoryStoryDataRepository();
    await repository.checkpointChapter(
      result('1', '<p>Accepted.</p>'),
      { id: 'job-1', workId: '12345', value: { chapterStates: { '1': { status: 'transformed' } } }, updatedAt: '2026-07-21T12:00:00.000Z' },
      true
    );
    await expect(repository.chapterResult('12345', '1')).resolves.toBeDefined();
    await expect(repository.rangeJob('job-1')).resolves.toMatchObject({ value: { chapterStates: { '1': { status: 'transformed' } } } });
    await expect(repository.workEnabled('12345')).resolves.toBe(true);
  });

  it('enforces one resumable job identity per work', async () => {
    const repository = createMemoryStoryDataRepository();
    await repository.saveRangeJob({ id: 'job-1', workId: '12345', value: {}, updatedAt: '2026-07-21T12:00:00.000Z' });
    await expect(repository.saveRangeJob({ id: 'job-2', workId: '12345', value: {}, updatedAt: '2026-07-21T12:01:00.000Z' }))
      .rejects.toThrow('already has a resumable range job');
  });

  it('reports UTF-8 story data usage for storage preflight', async () => {
    const repository = createMemoryStoryDataRepository();
    await repository.saveChapterResult(result('1', '<p>é</p>'));
    const usage = await storyDataUsage(repository);
    expect(usage.totalBytes).toBeGreaterThan(new TextEncoder().encode('<p>é</p>').byteLength);
    expect(usage.works).toEqual([{ workId: '12345', bytes: usage.totalBytes }]);
  });

  it('blocks a replacement before mutation when it would exceed a work limit', async () => {
    const repository = createMemoryStoryDataRepository();
    await repository.saveChapterResult(result('1', '<p>Old.</p>'));
    await expect(ensureChapterResultCapacity(repository, result('1', '<p>A much larger replacement.</p>'), { workBytes: 20, totalBytes: 1000 }))
      .rejects.toThrow('per-work');
    await expect(repository.chapterResult('12345', '1')).resolves.toMatchObject({ transformedHtml: '<p>Old.</p>' });
  });

  it('marks provider-active jobs interrupted after an extension restart and removes partial candidates', async () => {
    const repository = createMemoryStoryDataRepository();
    await repository.saveRangeJob({
      id: 'job-1', workId: '12345', updatedAt: '2026-07-21T12:00:00.000Z',
      value: {
        status: 'active', phase: 'transforming',
        chapterStates: {
          '1': { status: 'transformed', resultId: '12345:1' },
          '2': { status: 'generating' },
          '3': { status: 'needs-review', candidateHtml: '<p>Partial.</p>', violations: ['Changed plot.'] }
        }
      }
    });

    expect(await interruptOrphanedRangeJobs(repository)).toBe(1);
    await expect(repository.rangeJob('job-1')).resolves.toMatchObject({
      value: {
        status: 'interrupted',
        chapterStates: {
          '1': { status: 'transformed' },
          '2': { status: 'source' },
          '3': { status: 'source' }
        }
      }
    });
  });
});
