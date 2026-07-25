import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { evidencePolicyErrors } from '../scripts/release-evidence-policy.mjs';
import { validateEvidenceReport } from '../scripts/release-evidence.mjs';

function report() {
  const presets = [
    'Remove author intrusions', 'Soften selected content', 'Character × Reader adapter', 'Epithet eradicator',
    'Wall of text breaker', 'Tense synchronizer', 'Low-stakes pacing balancer', 'Sensory dilation',
    'Strengthen a tag', 'Add a tag', 'Remove a tag'
  ];
  return {
    status: 'passed',
    testedCommit: 'a'.repeat(40),
    tools: { node: '24.18.0', npm: '11.16.0', typescript: '5.8.3', wxt: '0.20.27', webExt: '10.5.0' },
    artifacts: [
      { path: '.output/canonshifter-0.1.0-firefox.zip', sha256: 'b'.repeat(64) },
      { path: '.output/canonshifter-0.1.0-sources.zip', sha256: 'c'.repeat(64) },
      { path: '.output/evidence-lab/canonshifter-0.1.0-firefox.zip', sha256: 'd'.repeat(64) },
      { path: '.output/evidence-lab/canonshifter-0.1.0-sources.zip', sha256: 'f'.repeat(64) },
      { path: '.evidence/stories/manifest.json', sha256: 'e'.repeat(64) }
    ],
    firefox: [
      { channel: '140-esr', version: '140.0.4esr', status: 'passed' },
      { channel: 'stable', version: '147.0', status: 'passed' }
    ],
    automated: [{ name: 'full verification', status: 'passed' }],
    live: {
      approvedBudgetUsd: 10,
      aggregateChargeUsd: 3.4,
      publicAo3Smoke: { workId: '999', chapterCount: 2, outcome: 'passed', promptTokens: 100, completionTokens: 50, chargeUsd: .1 },
      works: Array.from({ length: 5 }, (_, index) => ({ workId: String(index + 1), outcome: 'passed', promptTokens: 100, completionTokens: 50, chargeUsd: .1 })),
      presetChecks: presets.flatMap((preset) => [false, true].map((includeTags, index) => ({ workId: String(index + 1), preset, includeTags, outcome: 'passed', promptTokens: 100, completionTokens: 50, chargeUsd: .1 }))),
      sectionedExamples: ['restart-resume', 'targeted-seam-repair', 'smaller-section-retry'].map((scenario, index) => ({
        workId: String(index + 1), scenario, contextProfile: (['1m', '262k', '131k'] as const)[index], sectionCount: 3,
        callPhases: scenario === 'targeted-seam-repair'
          ? ['chapter-planning', 'section-generation', 'section-generation', 'section-generation', 'seam-review', 'seam-repair', 'seam-review']
          : scenario === 'smaller-section-retry'
            ? ['chapter-planning', 'section-generation', 'section-generation', 'chapter-planning', 'section-generation', 'section-generation', 'seam-review']
          : ['chapter-planning', 'section-generation', 'section-generation', 'section-generation', 'seam-review'],
        promptTokens: 100, completionTokens: 50, chargeUsd: .2, spendingCapUsd: 1, spendingCapHeld: true,
        recoveryActionObserved: true, checkpointRetentionVerified: true, noOmission: true, noDuplication: true,
        imageOrderPreserved: true, unexpectedCalls: false
      }))
    },
    acceptedCosmeticDefects: []
  };
}

describe('release evidence policy', () => {
  it('keeps the checked-in draft valid against the machine-readable schema', async () => {
    const [template, schema] = await Promise.all([
      readFile('docs/verification/hardening-report.template.json', 'utf8').then(JSON.parse),
      readFile('docs/verification/hardening-report.schema.json', 'utf8').then(JSON.parse)
    ]);
    expect(validateEvidenceReport(template, schema)).toEqual([]);
  });

  it('accepts a complete credential-free Sectioned-generation matrix', () => {
    expect(evidencePolicyErrors(report())).toEqual([]);
  });

  it('accepts multiple bounded chapter-planning calls for oversized chapters', () => {
    const value = report();
    value.live.sectionedExamples[0]!.callPhases.unshift('chapter-planning');
    value.live.sectionedExamples[1]!.callPhases.unshift('chapter-planning');
    value.live.sectionedExamples[2]!.callPhases.unshift('chapter-planning');
    value.live.sectionedExamples[2]!.callPhases.splice(5, 0, 'chapter-planning');
    expect(evidencePolicyErrors(value)).toEqual([]);
  });

  it('requires all three Sectioned-generation scenarios and context profiles', () => {
    const value = report();
    value.live.sectionedExamples = value.live.sectionedExamples.slice(0, 2);
    expect(evidencePolicyErrors(value)).toEqual(expect.arrayContaining([
      expect.stringContaining('smaller-section-retry'),
      expect.stringContaining('131k')
    ]));
  });

  it('requires the scenario/profile pairing and targeted repair call sequence', () => {
    const value = report();
    value.live.sectionedExamples[0]!.contextProfile = '262k';
    value.live.sectionedExamples[1]!.callPhases = ['chapter-planning', 'section-generation', 'section-generation', 'section-generation', 'seam-review'];
    expect(evidencePolicyErrors(value)).toEqual(expect.arrayContaining([
      expect.stringContaining('wrong Context profile'),
      expect.stringContaining('invalid ordered saved call sequence')
    ]));
  });

  it('blocks passed reports with failures, cap overruns, or sensitive-looking values', () => {
    const value = report();
    value.live.sectionedExamples[0]!.spendingCapHeld = false;
    value.live.aggregateChargeUsd = 11;
    (value as Record<string, unknown>).notes = 'https://archiveofourown.org/works/123 with story prose';
    expect(evidencePolicyErrors(value)).toEqual(expect.arrayContaining([
      expect.stringContaining('aggregate provider charge'),
      expect.stringContaining('spending cap'),
      expect.stringContaining('full URL')
    ]));
  });
});
