import { describe, expect, it } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { currentReadingEpub, currentReadingMarkdown } from '../src/export/reading';

describe('current reading export', () => {
  const chapters = [{ title: 'One', sourceText: 'Published source.' }, { title: 'Two', html: '<p>Selected <strong>version</strong>.</p>' }];

  it('exports only the composed current reading to Markdown', () => {
    const markdown = currentReadingMarkdown('Example', chapters);
    expect(markdown).toContain('# Example');
    expect(markdown).toContain('Published source.');
    expect(markdown).toContain('Selected **version**.');
    expect(markdown).not.toContain('provider');
  });

  it('packages the composed current reading as EPUB chapters', () => {
    const files = unzipSync(currentReadingEpub('Example', chapters));
    expect(files.mimetype?.byteLength).toBe(20);
    expect(new TextDecoder().decode(files.mimetype!)).toBe('application/epub+zip');
    expect(strFromU8(files['OEBPS/chapter-2.xhtml']!)).toContain('Selected <strong>version</strong>.');
  });
});
