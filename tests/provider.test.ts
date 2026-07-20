import { describe, expect, it, vi } from 'vitest';
import { OpenAiCompatibleProvider } from '../src/provider/client';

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
  });
});
