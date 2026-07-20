import { sanitizeTransformedHtml } from '../transformation/service';
import { createApp, h, ref } from 'vue';

export class Ao3Renderer {
  private readonly originalNodes: Node[];
  private readonly images: HTMLImageElement[];
  private readonly indicatorState = ref<'Source' | 'Generating' | 'Transformed' | 'Stale' | 'Unsaved'>('Source');

  constructor(private readonly story: HTMLElement, private readonly document: Document) {
    this.originalNodes = [...story.childNodes].map((node) => node.cloneNode(true));
    this.images = [...story.querySelectorAll('img')].map((image) => image.cloneNode(true) as HTMLImageElement);
    this.createIndicator();
  }

  apply(html: string, state: 'Transformed' | 'Unsaved' = 'Transformed'): void {
    const safe = sanitizeTransformedHtml(html);
    const parsed = new DOMParser().parseFromString(safe, 'text/html');
    this.story.replaceChildren(...[...parsed.body.childNodes].map((node) => this.document.importNode(node, true)));
    this.restoreImageTokens();
    this.setState(state);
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

  private createIndicator(): void {
    this.document.querySelector('#canonshifter-indicator')?.remove();
    const host = this.document.createElement('aside');
    host.id = 'canonshifter-indicator';
    const shadow = host.attachShadow({ mode: 'open' });
    const style = this.document.createElement('style');
    style.textContent = `button { position: fixed; right: 1rem; bottom: 1rem; z-index: 2147483647; border: 1px solid #666; border-radius: 999px; background: #171717; color: #fff; padding: .45rem .7rem; font: 13px system-ui; cursor: pointer; }`;
    const mount = this.document.createElement('div');
    shadow.append(style, mount);
    this.document.body.append(host);
    createApp({
      setup: () => () => h('button', {
        type: 'button',
        'aria-label': 'CanonShifter status',
        onClick: () => this.indicatorState.value === 'Transformed' && this.restore()
      }, `CanonShifter: ${this.indicatorState.value}`)
    }).mount(mount);
  }

  private restoreImageTokens(): void {
    const walker = this.document.createTreeWalker(this.story, NodeFilter.SHOW_TEXT);
    const textNodes: Text[] = [];
    while (walker.nextNode()) textNodes.push(walker.currentNode as Text);

    for (const text of textNodes) {
      const match = text.data.match(/\[\[IMAGE:(\d+)\]\]/u);
      if (!match) continue;
      const index = Number(match[1]);
      const image = this.images[index];
      if (!image) continue;
      const fragment = this.document.createDocumentFragment();
      const [before, after] = text.data.split(match[0]);
      fragment.append(before, image.cloneNode(true), after);
      text.replaceWith(fragment);
    }
  }
}
