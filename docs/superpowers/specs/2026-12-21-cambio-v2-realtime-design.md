# Cambio v2: real-time server design (project 2 of 3)

Status: approach approved in conversation on 2026-12-21. Items marked **(call)** are the builder's choices.

Sources: `2026-12-21-cambio-v2-architecture-source.md` §4.3, §5, §7 and the engine design. Where they differ, this document wins.

## Intent

Run each game room as one Cloudflare Durable Object, on the free plan, so that matches survive restarts and dropped connections and every player receives only their own view.

## Goals

- No accepted move is ever lost, and no repeated command is applied twice.
- Bots and turn timers work while the room is hibernating.
- About 2 row writes per move, because the free plan allows 100,000 a day.
- Everything is testable locally. Deploying needs a separate yes.

## Non-goals

Accounts, Elo, minting tokens for real users, spectators, rematches in the same room, chat, matchmaking, the UI.

## Approaches

- **One saved record per room (chosen).** Game state, move log and recent replies are one JSON row, so they cannot disagree. About 2 writes per move. Moves cannot be queried with SQL.
- **The source spec's three tables.** Queryable history, about 5 writes per move, so roughly 200-400 matches a day instead of 500-1,000.
- **A framework such as PartyServer.** Less socket code, but it hides the alarm, hibernation and storage behaviour this project has to prove.

## Connecting

- `POST /rooms` with `Authorization: Bearer <token>` and optional `{ jokers?: boolean }` returns `201 { roomCode }`. Codes are 6 characters from `ABCDEFGHJKMNPQRSTUVWXYZ23456789`, chosen with a CSPRNG and retried on collision.
- `GET /rooms/:code/ws` upgrades to a WebSocket. The browser offers the subprotocols `cambio.v1` and the token; the server answers `cambio.v1`. Tokens never appear in URLs, which get logged **(call)**.
- Browsers cannot read a failed upgrade's status, so failures accept the socket and close it with a code:

| Code | Meaning |
|---|---|
| 4400 | Malformed or oversized (over 4 KB) message |
| 4401 | Missing, invalid or expired token |
| 4403 | Match already started and you have no seat |
| 4404 | No such room |
| 4409 | Replaced by a newer connection (more than 3 for one player) |
| 4410 | Room closed |
| 4429 | More than 20 messages in one second |

- Browser origins must be in `ALLOWED_ORIGINS`. Requests without an `Origin` header are allowed, because the token is the real check **(call)**.
- Tokens are HS256 JWTs signed with `GAME_TOKEN_SECRET`: issuer `cambio-web`, audience `cambio-realtime`, `exp` required, claims `sub`, `username`, `isGuest`, `elo`, `avatarConfig`, `deckFaceTheme`, `cardBackTheme`. They are checked only when connecting. The Worker verifies them before contacting any room.

## In the room

- A new player sends `JOIN_SEAT`, and receives `CMD_ACK` then `STATE_SNAPSHOT`. A seated player gets a `STATE_SNAPSHOT` on every connection.
- Seat ids are random per room. Account ids are never sent to other players **(call)**.
- Each accepted command: save, then `CMD_ACK` to the sender, then to every seat its private `PEEK_REVEAL`s and a `STATE_PATCH`.
- A repeated `clientCmdId` from the same player returns the saved reply with `deduped: true`. The last 32 accepted replies per player are saved. Rejections change nothing, so they are remembered only in memory; saving them would let a client burn the write quota **(call)**.
- A message with a valid `clientCmdId` but an invalid body gets `CMD_ACK` with reason `INVALID_COMMAND`. Without one, the socket closes with 4400.
- The text `ping` is answered `pong` by Cloudflare without waking the room; clients use it for the live RTT badge. JSON `PING` still works and returns `serverTs`, for correcting countdown clocks.
- `SERVER_RESTARTING` stays in the protocol but is not sent, because Cloudflare gives no shutdown warning. Clients treat any unexpected close as "reconnecting".

## Time

A Durable Object has one alarm. The room sets it to the earliest thing due and handles everything due when it fires. It rewrites the alarm only when something is due sooner than the alarm already set, which saves writes. No `setTimeout`, which would block hibernation.

| Event | Delay |
|---|---|
| Turn, ability, give, starting peek | The engine's `deadlineMs` |
| Bot turn | 1-2 s, random |
| Bot snap | 1.5 s after the discard |
| Lobby seat freed after disconnecting | 10 min |
| Match closed with no humans connected | 2 min |
| Lobby closed with no humans connected | 10 min |
| Finished room closed | 2 min after the last human leaves, at most 30 min |
| Result delivery retry | 2 s, doubling to at most 1 h, for 3 days |

- Reconnecting cancels the matching delay. Timers keep playing for absent players until then.
- An abandoned match is deleted with no result.
- After a restart, seats without a live socket count as disconnected from that moment.

## Results

At showdown the room saves a result and posts it to `${WEB_API_URL}/api/matches/complete` with `X-Cambio-Signature`: hex HMAC-SHA256 of the raw body using `WEBHOOK_SECRET`. Any response other than 2xx is retried. The room is not deleted until delivery succeeds or 3 days pass. With no `WEB_API_URL`, delivery is skipped and logged.

`{ matchId, roomCode, mode, reason, seed, seedHash, totalTurns, finishedAt, participants: [{ seatIndex, userId, isGuest, isBot, displayName, finalScore, placement, calledCambio }] }`

- `userId` is null for bots. `mode` is `ranked` when every seat is a signed-in human, `solo_bot` for one human plus bots, otherwise `casual`.
- Winners place 1. Everyone else places 1 plus the number of winners or lower scorers ahead of them.

## Done when

- Tests in the real Workers runtime cover the rules above, including forced restarts in every phase.
- `bench/recovery.ts` plays full matches against `wrangler dev`, kills the server process mid-hand several times, reconnects, sends duplicate commands and finishes every match: recovered / attempted is 100%. Results go to `bench/results/recovery.json`.
- A test shows a move costs at most 2 row writes plus an occasional alarm.
- `bench/load.js` is ready to run with k6 at 25 and 100 rooms. Running it needs a deployment and k6, so it waits for approval.

## Limits to know

- The free plan's daily quotas are shared by all rooms and reset at 00:00 UTC. Past them, moves fail until the reset.
- The UI cannot tell that a player is disconnected, only that their timer is running down. A presence message can be added with the UI project.

## Left to the builder

Module layout, record shape, test helpers.
