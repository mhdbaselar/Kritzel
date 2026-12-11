import { responses as types, board, limits } from '../../shared/protocol.json';

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const string = (value, length = limits.word) => typeof value === 'string' && value.length <= length;
const integer = (value, min = 0, max = Number.MAX_SAFE_INTEGER) => Number.isInteger(value) && value >= min && value <= max;
const color = value => integer(value, 0, board.colors.length - 1);
const list = (value, max, check) => Array.isArray(value) && value.length <= max && value.every(check);
const player = item => record(item) && string(item.name, limits.name) && integer(item.points) && typeof item.isDrawer === 'boolean' && typeof item.isHost === 'boolean';
const roundPoints = item => record(item) && string(item.name, limits.name) && integer(item.pointsAdded);
const chat = (item, message) => record(item) && string(item.name, limits.name) && string(message, limits.chat) &&
  typeof item.own === 'boolean' && (item.kind === 'player' || item.kind === 'guessed');
const lobby = item => record(item) && string(item.lobbyName, limits.lobbyName) && string(item.inviteId, 36) &&
  integer(item.lobbyID) && typeof item.isPublic === 'boolean' && integer(item.maxPlayers, ...limits.playerCount) &&
  integer(item.currentPlayers, 0, item.maxPlayers) && (item.status === 'waiting' || item.status === 'playing');
const lobbyDetails = item => lobby(item) && integer(item.roundCount, ...limits.roundCount) &&
  integer(item.roundTimer, ...limits.roundTimer) && typeof item.isHost === 'boolean' && typeof item.canChat === 'boolean';
const empty = value => value === null;

/**
 * The payload is validated by response type. Chat messages can also carry sender metadata.
 * @typedef {{type: string, data: *, name?: string, kind?: "player"|"guessed", own?: boolean}} ServerMessage
 */

/** @type {Object<string, function(*, ServerMessage): boolean>} */
const validators = {
  [types.cookie]: data => typeof data === 'string' && /^[a-f0-9-]{36}$/.test(data),
  [types.menu]: data => data === null || (record(data) && data.lostLobby === true),
  [types.lobbyList]: data => Array.isArray(data) && data.every(lobby),
  [types.lobbyInfo]: lobbyDetails,
  [types.showLobbyContent]: lobbyDetails,
  [types.lobbyJoinMenu]: empty,
  [types.lobbyCreateMenu]: empty,
  [types.nameCheck]: data => data === null || typeof data === 'boolean',
  [types.error]: data => data === 'cannotStart' || data === 'chatRejected',
  [types.userList]: data => list(data, limits.playerCount[1], player),
  [types.gameResultList]: data => list(data, limits.playerCount[1], player),
  [types.roundResultList]: data => list(data, 256, roundPoints),
  [types.endRoundResultList]: empty,
  [types.chatMsgList]: data => list(data, limits.history, item => chat(item, item?.msg)),
  [types.chatMsg]: (data, message) => chat(message, data),
  [types.cycleCount]: data => record(data) && integer(data.total, ...limits.roundCount) && integer(data.current, 1, data.total),
  [types.clock]: data => record(data) && (data.timetype === 'End' ? data.time === '' :
    ['NextRound', 'Word', 'Draw'].includes(data.timetype) && integer(data.time, 0, limits.roundTimer[1])),
  [types.drawPermission]: data => typeof data === 'boolean',
  [types.drawAck]: data => integer(data, 1),
  [types.undoAvailable]: data => typeof data === 'boolean',
  [types.choosingWordNotification]: data => string(data, limits.name),
  [types.endChoosingWordNotification]: data => string(data, limits.name),
  [types.wordChoiceList]: data => list(data, 3, item => string(item)),
  [types.removeWordChoiceList]: empty,
  [types.word]: data => string(data),
  [types.initWhiteCanvas]: data => Array.isArray(data) && data.length === 1 && data[0] === 0,
  [types.pointList]: data => list(data, board.width * board.height, point => record(point) &&
    integer(point.x, 0, board.width - 1) && integer(point.y, 0, board.height - 1) && color(point.color)),
  [types.canvas2D]: data => Array.isArray(data) && data.length === board.height && data.every(row =>
    Array.isArray(row) && row.length === board.width && row.every(color))
};

/**
 * Parses and validates incoming frames before exposing their data to the client.
 * @param {unknown} raw WebSocket event data.
 * @returns {?ServerMessage} Validated protocol response, or null for ignored input.
 */
export function readMessage(raw) {
  if (typeof raw !== 'string' || raw.length > 9_000_000) return null;
  try {
    const message = JSON.parse(raw);
    if (!record(message) || !Object.hasOwn(validators, message.type)) return null;
    return validators[message.type](message.data, message) ? message : null;
  } catch {
    return null;
  }
}
