# Kritzel 2.0

Kritzel is a browser game for two or more players. One player picks a word and draws it. The others guess in the chat. The server awards points for correct answers and rotates the drawer. Each configured round gives every player in its draw queue one turn.

## What you can do

- Create a public or code-protected lobby, join a listed room, or let Kritzel pick an open public room.
- Copy an invitation link. Guests in a private lobby enter the access code separately.
- Draw with a mouse, touch or stylus. The pen and eraser remember separate radii in logical pixels. The pen offers 1, 3, 6 and 10 pixels. The eraser offers 5, 10, 15 and 25 pixels and starts at 15. The fill tool uses the selected color.
- Clear the canvas with the trash button. Undo restores the previous drawing in one step and keeps every player in sync. The current drawer can undo up to 30 actions per turn.
- Chat or submit guesses with the browser's native input. See turn scores and the final rankings.
- Change the interface between German and English and select a light or dark theme. The game uses a German dictionary.

## Local development

Use Node.js 24 LTS. The application uses vanilla JavaScript modules, Vite, CSS Grid and Flexbox, an HTML Canvas and Pointer Events. The CommonJS backend uses Node.js and `ws`.

```sh
cd app
npm ci
npm run dev
```

Open `http://localhost:5173`. The development script also starts a watched backend on port 8123. Vite proxies `/ws` to it. To test on another device on the same local network, run `npm run dev -- --host 0.0.0.0` and open the development machine's IP address on that device. Use a second tab or browser context for another player.

## Production build

```sh
cd app
npm ci
npm run build
npm start
```

Open `http://localhost:8123`. Node serves both `app/dist` and the WebSocket endpoint on the same port. `PORT` overrides port 8123. `npm run preview` serves the Vite artifact separately on port 4173. Keep `npm start` running in another terminal for the preview's default WebSocket proxy.

### Docker Compose

From the repository root:

```sh
docker compose up --build -d
docker compose logs -f app
```

Open `http://localhost:8123`. The image builds the client in a separate stage, installs only production dependencies in the runtime image, and runs Node as the unprivileged `node` user. `GET /healthz` checks the HTTP process. To shut down this Compose project, use `docker compose down`.

### GitHub Pages

Enable **GitHub Actions** as the Pages publishing source in the repository settings. Set the repository Actions variable `KRITZEL_WS_URL` to the external backend's public `wss://` endpoint, for example `wss://play.example.org/ws`. The workflow also recognizes the previous repository secret of the same name. The value is published in `runtime-config.js`, so use only a public address.

The Pages workflow builds with `npm ci` and `npm run build` and uploads `app/dist`. Relative asset paths support project sites under `/Kritzel/`. Keep the external backend running the same Kritzel version, behind a TLS reverse proxy that supports WebSocket upgrades and forwards `Sec-WebSocket-Protocol`. If you configure `KRITZEL_ALLOWED_ORIGINS` on the backend, set it to a comma-separated list of allowed frontend origins, such as `https://your-account.github.io`. With an empty value, the backend accepts connections from any origin.

### WebSocket configuration

For a standalone build, set `KRITZEL_WS_URL` before `npm run build` or edit the resulting `dist/runtime-config.js`. For same-origin hosting, leave it empty. The browser then uses `/ws` with `ws://` on HTTP and `wss://` on HTTPS. Browsers require `wss://` for the external backend of an HTTPS Pages site.

```sh
cd app
KRITZEL_WS_URL=wss://play.example.org/ws npm run build
```

## Source layout

| Path | Responsibility |
| --- | --- |
| `app/index.html`, `app/client/main.js` | Semantic view structure and application wiring |
| `app/client/views/`, `app/client/components/`, `app/client/styles/` | Screen rendering, forms, chat, players and responsive styles |
| `app/client/drawing/` | Pointer input and logical versus visible Canvas buffers |
| `app/client/network/`, `app/client/state/` | WebSocket lifecycle, incoming data validation and reactive game state |
| `app/client/translations/` | German and English interface catalogs |
| `app/shared/protocol.json` | Wire identifiers, palette, logical board size and input limits |
| `app/server/` | HTTP/WebSocket server, membership, game rules, drawing and scoring |
| `app/tests/` | Vitest and Playwright coverage |

See [Architecture](docs/architecture.md) for the join sequence, drawing model and protocol changes.

## Tests

```sh
cd app
npm ci
npm test
npx playwright install chromium firefox webkit
npm run test:e2e
```

Playwright builds and launches an isolated local production server. Separate player contexts cover compact viewports, drawing and guessing, private invitations, results and reconnects. The tests also check delayed and rejected drawing requests, undo across both clients, and preserved chat drafts when the word picker opens. To run one browser, use `npm run test:e2e -- --project=chromium`.

## Limitations

- A reconnect can restore the lobby while the backend still holds the session and a seat remains. Sessions are held for three minutes after disconnect, and a server restart clears in-memory lobbies. Other players can keep playing during the interruption.
- The authoritative raster is 600 × 400 pixels. High-density displays render that raster at their physical resolution.
- The host role passes to the next active member when the host leaves or disconnects. Invitations are valid for the lifetime of a room.
- PWA installation and offline play are deferred. Real-phone keyboard and stylus behavior still need physical-device verification.
