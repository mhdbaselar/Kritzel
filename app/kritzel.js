const TinyServer = require('./server/tinyserver');
const ServerGame = require('./server/servergame');

const server = new TinyServer(
  Number(process.env.PORT || 8123),
  (client, request) => game.processInput(client, request),
  (client) => game.connect(client),
  (client) => game.disconnect(client)
);
const game = new ServerGame(server);
