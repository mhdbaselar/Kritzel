/**
 * In-memory player identity retained across transport reconnects.
 */
module.exports = class Client {
  #cid;
  #name;
  #lobbyID;

  /**
   * Creates the player session used by the transport and lobby.
   * @param {string} cid Opaque server-generated resume token.
   * @param {?string} name Display name if already registered.
   * @param {?number} lobbyID Assigned lobby if available.
   */
  constructor(cid, name, lobbyID) {
    this.#cid = cid;
    this.#name = name || '';
    this.#lobbyID = lobbyID;
  }

  /**
   * @returns {string} Private resume token. Send it only to its session owner.
   */
  getCid() { return this.#cid; }
  /**
   * @returns {string} Current display name.
   */
  getName() { return this.#name; }
  /**
   * @param {string} name Validated display name.
   */
  setName(name) { this.#name = name; }
  /**
   * @returns {?number} Last assigned lobby, including while disconnected.
   */
  getLobbyID() { return this.#lobbyID; }
  /**
   * @param {?number} id Lobby to associate with this session, or null to clear it.
   */
  setLobbyID(id) { this.#lobbyID = id; }
};
