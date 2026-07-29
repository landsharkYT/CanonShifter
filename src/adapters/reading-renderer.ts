import { sanitizeTransformedHtml } from '../transformation/service';
import { createApp, h, ref } from 'vue';
import type { GenerationSession } from '../messages';
import type { RangeJob } from '../range/service';

export class ReadingRenderer {
  private readonly originalNodes: Node[];
  private readonly images: HTMLImageElement[];
  private readonly indicatorState = ref<'Source' | 'Generating' | 'Transformed' | 'Stale' | 'Unsaved'>('Source');
  private readonly progress = ref<GenerationSession>();
  private readonly rangeJob = ref<RangeJob>();
  private readonly rangeRecoveryError = ref<string>();
  private readonly clock = ref(Date.now());
  private readonly canShowTransformed = ref(false);
  private readonly readingPage = ref(1);
  private readonly readingPageCount = ref(1);
  private transformedPages: string[] = [];
  private fullTransformedHtml?: string;
  private readonly preferredReadingPage: number;
  private readingPageWasChosen = false;

  constructor(
    private readonly story: HTMLElement,
    private readonly document: Document,
    private readonly actions: {
      cancelGeneration?: () => void;
      showSource?: () => void;
      showTransformed?: () => void;
      openWorkspace?: () => void;
      retryRangeSmaller?: () => void | Promise<void>;
      createIndicator?: boolean;
      indicatorContainer?: HTMLElement | null;
      projectTransformedHtml?: (html: string) => string;
      projectTransformedPages?: (html: string) => string[];
      initialTransformedPage?: number;
      setTransformedPaginationActive?: (active: boolean) => void;
    } = {}
  ) {
    this.originalNodes = [...story.childNodes].map((node) => node.cloneNode(true));
    this.images = [...story.querySelectorAll('img')].map((image) => image.cloneNode(true) as HTMLImageElement);
    this.preferredReadingPage = Math.max(1, actions.initialTransformedPage ?? 1);
    this.readingPage.value = this.preferredReadingPage;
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

  inlinePages(): { pages: string[]; visiblePage: number } | undefined {
    if (!this.fullTransformedHtml) return undefined;
    return {
      pages: this.transformedPages.length ? [...this.transformedPages] : [this.fullTransformedHtml],
      visiblePage: this.transformedPages.length ? this.readingPage.value : 1
    };
  }

  restore(): void {
    this.fullTransformedHtml = undefined;
    this.transformedPages = [];
    this.readingPageCount.value = 1;
    this.readingPageWasChosen = false;
    this.readingPage.value = this.preferredReadingPage;
    this.actions.setTransformedPaginationActive?.(false);
    this.story.replaceChildren(...this.originalNodes.map((node) => node.cloneNode(true)));
    this.setState('Source');
  }

  setState(state: 'Source' | 'Generating' | 'Transformed' | 'Stale' | 'Unsaved'): void {
    this.indicatorState.value = state;
  }

  setProgress(session?: GenerationSession): void {
    this.progress.value = session;
  }

  setRangeJob(job?: RangeJob): void {
    this.rangeJob.value = job;
    this.rangeRecoveryError.value = undefined;
  }

  setRangeRecoveryError(error?: string): void {
    this.rangeRecoveryError.value = error;
  }

  setCanShowTransformed(canShow: boolean): void {
    this.canShowTransformed.value = canShow;
  }

  private createIndicator(): void {
    this.document.querySelector('#canonshifter-status-row')?.remove();
    this.document.querySelector('#canonshifter-indicator')?.remove();
    const host = this.document.createElement('aside');
    host.id = 'canonshifter-indicator';
    const shadow = host.attachShadow({ mode: 'open' });
    const style = this.document.createElement('style');
    const inStatusRow = Boolean(this.actions.indicatorContainer);
    style.textContent = `.pill { position: sticky; top: .5rem; z-index: 2147483647; display: flex; align-items: center; gap: .55rem; width: max-content; min-height: 2rem; box-sizing: border-box; margin: ${inStatusRow ? '0' : '.5rem 0 .5rem auto'}; border: 1px solid #666; border-radius: 999px; background: #171717; color: #fff; padding: .4rem .7rem; font: 13px/1 system-ui; box-shadow: 0 2px 8px #0004; } .reading-pagination { display: inline-flex; align-items: center; gap: .45rem; white-space: nowrap; } button { color: inherit; background: transparent; border: 0; padding: 0; font: inherit; cursor: pointer; text-decoration: underline; } button:disabled { opacity: .45; cursor: default; text-decoration: none; }`;
    const mount = this.document.createElement('div');
    shadow.append(style, mount);
    if (this.actions.indicatorContainer) {
      const row = this.document.createElement('div');
      row.id = 'canonshifter-status-row';
      row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:.5rem;margin:.5rem 0;min-height:2rem;box-sizing:border-box';
      host.style.marginLeft = 'auto';
      row.append(host);
      this.actions.indicatorContainer.prepend(row);
    } else this.story.before(host);
    setInterval(() => { this.clock.value = Date.now(); }, 1_000);
    createApp({
      setup: () => () => {
        const session = this.progress.value;
        const rangeJob = this.rangeJob.value;
        const rangeRecoveryError = this.rangeRecoveryError.value;
        const outputLimitFailure = rangeJob && Object.values(rangeJob.chapterStates).some((state) =>
          state.status === 'failed' && (
            state.failureKind === 'provider-output-limit'
            || state.error.includes('Retry with smaller sections')
          )
        );
        const elapsed = session ? Math.max(0, Math.floor((this.clock.value - session.startedAt) / 1000)) : 0;
        const completedDuration = session ? Math.max(0, Math.floor((session.updatedAt - session.startedAt) / 1000)) : 0;
        const phase = session?.status === 'completed'
          ? `Completed · ${session.characterCount.toLocaleString()} characters · ${formatElapsed(completedDuration)}`
          : session?.status === 'failed' || session?.status === 'cancelled'
            ? (session.error ?? 'Transformation stopped.')
          : session?.status === 'active'
            ? `${phaseLabel(session.phase, elapsed)} · ${session.characterCount.toLocaleString()} characters · ${formatElapsed(elapsed)}`
            : rangeRecoveryError
              ? rangeRecoveryError
            : rangeJob?.pauseReason === 'spending-cap'
              ? 'Job spending cap reached. Open Chapters to increase the cap and continue.'
            : outputLimitFailure
              ? 'Provider output limit reached after automatic smaller-section retries.'
              : rangeJob && ['preparing', 'planning', 'active'].includes(rangeJob.status)
                ? rangeProgressLabel(rangeJob)
                : `CanonShifter: ${this.indicatorState.value}`;
        return h('div', { class: 'pill', role: 'status', 'aria-live': 'polite' }, [
          h('span', phase),
          this.readingPageCount.value > 1
            ? h('span', { class: 'reading-pagination', 'aria-label': 'Transformed reading pages' }, [
                h('button', {
                  type: 'button', disabled: this.readingPage.value <= 1,
                  onClick: () => this.showReadingPage(this.readingPage.value - 1)
                }, 'Previous'),
                h('span', `Page ${this.readingPage.value} of ${this.readingPageCount.value}`),
                h('button', {
                  type: 'button', disabled: this.readingPage.value >= this.readingPageCount.value,
                  onClick: () => this.showReadingPage(this.readingPage.value + 1)
                }, 'Next')
              ])
            : undefined,
          session?.status === 'active'
            ? h('button', { type: 'button', onClick: this.actions.cancelGeneration }, 'Cancel')
            : outputLimitFailure
              ? h('button', { type: 'button', onClick: this.actions.retryRangeSmaller }, 'Retry smaller')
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
    this.fullTransformedHtml = sanitizeTransformedHtml(html);
    this.transformedPages = this.actions.projectTransformedPages?.(this.fullTransformedHtml) ?? [];
    if (this.transformedPages.length) {
      this.readingPageCount.value = this.transformedPages.length;
      const desiredPage = this.readingPageWasChosen ? this.readingPage.value : this.preferredReadingPage;
      this.readingPage.value = Math.min(Math.max(1, desiredPage), this.transformedPages.length);
    } else {
      this.readingPageCount.value = 1;
      this.readingPage.value = 1;
    }
    this.actions.setTransformedPaginationActive?.(true);
    this.renderCurrentPage();
  }

  private showReadingPage(page: number): void {
    if (!this.transformedPages.length || page < 1 || page > this.transformedPages.length) return;
    this.readingPageWasChosen = true;
    this.readingPage.value = page;
    this.renderCurrentPage();
    this.story.scrollIntoView({ block: 'start' });
  }

  private renderCurrentPage(): void {
    const projected = this.transformedPages.length
      ? this.transformedPages[this.readingPage.value - 1] ?? ''
      : this.actions.projectTransformedHtml?.(this.fullTransformedHtml ?? '') ?? this.fullTransformedHtml ?? '';
    const safe = sanitizeTransformedHtml(projected);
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

function rangeProgressLabel(job: RangeJob): string {
  if (job.phase === 'replanning-sections') return 'Provider limit reached—replanning smaller sections…';
  if (job.phase === 'retrying-duplicate-section') return 'Repeated section rejected—retrying…';
  const section = job.currentSection ? ` · section ${job.currentSection.ordinal}/${job.currentSection.total}` : '';
  return `CanonShifter: ${job.phase === 'planning-context' ? 'Planning' : 'Generating'}${section}`;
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
