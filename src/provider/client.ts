import type { PricingSnapshot, ProviderSettings, TokenUsage } from '../retention/service';
import type { ChatMessage } from '../transformation/service';

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

interface ChatResponse {
  choices?: Array<{ message?: { content?: string }; delta?: { content?: string }; finish_reason?: string | null }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
    completion_tokens_details?: { reasoning_tokens?: number };
  };
  error?: { message?: string };
}

export interface ProviderModel {
  id: string;
  name: string;
  contextLimit?: number;
  inputPricePerMillion?: number;
  outputPricePerMillion?: number;
  maxOutputTokens?: number;
  pricing?: PricingSnapshot;
}

export interface ProviderCompletionOptions {
  responseFormat?: 'json_object';
}

export class OpenAiCompatibleProvider {
  private readonly endpoint: string;

  constructor(
    private readonly config: ProviderSettings,
    private readonly fetcher: FetchLike = (input, init) => globalThis.fetch(input, init)
  ) {
    if (!isSecureProviderEndpoint(config.baseUrl)) throw new Error('Custom providers must use HTTPS, except keyless loopback endpoints.');
    if (isLoopbackEndpoint(config.baseUrl) && config.apiKey) throw new Error('Loopback provider configurations must not include an API key.');
    this.endpoint = `${config.baseUrl.replace(/\/+$/u, '')}/chat/completions`;
  }

  async testConnection(): Promise<void> {
    const response = await this.request([{ role: 'user', content: 'Reply with OK.' }], 1);
    if (typeof response.choices?.[0]?.message?.content !== 'string') throw new Error('Provider returned an incompatible completion response.');
  }

  async transform(messages: ChatMessage[], maxOutputTokens: number, signal?: AbortSignal, onText?: (text: string) => void, options?: ProviderCompletionOptions): Promise<{
    html: string;
    usage: TokenUsage;
    finishReason?: string;
  }> {
    const response = await this.fetcher(this.endpoint, this.requestInit(messages, maxOutputTokens, signal, true, options));
    if (!response.ok) throw await responseError(response);
    if (response.headers.get('content-type')?.toLowerCase().includes('text/event-stream')) {
      return readEventStream(response, onText);
    }
    const payload = await response.json() as ChatResponse;
    const html = payload.choices?.[0]?.message?.content;
    if (!html || typeof html !== 'string') throw new Error('Provider returned no text output');
    const finishReason = payload.choices?.[0]?.finish_reason;
    return { html, usage: normalizeUsage(payload.usage), ...(finishReason ? { finishReason } : {}) };
  }

  async listModels(): Promise<ProviderModel[]> {
    const response = await this.fetcher(`${this.config.baseUrl.replace(/\/+$/u, '')}/models?detailed=true`, {
      redirect: 'error',
      headers: { authorization: `Bearer ${this.config.apiKey}` }
    });
    const payload = await response.json() as { data?: Array<{
      id?: string;
      name?: string;
      context_length?: number;
      max_output_tokens?: number;
      pricing?: { prompt?: number; completion?: number; currency?: string; unit?: string };
    }> };
    if (!response.ok) throw new Error('Unable to load provider models.');
    return (payload.data ?? [])
      .filter((model): model is typeof model & { id: string } => Boolean(model.id))
      .map((model) => {
        const pricing = normalizePricing(model.pricing);
        return {
          id: model.id,
          name: model.name ?? model.id,
          contextLimit: model.context_length,
          maxOutputTokens: model.max_output_tokens,
          inputPricePerMillion: pricing?.inputPerMillion,
          outputPricePerMillion: pricing?.outputPerMillion,
          pricing
        };
      });
  }

  private async request(messages: ChatMessage[], maxTokens: number, signal?: AbortSignal): Promise<ChatResponse> {
    const response = await this.fetcher(this.endpoint, this.requestInit(messages, maxTokens, signal, false));
    const payload = await response.json() as ChatResponse;
    if (!response.ok) throw new Error(payload.error?.message ?? `Provider request failed (${response.status})`);
    return payload;
  }

