export interface AuditFinding {
  name?: string;
  severity: string;
  source?: number;
  url?: string;
}

export interface VulnerabilityAcceptance {
  id: string;
  package: string;
  owner: string;
  accepted: string;
  expires: string;
}

export function advisoryId(advisory: AuditFinding): string | null;
export function containsPackageMarker(text: string, packageName: string): boolean;
export function evaluateAudit(
  audit: { vulnerabilities?: Record<string, { via?: Array<AuditFinding | string> }> },
  policy: { acceptances: VulnerabilityAcceptance[] },
  now?: Date,
  runtimePackages?: Set<string>
): { findings: AuditFinding[]; errors: string[]; warnings: string[] };
