# Cambio v2

Multiplayer Cambio card game, designed to run on free hosting tiers.

| Project | Path | Status |
|---|---|---|
| Rules engine | `packages/engine` | Built and tested |
| Real-time server (Cloudflare Durable Objects) | `apps/realtime` | Built and tested, not deployed |
| Game table (Next.js) | `apps/web` | Playable locally against bots |
| Accounts (Better Auth, Postgres) | `apps/web` | Guest and Google sign-in, profile. Built and tested, not deployed |

## Test

Needs Node 22 (`nvm use`) and pnpm.

```bash
pnpm install
pnpm test
pnpm typecheck
```

Every run plays 12,006 random matches (2, 4 and 6 players, about 1.26 million commands). After each command it
checks that no card is lost or duplicated and that the match can continue. Totals are written to
`bench/results/engine-fuzz.json`. To replay one failing match:

```bash
FUZZ_SEED=8435 FUZZ_SEATS=4 pnpm --filter @cambio/engine exec vitest run test/fuzz
```

## Play against bots locally

```bash
nvm use
pnpm playtest    # then open http://localhost:3000
```

This starts the real-time server and the game page (`apps/web`) on this machine only. Refreshing mid-game rejoins the match.
Accounts and finished games are kept in `apps/web/.data`, a Postgres database that runs inside the page's own server.
Delete that folder to start again.

### Google sign-in

Guests work without this. To turn on **Continue with Google**:

1. In the [Google Cloud console](https://console.cloud.google.com/auth/clients), create a project, fill in the consent screen,
   and add an OAuth client of type **Web application**.
2. Under **Authorized redirect URIs**, add `http://localhost:3000/api/auth/callback/google`.
3. Put the client ID and secret in `apps/web/.env.development.local`, then restart `pnpm playtest`.

### Accounts in production

Set `DATABASE_URL` (Neon), `BETTER_AUTH_URL` (the site's address), `BETTER_AUTH_SECRET`, `GAME_TOKEN_SECRET`, `WEBHOOK_SECRET` and the
Google keys. The two game secrets must match the real-time server's, whose `WEB_API_URL` must be the site's address. Run
`pnpm --filter @cambio/web db:migrate` with `DATABASE_URL` set before each release that adds a file to `apps/web/drizzle`.

## Run the real-time server

```bash
cp apps/realtime/.dev.vars.example apps/realtime/.dev.vars
pnpm --filter @cambio/realtime dev
node bench/token.ts ana    # prints a player token
```

1. `POST /rooms` with `Authorization: Bearer <token>` returns `{ "roomCode": "..." }`.
2. Open a WebSocket to `/rooms/<code>/ws` with the subprotocols `cambio.v1` and the token.
3. Send `JOIN_SEAT`, then `START_GAME`. Messages are defined in `packages/engine/src/protocol.ts`.

| Close code | Meaning |
|---|---|
| 4400 | Malformed message, or over 4 KB |
| 4401 | Missing, invalid or expired token |
| 4403 | The match has started and you have no seat |
| 4404 | No such room |
| 4409 | Replaced by a newer connection (more than 3 for one player) |
| 4410 | Room closed |
| 4429 | More than 20 messages in one second |

If a move is refused with `UNAVAILABLE`, nothing changed and the same command can be sent again.

## Recovery

`pnpm bench:recovery` plays 40 four-player matches at once and kills the server five times mid-match, just after
releasing a burst of moves. It then accounts for every step of every match. In the last run
(`bench/results/recovery.json`):

- 40 of 40 matches finished, with no accepted move lost or applied twice.
- 38 moves were saved but unanswered when the server died. Resending them returned the saved reply.
- All 40 signed results arrived.

This runs on one machine. It says nothing about speed over a network.

## Load test

`bench/load.js` is a k6 script for 25 and then 100 rooms. **It has not been run**, so there are no latency numbers yet.
It needs a deployed server:

```bash
k6 run -e BASE_URL=https://... -e GAME_TOKEN_SECRET=... bench/load.js
```

## Free plan limits

Cloudflare's free plan allows 100,000 saved rows a day across all rooms, resetting at 00:00 UTC. A move saves one row,
plus at most one for a timer. Past the limit moves fail until the reset. The load test alone uses a large share of a
day's allowance.

Before a public launch, limit how many rooms one player can create. Nothing does yet, so one player could use up the
daily allowance.

Rules and design decisions: `docs/superpowers/specs/`.

The original Go version is preserved at the git tag `v1-final`.
