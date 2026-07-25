const REQUIRED_SCENARIOS = ['restart-resume', 'targeted-seam-repair', 'smaller-section-retry'];
const REQUIRED_PROFILES = ['1m', '262k', '131k'];
const SCENARIO_PROFILES = { 'restart-resume': '1m', 'targeted-seam-repair': '262k', 'smaller-section-retry': '131k' };
const REQUIRED_PRESETS = [
  'Remove author intrusions', 'Soften selected content', 'Character × Reader adapter', 'Epithet eradicator',
  'Wall of text breaker', 'Tense synchronizer', 'Low-stakes pacing balancer', 'Sensory dilation',
  'Strengthen a tag', 'Add a tag', 'Remove a tag'
];
const TAG_PRESETS = new Set(['Strengthen a tag', 'Add a tag', 'Remove a tag']);

export function evidencePolicyErrors(report) {
  const errors = [];
  if (!report || typeof report !== 'object' || Array.isArray(report)) return ['Evidence report must be an object.'];
  const serialized = JSON.stringify(report);
  if (/https?:\/\//iu.test(serialized)) errors.push('Evidence must not contain a full URL.');
  if (/\b(?:api[_-]?key|credential|authorization|rawResponse|sourceText|transformedText)\b/iu.test(serialized)) {
    errors.push('Evidence contains a prohibited credential, raw response, or story-text field.');
  }
  if (report.status !== 'passed') return errors;
  if (!/^[a-f\d]{40}$/u.test(String(report.testedCommit))) errors.push('A passed report requires the exact tested commit.');
  if (Object.values(report.tools ?? {}).some((version) => !version || version === 'unknown')) errors.push('A passed report requires every pinned tool version.');
  if (report.tools?.node !== '24.18.0' || report.tools?.npm !== '11.16.0') errors.push('A passed report requires Node 24.18.0 and npm 11.16.0.');
  const artifacts = Array.isArray(report.artifacts) ? report.artifacts : [];
  if (artifacts.some((artifact) => /^0{64}$/u.test(artifact?.sha256 ?? ''))) errors.push('A passed report requires real artifact hashes.');
  const hasCandidate = artifacts.some((artifact) => /^\.output\/canonshifter-[a-z\d.-]+-firefox\.zip$/u.test(artifact?.path ?? ''));
  const hasSources = artifacts.some((artifact) => /^\.output\/canonshifter-[a-z\d.-]+-sources\.zip$/u.test(artifact?.path ?? ''));
  const hasLab = artifacts.some((artifact) => /^\.output\/evidence-lab\/canonshifter-[a-z\d.-]+-firefox\.zip$/u.test(artifact?.path ?? ''));
  const hasLabSources = artifacts.some((artifact) => /^\.output\/evidence-lab\/canonshifter-[a-z\d.-]+-sources\.zip$/u.test(artifact?.path ?? ''));
  const hasFixtures = artifacts.some((artifact) => artifact?.path === '.evidence/stories/manifest.json');
  if (!hasCandidate || !hasSources || !hasLab || !hasLabSources || !hasFixtures) errors.push('A passed report requires the publish candidate, paired sources, Evidence Lab, paired Lab sources, and synthetic fixture artifacts.');
  const firefox = Array.isArray(report.firefox) ? report.firefox : [];
  const esr = firefox.find((entry) => entry?.channel === '140-esr' && entry.status === 'passed');
  const stable = firefox.find((entry) => entry?.channel === 'stable' && entry.status === 'passed');
  if (!esr || Number.parseInt(esr.version, 10) !== 140) errors.push('Firefox 140 ESR must pass with a 140.x version.');
  if (!stable || Number.parseInt(stable.version, 10) <= 140) errors.push('Current stable Firefox must pass on a version newer than ESR 140.');
  if (!Array.isArray(report.automated) || !report.automated.length || report.automated.some((check) => check?.status !== 'passed')) {
    errors.push('Every automated release check must pass.');
  }
  const live = report.live ?? {};
  if (!Number.isFinite(live.aggregateChargeUsd) || live.aggregateChargeUsd < 0 || live.aggregateChargeUsd > live.approvedBudgetUsd) {
    errors.push('The aggregate provider charge exceeds the approved budget.');
  }
  const works = live.works ?? [];
  const presetChecks = live.presetChecks ?? [];
  const publicSmoke = live.publicAo3Smoke;
  if (publicSmoke?.outcome !== 'passed' || !(publicSmoke?.chapterCount >= 2)
    || !(publicSmoke?.promptTokens > 0) || !(publicSmoke?.completionTokens > 0) || !(publicSmoke?.chargeUsd > 0)) {
    errors.push('The exact publish candidate requires one paid public AO3 smoke test covering at least two chapters.');
  }
  if (new Set(works.map((check) => check?.workId)).size < 5) errors.push('The live matrix requires five distinct work IDs.');
  for (const check of [...works, ...presetChecks]) {
    if (check?.outcome !== 'passed') errors.push(`Live check for work ${check?.workId ?? 'unknown'} did not pass.`);
    if (!(check?.promptTokens > 0) || !(check?.completionTokens > 0) || !(check?.chargeUsd > 0)) errors.push(`Live check for work ${check?.workId ?? 'unknown'} requires paid receipt totals.`);
  }
  for (const preset of REQUIRED_PRESETS) {
    const matching = presetChecks.filter((check) => check?.preset === preset);
    if (matching.length < 2) errors.push(`${preset} requires two clean checks after its final wording change.`);
    if (new Set(matching.map((check) => check?.workId)).size < 2) errors.push(`${preset} requires two distinct suitable examples.`);
    if (TAG_PRESETS.has(preset) && (!matching.some((check) => check.includeTags) || !matching.some((check) => !check.includeTags))) {
      errors.push(`${preset} requires one check with Tag context and one without it.`);
    }
  }
  const examples = Array.isArray(live.sectionedExamples) ? live.sectionedExamples : [];
  for (const scenario of REQUIRED_SCENARIOS) {
    if (!examples.some((example) => example?.scenario === scenario)) errors.push(`Missing Sectioned-generation scenario: ${scenario}.`);
  }
  for (const profile of REQUIRED_PROFILES) {
    if (!examples.some((example) => example?.contextProfile === profile)) errors.push(`Missing Context profile evidence: ${profile}.`);
  }
  for (const example of examples) {
    if (SCENARIO_PROFILES[example?.scenario] !== example?.contextProfile) errors.push(`${example?.scenario ?? 'Sectioned example'} uses the wrong Context profile.`);
    if (!Number.isInteger(example?.sectionCount) || example.sectionCount < 2) errors.push(`${example?.scenario ?? 'Sectioned example'} did not produce multiple sections.`);
    if (!(example?.promptTokens > 0) || !(example?.completionTokens > 0) || !(example?.chargeUsd > 0)) errors.push(`${example?.scenario ?? 'Sectioned example'} requires paid receipt totals.`);
    if (!(example?.spendingCapUsd > 0) || !example?.spendingCapHeld || example.chargeUsd > example.spendingCapUsd) errors.push(`${example?.scenario ?? 'Sectioned example'} exceeded its spending cap.`);
    if (!example?.recoveryActionObserved || !example?.checkpointRetentionVerified) errors.push(`${example?.scenario ?? 'Sectioned example'} did not verify its recovery action and retained checkpoints.`);
    if (!example?.noOmission || !example?.noDuplication || !example?.imageOrderPreserved || example?.unexpectedCalls) {
      errors.push(`${example?.scenario ?? 'Sectioned example'} failed its content or call-integrity checks.`);
    }
    const phases = example?.callPhases ?? [];
    const generations = phases.filter((phase) => phase === 'section-generation').length;
    if (example?.scenario === 'smaller-section-retry') {
      if (generations <= example.sectionCount || !matchesSmallerSectionRetry(phases)) {
        errors.push('Smaller-section retry requires the ordered failed-generation, replan, retry, and seam-review calls.');
      }
    } else if (!matchesCompletedSectionSequence(phases, example.sectionCount, example?.scenario === 'targeted-seam-repair')) {
      errors.push(`${example?.scenario ?? 'Sectioned example'} has an invalid ordered saved call sequence.`);
    }
  }
  const recordedCharge = [...works, ...presetChecks, ...examples, publicSmoke].reduce((total, check) => total + (check?.chargeUsd ?? 0), 0);
  if (Math.abs(recordedCharge - live.aggregateChargeUsd) > .000001) errors.push('The aggregate provider charge does not equal the recorded paid-run charges.');
  if ((report.acceptedCosmeticDefects ?? []).some((defect) => !defect?.nonMisleading || !defect?.workaround)) errors.push('Every cosmetic defect requires a workaround and non-misleading determination.');
  return [...new Set(errors)];
}

function matchesCompletedSectionSequence(phases, sectionCount, repaired) {
  let index = consume(phases, 0, 'chapter-planning');
  if (index === 0) return false;
  const generationEnd = consume(phases, index, 'section-generation');
  if (generationEnd - index !== sectionCount) return false;
  const tail = repaired ? ['seam-review', 'seam-repair', 'seam-review'] : ['seam-review'];
  return phases.slice(generationEnd).join(',') === tail.join(',');
}

function matchesSmallerSectionRetry(phases) {
  let index = consume(phases, 0, 'chapter-planning');
  if (index === 0) return false;
  const firstGenerationEnd = consume(phases, index, 'section-generation');
  if (firstGenerationEnd === index) return false;
  index = consume(phases, firstGenerationEnd, 'chapter-planning');
  if (index === firstGenerationEnd) return false;
  const secondGenerationEnd = consume(phases, index, 'section-generation');
  return secondGenerationEnd > index && phases.length === secondGenerationEnd + 1 && phases.at(-1) === 'seam-review';
}

function consume(phases, start, phase) {
  let index = start;
  while (phases[index] === phase) index += 1;
  return index;
}

export const releaseEvidenceRequirements = { scenarios: REQUIRED_SCENARIOS, contextProfiles: REQUIRED_PROFILES };
