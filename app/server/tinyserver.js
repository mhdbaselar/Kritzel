const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { WebSocket, WebSocketServer } = require('ws');
const ClientList = require('./users/clientList');
const { responses, subprotocol } = require('../shared/protocol.json');

const staticRoot = path.resolve(__dirname, '../dist');
const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon'
};
const resumeWindow = 180_000;
const origins = new Set((process.env.KRITZEL_ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean));

/**
 * Serves only the built frontend and health endpoint.
 * @param {http.IncomingMessage} req Incoming HTTP request.
 * @param {http.ServerResponse} res HTTP response written by the handler.
 * @returns {Promise<void>}
 */
async function serveFile(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (pathname === '/healthz') {
      res.writeHead(200).end();
      return;
    }
    const filename = path.resolve(staticRoot, pathname === '/' ? 'index.html' : `.${pathname}`);
    if (!filename.startsWith(staticRoot + path.sep)) {
      res.writeHead(404).end();
      return;
    }
    const content = await fs.readFile(filename);
    res.writeHead(200, {
      'Content-Type': mimeTypes[path.extname(filename)] || 'application/octet-stream',
      'Cache-Control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'
    }).end(req.method === 'HEAD' ? undefined : content);
  } catch {
    res.writeHead(404).end();
  }
}

/**
 * Hosts the static frontend and manages WebSocket transport, heartbeats and session expiry.
 * @typedef {import("./users/client.js")} Client
 */
module.exports = class TinyServer {
  #clients = new ClientList();
  #sockets = new Map();
  #expiry = new Map();

  /**
   * Starts the HTTP listener and registers the WebSocket lifecycle callbacks.
   * @param {number} port Listening port.
   * @param {function(Client, Buffer): void} onMessage Processes a text frame for its session owner.
   * @param {function(Client): void} onConnect Sends the initial state for a new or resumed session.
   * @param {function(Client): void} onDisconnect Removes the player from active membership.
   */
  constructor(port, onMessage, onConnect, onDisconnect) {
    this.server = http.createServer(serveFile);
    this.websocketServer = new WebSocketServer({
      server: this.server,
      maxPayload: 4096,
      handleProtocols: (protocols) => protocols.has(subprotocol) ? subprotocol : false,
      verifyClient: ({ origin }) => origins.size === 0 || origins.has(origin)
    });
    this.websocketServer.on('connection', (socket, req) => {
      const protocols = req.headers['sec-websocket-protocol']?.split(',').map(s => s.trim()) || [];
      const token = protocols.find(value => value.startsWith('resume.'))?.slice(7);
      let client = this.#clients.find(token);
      if (!client) client = this.#clients.addClient(randomUUID(), null, null);
      const cid = client.getCid();
      clearTimeout(this.#expiry.get(cid));
      this.#expiry.delete(cid);
      const previous = this.#sockets.get(cid);
      this.#sockets.set(cid, socket);
      previous?.close(4001, 'Session moved');
      socket.alive = true;
      socket.on('pong', () => { socket.alive = true; });
      socket.on('error', () => socket.terminate());
      let messages = 0;
      let windowStart = Date.now();
      socket.on('message', (raw, isBinary) => {
        if (isBinary || this.#sockets.get(cid) !== socket) return;
        const now = Date.now();
        if (now - windowStart >= 1000) {
          windowStart = now;
          messages = 0;
        }
        if (++messages > 240) {
          socket.close(1008, 'Message limit exceeded');
          return;
        }
        onMessage(client, raw);
      });
      socket.on('close', () => {
        if (this.#sockets.get(cid) !== socket) return;
        this.#sockets.delete(cid);
        onDisconnect(client);
        const expires = setTimeout(() => {
          this.#clients.delete(cid);
          this.#expiry.delete(cid);
        }, resumeWindow);
        expires.unref();
        this.#expiry.set(cid, expires);
      });
      this.send(cid, responses.cookie, cid);
      onConnect(client);
    });
    const heartbeat = setInterval(() => {
      for (const socket of this.#sockets.values()) {
        if (!socket.alive) {
          socket.terminate();
        } else {
          socket.alive = false;
          socket.ping();
        }
      }
    }, 10_000);
    heartbeat.unref();
    this.server.on('close', () => clearInterval(heartbeat));
    this.server.listen(port, '0.0.0.0', () => console.log(`Kritzel listening on port ${this.server.address().port}`));
  }

  /**
   * Sends a response to one connected session.
   * @param {string} cid Private session token.
   * @param {string} type Protocol response identifier.
   * @param {*} data JSON-compatible response payload.
   * @param {Object} [fields] Additional response properties.
   */
  send(cid, type, data, fields = {}) {
    this.#send(this.#sockets.get(cid), JSON.stringify({ type, data, ...fields }));
  }

  /**
   * Writes a serialized response to an open socket. Terminates connections whose send buffer exceeds the backpressure limit.
   * @param {WebSocket|undefined} socket Current socket for the recipient.
   * @param {string} data Serialized response.
   */
  #send(socket, data) {
    if (socket?.readyState !== WebSocket.OPEN) return;
    if (socket.bufferedAmount > 8 * 1024 * 1024) {
      socket.terminate();
      return;
    }
    socket.send(data);
  }

  /**
   * Serializes one response for all connected members in the supplied audience.
   * @param {Client[]} players Recipients.
   * @param {string} type Protocol response identifier.
   * @param {*} data JSON-compatible response payload.
   */
  broadcast(players, type, data) {
    const payload = JSON.stringify({ type, data });
    for (const player of players) this.#send(this.#sockets.get(player.getCid()), payload);
  }
};
