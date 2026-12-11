import { responses, subprotocol } from '../../shared/protocol.json';
import { readMessage } from './messages.js';
import { readPreference, savePreference } from '../translations/index.js';

const retryDelays = [500, 1000, 2000, 4000, 8000, 8000];

/**
 * Resolves the public override or the default same-origin WebSocket endpoint.
 * @param {?string|undefined} configured Runtime URL when provided.
 * @param {string} pageUrl Current HTTP or HTTPS page URL.
 * @returns {string} Absolute WebSocket URL.
 * @throws {TypeError|Error} If the URL is malformed or unsuitable for the page protocol.
 */
export function socketUrl(configured, pageUrl) {
  const page = new URL(pageUrl);
  const url = configured?.trim()
    ? new URL(configured)
    : new URL('/ws', `${page.protocol === 'https:' ? 'wss:' : 'ws:'}//${page.host}`);
  if (!['ws:', 'wss:'].includes(url.protocol) || (page.protocol === 'https:' && url.protocol !== 'wss:') ||
      url.username || url.password || url.hash) throw new Error('Invalid WebSocket endpoint');
  return url.href;
}

/**
 * Manages one socket, a per-tab resume token and bounded reconnect attempts.
 * @param {Object} options Connection callbacks and endpoint resolver.
 * @param {function(string): void} options.onStatus Receives connection status changes.
 * @param {function(import("./messages.js").ServerMessage): void} options.onMessage Receives validated messages in wire order.
 * @param {function(): string} options.url Resolves the endpoint for each attempt.
 * @returns {{connect: function(): void, disconnect: function(): void, forgetSession: function(): void, send: function(string, *=): boolean}} Connection controls. Sending returns true only when a request was queued on a ready socket.
 */
export function createConnection({ onStatus, onMessage, url }) {
  let socket;
  let retryTimer;
  let stopped = true;
  let attempt = 0;
  let ready = false;
  let token = readPreference('session', '', 'sessionStorage');

  /** Discards the in-memory resume token and its tab-scoped copy. */
  function clearToken() {
    token = '';
    savePreference('session', token, 'sessionStorage');
  }

  /** Publishes the interruption and schedules the next bounded reconnect attempt. */
  function retry() {
    onStatus('disconnected');
    if (attempt === retryDelays.length) {
      onStatus('failed');
      return;
    }
    retryTimer = setTimeout(open, retryDelays[attempt++]);
  }

  /** Opens one socket and waits for the server's menu or lobby snapshot before enabling requests. */
  function open() {
    if (stopped || socket) return;
    ready = false;
    onStatus(attempt ? 'reconnecting' : 'connecting');
    let current;
    try {
      const protocols = /^[a-f0-9-]{36}$/.test(token) ? [subprotocol, `resume.${token}`] : [subprotocol];
      current = new WebSocket(url(), protocols);
    } catch {
      onStatus('failed');
      return;
    }
    socket = current;
    const timeout = setTimeout(() => current.close(), 6500);
    current.onmessage = ({ data }) => {
      if (current !== socket) return;
      const message = readMessage(data);
      if (!message) return;
      if (message.type === responses.cookie) {
        token = message.data;
        savePreference('session', token, 'sessionStorage');
      }
      if (!ready && [responses.menu, responses.showLobbyContent].includes(message.type)) {
        clearTimeout(timeout);
        ready = true;
        attempt = 0;
      }
      onMessage(message);
    };
    current.onclose = ({ code }) => {
      clearTimeout(timeout);
      if (current !== socket) return;
      socket = null;
      ready = false;
      if (code === 4001) clearToken();
      if (!stopped) retry();
    };
  }

  return {
    /** Starts a connection or resets the retry delay after a manual retry. */
    connect() {
      if (socket) return;
      clearTimeout(retryTimer);
      stopped = false;
      attempt = 0;
      open();
    },
    /** Stops the connection and clears the token used to restore lobby membership. */
    forgetSession() {
      this.disconnect();
      clearToken();
    },
    /** Closes the current socket and stops automatic retries. */
    disconnect() {
      stopped = true;
      clearTimeout(retryTimer);
      const closing = socket;
      socket = null;
      ready = false;
      closing?.close();
    },
    /**
     * Queues a request only for a ready socket with room in its outgoing buffer.
     * @param {string} messageType Protocol request identifier.
     * @param {*} [messageBody] JSON-compatible payload.
     * @returns {boolean} Whether the frame was queued.
     */
    send(messageType, messageBody = null) {
      if (!ready || socket?.readyState !== WebSocket.OPEN || socket.bufferedAmount > 262144) return false;
      try {
        socket.send(JSON.stringify({ messageType, messageBody }));
        return true;
      } catch {
        return false;
      }
    }
  };
}
