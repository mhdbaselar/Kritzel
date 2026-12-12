# Kritzel 2.0 architecture

## State and rendering

The Node server owns lobby membership, roles, timing, word selection, answer validation, scores, chat history and the board. The client WebSocket module validates each incoming message. UI messages update a small state store whose subscribers render the fields that changed. Drawing messages update the raster directly. The timer never rebuilds the canvas, player list or chat.

```mermaid
flowchart LR
  Input[Forms and pointer input] --> Transport[WebSocket client]
  Transport <--> Server[Node server and game rules]
  Transport --> State[Client state]
  Transport --> Raster[Logical drawing buffer]
  State --> Views[Views and components]
  Raster --> Canvas[Visible canvas]
```

The views are home, lobby list, lobby creation, waiting room, game, turn results, and final results. Turn results appear on the board between turns. On narrow screens the game controls switch between the board, chat and players. Receiving word choices switches to the board and focuses the picker, including when a drawer reconnects during word selection. The chat form keeps its draft across those panel changes. Guessers can use their chat input below the board. The header displays the hint and timer as the player scrolls.

## Joining and reconnecting

The server delivers the recipient's chat history, board snapshot, player list, role-appropriate game data, then `showLobbyContent`. The client keeps action controls disabled until it receives `menu` or `showLobbyContent`. Routine WebSocket requests are sent only when the connection is ready. The chat form clears a draft after it receives the player's own acknowledgment.

A cryptographically random session token is kept in tab-scoped storage and offered in the `resume.<token>` WebSocket subprotocol alongside `kritzel`. The server echoes only the `kritzel` subprotocol. The existing `cookie` message carries the token to its owner. No browser cookie or invitation parameter carries the session. A second socket resuming an already active session takes over from the first. The first tab starts a fresh session if it receives the handoff close code.

Interrupted sockets are retried up to six times with delays between 500 milliseconds and eight seconds. Disconnected players are removed from active membership and can rejoin their room if they reconnect before expiry and there is a free seat. If the original lobby was removed or cannot be rejoined, the client can return to the lobby list. Room invites use an independent identifier. The server still checks occupancy and the private code on every new join.

## Drawing and scoring

The server uses the existing 600 × 400 palette raster and integer line rasterization. Pen and eraser requests share the same logical coordinates. A pair of null coordinates terminates a stroke. Pointer capture keeps a stroke active outside the canvas and releases it on completion, cancellation or loss of draw permission. The client samples movement per animation frame and flushes the last point before sending an end marker. The server sends one final pixel value per dirty coordinate per batch. A fill publishes a new snapshot when pixels change. Clear resets the raster and both fill and clear discard any deltas superseded by the new board.

The client retains the logical pixels in an offscreen canvas. Resizing changes the visible backing store according to the device pixel ratio and repaints the retained raster. The visible board keeps the 3:2 aspect ratio. Rendering uses the server's palette, with nearest-neighbor sampling so palette colors remain consistent across displays.

The brush rasterizer shares a synchronous ES module between the browser and the CommonJS server. It computes the union of each row's disk spans so the server handles each affected pixel once per segment. [Node.js module interoperability](https://nodejs.org/docs/latest-v22.x/api/modules.html#loading-ecmascript-modules-using-require)

For pen and eraser input, the drawer overlays recently queued segments using the same integer rasterizer as the server. The server sends a private acknowledgment after publishing its authoritative updates. That acknowledgment retires the corresponding preview, including for a rejected request. The client also drops previews on disconnect, loss of permission, and when it queues fill, clear or undo. Pending previews expire after 1.5 seconds and have a fixed size limit. Viewers only receive the server raster.

Headless Chromium, on a local production build with two player contexts and symmetric WebSocket delays, gave these median times from pointer-down to the first changed pixel on the drawer's canvas. Each setting used seven samples. The interval includes animation-frame sampling.

| Simulated round trip | Server raster only | With preview |
| --- | ---: | ---: |
| 50 ms | 96 ms | 30 ms |
| 100 ms | 145 ms | 15 ms |
| 200 ms | 247 ms | 14 ms |

For a 600 × 400 diagonal erase on a filled board, the median of 21 local samples after six warm-up runs fell from 3.17 to 1.40 ms for radius 15 and from 7.24 to 2.05 ms for radius 25. Tests against the former rasterizer matched all 35 combinations of sampled segments and radii. These timings describe the tested machine and workload.

The browser suite checks the drawing tools at 320 × 568 and 844 × 390, including 44-pixel targets, the board's aspect ratio, long player and word labels, and the final results. The 320 × 410 viewport represents reduced available screen space with the chat input focused. The client follows visual viewport resize events while that input has focus. Native on-screen keyboards, styluses and mobile browser controls still require device verification.

The trash button sends a clear immediately. The server stores one undo snapshot for each completed pen or eraser stroke, fill, or clear that changes pixels. Undo restores the entire previous raster, drops any queued pixel deltas, and sends the restored board to all connected players. The current drawer can use the toolbar or Ctrl+Z / Cmd+Z outside editable fields. Both clear and undo go through the same server-side drawing permission check.

