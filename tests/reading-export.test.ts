import { describe, expect, it, vi } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import {
  composeReadingExport,
  exportDocumentFromHtml,
  exportFilename,
  hydrateExportImages,
  readingExportEpub,
  readingExportHtml,
  readingExportMarkdown,
  readingExportText,
  type ExportSnapshot
} from '../src/export/reading';
import { DEFAULT_TRANSFORMATION_GUARDRAILS } from '../src/transformation/service';

const snapshot: ExportSnapshot = {
  workId: '12345',
  metadata: {
    title: 'Maid / to Order', authors: ['Example Author'], canonicalUrl: 'https://archiveofourown.org/works/12345', language: 'en',
    tagGroups: [{ label: 'Relationships', values: ['John/Jane'] }],
    summary: [{ type: 'paragraph', children: [{ type: 'text', value: 'A summary.' }] }],
    workNotes: [{ type: 'paragraph', children: [{ type: 'text', value: 'Work note.' }] }]
  },
  chapters: [
    {
      chapterId: '1', ordinal: 1, title: 'One', fingerprint: 'a'.repeat(64),
      source: [{ type: 'paragraph', children: [{ type: 'text', value: 'Published source.' }] }],
      beginningNotes: [{ type: 'paragraph', children: [{ type: 'text', value: 'Beginning note.' }] }]
    },
    {
      chapterId: '2', ordinal: 2, title: 'Two', fingerprint: 'b'.repeat(64),
      source: [{ type: 'paragraph', children: [{ type: 'text', value: 'Second source.' }] }, { type: 'image', src: 'https://cdn.example/map.png', alt: 'Map' }],
      endNotes: [{ type: 'paragraph', children: [{ type: 'text', value: 'End note.' }] }]
    }
  ]
};

const version = {
  workId: '12345', chapterId: '2', sourceFingerprint: 'b'.repeat(64), transformedHtml: '<p>Selected <strong>version</strong>.</p>[[IMAGE:0]]',
  instruction: 'Polish.', guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS, provider: 'NanoGPT', model: 'mimo', createdAt: '2026-07-22T12:00:00.000Z',
  rangeJobId: 'job', adherence: 'passed' as const, versionId: 'v2', versionNumber: 2
};

