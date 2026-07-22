export const CONTEXT_PROFILES = {
  '1m': 1_000_000,
  '262k': 262_144,
  '131k': 131_072
} as const;

export type ContextProfile = keyof typeof CONTEXT_PROFILES;

export function normalizeContextProfile(value: unknown): ContextProfile {
  return typeof value === 'string' && value in CONTEXT_PROFILES ? value as ContextProfile : '1m';
}

export function effectiveContextCapacity(profile: ContextProfile | undefined, providerLimit: number): number {
  return Math.min(CONTEXT_PROFILES[normalizeContextProfile(profile)], providerLimit);
}
