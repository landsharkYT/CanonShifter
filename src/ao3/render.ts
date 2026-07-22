import { sanitizeTransformedHtml } from '../transformation/service';
import { createApp, h, ref } from 'vue';
import type { GenerationSession } from '../messages';

export class Ao3Renderer {
  private readonly originalNodes: Node[];
  private readonly images: HTMLImageElement[];
  private readonly indicatorState = ref<'Source' | 'Generating' | 'Transformed' | 'Stale' | 'Unsaved'>('Source');
  private readonly progress = ref<GenerationSession>();
  private readonly clock = ref(Date.now());
  private readonly canShowTransformed = ref(false);

  constructor(
    private readonly story: HTMLElement,
    private readonly document: Document,
    private readonly actions: { cancelGeneration?: () => void; showSource?: () => void; showTransformed?: () => void; openWorkspace?: () => void; createIndicator?: boolean } = {}
  ) {
    this.originalNodes = [...story.childNodes].map((node) => node.cloneNode(true));
    this.images = [...story.querySelectorAll('img')].map((image) => image.cloneNode(true) as HTMLImageElement);
    if (actions.createIndicator !== false) this.createIndicator();
  }

  apply(html: string, state: 'Transformed' | 'Unsaved' = 'Transformed'): void {
    this.applyMarkup(html);
    this.setState(state);
  }

  applyPartial(html: string): void {
    this.applyMarkup(html);
    this.setState('Generating');
  }

  currentHtml(): string {
    const clone = this.story.cloneNode(true) as HTMLElement;
    [...clone.querySelectorAll('img')].forEach((image, fallbackIndex) => {
      const index = Number(image.getAttribute('data-canonshifter-image-index') ?? fallbackIndex);
      image.replaceWith(this.document.createTextNode(`[[IMAGE:${index}]]`));
    });
    return sanitizeTransformedHtml(clone.innerHTML);
  }

  restore(): void {
    this.story.replaceChildren(...this.originalNodes.map((node) => node.cloneNode(true)));
    this.setState('Source');
  }

  setNotesHidden(hidden: boolean): void {
    this.document.querySelectorAll<HTMLElement>('#chapters .notes').forEach((note) => {
      note.hidden = hidden;
    });
  }

  setState(state: 'Source' | 'Generating' | 'Transformed' | 'Stale' | 'Unsaved'): void {
    this.indicatorState.value = state;
  }

  setProgress(session?: GenerationSession): void {
    this.progress.value = session;
  }

  setCanShowTransformed(canShow: boolean): void {
    this.canShowTransformed.value = canShow;
  }

  private createIndicator(): void {
    this.document.querySelector('#canonshifter-indicator')?.remove();
    const host = this.document.createElement('aside');
    host.id = 'canonshifter-indicator';
    const shadow = host.attachShadow({ mode: 'open' });
    const style = this.document.createElement('style');
    style.textContent = `.pill { position: sticky; top: .5rem; z-index: 2147483647; display: flex; align-items: center; gap: .55rem; width: max-content; margin: .5rem 0 .5rem auto; border: 1px solid #666; border-radius: 999px; background: #171717; color: #fff; padding: .45rem .7rem; font: 13px system-ui; box-shadow: 0 2px 8px #0004; } button { color: inherit; background: transparent; border: 0; padding: 0; font: inherit; cursor: pointer; text-decoration: underline; }`;
    const mount = this.document.createElement('div');
    shadow.append(style, mount);
    const work = this.document.querySelector('#workskin');
    if (work) work.prepend(host);
    else this.story.before(host);
    setInterval(() => { this.clock.value = Date.now(); }, 1_000);
    createApp({
      setup: () => () => {
        const session = this.progress.value;
        const elapsed = session ? Math.max(0, Math.floor((this.clock.value - session.startedAt) / 1000)) : 0;
        const completedDuration = session ? Math.max(0, Math.floor((session.updatedAt - session.startedAt) / 1000)) : 0;
        const phase = session?.status === 'completed'
          ? `Completed · ${session.characterCount.toLocaleString()} characters · ${formatElapsed(completedDuration)}`
          : session?.status === 'failed' || session?.status === 'cancelled'
            ? (session.error ?? 'Transformation stopped.')
          : session?.status === 'active'
            ? `${phaseLabel(session.phase, elapsed)} · ${session.characterCount.toLocaleString()} characters · ${formatElapsed(elapsed)}`
            : `CanonShifter: ${this.indicatorState.value}`;
        return h('div', { class: 'pill', role: 'status', 'aria-live': 'polite' }, [
          h('span', phase),
          session?.status === 'active'
            ? h('button', { type: 'button', onClick: this.actions.cancelGeneration }, 'Cancel')
            : this.indicatorState.value === 'Transformed'
              ? h('button', { type: 'button', onClick: this.actions.showSource }, 'Show source')
              : this.indicatorState.value === 'Source' && this.canShowTransformed.value
                ? h('button', { type: 'button', onClick: this.actions.showTransformed }, 'Show transformed')
                : undefined,
          this.actions.openWorkspace ? h('button', { type: 'button', onClick: this.actions.openWorkspace }, 'Chapters') : undefined
        ]);
      }
    }).mount(mount);
  }

  private applyMarkup(html: string): void {
    const safe = sanitizeTransformedHtml(html);
    const parsed = new DOMParser().parseFromString(safe, 'text/html');
    this.story.replaceChildren(...[...parsed.body.childNodes].map((node) => this.document.importNode(node, true)));
    this.restoreImageTokens();
  }

  private restoreImageTokens(): void {
    const walker = this.document.createTreeWalker(this.story, NodeFilter.SHOW_TEXT);
    const textNodes: Text[] = [];
    while (walker.nextNode()) textNodes.push(walker.currentNode as Text);

    for (const text of textNodes) {
      const matches = [...text.data.matchAll(/\[\[IMAGE:(\d+)\]\]/gu)];
      if (!matches.length) continue;
      const fragment = this.document.createDocumentFragment();
      let offset = 0;
      for (const match of matches) {
        const matchIndex = match.index ?? 0;
        fragment.append(text.data.slice(offset, matchIndex));
        const index = Number(match[1]);
        const image = this.images[index];
        if (image) {
          const restoredImage = image.cloneNode(true) as HTMLImageElement;
          restoredImage.setAttribute('data-canonshifter-image-index', String(index));
          fragment.append(restoredImage);
        } else {
          fragment.append(match[0]);
        }
        offset = matchIndex + match[0].length;
      }
      fragment.append(text.data.slice(offset));
      text.replaceWith(fragment);
    }
  }
}

function phaseLabel(phase: GenerationSession['phase'], elapsed: number): string {
  if (phase === 'waiting' && elapsed >= 15) return 'Still waiting';
  return ({ sending: 'Sending request', waiting: 'Waiting for first text', writing: 'Writing', finalizing: 'Finalizing', saving: 'Saving' })[phase];
}

function formatElapsed(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return minutes ? `${minutes}m ${remainder}s` : `${remainder}s`;
}