The board stores up to 30 snapshots per lobby as flat byte arrays of palette indices. Each snapshot uses 240,000 bytes for the 600 × 400 board. The history uses at most 7.2 MB for stored actions, plus up to 240,000 bytes for an active stroke, excluding object overhead. A stroke captures the board on its first pixel change, so later pointer events reuse that snapshot. Full snapshots make large fills and clears straightforward to reverse. Small marks cost the same storage as large ones. The server discards the history when the turn ends.

The server checks the current drawer, validates chosen words against the options it offered, and keeps the existing positional guess accuracy and base scoring rules. A timed-out word selection skips that turn. Accepted guesses are recorded in receipt order. They are announced as events without revealing the word in chat. The answer is shown at the end of the turn.

### Game-rule review

The backend was compared with `main` at `8e904a2`. Unit tests exercise timing, answer accuracy, scoring, membership and reconnects against the production game classes.

| Area | Behavior after review |
| --- | --- |
| Scores and guesses | Correct guesses still use positional accuracy of at least 80% after case folding and trimming. Guessers start at 100 points and receive points in arrival order. The drawer earns up to 150 points based on the proportion of guessers who answered. Points are floored at zero in large rooms. Final rankings are now captured once, so later departures and joins cannot change the finished result. |
| Drawing order and rounds | Each cycle uses the join order at its start. A disconnected player keeps their slot until their turn is reached. A late arrival can guess immediately and enters the draw queue in the next cycle. An explicitly departing player can rejoin with their existing score while the session exists. |
| Words and clocks | The server offers three distinct dictionary words and accepts only an offered choice from the drawer. It applies the configured drawing time, 20 seconds to pick a word and five seconds between turns. Each clock sends its first value immediately and advances at zero. This removes the extra second previously caused by starting the interval before the first clock update. |
| Permissions and reconnects | Only the host can start with at least two active players. Only the drawer can choose a word or modify the board. A disconnect completes a partial stroke and leaves the server clock running. The host role passes to the next active player. A returning player receives the current board, timer, appropriate hint or word choices, and undo availability while a seat and session are available. |
| Lobby lifetime | Empty lobbies expire after three minutes. Returning before expiry cancels cleanup. A removed or full room yields the lobby menu on reconnect. Private joins continue to require the access code. |
| Memory | Scores use weak session keys and completed turn answers release their player references. Chat retains at most 150 entries. The fixed-size flood-fill queue uses 960,000 bytes. A local stress run cycled 10,000 guest joins and departures and 100 fills in one lobby. It retained 150 chat entries and released exactly 7.2 MB of undo buffers at turn end. |

## Wire changes

Requests keep their original names and the `{ messageType, messageBody }` envelope. Responses retain `{ type, data }`. These changes require matched frontend and backend versions:

- The `cookie` message now provides the resume token. The upgrade protocol carries it on reconnect.
- `lobbyList` adds a public invitation ID and status. `showLobbyContent` includes the room configuration and per-recipient permissions. `lobbyInfo` refreshes those details.
- Player entries include the host flag. Chat includes `own` and `kind`, and the sender receives an acknowledgment through the same response type. An `error` response can report a rejected start or chat action.
- Reconnect snapshots include the active clock, role-appropriate word data and available results. Image payloads keep the `pl`, `2d` and `initWhiteCanvas` formats.
- `drawAction` accepts the new `undo` tool. A successful undo broadcasts the existing `2d` snapshot. The new `undoAvailable` boolean tells the drawer when the history is available, including after reconnect. The clear request and its `initWhiteCanvas` response keep their formats.
- The `thickness` field still carries a radius in logical pixels. The server validates it against the tool-specific options in `protocol.json`. Older frontends may send radii outside the accepted ranges, so release the updated frontend and backend together.
- Pen and eraser points may carry a positive integer `sequence`. The server responds to the sender with `drawAck` for the latest processed sequence after flushing any pixel deltas, even when a tagged command was rejected. The field is optional for clients without a preview.

## Artwork

The built-in ImageGen tool generated the home illustration. The project stores the compressed image as `app/public/kritzel-sketch.webp`. It was generated with this prompt:

> Edit the reference Kritzel landing-page illustration. Keep the landscape 4:3 framing, softly tilted rounded warm-white drawing paper, even pale-lavender background, bold deep-violet wax-crayon outlines and authentic grainy marker texture. Replace the entire drawing on the paper with a single recognizable, cheerful inanimate house as someone might sketch it in a drawing game. Center the house, large, on the paper, with an inclined lilac gable roof, a small orange chimney, two golden-yellow cross-paned windows, an orange door, and two or three simple front steps. Use spare violet and tangerine abstract accent marks around the house for balance. Keep a generous safe margin around the drawing, limited matching colors, bold forms and hand-drawn imperfect lines. Show only the house, its steps and abstract marks. No people, animals, faces, characters, plants, trees, planets, skateboards, letters, logos, text, or watermarks. Flat editorial illustration, not a photograph.
