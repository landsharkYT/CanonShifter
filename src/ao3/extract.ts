import { fingerprintSource, normalizeSource, workIdFromUrl } from '../core/identity';

export type StorySegment =
  | { kind: 'html'; html: string }
  | { kind: 'image'; src: string; alt: string };

export type Ao3Extraction =
  | { status: 'ineligible'; reason: 'not-ao3-work' | 'multi-chapter' | 'missing-story-body' }
  | {
      status: 'eligible';
      workId: string;
      sourceText: string;
      modelText: string;
      fingerprint: string;
      notes: string[];
      segments: StorySegment[];
    };

const STORY_SELECTOR = [
  '#chapters .chapter > .userstuff[role="article"]',
  '#chapters .userstuff[role="article"]',
  '#chapters .chapter > .userstuff',
  '#chapters .userstuff'
].join(', ');

export async function extractAo3Work(document: Document, pageUrl: string, allowedHosts?: string[]): Promise<Ao3Extraction> {
  const workId = workIdFromUrl(pageUrl, allowedHosts);
  if (!workId) return { status: 'ineligible', reason: 'not-ao3-work' };

  const chapters = document.querySelector('#chapters');
  const chapterCount = chapters
    ? [...chapters.children].filter((element) => element.classList.contains('chapter')).length
    : 0;
  if (chapterCount > 1) return { status: 'ineligible', reason: 'multi-chapter' };

  const story = document.querySelector<HTMLElement>(STORY_SELECTOR);
  if (!story) return { status: 'ineligible', reason: 'missing-story-body' };

  const segments = sourceSegments(story);
  const sourceText = storyText(story, false);
  if (!sourceText) return { status: 'ineligible', reason: 'missing-story-body' };
  const modelText = storyText(story, true);

  return {
    status: 'eligible',
    workId,
    sourceText,
    modelText,
    fingerprint: await fingerprintSource([modelText]),
    notes: [...document.querySelectorAll<HTMLElement>('#chapters .notes')]
      .map((note) => normalizeSource([note.textContent ?? '']))
      .filter(Boolean),
    segments
  };
}

function storyText(story: HTMLElement, imagePlaceholders: boolean): string {
  const clone = story.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('script, style, .notes').forEach((node) => node.remove());
  [...clone.querySelectorAll('img')].forEach((image, index) => {
    image.replaceWith(clone.ownerDocument.createTextNode(imagePlaceholders ? `[[IMAGE:${index}]]` : ''));
  });
  return normalizeSource([...clone.childNodes].map((child) => child.textContent ?? ''));
}

function sourceSegments(story: HTMLElement): StorySegment[] {
  const segments: StorySegment[] = [];
  for (const child of [...story.childNodes]) appendSegment(child, segments);
  return segments;
}

function appendSegment(node: Node, segments: StorySegment[]): void {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent ?? '';
    if (text.trim()) segments.push({ kind: 'html', html: escapeHtml(text) });
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  const element = node as HTMLElement;
  if (element.matches('script, style, .notes')) return;
  if (element instanceof HTMLImageElement) {
    segments.push({ kind: 'image', src: element.src, alt: element.alt });
    return;
  }
  if (!element.querySelector('img')) {
    const clone = element.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('script, style, .notes').forEach((nested) => nested.remove());
    if (clone.textContent?.trim()) segments.push({ kind: 'html', html: clone.outerHTML });
    return;
  }
  for (const child of [...element.childNodes]) appendSegment(child, segments);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>]/gu, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[character] ?? character);
}
