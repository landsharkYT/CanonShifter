import { beforeEach, describe, expect, it, vi } from 'vitest';
import background from '../entrypoints/background';
import type { RuntimeMessage } from '../src/messages';

const browserMock = vi.hoisted(() => {
  const values = new Map<string, unknown>();
  return {
    values,
    runtime: { onMessage: { addListener: vi.fn() }, onInstalled: { addListener: vi.fn() }, openOptionsPage: vi.fn() },
    storage: {
      local: {
        get: vi.fn(async (key: string) => ({ [key]: values.get(key) })),
        set: vi.fn(async (entries: Record<string, unknown>) => { for (const [key, value] of Object.entries(entries)) values.set(key, value); }),
        remove: vi.fn(async (key: string) => { values.delete(key); })
      },
      session: {
        get: vi.fn(async (key: string) => ({ [key]: values.get(`session:${key}`) })),
        set: vi.fn(async (entries: Record<string, unknown>) => { for (const [key, value] of Object.entries(entries)) values.set(`session:${key}`, value); }),
        remove: vi.fn(async (key: string) => { values.delete(`session:${key}`); })
      }
    },
    permissions: { contains: vi.fn(), remove: vi.fn() },
    tabs: {
      query: vi.fn().mockResolvedValue([]),
      sendMessage: vi.fn(),
      update: vi.fn(),
      onRemoved: { addListener: vi.fn() },
      onUpdated: { addListener: vi.fn() }
    }
  };
});

vi.mock('wxt/browser', () => ({ browser: browserMock }));

