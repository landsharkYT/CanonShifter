import type { ProviderSettings, TokenUsage } from '../retention/service';

export function effectiveMaximumOutputTokens(
  provider: Pick<ProviderSettings, 'baseUrl' | 'model' | 'maxOutputTokens' | 'observedMaxOutputTokens'>
): number | undefined {
  const limits = [
    provider.maxOutputTokens,
    provider.observedMaxOutputTokens,
    verifiedProviderRouteOutputLimit(provider)
  ].filter((value): value is number => value !== undefined);
  return limits.length ? Math.min(...limits) : undefined;
}

export function sameProviderRoute(
  left: Pick<ProviderSettings, 'baseUrl' | 'model'> | undefined,
  right: Pick<ProviderSettings, 'baseUrl' | 'model'> | undefined
): boolean {
  if (!left || !right || left.model !== right.model) return false;
  try {
    return normalizedBaseUrl(left.baseUrl) === normalizedBaseUrl(right.baseUrl);
  } catch {
    return false;
  }
}

export function observedProviderOutputLimit(
  result: { finishReason?: string; usage?: TokenUsage },
  requestedOutputTokens: number
): number | undefined {
  const completionTokens = result.usage?.completionTokens;
  if (completionTokens === undefined || completionTokens >= requestedOutputTokens) return undefined;
  if (result.finishReason === 'length') return completionTokens > 0 ? completionTokens : undefined;
  if (result.finishReason !== 'stop'
    || completionTokens < 4_096
    || !Number.isInteger(Math.log2(completionTokens))) return undefined;
  return completionTokens;
}

function normalizedBaseUrl(value: string): string {
  const url = new URL(value);
  url.hash = '';
  url.search = '';
  url.pathname = url.pathname.replace(/\/+$/u, '');
  return url.toString();
}

function verifiedProviderRouteOutputLimit(
  provider: Pick<ProviderSettings, 'baseUrl' | 'model'>
): number | undefined {
  try {
    if (new URL(provider.baseUrl).hostname.toLowerCase() !== 'nano-gpt.com') return undefined;
  } catch {
    return undefined;
  }
  return /^xiaomi\/mimo-v2\.5-pro-crof(?::thinking)?$/iu.test(provider.model) ? 8_192 : undefined;
}
