import { responses as types, limits, board } from '../../shared/protocol.json';

/**
 * @typedef {{msg: string, name: string, own: boolean, kind: "player"|"guessed"}} ChatMessage
 * @typedef {{name: string, points: number, isDrawer: boolean, isHost: boolean}} Player
 * @typedef {{lobbyID: number, inviteId: string, lobbyName: string, isPublic: boolean, currentPlayers: number, maxPlayers: number, status: "waiting"|"playing"}} LobbySummary
 * @typedef {LobbySummary & {roundCount: number, roundTimer: number, isHost: boolean, canChat: boolean}} LobbyDetails
 * @typedef {{pen: number, eraser: number}} BrushSizes
 * @typedef {{tool: "pen"|"eraser"|"fill", color: number, thickness: number}} Brush
 * @typedef {{tool: Brush["tool"], color: number, sizes: BrushSizes}} DrawingTools
 * @typedef {{time: number|"", timetype: "NextRound"|"Word"|"Draw"|"End"}} Clock
 * @typedef {{name: string, pointsAdded: number}} TurnScore
 * @typedef {"waiting"|"NextRound"|"Word"|"Draw"|"End"} Phase
 */

/**
 * @typedef {object} RoundState
 * @property {Player[]} players Latest server scoreboard.
 * @property {Phase} phase Current server phase.
 * @property {?Clock} clock Latest countdown value.
 * @property {?{current: number, total: number}} cycle Current and configured cycle count.
 * @property {boolean} canDraw Server permission to draw this turn.
 * @property {boolean} canUndo Server-reported history availability.
 * @property {ChatMessage[]} chat Ordered visible chat history.
 * @property {boolean} canChat Whether the player can submit chat messages.
 * @property {string[]} choices Private word options for the drawer.
 * @property {string} choosing Name of the player choosing a word.
 * @property {string} word Role-appropriate hint, current word, or revealed answer.
 * @property {?TurnScore[]} roundResults Points awarded on the last turn.
 * @property {?Player[]} gameResults Final rankings, when available.
 */

/**
 * @typedef {RoundState & {language: string, username: string, view: string, connection: string,
 *   panel: string, lobbies: LobbySummary[], lobbyListStatus: string, lobby: ?LobbyDetails,
 *   tool: DrawingTools, notice: ?{key: string, tone?: string}, pending: ?{kind: string}} GameState
 */

/**
 * @returns {RoundState} Fresh per-game fields.
 */
const game = () => ({
  players: [], phase: 'waiting', clock: null, cycle: null, canDraw: false, canUndo: false,
  chat: [], canChat: true, choices: [], choosing: '', word: '', roundResults: null, gameResults: null
});

/**
 * Creates the initial client state before opening the connection.
 * @param {Partial<GameState>} [preferences] Optional initial values, usually language and username.
 * @returns {GameState}
 */
export function initialState(preferences = {}) {
  return {
    ...game(),
    language: 'de', username: '', view: 'home', connection: 'connecting', panel: 'game',
    lobbies: [], lobbyListStatus: 'idle', lobby: null, tool: { tool: 'pen', color: 1, sizes: { ...board.defaultSizes } },
    notice: null, pending: null, ...preferences
  };
}

/**
 * Maps a validated response to the fields that need to change, without mutating state.
 * @param {GameState} state Previous client state.
 * @param {import("../network/messages.js").ServerMessage} message Validated server response.
 * @returns {Partial<GameState>} State patch.
 */
export function updateFromMessage(state, message) {
  const data = message.data;
  switch (message.type) {
    case types.cookie:
      return { ...game(), connection: state.connection };
    case types.menu: {
      const returning = state.lobby || state.pending?.kind === 'leave';
      const lost = Boolean(data?.lostLobby || (state.lobby && state.pending?.kind !== 'leave'));
      return {
        ...game(), connection: 'connected', lobby: null, pending: null,
        view: returning || lost ? 'lobbies' : state.view,
        notice: lost ? { key: 'lostLobby' } : state.notice
      };
    }
    case types.showLobbyContent: {
      const restored = Boolean(state.lobby && state.connection !== 'connected');
      const view = state.phase === 'End' ? 'final' : state.phase === 'waiting' ? 'waiting' : 'game';
      return { connection: 'connected', lobby: data, canChat: data.canChat, pending: null, view, panel: 'game',
        notice: restored ? { key: 'restored', tone: 'success' } : null };
    }
    case types.lobbyInfo:
      return { lobby: data, canChat: data.canChat };
    case types.lobbyList:
      return { lobbies: data, lobbyListStatus: 'ready' };
    case types.userList:
      return { players: data };
    case types.chatMsgList:
      return { chat: data };
    case types.chatMsg:
      return {
        chat: [...state.chat, { msg: data, name: message.name, own: message.own, kind: message.kind }].slice(-limits.history),
        canChat: !(message.kind === 'guessed' && message.own) && state.canChat
      };
    case types.cycleCount:
      return { cycle: data };
    case types.clock: {
      if (data.timetype === state.phase) return { clock: data };
      const patch = { phase: data.timetype, clock: data };
      if (data.timetype !== 'Draw') Object.assign(patch, { canDraw: false, canUndo: false, canChat: true });
      if (data.timetype !== 'Word') Object.assign(patch, { choices: [], choosing: '' });
      if (data.timetype === 'NextRound' && state.phase === 'End') Object.assign(patch, { word: '', roundResults: null, gameResults: null });
      if (state.lobby && state.connection === 'connected') {
        patch.view = data.timetype === 'End' ? 'final' : 'game';
      }
      return patch;
    }
    case types.wordChoiceList:
      return { choices: data, word: '', ...(data.length ? { panel: 'game' } : {}) };
    case types.removeWordChoiceList:
      return { choices: [] };
    case types.choosingWordNotification:
      return { choosing: data, word: '' };
    case types.endChoosingWordNotification:
      return { choosing: '' };
    case types.word:
      return { word: data ?? '' };
    case types.drawPermission:
      return data ? { canDraw: true } : { canDraw: false, canUndo: false };
    case types.undoAvailable:
      return { canUndo: data };
    case types.roundResultList:
      return { roundResults: data };
    case types.endRoundResultList:
      return { roundResults: null, word: '' };
    case types.gameResultList:
      return { gameResults: data };
    case types.lobbyJoinMenu:
      return { pending: null, notice: { key: 'joinFailed' } };
    case types.lobbyCreateMenu:
      return { pending: null, notice: { key: 'invalidLobby' } };
    case types.nameCheck:
      return data ? {} : { view: 'home', notice: { key: 'invalidName' } };
    case types.error:
      return { notice: { key: data } };
    default:
      return {};
  }
}

/**
 * Creates a store with synchronous subscriptions and shallow field comparison.
 * @param {GameState} state Initial snapshot.
 * @returns {{get: function(): GameState, update: function(Partial<GameState>): void, subscribe: function(function(GameState, GameState): void): function(): void}} Snapshot access, patch updates and removable subscriptions.
 */
export function createStore(state) {
  const listeners = new Set();
  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    update(patch) {
      if (!Object.keys(patch).some(key => state[key] !== patch[key])) return;
      const previous = state;
      state = { ...state, ...patch };
      for (const listener of listeners) listener(state, previous);
    }
  };
}