describe('background provider access', () => {
  beforeEach(() => {
    vi.useRealTimers();
    vi.resetAllMocks();
    vi.unstubAllGlobals();
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), { status: 200 })));
    browserMock.values.clear();
    browserMock.tabs.query.mockResolvedValue([]);
    browserMock.tabs.sendMessage.mockResolvedValue(undefined);
    browserMock.permissions.contains.mockResolvedValue(true);
    background.main();
  });

  it('revokes the previous provider origin when replacing or clearing the provider credential', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    expect(listener).toBeTypeOf('function');
    await listener?.({ type: 'acknowledge-onboarding' });

    await listener?.({
      type: 'verify-and-save-provider',
      provider: { baseUrl: 'https://old.example/v1', apiKey: 'old-secret', model: 'old-model', contextLimit: 8000 }
    });
    await listener?.({
      type: 'verify-and-save-provider',
      provider: { baseUrl: 'https://new.example/v1', apiKey: 'new-secret', model: 'new-model', contextLimit: 8000 }
    });
    expect(browserMock.permissions.remove).toHaveBeenCalledWith({ origins: ['https://old.example/*'] });

    await listener?.({ type: 'clear-provider-credential' });
    expect(browserMock.permissions.remove).toHaveBeenCalledWith({ origins: ['https://new.example/*'] });
  });

  it('revokes the previous provider origin when a backup changes provider origin', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });
    await listener?.({
      type: 'verify-and-save-provider',
      provider: { baseUrl: 'https://old.example/v1', apiKey: 'secret', model: 'old', contextLimit: 8000 }
    });

    await listener?.({
      type: 'restore-backup',
      raw: JSON.stringify({
        version: 1,
        transformations: [],
        provider: { baseUrl: 'https://new.example/v1', model: 'new', contextLimit: 8000 },
        paused: false,
        notesHidden: false,
        onboarded: true
      })
    });

    expect(browserMock.permissions.remove).toHaveBeenCalledWith({ origins: ['https://old.example/*'] });
  });

  it('revokes a newly granted candidate origin when provider verification fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { message: 'Rejected' } }), { status: 401 })));
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });

    await expect(listener?.({
      type: 'verify-and-save-provider',
      provider: { baseUrl: 'https://failed.example/v1', apiKey: 'bad', model: 'model', contextLimit: 8000 }
    })).rejects.toThrow('Rejected');

    expect(browserMock.permissions.remove).toHaveBeenCalledWith({ origins: ['https://failed.example/*'] });
    vi.unstubAllGlobals();
  });

  it('does not persist restored provider configuration when old permission revocation fails', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });
    await listener?.({
      type: 'verify-and-save-provider',
      provider: { baseUrl: 'https://old.example/v1', apiKey: 'secret', model: 'old', contextLimit: 8000 }
    });
    browserMock.permissions.remove.mockRejectedValueOnce(new Error('permission failure'));

    await expect(listener?.({
      type: 'restore-backup',
      raw: JSON.stringify({
        version: 1,
        transformations: [],
        provider: { baseUrl: 'https://new.example/v1', model: 'new', contextLimit: 8000 },
        paused: false,
        notesHidden: false,
        onboarded: true
      })
    })).rejects.toThrow('permission failure');

    const stored = browserMock.values.get('canonshifter-state-v1') as { provider?: { baseUrl: string } };
    expect(stored.provider?.baseUrl).toBe('https://old.example/v1');
  });

  it('starts generation without waiting and streams safe snapshots to the originating tab', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });
    await listener?.({
      type: 'verify-and-save-provider',
      provider: { baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'model', contextLimit: 8000 }
    });

    const encoder = new TextEncoder();
    let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new ReadableStream({
      start(controller) { streamController = controller; }
    }), { status: 200, headers: { 'content-type': 'text/event-stream' } })));

    const result = await listener?.({
      type: 'transform',
      tabId: 7,
      extraction: {
        status: 'eligible', workId: '12345', sourceText: 'Story.', modelText: 'Story.', fingerprint: 'a'.repeat(64), notes: [], segments: []
      },
      instruction: 'Rewrite it.',
      baselineState: 'Source'
    }) as { ok: boolean };
    expect(result.ok).toBe(true);

    streamController?.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"<p>Changed.</p>"}}]}\n\n'));
    await vi.waitFor(() => expect(browserMock.tabs.sendMessage).toHaveBeenCalledWith(7, expect.objectContaining({
      type: 'apply-generation', html: '<p>Changed.</p>'
    })));
    streamController?.enqueue(encoder.encode('data: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":8,"total_tokens":20}}\n\ndata: [DONE]\n\n'));
    streamController?.close();
    await vi.waitFor(() => expect(browserMock.tabs.sendMessage).toHaveBeenCalledWith(7, expect.objectContaining({
      type: 'apply', saved: expect.objectContaining({ enabled: true, receipt: { usage: expect.objectContaining({ totalTokens: 20 }) } })
    })));
  });

  it('discards streamed partial text and restores the generation baseline when cancelled', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });
    await listener?.({
      type: 'verify-and-save-provider',
      provider: { baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'model', contextLimit: 8000 }
    });

    const encoder = new TextEncoder();
    let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (_input, init?: RequestInit) => new Response(new ReadableStream({
      start(controller) {
        streamController = controller;
        init?.signal?.addEventListener('abort', () => controller.error(new DOMException('Aborted', 'AbortError')));
      }
    }), { status: 200, headers: { 'content-type': 'text/event-stream' } })));

    await listener?.({
      type: 'transform', tabId: 7,
      extraction: {
        status: 'eligible', workId: '12345', sourceText: 'Story.', modelText: 'Story.', fingerprint: 'a'.repeat(64), notes: [], segments: []
      },
      instruction: 'Rewrite it.', baselineState: 'Transformed', baselineHtml: '<p>Previous.</p>'
    });
    await vi.waitFor(() => expect(streamController).toBeDefined());
    streamController?.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"<p>Partial.</p>"}}]}\n\n'));
    await vi.waitFor(() => expect(browserMock.tabs.sendMessage).toHaveBeenCalledWith(7, expect.objectContaining({ html: '<p>Partial.</p>' })));

    await listener?.({ type: 'cancel-transformation', tabId: 7 });
    await vi.waitFor(() => expect(browserMock.tabs.sendMessage).toHaveBeenCalledWith(7, {
      type: 'restore-baseline', state: 'Transformed', html: '<p>Previous.</p>'
    }));
  });

  it('aborts and reports a generation that reaches the 30-minute hard limit', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });
    await listener?.({
      type: 'verify-and-save-provider',
      provider: { baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'model', contextLimit: 8000 }
    });
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
    })));

    await listener?.({
      type: 'transform', tabId: 7,
      extraction: {
        status: 'eligible', workId: '12345', sourceText: 'Story.', modelText: 'Story.', fingerprint: 'a'.repeat(64), notes: [], segments: []
      },
      instruction: 'Rewrite it.', baselineState: 'Source'
    });
    await vi.advanceTimersByTimeAsync(30 * 60 * 1000);
    await vi.advanceTimersByTimeAsync(0);

    await expect(listener?.({ type: 'get-generation-session', tabId: 7, workId: '12345' })).resolves.toMatchObject({
      session: { status: 'cancelled', error: 'Transformation exceeded the 30-minute safety limit.' }
    });
    expect(browserMock.tabs.sendMessage).toHaveBeenCalledWith(7, { type: 'restore-baseline', state: 'Source', html: undefined });
    vi.useRealTimers();
  });

  it('restores the prior record when Pause lands during replacement storage', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });
    await listener?.({
      type: 'verify-and-save-provider',
      provider: { baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'model', contextLimit: 8000 }
    });
    const prior = {
      workId: '12345', sourceFingerprint: 'a'.repeat(64), transformedHtml: '<p>Prior.</p>', instruction: 'Prior.',
      provider: 'Test', model: 'old-model', createdAt: '2026-07-19T00:00:00.000Z', enabled: false,
      receipt: { usage: { totalTokens: 17 } }
    };
    const current = browserMock.values.get('canonshifter-state-v1') as { transformations: Record<string, unknown> };
    browserMock.values.set('canonshifter-state-v1', { ...current, transformations: { '12345': prior } });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: '<p>Replacement.</p>' } }]
    }), { status: 200, headers: { 'content-type': 'application/json' } })));
    let markSaveStarted: (() => void) | undefined;
    let releaseSave: (() => void) | undefined;
    const saveStarted = new Promise<void>((resolve) => { markSaveStarted = resolve; });
    const saveReleased = new Promise<void>((resolve) => { releaseSave = resolve; });
    browserMock.storage.local.set.mockImplementation(async (entries: Record<string, unknown>) => {
      const next = entries['canonshifter-state-v1'] as { transformations?: Record<string, { transformedHtml?: string }> } | undefined;
      if (next?.transformations?.['12345']?.transformedHtml === '<p>Replacement.</p>') {
        markSaveStarted?.();
        await saveReleased;
      }
      for (const [key, value] of Object.entries(entries)) browserMock.values.set(key, value);
    });

    await listener?.({
      type: 'transform', tabId: 7,
      extraction: {
        status: 'eligible', workId: '12345', sourceText: 'Story.', modelText: 'Story.', fingerprint: 'a'.repeat(64), notes: [], segments: []
      },
      instruction: 'Rewrite it.', baselineState: 'Source'
    });
    await saveStarted;
    await listener?.({ type: 'set-paused', paused: true });
    releaseSave?.();

    await vi.waitFor(async () => expect(listener?.({
      type: 'get-generation-session', tabId: 7, workId: '12345'
    })).resolves.toMatchObject({ session: { status: 'cancelled' } }));
    expect(browserMock.tabs.sendMessage).not.toHaveBeenCalledWith(7, expect.objectContaining({ type: 'apply' }));
    const stored = browserMock.values.get('canonshifter-state-v1') as { paused: boolean; transformations: Record<string, unknown> };
    expect(stored.paused).toBe(true);
    expect(stored.transformations['12345']).toEqual(prior);
  });

  it('rolls back tab presentation and cached saved state when Pause lands during apply', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });
    await listener?.({
      type: 'verify-and-save-provider',
      provider: { baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'model', contextLimit: 8000 }
    });
    const prior = {
      workId: '12345', sourceFingerprint: 'a'.repeat(64), transformedHtml: '<p>Prior.</p>', instruction: 'Prior.',
      provider: 'Test', model: 'old-model', createdAt: '2026-07-19T00:00:00.000Z', enabled: true,
      receipt: { usage: { totalTokens: 17 } }
    };
    const current = browserMock.values.get('canonshifter-state-v1') as { transformations: Record<string, unknown> };
    browserMock.values.set('canonshifter-state-v1', { ...current, transformations: { '12345': prior } });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: '<p>Replacement.</p>' } }]
    }), { status: 200, headers: { 'content-type': 'application/json' } })));
    let markApplyStarted: (() => void) | undefined;
    let releaseApply: (() => void) | undefined;
    const applyStarted = new Promise<void>((resolve) => { markApplyStarted = resolve; });
    const applyReleased = new Promise<void>((resolve) => { releaseApply = resolve; });
    browserMock.tabs.sendMessage.mockImplementation(async (_tabId: number, message: RuntimeMessage) => {
      if (message.type === 'apply' && message.saved?.transformedHtml === '<p>Replacement.</p>') {
        markApplyStarted?.();
        await applyReleased;
      }
    });

    await listener?.({
      type: 'transform', tabId: 7,
      extraction: {
        status: 'eligible', workId: '12345', sourceText: 'Story.', modelText: 'Story.', fingerprint: 'a'.repeat(64), notes: [], segments: []
      },
      instruction: 'Rewrite it.', baselineState: 'Source'
    });
    await applyStarted;
    await listener?.({ type: 'set-paused', paused: true });
    releaseApply?.();

    await vi.waitFor(async () => expect(listener?.({
      type: 'get-generation-session', tabId: 7, workId: '12345'
    })).resolves.toMatchObject({ session: { status: 'cancelled' } }));
    expect(browserMock.tabs.sendMessage).toHaveBeenCalledWith(7, {
      type: 'sync-saved-transformation', workId: '12345', saved: prior, stale: false, presentation: 'Source'
    });
    const stored = browserMock.values.get('canonshifter-state-v1') as { paused: boolean; transformations: Record<string, unknown> };
    expect(stored.paused).toBe(true);
    expect(stored.transformations['12345']).toEqual(prior);
  });
});
