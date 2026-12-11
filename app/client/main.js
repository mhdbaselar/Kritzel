import './styles/base.css';
import './styles/pages.css';
import './styles/game.css';
import { requests, responses, limits } from '../shared/protocol.json';
import { translate, readPreference, savePreference } from './translations/index.js';
import { byId } from './components/dom.js';
import { initShell } from './components/shell.js';
import { initChat } from './components/chat.js';
import { initToolbar } from './components/toolbar.js';
import { renderPlayers } from './components/players.js';
import { renderLobbies, renderWaiting } from './views/lobbies.js';
import { renderGame } from './views/game.js';
import { createStore, initialState, updateFromMessage } from './state/game-state.js';
import { createConnection, socketUrl } from './network/socket.js';
import { createCanvas } from './drawing/canvas.js';

const storedLanguage = readPreference('language', navigator.language.startsWith('de') ? 'de' : 'en');
const store = createStore(initialState({
  language: storedLanguage === 'de' ? 'de' : 'en',
  username: readPreference('username')
}));
const t = (key, values) => translate(store.get().language, key, values);
const pageUrl = new URL(location.href);
let invitation = pageUrl.searchParams.get('lobby');
let privateLobby = null;
let pendingTimer;
let listTimer;
const privateDialog = byId('private-dialog');
const username = byId('username');
const createForm = byId('create-form');
const privateForm = byId('private-form');

const connection = createConnection({
  url: () => socketUrl(window.KRITZEL_CONFIG?.wsUrl, location.href),
  onStatus(status) {
    const patch = { connection: status };
    if (status === 'disconnected' || status === 'failed') {
      Object.assign(patch, { canDraw: false, canUndo: false, pending: null });
      if (store.get().lobbyListStatus === 'loading') patch.lobbyListStatus = 'error';
    }
    store.update(patch);
  },
  onMessage: receive
});

const renderShell = initShell(language => {
  savePreference('language', language);
  store.update({ language });
}, () => navigate('home'), () => connection.connect());
const board = createCanvas(byId('canvas'), action => connection.send(requests.draw, action));
const renderToolbar = initToolbar(tool => store.update({ tool: { ...store.get().tool, ...tool } }), board.command, t);
const chat = initChat(message => send(requests.addChatMsg, { message }), () => notify('requestTimeout'));

username.value = store.get().username;
username.maxLength = limits.name;
byId('chat-input').maxLength = limits.chat;
for (const name of ['roundCount', 'roundTimer', 'playerCount']) {
  [createForm.elements[name].min, createForm.elements[name].max] = limits[name];
}
createForm.elements.lobbyName.maxLength = limits.lobbyName;
createForm.elements.code.maxLength = limits.code;
privateForm.elements.code.maxLength = limits.code;
byId('invite-note').hidden = !invitation;

/**
 * Applies validated server messages and dispatches drawing payloads directly to the pixel buffer.
 * @param {import("./network/messages.js").ServerMessage} message Validated server response.
 */
function receive(message) {
  const { type, data } = message;
  if (type === responses.canvas2D) return board.snapshot(data);
  if (type === responses.pointList) return board.points(data);
  if (type === responses.drawAck) return board.acknowledge(data);
  if (type === responses.initWhiteCanvas) return board.clear();

  const state = store.get();
  const patch = updateFromMessage(state, message);
  if (type === responses.menu) board.clear();
  if (type === responses.clock && state.pending?.kind === 'start') patch.pending = null;
  if (type === responses.error && data === 'chatRejected') {
    chat.reject();
  }
  if (type === responses.error && data === 'cannotStart') patch.pending = null;
  if (type === responses.lobbyJoinMenu && privateDialog.open) {
    patch.notice = null;
    byId('private-error').textContent = t('joinFailed');
    byId('private-error').hidden = false;
  }
  if (type === responses.showLobbyContent) {
    if (privateDialog.open) privateDialog.close();
    clearInvitation();
  }
  store.update(patch);
  if (type === responses.menu) {
    if (store.get().username) connection.send(requests.setName, { name: store.get().username });
    if (store.get().view === 'lobbies') loadLobbies();
  }
  if (type === responses.lobbyList) {
    clearTimeout(listTimer);
    if (invitation && store.get().view === 'lobbies') {
      const lobby = data.find(item => item.inviteId === invitation);
      clearInvitation();
      if (lobby) join(lobby);
      else notify('inviteMissing');
    }
  }
}

