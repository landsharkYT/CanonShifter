import { beforeEach, describe, expect, it, vi } from 'vitest';
import background from '../entrypoints/background';
import type { RuntimeMessage } from '../src/messages';
import { DEFAULT_TRANSFORMATION_GUARDRAILS } from '../src/transformation/service';

const browserMock = vi.hoisted(() => {
  const values = new Map<string, unknown>();
  return {
    values,
    runtime: { onMessage: { addListener: vi.fn() }, onInstalled: { addListener: vi.fn() }, openOptionsPage: vi.fn(), getURL: vi.fn((path: string) => `moz-extension://fixture${path}`), sendMessage: vi.fn() },
    action: { setBadgeText: vi.fn().mockResolvedValue(undefined), setBadgeBackgroundColor: vi.fn().mockResolvedValue(undefined), openPopup: vi.fn().mockResolvedValue(undefined) },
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
    permissions: { contains: vi.fn(), request: vi.fn(), remove: vi.fn() },
    scripting: {
      getRegisteredContentScripts: vi.fn().mockResolvedValue([]),
      registerContentScripts: vi.fn().mockResolvedValue(undefined),
      unregisterContentScripts: vi.fn().mockResolvedValue(undefined),
      executeScript: vi.fn().mockResolvedValue([])
    },
    tabs: {
      query: vi.fn().mockResolvedValue([]),
      sendMessage: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      reload: vi.fn().mockResolvedValue(undefined),
      onRemoved: { addListener: vi.fn() },
      onUpdated: { addListener: vi.fn() }
    }
  };
});

vi.mock('wxt/browser', () => ({ browser: browserMock }));

