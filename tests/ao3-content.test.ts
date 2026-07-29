import { beforeEach, describe, expect, it, vi } from 'vitest';
import contentScript from '../entrypoints/ao3.content';
import type { RuntimeMessage } from '../src/messages';
import type { InlineTargetStatus } from '../src/inline-editing';

const browserMock = vi.hoisted(() => ({
  runtime: {
    onMessage: {
      addListener: vi.fn(),
      removeListener: vi.fn()
    },
    sendMessage: vi.fn()
  }
}));

vi.mock('wxt/browser', () => ({ browser: browserMock }));

describe('AO3 reader messaging', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    window.history.replaceState({}, '', '/works/12345');
    document.body.innerHTML = `
      <div id="chapters">
        <div class="chapter">
          <div class="userstuff" role="article"><p>Story text.</p></div>
        </div>
      </div>
    `;
    browserMock.runtime.sendMessage.mockResolvedValue({
      preferences: { paused: false, notesHidden: false, onboarded: true },
      result: { status: 'none' }
    });
  });

  it('returns page information through Firefox-compatible asynchronous messaging', async () => {
    const onInvalidated = vi.fn();
    await contentScript.main?.({ onInvalidated } as never);
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => unknown) | undefined;

    expect(listener).toBeTypeOf('function');
    const response = listener?.({ type: 'page-info' });
    expect(response).toBeInstanceOf(Promise);
    await expect(response).resolves.toMatchObject({
      extraction: { status: 'eligible', workId: '12345' },
      state: 'Source'
    });

  });

  it('maps an exact visible Story selection for Inline editing', async () => {
    await contentScript.main?.({ onInvalidated: vi.fn() } as never);
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => unknown) | undefined;
    const text = document.querySelector('#chapters .userstuff p')!.firstChild as Text;
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, 5);
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);

    const inline = await listener?.({ type: 'get-inline-selection' } as RuntimeMessage);
    expect(inline).toMatchObject({
      status: 'eligible',
      target: {
        chapterId: 'work-12345',
        baseKind: 'source',
        selectedText: 'Story',
        selectedCharacters: 5
      }
    });
  });

  it('maps a multi-paragraph Inline selection in AO3 official chapter markup', async () => {
    document.body.innerHTML = `
      <div id="workskin">
        <div id="chapters">
          <div class="chapter" id="chapter-1">
            <div class="chapter preface group">
              <div class="summary module"><blockquote class="userstuff"><p>Summary text.</p></blockquote></div>
              <div class="notes module"><blockquote class="userstuff"><p>Author note.</p></blockquote></div>
            </div>
            <div class="userstuff module" role="article">
              <h3 class="landmark heading" id="work">Chapter Text</h3>
              <p>Morning light filled the room, and Jessica looked away.</p>
              <p>Nothing had changed, though everything felt different.</p>
            </div>
          </div>
        </div>
      </div>
    `;
    await contentScript.main?.({ onInvalidated: vi.fn() } as never);
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => unknown) | undefined;
    const paragraphs = document.querySelectorAll('#chapters [role="article"] p');
    const first = paragraphs[0]!.firstChild as Text;
    const second = paragraphs[1]!.firstChild as Text;
    const range = document.createRange();
    range.setStart(first, first.data.indexOf('Jessica'));
    range.setEnd(second, second.data.indexOf('different') + 'different'.length);
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);

    const inline = await listener?.({ type: 'get-inline-selection' }) as InlineTargetStatus | undefined;
    expect(inline).toMatchObject({ status: 'eligible', target: { chapterId: '1' } });
    if (!inline || typeof inline !== 'object' || !('status' in inline) || inline.status !== 'eligible') return;
    expect(inline.target.selectedText.replace(/\s+/gu, ' ').trim()).toBe(
      'Jessica looked away. Nothing had changed, though everything felt different'
    );
  });

  it('maps an Inline selection through AO3 work-skin wrappers that sanitize out of the model HTML', async () => {
    document.body.innerHTML = `
      <div id="workskin"><div id="chapters"><div class="chapter" id="chapter-1">
        <div class="userstuff module" role="article">
          <h3 class="landmark heading" id="work">Chapter Text</h3>
          <div class="scene"><p>Before <span class="thought">the selected passage</span> after.</p></div>
        </div>
      </div></div></div>
    `;
    await contentScript.main?.({ onInvalidated: vi.fn() } as never);
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => unknown) | undefined;
    const text = document.querySelector('.thought')!.firstChild as Text;
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, text.length);
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);

    await expect(listener?.({ type: 'get-inline-selection' })).resolves.toMatchObject({
      status: 'eligible',
      target: { chapterId: '1', selectedText: 'the selected passage' }
    });
  });

  it('maps an Inline selection while preserving a fixed AO3 image elsewhere in the chapter', async () => {
    document.querySelector('#chapters .userstuff')!.innerHTML = '<p>Story text.</p><img src="/map.png" alt="Map"><p>Ending text.</p>';
    await contentScript.main?.({ onInvalidated: vi.fn() } as never);
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as ((message: RuntimeMessage) => unknown) | undefined;
    const text = document.querySelector('#chapters .userstuff p')!.firstChild as Text;
    const range = document.createRange(); range.setStart(text, 0); range.setEnd(text, 5);
    const selection = document.getSelection()!; selection.removeAllRanges(); selection.addRange(range);
    await expect(listener?.({ type: 'get-inline-selection' })).resolves.toMatchObject({
      status: 'eligible', target: { selectedText: 'Story', baseHtml: '<p>Story text.</p>[[IMAGE:0]]<p>Ending text.</p>' }
    });
  });

  it('reports the chapter at the viewport center as the Visible chapter', async () => {
    document.body.innerHTML = `
      <div id="chapters">
        <div class="chapter" id="chapter-101"><h3 class="title">One</h3><div class="userstuff" role="article"><p>First story.</p></div></div>
        <div class="chapter" id="chapter-202"><h3 class="title">Two</h3><div class="userstuff" role="article"><p>Second story.</p></div></div>
      </div>
    `;
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 600 });
    const first = document.querySelector<HTMLElement>('#chapter-101')!;
    const second = document.querySelector<HTMLElement>('#chapter-202')!;
    let firstTop = -500;
    let secondTop = 400;
    vi.spyOn(first, 'getBoundingClientRect').mockImplementation(() => ({ top: firstTop, bottom: firstTop + 500 }) as DOMRect);
    vi.spyOn(second, 'getBoundingClientRect').mockImplementation(() => ({ top: secondTop, bottom: secondTop + 500 }) as DOMRect);

    await contentScript.main?.({ onInvalidated: vi.fn() } as never);
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => unknown) | undefined;
    await expect(listener?.({ type: 'page-info' })).resolves.toMatchObject({ visibleChapterId: '202' });

    firstTop = 0;
    secondTop = 500;
    await expect(listener?.({ type: 'page-info' })).resolves.toMatchObject({ visibleChapterId: '101' });

    firstTop = -500;
    secondTop = 400;
    await expect(listener?.({ type: 'page-info' })).resolves.toMatchObject({ visibleChapterId: '101' });
  });

  it('does not extract or restore AO3 when its source-level control is disabled', async () => {
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-source-access') return { granted: true, enabled: false };
      throw new Error(`Unexpected message: ${message.type}`);
    });
    await contentScript.main?.({ onInvalidated: vi.fn() } as never);
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => unknown) | undefined;

    await expect(listener?.({ type: 'page-info' })).resolves.toEqual({
      extraction: { status: 'ineligible', reason: 'source-disabled' },
      state: 'Source'
    });
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('clears progress on source restoration and keeps in-page toggle state synchronized', async () => {
    await contentScript.main?.({ onInvalidated: vi.fn() } as never);
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => unknown) | undefined;
    const activeSession = {
      id: 'session-1', tabId: 7, workId: '12345', instruction: 'Rewrite.', phase: 'writing' as const,
      status: 'active' as const, startedAt: Date.now(), updatedAt: Date.now(), characterCount: 20
    };

    await listener?.({ type: 'apply-generation', session: activeSession, html: '<p>Partial.</p>' });
    expect(document.querySelector('#chapters .userstuff')?.textContent).toContain('Partial.');
    await expect(listener?.({ type: 'page-info' })).resolves.toMatchObject({
      state: 'Generating',
      displayHtml: '<p>Partial.</p>'
    });
    await listener?.({ type: 'restore-source' });
    await expect(listener?.({ type: 'page-info' })).resolves.toMatchObject({ state: 'Source' });
    const host = document.querySelector<HTMLElement>('#canonshifter-indicator');
    expect(host?.shadowRoot?.textContent).not.toContain('Writing');

    await listener?.({
      type: 'apply', html: '<p>Saved.</p>',
      saved: {
        workId: '12345', sourceFingerprint: 'a'.repeat(64), transformedHtml: '<p>Saved.</p>', instruction: 'Rewrite.',
        guardrails: { length: { aiChoice: true, minPercent: 90, maxPercent: 110 }, dialogue: 'preserve-meaning', strict: true },
        provider: 'Test', model: 'model', createdAt: '2026-07-20T00:00:00.000Z', enabled: true
      }
    });
    await vi.waitFor(() => expect(host?.shadowRoot?.textContent).toContain('Show source'));
    host?.shadowRoot?.querySelector<HTMLButtonElement>('button')?.click();
    await expect(listener?.({ type: 'page-info' })).resolves.toMatchObject({ state: 'Source' });
    await vi.waitFor(() => expect(host?.shadowRoot?.textContent).toContain('Show transformed'));
  });

  it('atomically restores the baseline when a generation terminal message reports failure', async () => {
    await contentScript.main?.({ onInvalidated: vi.fn() } as never);
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => unknown) | undefined;
    const startedAt = Date.now();

    await listener?.({
      type: 'apply-generation',
      session: {
        id: 'session-failed', tabId: 7, workId: '12345', instruction: 'Expand it.', phase: 'writing',
        status: 'active', startedAt, updatedAt: startedAt, characterCount: 20
      },
      html: '<p>Incomplete partial.</p>',
      baselineState: 'Source'
    });
    await expect(listener?.({ type: 'page-info' })).resolves.toMatchObject({ state: 'Generating' });

    await listener?.({
      type: 'apply-generation',
      session: {
        id: 'session-failed', tabId: 7, workId: '12345', instruction: 'Expand it.', phase: 'writing',
        status: 'failed', startedAt, updatedAt: startedAt + 100, characterCount: 20,
        error: 'The provider returned an incomplete result.'
      },
      baselineState: 'Source'
    });

    await expect(listener?.({ type: 'page-info' })).resolves.toMatchObject({
      state: 'Source',
      displayHtml: undefined
    });
    expect(document.querySelector('#chapters .userstuff')?.textContent).toContain('Story text.');
    const host = document.querySelector<HTMLElement>('#canonshifter-indicator');
    await vi.waitFor(() => expect(host?.shadowRoot?.textContent).toContain('incomplete result'));
  });

  it('returns to the transformed indicator after completed progress expires', async () => {
    vi.useFakeTimers();
    await contentScript.main?.({ onInvalidated: vi.fn() } as never);
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => unknown) | undefined;
    const completed = {
      id: 'session-1', tabId: 7, workId: '12345', instruction: 'Rewrite.', phase: 'saving' as const,
      status: 'completed' as const, startedAt: 1, updatedAt: 2, characterCount: 20
    };

    await listener?.({ type: 'apply', html: '<p>Saved.</p>' });
    await listener?.({ type: 'apply-generation', session: completed, html: '<p>Saved.</p>' });
    await vi.advanceTimersByTimeAsync(10_000);

    const host = document.querySelector<HTMLElement>('#canonshifter-indicator');
    expect(host?.shadowRoot?.textContent).toContain('CanonShifter: Transformed');
    vi.useRealTimers();
  });

  it('commits the final generation snapshot even when the separate apply message was missed', async () => {
    await contentScript.main?.({ onInvalidated: vi.fn() } as never);
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => unknown) | undefined;
    const completed = {
      id: 'session-1', tabId: 7, workId: '12345', instruction: 'Rewrite.', phase: 'saving' as const,
      status: 'completed' as const, startedAt: 1, updatedAt: 2, characterCount: 20
    };

    await listener?.({ type: 'apply-generation', session: completed, html: '<p>Final snapshot.</p>' });

    expect(document.querySelector('#chapters .userstuff')?.textContent).toContain('Final snapshot.');
    await expect(listener?.({ type: 'page-info' })).resolves.toMatchObject({
      state: 'Transformed',
      presentation: 'Transformed',
      displayHtml: '<p>Final snapshot.</p>'
    });
  });

  it('does not resurrect a stale transformation after pause and resume messages', async () => {
    browserMock.runtime.sendMessage.mockResolvedValue({
      preferences: { paused: false, notesHidden: false, onboarded: true },
      result: {
        status: 'stale',
        record: {
          workId: '12345', sourceFingerprint: 'a'.repeat(64), transformedHtml: '<p>Old transformed text.</p>', instruction: 'Rewrite.',
          provider: 'Test', model: 'model', createdAt: '2026-07-20T00:00:00.000Z', enabled: true
        }
      },
      presentation: 'Transformed'
    });
    await contentScript.main?.({ onInvalidated: vi.fn() } as never);
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => unknown) | undefined;

    await listener?.({ type: 'global-pause-changed', paused: true });
    await listener?.({ type: 'global-pause-changed', paused: false });

    await expect(listener?.({ type: 'page-info' })).resolves.toMatchObject({ state: 'Stale' });
    expect(document.querySelector('#chapters .userstuff')?.textContent).toContain('Story text.');
    const host = document.querySelector<HTMLElement>('#canonshifter-indicator');
    expect(host?.shadowRoot?.textContent).not.toContain('Show transformed');
  });

  it('shows a stale state for a retained chapter version whose source changed', async () => {
    browserMock.runtime.sendMessage.mockResolvedValue({
      preferences: { paused: false, notesHidden: false, onboarded: true }, result: { status: 'none' },
      presentation: 'Source', chapterResultsEnabled: true, chapterResults: [], staleChapterIds: ['work-12345']
    });
    await contentScript.main?.({ onInvalidated: vi.fn() } as never);
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as ((message: RuntimeMessage) => unknown) | undefined;

    await expect(listener?.({ type: 'page-info' })).resolves.toMatchObject({ state: 'Stale' });
    const host = document.querySelector<HTMLElement>('#canonshifter-indicator');
    expect(host?.shadowRoot?.textContent).toContain('Stale');
    expect(host?.shadowRoot?.textContent).not.toContain('Show transformed');
  });

  it('masks a fresh transformed presentation while globally paused and restores it on resume', async () => {
    browserMock.runtime.sendMessage.mockResolvedValue({
      preferences: { paused: false, notesHidden: false, onboarded: true },
      result: {
        status: 'saved',
        record: {
          workId: '12345', sourceFingerprint: 'a'.repeat(64), transformedHtml: '<p>Saved text.</p>', instruction: 'Rewrite.',
          provider: 'Test', model: 'model', createdAt: '2026-07-20T00:00:00.000Z', enabled: true
        }
      },
      presentation: 'Transformed'
    });
    await contentScript.main?.({ onInvalidated: vi.fn() } as never);
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => unknown) | undefined;

    await listener?.({ type: 'global-pause-changed', paused: true });
    await expect(listener?.({ type: 'page-info' })).resolves.toMatchObject({ state: 'Source' });
    await listener?.({ type: 'page-presentation-changed', workId: '12345', presentation: 'Transformed' });
    await expect(listener?.({ type: 'page-info' })).resolves.toMatchObject({ state: 'Source' });
    await listener?.({ type: 'global-pause-changed', paused: false });
    await expect(listener?.({ type: 'page-info' })).resolves.toMatchObject({ state: 'Transformed' });
  });

  it('restores range-only chapter results after global Pause is released', async () => {
    const sourceFingerprint = await import('../src/core/identity').then(({ fingerprintSource }) => fingerprintSource(['Story text.']));
    browserMock.runtime.sendMessage.mockResolvedValue({
      preferences: { paused: false, notesHidden: false, onboarded: true }, result: { status: 'none' },
      presentation: 'Transformed', chapterResultsEnabled: true,
      chapterResults: [{
        workId: '12345', chapterId: 'work-12345', sourceFingerprint,
        transformedHtml: '<p>Range-only text.</p>'
      }]
    });
    await contentScript.main?.({ onInvalidated: vi.fn() } as never);
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => unknown) | undefined;

    await listener?.({ type: 'global-pause-changed', paused: true });
    expect(document.querySelector('#chapters .userstuff')?.textContent).toContain('Story text.');
    await listener?.({ type: 'global-pause-changed', paused: false });
    expect(document.querySelector('#chapters .userstuff')?.textContent).toContain('Range-only text.');
  });

  it('does not apply a late quick-generation partial after Pause', async () => {
    await contentScript.main?.({ onInvalidated: vi.fn() } as never);
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => unknown) | undefined;
    await listener?.({ type: 'global-pause-changed', paused: true });
    await listener?.({
      type: 'apply-generation', html: '<p>Late partial.</p>',
      session: { id: 'late', tabId: 7, workId: '12345', instruction: 'Polish.', phase: 'writing', status: 'active', startedAt: 1, updatedAt: 2, characterCount: 13 }
    });

    expect(document.querySelector('#chapters .userstuff')?.textContent).toContain('Story text.');
    expect(document.querySelector('#chapters .userstuff')?.textContent).not.toContain('Late partial.');
  });

  it('does not offer transformed presentation for a disabled saved transformation', async () => {
    browserMock.runtime.sendMessage.mockResolvedValue({
      preferences: { paused: false, notesHidden: false, onboarded: true },
      result: {
        status: 'saved',
        record: {
          workId: '12345', sourceFingerprint: 'a'.repeat(64), transformedHtml: '<p>Saved text.</p>', instruction: 'Rewrite.',
          provider: 'Test', model: 'model', createdAt: '2026-07-20T00:00:00.000Z', enabled: false
        }
      },
      presentation: 'Source'
    });

    await contentScript.main?.({ onInvalidated: vi.fn() } as never);

    const host = document.querySelector<HTMLElement>('#canonshifter-indicator');
    expect(host?.shadowRoot?.textContent).not.toContain('Show transformed');
    expect(document.querySelector('#chapters .userstuff')?.textContent).toContain('Story text.');
  });

  it('retains a late saved result without presenting it while paused', async () => {
    await contentScript.main?.({ onInvalidated: vi.fn() } as never);
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => unknown) | undefined;
    await listener?.({ type: 'global-pause-changed', paused: true });

    await listener?.({
      type: 'apply', html: '<p>Late transformed text.</p>',
      saved: {
        workId: '12345', sourceFingerprint: 'a'.repeat(64), transformedHtml: '<p>Late transformed text.</p>', instruction: 'Rewrite.',
        guardrails: { length: { aiChoice: true, minPercent: 90, maxPercent: 110 }, dialogue: 'preserve-meaning', strict: true },
        provider: 'Test', model: 'model', createdAt: '2026-07-20T00:00:00.000Z', enabled: true
      }
    });

    await expect(listener?.({ type: 'page-info' })).resolves.toMatchObject({ state: 'Source', saved: { workId: '12345' } });
    expect(document.querySelector('#chapters .userstuff')?.textContent).toContain('Story text.');
    expect(document.querySelector('#chapters .userstuff')?.textContent).not.toContain('Late transformed text.');

    await listener?.({
      type: 'sync-saved-transformation', workId: '12345', stale: false, presentation: 'Source'
    });
    const rolledBack = await listener?.({ type: 'page-info' }) as { saved?: unknown };
    expect(rolledBack.saved).toBeUndefined();
    await listener?.({ type: 'global-pause-changed', paused: false });
    expect(document.querySelector('#chapters .userstuff')?.textContent).toContain('Story text.');
  });

  it('checkpoints live range output without overriding Show source', async () => {
    await contentScript.main?.({ onInvalidated: vi.fn() } as never);
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => unknown) | undefined;
    const job = {
      id: 'range-1', workId: '12345', snapshot: { workId: '12345', acquiredAt: new Date().toISOString(), chapters: [] },
      startChapterId: 'work-12345', endChapterId: 'work-12345', instruction: 'Polish.', verifyAdherence: false,
      contextBasis: 'current-reading' as const, providerOrigin: 'https://provider.example', model: 'model', status: 'active' as const,
      phase: 'transforming' as const, chapterStates: { 'work-12345': { status: 'generating' as const } },
      accumulatedChargeUsd: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
    };

    await listener?.({ type: 'apply-chapter-generation', workId: '12345', chapterId: 'work-12345', html: '<p>Partial range text.</p>', job });
    await listener?.({
      type: 'apply-chapter-result',
      result: {
        workId: '12345', chapterId: 'work-12345', sourceFingerprint: 'a'.repeat(64), transformedHtml: '<p>Completed range text.</p>',
        instruction: 'Polish.', guardrails: { length: { aiChoice: true, minPercent: 90, maxPercent: 110 }, dialogue: 'preserve-meaning', strict: true },
        provider: 'Test', model: 'model', createdAt: new Date().toISOString(), rangeJobId: 'range-1', adherence: 'not-checked'
      }
    });

    expect(document.querySelector('#chapters .userstuff')?.textContent).toContain('Story text.');
    expect(document.querySelector('#chapters .userstuff')?.textContent).not.toContain('range text');
  });

  it('ignores a delayed partial after the same Range job has checkpointed its final result', async () => {
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'get-source-access') return { enabled: true };
      return {
        preferences: { paused: false, notesHidden: false, onboarded: true },
        result: { status: 'none' },
        presentation: 'Transformed',
        chapterResults: [],
        chapterResultsEnabled: true
      };
    });
    await contentScript.main?.({ onInvalidated: vi.fn() } as never);
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => unknown) | undefined;
    const page = await listener?.({ type: 'page-info' }) as {
      extraction: { currentChapterId: string; fingerprint: string };
    };
    const chapterId = page.extraction.currentChapterId;
    const job = {
      id: 'range-race', workId: '12345',
      snapshot: { workId: '12345', acquiredAt: new Date().toISOString(), chapters: [] },
      startChapterId: chapterId, endChapterId: chapterId, instruction: 'Polish.',
      verifyAdherence: false, contextBasis: 'current-reading' as const,
      providerOrigin: 'https://provider.example', model: 'model',
      status: 'active' as const, phase: 'transforming' as const,
      chapterStates: { [chapterId]: { status: 'generating' as const } },
      accumulatedChargeUsd: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
    };
    await listener?.({
      type: 'apply-chapter-result',
      result: {
        workId: '12345', chapterId, sourceFingerprint: page.extraction.fingerprint,
        transformedHtml: '<p>Complete output.</p>', instruction: 'Polish.',
        guardrails: { length: { aiChoice: true, minPercent: 90, maxPercent: 110 }, dialogue: 'preserve-meaning', strict: true },
        provider: 'Test', model: 'model', createdAt: new Date().toISOString(),
        rangeJobId: 'range-race', adherence: 'not-checked'
      }
    });
    await listener?.({
      type: 'apply-chapter-generation', workId: '12345', chapterId,
      html: '<p>Late streamed output.</p>', job
    });

    expect(document.querySelector('#chapters .userstuff')?.textContent).toContain('Complete output.');
    await expect(listener?.({ type: 'page-info' })).resolves.toMatchObject({ state: 'Transformed' });
  });

  it('restores retained range chapter states after a page reload', async () => {
    browserMock.runtime.sendMessage.mockResolvedValue({
      preferences: { paused: false, notesHidden: false, onboarded: true }, result: { status: 'none' },
      rangeJob: { chapterStates: { 'work-12345': { status: 'failed', error: 'Provider failed.' } } }
    });
    await contentScript.main?.({ onInvalidated: vi.fn() } as never);

    expect(document.querySelector('.canonshifter-chapter-status')?.textContent).toBe('CanonShifter: Failed');
  });

  it('offers direct smaller-section recovery after automatic output-limit retries are exhausted', async () => {
    browserMock.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === 'retry-range-job-smaller') return { ok: false, error: 'Reopen this supported story, then retry.' };
      if (message.type === 'get-source-access') return { granted: true, enabled: true };
      return {
        preferences: { paused: false, notesHidden: false, onboarded: true },
        result: { status: 'none' }
      };
    });
    await contentScript.main?.({ onInvalidated: vi.fn() } as never);
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => unknown) | undefined;
    await listener?.({
      type: 'range-job-updated',
      job: {
        id: 'limited-job', workId: '12345',
        snapshot: { workId: '12345', acquiredAt: new Date().toISOString(), chapters: [] },
        startChapterId: 'work-12345', endChapterId: 'work-12345', instruction: 'Expand.',
        verifyAdherence: false, contextBasis: 'current-reading', providerOrigin: 'https://provider.example', model: 'model',
        status: 'paused', phase: 'transforming',
        chapterStates: {
          'work-12345': {
            status: 'failed',
            failureKind: 'provider-output-limit',
            error: 'Section exceeded the provider output limit after automatic smaller-section retries.'
          }
        },
        accumulatedChargeUsd: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
      }
    });
    const limitedJob = {
      id: 'limited-job', workId: '12345',
      snapshot: { workId: '12345', acquiredAt: new Date().toISOString(), chapters: [] },
      startChapterId: 'work-12345', endChapterId: 'work-12345', instruction: 'Expand.',
      verifyAdherence: false, contextBasis: 'current-reading' as const, providerOrigin: 'https://provider.example', model: 'model',
      status: 'paused' as const, phase: 'transforming' as const,
      chapterStates: {
        'work-12345': {
          status: 'failed' as const,
          failureKind: 'provider-output-limit' as const,
          error: 'Section exceeded the provider output limit after automatic smaller-section retries.'
        }
      },
      accumulatedChargeUsd: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
    };
    await listener?.({ type: 'page-presentation-changed', workId: '12345', presentation: 'Transformed' });
    await listener?.({
      type: 'apply-chapter-generation', workId: '12345', chapterId: 'work-12345',
      html: '<p>Truncated stream.</p>', job: limitedJob
    });
    expect(document.querySelector('#chapters .userstuff')?.textContent).toContain('Truncated stream.');
    await listener?.({
      type: 'apply-chapter-generation', workId: '12345', chapterId: 'work-12345',
      html: '', reset: true, job: limitedJob
    });
    expect(document.querySelector('#chapters .userstuff')?.textContent).toContain('Story text.');

    const host = document.querySelector<HTMLElement>('#canonshifter-indicator');
    await vi.waitFor(() => expect(host?.shadowRoot?.textContent).toContain('Retry smaller'));
    [...host!.shadowRoot!.querySelectorAll('button')]
      .find((button) => button.textContent === 'Retry smaller')
      ?.click();

    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'retry-range-job-smaller',
      workId: '12345'
    });
    await vi.waitFor(() => expect(host?.shadowRoot?.textContent).toContain('Reopen this supported story, then retry.'));
  });

  it('distinguishes a Range spending-cap pause in the reader', async () => {
    await contentScript.main?.({ onInvalidated: vi.fn() } as never);
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => unknown) | undefined;
    await listener?.({
      type: 'range-job-updated',
      job: {
        id: 'capped-job', workId: '12345',
        snapshot: { workId: '12345', acquiredAt: new Date().toISOString(), chapters: [] },
        startChapterId: 'work-12345', endChapterId: 'work-12345', instruction: 'Expand.',
        verifyAdherence: false, contextBasis: 'current-reading', providerOrigin: 'https://provider.example', model: 'model',
        status: 'paused', phase: 'transforming', pauseReason: 'spending-cap',
        chapterStates: { 'work-12345': { status: 'generating' } },
        accumulatedChargeUsd: 0.05, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
      }
    });

    const host = document.querySelector<HTMLElement>('#canonshifter-indicator');
    await vi.waitFor(() => expect(host?.shadowRoot?.textContent).toContain('spending cap reached'));
    expect(host?.shadowRoot?.textContent).toContain('Chapters');
  });

  it('reports unaccepted Range output instead of an older retained Reading state', async () => {
    const sourceFingerprint = await import('../src/core/identity').then(({ fingerprintSource }) => fingerprintSource(['Story text.']));
    browserMock.runtime.sendMessage.mockResolvedValue({
      preferences: { paused: false, notesHidden: false, onboarded: true }, result: { status: 'none' },
      presentation: 'Transformed', chapterResultsEnabled: true,
      chapterResults: [{ workId: '12345', chapterId: 'work-12345', sourceFingerprint, transformedHtml: '<p>Older retained reading.</p>' }]
    });
    await contentScript.main?.({ onInvalidated: vi.fn() } as never);
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => unknown) | undefined;
    await listener?.({
      type: 'range-job-updated',
      job: {
        id: 'failed-job', workId: '12345',
        snapshot: { workId: '12345', acquiredAt: new Date().toISOString(), chapters: [] },
        startChapterId: 'work-12345', endChapterId: 'work-12345', instruction: 'Polish.',
        verifyAdherence: false, contextBasis: 'current-reading', providerOrigin: 'https://provider.example', model: 'model',
        status: 'failed', phase: 'transforming',
        chapterStates: { 'work-12345': { status: 'failed', error: 'Provider failed.' } },
        accumulatedChargeUsd: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
      }
    });

    await expect(listener?.({ type: 'page-info' })).resolves.toMatchObject({
      visibleChapterId: 'work-12345',
      visibleChapterState: 'Failed'
    });
  });
});
