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
    const workId = extraction.workId;
    const story = document.querySelector<HTMLElement>('#chapters .userstuff[role="article"], #chapters .userstuff');
    if (!story) return;
    let saved: SavedTransformation | undefined;
    let state: 'Source' | 'Generating' | 'Transformed' | 'Stale' | 'Unsaved' = 'Source';
    let presentation: 'Source' | 'Transformed' = 'Source';
    let stale = false;
    let paused = false;
    const contentTab = { id: undefined as number | undefined };
    const renderer = new Ao3Renderer(story, document, {
      cancelGeneration: () => { void browser.runtime.sendMessage({ type: 'cancel-transformation' }); },
      showSource: () => { void setPresentation('Source'); },
      showTransformed: () => {
        if (saved && saved.enabled && !stale && !paused) void setPresentation('Transformed');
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
          displayHtml: state === 'Transformed' || state === 'Unsaved' ? renderer.currentHtml() : undefined,
          presentation
        });
        case 'apply':
          if (message.saved) { saved = message.saved; stale = false; presentation = 'Transformed'; renderer.setCanShowTransformed(!paused); }
          if (paused) { renderer.restore(); state = 'Source'; return Promise.resolve({ ok: true }); }
          renderer.apply(message.html, message.unsaved ? 'Unsaved' : 'Transformed');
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
          if (saved?.enabled && presentation === 'Transformed' && !stale && !paused) { renderer.apply(saved.transformedHtml); state = 'Transformed'; }
          return Promise.resolve({ ok: true });
        case 'global-pause-changed':
          paused = message.paused;
          renderer.setProgress(undefined);
          renderer.setCanShowTransformed(Boolean(saved?.enabled) && !stale && !paused);
          if (paused) { renderer.restore(); state = 'Source'; }
          else if (stale) { renderer.setState('Stale'); state = 'Stale'; }
          else if (saved?.enabled && presentation === 'Transformed' && !stale) { renderer.apply(saved.transformedHtml); state = 'Transformed'; }
          return Promise.resolve({ ok: true });
        case 'page-presentation-changed':
          if (message.workId !== extraction.workId) return Promise.resolve({ ok: true });
          presentation = message.presentation;
          if (presentation === 'Source') { renderer.restore(); state = 'Source'; }
          else if (saved?.enabled && !stale && !paused) { renderer.apply(saved.transformedHtml); state = 'Transformed'; }
          return Promise.resolve({ ok: true });
        case 'transformation-enabled-changed':
          if (message.workId !== extraction.workId || !saved) return Promise.resolve({ ok: true });
          saved = { ...saved, enabled: message.enabled };
          renderer.setCanShowTransformed(message.enabled && !stale && !paused);
          if (!message.enabled) { presentation = 'Source'; renderer.restore(); state = 'Source'; }
          else if (message.present && !stale && !paused) { presentation = 'Transformed'; renderer.apply(saved.transformedHtml); state = 'Transformed'; }
          return Promise.resolve({ ok: true });
        case 'forget-saved':
          if (saved?.workId === message.workId) {
            saved = undefined; presentation = 'Source'; renderer.setCanShowTransformed(false); renderer.restore(); state = 'Source';
          }
          return Promise.resolve({ ok: true });
        case 'sync-saved-transformation':
          if (message.workId !== extraction.workId) return Promise.resolve({ ok: true });
          saved = message.saved;
          stale = message.stale;
          presentation = message.presentation;
          renderer.setCanShowTransformed(Boolean(saved?.enabled) && !stale && !paused);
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
      presentation?: 'Source' | 'Transformed';
      tabId?: number;
    };
    contentTab.id = restored.tabId;
    paused = restored.preferences.paused;
    presentation = restored.presentation ?? (restored.result.status === 'saved' && restored.result.record.enabled ? 'Transformed' : 'Source');
    renderer.setNotesHidden(restored.preferences.notesHidden);
    if (restored.result.status === 'saved') {
      saved = restored.result.record;
      renderer.setCanShowTransformed(saved.enabled && !paused);
      if (!restored.preferences.paused && saved.enabled && presentation === 'Transformed') {
        renderer.apply(saved.transformedHtml);
        state = 'Transformed';
      }
    } else if (restored.result.status === 'stale') {
      saved = restored.result.record;
      stale = true;
      renderer.setCanShowTransformed(false);
      if (!paused) {
        renderer.setState('Stale');
        state = 'Stale';
      }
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

    async function setPresentation(next: 'Source' | 'Transformed'): Promise<void> {
      presentation = next;
      if (next === 'Source') { renderer.restore(); state = 'Source'; }
      else if (saved?.enabled && !stale && !paused) { renderer.apply(saved.transformedHtml); state = 'Transformed'; }
      if (contentTab.id) await browser.runtime.sendMessage({ type: 'set-page-presentation', tabId: contentTab.id, workId, presentation: next });
    }
  }
});
