const BLOCKING_SEVERITIES = new Set(['high', 'critical']);

export function advisoryId(advisory) {
  const match = advisory.url?.match(/GHSA-[\w-]+/u);
  return match?.[0] ?? null;
}

export function evaluateAudit(audit, policy, now = new Date(), runtimePackages = new Set()) {
  const accepted = new Map(policy.acceptances.map((entry) => [entry.id, entry]));
  const findings = uniqueAdvisories(audit);
  const errors = [];
  const warnings = [];

  for (const exception of policy.acceptances) {
    const acceptedAt = Date.parse(`${exception.accepted}T00:00:00.000Z`);
    const expiresAt = Date.parse(`${exception.expires}T00:00:00.000Z`);
    if (!exception.owner?.trim()) errors.push(`${exception.id}: acceptance owner is required`);
    if (!Number.isFinite(acceptedAt) || !Number.isFinite(expiresAt) || expiresAt < acceptedAt) {
      errors.push(`${exception.id}: acceptance dates are invalid`);
    } else if (expiresAt - acceptedAt > 90 * 24 * 60 * 60 * 1000) {
      errors.push(`${exception.id}: acceptance exceeds the 90-day maximum`);
    }
    if (Number.isFinite(expiresAt) && new Date(`${exception.expires}T23:59:59.999Z`) < now) {
      errors.push(`${exception.id} acceptance expired on ${exception.expires}`);
    }
  }

  for (const finding of findings) {
    const id = advisoryId(finding);
    const exception = id ? accepted.get(id) : undefined;
    if (runtimePackages.has(finding.name)) {
      errors.push(`${id ?? finding.name ?? 'unknown advisory'} is reachable through shipped runtime dependency ${finding.name}`);
    } else if (!exception && BLOCKING_SEVERITIES.has(finding.severity)) {
      errors.push(`${id ?? finding.name ?? 'unknown advisory'} is an unaccepted ${finding.severity} vulnerability`);
    } else if (!exception) {
      warnings.push(`${id ?? finding.name ?? 'unknown advisory'} is an unaccepted ${finding.severity} vulnerability`);
    }
  }

  return { findings, errors, warnings };
}

export function containsPackageMarker(text, packageName) {
  if (packageName.toLowerCase() === 'uuid') {
    return /(?:node_modules\/uuid(?:\/|$)|require\(["']uuid["']\)|from\s+["']uuid["'])/u.test(text.toLowerCase());
  }
  const escaped = packageName.toLowerCase().replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return new RegExp(`(^|[^a-z0-9_-])${escaped}($|[^a-z0-9_-])`, 'u').test(text.toLowerCase());
}

function uniqueAdvisories(audit) {
  const unique = new Map();
  for (const vulnerability of Object.values(audit.vulnerabilities ?? {})) {
    for (const via of vulnerability.via ?? []) {
      if (typeof via !== 'object' || via === null) continue;
      const id = advisoryId(via) ?? `${via.name}:${via.source}`;
      unique.set(id, via);
    }
  }
  return [...unique.values()];
}
