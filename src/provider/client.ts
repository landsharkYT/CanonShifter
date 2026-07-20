import type { ProviderSettings } from '../retention/service';
import type { ChatMessage } from '../transformation/service';

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

interface ChatResponse {
  choices?: Array<{ message?: { content?: string } }>;
  usage?: { total_tokens?: number };
  error?: { message?: string };
}

export interface ProviderModel {
  id: string;
  name: string;
  contextLimit?: number;
  inputPricePerMillion?: number;
  outputPricePerMillion?: number;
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

  async transform(messages: ChatMessage[], maxOutputTokens: number, signal?: AbortSignal): Promise<{
    html: string;
    usage: { totalTokens?: number };
  }> {
    const response = await this.request(messages, maxOutputTokens, signal);
    const html = response.choices?.[0]?.message?.content;
    if (!html || typeof html !== 'string') throw new Error('Provider returned no text output');
    return { html, usage: { totalTokens: response.usage?.total_tokens } };
  }

  async listModels(): Promise<ProviderModel[]> {
    const response = await this.fetcher(`${this.config.baseUrl.replace(/\/+$/u, '')}/models?detailed=true`, {
      redirect: 'error',
      headers: { authorization: `Bearer ${this.config.apiKey}` }
    });
    const payload = await response.json() as { data?: Array<{ id?: string; name?: string; context_length?: number; pricing?: { prompt?: number; completion?: number } }> };
    if (!response.ok) throw new Error('Unable to load provider models.');
    return (payload.data ?? [])
      .filter((model): model is Required<Pick<ProviderModel, 'id'>> & { name?: string; context_length?: number; pricing?: { prompt?: number; completion?: number } } => Boolean(model.id))
      .map((model) => ({
        id: model.id,
        name: model.name ?? model.id,
        contextLimit: model.context_length,
        inputPricePerMillion: model.pricing?.prompt,
        outputPricePerMillion: model.pricing?.completion
      }));
  }

  private async request(messages: ChatMessage[], maxTokens: number, signal?: AbortSignal): Promise<ChatResponse> {
    const response = await this.fetcher(this.endpoint, {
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
        stream: false,
        tools: []
      })
    });
    const payload = await response.json() as ChatResponse;
    if (!response.ok) throw new Error(payload.error?.message ?? `Provider request failed (${response.status})`);
    return payload;
  }
}

export function isLoopbackEndpoint(baseUrl: string): boolean {
  const url = new URL(baseUrl);
  return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

export function isSecureProviderEndpoint(baseUrl: string): boolean {
  const url = new URL(baseUrl);
  return url.protocol === 'https:' || isLoopbackEndpoint(baseUrl);
}

export function providerOriginPattern(baseUrl: string): string {
  const url = new URL(baseUrl);
  return `${url.protocol}//${url.hostname}/*`;
}
