import { byId, element } from './dom.js';

/**
 * @typedef {import("../state/game-state.js").GameState} GameState
 * @typedef {import("../translations/index.js").Translator} Translator
 * @typedef {{render: function(GameState, Partial<GameState>, Translator): void, reject: function(): void}} ChatControls
 */

/**
 * Binds the native chat form and maintains draft, acknowledgment and scroll state.
 * @param {function(string): boolean} send Queues the user's message when connected.
 * @param {function(): void} onSendFailure Reports a missing server acknowledgment.
 * @returns {ChatControls} Incremental renderer and rejection handler.
 */
export function initChat(send, onSendFailure) {
  const input = byId('chat-input');
  const feed = byId('chat-feed');
  const form = byId('chat-form');
  const submit = form.querySelector('button');
  const viewport = window.visualViewport;
  let composing = false;
  let pending = null;
  let follow = true;

  input.addEventListener('compositionstart', () => { composing = true; });
  input.addEventListener('compositionend', () => { composing = false; });
  input.addEventListener('focus', revealInput);
  (viewport || window).addEventListener('resize', revealInput);
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && (composing || event.isComposing || event.keyCode === 229)) event.preventDefault();
  });
  feed.addEventListener('scroll', () => {
    if (feed.clientHeight) follow = feed.scrollHeight - feed.clientHeight - feed.scrollTop <= 24;
  });

  /** Clears the pending acknowledgment timer so another message can be submitted. */
  function unlock() {
    if (pending) clearTimeout(pending.timer);
    pending = null;
    submit.disabled = false;
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    const message = input.value.trim();
    if (composing || !message || pending) return;
    if (!send(message)) return;
    submit.disabled = true;
    pending = {
      message,
      timer: setTimeout(() => {
        unlock();
        onSendFailure();
      }, 4500)
    };
  });

  /** Keeps the latest message in view while the reader is following the chat. */
  function scroll() {
    if (follow && feed.clientHeight) feed.scrollTop = feed.scrollHeight;
  }

  /**
   * Keeps the focused composer reachable when a mobile keyboard shrinks the visual viewport.
   */
  function revealInput() {
    if (document.activeElement !== input) return;
    requestAnimationFrame(() => {
      if (document.activeElement !== input || !input.getClientRects().length) return;
      const { top, bottom } = input.getBoundingClientRect();
      const visibleTop = viewport?.offsetTop ?? 0;
      const visibleBottom = visibleTop + (viewport?.height ?? window.innerHeight);
      if (top < visibleTop + 8 || bottom > visibleBottom - 8) input.scrollIntoView({ block: 'center' });
    });
  }

  /**
   * @param {import("../state/game-state.js").ChatMessage} message Chat entry.
   * @param {Translator} t Translator.
   * @returns {string} Text used for the chat preview or guess feedback.
   */
  function description(message, t) {
    if (message.kind === 'guessed') return message.own ? t('guessedSelf') : t('guessedPlayer', { name: message.name });
    return `${message.own ? t('you') : message.name}: ${message.msg}`;
  }

  /**
   * @param {import("../state/game-state.js").ChatMessage} message Chat entry.
   * @param {Translator} t Translator.
   * @returns {HTMLElement} Safely rendered chat item.
   */
  function messageNode(message, t) {
    const row = element('p', `chat-message ${message.kind}`);
    if (message.kind === 'guessed') {
      row.textContent = `✓ ${description(message, t)}`;
    } else {
      row.append(element('strong', '', `${message.own ? t('you') : message.name}: `), document.createTextNode(message.msg));
    }
    return row;
  }

  return {
    /**
     * Updates the visible history and controls without replacing the input or its draft.
     * @param {GameState} state Current application state.
     * @param {Partial<GameState>} previous Prior render state.
     * @param {Translator} t Translator.
     */
    render(state, previous, t) {
      const languageChanged = state.language !== previous.language;
      if (state.connection !== 'connected') unlock();
      if (state.chat !== previous.chat || languageChanged) {
        const last = state.chat.at(-1);
        const append = (previous.chat?.length || 0) > 0 && state.chat.length >= previous.chat.length && state.chat.at(-2) === previous.chat.at(-1);
        if (append && !languageChanged) {
          if (state.chat.length === previous.chat.length) {
            const removedHeight = feed.firstElementChild.getBoundingClientRect().height;
            feed.firstElementChild.remove();
            if (!follow) feed.scrollTop -= removedHeight;
          }
          feed.append(messageNode(last, t));
        } else {
          feed.replaceChildren(...state.chat.map(message => messageNode(message, t)));
          if (!last) feed.append(element('p', 'muted', t('chatEmpty')));
        }
        if (last?.own && pending && (last.kind === 'guessed' || last.msg === pending.message)) {
          if (input.value.trim() === pending.message) input.value = '';
          unlock();
        }
        byId('chat-preview-text').textContent = last ? description(last, t) : t('chatEmpty');
        scroll();
      }
      const guesser = state.phase === 'Draw' && !state.canDraw;
      input.placeholder = t(guesser ? 'guessInput' : 'chatInput');
      byId('chat-label').textContent = input.placeholder;
      byId('chat-locked').hidden = state.canChat;
      input.readOnly = !state.canChat || state.connection !== 'connected';
      submit.disabled = Boolean(pending) || input.readOnly;
      if (state.panel !== previous.panel || state.view !== previous.view) requestAnimationFrame(scroll);
      if (previous.lobby && !state.lobby) {
        unlock();
        input.value = '';
        follow = true;
      }
    },
    /** Unlocks the composer after a server rejection and keeps the unsent draft. */
    reject() {
      unlock();
    }
  };
}