describe('Reading export', () => {
  it('normalizes untrusted markup into the supported document tree', () => {
    const nodes = exportDocumentFromHtml('<p onclick="steal()">Safe <a href="javascript:steal()">link text</a><script>bad()</script></p><iframe src="https://bad.test"></iframe>');
    const safe = { ...composeReadingExport(snapshot, [], [], { scope: 'current-chapter', currentChapterId: '1', includeNotes: false }), chapters: [{ ...snapshot.chapters[0]!, selection: 'Source' as const, content: nodes }] };
    const html = readingExportHtml(safe);
    expect(html).toContain('<p>Safe link text</p>');
    expect(html).not.toMatch(/onclick|javascript:|script|iframe/iu);
  });

  it('composes current selections independently for Current chapter or Entire work', () => {
    const selections = [{ workId: '12345', chapterId: '2', versionId: 'v2' }];
    const entire = composeReadingExport(snapshot, [version], selections, { scope: 'entire-work', currentChapterId: '2', includeNotes: true });
    expect(entire.chapters.map(({ selection }) => selection)).toEqual(['Source', 'V2']);
    expect(entire.chapters[1]?.content).toContainEqual({ type: 'image', src: 'https://cdn.example/map.png', alt: 'Map' });
    expect(entire.metadata.workNotes).toBeDefined();

    const current = composeReadingExport(snapshot, [version], selections, { scope: 'current-chapter', currentChapterId: '2', includeNotes: false });
    expect(current.chapters.map(({ chapterId }) => chapterId)).toEqual(['2']);
    expect(current.metadata.workNotes).toBeUndefined();
    expect(current.chapters[0]?.endNotes).toBeUndefined();
  });

  it('falls a stale selected version back to Source', () => {
    const stale = { ...version, sourceFingerprint: 'c'.repeat(64) };
    const result = composeReadingExport(snapshot, [stale], [{ workId: '12345', chapterId: '2', versionId: 'v2' }], {
      scope: 'entire-work', currentChapterId: '2', includeNotes: true
    });
    expect(result.chapters[1]).toMatchObject({ selection: 'Source', content: snapshot.chapters[1]?.source });
  });

  it('renders equivalent preamble, chapter order, notes, formatting, and images', () => {
    const composition = composeReadingExport(snapshot, [version], [{ workId: '12345', chapterId: '2', versionId: 'v2' }], {
      scope: 'entire-work', currentChapterId: '2', includeNotes: true
    });
    const markdown = readingExportMarkdown(composition);
    const text = readingExportText(composition);
    const html = readingExportHtml(composition);

    expect(markdown).toContain('# Maid / to Order');
    expect(markdown).toContain('**Author:** Example Author');
    expect(markdown).toContain('## 1. One');
    expect(markdown).toContain('Selected **version**.');
    expect(markdown).toContain('![Map](https://cdn.example/map.png)');
    expect(text).toContain('AUTHOR: Example Author');
    expect(text).toContain('[Image: Map]');
    expect(text).not.toContain('**');
    expect(html).toContain('class="chapter page-break"');
    expect(html).toContain('<strong>version</strong>');
    expect(html).not.toContain('provider');
  });

  it('packages valid EPUB 3 metadata, preamble, navigation, chapters, and embedded images', async () => {
    const composition = composeReadingExport(snapshot, [version], [{ workId: '12345', chapterId: '2', versionId: 'v2' }], {
      scope: 'entire-work', currentChapterId: '2', includeNotes: true
    });
    const hydrated = await hydrateExportImages(composition, vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), {
      status: 200, headers: { 'content-type': 'image/png' }
    })));
    const files = unzipSync(readingExportEpub(hydrated.composition));
    expect(strFromU8(files.mimetype!)).toBe('application/epub+zip');
    expect(strFromU8(files['OEBPS/content.opf']!)).toContain('<dc:creator>Example Author</dc:creator>');
    expect(strFromU8(files['OEBPS/content.opf']!)).toContain('<dc:language>en</dc:language>');
    expect(strFromU8(files['OEBPS/nav.xhtml']!)).toContain('About this work');
    expect(strFromU8(files['OEBPS/chapter-2.xhtml']!)).toContain('images/image-1.png');
    expect(files['OEBPS/images/image-1.png']).toEqual(new Uint8Array([1, 2, 3]));
  });

  it('degrades failed image retrieval without failing the artifact', async () => {
    const composition = composeReadingExport(snapshot, [version], [{ workId: '12345', chapterId: '2', versionId: 'v2' }], {
      scope: 'current-chapter', currentChapterId: '2', includeNotes: true
    });
    const result = await hydrateExportImages(composition, vi.fn().mockRejectedValue(new Error('denied')));
    expect(result.warnings).toEqual(['1 story image could not be embedded and will use its alt-text marker.']);
    expect(readingExportHtml(result.composition)).toContain('[Image: Map]');
  });

  it('does not fetch non-network image URLs', async () => {
    const unsafe = structuredClone(snapshot);
    unsafe.chapters[1]!.source = [{ type: 'image', src: 'data:image/png;base64,AA==', alt: 'Inline' }];
    const composition = composeReadingExport(unsafe, [], [], { scope: 'current-chapter', currentChapterId: '2', includeNotes: true });
    const fetcher = vi.fn();
    const result = await hydrateExportImages(composition, fetcher);
    expect(fetcher).not.toHaveBeenCalled();
    expect(readingExportText(result.composition)).toContain('[Image: Inline]');
  });

  it('creates deterministic scope-aware filesystem-safe filenames', () => {
    expect(exportFilename(snapshot, 'entire-work', 'epub')).toBe('Maid - to Order.epub');
    expect(exportFilename(snapshot, 'current-chapter', 'txt', '2')).toBe('Maid - to Order - 2 - Two.txt');
    const composition = composeReadingExport(snapshot, [], [], { scope: 'current-chapter', currentChapterId: '2', includeNotes: true });
    expect(readingExportHtml(composition, 'Maid - to Order - 2 - Two')).toContain('<title>Maid - to Order - 2 - Two</title>');
  });
});
