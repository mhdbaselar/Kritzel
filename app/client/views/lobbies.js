import { byId, element } from '../components/dom.js';

/**
 * Renders the current lobby list, including loading, empty and error states.
 * @param {import("../state/game-state.js").GameState} state Current application snapshot.
 * @param {import("../translations/index.js").Translator} t Translator.
 * @param {function(import("../state/game-state.js").LobbySummary): void} join Handles the selected lobby.
 */
export function renderLobbies(state, t, join) {
  const list = byId('lobby-list');
  const status = byId('lobby-list-status');
  const statusKey = {
    loading: 'loadingLobbies',
    error: 'listError',
    ready: state.lobbies.length ? '' : 'emptyLobbies'
  }[state.lobbyListStatus];
  status.hidden = !statusKey;
  status.textContent = statusKey ? t(statusKey) : '';
  list.setAttribute('aria-busy', state.lobbyListStatus === 'loading');

  list.replaceChildren(...state.lobbies.map(lobby => {
    const full = lobby.currentPlayers >= lobby.maxPlayers;
    const card = element('article', 'card lobby-card');
    const tags = element('div', 'tags');
    tags.append(
      element('span', 'tag', t(lobby.isPublic ? 'public' : 'private')),
      element('span', `tag ${lobby.status}`, t(lobby.status))
    );
    const name = element('h2', '', lobby.lobbyName);
    const count = element('p', 'muted', t('occupancy', { current: lobby.currentPlayers, max: lobby.maxPlayers }));
    const button = element('button', 'button primary', t(full ? 'full' : 'join'));
    button.type = 'button';
    button.disabled = full || Boolean(state.pending) || state.connection !== 'connected';
    button.addEventListener('click', () => join(lobby));
    card.append(tags, name, count, button);
    return card;
  }));
}

/**
 * Shows player settings and start controls according to server-provided permissions.
 * @param {import("../state/game-state.js").GameState} state Current application snapshot.
 * @param {import("../translations/index.js").Translator} t Translator.
 */
export function renderWaiting(state, t) {
  const lobby = state.lobby;
  if (!lobby) return;
  byId('room-name').textContent = lobby.lobbyName;
  byId('room-status').textContent = t(!lobby.isHost ? 'waitingForHost' :
    state.players.length < 2 ? 'waitingForPlayers' : 'readyToStart');
  const start = byId('start-game');
  start.hidden = !lobby.isHost;
  start.disabled = state.connection !== 'connected' || state.players.length < 2 || Boolean(state.pending);
  const items = [
    ['visibility', t(lobby.isPublic ? 'public' : 'private')],
    ['roundCount', lobby.roundCount],
    ['roundTimer', lobby.roundTimer],
    ['maxPlayers', lobby.maxPlayers],
    ['dictionary', t('germanDictionary')]
  ];
  byId('room-settings').replaceChildren(...items.map(([label, value]) => {
    const item = element('div');
    item.append(element('dt', '', t(label)), element('dd', '', value));
    return item;
  }));
}
