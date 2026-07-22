export interface ReleaseEvidenceRequirements {
  scenarios: string[];
  contextProfiles: string[];
}

export function evidencePolicyErrors(report: unknown): string[];
export const releaseEvidenceRequirements: ReleaseEvidenceRequirements;
