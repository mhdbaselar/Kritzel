const { limits } = require('../../shared/protocol.json');

/**
 * Bounded per-lobby chat history.
 * @typedef {{cid: string, msg: string, timestamp: Date, name: string, kind: "player"|"guessed"}} ChatEntry
 */
module.exports = class Chat {
  #messages = [];

  /**
   * Stores a chat entry and drops the oldest entry when the history is full.
   * @param {string} cid Private player identifier, removed before transmission.
   * @param {string} message Message text, empty for an accepted guess.
   * @param {Date} timestamp Server receipt time.
   * @param {string} name Sender display name at receipt.
   * @param {"player"|"guessed"} [kind="player"] Entry type.
   */
  addMessage(cid, message, timestamp, name, kind = 'player') {
    this.#messages.push({ cid, msg: message, timestamp, name, kind });
    if (this.#messages.length > limits.history) this.#messages.shift();
  }

  /**
   * @returns {ChatEntry[]} Live history in chronological order. Treat it as read-only.
   */
  getMessages() {
    return this.#messages;
  }
};
