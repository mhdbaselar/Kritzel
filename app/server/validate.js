const { requests, board, limits } = require('../shared/protocol.json');

const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const text = (value, max) => typeof value === 'string' && value.length <= max && value.trim().length > 0;
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const color = (value) => integer(value, 0, board.colors.length - 1);

/**
 * Checks the fields used by the selected drawing tool.
 * @param {unknown} action Candidate drawing command.
 * @returns {boolean} Whether it can safely reach board operations.
 */
function validDraw(action) {
  if (!record(action)) return false;
  const { tool, x, y, thickness } = action;
  if (action.sequence !== undefined && !integer(action.sequence, 1, Number.MAX_SAFE_INTEGER)) return false;
  if (tool === 'clear' || tool === 'undo') return true;
  const onBoard = integer(x, 0, board.width - 1) && integer(y, 0, board.height - 1);
  if (tool === 'fill') return onBoard && color(action.color);
  if (tool !== 'pen' && tool !== 'eraser') return false;
  if (x === null && y === null) return true;
  return onBoard && board.sizes[tool].includes(thickness) && (tool === 'eraser' || color(action.color));
}

/**
 * Normalizes numeric form values and validates the room settings.
 * @param {unknown} options Candidate settings.
 * @returns {?import("./game/lobby.js").LobbySettings} Validated settings or null.
 */
function lobbyOptions(options) {
  if (!record(options)) return null;
  const { isPublic, lobbyName, code } = options;
  if (typeof isPublic !== 'boolean' || !text(lobbyName, limits.lobbyName) ||
      (!isPublic && !text(code, limits.code))) return null;

  const settings = { isPublic, lobbyName: lobbyName.trim(), code: isPublic ? null : code.trim() };
  for (const key of ['roundCount', 'roundTimer', 'playerCount']) {
    const raw = options[key];
    const value = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : raw;
    if (!integer(value, ...limits[key])) return null;
    settings[key] = value;
  }
  return settings;
}

const withoutBody = new Set([
  requests.getCanvas, requests.getAllChatMsg, requests.getUserList, requests.getReconnectData,
  requests.startGame, requests.getLobbyList, requests.leaveLobby, requests.joinRandomLobby
]);

/**
 * Parses a WebSocket request without allowing malformed input to escape as an exception.
 * @param {string|Buffer} raw Text frame received by ws.
 * @returns {{type: string, body?: *, rejectedSequence?: number}|{error: string}|null} Action, tagged rejection, form error, or ignored input.
 */
function readRequest(raw) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!record(parsed)) return null;
  const { messageType: type, messageBody: body } = parsed;
  if (withoutBody.has(type)) return { type };

  switch (type) {
    case requests.draw:
      if (validDraw(body)) return { type, body };
      return integer(body?.sequence, 1, Number.MAX_SAFE_INTEGER) ? { type, rejectedSequence: body.sequence } : null;
    case requests.setWord:
      return text(body, limits.word) ? { type, body } : null;
    case requests.setName:
      return text(body?.name, limits.name) ? { type, body: body.name.trim() } : { error: 'nameCheck' };
    case requests.addChatMsg:
      return text(body?.message, limits.chat) ? { type, body: body.message.trim() } : null;
    case requests.createLobby: {
      const options = lobbyOptions(body);
      return options ? { type, body: options } : { error: 'lobbyCreateMenu' };
    }
    case requests.joinLobby:
      if (!integer(body?.lobbyID, 0, Number.MAX_SAFE_INTEGER) ||
          (body.code != null && (typeof body.code !== 'string' || body.code.length > limits.code))) {
        return { error: 'lobbyJoinMenu' };
      }
      return { type, body: { lobbyID: body.lobbyID, code: body.code?.trim() } };
    default:
      return null;
  }
}

module.exports = { readRequest, validDraw, lobbyOptions };
