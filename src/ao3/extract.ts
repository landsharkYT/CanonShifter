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
  const sourceText = normalizeSource(
    segments
      .filter((segment): segment is Extract<StorySegment, { kind: 'html' }> => segment.kind === 'html')
      .map((segment) => htmlToText(segment.html))
  );
  if (!sourceText) return { status: 'ineligible', reason: 'missing-story-body' };
  let imageIndex = 0;
  const modelText = segments.map((segment) => segment.kind === 'image'
    ? `[[IMAGE:${imageIndex++}]]`
    : htmlToText(segment.html)).join('\n');

  return {
    status: 'eligible',
    workId,
    sourceText,
    modelText,
    fingerprint: await fingerprintSource([sourceText]),
    notes: [...document.querySelectorAll<HTMLElement>('#chapters .notes')]
      .map((note) => normalizeSource([note.textContent ?? '']))
      .filter(Boolean),
    segments
  };
}

function sourceSegments(story: HTMLElement): StorySegment[] {
  return [...story.children].flatMap((element): StorySegment[] => {
    if (element.matches('script, style, .notes')) return [];
    if (element instanceof HTMLImageElement) {
      return [{ kind: 'image', src: element.src, alt: element.alt }];
    }
    const clone = element.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('script, style, .notes').forEach((node) => node.remove());
    return clone.textContent?.trim() ? [{ kind: 'html', html: clone.outerHTML }] : [];
  });
}

function htmlToText(html: string): string {
  const document = new DOMParser().parseFromString(html, 'text/html');
  return document.body.textContent ?? '';
}
