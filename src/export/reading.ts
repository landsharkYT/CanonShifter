import { strToU8 } from 'fflate';
import { zipStored } from '../backup/archive';
import type { ChapterVersion, ReadingSelection } from '../storage/story-data';
import { withoutLiteroticaPageBreaks } from '../literotica/pagination';

export type ExportScope = 'current-chapter' | 'entire-work';
export type ExportFormat = 'pdf' | 'epub' | 'md' | 'txt';

export type ExportNode =
  | { type: 'text'; value: string }
  | { type: 'paragraph' | 'emphasis' | 'strong' | 'blockquote'; children: ExportNode[] }
  | { type: 'heading'; level: number; children: ExportNode[] }
  | { type: 'lineBreak' | 'thematicBreak' }
  | { type: 'image'; src: string; alt: string; data?: Uint8Array; mediaType?: string; available?: boolean };

export interface ExportMetadata {
  title: string;
  authors: string[];
  canonicalUrl: string;
  language: string;
  tagGroups: Array<{ label: string; values: string[] }>;
  summary?: ExportNode[];
  workNotes?: ExportNode[];
}

export interface ExportChapter {
  chapterId: string;
  ordinal: number;
  title: string;
  fingerprint: string;
  source: ExportNode[];
  beginningNotes?: ExportNode[];
  endNotes?: ExportNode[];
}

export interface ExportSnapshot {
  workId: string;
  metadata: ExportMetadata;
  chapters: ExportChapter[];
}

export interface ExportComposition {
  workId: string;
  scope: ExportScope;
  currentChapterId: string;
  includeNotes: boolean;
  metadata: ExportMetadata;
  chapters: Array<Omit<ExportChapter, 'source'> & { selection: 'Source' | `V${number}`; content: ExportNode[] }>;
}

const DROP_ELEMENTS = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'MATH']);

export function exportDocumentFromElement(element: Element): ExportNode[] {
  return [...element.childNodes].flatMap((node) => exportNode(node));
}

export function exportDocumentFromHtml(html: string, images: Array<{ src: string; alt: string }> = []): ExportNode[] {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  return [...parsed.body.childNodes].flatMap((node) => exportNode(node, images));
}

export function composeReadingExport(
  snapshot: ExportSnapshot,
  versions: readonly ChapterVersion[],
  selections: readonly ReadingSelection[],
  options: { scope: ExportScope; currentChapterId: string; includeNotes: boolean }
): ExportComposition {
  const selectedByChapter = new Map(selections.map((selection) => [selection.chapterId, selection.versionId]));
  const versionById = new Map(versions.map((version) => [version.versionId, version]));
  const sourceChapters = options.scope === 'current-chapter'
    ? snapshot.chapters.filter(({ chapterId }) => chapterId === options.currentChapterId)
    : snapshot.chapters;
  if (!sourceChapters.length) throw new Error('The current chapter is no longer available for export.');
  const chapters = sourceChapters.map((chapter) => {
    const versionId = selectedByChapter.get(chapter.chapterId);
    const version = versionId ? versionById.get(versionId) : undefined;
    const fresh = version?.workId === snapshot.workId && version.chapterId === chapter.chapterId && version.sourceFingerprint === chapter.fingerprint;
    const images = collectImages(chapter.source).map(({ src, alt }) => ({ src, alt }));
    return {
      chapterId: chapter.chapterId,
      ordinal: chapter.ordinal,
      title: chapter.title,
      fingerprint: chapter.fingerprint,
      selection: fresh ? `V${version.versionNumber}` as const : 'Source' as const,
      content: fresh
        ? exportDocumentFromHtml(snapshot.workId.startsWith('literotica:')
          ? withoutLiteroticaPageBreaks(version.transformedHtml)
          : version.transformedHtml, images)
        : cloneNodes(chapter.source),
      ...(options.includeNotes && chapter.beginningNotes?.length ? { beginningNotes: cloneNodes(chapter.beginningNotes) } : {}),
      ...(options.includeNotes && chapter.endNotes?.length ? { endNotes: cloneNodes(chapter.endNotes) } : {})
    };
  });
  return {
    workId: snapshot.workId,
    scope: options.scope,
    currentChapterId: options.currentChapterId,
    includeNotes: options.includeNotes,
    metadata: {
      ...snapshot.metadata,
      authors: [...snapshot.metadata.authors],
      tagGroups: snapshot.metadata.tagGroups.map((group) => ({ label: group.label, values: [...group.values] })),
      summary: snapshot.metadata.summary ? cloneNodes(snapshot.metadata.summary) : undefined,
      workNotes: options.includeNotes && snapshot.metadata.workNotes ? cloneNodes(snapshot.metadata.workNotes) : undefined
    },
    chapters
  };
}