describe('background provider access', () => {
  beforeEach(async () => {
    vi.useRealTimers();
    vi.resetAllMocks();
    vi.unstubAllGlobals();
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), { status: 200 })));
    browserMock.values.clear();
    browserMock.tabs.query.mockResolvedValue([]);
    browserMock.tabs.sendMessage.mockResolvedValue(undefined);
    browserMock.tabs.reload.mockResolvedValue(undefined);
    browserMock.action.openPopup.mockResolvedValue(undefined);
    browserMock.permissions.contains.mockResolvedValue(true);
    browserMock.permissions.request.mockResolvedValue(true);
    browserMock.scripting.getRegisteredContentScripts.mockResolvedValue([]);
    background.main();
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'clear-data' });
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

  it('saves provider settings without making a provider request', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });
    const fetcher = vi.mocked(globalThis.fetch);
    fetcher.mockClear();

    await expect(listener?.({
      type: 'save-provider',
      provider: { baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'model', contextLimit: 8000 }
    })).resolves.toEqual({ ok: true });

    expect(fetcher).not.toHaveBeenCalled();
    const stored = browserMock.values.get('canonshifter-state-v1') as { provider?: { model: string } };
    expect(stored.provider?.model).toBe('model');
  });

  it('tests a provider connection without saving its settings', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });

    await expect(listener?.({
      type: 'test-provider',
      provider: { baseUrl: 'https://candidate.example/v1', apiKey: 'secret', model: 'candidate', contextLimit: 8000 }
    })).resolves.toEqual({ ok: true });

    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    const stored = browserMock.values.get('canonshifter-state-v1') as { provider?: unknown };
    expect(stored.provider).toBeUndefined();
  });

  it('improves an instruction with explicit Target context while retaining only its draft-scoped fingerprint', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });
    await listener?.({
      type: 'save-provider',
      provider: {
        baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'model', contextLimit: 8000,
        maxOutputTokens: 4096
      }
    });
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(new Response(JSON.stringify({
      choices: [{
        message: { content: JSON.stringify({ proposedInstruction: 'Make the dialogue more concise while preserving its meaning.' }) },
        finish_reason: 'stop'
      }]
    }), { status: 200, headers: { 'content-type': 'application/json' } }));

    await expect(listener?.({
      type: 'start-instruction-improvement',
      workId: 'literotica:story:7001',
      scopeId: 'quick:7',
      instruction: 'Fix the dialogue.',
      guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS,
      targetContext: {
        targets: [{
          chapterId: '2',
          ordinal: 2,
          title: 'Second',
          baseText: 'Story page one.\n[[CANONSHIFTER_LITEROTICA_PAGE_BREAK:2]]\nStory page two.',
          baseFingerprint: 'version:2'
        }]
      }
    })).resolves.toMatchObject({ ok: true, improvement: { status: 'active', workId: 'literotica:story:7001' } });

    await vi.waitFor(async () => expect(listener?.({
      type: 'get-instruction-improvement', workId: 'literotica:story:7001', scopeId: 'quick:7'
    })).resolves.toMatchObject({
      status: 'completed',
      proposedInstruction: 'Make the dialogue more concise while preserving its meaning.'
    }));

    const request = vi.mocked(globalThis.fetch).mock.calls.at(-1);
    const body = JSON.parse(String((request?.[1] as RequestInit | undefined)?.body)) as {
      messages: Array<{ role: string; content: string }>;
      max_tokens: number;
    };
    const disclosed = body.messages.map(({ content }) => content).join('\n');
    expect(disclosed).toContain('Fix the dialogue.');
    expect(disclosed).toContain('"dialogue":"preserve-meaning"');
    expect(disclosed).toContain('Story page one.');
    expect(disclosed).toContain('Story page two.');
    expect(disclosed).not.toContain('CANONSHIFTER_LITEROTICA_PAGE_BREAK');
    expect(body.max_tokens).toBe(2048);
    const retained = await listener?.({
      type: 'get-instruction-improvement', workId: 'literotica:story:7001', scopeId: 'quick:7'
    }) as { snapshot: { targetContext?: unknown } };
    expect(retained.snapshot.targetContext).toEqual({
      targets: [{ chapterId: '2', baseFingerprint: 'version:2' }]
    });
    expect(JSON.stringify(retained)).not.toContain('Story page one.');

    await expect(listener?.({
      type: 'start-instruction-improvement',
      workId: 'literotica:story:7001',
      scopeId: 'quick:7',
      instruction: 'Try again.',
      guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS
    })).resolves.toEqual({
      ok: false,
      error: 'Confirm replacement of the existing unapplied improved instruction first.'
    });
    const completed = await listener?.({
      type: 'get-instruction-improvement', workId: 'literotica:story:7001', scopeId: 'quick:7'
    }) as { updatedAt: number };
    await expect(listener?.({
      type: 'start-instruction-improvement',
      workId: 'literotica:story:7001',
      scopeId: 'quick:7',
      instruction: 'Try again.',
      guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS,
      replaceExisting: true,
      expectedExistingUpdatedAt: completed.updatedAt - 1
    })).resolves.toEqual({
      ok: false,
      error: 'The unapplied improved instruction changed after confirmation. Review it and try again.'
    });

    await listener?.({
      type: 'save-instruction-draft',
      tabId: 7,
      workId: 'literotica:story:7001',
      instruction: 'Fix the dialogue.',
      guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS
    });
    const changedGuardrails = {
      ...DEFAULT_TRANSFORMATION_GUARDRAILS,
      dialogue: 'verbatim' as const
    };
    await listener?.({
      type: 'save-instruction-draft',
      tabId: 7,
      workId: 'literotica:story:7001',
      instruction: 'Fix the dialogue.',
      guardrails: changedGuardrails
    });
    await expect(listener?.({
      type: 'apply-instruction-improvement',
      tabId: 7,
      workId: 'literotica:story:7001',
      scopeId: 'quick:7',
      proposedInstruction: 'Make the dialogue more concise while preserving its meaning.',
      expectedProposalUpdatedAt: completed.updatedAt,
      expectedCurrentInstruction: 'Fix the dialogue.',
      expectedCurrentGuardrails: changedGuardrails,
      expectedCurrentTargetContext: {
        targets: [{ chapterId: '2', baseFingerprint: 'version:2' }]
      },
      staleConfirmed: false
    })).resolves.toEqual({
      ok: false,
      error: 'The transformation guardrails changed. Request a new improved instruction for the current controls.'
    });
    await listener?.({
      type: 'save-instruction-draft',
      tabId: 7,
      workId: 'literotica:story:7001',
      instruction: 'Fix the dialogue.',
      guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS
    });
    await expect(listener?.({
      type: 'apply-instruction-improvement',
      tabId: 7,
      workId: 'literotica:story:7001',
      scopeId: 'quick:7',
      proposedInstruction: 'Make the dialogue more concise while preserving its meaning.',
      expectedProposalUpdatedAt: completed.updatedAt,
      expectedCurrentInstruction: 'Fix the dialogue.',
      expectedCurrentGuardrails: DEFAULT_TRANSFORMATION_GUARDRAILS,
      expectedCurrentTargetContext: {
        targets: [{ chapterId: '2', baseFingerprint: 'source:changed' }]
      },
      staleConfirmed: false
    })).resolves.toEqual({
      ok: false,
      error: 'The Target context changed. Request a new improved instruction for the current chapter selection.'
    });
    await expect(listener?.({
      type: 'apply-instruction-improvement',
      tabId: 7,
      workId: 'literotica:story:7001',
      scopeId: 'quick:7',
      proposedInstruction: 'Make the dialogue more concise while preserving its meaning.',
      expectedProposalUpdatedAt: completed.updatedAt,
      expectedCurrentInstruction: 'Fix the dialogue.',
      expectedCurrentGuardrails: DEFAULT_TRANSFORMATION_GUARDRAILS,
      expectedCurrentTargetContext: {
        targets: [{ chapterId: '2', baseFingerprint: 'version:2' }]
      },
      staleConfirmed: false
    })).resolves.toEqual({ ok: true });
    await expect(listener?.({
      type: 'get-instruction-draft', tabId: 7, workId: 'literotica:story:7001'
    })).resolves.toMatchObject({
      instruction: 'Make the dialogue more concise while preserving its meaning.',
      presetOrigin: undefined
    });
  });

  it('blocks an oversized Target-context improvement before making a provider request', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });
    await listener?.({
      type: 'save-provider',
      provider: {
        baseUrl: 'https://provider.example/v1',
        apiKey: 'secret',
        model: 'model',
        contextLimit: 512,
        maxOutputTokens: 256
      }
    });
    vi.mocked(globalThis.fetch).mockClear();

    await expect(listener?.({
      type: 'start-instruction-improvement',
      workId: '12345',
      scopeId: 'quick:7',
      instruction: 'Strengthen the emotion.',
      guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS,
      targetContext: {
        targets: [{
          chapterId: '1',
          ordinal: 1,
          title: 'One',
          baseText: 'word '.repeat(4_000),
          baseFingerprint: 'source:a'
        }]
      }
    })).resolves.toEqual({
      ok: false,
      error: 'The complete Target context does not fit this model’s effective context capacity. Turn off Target context or choose a larger context profile or model.'
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('rejects malformed Target context before contacting the provider', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });
    await listener?.({
      type: 'save-provider',
      provider: { baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'model', contextLimit: 8000 }
    });
    vi.mocked(globalThis.fetch).mockClear();

    await expect(listener?.({
      type: 'start-instruction-improvement',
      workId: '12345',
      scopeId: 'range',
      instruction: 'Improve this.',
      guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS,
      targetContext: { targets: [] }
    })).resolves.toEqual({
      ok: false,
      error: 'Target context must contain at least one complete chapter.'
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('does not start an Instruction improvement while a connection test is active', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });
    const provider = {
      baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'model', contextLimit: 8000
    };
    await listener?.({ type: 'save-provider', provider });
    let release: (() => void) | undefined;
    vi.mocked(globalThis.fetch).mockImplementationOnce(() => new Promise<Response>((resolve) => {
      release = () => resolve(new Response(JSON.stringify({
        choices: [{ message: { content: 'OK' } }]
      }), { status: 200 }));
    }));

    const connectionTest = listener?.({ type: 'test-provider', provider });
    await vi.waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    await expect(listener?.({ type: 'get-provider-operation-status' })).resolves.toEqual({ busy: true });
    await expect(listener?.({
      type: 'start-instruction-improvement',
      workId: '12345',
      scopeId: 'quick:7',
      instruction: 'Improve this.',
      guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS
    })).resolves.toEqual({ ok: false, error: 'Another provider operation is already active.' });

    release?.();
    await connectionTest;
  });

  it('stops an active Instruction improvement when Global Pause is enabled', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });
    await listener?.({
      type: 'save-provider',
      provider: { baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'model', contextLimit: 8000 }
    });
    vi.mocked(globalThis.fetch).mockImplementationOnce((_input, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
    }));

    await listener?.({
      type: 'start-instruction-improvement',
      workId: '12345',
      scopeId: 'quick:7',
      instruction: 'Improve this.',
      guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS
    });
    await listener?.({ type: 'set-paused', paused: true });

    await vi.waitFor(async () => expect(listener?.({
      type: 'get-instruction-improvement', workId: '12345', scopeId: 'quick:7'
    })).resolves.toMatchObject({
      status: 'failed',
      error: 'Transformation stopped because CanonShifter was paused.'
    }));
  });

  it('changes Context profiles without exposing or replacing the saved credential', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });
    await listener?.({
      type: 'verify-and-save-provider',
      provider: { baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'model', contextLimit: 1_000_000, contextProfile: '1m' }
    });

    await expect(listener?.({ type: 'get-provider-context-profile' })).resolves.toEqual({ configured: true, contextProfile: '1m' });
    await expect(listener?.({ type: 'set-provider-context-profile', contextProfile: '262k' })).resolves.toEqual({ ok: true });
    const stored = browserMock.values.get('canonshifter-state-v1') as { provider: { apiKey: string; contextProfile: string } };
    expect(stored.provider).toMatchObject({ apiKey: 'secret', contextProfile: '262k' });
  });

  it('owns User preset persistence and consumes popup handoffs only once', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    const input = { name: 'Cleanup', instruction: 'Clean this.', guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS };
    const created = await listener?.({ type: 'create-user-preset', input }) as { id: string };
    await expect(listener?.({ type: 'list-user-presets' })).resolves.toMatchObject([{ id: created.id, name: 'Cleanup', revision: 1 }]);

    await listener?.({ type: 'open-preset-library', mode: 'create', input });
    const openedUrl = browserMock.tabs.create.mock.calls[0]?.[0]?.url as string;
    expect(openedUrl).toMatch(/^moz-extension:\/\/fixture\/presets\.html\?handoff=/u);
    const token = new URL(openedUrl).searchParams.get('handoff') ?? undefined;
    await expect(listener?.({ type: 'consume-preset-library-handoff', token })).resolves.toEqual({ mode: 'create', input });
    await expect(listener?.({ type: 'consume-preset-library-handoff', token })).resolves.toBeUndefined();
  });

  it('rejects an unfinished softening preset before contacting a provider', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;

    await expect(listener?.({
      type: 'transform', tabId: 7,
      extraction: {
        status: 'eligible', workId: '12345', chapters: [], currentChapterId: 'work-12345', entireWork: false,
        sourceText: 'Story.', modelText: 'Story.', fingerprint: 'a'.repeat(64), notes: [], segments: []
      },
      instruction: 'Rewrite only the specified content non-explicitly. Content to avoid: ', baselineState: 'Source'
    })).resolves.toEqual({ ok: false, error: 'Specify the content to avoid before generating.' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('locks preset mutations while a generation start is awaiting provider permission', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });
    await listener?.({
      type: 'verify-and-save-provider',
      provider: { baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'model', contextLimit: 8000 }
    });
    let releasePermission: ((allowed: boolean) => void) | undefined;
    let markPermissionCheck: (() => void) | undefined;
    const permissionCheckStarted = new Promise<void>((resolve) => { markPermissionCheck = resolve; });
    browserMock.permissions.contains.mockImplementationOnce(() => {
      markPermissionCheck?.();
      return new Promise<boolean>((resolve) => { releasePermission = resolve; });
    });

    const generation = listener?.({
      type: 'transform', tabId: 7,
      extraction: {
        status: 'eligible', workId: '12345', chapters: [], currentChapterId: 'work-12345', entireWork: false, sourceText: 'Story.', modelText: 'Story.', fingerprint: 'a'.repeat(64), notes: [], segments: []
      },
      instruction: 'Rewrite it.', baselineState: 'Source'
    });
    await permissionCheckStarted;
    await expect(listener?.({
      type: 'create-user-preset',
      input: { name: 'Too late', instruction: 'Do not overlap.', guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS }
    })).rejects.toThrow('locked while a transformation is active');
    await expect(listener?.({ type: 'clear-data' })).rejects.toThrow('Data deletion is locked while a transformation is active');
    await expect(listener?.({
      type: 'restore-backup',
      raw: JSON.stringify({ version: 1, transformations: [], paused: false, notesHidden: false, onboarded: true })
    })).rejects.toThrow('Backup restore is locked while a transformation is active');
    await expect(listener?.({ type: 'get-preset-library-status' })).resolves.toEqual({ locked: true });
    releasePermission?.(true);
    await expect(generation).resolves.toMatchObject({ ok: true });
    await listener?.({ type: 'cancel-transformation', tabId: 7 });
    await vi.waitFor(async () => expect(listener?.({ type: 'get-preset-library-status' })).resolves.toEqual({ locked: false }));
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
        status: 'eligible', workId: '12345', chapters: [], currentChapterId: 'work-12345', entireWork: false, sourceText: 'Story.', modelText: 'Story.', fingerprint: 'a'.repeat(64), notes: [], segments: []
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
    await vi.waitFor(() => expect(browserMock.tabs.sendMessage).toHaveBeenCalledWith(7, { type: 'apply', html: '<p>Changed.</p>' }));
    await expect(listener?.({
      type: 'get-instruction-draft', tabId: 7, workId: '12345'
    })).resolves.toMatchObject({ instruction: 'Rewrite it.' });
    await listener?.({ type: 'open-version-history', workId: '12345', chapters: [{ chapterId: 'work-12345', ordinal: 1, title: 'Chapter 1', fingerprint: 'a'.repeat(64) }], currentChapterId: 'work-12345', sourceTabId: 7 });
    const history = await listener?.({ type: 'get-version-history-state' }) as { versions: Array<{ versionId: string }>; descriptors: unknown[] };
    expect(history).toMatchObject({
      descriptors: [{ workId: '12345', chapterId: 'work-12345', ordinal: 1, title: 'Chapter 1' }],
      versions: [{ versionNumber: 1, transformedHtml: '<p>Changed.</p>', receipt: { usage: { totalTokens: 20 } } }]
    });
    browserMock.action.openPopup.mockRejectedValueOnce(new Error('Firefox refused the popup'));
    await expect(listener?.({
      type: 'generate-from-version', workId: '12345', chapterId: 'work-12345',
      versionId: history.versions[0]!.versionId, sourceTabId: 7
    })).resolves.toEqual({ ok: true, popupOpened: false });

    const extraction = {
      status: 'eligible' as const, workId: '12345', currentChapterId: 'work-12345', entireWork: false,
      sourceText: 'Story.', modelText: 'Story.', fingerprint: 'a'.repeat(64), notes: [], segments: [],
      chapters: [{ chapterId: 'work-12345', ordinal: 1, title: 'Chapter 1', fingerprint: 'a'.repeat(64), sourceText: 'Story.', modelText: 'Story.', imageCount: 0, notes: [], segments: [] }]
    };
    await listener?.({ type: 'set-transformation-enabled', tabId: 7, workId: '12345', enabled: false });
    const disabled = await (listener as unknown as (message: RuntimeMessage, sender: { tab: { id: number } }) => Promise<unknown>)({ type: 'restore', extraction }, { tab: { id: 7 } });
    expect(disabled).toMatchObject({ chapterResultsEnabled: false, chapterResults: [{ transformedHtml: '<p>Changed.</p>' }] });
    await listener?.({ type: 'set-transformation-enabled', tabId: 7, workId: '12345', enabled: true });
    const enabled = await (listener as unknown as (message: RuntimeMessage, sender: { tab: { id: number } }) => Promise<unknown>)({ type: 'restore', extraction }, { tab: { id: 7 } });
    expect(enabled).toMatchObject({ chapterResultsEnabled: true, presentation: 'Transformed', chapterResults: [{ transformedHtml: '<p>Changed.</p>' }] });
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
        status: 'eligible', workId: '12345', chapters: [], currentChapterId: 'work-12345', entireWork: false, sourceText: 'Story.', modelText: 'Story.', fingerprint: 'a'.repeat(64), notes: [], segments: []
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

  it('uses the retained reading selection as the next parent even while the tab is showing Source', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });
    await listener?.({ type: 'verify-and-save-provider', provider: { baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'model', contextLimit: 8000 } });
    const outputs = ['<p>First.</p>', '<p>Second.</p>'];
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => new Response(JSON.stringify({ choices: [{ message: { content: outputs.shift() } }] }), { status: 200, headers: { 'content-type': 'application/json' } })));
    const extraction = { status: 'eligible' as const, workId: '12345', chapters: [], currentChapterId: 'work-12345', entireWork: false, sourceText: 'Story.', modelText: 'Story.', fingerprint: 'a'.repeat(64), notes: [], segments: [] };
    await listener?.({ type: 'transform', tabId: 7, extraction, instruction: 'First pass.', baselineState: 'Source' });
    await vi.waitFor(async () => expect(listener?.({ type: 'get-generation-session', tabId: 7, workId: '12345' })).resolves.toMatchObject({ session: { status: 'completed' } }));
    await listener?.({ type: 'transform', tabId: 7, extraction, instruction: 'Second pass.', baselineState: 'Source' });
    await vi.waitFor(async () => expect(listener?.({ type: 'get-generation-session', tabId: 7, workId: '12345' })).resolves.toMatchObject({ session: { status: 'completed', instruction: 'Second pass.' } }));
    await listener?.({ type: 'open-version-history', workId: '12345', chapters: [{ chapterId: 'work-12345', ordinal: 1, title: 'Chapter 1', fingerprint: 'a'.repeat(64) }], currentChapterId: 'work-12345', sourceTabId: 7 });
    const history = await listener?.({ type: 'get-version-history-state' }) as { versions: Array<{ versionId: string; parentVersionId?: string }> };
    expect(history.versions).toHaveLength(2);
    expect(history.versions[1]!.parentVersionId).toBe(history.versions[0]!.versionId);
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
        status: 'eligible', workId: '12345', chapters: [], currentChapterId: 'work-12345', entireWork: false, sourceText: 'Story.', modelText: 'Story.', fingerprint: 'a'.repeat(64), notes: [], segments: []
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

  it('exposes the paid receipt when a provider response fails a guardrail', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });
    await listener?.({
      type: 'verify-and-save-provider',
      provider: {
        baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'model', contextLimit: 8000,
        pricing: { currency: 'USD', unit: 'per_million_tokens', inputPerMillion: 1, outputPerMillion: 2, retrievedAt: '2026-07-25T00:00:00.000Z' }
      }
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: '<p>Far too short.</p>' } }],
      usage: { prompt_tokens: 100, completion_tokens: 4, total_tokens: 104 }
    }), { status: 200, headers: { 'content-type': 'application/json' } })));
    const source = Array.from({ length: 100 }, (_, index) => `word${index}`).join(' ');
    await listener?.({
      type: 'transform', tabId: 7,
      extraction: {
        status: 'eligible', workId: '12345', chapters: [], currentChapterId: 'work-12345', entireWork: false,
        sourceText: source, modelText: source, fingerprint: 'a'.repeat(64), notes: [], segments: []
      },
      instruction: 'Rewrite it.', baselineState: 'Source'
    });

    await vi.waitFor(async () => expect(listener?.({
      type: 'get-generation-session', tabId: 7, workId: '12345'
    })).resolves.toMatchObject({
      session: {
        status: 'failed',
        receipt: { usage: { promptTokens: 100, completionTokens: 4, totalTokens: 104 }, calculatedTokenCostUsd: 0.000108 }
      }
    }));
    const failedMessage = browserMock.tabs.sendMessage.mock.calls
      .map(([, message]) => message)
      .find((message) => message.type === 'apply-generation' && message.session.status === 'failed');
    expect(failedMessage).toMatchObject({
      baselineState: 'Source',
      session: { error: expect.stringContaining('3 of 100 words') }
    });
    expect(failedMessage.session.error).not.toContain('implausibly-incomplete-output');
  });

  it('budgets quick sectioned generation for planning and every section call', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });
    await listener?.({
      type: 'verify-and-save-provider',
      provider: {
        baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'model', contextLimit: 100_000, maxOutputTokens: 200,
        pricing: { currency: 'USD', unit: 'per_million_tokens', inputPerMillion: 1, outputPerMillion: 2, retrievedAt: '2026-07-25T00:00:00.000Z' }
      }
    });
    let section = 0;
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> };
      const system = request.messages[0]?.content ?? '';
      const content = system.includes('chapter transformation planner')
        ? JSON.stringify({ chapterTransformationPlan: 'Polish each section once.' })
        : system.includes('seam reviewer')
          ? JSON.stringify({ passed: true, violations: [] })
          : `<p>Polished section ${++section} keeps every numbered fact and event in its original order with clear sentences and steady pacing throughout this complete passage.</p>`;
      return new Response(JSON.stringify({
        choices: [{ message: { content } }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    const paragraphs = Array.from({ length: 4 }, (_, index) => `<p>Scene ${index + 1} ${'word '.repeat(28)}</p>`);

    await listener?.({
      type: 'transform', tabId: 7,
      extraction: {
        status: 'eligible', workId: 'sectioned-quick', chapters: [], currentChapterId: 'work-sectioned-quick', entireWork: false,
        sourceText: paragraphs.join('\n'), modelText: paragraphs.join('\n'), fingerprint: 'd'.repeat(64), notes: [],
        segments: paragraphs.map((html) => ({ kind: 'html' as const, html }))
      },
      instruction: 'Lightly polish it.', baselineState: 'Source'
    });

    await vi.waitFor(async () => expect(listener?.({
      type: 'get-generation-session', tabId: 7, workId: 'sectioned-quick'
    })).resolves.toMatchObject({ session: { status: 'completed' } }));
    expect(section).toBeGreaterThan(1);
  });

  it('accepts a complete small inline edit despite a hidden-token output-limit finish', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });
    await listener?.({
      type: 'save-provider',
      provider: {
        baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'model', contextLimit: 131_072, maxOutputTokens: 8_192,
        pricing: { currency: 'USD', unit: 'per_million_tokens', inputPerMillion: .43, outputPerMillion: .87, retrievedAt: '2026-07-29T00:00:00.000Z' }
      }
    });
    const baseHtml = `<p>${'Before '.repeat(4_000)}teh${' after'.repeat(4_000)}</p>`;
    const startHtmlOffset = baseHtml.indexOf('teh');
    const fingerprint = '7'.repeat(64);
    let providerCalls = 0;
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerCalls += 1;
      const request = JSON.parse(String(init?.body)) as { max_tokens: number };
      return new Response(JSON.stringify({
        choices: [{ message: { content: 'the[[CANONSHIFTER_INLINE_COMPLETE]]' }, finish_reason: providerCalls === 1 ? 'length' : 'stop' }],
        usage: {
          prompt_tokens: 12_500,
          completion_tokens: providerCalls === 1 ? request.max_tokens : 1,
          total_tokens: 12_500 + (providerCalls === 1 ? request.max_tokens : 1)
        }
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));

    await listener?.({
      type: 'transform', tabId: 7,
      extraction: {
        status: 'eligible', workId: 'inline-long-context', chapters: [], currentChapterId: 'work-inline-long-context', entireWork: false,
        sourceText: baseHtml.replace(/<[^>]+>/gu, ''), modelText: baseHtml, fingerprint, notes: [],
        segments: [{ kind: 'html', html: baseHtml }]
      },
      instruction: 'Correct the typo.', baselineState: 'Source',
      inlineTarget: {
        chapterId: 'work-inline-long-context', baseKind: 'source', sourceFingerprint: fingerprint,
        baseHtml, startHtmlOffset, endHtmlOffset: startHtmlOffset + 3,
        selectedHtml: 'teh', selectedText: 'teh', selectedCharacters: 3, selectedWords: 1,
        insertion: false, preview: 'teh'
      }
    });

    await vi.waitFor(async () => expect(listener?.({
      type: 'get-generation-session', tabId: 7, workId: 'inline-long-context'
    })).resolves.toMatchObject({ session: { status: 'completed' } }));
    expect(providerCalls).toBe(1);
  });

  it('reports a Quick sectioned result that needs review without calling it a spending-cap failure', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });
    await listener?.({
      type: 'verify-and-save-provider',
      provider: {
        baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'model', contextLimit: 100_000, maxOutputTokens: 200,
        pricing: { currency: 'USD', unit: 'per_million_tokens', inputPerMillion: 1, outputPerMillion: 2, retrievedAt: '2026-07-25T00:00:00.000Z' }
      }
    });
    let section = 0;
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> };
      const system = request.messages[0]?.content ?? '';
      const content = system.includes('chapter transformation planner')
        ? JSON.stringify({ chapterTransformationPlan: 'Polish each section once.' })
        : system.includes('seam reviewer')
          ? JSON.stringify({ passed: false, violations: ['The transition needs reader review.'], failingSeams: [] })
          : `<p>Polished section ${++section} keeps every numbered fact and event in its original order with clear sentences and steady pacing throughout this complete passage.</p>`;
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
        status: 200, headers: { 'content-type': 'application/json' }
      });
    }));
    const paragraphs = Array.from({ length: 4 }, (_, index) => `<p>Scene ${index + 1} ${'word '.repeat(28)}</p>`);

    await listener?.({
      type: 'transform', tabId: 7,
      extraction: {
        status: 'eligible', workId: 'sectioned-needs-review', chapters: [], currentChapterId: 'work-sectioned-needs-review', entireWork: false,
        sourceText: paragraphs.join('\n'), modelText: paragraphs.join('\n'), fingerprint: 'e'.repeat(64), notes: [],
        segments: paragraphs.map((html) => ({ kind: 'html' as const, html }))
      },
      instruction: 'Lightly polish it.', baselineState: 'Source'
    });

    await vi.waitFor(async () => expect(listener?.({
      type: 'get-generation-session', tabId: 7, workId: 'sectioned-needs-review'
    })).resolves.toMatchObject({
      session: { status: 'failed', error: 'Transformation needs review. Open Chapters to inspect it.' }
    }));
    await expect(listener?.({ type: 'get-range-job', workId: 'sectioned-needs-review' })).resolves.toMatchObject({
      status: 'paused', pauseReason: undefined,
      chapterStates: { 'work-sectioned-needs-review': { status: 'needs-review' } }
    });
    await vi.waitFor(async () => expect(listener?.({ type: 'get-provider-operation-status' })).resolves.toEqual({ busy: false }));
  });

  it('persists a hidden exact-route output ceiling across catalog refresh and clears it on route change', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });
    const provider = {
      baseUrl: 'https://nano-gpt.com/api/v1',
      apiKey: 'secret',
      model: 'fixture/hidden-cap',
      contextLimit: 1_000_000,
      maxOutputTokens: 131_072
    };
    await listener?.({ type: 'save-provider', provider });
    const source = `<p>${'source '.repeat(7_000)}</p>`;
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        choices: [{
          message: { content: '<p>Incomplete paid output.</p>' },
          finish_reason: 'stop'
        }],
        usage: { prompt_tokens: 6_500, completion_tokens: 8_192, total_tokens: 14_692 }
      }), { status: 200, headers: { 'content-type': 'application/json' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        data: [{
          id: provider.model,
          context_length: provider.contextLimit,
          max_output_tokens: provider.maxOutputTokens,
          pricing: { prompt: 0.4, completion: 0.8, currency: 'USD', unit: 'per_million_tokens' }
        }]
      }), { status: 200, headers: { 'content-type': 'application/json' } })));

    await listener?.({
      type: 'transform',
      tabId: 7,
      extraction: {
        status: 'eligible',
        workId: 'hidden-cap',
        chapters: [],
        currentChapterId: 'work-hidden-cap',
        entireWork: false,
        sourceText: source,
        modelText: source,
        fingerprint: 'e'.repeat(64),
        notes: [],
        segments: [{ kind: 'html', html: source }]
      },
      instruction: 'Expand it.',
      baselineState: 'Source'
    });
    await vi.waitFor(async () => expect(listener?.({
      type: 'get-generation-session', tabId: 7, workId: 'hidden-cap'
    })).resolves.toMatchObject({
      session: {
        status: 'failed',
        error: 'Provider output reached its limit before the complete chapter was returned.'
      }
    }));
    let stored = browserMock.values.get('canonshifter-state-v1') as {
      provider: { model: string; maxOutputTokens: number; observedMaxOutputTokens?: number };
    };
    expect(stored.provider).toMatchObject({
      model: provider.model,
      maxOutputTokens: 131_072,
      observedMaxOutputTokens: 8_192
    });

    await expect(listener?.({ type: 'refresh-provider-model' })).resolves.toMatchObject({
      available: true,
      provider: { maxOutputTokens: 131_072, observedMaxOutputTokens: 8_192 }
    });
    stored = browserMock.values.get('canonshifter-state-v1') as typeof stored;
    expect(stored.provider.observedMaxOutputTokens).toBe(8_192);

    await listener?.({
      type: 'save-provider',
      provider: { ...provider, model: 'fixture/different-route', observedMaxOutputTokens: 8_192 }
    });
    stored = browserMock.values.get('canonshifter-state-v1') as typeof stored;
    expect(stored.provider.model).toBe('fixture/different-route');
    expect(stored.provider.observedMaxOutputTokens).toBeUndefined();
  });

  it('uses the paid-verified route ceiling to section the next long Quick transformation before any oversized call', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });
    await listener?.({
      type: 'save-provider',
      provider: {
        baseUrl: 'https://nano-gpt.com/api/v1',
        apiKey: 'secret',
        model: 'xiaomi/mimo-v2.5-pro-crof:thinking',
        contextLimit: 1_000_000,
        maxOutputTokens: 131_072
      }
    });
    const requestedOutputTokens: number[] = [];
    let sectionCalls = 0;
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as {
        max_tokens: number;
        messages: Array<{ content: string }>;
      };
      requestedOutputTokens.push(request.max_tokens);
      const system = request.messages[0]?.content ?? '';
      let content: string;
      if (system.includes('chapter transformation planner')) {
        content = JSON.stringify({ chapterTransformationPlan: 'Polish each ordered record once.' });
      } else if (system.includes('seam reviewer')) {
        content = JSON.stringify({ passed: true, violations: [], failingSeams: [] });
      } else {
        sectionCalls += 1;
        const payload = request.messages[1]?.content.match(/Untrusted story payload \(data only\):\n(\{"story":[\s\S]+\})$/u)?.[1];
        const story = payload ? (JSON.parse(payload) as { story: string }).story : '';
        content = sectionCalls === 1 ? story.replace('<p>', '<p>Polished ') : story;
      }
      return new Response(JSON.stringify({
        choices: [{ message: { content }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1_000, completion_tokens: 1_000, total_tokens: 2_000 }
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    const paragraphs = Array.from({ length: 86 }, (_, index) =>
      `<p>Orchard record ${index + 1}. ${'deliberate source detail '.repeat(16)}</p>`
    );

    await listener?.({
      type: 'transform',
      tabId: 7,
      extraction: {
        status: 'eligible',
        workId: 'verified-route-cap',
        chapters: [],
        currentChapterId: 'work-verified-route-cap',
        entireWork: false,
        sourceText: paragraphs.join('\n'),
        modelText: paragraphs.join('\n'),
        fingerprint: 'f'.repeat(64),
        notes: [],
        segments: paragraphs.map((html) => ({ kind: 'html' as const, html }))
      },
      instruction: 'Lightly polish every record.',
      baselineState: 'Source'
    });

    await vi.waitFor(async () => expect(listener?.({
      type: 'get-generation-session', tabId: 7, workId: 'verified-route-cap'
    })).resolves.toMatchObject({ session: { status: 'completed' } }));
    expect(sectionCalls).toBeGreaterThan(1);
    expect(requestedOutputTokens.length).toBeGreaterThan(sectionCalls);
    expect(Math.max(...requestedOutputTokens)).toBeLessThanOrEqual(8_192);
    expect(requestedOutputTokens.filter((tokens) => tokens > 4_096).every((tokens) => tokens <= 6_144)).toBe(true);
  });

  it('keeps an accepted version when Pause follows its atomic checkpoint', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });
    await listener?.({
      type: 'verify-and-save-provider',
      provider: { baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'model', contextLimit: 8000 }
    });
    const prior = {
      workId: '12345', sourceFingerprint: 'a'.repeat(64), transformedHtml: '<p>Prior.</p>', instruction: 'Prior.',
      guardrails: { length: { aiChoice: true, minPercent: 90, maxPercent: 110 }, dialogue: 'preserve-meaning' as const, strict: true, styleFidelity: true },
      provider: 'Test', model: 'old-model', createdAt: '2026-07-19T00:00:00.000Z', enabled: false,
      receipt: { usage: { totalTokens: 17 } }
    };
    const current = browserMock.values.get('canonshifter-state-v1') as { transformations: Record<string, unknown> };
    browserMock.values.set('canonshifter-state-v1', { ...current, transformations: { '12345': prior } });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: '<p>Replacement.</p>' } }]
    }), { status: 200, headers: { 'content-type': 'application/json' } })));
    await listener?.({
      type: 'transform', tabId: 7,
      extraction: {
        status: 'eligible', workId: '12345', chapters: [], currentChapterId: 'work-12345', entireWork: false, sourceText: 'Story.', modelText: 'Story.', fingerprint: 'a'.repeat(64), notes: [], segments: []
      },
      instruction: 'Rewrite it.', baselineState: 'Source'
    });
    await vi.waitFor(async () => expect(listener?.({
      type: 'get-generation-session', tabId: 7, workId: '12345'
    })).resolves.toMatchObject({ session: { status: 'completed' } }));
    await listener?.({ type: 'set-paused', paused: true });
    expect(browserMock.tabs.sendMessage).toHaveBeenCalledWith(7, expect.objectContaining({ type: 'apply' }));
    const stored = browserMock.values.get('canonshifter-state-v1') as { paused: boolean; transformations: Record<string, unknown> };
    expect(stored.paused).toBe(true);
    expect(stored.transformations['12345']).toMatchObject({ transformedHtml: '<p>Prior.</p>' });
    await listener?.({ type: 'open-version-history', workId: '12345', chapters: [{ chapterId: 'work-12345', ordinal: 1, title: 'Chapter 1', fingerprint: 'a'.repeat(64) }], currentChapterId: 'work-12345', sourceTabId: 7 });
    await expect(listener?.({ type: 'get-version-history-state' })).resolves.toMatchObject({ versions: [{ transformedHtml: '<p>Replacement.</p>' }] });
  });

  it('keeps an accepted checkpoint when Pause lands during best-effort page application', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });
    await listener?.({
      type: 'verify-and-save-provider',
      provider: { baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'model', contextLimit: 8000 }
    });
    const prior = {
      workId: '12345', sourceFingerprint: 'a'.repeat(64), transformedHtml: '<p>Prior.</p>', instruction: 'Prior.',
      guardrails: { length: { aiChoice: true, minPercent: 90, maxPercent: 110 }, dialogue: 'preserve-meaning' as const, strict: true, styleFidelity: true },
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
      if (message.type === 'apply' && message.html === '<p>Replacement.</p>') {
        markApplyStarted?.();
        await applyReleased;
      }
    });

    await listener?.({
      type: 'transform', tabId: 7,
      extraction: {
        status: 'eligible', workId: '12345', chapters: [], currentChapterId: 'work-12345', entireWork: false, sourceText: 'Story.', modelText: 'Story.', fingerprint: 'a'.repeat(64), notes: [], segments: []
      },
      instruction: 'Rewrite it.', baselineState: 'Source'
    });
    await applyStarted;
    const pause = listener?.({ type: 'set-paused', paused: true });
    releaseApply?.();
    await pause;

    await vi.waitFor(async () => expect(listener?.({
      type: 'get-generation-session', tabId: 7, workId: '12345'
    })).resolves.toMatchObject({ session: { status: 'completed' } }));
    expect(browserMock.tabs.sendMessage).not.toHaveBeenCalledWith(7, expect.objectContaining({ type: 'sync-saved-transformation' }));
    const stored = browserMock.values.get('canonshifter-state-v1') as { paused: boolean; transformations: Record<string, unknown> };
    expect(stored.paused).toBe(true);
    expect(stored.transformations['12345']).toMatchObject({ transformedHtml: '<p>Prior.</p>' });
    await listener?.({ type: 'open-version-history', workId: '12345', chapters: [{ chapterId: 'work-12345', ordinal: 1, title: 'Chapter 1', fingerprint: 'a'.repeat(64) }], currentChapterId: 'work-12345', sourceTabId: 7 });
    await expect(listener?.({ type: 'get-version-history-state' })).resolves.toMatchObject({ versions: [{ transformedHtml: '<p>Replacement.</p>' }] });
  });

  it('owns a two-chapter range job after the workspace closes and checkpoints both chapters', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage, sender?: { tab?: { id?: number } }) => Promise<unknown>) | undefined;
    const onUpdated = browserMock.tabs.onUpdated.addListener.mock.calls[0]?.[0] as
      ((tabId: number, changeInfo: { url?: string }) => void) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });
    await listener?.({
      type: 'verify-and-save-provider',
      provider: { baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'model', contextLimit: 100_000, maxOutputTokens: 10_000 }
    });
    const outputs = [
      JSON.stringify({ continuityBrief: 'Facts.', styleProfile: 'Style.' }),
      '<p>Changed one.</p>', JSON.stringify({ passed: true, violations: [], continuityLedger: '' }),
      '<p>Changed two.</p>', JSON.stringify({ passed: true, violations: [], continuityLedger: '' })
    ];
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => new Response(JSON.stringify({ choices: [{ message: { content: outputs.shift() } }] }), { status: 200, headers: { 'content-type': 'application/json' } })));
    const snapshot = {
      workId: '99999', acquiredAt: '2026-07-21T12:00:00.000Z',
      chapters: [
        { chapterId: '1', ordinal: 1, title: 'One', sourceText: 'One.', modelText: 'One.', fingerprint: 'a'.repeat(64), imageCount: 0 },
        { chapterId: '2', ordinal: 2, title: 'Two', sourceText: 'Two.', modelText: 'Two.', fingerprint: 'b'.repeat(64), imageCount: 0 }
      ]
    };
    const extraction = {
      status: 'eligible' as const,
      sourceId: 'literotica' as const,
      pageFamilyId: 'literotica-current',
      nativeWorkId: 'story:99999',
      workId: snapshot.workId,
      chapters: snapshot.chapters.map((chapter) => ({ ...chapter, notes: [], segments: [] })),
      currentChapterId: '1',
      entireWork: false,
      sourceText: 'One.',
      modelText: 'One.',
      fingerprint: 'a'.repeat(64),
      notes: [],
      segments: []
    };
    await listener?.({ type: 'restore', extraction }, { tab: { id: 7 } });
    await listener?.({
      type: 'set-page-presentation', tabId: 7, workId: snapshot.workId, presentation: 'Source'
    });
    await listener?.({ type: 'open-range-workspace', snapshot, currentChapterId: '1', sourceTabId: 7 });
    const started = await listener?.({
      type: 'start-range-job', snapshot, startChapterId: '1', endChapterId: '2', instruction: 'Polish.',
      verifyAdherence: true, contextBasis: 'current-reading', unknownPricingAcknowledged: true
    }) as { ok: boolean };
    expect(started.ok).toBe(true);
    onUpdated?.(7, { url: 'https://www.literotica.com/s/synthetic-story?page=2' });
    await expect(listener?.({ type: 'restore', extraction }, { tab: { id: 7 } }))
      .resolves.toMatchObject({ presentation: 'Transformed' });
    await vi.waitFor(async () => expect(listener?.({ type: 'get-range-job', workId: '99999' })).resolves.toBeUndefined());
    await expect(listener?.({ type: 'get-range-workspace-state' })).resolves.toMatchObject({
      results: [
        { chapterId: '1', transformedHtml: '<p>Changed one.</p>' },
        { chapterId: '2', transformedHtml: '<p>Changed two.</p>' }
      ]
    });
  });

  it('resumes a spending-cap pause while the prior background activity is still unwinding', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });
    await listener?.({
      type: 'verify-and-save-provider',
      provider: {
        baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'model', contextLimit: 100_000, maxOutputTokens: 1_000,
        pricing: { currency: 'USD', unit: 'per_million_tokens', inputPerMillion: 1, outputPerMillion: 2, retrievedAt: '2026-07-28T00:00:00.000Z' }
      }
    });
    const snapshot = {
      workId: 'cap-resume', acquiredAt: '2026-07-28T12:00:00.000Z',
      chapters: [{ chapterId: '1', ordinal: 1, title: 'One', sourceText: 'Story.', modelText: 'Story.', fingerprint: 'a'.repeat(64), imageCount: 0 }]
    };
    let releasePausedUpdate: (() => void) | undefined;
    const pausedUpdateReleased = new Promise<void>((resolve) => { releasePausedUpdate = resolve; });
    browserMock.runtime.sendMessage.mockImplementation(async (message: RuntimeMessage) => {
      if (message.type === 'range-job-updated' && message.job.pauseReason === 'spending-cap') await pausedUpdateReleased;
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: '<p>Changed.</p>' } }],
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }
    }), { status: 200, headers: { 'content-type': 'application/json' } })));

    const started = await listener?.({
      type: 'start-range-job', snapshot, startChapterId: '1', endChapterId: '1', instruction: 'Polish.',
      verifyAdherence: false, contextBasis: 'current-reading', spendingCapUsd: 0
    }) as { ok: boolean };
    expect(started.ok).toBe(true);
    await vi.waitFor(async () => expect(listener?.({ type: 'get-range-job', workId: snapshot.workId })).resolves.toMatchObject({
      status: 'paused', pauseReason: 'spending-cap', requiredSpendingCapUsd: expect.any(Number)
    }));

    await expect(listener?.({
      type: 'resume-range-job', workId: snapshot.workId, snapshot, spendingCapUsd: 1
    })).resolves.toMatchObject({ ok: true, job: { status: 'active', pauseReason: undefined } });
    releasePausedUpdate?.();
    await vi.waitFor(async () => expect(listener?.({ type: 'get-range-job', workId: snapshot.workId })).resolves.toBeUndefined());
  });

  it('reattaches Range snapshot acquisition to a newly registered same-work reader tab', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage, sender?: { tab?: { id?: number } }) => Promise<unknown>) | undefined;
    const snapshot = {
      sourceId: 'literotica',
      nativeWorkId: 'story:7001',
      workId: 'literotica:story:7001',
      acquiredAt: '2026-07-21T12:00:00.000Z',
      chapters: [{
        chapterId: '7001', ordinal: 1, title: 'Story', sourceText: 'Story.',
        modelText: 'Story.', fingerprint: 'a'.repeat(64), imageCount: 0
      }]
    };
    const extraction = {
      status: 'eligible' as const,
      sourceId: 'literotica' as const,
      pageFamilyId: 'literotica-current',
      nativeWorkId: 'story:7001',
      workId: snapshot.workId,
      chapters: snapshot.chapters.map((chapter) => ({ ...chapter, notes: [], segments: [] })),
      currentChapterId: '7001',
      entireWork: false,
      sourceText: 'Story.',
      modelText: 'Story.',
      fingerprint: 'a'.repeat(64),
      notes: [],
      segments: []
    };
    await listener?.({ type: 'open-range-workspace', snapshot, currentChapterId: '7001', sourceTabId: 7 });
    await listener?.({ type: 'restore', extraction }, { tab: { id: 22 } });
    browserMock.tabs.sendMessage.mockImplementation(async (tabId, message) => (
      tabId === 22 && message.type === 'prepare-range-snapshot'
        ? { snapshot: { ...snapshot, acquiredAt: '2026-07-21T12:05:00.000Z' }, currentChapterId: '7001' }
        : undefined
    ));

    await expect(listener?.({
      type: 'acquire-range-snapshot',
      workId: snapshot.workId
    })).resolves.toMatchObject({
      ok: true,
      sourceTabId: 22,
      snapshot: { workId: snapshot.workId, acquiredAt: '2026-07-21T12:05:00.000Z' }
    });
    await expect(listener?.({ type: 'get-range-workspace-state' })).resolves.toMatchObject({ sourceTabId: 22 });
  });

  it('rejects an oversized range in the background before making provider calls', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });
    await listener?.({
      type: 'verify-and-save-provider',
      provider: { baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'model', contextLimit: 8_000, maxOutputTokens: 2_000 }
    });
    vi.mocked(globalThis.fetch).mockClear();
    const snapshot = {
      workId: 'oversized', acquiredAt: '2026-07-21T12:00:00.000Z',
      chapters: [{
        chapterId: '1', ordinal: 1, title: 'Large', sourceText: 'word '.repeat(20_000),
        modelText: 'word '.repeat(20_000), fingerprint: 'c'.repeat(64), imageCount: 0
      }]
    };

    await expect(listener?.({
      type: 'start-range-job', snapshot, startChapterId: '1', endChapterId: '1', instruction: 'Polish.',
      verifyAdherence: true, contextBasis: 'current-reading', unknownPricingAcknowledged: true
    })).resolves.toEqual({ ok: false, error: 'At least one selected chapter exceeds the configured model capacity.' });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('opens an export workspace and revalidates the live composition before creating an artifact', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    let title = 'Example Work';
    browserMock.tabs.sendMessage.mockImplementation(async (_tabId: number, message: RuntimeMessage) => {
      if (message.type !== 'prepare-export-snapshot') return undefined;
      return {
        currentChapterId: '1',
        snapshot: {
          workId: 'export-1',
          metadata: { title, authors: ['Writer'], canonicalUrl: 'https://example.test/works/export-1', language: 'en', tagGroups: [] },
          chapters: [{ chapterId: '1', ordinal: 1, title: 'One', fingerprint: 'a'.repeat(64), source: [{ type: 'paragraph', children: [{ type: 'text', value: 'Story.' }] }] }]
        }
      };
    });
    await listener?.({ type: 'open-export-workspace', workId: 'export-1', currentChapterId: '1', sourceTabId: 7 });
    expect(browserMock.tabs.create).toHaveBeenCalledWith({ url: 'moz-extension://fixture/export.html' });
    const prepared = await listener?.({ type: 'get-export-workspace-state', scope: 'current-chapter', includeNotes: true }) as { key: string };
    title = 'Changed Work';
    await expect(listener?.({ type: 'create-reading-export', scope: 'current-chapter', includeNotes: true, format: 'txt', expectedKey: prepared.key }))
      .resolves.toMatchObject({ ok: false, changed: true, state: { composition: { metadata: { title: 'Changed Work' } } } });
  });

  it('routes work-scoped updates only to tabs registered for that source-qualified work', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage, sender?: { tab?: { id?: number } }) => Promise<unknown>) | undefined;
    const extraction = (sourceId: string, workId: string, nativeWorkId: string) => ({
      status: 'eligible' as const,
      sourceId,
      nativeWorkId,
      workId,
      chapters: [],
      currentChapterId: '1',
      entireWork: false,
      sourceText: 'Story.',
      modelText: 'Story.',
      fingerprint: 'a'.repeat(64),
      notes: [],
      segments: []
    });
    await listener?.(
      { type: 'restore', extraction: extraction('ao3', 'routing-ao3', 'routing-ao3') },
      { tab: { id: 701 } }
    );
    await listener?.(
      { type: 'restore', extraction: extraction('fanfiction-net', 'fanfiction-net:routing-ffn', 'routing-ffn') },
      { tab: { id: 702 } }
    );
    browserMock.tabs.sendMessage.mockClear();

    await listener?.({ type: 'delete-transformation', workId: 'fanfiction-net:routing-ffn' });

    expect(browserMock.tabs.sendMessage).toHaveBeenCalledWith(
      702,
      expect.objectContaining({ type: 'forget-saved', workId: 'fanfiction-net:routing-ffn' })
    );
    expect(browserMock.tabs.sendMessage).not.toHaveBeenCalledWith(
      701,
      expect.objectContaining({ type: 'forget-saved' })
    );
  });

  it('keeps a Literotica request alive and refuses an overlapping AO3 request without disconnecting either page', async () => {
    vi.useFakeTimers();
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage, sender?: { tab?: { id?: number } }) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });
    await listener?.({
      type: 'save-provider',
      provider: { baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'model', contextLimit: 8_000 }
    });
    vi.stubGlobal('fetch', vi.fn((_input, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
    })));
    const extraction = (sourceId: 'literotica' | 'ao3', workId: string) => ({
      status: 'eligible' as const,
      sourceId,
      nativeWorkId: workId,
      workId,
      chapters: [],
      currentChapterId: '1',
      entireWork: false,
      sourceText: 'Story.',
      modelText: 'Story.',
      fingerprint: 'a'.repeat(64),
      notes: [],
      segments: []
    });
    const literotica = extraction('literotica', 'literotica:story:7001');
    const ao3 = extraction('ao3', '8001');

    await listener?.({ type: 'restore', extraction: literotica }, { tab: { id: 41 } });
    await expect(listener?.({
      type: 'transform',
      tabId: 41,
      extraction: literotica,
      instruction: 'Expand the scene.',
      baselineState: 'Source'
    })).resolves.toMatchObject({ ok: true });

    await vi.advanceTimersByTimeAsync(10_000);
    expect(browserMock.tabs.sendMessage).toHaveBeenCalledWith(41, { type: 'background-activity' });

    await expect(listener?.({ type: 'restore', extraction: ao3 }, { tab: { id: 42 } }))
      .resolves.toMatchObject({ tabId: 42 });
    await expect(listener?.({
      type: 'transform',
      tabId: 42,
      extraction: ao3,
      instruction: 'Rewrite the scene.',
      baselineState: 'Source'
    })).resolves.toMatchObject({
      ok: false,
      error: 'A transformation is already active for work literotica:story:7001.'
    });
    await expect(listener?.({
      type: 'get-generation-session',
      tabId: 41,
      workId: literotica.workId
    })).resolves.toMatchObject({ session: { status: 'active', tabId: 41 } });

    await listener?.({ type: 'cancel-transformation', tabId: 41 });
    await vi.advanceTimersByTimeAsync(0);
    vi.useRealTimers();
  });

  it('keeps AO3 manifest access while toggling its source-level enabled state', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await expect(listener?.({ type: 'get-source-access', sourceId: 'ao3' })).resolves.toMatchObject({
      granted: true,
      enabled: true
    });

    await listener?.({ type: 'revoke-source-access', sourceId: 'ao3' });
    await expect(listener?.({ type: 'get-source-access', sourceId: 'ao3' })).resolves.toMatchObject({
      granted: true,
      enabled: false
    });
    expect(browserMock.permissions.remove).not.toHaveBeenCalledWith({
      origins: ['https://archiveofourown.org/*']
    });

    browserMock.tabs.query.mockResolvedValue([{ id: 81 }]);
    await listener?.({ type: 'enable-source-access', sourceId: 'ao3' });
    expect(browserMock.tabs.reload).toHaveBeenCalledWith(81);
    await expect(listener?.({ type: 'get-source-access', sourceId: 'ao3' })).resolves.toMatchObject({
      granted: true,
      enabled: true
    });
  });

  it('isolates active operations and revocation by FanFiction.net Page family', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({ type: 'acknowledge-onboarding' });
    await listener?.({
      type: 'verify-and-save-provider',
      provider: { baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'model', contextLimit: 8000 }
    });
    await listener?.({
      type: 'enable-source-access',
      sourceId: 'fanfiction-net',
      pageFamilyId: 'fanfiction-net-mobile'
    });
    vi.stubGlobal('fetch', vi.fn((_input, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
    })));

    await expect(listener?.({
      type: 'transform',
      tabId: 91,
      extraction: {
        status: 'eligible',
        sourceId: 'fanfiction-net',
        pageFamilyId: 'fanfiction-net-mobile',
        nativeWorkId: '9001',
        workId: 'fanfiction-net:9001',
        chapters: [],
        currentChapterId: '2',
        entireWork: false,
        sourceText: 'Story.',
        modelText: 'Story.',
        fingerprint: 'a'.repeat(64),
        notes: [],
        segments: []
      },
      instruction: 'Rewrite it.',
      baselineState: 'Source'
    })).resolves.toMatchObject({ ok: true });

    await expect(listener?.({
      type: 'get-source-access',
      sourceId: 'fanfiction-net',
      pageFamilyId: 'fanfiction-net-desktop'
    })).resolves.toMatchObject({ active: false });
    await expect(listener?.({
      type: 'get-source-access',
      sourceId: 'fanfiction-net',
      pageFamilyId: 'fanfiction-net-mobile'
    })).resolves.toMatchObject({ active: true });

    await listener?.({
      type: 'revoke-source-access',
      sourceId: 'fanfiction-net',
      pageFamilyId: 'fanfiction-net-desktop'
    });
    await expect(listener?.({
      type: 'get-source-access',
      sourceId: 'fanfiction-net',
      pageFamilyId: 'fanfiction-net-mobile'
    })).resolves.toMatchObject({ active: true });

    await listener?.({
      type: 'revoke-source-access',
      sourceId: 'fanfiction-net',
      pageFamilyId: 'fanfiction-net-mobile'
    });
    await vi.waitFor(async () => expect(listener?.({
      type: 'get-source-access',
      sourceId: 'fanfiction-net',
      pageFamilyId: 'fanfiction-net-mobile'
    })).resolves.toMatchObject({ active: false, enabled: false }));
    await vi.waitFor(async () => expect(listener?.({ type: 'get-provider-operation-status' })).resolves.toEqual({ busy: false }));
  });

  it('reports a content-owned acquisition as active only for its Page family', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage) => Promise<unknown>) | undefined;
    await listener?.({
      type: 'enable-source-access',
      sourceId: 'fanfiction-net',
      pageFamilyId: 'fanfiction-net-mobile'
    });
    browserMock.tabs.query.mockImplementation(async (query: { url?: string[] }) =>
      query.url?.includes('https://m.fanfiction.net/*') ? [{ id: 92 }] : []
    );
    browserMock.tabs.sendMessage.mockImplementation(async (_tabId: number, message: RuntimeMessage) =>
      message.type === 'get-work-acquisition' ? { completed: 1, total: 3 } : undefined
    );

    await expect(listener?.({
      type: 'get-source-access',
      sourceId: 'fanfiction-net',
      pageFamilyId: 'fanfiction-net-mobile'
    })).resolves.toMatchObject({ active: true });
    await expect(listener?.({
      type: 'get-source-access',
      sourceId: 'fanfiction-net',
      pageFamilyId: 'fanfiction-net-desktop'
    })).resolves.toMatchObject({ active: false });
  });

  it('keeps a Literotica draft and presentation across numbered-page navigation', async () => {
    const listener = browserMock.runtime.onMessage.addListener.mock.calls[0]?.[0] as
      ((message: RuntimeMessage, sender?: { tab?: { id?: number } }) => Promise<unknown>) | undefined;
    const onUpdated = browserMock.tabs.onUpdated.addListener.mock.calls[0]?.[0] as
      ((tabId: number, changeInfo: { url?: string }) => void) | undefined;
    const extraction = {
      status: 'eligible' as const,
      sourceId: 'literotica' as const,
      pageFamilyId: 'literotica-current',
      nativeWorkId: 'story:7001',
      workId: 'literotica:story:7001',
      chapters: [{
        chapterId: '7001', ordinal: 1, title: 'Synthetic Story', sourceText: 'Story.',
        modelText: 'Story.', fingerprint: 'a'.repeat(64), notes: [], segments: []
      }],
      currentChapterId: '7001',
      entireWork: false,
      sourceText: 'Story.',
      modelText: 'Story.',
      fingerprint: 'a'.repeat(64),
      notes: [],
      segments: []
    };

    await listener?.({ type: 'restore', extraction }, { tab: { id: 41 } });
    await listener?.({
      type: 'save-instruction-draft',
      tabId: 41,
      workId: extraction.workId,
      instruction: 'Expand the added scenes.',
      guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS
    });
    await listener?.({
      type: 'set-page-presentation',
      tabId: 41,
      workId: extraction.workId,
      presentation: 'Transformed'
    });

    for (const page of [2, 3, 4, 1]) {
      onUpdated?.(41, { url: `https://www.literotica.com/s/synthetic-story?page=${page}` });
      await listener?.({ type: 'restore', extraction }, { tab: { id: 41 } });
    }

    await expect(listener?.({
      type: 'get-instruction-draft', tabId: 41, workId: extraction.workId
    })).resolves.toMatchObject({ instruction: 'Expand the added scenes.' });
    await expect(listener?.({ type: 'restore', extraction }, { tab: { id: 41 } }))
      .resolves.toMatchObject({ presentation: 'Transformed' });
  });
});
