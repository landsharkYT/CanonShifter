import { describe, expect, it } from 'vitest';
import { containsPackageMarker, evaluateAudit } from '../scripts/security-policy.mjs';

const audit = (severity: string, id: string) => ({
  vulnerabilities: { dependency: { via: [{ name: 'dependency', severity, url: `https://github.com/advisories/${id}`, source: 1 }] } }
});
const policy = (id: string, expires = '2026-10-18') => ({
  acceptances: [{ id, package: 'dependency', owner: 'owner', accepted: '2026-07-20', expires }]
});

describe('release security policy', () => {
  it('allows a reviewed build-time advisory before its expiry', () => {
    expect(evaluateAudit(audit('high', 'GHSA-aaaa-bbbb-cccc'), policy('GHSA-aaaa-bbbb-cccc'), new Date('2026-07-20')).errors).toEqual([]);
  });

  it('blocks an unknown high-severity advisory', () => {
    expect(evaluateAudit(audit('high', 'GHSA-aaaa-bbbb-cccc'), { acceptances: [] }).errors).toHaveLength(1);
  });

  it('blocks an expired acceptance', () => {
    expect(evaluateAudit(audit('high', 'GHSA-aaaa-bbbb-cccc'), policy('GHSA-aaaa-bbbb-cccc', '2026-07-19'), new Date('2026-07-20')).errors)
      .toContain('GHSA-aaaa-bbbb-cccc acceptance expired on 2026-07-19');
  });

  it('reports an unknown moderate advisory without treating it as an unknown high or critical', () => {
    const result = evaluateAudit(audit('moderate', 'GHSA-aaaa-bbbb-cccc'), { acceptances: [] });
    expect(result.errors).toEqual([]);
    expect(result.warnings).toHaveLength(1);
  });

  it('blocks a reachable runtime advisory regardless of severity', () => {
    const result = evaluateAudit(
      audit('low', 'GHSA-aaaa-bbbb-cccc'),
      { acceptances: [] },
      new Date('2026-07-20'),
      new Set(['dependency'])
    );
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain('runtime dependency');
  });

  it('blocks missing ownership and acceptance windows longer than 90 days', () => {
    const malformed = {
      acceptances: [{ id: 'GHSA-aaaa-bbbb-cccc', package: 'dependency', owner: '', accepted: '2026-01-01', expires: '2026-12-31' }]
    };
    const result = evaluateAudit(audit('high', 'GHSA-aaaa-bbbb-cccc'), malformed, new Date('2026-02-01'));
    expect(result.errors).toEqual(expect.arrayContaining([
      expect.stringContaining('owner is required'),
      expect.stringContaining('90-day maximum')
    ]));
  });

  it('blocks an expired acceptance even after the advisory disappears from the audit', () => {
    const result = evaluateAudit(
      { vulnerabilities: {} },
      policy('GHSA-aaaa-bbbb-cccc', '2026-07-19'),
      new Date('2026-07-20')
    );
    expect(result.errors).toContain('GHSA-aaaa-bbbb-cccc acceptance expired on 2026-07-19');
  });

  it('does not mistake platform randomUUID usage for the uuid package', () => {
    expect(containsPackageMarker('globalThis.crypto.randomUUID()', 'uuid')).toBe(false);
    expect(containsPackageMarker('<dc:identifier>urn:uuid:generated-value</dc:identifier>', 'uuid')).toBe(false);
    expect(containsPackageMarker('require("uuid")', 'uuid')).toBe(true);
    expect(containsPackageMarker('/node_modules/adm-zip/index.js', 'adm-zip')).toBe(true);
  });
});
