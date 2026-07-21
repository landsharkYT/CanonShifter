import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { extractAo3Work } from '../src/ao3/extract';
import { Ao3Renderer } from '../src/ao3/render';
import type { RuntimeMessage } from '../src/messages';
import type { GenerationSession } from '../src/messages';
import type { SavedTransformation } from '../src/retention/service';

declare const __CANONSHIFTER_E2E__: boolean;

export default defineContentScript({
  matches: [
    'https://archiveofourown.org/works/*',
    ...(__CANONSHIFTER_E2E__ ? ['http://127.0.0.1/works/*'] : [])
  ],
  main: async (ctx) => {
    const extraction = await extractAo3Work(
      document,
      location.href,
      __CANONSHIFTER_E2E__ ? ['archiveofourown.org', '127.0.0.1'] : undefined
    );
    if (extraction.status !== 'eligible') {
      const listener = (message: RuntimeMessage) => message.type === 'page-info'
        ? Promise.resolve({ extraction, state: 'Source' as const })
        : undefined;
      browser.runtime.onMessage.addListener(listener);
      ctx.onInvalidated(() => browser.runtime.onMessage.removeListener(listener));
      return;
    }
    const story = document.querySelector<HTMLElement>('#chapters .userstuff[role="article"], #chapters .userstuff');
    if (!story) return;
    let saved: SavedTransformation | undefined;
    let state: 'Source' | 'Generating' | 'Transformed' | 'Stale' | 'Unsaved' = 'Source';
    const renderer = new Ao3Renderer(story, document, {
      cancelGeneration: () => { void browser.runtime.sendMessage({ type: 'cancel-transformation' }); },
      showSource: () => { renderer.restore(); state = 'Source'; },
      showTransformed: () => {
        if (saved && state !== 'Stale') { renderer.apply(saved.transformedHtml); state = 'Transformed'; }
      }
    });

    // Register before awaiting storage so the popup can query the page while
    // restoration is still in progress.
    const listener = (message: RuntimeMessage) => {
      switch (message.type) {
        case 'page-info': return Promise.resolve({
          extraction,
          state,
          saved,
          displayHtml: state === 'Transformed' || state === 'Unsaved' ? renderer.currentHtml() : undefined
        });
        case 'apply':
          renderer.apply(message.html, message.unsaved ? 'Unsaved' : 'Transformed');
          if (message.saved) { saved = message.saved; renderer.setCanShowTransformed(true); }
          state = message.unsaved ? 'Unsaved' : 'Transformed';
          return Promise.resolve({ ok: true });
        case 'apply-state': renderer.setState(message.state); state = message.state; return Promise.resolve({ ok: true });
        case 'apply-generation':
          renderer.setProgress(message.session);
          if (message.html && message.session.status === 'active') renderer.applyPartial(message.html);
          if (message.session.status === 'active') state = 'Generating';
          if (message.session.status === 'completed') {
            setTimeout(() => renderer.setProgress(undefined), 10_000);
          }
          return Promise.resolve({ ok: true });
        case 'restore-baseline':
          renderer.setProgress(undefined);
          if (message.state === 'Source' || !message.html) {
            renderer.restore();
            state = 'Source';
          } else {
            renderer.apply(message.html, message.state);
            state = message.state;
          }
          return Promise.resolve({ ok: true });
        case 'restore-source': renderer.setProgress(undefined); renderer.restore(); state = 'Source'; return Promise.resolve({ ok: true });
        case 'restore-saved':
          renderer.setProgress(undefined);
          if (saved && state !== 'Stale') { renderer.apply(saved.transformedHtml); state = 'Transformed'; }
          return Promise.resolve({ ok: true });
        case 'forget-saved':
          if (saved?.workId === message.workId) { saved = undefined; renderer.setCanShowTransformed(false); }
          return Promise.resolve({ ok: true });
        case 'set-notes-hidden': renderer.setNotesHidden(message.hidden); return Promise.resolve({ ok: true });
        default: return undefined;
      }
    };
    browser.runtime.onMessage.addListener(listener);
    ctx.onInvalidated(() => {
      browser.runtime.onMessage.removeListener(listener);
      document.querySelector('#canonshifter-indicator')?.remove();
    });

    const restored = await browser.runtime.sendMessage({ type: 'restore', extraction }) as {
      preferences: { paused: boolean; notesHidden: boolean; onboarded: boolean };
      result: { status: 'none' } | { status: 'saved' | 'stale'; record: SavedTransformation };
      generation?: {
        session: GenerationSession;
        html?: string;
        baselineState?: 'Source' | 'Transformed' | 'Unsaved';
        baselineHtml?: string;
      };
    };
    renderer.setNotesHidden(restored.preferences.notesHidden);
    if (!restored.preferences.paused && restored.result.status === 'saved') {
      saved = restored.result.record;
      renderer.setCanShowTransformed(true);
      renderer.apply(saved.transformedHtml);
      state = 'Transformed';
    } else if (restored.result.status === 'stale') {
      saved = restored.result.record;
      renderer.setCanShowTransformed(true);
      renderer.setState('Stale');
      state = 'Stale';
    }
    if (restored.generation?.session.status === 'active') {
      if (restored.generation.baselineState === 'Source') renderer.restore();
      else if (restored.generation.baselineState && restored.generation.baselineHtml) {
        renderer.apply(restored.generation.baselineHtml, restored.generation.baselineState);
      }
      renderer.setProgress(restored.generation.session);
      if (restored.generation.html) renderer.applyPartial(restored.generation.html);
      else renderer.setState('Generating');
      state = 'Generating';
    }
  }
});
