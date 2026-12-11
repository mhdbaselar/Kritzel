const { randomBytes } = require('node:crypto');
const Lobby = require('./game/lobby');
const { requests, responses } = require('../shared/protocol.json');
const { readRequest } = require('./validate');

/**
 * Dispatches validated requests, manages membership and batches board updates.
 * @typedef {import("./users/client.js")} Client
 */
module.exports = class ServerGame {
  #server;
  #lobbies = new Map();
  /** @type {Map<Client, number>} */
  #drawAcks = new Map();
  #nextLobbyId = 0;

  /**
   * Starts the shared drawing flush interval for all lobbies.
   * @param {import("./tinyserver.js")} server WebSocket transport.
   */
  constructor(server) {
    this.#server = server;
    const tick = setInterval(() => {
      for (const lobby of this.#lobbies.values()) {
        const points = lobby.board.takePoints();
        if (points.length) this.#broadcast(lobby, responses.pointList, points);
      }
      for (const [client, sequence] of this.#drawAcks) this.#send(client, responses.drawAck, sequence);
      this.#drawAcks.clear();
    }, 50);
    tick.unref();
  }

  /**
   * Resumes a lobby when it still exists and has room, otherwise sends the menu.
   * @param {Client} client Player session for the new socket.
   */
  connect(client) {
    this.#drawAcks.delete(client);
    const lobby = this.#lobby(client);
    if (lobby?.players.includes(client)) {
      lobby.endStroke(client);
      this.#sendJoinData(client, lobby);
    } else if (lobby?.hasSpace) {
      this.#enter(client, lobby);
    } else {
      const lostLobby = client.getLobbyID() !== null;
      client.setLobbyID(null);
      this.#send(client, responses.menu, lostLobby ? { lostLobby } : null);
    }
  }

  /**
   * Removes the active member while retaining the session's lobby association.
   * @param {Client} client Disconnected player.
   */
  disconnect(client) {
    this.#drawAcks.delete(client);
    this.#remove(client, true);
  }

  /**
   * Validates and dispatches a client request within its authoritative membership.
   * @param {Client} client Owning session.
   * @param {Buffer|string} raw Incoming text frame.
   */
  processInput(client, raw) {
    const request = readRequest(raw);
    if (!request) return;
    if (request.error) {
      this.#send(client, responses[request.error], null);
      return;
    }

    const { type, body } = request;
    const lobby = this.#lobby(client);
    switch (type) {
      case requests.getLobbyList:
        this.#send(client, responses.lobbyList, [...this.#lobbies.values()].map(item => item.summary));
        return;
      case requests.setName:
        if (!lobby) client.setName(body);
        this.#send(client, responses.nameCheck, !lobby);
        return;
      case requests.createLobby:
        if (!lobby) this.#create(client, body);
        return;
      case requests.joinLobby: {
        const target = this.#lobbies.get(body.lobbyID);
        if (!lobby && target?.hasSpace && (target.settings.isPublic || target.settings.code === body.code)) {
          this.#enter(client, target);
        } else {
          this.#send(client, responses.lobbyJoinMenu, null);
        }
        return;
      }
      case requests.joinRandomLobby:
        if (!lobby) this.#joinRandom(client);
        return;
      case requests.leaveLobby:
        this.#drawAcks.delete(client);
        this.#remove(client, false);
        client.setLobbyID(null);
        this.#send(client, responses.menu, null);
        return;
    }

    if (type === requests.draw) {
      const sequence = request.rejectedSequence ?? body?.sequence;
      if (sequence !== undefined) this.#drawAcks.set(client, sequence);
      if (request.rejectedSequence !== undefined) return;
    }
    if (!lobby || !lobby.players.includes(client)) return;
    switch (type) {
      case requests.startGame:
        if (!lobby.start(client)) this.#send(client, responses.error, 'cannotStart');
        break;
      case requests.draw: {
        const couldUndo = lobby.board.canUndo;
        const snapshot = lobby.draw(client, body);
        if (snapshot === responses.initWhiteCanvas) this.#broadcast(lobby, snapshot, [0]);
        if (snapshot === responses.canvas2D) this.#broadcast(lobby, snapshot, lobby.board.getBoard());
        if (couldUndo !== lobby.board.canUndo) this.#send(client, responses.undoAvailable, lobby.board.canUndo);
        break;
      }
      case requests.setWord:
        lobby.setWord(body, client);
        break;
      case requests.addChatMsg: {
        const result = lobby.addMessage(client, body);
        if (result === 'sent') {
          for (const player of lobby.players) {
            this.#send(player, responses.chatMsg, body, {
              name: client.getName(), kind: 'player', own: player === client
            });
          }
        } else if (result === 'rejected') {
          this.#send(client, responses.error, 'chatRejected');
        }
        break;
      }
      case requests.getCanvas:
        this.#send(client, responses.canvas2D, lobby.board.getBoard());
        break;
      case requests.getAllChatMsg:
        this.#sendChatHistory(client, lobby);
        break;
      case requests.getUserList:
        lobby.sendUserList();
        break;
      case requests.getReconnectData:
        lobby.sendReconnectData(client);
        break;
    }
  }

  #lobby(client) {
    return this.#lobbies.get(client.getLobbyID());
  }

  #create(client, settings) {
    const id = this.#nextLobbyId++;
    const lobby = new Lobby(this.#server, id, settings);
    this.#lobbies.set(id, lobby);
    this.#enter(client, lobby);
  }

  #joinRandom(client) {
    const open = [...this.#lobbies.values()].filter(lobby => lobby.settings.isPublic && lobby.hasSpace);
    if (open.length) {
      this.#enter(client, open[Math.floor(Math.random() * open.length)]);
    } else {
      this.#create(client, {
        isPublic: true, code: null, lobbyName: `Kritzel ${randomBytes(3).toString('hex')}`,
        roundCount: 1, roundTimer: 60, playerCount: 10
      });
    }
  }

  /**
   * Attaches the player before sending the join snapshot.
   * @param {Client} client Joining session.
   * @param {Lobby} lobby Target lobby.
   */
  #enter(client, lobby) {
    if (!client.getName()) client.setName('Anonymous');
    client.setLobbyID(lobby.id);
    lobby.add(client);
    this.#sendJoinData(client, lobby);
    this.#sendLobbyInfo(lobby);
  }

  /**
   * Sends chat, board, players and current role-specific state before confirming the lobby.
   * @param {Client} client Snapshot recipient.
   * @param {Lobby} lobby Source lobby.
   */
  #sendJoinData(client, lobby) {
    this.#sendChatHistory(client, lobby);
    this.#send(client, responses.canvas2D, lobby.board.getBoard());
    lobby.sendUserList();
    lobby.sendReconnectData(client);
    this.#send(client, responses.showLobbyContent, lobby.details(client));
  }

  #remove(client, retainScore) {
    const lobby = this.#lobby(client);
    if (!lobby) return;
    lobby.remove(client, retainScore, () => this.#lobbies.delete(lobby.id));
    lobby.sendUserList();
    this.#sendLobbyInfo(lobby);
  }

  #sendLobbyInfo(lobby) {
    for (const player of lobby.players) this.#send(player, responses.lobbyInfo, lobby.details(player));
  }

  #sendChatHistory(client, lobby) {
    const history = lobby.chat.getMessages().map(({ cid, msg, name, kind }) => ({
      msg, name, kind, own: cid === client.getCid()
    }));
    this.#send(client, responses.chatMsgList, history);
  }

  #send(client, type, data, fields) {
    this.#server.send(client.getCid(), type, data, fields);
  }

  #broadcast(lobby, type, data) {
    this.#server.broadcast(lobby.players, type, data);
  }
};
