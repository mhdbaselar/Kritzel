const Client = require('./client');

/**
 * Indexes resumable player sessions by their private tokens.
 */
module.exports = class ClientList {
  #clients = new Map();

  /**
   * Registers a new session.
   * @param {string} cid Unique resume token.
   * @param {?string} name Initial display name.
   * @param {?number} lobby Initial lobby ID.
   * @returns {Client} Registered player.
   */
  addClient(cid, name, lobby) {
    const client = new Client(cid, name, lobby);
    this.#clients.set(cid, client);
    return client;
  }

  /**
   * @param {string|undefined} cid Resume token offered by the browser.
   * @returns {Client|undefined} Session if it still exists.
   */
  find(cid) {
    return this.#clients.get(cid);
  }

  /**
   * Forgets an expired session.
   * @param {string} cid Resume token.
   */
  delete(cid) {
    this.#clients.delete(cid);
  }
};
