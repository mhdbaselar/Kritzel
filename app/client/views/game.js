import { byId, element } from '../components/dom.js';
import { renderScores } from '../components/players.js';

/**
 * Changes a text node only when its value changes, keeping live-region announcements tied to new information.
 * @param {HTMLElement} node Target element.
 * @param {string} value Plain text to display.
 */
function setText(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

/**
 * Updates the current game view without rebuilding players, chat or the canvas on clock ticks.
 * @param {import("../state/game-state.js").GameState} state Current snapshot.
 * @param {Partial<import("../state/game-state.js").GameState>} previous Prior snapshot.
 * @param {import("../translations/index.js").Translator} t Translator.
 * @param {function(string): void} selectWord Sends a selected option for server validation.
 */
export function renderGame(state, previous, t, selectWord) {
  const drawer = state.players.find(player => player.isDrawer)?.name || '';
  const playing = state.phase === 'Draw';
  const prompt = state.canDraw ? t('drawWord', { word: state.word }) :
    state.phase === 'Word' ? (state.choices.length ? t('chooseWord') : t('choosingWord', { name: state.choosing || drawer })) :
      playing && drawer ? t('guessWord', { name: drawer }) : t('betweenRounds');
  setText(byId('game-prompt'), prompt);
  const hint = byId('game-hint');
  const masked = playing && !state.canDraw ? state.word : '';
  setText(hint, masked);
  hint.hidden = !masked;
  if (masked) hint.setAttribute('aria-label', `${t('hint')}: ${masked}`);
  setText(byId('game-room'), state.lobby?.lobbyName || '');
  setText(byId('game-round'), state.cycle ? t('round', state.cycle) : '');
  const seconds = state.clock?.time;
  const time = Number.isInteger(seconds)
    ? `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`
    : '—';
  setText(byId('timer'), time);
  byId('timer').classList.toggle('urgent', playing && seconds <= 10);
  setText(byId('game-count'), `${t('players')} · ${state.players.length}`);

  const layout = byId('game-layout');
  layout.dataset.panel = state.panel;
  layout.dataset.drawing = String(state.canDraw && state.connection === 'connected');
  for (const button of document.querySelectorAll('[data-nav]')) {
    if (state.panel === button.dataset.nav) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
  }

  const picker = byId('word-picker');
  if (state.choices !== previous.choices || state.connection !== previous.connection) {
    picker.hidden = state.choices.length === 0;
    byId('word-choices').replaceChildren(...state.choices.map(word => {
      const button = element('button', 'button', word);
      button.type = 'button';
      button.disabled = state.connection !== 'connected';
      button.addEventListener('click', () => selectWord(word));
      return button;
    }));
  }
  const choicesOpened = !previous.choices?.length || previous.connection !== 'connected' || previous.view !== 'game';
  if (!picker.hidden && state.connection === 'connected' && state.view === 'game' && choicesOpened) {
    const heading = byId('word-picker-heading');
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: 'nearest' });
  }

  if (state.word !== previous.word || state.roundResults !== previous.roundResults ||
      state.gameResults !== previous.gameResults || state.language !== previous.language) {
    byId('round-results').hidden = state.roundResults === null;
    const answer = state.word ? t('revealedWord', { word: state.word }) : '';
    setText(byId('round-answer'), answer);
    setText(byId('final-answer'), answer);
    renderScores(byId('round-scores'), state.roundResults, 'pointsAdded', t);
    renderScores(byId('last-scores'), state.roundResults, 'pointsAdded', t);
    byId('last-turn').hidden = !state.roundResults?.length;
    renderScores(byId('final-scores'), state.gameResults, 'points', t);
    setText(byId('winner'), state.gameResults?.length ? t('winner', { name: state.gameResults[0].name }) : '');
  }
}
