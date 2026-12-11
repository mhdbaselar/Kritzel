import { afterEach, describe, expect, it, vi } from 'vitest';
import Board from '../../server/game/board.js';
import Chat from '../../server/game/chat.js';
import Game from '../../server/game/game.js';
import Lobby from '../../server/game/lobby.js';
import Client from '../../server/users/client.js';
import validator from '../../server/validate.js';
import { requests, responses } from '../../shared/protocol.json';

const { lobbyOptions, readRequest, validDraw } = validator;
const options = { isPublic: false, code: ' Kreide ', lobbyName: ' Gruppe ', roundCount: '2', roundTimer: 60, playerCount: 8 };

afterEach(() => vi.useRealTimers());

describe('input validation', () => {
  it('normalizes legacy form numbers and trims strings', () => {
    expect(lobbyOptions(options)).toEqual({ ...options, code: 'Kreide', lobbyName: 'Gruppe', roundCount: 2 });
    expect(lobbyOptions({ ...options, playerCount: 1 })).toBeNull();
    expect(lobbyOptions({ ...options, lobbyName: ' ' })).toBeNull();
    expect(lobbyOptions({ ...options, isPublic: 'false' })).toBeNull();
  });

  it('accepts Unicode names and bounded drawing coordinates and sizes', () => {
    expect(readRequest(JSON.stringify({ messageType: requests.setName, messageBody: { name: ' Änne 🖍️ ' } })))
      .toEqual({ type: requests.setName, body: 'Änne 🖍️' });
    expect(validDraw({ tool: 'pen', x: 599, y: 399, color: 7, thickness: 6 })).toBe(true);
    expect(validDraw({ tool: 'eraser', x: null, y: null })).toBe(true);
    expect(validDraw({ tool: 'pen', x: 600, y: 0, color: 1, thickness: 2 })).toBe(false);
    expect(validDraw({ tool: 'pen', x: null, y: 1, color: 1, thickness: 2 })).toBe(false);
    expect(validDraw({ tool: 'pen', x: 5, y: 1, color: 8, thickness: 2 })).toBe(false);
    expect(validDraw({ tool: 'pen', x: 5, y: 1, color: 1, thickness: 8 })).toBe(false);
    expect(readRequest('null')).toBeNull();
    expect(readRequest('{')).toBeNull();
  });
});

describe('board', () => {
  it('keeps strokes separate and deduplicates changed pixels', () => {
    const board = new Board(20, 12, 0);
    board.draw(1, 2, 1, 2);
    board.draw(8, 2, 1, 2);
    board.draw(null, null);
    board.draw(18, 8, 1, 2);
    expect(board.getBoard()[2][5]).toBe(1);
    expect(board.getBoard()[5][12]).toBe(0);
    const points = board.takePoints();
    expect(new Set(points.map(({ x, y }) => `${x}:${y}`)).size).toBe(points.length);
    expect(board.takePoints()).toEqual([]);
  });

  it('flood-fills connected pixels and supersedes points queued before fill and clear', () => {
    const board = new Board(8, 8, 0);
    board.draw(4, 0, 1, 1);
    board.draw(4, 7, 1, 1);
    expect(board.fill(0, 0, 2)).toBe(true);
    expect(board.getBoard()[4]).toEqual([2, 2, 2, 2, 1, 0, 0, 0]);
    expect(board.takePoints()).toEqual([]);
    board.erase(4, 4, 1);
    expect(board.getBoard()[4][4]).toBe(0);
    board.clear();
    expect(board.takePoints()).toEqual([]);
    expect(board.getBoard()[0]).toEqual(Array(8).fill(0));
  });
});

describe('game rules', () => {
  const host = new Client('host', 'Alex', 1);
  const guest = new Client('guest', 'Sami', 1);

  it('requires the current lobby host and two players to start', () => {
    vi.useFakeTimers();
    const lobby = new Lobby({ send: vi.fn(), broadcast: vi.fn() }, 1, options);
    lobby.add(host);
    expect(lobby.start(host)).toBe(false);
    lobby.add(guest);
    expect(lobby.start(guest)).toBe(false);
    expect(lobby.start(host)).toBe(true);
    expect(lobby.start(host)).toBe(false);
  });

  it('validates word choices, keeps answers private, awards points and rotates the drawer', () => {
    vi.useFakeTimers();
    const server = { send: vi.fn(), broadcast: vi.fn() };
    const game = new Game(server, new Board(20, 12, 0), [host, guest]);
    game.start(1, 60);
    vi.advanceTimersByTime(5000);
    const choices = server.send.mock.calls.find(([id, type]) => id === host.getCid() && type === responses.wordChoiceList)[2];
    game.setWord(choices[0], guest);
    game.setWord('An invented choice', host);
    expect(game.canDraw(host)).toBe(false);

    game.setWord(choices[0], host);
    expect(game.canDraw(host)).toBe(true);
    expect(game.canDraw(guest)).toBe(false);
    expect(game.checkAnswer(choices[0].toUpperCase())).toBe(true);
    const chat = new Chat();
    expect(game.addAnswer(guest, new Date(), chat)).toBe(true);
    expect(game.addAnswer(guest, new Date(), chat)).toBe(false);
    expect(game.canChat(guest)).toBe(false);
    expect(chat.getMessages()[0]).toMatchObject({ kind: 'guessed', msg: '', name: 'Sami' });
    vi.advanceTimersByTime(1000);
    const broadcasts = server.broadcast.mock.calls.map(([, type, data]) => ({ type, data }));
    expect(broadcasts.find(({ type }) => type === responses.roundResultList).data)
      .toEqual([{ name: 'Alex', pointsAdded: 150 }, { name: 'Sami', pointsAdded: 100 }]);
    vi.advanceTimersByTime(5000);
    expect(server.send.mock.calls.some(([id, type]) => id === guest.getCid() && type === responses.wordChoiceList)).toBe(true);
    game.dispose();
  });

  it('advances the configured round after all players in the queue have drawn', () => {
    vi.useFakeTimers();
    const server = { send: vi.fn(), broadcast: vi.fn() };
    const game = new Game(server, new Board(20, 12, 0), [host, guest]);
    game.start(2, 60);
    for (const [drawer, guesser] of [[host, guest], [guest, host]]) {
      vi.advanceTimersByTime(5000);
      const [, , words] = server.send.mock.calls.findLast(([id, type]) =>
        id === drawer.getCid() && type === responses.wordChoiceList);
      game.setWord(words[0], drawer);
      game.addAnswer(guesser, new Date(), new Chat());
      vi.advanceTimersByTime(1000);
    }
    vi.advanceTimersByTime(5000);
    expect(server.broadcast.mock.calls.findLast(([, type]) => type === responses.cycleCount)[2])
      .toEqual({ current: 2, total: 2 });
    expect(server.send.mock.calls.findLast(([, type]) => type === responses.wordChoiceList)[0]).toBe(host.getCid());
    game.dispose();
  });
});
