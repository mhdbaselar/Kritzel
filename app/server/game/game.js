const Dictionary = require('./dictionary');
const { responses } = require('../../shared/protocol.json');

/**
 * Runs the lobby turn lifecycle, word selection and scoring.
 * @typedef {import("../users/client.js")} Client
 * @typedef {{name: string, points: number, isDrawer: boolean, isHost: boolean}} PlayerResult
 * @typedef {{name: string, pointsAdded: number}} RoundResult
 */
module.exports = class Game {
  #server;
  #board;
  #players;
  #dictionary = new Dictionary();
  /** @type {WeakMap<Client, number>} */
  #scores = new WeakMap();
  #answers = new Map();
  #queue = [];
  #phase = 'waiting';
  #time = 0;
  #timer;
  #drawer = null;
  #word = '';
  #hint = [];
  #revealOrder = [];
  #choices = [];
  #roundResults = [];
  /** @type {PlayerResult[]} */
  #finalResults = [];
  #cycle = 0;
  #totalCycles = 0;
  #drawSeconds = 0;

  /**
   * @param {import("../tinyserver.js")} server Message transport.
   * @param {import("./board.js")} board Authoritative lobby raster.
   * @param {Client[]} players Live membership array in join order.
   */
  constructor(server, board, players) {
    this.#server = server;
    this.#board = board;
    this.#players = players;
  }

  /**
   * @returns {"waiting"|"playing"} Status shown in the lobby list.
   */
  get status() {
    return this.#phase === 'waiting' || this.#phase === 'End' ? 'waiting' : 'playing';
  }

  /**
   * Resets the board and scores and schedules the first turn.
   * @param {number} cycles Number of passes through the drawer queue.
   * @param {number} seconds Drawing time per turn.
   */
  start(cycles, seconds) {
    this.#scores = new WeakMap();
    this.#answers.clear();
    this.#cycle = 1;
    this.#totalCycles = cycles;
    this.#drawSeconds = seconds;
    this.#queue = [...this.#players];
    this.#roundResults = [];
    this.#finalResults = [];
    this.#word = '';
    this.#drawer = null;
    this.#board.reset();
    this.#broadcast(responses.initWhiteCanvas, [0]);
    this.#sendCycle();
    this.sendUserList();
    this.#waitForTurn();
  }

  /**
   * Completes the departing drawer's stroke. Scores remain associated with the player session.
   * @param {Client} player Departing player.
   */
  removePlayer(player) {
    if (player === this.#drawer) this.#board.endStroke();
  }

  /**
   * Cancels the current phase countdown before the lobby is discarded.
   */
  dispose() {
    clearInterval(this.#timer);
  }

  /**
   * Starts the next phase and broadcasts its clock immediately.
   * @param {"NextRound"|"Word"|"Draw"} phase New phase.
   * @param {number} seconds Initial seconds remaining.
   * @param {function(number): void} onTick Receives the remaining time after each tick.
   */
  #countdown(phase, seconds, onTick) {
    this.dispose();
    this.#phase = phase;
    this.#time = seconds;
    this.#sendClock();
    this.#timer = setInterval(() => {
      this.#time--;
      this.#sendClock();
      onTick(this.#time);
    }, 1000);
  }

  /**
   * Publishes the intermission clock and advances when it reaches zero.
   */
  #waitForTurn() {
    this.#countdown('NextRound', 5, (remaining) => {
      if (remaining === 0) this.#nextTurn();
    });
  }

  /**
   * Selects the next connected drawer or advances the cycle when the queue is empty.
   * A disconnected player keeps their slot until they reach the head of the queue.
   */
  #nextTurn() {
    while (this.#queue.length && !this.#players.includes(this.#queue[0])) this.#queue.shift();
    if (this.#queue.length === 0) {
      if (this.#cycle === this.#totalCycles || this.#players.length === 0) {
        this.#finish();
        return;
      }
      this.#queue = [...this.#players];
      this.#cycle++;
      this.#sendCycle();
    }
    this.#drawer = this.#queue.shift();
    this.#word = '';
    this.#roundResults = [];
    this.#choices = this.#dictionary.getWords(3);
    this.#broadcast(responses.endRoundResultList, null);
    this.sendUserList();
    this.#sendChoices(this.#drawer);
    for (const player of this.#players) {
      if (player !== this.#drawer) this.#sendChoices(player);
    }
    this.#countdown('Word', 20, (remaining) => {
      if (remaining === 0) {
        this.#send(this.#drawer, responses.removeWordChoiceList, null);
        this.#endRound();
      }
    });
  }

  /**
   * Starts the drawing phase when the drawer selects an offered word. Only the drawer receives the full word.
   * @param {string} word Selected option.
   * @param {Client} player Requesting player.
   */
  setWord(word, player) {
    if (this.#phase !== 'Word' || player !== this.#drawer || !this.#choices.includes(word)) return;
    this.#word = word;
    this.#dictionary.removeWord(word);
    this.#hint = Array(word.length).fill('_');
    this.#revealOrder = Array.from({ length: word.length }, (_, index) => ({ index, order: Math.random() }))
      .sort((a, b) => a.order - b.order).map(letter => letter.index);
    const revealInterval = Math.ceil(this.#drawSeconds / (Math.floor(word.length * 0.5) + 1));

    this.#board.reset();
    this.#broadcast(responses.initWhiteCanvas, [0]);
    this.#send(player, responses.removeWordChoiceList, null);
    for (const guesser of this.#players) {
      if (guesser !== player) this.#send(guesser, responses.endChoosingWordNotification, player.getName());
    }
    this.#send(player, responses.drawPermission, true);
    for (const member of this.#players) this.#sendHint(member);
    this.#countdown('Draw', this.#drawSeconds, (remaining) => {
      if (remaining === 0 || this.#players.every(member => member === this.#drawer || this.#answers.has(member))) {
        this.#endRound();
      } else if (remaining % revealInterval === 0 && this.#revealOrder.length) {
        const index = this.#revealOrder.shift();
        this.#hint[index] = word[index];
        for (const guesser of this.#players) {
          if (guesser !== this.#drawer) this.#sendHint(guesser);
        }
      }
    });
  }

  /**
   * Awards points in guess order, reveals the answer and schedules the next turn or final results.
   */
  #endRound() {
    this.#board.endTurn();
    this.#send(this.#drawer, responses.drawPermission, false);
    this.#roundResults = [];
    const guesserCount = Math.max(this.#answers.size, this.#players.length - 1);
    if (guesserCount > 0) {
      const step = Math.ceil(100 / guesserCount);
      let index = 0;
      const record = (player, pointsAdded) => {
        this.#scores.set(player, (this.#scores.get(player) || 0) + pointsAdded);
        this.#roundResults.push({ name: player.getName(), pointsAdded });
      };
      for (const player of this.#answers.keys()) record(player, Math.max(0, 100 - step * index++));
      for (const player of this.#players) {
        if (player !== this.#drawer && !this.#answers.has(player)) record(player, 0);
      }
      record(this.#drawer, Math.ceil(150 / guesserCount * this.#answers.size));
      this.#roundResults.sort((a, b) => b.pointsAdded - a.pointsAdded);
    }
    this.#answers.clear();

    this.sendUserList();
    this.#broadcast(responses.word, this.#word);
    this.#broadcast(responses.roundResultList, this.#roundResults);
    if (this.#cycle === this.#totalCycles && this.#queue.length === 0) {
      this.#finish();
    } else {
      this.#waitForTurn();
    }
  }

  /**
   * Stops the phase timer and keeps the final rankings for players who join or resume later.
   */
  #finish() {
    this.dispose();
    this.#phase = 'End';
    this.#time = '';
    this.#drawer = null;
    this.#finalResults = this.#playerResults();
    this.#sendClock();
    this.sendUserList();
    this.#broadcast(responses.gameResultList, this.#finalResults);
  }

  /**
   * @param {Client} player Requesting player.
   * @returns {boolean} Whether this player currently controls the board.
   */
  canDraw(player) {
    return this.#phase === 'Draw' && player === this.#drawer;
  }

  /**
   * @param {Client} player Requesting player.
   * @returns {boolean} Whether the player can still chat during the current turn.
   */
  canChat(player) {
    return this.#phase !== 'Draw' || !this.#answers.has(player);
  }

  /**
   * Applies the existing positional accuracy rule during the drawing phase.
   * @param {string} answer Candidate guess.
   * @returns {boolean} Whether the guess meets the accuracy threshold.
   */
  checkAnswer(answer) {
    if (this.#phase !== 'Draw') return false;
    const word = this.#word.toLowerCase().trim();
    answer = answer.toLowerCase().trim();
    const length = Math.min(word.length, answer.length);
    let distance = Math.abs(word.length - answer.length);
    for (let index = 0; index < length; index++) {
      if (word[index] !== answer[index]) distance++;
    }
    return (word.length - distance) / word.length >= 0.8;
  }

  /**
   * Records the guess and broadcasts a localized-event payload without the guessed word.
   * @param {Client} player Guessing player.
   * @param {Date} timestamp Server receipt time.
   * @param {import("./chat.js")} chat Lobby history.
   * @returns {boolean} Whether the guess was recorded.
   */
  addAnswer(player, timestamp, chat) {
    if (player === this.#drawer || this.#answers.has(player)) return false;
    this.#answers.set(player, timestamp);
    const name = player.getName();
    chat.addMessage(player.getCid(), '', timestamp, name, 'guessed');
    for (const member of this.#players) {
      this.#send(member, responses.chatMsg, '', { name, kind: 'guessed', own: player === member });
    }
    return true;
  }

  /**
   * Sends the sorted, current score list to all connected lobby members.
   */
  sendUserList() {
    this.#broadcast(responses.userList, this.#playerResults());
  }

  /**
   * Sends the current clock, score phase and role-appropriate hint or results to one member.
   * @param {Client} player Joining or resuming player.
   */
  sendReconnectData(player) {
    if (this.#phase === 'waiting') return;
    this.#sendCycle(player);
    this.#sendClock(player);
    if (this.#phase === 'Word') this.#sendChoices(player);
    if (this.#phase === 'Draw') {
      const canDraw = this.canDraw(player);
      this.#send(player, responses.drawPermission, canDraw);
      if (canDraw) this.#send(player, responses.undoAvailable, this.#board.canUndo);
      this.#sendHint(player);
    }
    if (this.#phase === 'NextRound' || this.#phase === 'End') {
      this.#send(player, responses.word, this.#word);
      if (this.#roundResults.length) this.#send(player, responses.roundResultList, this.#roundResults);
    }
    if (this.#phase === 'End') this.#send(player, responses.gameResultList, this.#finalResults);
  }

  /**
   * @returns {PlayerResult[]} Current members sorted by total points.
   */
  #playerResults() {
    return this.#players.map((player, index) => ({
      name: player.getName(),
      points: this.#scores.get(player) || 0,
      isDrawer: player === this.#drawer,
      isHost: index === 0
    })).sort((a, b) => b.points - a.points);
  }

  /**
   * Sends the drawer their word options, or tells a guesser who is choosing.
   * @param {Client} player Recipient of the role-specific message.
   */
  #sendChoices(player) {
    if (player === this.#drawer) this.#send(player, responses.wordChoiceList, this.#choices);
    else this.#send(player, responses.choosingWordNotification, this.#drawer.getName());
  }

  /**
   * Sends the answer only to the drawer and the masked or partially revealed hint to guessers.
   * @param {Client} player Recipient of the role-specific word.
   */
  #sendHint(player) {
    this.#send(player, responses.word, player === this.#drawer ? this.#word : this.#hint.join(''));
  }

  /**
   * Publishes the server clock to the lobby or sends it privately during resumption.
   * @param {Client} [player] Individual recipient.
   */
  #sendClock(player) {
    const clock = { time: this.#time, timetype: this.#phase };
    if (player) this.#send(player, responses.clock, clock);
    else this.#broadcast(responses.clock, clock);
  }

  /**
   * Publishes the current and configured cycle count without altering the draw queue.
   * @param {Client} [player] Individual recipient, or all players when omitted.
   */
  #sendCycle(player) {
    const count = { current: this.#cycle, total: this.#totalCycles };
    if (player) this.#send(player, responses.cycleCount, count);
    else this.#broadcast(responses.cycleCount, count);
  }

  /**
   * Delivers a message privately to one player session.
   * @param {Client} player Recipient.
   * @param {string} type Protocol response identifier.
   * @param {*} data JSON-compatible payload.
   * @param {Object} [fields] Additional response properties.
   */
  #send(player, type, data, fields) {
    this.#server.send(player.getCid(), type, data, fields);
  }

  /**
   * Publishes a common game message to the active lobby membership.
   * @param {string} type Protocol response identifier.
   * @param {*} data JSON-compatible payload.
   */
  #broadcast(type, data) {
    this.#server.broadcast(this.#players, type, data);
  }
};
