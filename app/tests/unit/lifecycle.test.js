import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Board from '../../server/game/board.js';
import Chat from '../../server/game/chat.js';
import Game from '../../server/game/game.js';
import ServerGame from '../../server/servergame.js';
import Client from '../../server/users/client.js';
import words from '../../server/data/new_words_german.json';
import { requests, responses } from '../../shared/protocol.json';

const player = name => new Client(name.toLowerCase(), name, null);

function transport() {
  const server = { send: vi.fn(), broadcast: vi.fn() };
  return {
    server,
    sent: (client, type) => server.send.mock.calls.findLast(([cid, event]) => cid === client.getCid() && event === type)?.[2],
    broadcast: type => server.broadcast.mock.calls.findLast(([, event]) => event === type)?.[2]
  };
}

function request(game, client, type, messageBody = null) {
  game.processInput(client, JSON.stringify({ messageType: type, messageBody }));
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('turn lifecycle', () => {
  it('uses the configured time limits and the original positional 80% guess rule', () => {
    const host = player('Mara');
    const guest = player('Jin');
    const { server, sent, broadcast } = transport();
    const choices = ['Apfel', 'Katze', 'Haus'];
    const uniqueWords = [...new Set(words)];
    const random = vi.spyOn(Math, 'random');
    for (const word of [...choices, ...choices]) {
      random.mockReturnValueOnce((uniqueWords.indexOf(word) + 0.5) / uniqueWords.length);
    }
    const game = new Game(server, new Board(12, 12, 0), [host, guest]);
    game.start(1, 10);
    vi.advanceTimersByTime(4999);
    expect(sent(host, responses.wordChoiceList)).toBeUndefined();
    vi.advanceTimersByTime(1);
    expect(sent(host, responses.wordChoiceList)).toEqual(choices);
    expect(broadcast(responses.clock)).toEqual({ timetype: 'Word', time: 20 });
    vi.advanceTimersByTime(19_999);
    expect(broadcast(responses.clock)).toEqual({ timetype: 'Word', time: 1 });
    vi.advanceTimersByTime(1);
    expect(sent(host, responses.removeWordChoiceList)).toBeNull();
    expect(broadcast(responses.clock)).toEqual({ timetype: 'NextRound', time: 5 });

    vi.advanceTimersByTime(5000);
    game.setWord('Apfel', guest);
    expect(sent(host, responses.word)).toBe('_____');
    expect(sent(guest, responses.word)).toBe('Apfel');
    expect(broadcast(responses.clock)).toEqual({ timetype: 'Draw', time: 10 });
    expect(game.checkAnswer(' APFEL ')).toBe(true);
    expect(game.checkAnswer('Apfer')).toBe(true);
    expect(game.checkAnswer('Apfels')).toBe(true);
    expect(game.checkAnswer('Appor')).toBe(false);
    vi.advanceTimersByTime(9999);
    expect(broadcast(responses.clock)).toEqual({ timetype: 'Draw', time: 1 });
    vi.advanceTimersByTime(1);
    expect(broadcast(responses.clock)).toEqual({ timetype: 'End', time: '' });
    expect(game.checkAnswer('Apfel')).toBe(false);
  });

  it('keeps a future drawer’s slot open until that turn and gives a late arrival the current state', () => {
    const host = player('Mara');
    const second = player('Jin');
    const returning = player('Emma');
    const late = player('Toni');
    const players = [host, second, returning];
    const { server, sent } = transport();
    const game = new Game(server, new Board(12, 12, 0), players);
    game.start(2, 60);
    vi.advanceTimersByTime(5000);
    game.setWord(sent(host, responses.wordChoiceList)[0], host);

    players.pop();
    game.removePlayer(returning);
    game.addAnswer(second, new Date(), new Chat());
    vi.advanceTimersByTime(6000);
    game.setWord(sent(second, responses.wordChoiceList)[0], second);
    players.push(returning, late);
    game.sendReconnectData(late);
    expect(sent(late, responses.drawPermission)).toBe(false);
    expect(sent(late, responses.word)).toMatch(/^_+$/);
    expect(sent(late, responses.clock)).toEqual({ timetype: 'Draw', time: 60 });

    for (const guesser of [host, returning, late]) game.addAnswer(guesser, new Date(), new Chat());
    vi.advanceTimersByTime(6000);
    expect(sent(returning, responses.wordChoiceList)).toHaveLength(3);
    expect(sent(late, responses.wordChoiceList)).toBeUndefined();
    game.dispose();
  });

  it('scores in guess order and preserves the final rankings as membership changes', () => {
    const host = player('Mara');
    const first = player('Jin');
    const second = player('Emma');
    const players = [host, first, second];
    const { server, sent, broadcast } = transport();
    const game = new Game(server, new Board(12, 12, 0), players);
    game.start(1, 60);
    vi.advanceTimersByTime(5000);
    game.setWord(sent(host, responses.wordChoiceList)[0], host);
    game.addAnswer(first, new Date(), new Chat());
    vi.advanceTimersByTime(100);
    game.addAnswer(second, new Date(), new Chat());
    vi.advanceTimersByTime(900);
    expect(broadcast(responses.roundResultList)).toEqual([
      { name: 'Mara', pointsAdded: 150 }, { name: 'Jin', pointsAdded: 100 }, { name: 'Emma', pointsAdded: 50 }
    ]);

    vi.advanceTimersByTime(50_000);
    const results = broadcast(responses.gameResultList);
    expect(results.map(({ name, points }) => [name, points])).toEqual([['Mara', 150], ['Jin', 100], ['Emma', 50]]);
    players.shift();
    game.removePlayer(host);
    const late = player('Toni');
    players.push(late);
    game.sendReconnectData(late);
    expect(sent(late, responses.gameResultList)).toEqual(results);
  });
});

describe('lobby lifecycle', () => {
  const settings = { isPublic: false, code: 'Chalk', lobbyName: 'Atelier', roundCount: 1, roundTimer: 60, playerCount: 2 };

  it('hands off the host role and resumes the drawer, canvas and undo in the same game', () => {
    const host = player('Mara');
    const guest = player('Jin');
    const { server, sent } = transport();
    const game = new ServerGame(server);
    request(game, host, requests.createLobby, settings);
    const lobbyID = host.getLobbyID();
    request(game, guest, requests.joinLobby, { lobbyID, code: settings.code });
    request(game, guest, requests.startGame);
    expect(sent(guest, responses.error)).toBe('cannotStart');

    request(game, host, requests.startGame);
    vi.advanceTimersByTime(5000);
    request(game, host, requests.setWord, sent(host, responses.wordChoiceList)[0]);
    request(game, host, requests.draw, { tool: 'pen', x: 25, y: 30, color: 2, thickness: 3 });
    game.disconnect(host);

    expect(sent(guest, responses.lobbyInfo)).toMatchObject({ isHost: true, currentPlayers: 1 });
    game.connect(host);
    expect(sent(host, responses.showLobbyContent)).toMatchObject({ isHost: false, currentPlayers: 2 });
    expect(sent(host, responses.drawPermission)).toBe(true);
    expect(sent(host, responses.undoAvailable)).toBe(true);
    expect(sent(host, responses.canvas2D)[30][25]).toBe(2);

    request(game, host, requests.draw, { tool: 'undo' });
    game.disconnect(host);
    game.connect(host);
    expect(sent(host, responses.canvas2D)[30][25]).toBe(0);
    expect(sent(host, responses.undoAvailable)).toBe(false);
  });

  it('cancels empty-lobby expiry on resume and leaves a deleted lobby out of the list', () => {
    const host = player('Mara');
    const observer = player('Jin');
    const { server, sent } = transport();
    const game = new ServerGame(server);
    request(game, host, requests.createLobby, settings);
    const id = host.getLobbyID();
    game.disconnect(host);

    vi.advanceTimersByTime(179_999);
    game.connect(host);
    vi.advanceTimersByTime(1);
    expect(sent(host, responses.showLobbyContent).lobbyID).toBe(id);
    game.disconnect(host);
    vi.advanceTimersByTime(180_000);
    request(game, observer, requests.getLobbyList);
    expect(sent(observer, responses.lobbyList)).toEqual([]);
    game.connect(host);
    expect(sent(host, responses.menu)).toEqual({ lostLobby: true });
    expect(host.getLobbyID()).toBeNull();
  });

  it('lets a player leave explicitly and rejoin the same game with their existing score', () => {
    const host = player('Mara');
    const guest = player('Jin');
    const { server, sent, broadcast } = transport();
    const game = new ServerGame(server);
    request(game, host, requests.createLobby, settings);
    const lobbyID = host.getLobbyID();
    request(game, guest, requests.joinLobby, { lobbyID, code: settings.code });
    request(game, host, requests.startGame);
    vi.advanceTimersByTime(5000);
    const word = sent(host, responses.wordChoiceList)[0];
    request(game, host, requests.setWord, word);
    request(game, guest, requests.addChatMsg, { message: word });
    vi.advanceTimersByTime(1000);

    request(game, guest, requests.leaveLobby);
    expect(guest.getLobbyID()).toBeNull();
    expect(sent(guest, responses.menu)).toBeNull();
    request(game, guest, requests.joinLobby, { lobbyID, code: settings.code });
    expect(broadcast(responses.userList)).toContainEqual({ name: 'Jin', points: 100, isDrawer: false, isHost: false });
  });
});
