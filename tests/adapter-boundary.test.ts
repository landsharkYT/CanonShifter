import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const sharedFiles = [
  '../entrypoints/background.ts',
  '../src/adapters/run-content-reader.ts',
  '../src/adapters/reading-renderer.ts',
  '../src/messages.ts',
  '../src/range/service.ts',
  '../src/export/reading.ts',
  '../src/storage/story-data.ts'
];

describe('Source adapter boundary', () => {
  it('keeps source DOM rules and source-module imports out of shared workflow code', async () => {
    for (const path of sharedFiles) {
      const source = await readFile(new URL(path, import.meta.url), 'utf8');
      expect(source, path).not.toMatch(/from\s+['"][^'"]*\/ao3(?:\/|['"])/u);
      expect(source, path).not.toMatch(/#chapters|#storytext|#profile_top|archiveofourown\.org|fanfiction\.net\/s\//u);
    }
  });
});