export function exportCompositionKey(composition: ExportComposition): string {
  return JSON.stringify({
    workId: composition.workId,
    scope: composition.scope,
    includeNotes: composition.includeNotes,
    metadata: composition.metadata,
    chapters: composition.chapters.map(({ chapterId, fingerprint, selection, content, beginningNotes, endNotes }) => ({ chapterId, fingerprint, selection, content, beginningNotes, endNotes }))
  });
}

export async function hydrateExportImages(
  composition: ExportComposition,
  fetcher: typeof fetch = globalThis.fetch
): Promise<{ composition: ExportComposition; warnings: string[] }> {
  const copy = cloneComposition(composition);
  const images = [
    ...collectImages(copy.metadata.summary ?? []),
    ...collectImages(copy.metadata.workNotes ?? []),
    ...copy.chapters.flatMap((chapter) => [
      ...collectImages(chapter.beginningNotes ?? []), ...collectImages(chapter.content), ...collectImages(chapter.endNotes ?? [])
    ])
  ];
  let failed = 0;
  for (const image of images) {
    try {
      const url = new URL(image.src);
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Unsupported image URL.');
      const response = await fetcher(image.src, { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' });
      const mediaType = response.headers.get('content-type')?.split(';')[0]?.toLowerCase();
      if (!response.ok || !mediaType || !['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(mediaType)) throw new Error('Unsupported image response.');
      image.data = new Uint8Array(await response.arrayBuffer());
      image.mediaType = mediaType;
      image.available = true;
    } catch {
      image.available = false;
      image.data = undefined;
      image.mediaType = undefined;
      failed += 1;
    }
  }
  return {
    composition: copy,
    warnings: failed ? [`${failed} story image${failed === 1 ? '' : 's'} could not be embedded and will use ${failed === 1 ? 'its' : 'their'} alt-text marker${failed === 1 ? '' : 's'}.`] : []
  };
}

export function readingExportMarkdown(composition: ExportComposition): string {
  const metadata = composition.metadata;
  const preamble = [
    `# ${metadata.title}`,
    `**${metadata.authors.length === 1 ? 'Author' : 'Authors'}:** ${metadata.authors.join(', ')}`,
    `**Source:** ${metadata.canonicalUrl}`,
    ...metadata.tagGroups.map((group) => `**${group.label}:** ${group.values.join(', ')}`),
    ...(metadata.summary?.length ? ['## Summary', markdownNodes(metadata.summary)] : []),
    ...(metadata.workNotes?.length ? ['## Notes', markdownNodes(metadata.workNotes)] : [])
  ];
  const chapters = composition.chapters.flatMap((chapter, index) => [
    ...(index ? ['---'] : []),
    `## ${chapter.ordinal}. ${chapter.title}`,
    ...(chapter.beginningNotes?.length ? ['### Chapter notes', markdownNodes(chapter.beginningNotes)] : []),
    markdownNodes(chapter.content),
    ...(chapter.endNotes?.length ? ['### End notes', markdownNodes(chapter.endNotes)] : [])
  ]);
  return [...preamble, ...chapters].filter(Boolean).join('\n\n').trim() + '\n';
}

export function readingExportText(composition: ExportComposition): string {
  const metadata = composition.metadata;
  const preamble = [
    metadata.title.toUpperCase(),
    `${metadata.authors.length === 1 ? 'AUTHOR' : 'AUTHORS'}: ${metadata.authors.join(', ')}`,
    `SOURCE: ${metadata.canonicalUrl}`,
    ...metadata.tagGroups.map((group) => `${group.label.toUpperCase()}: ${group.values.join(', ')}`),
    ...(metadata.summary?.length ? ['SUMMARY', textNodes(metadata.summary)] : []),
    ...(metadata.workNotes?.length ? ['NOTES', textNodes(metadata.workNotes)] : [])
  ];
  const chapters = composition.chapters.flatMap((chapter) => [
    `CHAPTER ${chapter.ordinal}: ${chapter.title}`,
    ...(chapter.beginningNotes?.length ? ['CHAPTER NOTES', textNodes(chapter.beginningNotes)] : []),
    textNodes(chapter.content),
    ...(chapter.endNotes?.length ? ['END NOTES', textNodes(chapter.endNotes)] : [])
  ]);
  return [...preamble, ...chapters].filter(Boolean).join('\n\n').replace(/\r?\n/gu, '\n').trim() + '\n';
}

export function readingExportHtml(composition: ExportComposition, documentTitle = composition.metadata.title): string {
  const metadata = composition.metadata;
  const preamble = `<section class="preamble"><h1>${escapeHtml(metadata.title)}</h1><p><strong>${metadata.authors.length === 1 ? 'Author' : 'Authors'}:</strong> ${escapeHtml(metadata.authors.join(', '))}</p><p><strong>Source:</strong> ${escapeHtml(metadata.canonicalUrl)}</p>${metadata.tagGroups.map((group) => `<p><strong>${escapeHtml(group.label)}:</strong> ${escapeHtml(group.values.join(', '))}</p>`).join('')}${metadata.summary?.length ? `<h2>Summary</h2>${htmlNodes(metadata.summary)}` : ''}${metadata.workNotes?.length ? `<h2>Notes</h2>${htmlNodes(metadata.workNotes)}` : ''}</section>`;
  const chapters = composition.chapters.map((chapter) => `<section class="chapter${composition.scope === 'entire-work' ? ' page-break' : ''}"><h2>${chapter.ordinal}. ${escapeHtml(chapter.title)}</h2>${chapter.beginningNotes?.length ? `<aside><h3>Chapter notes</h3>${htmlNodes(chapter.beginningNotes)}</aside>` : ''}${htmlNodes(chapter.content)}${chapter.endNotes?.length ? `<aside><h3>End notes</h3>${htmlNodes(chapter.endNotes)}</aside>` : ''}</section>`).join('');
  return `<!doctype html><html lang="${escapeHtml(metadata.language || 'und')}"><head><meta charset="utf-8"><title>${escapeHtml(documentTitle)}</title><style>body{max-width:44rem;margin:2rem auto;font:18px/1.6 Georgia,serif;padding:0 1rem}h1,h2,h3{line-height:1.2}img{max-width:100%;height:auto}blockquote{border-left:.2rem solid #999;padding-left:1rem}.preamble{margin-bottom:2rem}@media print{body{max-width:none;margin:0}.page-break{break-before:page}}</style></head><body>${preamble}${chapters}</body></html>`;
}

export function readingExportEpub(composition: ExportComposition): Uint8Array {
  const images = [
    ...collectImages(composition.metadata.summary ?? []), ...collectImages(composition.metadata.workNotes ?? []),
    ...composition.chapters.flatMap((chapter) => [...collectImages(chapter.beginningNotes ?? []), ...collectImages(chapter.content), ...collectImages(chapter.endNotes ?? [])])
  ].filter((image) => image.available !== false && image.data && image.mediaType);
  const imagePaths = new Map<ExportNode, string>();
  images.forEach((image, index) => imagePaths.set(image, `images/image-${index + 1}.${imageExtension(image.mediaType!)}`));
  const metadata = composition.metadata;
  const about = `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" lang="${escapeXml(metadata.language || 'und')}"><head><title>About this work</title></head><body><h1>${escapeXml(metadata.title)}</h1><p><strong>${metadata.authors.length === 1 ? 'Author' : 'Authors'}:</strong> ${escapeXml(metadata.authors.join(', '))}</p><p><strong>Source:</strong> ${escapeXml(metadata.canonicalUrl)}</p>${metadata.tagGroups.map((group) => `<p><strong>${escapeXml(group.label)}:</strong> ${escapeXml(group.values.join(', '))}</p>`).join('')}${metadata.summary?.length ? `<h2>Summary</h2>${xhtmlNodes(metadata.summary, imagePaths)}` : ''}${metadata.workNotes?.length ? `<h2>Notes</h2>${xhtmlNodes(metadata.workNotes, imagePaths)}` : ''}</body></html>`;
  const chapters = composition.chapters.map((chapter) => `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" lang="${escapeXml(metadata.language || 'und')}"><head><title>${escapeXml(chapter.title)}</title></head><body><h1>${chapter.ordinal}. ${escapeXml(chapter.title)}</h1>${chapter.beginningNotes?.length ? `<aside><h2>Chapter notes</h2>${xhtmlNodes(chapter.beginningNotes, imagePaths)}</aside>` : ''}${xhtmlNodes(chapter.content, imagePaths)}${chapter.endNotes?.length ? `<aside><h2>End notes</h2>${xhtmlNodes(chapter.endNotes, imagePaths)}</aside>` : ''}</body></html>`);
  const chapterManifest = chapters.map((_chapter, index) => `<item id="c${index + 1}" href="chapter-${index + 1}.xhtml" media-type="application/xhtml+xml"/>`).join('');
  const imageManifest = images.map((image, index) => `<item id="i${index + 1}" href="${imagePaths.get(image)}" media-type="${image.mediaType}"/>`).join('');
  const spine = chapters.map((_chapter, index) => `<itemref idref="c${index + 1}"/>`).join('');
  const nav = composition.chapters.map((chapter, index) => `<li><a href="chapter-${index + 1}.xhtml">${chapter.ordinal}. ${escapeXml(chapter.title)}</a></li>`).join('');
  const subjects = metadata.tagGroups.flatMap((group) => group.values).map((tag) => `<dc:subject>${escapeXml(tag)}</dc:subject>`).join('');
  return zipStored({
    mimetype: strToU8('application/epub+zip'),
    'META-INF/container.xml': strToU8('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
    'OEBPS/content.opf': strToU8(`<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:uuid:${crypto.randomUUID()}</dc:identifier><dc:title>${escapeXml(metadata.title)}</dc:title>${metadata.authors.map((author) => `<dc:creator>${escapeXml(author)}</dc:creator>`).join('')}<dc:source>${escapeXml(metadata.canonicalUrl)}</dc:source><dc:language>${escapeXml(metadata.language || 'und')}</dc:language>${subjects}<meta property="dcterms:modified">${new Date().toISOString().replace(/\.\d{3}Z$/u, 'Z')}</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="about" href="about.xhtml" media-type="application/xhtml+xml"/>${chapterManifest}${imageManifest}</manifest><spine><itemref idref="about"/>${spine}</spine></package>`),
    'OEBPS/nav.xhtml': strToU8(`<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${escapeXml(metadata.title)}</title></head><body><nav epub:type="toc" xmlns:epub="http://www.idpf.org/2007/ops"><ol><li><a href="about.xhtml">About this work</a></li>${nav}</ol></nav></body></html>`),
    'OEBPS/about.xhtml': strToU8(about),
    ...Object.fromEntries(chapters.map((content, index) => [`OEBPS/chapter-${index + 1}.xhtml`, strToU8(content)])),
    ...Object.fromEntries(images.map((image) => [`OEBPS/${imagePaths.get(image)!}`, image.data!]))
  });
}

export function exportFilename(snapshot: ExportSnapshot, scope: ExportScope, extension: ExportFormat, currentChapterId?: string): string {
  const work = safeFilename(snapshot.metadata.title) || `work-${safeFilename(snapshot.workId)}`;
  if (scope === 'entire-work') return `${work}.${extension}`;
  const chapter = snapshot.chapters.find(({ chapterId }) => chapterId === currentChapterId);
  if (!chapter) throw new Error('The current chapter is unavailable.');
  return `${work} - ${chapter.ordinal} - ${safeFilename(chapter.title) || `Chapter ${chapter.ordinal}`}.${extension}`;
}

function exportNode(node: Node, images: Array<{ src: string; alt: string }> = []): ExportNode[] {
  if (node.nodeType === 3) return textAndImages(node.textContent ?? '', images);
  if (node.nodeType !== 1) return [];
  const element = node as HTMLElement;
  const tag = element.tagName.toUpperCase();
  if (DROP_ELEMENTS.has(tag) || element.namespaceURI !== 'http://www.w3.org/1999/xhtml') return [];
  if (tag === 'IMG') {
    const image = element as HTMLImageElement;
    return [{ type: 'image', src: image.src || image.getAttribute('src') || '', alt: image.alt ?? '' }];
  }
  if (tag === 'BR') return [{ type: 'lineBreak' }];
  if (tag === 'HR') return [{ type: 'thematicBreak' }];
  const children = [...element.childNodes].flatMap((child) => exportNode(child, images));
  if (tag === 'P') return [{ type: 'paragraph', children }];
  if (/^H[1-6]$/u.test(tag)) return [{ type: 'heading', level: Number(tag[1]), children }];
  if (tag === 'EM' || tag === 'I') return [{ type: 'emphasis', children }];
  if (tag === 'STRONG' || tag === 'B') return [{ type: 'strong', children }];
  if (tag === 'BLOCKQUOTE') return [{ type: 'blockquote', children }];
  return children;
}

function textAndImages(value: string, images: Array<{ src: string; alt: string }>): ExportNode[] {
  const nodes: ExportNode[] = [];
  let cursor = 0;
  for (const match of value.matchAll(/\[\[IMAGE:(\d+)\]\]/gu)) {
    const index = match.index ?? 0;
    if (index > cursor) nodes.push({ type: 'text', value: value.slice(cursor, index) });
    const image = images[Number(match[1])];
    nodes.push(image ? { type: 'image', src: image.src, alt: image.alt } : { type: 'text', value: match[0] });
    cursor = index + match[0].length;
  }
  if (cursor < value.length) nodes.push({ type: 'text', value: value.slice(cursor) });
  return nodes;
}

function markdownNodes(nodes: ExportNode[]): string {
  return nodes.map((node) => {
    switch (node.type) {
      case 'text': return node.value;
      case 'paragraph': return `${markdownNodes(node.children)}\n\n`;
      case 'heading': return `${'#'.repeat(Math.min(6, node.level + 2))} ${markdownNodes(node.children)}\n\n`;
      case 'emphasis': return `*${markdownNodes(node.children)}*`;
      case 'strong': return `**${markdownNodes(node.children)}**`;
      case 'blockquote': return markdownNodes(node.children).trim().split('\n').map((line) => `> ${line}`).join('\n') + '\n\n';
      case 'lineBreak': return '\n';
      case 'thematicBreak': return '\n\n---\n\n';
      case 'image': return node.available === false ? imageMarker(node) : `![${node.alt}](${node.src})`;
    }
  }).join('').replace(/\n{3,}/gu, '\n\n').trim();
}

function textNodes(nodes: ExportNode[]): string {
  return nodes.map((node) => {
    switch (node.type) {
      case 'text': return node.value;
      case 'paragraph': return `${textNodes(node.children)}\n\n`;
      case 'heading': return `${textNodes(node.children).toUpperCase()}\n\n`;
      case 'emphasis': case 'strong': return textNodes(node.children);
      case 'blockquote': return textNodes(node.children).trim().split('\n').map((line) => `  ${line}`).join('\n') + '\n\n';
      case 'lineBreak': return '\n';
      case 'thematicBreak': return '\n\n---\n\n';
      case 'image': return imageMarker(node);
    }
  }).join('').replace(/\n{3,}/gu, '\n\n').trim();
}

function htmlNodes(nodes: ExportNode[]): string {
  return nodes.map((node) => {
    switch (node.type) {
      case 'text': return escapeHtml(node.value);
      case 'paragraph': return `<p>${htmlNodes(node.children)}</p>`;
      case 'heading': return `<h${Math.min(6, node.level + 2)}>${htmlNodes(node.children)}</h${Math.min(6, node.level + 2)}>`;
      case 'emphasis': return `<em>${htmlNodes(node.children)}</em>`;
      case 'strong': return `<strong>${htmlNodes(node.children)}</strong>`;
      case 'blockquote': return `<blockquote>${htmlNodes(node.children)}</blockquote>`;
      case 'lineBreak': return '<br>';
      case 'thematicBreak': return '<hr>';
      case 'image': return node.available === false ? escapeHtml(imageMarker(node)) : `<img src="${escapeHtml(node.data && node.mediaType ? dataUrl(node.data, node.mediaType) : node.src)}" alt="${escapeHtml(node.alt)}">`;
    }
  }).join('');
}

function xhtmlNodes(nodes: ExportNode[], imagePaths: Map<ExportNode, string>): string {
  return nodes.map((node) => {
    switch (node.type) {
      case 'text': return escapeXml(node.value);
      case 'paragraph': return `<p>${xhtmlNodes(node.children, imagePaths)}</p>`;
      case 'heading': return `<h${Math.min(6, node.level + 2)}>${xhtmlNodes(node.children, imagePaths)}</h${Math.min(6, node.level + 2)}>`;
      case 'emphasis': return `<em>${xhtmlNodes(node.children, imagePaths)}</em>`;
      case 'strong': return `<strong>${xhtmlNodes(node.children, imagePaths)}</strong>`;
      case 'blockquote': return `<blockquote>${xhtmlNodes(node.children, imagePaths)}</blockquote>`;
      case 'lineBreak': return '<br />';
      case 'thematicBreak': return '<hr />';
      case 'image': {
        const path = imagePaths.get(node);
        return path ? `<img src="${escapeXml(path)}" alt="${escapeXml(node.alt)}" />` : escapeXml(imageMarker(node));
      }
    }
  }).join('');
}

function collectImages(nodes: ExportNode[]): Array<Extract<ExportNode, { type: 'image' }>> {
  return nodes.flatMap((node): Array<Extract<ExportNode, { type: 'image' }>> => {
    if (node.type === 'image') return [node];
    return 'children' in node ? collectImages(node.children) : [];
  });
}

function cloneNodes(nodes: ExportNode[]): ExportNode[] {
  return nodes.map((node) => 'children' in node ? { ...node, children: cloneNodes(node.children) } : node.type === 'image' ? { ...node, data: node.data ? new Uint8Array(node.data) : undefined } : { ...node });
}

function cloneComposition(composition: ExportComposition): ExportComposition {
  return {
    ...composition,
    metadata: {
      ...composition.metadata,
      authors: [...composition.metadata.authors],
      tagGroups: composition.metadata.tagGroups.map((group) => ({ ...group, values: [...group.values] })),
      summary: composition.metadata.summary ? cloneNodes(composition.metadata.summary) : undefined,
      workNotes: composition.metadata.workNotes ? cloneNodes(composition.metadata.workNotes) : undefined
    },
    chapters: composition.chapters.map((chapter) => ({
      ...chapter,
      content: cloneNodes(chapter.content),
      beginningNotes: chapter.beginningNotes ? cloneNodes(chapter.beginningNotes) : undefined,
      endNotes: chapter.endNotes ? cloneNodes(chapter.endNotes) : undefined
    }))
  };
}

function imageMarker(image: Extract<ExportNode, { type: 'image' }>): string { return image.alt ? `[Image: ${image.alt}]` : '[Image]'; }
function imageExtension(mediaType: string): string { return ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' })[mediaType] ?? 'bin'; }
function safeFilename(value: string): string { return value.replace(/[\\/:*?"<>|]+/gu, ' - ').replace(/\s+/gu, ' ').replace(/[. ]+$/gu, '').trim(); }
function escapeHtml(value: string): string { return value.replace(/[&<>"']/gu, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character] ?? character); }
function escapeXml(value: string): string { return escapeHtml(value); }
function dataUrl(bytes: Uint8Array, mediaType: string): string {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return `data:${mediaType};base64,${btoa(binary)}`;
}
