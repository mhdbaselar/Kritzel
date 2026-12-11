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
    expect(validDraw({ tool: 'pen', x: 600, y: 0, color: 1, thickness: 3 })).toBe(false);
    expect(validDraw({ tool: 'pen', x: null, y: 1, color: 1, thickness: 3 })).toBe(false);
    expect(validDraw({ tool: 'pen', x: 5, y: 1, color: 8, thickness: 3 })).toBe(false);
    expect(validDraw({ tool: 'pen', x: 5, y: 1, color: 1, thickness: 8 })).toBe(false);
    expect(validDraw({ tool: 'undo' })).toBe(true);
    expect(readRequest('null')).toBeNull();
    expect(readRequest('{')).toBeNull();
  });

  it('uses separate pen and eraser radii and ignores the selected color for erasing', () => {
    const point = { x: 50, y: 50 };
    expect(validDraw({ ...point, tool: 'pen', thickness: 10, color: 2 })).toBe(true);
    expect(validDraw({ ...point, tool: 'pen', thickness: 25, color: 2 })).toBe(false);
    expect(validDraw({ ...point, tool: 'eraser', thickness: 3 })).toBe(false);
    expect(validDraw({ ...point, tool: 'eraser', thickness: 5 })).toBe(true);
    expect(validDraw({ ...point, tool: 'eraser', thickness: 25 })).toBe(true);
  });

  it('lets the server retire a tagged prediction when it rejects the drawing request', () => {
    const body = { tool: 'pen', x: 10, y: 10, color: 1, thickness: 25, sequence: 12 };
    expect(readRequest(JSON.stringify({ messageType: requests.draw, messageBody: body })))
      .toEqual({ type: requests.draw, rejectedSequence: 12 });
    expect(validDraw({ ...body, thickness: 3, sequence: -1 })).toBe(false);
    expect(validDraw({ ...body, thickness: 3 })).toBe(true);
  });
});

describe('board', () => {
  it('erases circular spans at the selected radius and clips large brushes at the edges', () => {
    const board = new Board(80, 60, 0);
    board.fill(0, 0, 2);
    board.erase(10, 10, 5);
    board.endStroke();
    board.erase(65, 20, 25);
    board.endStroke();

    expect(board.getBoard()[10].slice(5, 16)).toEqual([2, ...Array(9).fill(0), 2]);
    expect(board.getBoard()[20][40]).toBe(2);
    expect(board.getBoard()[20].slice(41)).toEqual(Array(39).fill(0));
    expect(board.getBoard()[0][79]).toBe(0);
    expect(board.undo()).toBe(true);
    expect(board.getBoard()[0][79]).toBe(2);
  });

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

  it('restores a full drawing in one undo after a clear and discards stale pixel deltas', () => {
    const board = new Board(12, 8, 0);
    board.fill(0, 0, 2);
    board.draw(2, 1, 1, 1);
    board.draw(6, 1, 1, 1);
    const drawing = board.getBoard().map(row => [...row]);

    expect(board.clear()).toBe(true);
    expect(board.clear()).toBe(false);
    expect(board.getBoard()).toEqual(Array.from({ length: 8 }, () => Array(12).fill(0)));
    expect(board.undo()).toBe(true);
    expect(board.getBoard()).toEqual(drawing);
    expect(board.takePoints()).toEqual([]);

    expect(board.undo()).toBe(true);
    expect(board.getBoard()[1]).toEqual(Array(12).fill(2));
    expect(board.undo()).toBe(true);
    expect(board.getBoard()[1]).toEqual(Array(12).fill(0));
    expect(board.canUndo).toBe(false);
    expect(board.undo()).toBe(false);
  });

  it('undoes an interrupted eraser stroke and keeps the finished drawing when history expires', () => {
    const board = new Board(12, 8, 0);
    board.draw(2, 2, 1, 1);
    board.draw(8, 2, 1, 1);
    board.endStroke();
    board.erase(3, 2, 1);
    board.erase(7, 2, 1);
    expect(board.getBoard()[2][5]).toBe(0);

    expect(board.undo()).toBe(true);
    expect(board.getBoard()[2].slice(2, 9)).toEqual(Array(7).fill(1));
    expect(board.takePoints()).toEqual([]);
    board.endTurn();
    expect(board.undo()).toBe(false);
    expect(board.getBoard()[2][5]).toBe(1);
    board.reset();
    expect(board.getBoard()[2][5]).toBe(0);
  });

  it('keeps only the thirty most recent undo actions', () => {
    const board = new Board(1, 1, 0);
    for (let action = 0; action < 33; action++) board.fill(0, 0, action % 7 + 1);
    for (let action = 0; action < 30; action++) expect(board.undo()).toBe(true);
    expect(board.undo()).toBe(false);
    expect(board.getBoard()[0][0]).toBe(3);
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

  it('allows only the active drawer to clear and undo, and restores availability on reconnect', () => {
    vi.useFakeTimers();
    const server = { send: vi.fn(), broadcast: vi.fn() };
    const lobby = new Lobby(server, 1, options);
    lobby.add(host);
    lobby.add(guest);
    lobby.start(host);
    vi.advanceTimersByTime(5000);
    const [, , words] = server.send.mock.calls.find(([, type]) => type === responses.wordChoiceList);
    lobby.setWord(words[0], host);
    lobby.draw(host, { tool: 'pen', x: 12, y: 12, color: 1, thickness: 3 });
    lobby.endStroke(guest);
    expect(lobby.board.canUndo).toBe(false);
    lobby.endStroke(host);

    expect(lobby.draw(guest, { tool: 'clear' })).toBeNull();
    expect(lobby.draw(guest, { tool: 'undo' })).toBeNull();
    expect(lobby.board.getBoard()[12][12]).toBe(1);
    expect(lobby.draw(host, { tool: 'clear' })).toBe(responses.initWhiteCanvas);
    expect(lobby.board.getBoard()[12][12]).toBe(0);
    expect(lobby.draw(host, { tool: 'undo' })).toBe(responses.canvas2D);
    expect(lobby.board.getBoard()[12][12]).toBe(1);

    lobby.sendReconnectData(host);
    lobby.sendReconnectData(guest);
    const undoMessages = server.send.mock.calls.filter(([, type]) => type === responses.undoAvailable);
    expect(undoMessages.map(([cid, , available]) => [cid, available])).toEqual([[host.getCid(), true]]);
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
