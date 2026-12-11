import { byId } from './dom.js';
import { localize, readPreference, savePreference } from '../translations/index.js';

/**
 * Keeps the persistent header, status region and active view in sync with the store.
 * @param {function(string): void} onLanguage Receives the selected UI language.
 * @param {function(): void} onHome Returns to the home view.
 * @param {function(): void} onRetry Restarts the WebSocket connection attempts.
 * @returns {function(import("../state/game-state.js").GameState, Partial<import("../state/game-state.js").GameState>, import("../translations/index.js").Translator): void}
 *   Updates the active view and header without replacing form inputs.
 */
export function initShell(onLanguage, onHome, onRetry) {
  const language = byId('language');
  const theme = byId('theme');
  const media = matchMedia('(prefers-color-scheme: dark)');
  let mode = readPreference('theme');

  /** Applies the stored theme or system preference and exposes the toggle state. */
  function applyTheme() {
    const dark = mode === 'dark' || (!mode && media.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    theme.setAttribute('aria-pressed', dark);
  }

  theme.addEventListener('click', () => {
    mode = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    savePreference('theme', mode);
    applyTheme();
  });
  media.addEventListener('change', applyTheme);
  applyTheme();
  language.addEventListener('change', () => onLanguage(language.value));
  byId('home-button').addEventListener('click', onHome);
  byId('retry').addEventListener('click', onRetry);

  return (state, previous, t) => {
    if (state.language !== previous.language) {
      document.documentElement.lang = state.language;
      language.value = state.language;
      localize(document, state.language);
    }
    if (state.view !== previous.view) {
      for (const section of document.querySelectorAll('[data-view]')) {
        section.hidden = section.dataset.view !== state.view;
        if (!section.hidden && previous.view) section.querySelector('h1')?.focus({ preventScroll: true });
      }
      window.scrollTo(0, 0);
    }
    byId('home-button').disabled = Boolean(state.lobby);
    if (state.connection !== previous.connection || state.language !== previous.language) {
      byId('connection').dataset.status = state.connection;
      byId('connection-label').textContent = t(state.connection);
      byId('retry').hidden = state.connection !== 'failed';
    }
    if (state.notice !== previous.notice || state.language !== previous.language) {
      const notice = byId('notice');
      notice.hidden = !state.notice;
      notice.textContent = state.notice ? t(state.notice.key) : '';
      notice.dataset.tone = state.notice?.tone || 'error';
    }
  };
}
