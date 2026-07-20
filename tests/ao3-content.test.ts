import { beforeEach, describe, expect, it, vi } from 'vitest';
import contentScript from '../entrypoints/ao3.content';
import type { RuntimeMessage } from '../src/messages';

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
});