/**
 * Updates the notice region through the central state.
 * @param {string} key Translation key.
 * @param {"error"|"success"} [tone="error"] Visual treatment.
 */
function notify(key, tone = 'error') {
  store.update({ notice: { key, tone } });
}

/**
 * Queues a request or displays the connection error.
 * @param {string} type Protocol request identifier.
 * @param {*} [body] JSON-compatible request body.
 * @returns {boolean} Whether the socket accepted the request for transmission.
 */
function send(type, body) {
  if (connection.send(type, body)) return true;
  notify('offlineAction');
  return false;
}

/**
 * Tracks a single pending lobby action until the server answers or it times out.
 * @param {string} kind UI action name.
 * @param {string} type Protocol request identifier.
 * @param {*} [body] JSON-compatible request body.
 */
function request(kind, type, body) {
  if (store.get().pending || !send(type, body)) return;
  store.update({ pending: { kind }, notice: null });
  clearTimeout(pendingTimer);
  const pending = store.get().pending;
  pendingTimer = setTimeout(() => {
    if (store.get().pending === pending) {
      store.update({ pending: null });
      notify('requestTimeout');
    }
  }, 6500);
}

/**
 * Requests the latest lobby list and records a loading error if the request times out.
 */
function loadLobbies() {
  clearTimeout(listTimer);
  if (connection.send(requests.getLobbyList)) {
    store.update({ lobbyListStatus: 'loading' });
    listTimer = setTimeout(() => store.update({ lobbyListStatus: 'error' }), 6500);
  } else {
    store.update({ lobbyListStatus: 'error' });
  }
}

/**
 * Switches between pre-lobby screens and refreshes the list on entry.
 * @param {"home"|"lobbies"|"create"} view Target screen.
 */
function navigate(view) {
  const state = store.get();
  if (state.lobby || state.pending) return;
  store.update({ view, notice: null });
  if (view === 'lobbies') loadLobbies();
}

/**
 * Consumes the current invitation and removes its query parameter from browser history.
 */
function clearInvitation() {
  if (!invitation) return;
  invitation = null;
  pageUrl.searchParams.delete('lobby');
  history.replaceState(null, '', pageUrl);
  byId('invite-note').hidden = true;
}

/**
 * Joins a public room or opens the code prompt for a private room.
 * @param {import("./state/game-state.js").LobbySummary} lobby Selected lobby.
 */
function join(lobby) {
  if (lobby.currentPlayers >= lobby.maxPlayers) return notify('joinFailed');
  if (lobby.isPublic) {
    request('join', requests.joinLobby, { lobbyID: lobby.lobbyID });
  } else {
    privateLobby = lobby;
    privateForm.reset();
    byId('private-error').hidden = true;
    byId('private-help').textContent = t('privateHelp', { name: lobby.lobbyName });
    privateDialog.showModal();
  }
}

/**
 * Copies the room identifier as a shareable URL and falls back to a selectable input.
 * @returns {Promise<void>}
 */
async function copyInvite() {
  const lobby = store.get().lobby;
  if (!lobby) return;
  const url = new URL(location.href);
  url.searchParams.set('lobby', lobby.inviteId);
  try {
    await navigator.clipboard.writeText(url.href);
    notify('copied', 'success');
  } catch {
    const input = byId('manual-link');
    input.value = url.href;
    byId('invite-dialog').showModal();
    input.select();
  }
}

/**
 * Requests a server-side leave when online. An offline leave discards the resume token before reconnecting.
 */
function leave() {
  if (store.get().connection === 'connected') {
    request('leave', requests.leaveLobby);
  } else {
    connection.forgetSession();
    store.update(updateFromMessage({ ...store.get(), pending: { kind: 'leave' }, notice: null }, { type: responses.menu, data: null }));
    board.clear();
    connection.connect();
  }
}

byId('home-form').addEventListener('submit', event => {
  event.preventDefault();
  const name = username.value.trim();
  if (!name || name.length > limits.name) {
    notify('invalidName');
    username.focus();
    return;
  }
  if (!send(requests.setName, { name })) return;
  savePreference('username', name);
  store.update({ username: name });
  navigate(event.submitter?.value === 'create' ? 'create' : 'lobbies');
});
username.addEventListener('input', () => {
  if (store.get().notice?.key === 'invalidName') store.update({ notice: null });
});

