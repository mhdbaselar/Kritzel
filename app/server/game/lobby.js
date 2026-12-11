const { randomUUID } = require('node:crypto');
const Board = require('./board');
const Chat = require('./chat');
const Game = require('./game');
const { board, responses } = require('../../shared/protocol.json');

/**
 * Owns membership, settings and the per-room board, chat and game.
 * @typedef {import("../users/client.js")} Client
 * @typedef {{isPublic: boolean, code: ?string, lobbyName: string, roundCount: number, roundTimer: number, playerCount: number}} LobbySettings
 * @typedef {{lobbyID: number, inviteId: string, lobbyName: string, isPublic: boolean, currentPlayers: number, maxPlayers: number, status: "waiting"|"playing"}} LobbySummary
 * @typedef {{tool: "pen"|"eraser"|"fill"|"clear"|"undo", x?: ?number, y?: ?number, color?: number, thickness?: number}} DrawAction
 */
module.exports = class Lobby {
  uid = randomUUID();
  players = [];
  board = new Board(board.width, board.height, 0);
  chat = new Chat();
  #game;
  #deleteTimer;

  /**
   * @param {import("../tinyserver.js")} server Lobby message transport.
   * @param {number} id Server-local lobby identifier.
   * @param {LobbySettings} settings Validated configuration.
   */
  constructor(server, id, settings) {
    this.id = id;
    this.settings = settings;
    this.#game = new Game(server, this.board, this.players);
  }

  /**
   * @returns {LobbySummary} Shareable data for the lobby list.
   */
  get summary() {
    const { lobbyName, isPublic, playerCount } = this.settings;
    return {
      lobbyID: this.id, inviteId: this.uid, lobbyName, isPublic,
      currentPlayers: this.players.length, maxPlayers: playerCount, status: this.#game.status
    };
  }

  /**
   * @param {Client} player Recipient of the lobby metadata.
   * @returns {LobbySummary & {roundCount: number, roundTimer: number, isHost: boolean, canChat: boolean}} Settings and the recipient's permissions.
   */
  details(player) {
    return {
      ...this.summary,
      roundCount: this.settings.roundCount,
      roundTimer: this.settings.roundTimer,
      isHost: this.players[0] === player,
      canChat: this.#game.canChat(player)
    };
  }

  /**
   * Starts a game for the host when at least two players are present.
   * @param {Client} player Requesting player.
   * @returns {boolean} Whether a game started.
   */
  start(player) {
    if (this.players[0] !== player || this.players.length < 2 || this.#game.status !== 'waiting') return false;
    this.#game.start(this.settings.roundCount, this.settings.roundTimer);
    return true;
  }

  /**
   * @returns {boolean} Whether another player can join or resume.
   */
  get hasSpace() {
    return this.players.length < this.settings.playerCount;
  }

  /**
   * Adds a player and cancels pending expiry of an empty lobby.
   * @param {Client} player Joining or resuming player.
   */
  add(player) {
    clearTimeout(this.#deleteTimer);
    this.players.push(player);
    this.#game.addPlayer(player);
  }

  /**
   * Removes an active member and schedules expiry after the last player leaves.
   * @param {Client} player Departing player.
   * @param {boolean} retainScore Whether this is a resumable disconnect.
   * @param {function(): void} whenEmpty Called if the lobby remains empty until expiry.
   */
  remove(player, retainScore, whenEmpty) {
    const index = this.players.indexOf(player);
    if (index === -1) return;
    this.players.splice(index, 1);
    this.#game.removePlayer(player, retainScore);
    if (this.players.length === 0) {
      this.#deleteTimer = setTimeout(() => {
        this.#game.dispose();
        whenEmpty();
      }, 180_000);
      this.#deleteTimer.unref();
    }
  }

  /**
   * Applies a validated drawing action only for the current drawer.
   * @param {Client} player Requesting player.
   * @param {DrawAction} action Validated logical drawing command.
   * @returns {?string} Snapshot response type for a changed fill, clear or undo, otherwise null.
   */
  draw(player, action) {
    if (!this.#game.canDraw(player)) return null;
    const { tool, x, y, color, thickness } = action;
    if (tool === 'clear') return this.board.clear() ? responses.initWhiteCanvas : null;
    if (tool === 'undo') return this.board.undo() ? responses.canvas2D : null;
    if (tool === 'fill') return this.board.fill(x, y, color) ? responses.canvas2D : null;
    if (tool === 'eraser') this.board.erase(x, y, thickness);
    if (tool === 'pen') this.board.draw(x, y, color, thickness);
    return null;
  }

  /**
   * Completes a stroke when the drawer's connection is replaced. Other players' reconnects leave it active.
   * @param {Client} player Player whose connection is being replaced.
   */
  endStroke(player) {
    if (this.#game.canDraw(player)) this.board.endStroke();
  }

  /**
   * Checks chat permission and separates ordinary messages from accepted guesses.
   * @param {Client} player Sender.
   * @param {string} message Validated Unicode text.
   * @returns {"sent"|"guessed"|"rejected"} Result used by the transport to acknowledge the input.
   */
  addMessage(player, message) {
    if (!this.#game.canChat(player)) return 'rejected';
    const now = new Date();
    if (this.#game.checkAnswer(message)) {
      return this.#game.addAnswer(player, now, this.chat) ? 'guessed' : 'rejected';
    }
    this.chat.addMessage(player.getCid(), message, now, player.getName());
    return 'sent';
  }

  /**
   * @param {string} word Requested dictionary choice.
   * @param {Client} player Requesting player.
   */
  setWord(word, player) {
    this.#game.setWord(word, player);
  }

  /**
   * Publishes the updated player list to the lobby.
   */
  sendUserList() {
    this.#game.sendUserList();
  }

  /**
   * @param {Client} player Recipient of the current role-specific game state.
   */
  sendReconnectData(player) {
    this.#game.sendReconnectData(player);
  }
};
