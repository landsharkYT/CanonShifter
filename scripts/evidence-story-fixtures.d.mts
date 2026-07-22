export interface EvidenceStoryFixture {
  schemaVersion: 1;
  id: string;
  fixtureKey: string;
  profile?: '1m' | '262k' | '131k';
  title: string;
  author: string;
  criteria: string[];
  tags: string[];
  tagGroups?: Array<{ label: string; values: string[] }>;
  summary: string;
  notes?: string;
  exercises: Record<string, unknown>;
  chapters: Array<{ id: string; title: string; notesBefore?: string; notesAfter?: string; blocks: Array<{ type: 'html'; html: string } | { type: 'image'; asset: string; alt: string }> }>;
  approximateWords: number;
  sha256: string;
}

export function buildEvidenceStoryFixtures(options?: { largeWordTargets?: Partial<Record<'1m' | '262k' | '131k', number>> }): EvidenceStoryFixture[];
export function fixtureManifest(fixtures: EvidenceStoryFixture[]): Record<string, unknown>;
export function fixtureAssets(): Record<string, string>;
export function serializeFixtureFile(fixture: EvidenceStoryFixture): string;
export function renderFixturePage(fixture: EvidenceStoryFixture): string;
