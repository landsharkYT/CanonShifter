import { describe, expect, it, vi } from 'vitest';
import { isNanoGptEndpoint, OpenAiCompatibleProvider, providerOriginPattern } from '../src/provider/client';

describe('OpenAI-compatible provider', () => {
  it('streams fragmented SSE text in order and requests streaming output', async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"<p>Cha"}}]}\n'));
        controller.enqueue(encoder.encode('\ndata: {"choices":[{"delta":{"content":"nged.</p>"}}]}\n\ndata: [DONE]\n\n'));
        controller.close();
      }
    });
    const fetcher = vi.fn().mockResolvedValue(new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    const provider = new OpenAiCompatibleProvider({
      baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'fiction-model', contextLimit: 8000
    }, fetcher);
    const updates: string[] = [];

    await expect(provider.transform([{ role: 'user', content: 'rewrite' }], 100, undefined, (text) => updates.push(text))).resolves.toEqual({
      html: '<p>Changed.</p>', usage: { totalTokens: undefined }
    });
    expect(updates).toEqual(['<p>Cha', '<p>Changed.</p>']);
    expect(JSON.parse(fetcher.mock.calls[0]?.[1]?.body as string).stream).toBe(true);
  });

  it('requests and retains detailed usage for NanoGPT streaming only', async () => {
    const response = 'data: {"choices":[{"delta":{"content":"<p>Done.</p>"}}]}\n\ndata: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":8,"total_tokens":20,"prompt_tokens_details":{"cached_tokens":3},"completion_tokens_details":{"reasoning_tokens":2}}}\n\ndata: [DONE]\n\n';
    const fetcher = vi.fn().mockResolvedValue(new Response(response, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    const provider = new OpenAiCompatibleProvider({
      baseUrl: 'https://nano-gpt.com/api/v1', apiKey: 'secret', model: 'fiction-model', contextLimit: 8000, providerName: 'NanoGPT'
    }, fetcher);

    await expect(provider.transform([{ role: 'user', content: 'rewrite' }], 100)).resolves.toEqual({
      html: '<p>Done.</p>',
      usage: { promptTokens: 12, completionTokens: 8, totalTokens: 20, cachedTokens: 3, reasoningTokens: 2 }
    });
    expect(JSON.parse(fetcher.mock.calls[0]?.[1]?.body as string).stream_options).toEqual({ include_usage: true });
  });

  it('uses the published MiMo sampling profile and disables reasoning on a standard NanoGPT route', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: '<p>Done.</p>' } }]
    }), { status: 200, headers: { 'content-type': 'application/json' } }));
    const provider = new OpenAiCompatibleProvider({
      baseUrl: 'https://nano-gpt.com/api/v1', apiKey: 'secret', model: 'xiaomi/mimo-v2.5', contextLimit: 1_000_000
    }, fetcher);

    await provider.transform([{ role: 'user', content: 'rewrite' }], 100);

    expect(JSON.parse(fetcher.mock.calls[0]?.[1]?.body as string)).toMatchObject({
      temperature: 1,
      top_p: 0.95,
      reasoning_effort: 'none'
    });
  });

  it('honors an explicitly selected NanoGPT thinking route', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: '<p>Done.</p>' } }]
    }), { status: 200, headers: { 'content-type': 'application/json' } }));
    const provider = new OpenAiCompatibleProvider({
      baseUrl: 'https://nano-gpt.com/api/v1', apiKey: 'secret', model: 'xiaomi/mimo-v2.5:thinking', contextLimit: 1_000_000
    }, fetcher);

    await provider.transform([{ role: 'user', content: 'rewrite' }], 100);

    const request = JSON.parse(fetcher.mock.calls[0]?.[1]?.body as string);
    expect(request).toMatchObject({ temperature: 1, top_p: 0.95 });
    expect(request).not.toHaveProperty('reasoning_effort');
  });

  it('accepts a normal JSON completion when a provider ignores streaming', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: '<p>Fallback.</p>' } }], usage: { total_tokens: 9 }
    }), { status: 200, headers: { 'content-type': 'application/json' } }));
    const provider = new OpenAiCompatibleProvider({
      baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'fiction-model', contextLimit: 8000
    }, fetcher);

    const onText = vi.fn();
    await expect(provider.transform([{ role: 'user', content: 'rewrite' }], 100, undefined, onText)).resolves.toEqual({
      html: '<p>Fallback.</p>', usage: { totalTokens: 9 }
    });
    expect(onText).not.toHaveBeenCalled();
  });

  it('requests JSON object output for structured completion calls', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: '{"passed":true,"violations":[]}' } }]
    }), { status: 200, headers: { 'content-type': 'application/json' } }));
    const provider = new OpenAiCompatibleProvider({
      baseUrl: 'https://nano-gpt.com/api/v1', apiKey: 'secret', model: 'xiaomi/mimo-v2.5:thinking', contextLimit: 1_000_000
    }, fetcher);

    await provider.transform([{ role: 'user', content: 'review' }], 100, undefined, undefined, { responseFormat: 'json_object' });

    expect(JSON.parse(fetcher.mock.calls[0]?.[1]?.body as string).response_format).toEqual({ type: 'json_object' });
  });

  it('reports output-limit completion for JSON and streaming responses', async () => {
    const jsonFetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: '<p>Partial.</p>' }, finish_reason: 'length' }]
    }), { status: 200, headers: { 'content-type': 'application/json' } }));
    const streamFetcher = vi.fn().mockResolvedValue(new Response(
      'data: {"choices":[{"delta":{"content":"<p>Partial.</p>"}}]}\n\ndata: {"choices":[{"finish_reason":"length"}]}\n\ndata: [DONE]\n\n',
      { status: 200, headers: { 'content-type': 'text/event-stream' } }
    ));
    const settings = { baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'fiction-model', contextLimit: 8000 };

    await expect(new OpenAiCompatibleProvider(settings, jsonFetcher).transform([], 100)).resolves.toMatchObject({ finishReason: 'length' });
    await expect(new OpenAiCompatibleProvider(settings, streamFetcher).transform([], 100)).resolves.toMatchObject({ finishReason: 'length' });
  });

  it('fails closed when an event stream ends without its completion marker', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('data: {"choices":[{"delta":{"content":"<p>Partial"}}]}\n\n', {
      status: 200,
      headers: { 'content-type': 'text/event-stream' }
    }));
    const provider = new OpenAiCompatibleProvider({
      baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'fiction-model', contextLimit: 8000
    }, fetcher);

    await expect(provider.transform([{ role: 'user', content: 'rewrite' }], 100)).rejects.toThrow('ended before completion');
  });

  it.each([
    [400, 'Provider refused the request'],
    [401, 'Authentication failed'],
    [429, 'Rate limited']
  ])('surfaces provider failure status %i', async (status, message) => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { message } }), { status }));
    const provider = new OpenAiCompatibleProvider({
      baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'fiction-model', contextLimit: 8000
    }, fetcher);
    await expect(provider.transform([{ role: 'user', content: 'rewrite' }], 100)).rejects.toThrow(message);
  });

  it('cancels a provider request through its abort signal', async () => {
    const fetcher = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    }));
    const provider = new OpenAiCompatibleProvider({
      baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'fiction-model', contextLimit: 8000
    }, fetcher);
    const controller = new AbortController();
    const request = provider.transform([{ role: 'user', content: 'rewrite' }], 100, controller.signal);
    controller.abort();
    await expect(request).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('tests a configured model with a minimal completion and normalizes transformed output', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }], usage: { total_tokens: 2 } }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ message: { content: '<p>Changed.</p>' } }], usage: { total_tokens: 42 } }), { status: 200 }));
    const provider = new OpenAiCompatibleProvider({
      baseUrl: 'https://provider.example/v1',
      apiKey: 'secret',
      model: 'fiction-model',
      contextLimit: 8000
    }, fetcher);

    await expect(provider.testConnection()).resolves.toBeUndefined();
    await expect(provider.transform([{ role: 'user', content: 'rewrite' }], 100)).resolves.toEqual({
      html: '<p>Changed.</p>',
      usage: { totalTokens: 42 }
    });
    expect(fetcher.mock.calls[0]?.[0]).toBe('https://provider.example/v1/chat/completions');
    expect(JSON.parse(fetcher.mock.calls[0]?.[1]?.body as string).max_tokens).toBe(1);
    expect(fetcher.mock.calls[0]?.[1]?.redirect).toBe('error');
  });

  it('rejects redirects when listing models with a credential', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [] }), { status: 200 }));
    const provider = new OpenAiCompatibleProvider({
      baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'fiction-model', contextLimit: 8000
    }, fetcher);

    await expect(provider.listModels()).resolves.toEqual([]);
    expect(fetcher.mock.calls[0]?.[1]?.redirect).toBe('error');
  });

  it('accepts only explicit USD per-million model pricing', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [
      { id: 'priced', context_length: 1000, max_output_tokens: 200, pricing: { prompt: 1, completion: 2, currency: 'USD', unit: 'per_million_tokens' } },
      { id: 'ambiguous', pricing: { prompt: 3, completion: 4 } }
    ] }), { status: 200 }));
    const provider = new OpenAiCompatibleProvider({
      baseUrl: 'https://nano-gpt.com/api/v1', apiKey: 'secret', model: 'priced', contextLimit: 8000, providerName: 'NanoGPT'
    }, fetcher);

    const models = await provider.listModels();
    expect(models[0]).toMatchObject({ id: 'priced', contextLimit: 1000, maxOutputTokens: 200, pricing: { currency: 'USD', unit: 'per_million_tokens', inputPerMillion: 1, outputPerMillion: 2 } });
    expect(models[1]?.pricing).toBeUndefined();
  });

  it('allows a keyless loopback provider but rejects a credential on HTTP loopback', () => {
    expect(() => new OpenAiCompatibleProvider({
      baseUrl: 'http://localhost:11434/v1', apiKey: '', model: 'local-model', contextLimit: 8000
    })).not.toThrow();
    expect(() => new OpenAiCompatibleProvider({
      baseUrl: 'http://localhost:11434/v1', apiKey: 'secret', model: 'local-model', contextLimit: 8000
    })).toThrow('must not include an API key');
  });

  it('uses the browser fetch function without changing its receiver', async () => {
    const fetcher = vi.fn(function(this: unknown) {
      if (this !== globalThis) throw new TypeError("'fetch' called on an object that does not implement interface Window.");
      return Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), { status: 200 }));
    });
    vi.stubGlobal('fetch', fetcher);
    const provider = new OpenAiCompatibleProvider({
      baseUrl: 'https://provider.example/v1', apiKey: 'secret', model: 'fiction-model', contextLimit: 8000
    });

    await expect(provider.testConnection()).resolves.toBeUndefined();
    expect(fetcher).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });

  it('uses Firefox-compatible host permission patterns for providers with ports', () => {
    expect(providerOriginPattern('http://127.0.0.1:11434/v1')).toBe('http://127.0.0.1/*');
    expect(providerOriginPattern('https://provider.example:8443/v1')).toBe('https://provider.example/*');
  });

  it('recognizes NanoGPT only by its exact hostname', () => {
    expect(isNanoGptEndpoint('https://nano-gpt.com/api/v1')).toBe(true);
    expect(isNanoGptEndpoint('https://evilnano-gpt.com/api/v1')).toBe(false);
  });
});
