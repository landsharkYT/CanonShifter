import { strToU8 } from 'fflate';
import { zipStored } from '../backup/archive';

export interface ReadingChapter {
  title: string;
  html?: string;
  sourceText?: string;
}

export function currentReadingMarkdown(workTitle: string, chapters: ReadingChapter[]): string {
  return [`# ${workTitle}`, ...chapters.flatMap((chapter) => [`## ${chapter.title}`, htmlToMarkdown(chapter.html ?? textToHtml(chapter.sourceText ?? ''))])].join('\n\n').trim() + '\n';
}

export function currentReadingHtml(workTitle: string, chapters: ReadingChapter[]): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(workTitle)}</title><style>body{max-width:44rem;margin:2rem auto;font:18px/1.6 Georgia,serif;padding:0 1rem}h1,h2{line-height:1.2}hr{margin:2rem 0}</style></head><body><h1>${escapeHtml(workTitle)}</h1>${chapters.map((chapter) => `<section><h2>${escapeHtml(chapter.title)}</h2>${chapter.html ?? textToHtml(chapter.sourceText ?? '')}</section>`).join('')}</body></html>`;
}

export function currentReadingEpub(workTitle: string, chapters: ReadingChapter[]): Uint8Array {
  const chapterFiles = chapters.map((chapter, index) => ({
    path: `OEBPS/chapter-${index + 1}.xhtml`,
    title: chapter.title,
    content: `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${escapeHtml(chapter.title)}</title></head><body><h1>${escapeHtml(chapter.title)}</h1>${chapter.html ?? textToHtml(chapter.sourceText ?? '')}</body></html>`
  }));
  const manifest = chapterFiles.map((chapter, index) => `<item id="c${index + 1}" href="chapter-${index + 1}.xhtml" media-type="application/xhtml+xml"/>`).join('');
  const spine = chapterFiles.map((_chapter, index) => `<itemref idref="c${index + 1}"/>`).join('');
  const nav = chapterFiles.map((chapter, index) => `<li><a href="chapter-${index + 1}.xhtml">${escapeHtml(chapter.title)}</a></li>`).join('');
  return zipStored({
    mimetype: strToU8('application/epub+zip'),
    'META-INF/container.xml': strToU8('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
    'OEBPS/content.opf': strToU8(`<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:uuid:${crypto.randomUUID()}</dc:identifier><dc:title>${escapeHtml(workTitle)}</dc:title><dc:language>en</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${manifest}</manifest><spine>${spine}</spine></package>`),
    'OEBPS/nav.xhtml': strToU8(`<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${escapeHtml(workTitle)}</title></head><body><nav epub:type="toc" xmlns:epub="http://www.idpf.org/2007/ops"><ol>${nav}</ol></nav></body></html>`),
    ...Object.fromEntries(chapterFiles.map(({ path, content }) => [path, strToU8(content)]))
  });
}

function textToHtml(text: string): string { return text.split(/\n{2,}/u).map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/gu, '<br>')}</p>`).join(''); }
function htmlToMarkdown(html: string): string {
  return html.replace(/<h([1-6])[^>]*>(.*?)<\/h\1>/giu, (_all, level: string, text: string) => `${'#'.repeat(Number(level) + 2)} ${strip(text)}\n\n`)
    .replace(/<br\s*\/?\s*>/giu, '\n').replace(/<hr\s*\/?\s*>/giu, '\n\n---\n\n')
    .replace(/<(?:strong|b)>(.*?)<\/(?:strong|b)>/giu, '**$1**').replace(/<(?:em|i)>(.*?)<\/(?:em|i)>/giu, '*$1*')
    .replace(/<blockquote>(.*?)<\/blockquote>/gisu, (_all, text: string) => strip(text).split('\n').map((line) => `> ${line}`).join('\n'))
    .replace(/<p[^>]*>(.*?)<\/p>/gisu, (_all, text: string) => `${strip(text)}\n\n`).replace(/<[^>]+>/gu, '').replace(/\n{3,}/gu, '\n\n').trim();
}
function strip(value: string): string { return value.replace(/<[^>]+>/gu, '').replace(/&lt;/gu, '<').replace(/&gt;/gu, '>').replace(/&amp;/gu, '&'); }
function escapeHtml(value: string): string { return value.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;').replace(/"/gu, '&quot;'); }