  private requestInit(messages: ChatMessage[], maxTokens: number, signal: AbortSignal | undefined, stream: boolean, options?: ProviderCompletionOptions): RequestInit {
    return {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.config.apiKey}`
      },
      body: JSON.stringify({
        model: this.config.model,
        messages,
        max_tokens: maxTokens,
        stream,
        tools: [],
        ...(options?.responseFormat ? { response_format: { type: options.responseFormat } } : {}),
        ...generationParameters(this.config),
        ...(isNanoGptEndpoint(this.config.baseUrl) && stream ? { stream_options: { include_usage: true } } : {})
      })
    };
  }
}

function generationParameters(config: ProviderSettings): Record<string, number | string> {
  if (!isNanoGptEndpoint(config.baseUrl) || !/mimo-v2\.5/iu.test(config.model)) return {};
  return {
    temperature: 1,
    top_p: 0.95,
    ...(!/:thinking(?:$|[-:])/iu.test(config.model) ? { reasoning_effort: 'none' } : {})
  };
}

function normalizePricing(value: { prompt?: number; completion?: number; currency?: string; unit?: string } | undefined): PricingSnapshot | undefined {
  if (value?.currency !== 'USD' || value.unit !== 'per_million_tokens') return undefined;
  if (!Number.isFinite(value.prompt) || !Number.isFinite(value.completion) || (value.prompt ?? -1) < 0 || (value.completion ?? -1) < 0) return undefined;
  return {
    currency: 'USD',
    unit: 'per_million_tokens',
    inputPerMillion: value.prompt!,
    outputPerMillion: value.completion!,
    retrievedAt: new Date().toISOString()
  };
}

async function readEventStream(response: Response, onText?: (text: string) => void): Promise<{
  html: string;
  usage: TokenUsage;
  finishReason?: string;
}> {
  if (!response.body) throw new Error('Provider returned an empty stream');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let html = '';
  let usage: TokenUsage = {};
  let finishReason: string | undefined;
  let completed = false;

  const consume = (event: string): void => {
    const data = event.split(/\r?\n/u)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n');
    if (!data) return;
    if (data.trim() === '[DONE]') { completed = true; return; }
    let payload: ChatResponse;
    try { payload = JSON.parse(data) as ChatResponse; } catch { throw new Error('Provider returned a malformed event stream'); }
    if (payload.error?.message) throw new Error(payload.error.message);
    const delta = payload.choices?.[0]?.delta?.content ?? payload.choices?.[0]?.message?.content;
    if (typeof delta === 'string' && delta) {
      html += delta;
      onText?.(html);
    }
    if (payload.usage) usage = normalizeUsage(payload.usage);
    if (payload.choices?.[0]?.finish_reason) finishReason = payload.choices[0].finish_reason;
  };

  while (true) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const events = buffer.split(/\r?\n\r?\n/u);
    buffer = events.pop() ?? '';
    for (const event of events) consume(event);
    if (done) break;
  }
  if (buffer.trim()) consume(buffer);
  if (!completed) throw new Error('Provider stream ended before completion');
  if (!html) throw new Error('Provider returned no text output');
  return { html, usage, ...(finishReason ? { finishReason } : {}) };
}

function normalizeUsage(usage: ChatResponse['usage']): TokenUsage {
  return {
    promptTokens: usage?.prompt_tokens,
    completionTokens: usage?.completion_tokens,
    totalTokens: usage?.total_tokens,
    cachedTokens: usage?.prompt_tokens_details?.cached_tokens,
    reasoningTokens: usage?.completion_tokens_details?.reasoning_tokens
  };
}

async function responseError(response: Response): Promise<Error> {
  const retryAfterMs = parseRetryAfter(response.headers.get('retry-after'));
  try {
    const payload = await response.json() as ChatResponse;
    return Object.assign(new Error(payload.error?.message ?? `Provider request failed (${response.status})`), { status: response.status, retryAfterMs });
  } catch {
    return Object.assign(new Error(`Provider request failed (${response.status})`), { status: response.status, retryAfterMs });
  }
}

function parseRetryAfter(value: string | null): number {
  if (!value) return 0;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const at = Date.parse(value);
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : 0;
}

export function isLoopbackEndpoint(baseUrl: string): boolean {
  const url = new URL(baseUrl);
  return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

export function isSecureProviderEndpoint(baseUrl: string): boolean {
  const url = new URL(baseUrl);
  return url.protocol === 'https:' || isLoopbackEndpoint(baseUrl);
}

export function isNanoGptEndpoint(baseUrl: string): boolean {
  try { return new URL(baseUrl).hostname.toLowerCase() === 'nano-gpt.com'; } catch { return false; }
}

export function providerOriginPattern(baseUrl: string): string {
  const url = new URL(baseUrl);
  return `${url.protocol}//${url.hostname}/*`;
}
