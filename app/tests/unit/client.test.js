import { afterEach, describe, expect, it, vi } from 'vitest';
import { displaySize, toBoardPoint } from '../../client/drawing/geometry.js';
import { readMessage } from '../../client/network/messages.js';
import { createConnection, socketUrl } from '../../client/network/socket.js';
import { createStore, initialState, updateFromMessage } from '../../client/state/game-state.js';
import { readPreference, translate } from '../../client/translations/index.js';
import de from '../../client/translations/de.json';
import en from '../../client/translations/en.json';
import { responses } from '../../shared/protocol.json';

describe('logical drawing coordinates', () => {
  it('maps the same positions across viewports and clamps captured pointers at board edges', () => {
    expect(toBoardPoint(170, 125, { left: 20, top: 25, width: 300, height: 200 })).toEqual({ x: 300, y: 200 });
    expect(toBoardPoint(470, 325, { left: 20, top: 25, width: 900, height: 600 })).toEqual({ x: 300, y: 200 });
    expect(toBoardPoint(200, 80, { left: 5, top: 15, width: 90, height: 60 })).toEqual({ x: 599, y: 399 });
    expect(toBoardPoint(-10, -5, { left: 5, top: 15, width: 90, height: 60 })).toEqual({ x: 0, y: 0 });
    expect(toBoardPoint(0, 0, { left: 0, top: 0, width: 0, height: 0 })).toBeNull();
  });

  it('sizes the visible buffer in physical pixels', () => {
    expect(displaySize(320, 320 / 1.5, 3)).toEqual({ width: 960, height: 640 });
    expect(displaySize(450, 300, 1.25)).toEqual({ width: 563, height: 375 });
  });
});

describe('network messages', () => {
  it('validates message types, coordinate ranges and snapshot dimensions', () => {
    const points = { type: responses.pointList, data: [{ x: 599, y: 399, color: 1 }] };
    expect(readMessage(JSON.stringify(points))).toEqual(points);
    expect(readMessage(JSON.stringify({ type: responses.pointList, data: [{ x: 600, y: 1, color: 1 }] }))).toBeNull();
    expect(readMessage(JSON.stringify({ type: responses.canvas2D, data: [[0]] }))).toBeNull();
    expect(readMessage(JSON.stringify({ type: responses.drawPermission, data: 'true' }))).toBeNull();
    expect(readMessage(JSON.stringify({ type: 'unknown', data: null }))).toBeNull();
    expect(readMessage('unexpected')).toBeNull();
  });

  it('uses the runtime endpoint or the right transport for the page protocol', () => {
    expect(socketUrl(null, 'http://localhost:5173/')).toBe('ws://localhost:5173/ws');
    expect(socketUrl(null, 'https://example.test/Kritzel/')).toBe('wss://example.test/ws');
    expect(socketUrl('wss://game.example.test/socket', 'https://example.test/Kritzel/')).toBe('wss://game.example.test/socket');
    expect(() => socketUrl('ws://game.example.test', 'https://example.test')).toThrow();
  });
});

describe('game state and translations', () => {
  it('switches to the board for a word choice and keeps the selected panel on timer updates', () => {
    const state = initialState({ view: 'game', panel: 'chat', phase: 'Word' });
    const clock = { type: responses.clock, data: { timetype: 'Word', time: 12 } };
    expect(updateFromMessage(state, clock)).not.toHaveProperty('panel');
    expect(updateFromMessage(state, { type: responses.wordChoiceList, data: ['Eichhörnchen'] }))
      .toMatchObject({ panel: 'game', choices: ['Eichhörnchen'] });
  });

  it('updates individual fields and preserves the chat when the clock ticks', () => {
    const store = createStore(initialState({ phase: 'Draw', canDraw: true }));
    const events = [];
    const unsubscribe = store.subscribe((state, previous) => events.push([state, previous]));
    store.update(updateFromMessage(store.get(), { type: responses.chatMsg, data: 'Hallo', name: 'Lena', own: false, kind: 'player' }));
    store.update(updateFromMessage(store.get(), { type: responses.clock, data: { timetype: 'Draw', time: 12 } }));
    expect(store.get().canDraw).toBe(true);
    expect(events[1][0].chat).toBe(events[1][1].chat);
    unsubscribe();
    store.update({ panel: 'chat' });
    expect(events).toHaveLength(2);
  });

  it('reports the loss of a previous lobby and removes stale permissions on return to the menu', () => {
    const state = initialState({ view: 'game', lobby: { lobbyID: 1 }, canDraw: true });
    expect(updateFromMessage(state, { type: responses.menu, data: null })).toMatchObject({
      view: 'lobbies', lobby: null, canDraw: false, notice: { key: 'lostLobby' }
    });
  });

  it('picks up a language saved by the previous frontend', () => {
    vi.stubGlobal('localStorage', {
      getItem: key => key === 'preferredLanguage' ? 'de' : null
    });
    try {
      expect(readPreference('language', 'en')).toBe('de');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps catalogs in sync and formats substitutions and fallbacks', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(de).sort());
    expect(translate('de', 'round', { current: 2, total: 5 })).toBe('Runde 2 / 5');
    expect(translate('fr', 'connected')).toBe('Connected');
    expect(translate('de', 'missing')).toBe('missing');
  });
});

describe('WebSocket lifecycle', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('prevents duplicate sockets and stops after six retries', () => {
    vi.useFakeTimers();
    const sockets = [];
    vi.stubGlobal('WebSocket', class {
      static OPEN = 1;
      readyState = 1;
      bufferedAmount = 0;
      send = vi.fn();

      constructor() { sockets.push(this); }
      close() { this.onclose({ code: 1006 }); }
    });
    const onStatus = vi.fn();
    const connection = createConnection({ onStatus, onMessage: vi.fn(), url: () => 'ws://localhost/ws' });
    connection.connect();
    connection.connect();
    expect(sockets).toHaveLength(1);
    expect(connection.send('setName', { name: 'Ari' })).toBe(false);

    for (const delay of [500, 1000, 2000, 4000, 8000, 8000]) {
      sockets.at(-1).close();
      vi.advanceTimersByTime(delay - 1);
      const before = sockets.length;
      vi.advanceTimersByTime(1);
      expect(sockets).toHaveLength(before + 1);
    }
    sockets.at(-1).close();
    expect(onStatus).toHaveBeenLastCalledWith('failed');
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(7);

    connection.connect();
    sockets.at(-1).onmessage({ data: JSON.stringify({ type: responses.menu, data: null }) });
    expect(connection.send('getLobbyList')).toBe(true);
    connection.disconnect();
  });
});
