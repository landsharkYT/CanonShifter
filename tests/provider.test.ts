import { describe, expect, it, vi } from 'vitest';
import { OpenAiCompatibleProvider, providerOriginPattern } from '../src/provider/client';

describe('OpenAI-compatible provider', () => {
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
});
