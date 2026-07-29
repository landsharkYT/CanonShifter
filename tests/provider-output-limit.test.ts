import { describe, expect, it } from 'vitest';
import { effectiveMaximumOutputTokens, observedProviderOutputLimit, sameProviderRoute } from '../src/provider/output-limit';

describe('provider output limits', () => {
  it('uses the lower exact-route observation without replacing the catalog limit', () => {
    expect(effectiveMaximumOutputTokens({
      baseUrl: 'https://provider.example/v1',
      model: 'model',
      maxOutputTokens: 131_072,
      observedMaxOutputTokens: 8_192
    })).toBe(8_192);
  });

  it('applies the paid-verified NanoGPT crof route ceiling before another failure', () => {
    for (const model of ['xiaomi/mimo-v2.5-pro-crof', 'xiaomi/mimo-v2.5-pro-crof:thinking']) {
      expect(effectiveMaximumOutputTokens({
        baseUrl: 'https://nano-gpt.com/api/v1',
        model,
        maxOutputTokens: 131_072
      })).toBe(8_192);
    }
    expect(effectiveMaximumOutputTokens({
      baseUrl: 'https://custom.example/v1',
      model: 'xiaomi/mimo-v2.5-pro-crof',
      maxOutputTokens: 131_072
    })).toBe(131_072);
  });

  it('matches only the exact model and normalized provider base URL', () => {
    const route = { baseUrl: 'https://nano-gpt.com/api/v1/', model: 'xiaomi/mimo-v2.5-pro-crof' };
    expect(sameProviderRoute(route, {
      baseUrl: 'https://nano-gpt.com/api/v1',
      model: 'xiaomi/mimo-v2.5-pro-crof'
    })).toBe(true);
    expect(sameProviderRoute(route, { ...route, model: `${route.model}:thinking` })).toBe(false);
    expect(sameProviderRoute(route, { ...route, baseUrl: 'https://other.example/api/v1' })).toBe(false);
  });

  it('learns only explicit or positively inferred route limits', () => {
    expect(observedProviderOutputLimit({
      finishReason: 'length',
      usage: { promptTokens: 10, completionTokens: 3_777 }
    }, 10_000)).toBe(3_777);
    expect(observedProviderOutputLimit({
      finishReason: 'stop',
      usage: { promptTokens: 10, completionTokens: 4_096 }
    }, 10_000)).toBe(4_096);
    for (const finishReason of [undefined, 'content_filter', 'tool_calls']) {
      expect(observedProviderOutputLimit({
        finishReason,
        usage: { promptTokens: 10, completionTokens: 4_096 }
      }, 10_000)).toBeUndefined();
    }
  });
});