createForm.elements.visibility.addEventListener('change', () => {
  const isPrivate = createForm.elements.visibility.value === 'private';
  byId('create-code').hidden = !isPrivate;
  createForm.elements.code.required = isPrivate;
});
createForm.addEventListener('submit', event => {
  event.preventDefault();
  const { lobbyName, roundCount, roundTimer, playerCount, visibility, code } = Object.fromEntries(new FormData(createForm));
  if (!lobbyName.trim() || (visibility === 'private' && !code.trim())) return notify('invalidLobby');
  request('create', requests.createLobby, {
    lobbyName, roundCount: Number(roundCount), roundTimer: Number(roundTimer), playerCount: Number(playerCount),
    isPublic: visibility === 'public', code
  });
});

privateForm.addEventListener('submit', event => {
  event.preventDefault();
  const code = privateForm.elements.code.value.trim();
  if (!code || !privateLobby) return;
  byId('private-error').hidden = true;
  request('join', requests.joinLobby, { lobbyID: privateLobby.lobbyID, code });
});
document.querySelector('[data-close-dialog]').addEventListener('click', () => privateDialog.close());

byId('refresh').addEventListener('click', loadLobbies);
byId('random').addEventListener('click', () => request('join', requests.joinRandomLobby));
byId('start-game').addEventListener('click', () => request('start', requests.startGame));
byId('back-to-room').addEventListener('click', () => store.update({ view: 'waiting' }));
for (const button of document.querySelectorAll('[data-open]')) {
  button.addEventListener('click', () => navigate(button.dataset.open));
}
for (const button of document.querySelectorAll('[data-copy]')) button.addEventListener('click', copyInvite);
for (const button of document.querySelectorAll('[data-leave]')) button.addEventListener('click', leave);
for (const button of document.querySelectorAll('[data-panel-target]')) {
  button.addEventListener('click', () => store.update({ panel: button.dataset.panelTarget }));
}

/**
 * Dispatches state changes to the shell, lobby, canvas, and game renderers.
 * @param {import("./state/game-state.js").GameState} state Current state.
 * @param {Partial<import("./state/game-state.js").GameState>} [previous] Snapshot before the patch.
 */
function render(state, previous = {}) {
  const languageChanged = state.language !== previous.language;
  const connectionChanged = state.connection !== previous.connection;
  renderShell(state, previous, t);
  if (languageChanged || state.lobbies !== previous.lobbies || state.lobbyListStatus !== previous.lobbyListStatus ||
      connectionChanged || Boolean(state.pending) !== Boolean(previous.pending)) {
    renderLobbies(state, t, join);
    byId('refresh').disabled = state.connection !== 'connected' || state.lobbyListStatus === 'loading';
    byId('random').disabled = state.connection !== 'connected' || Boolean(state.pending);
    createForm.querySelector('button[type="submit"]').disabled = state.connection !== 'connected' || Boolean(state.pending);
    privateForm.querySelector('button[type="submit"]').disabled = state.connection !== 'connected' || Boolean(state.pending);
  }
  if (languageChanged || state.players !== previous.players) {
    renderPlayers(byId('room-players'), state.players, t);
    renderPlayers(byId('game-players'), state.players, t);
  }
  if (languageChanged || state.lobby !== previous.lobby || state.players !== previous.players ||
      state.view !== previous.view || connectionChanged || state.pending !== previous.pending) renderWaiting(state, t);

  const canDraw = state.connection === 'connected' && state.canDraw;
  const drawingChanged = state.canDraw !== previous.canDraw || state.tool !== previous.tool || connectionChanged;
  if (drawingChanged) {
    const { tool, color, sizes } = state.tool;
    board.configure(canDraw, { tool, color, thickness: sizes[tool] ?? sizes.pen });
  }
  if (drawingChanged || languageChanged || state.canUndo !== previous.canUndo) {
    renderToolbar(state.tool, canDraw, state.canUndo);
  }
  renderGame(state, previous, t, word => send(requests.setWord, word));
  if (languageChanged || state.chat !== previous.chat || state.canChat !== previous.canChat || connectionChanged ||
      state.phase !== previous.phase || state.panel !== previous.panel || state.view !== previous.view) {
    chat.render(state, previous, t);
  }
}

store.subscribe(render);
render(store.get());
connection.connect();
