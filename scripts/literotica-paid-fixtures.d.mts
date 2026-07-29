export interface LiteroticaPaidFixture {
  schemaVersion: 1;
  id: string;
  slug: string;
  title: string;
  author: string;
  summary: string;
  pageCount: number;
  approximateWords: number;
  pages: string[];
  sha256: string;
}

export function buildLiteroticaPaidFixtures(): LiteroticaPaidFixture[];
export function validateLiteroticaPaidFixturePack(value: unknown): LiteroticaPaidFixture[];
export function renderLiteroticaPaidFixture(story: LiteroticaPaidFixture, page: number): string;
export function paidFixtureIndex(stories: LiteroticaPaidFixture[]): string;
