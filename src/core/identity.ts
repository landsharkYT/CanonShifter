const AO3_WORK_PATH = /^\/works\/(\d+)(?:\/|$)/;

export function workIdFromUrl(value: string | URL, allowedHosts = ['archiveofourown.org']): string | null {
  const url = typeof value === 'string' ? new URL(value) : value;
  if (!allowedHosts.includes(url.hostname)) return null;

  return url.pathname.match(AO3_WORK_PATH)?.[1] ?? null;
}

export function normalizeSource(parts: readonly string[]): string {
  return parts
    .map((part) => part.replace(/\s+/gu, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

export async function fingerprintSource(parts: readonly string[]): Promise<string> {
  const bytes = new TextEncoder().encode(normalizeSource(parts));
  const digest = await crypto.subtle.digest('SHA-256', bytes);

  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}
