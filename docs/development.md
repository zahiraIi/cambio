# Development guide

For the game, the stack and running it locally, see the [README](../README.md).

## Local data

`pnpm playtest` keeps accounts and finished games in `apps/web/.data`. Delete that folder to start again.

## Replay a failing random game

```bash
FUZZ_SEED=8435 FUZZ_SEATS=4 pnpm --filter @cambio/engine exec vitest run test/fuzz
```

Totals from the last full run are in [`bench/results/engine-fuzz.json`](../bench/results/engine-fuzz.json).

## Google sign-in

Guests work without this. To turn on **Continue with Google** locally:

1. In the [Google Cloud console](https://console.cloud.google.com/auth/clients), create a project, fill in the consent screen,
   and add an OAuth client of type **Web application**.
2. Under **Authorized redirect URIs**, add `http://localhost:3000/api/auth/callback/google`.
3. Put the client ID and secret in `apps/web/.env.development.local`, then restart `pnpm playtest`.

The live site's redirect URI is `https://cambio.zahiral1.workers.dev/api/auth/callback/google`.

## Deploy

With `wrangler` logged in, deploy the game server first, then the site:

```bash
pnpm --filter @cambio/realtime run deploy
pnpm --filter @cambio/web run deploy
```

After adding a file to `apps/web/drizzle`, first run `pnpm --filter @cambio/web db:migrate` with `DATABASE_URL` set to the
live database.

Set secrets with `wrangler secret put NAME` in each app's folder:

| Secret | Game server | Site |
|---|---|---|
| `GAME_TOKEN_SECRET` | Yes | Yes, the same value |
| `WEBHOOK_SECRET` | Yes | Yes, the same value |
| `DATABASE_URL` | | Yes |
| `BETTER_AUTH_SECRET` | | Yes |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | | Yes |

To test the live database driver, set `TEST_DATABASE_URL` to a throwaway Neon branch and run the web tests.
**They delete everything in it.**

## The game server on its own

```bash
cp apps/realtime/.dev.vars.example apps/realtime/.dev.vars
pnpm --filter @cambio/realtime dev
node bench/token.ts ana    # prints a player token
```

1. `POST /rooms` with `Authorization: Bearer <token>` returns `{ "roomCode": "..." }`.
2. Open a WebSocket to `/rooms/<code>/ws` with the subprotocols `cambio.v1` and the token.
3. Send `JOIN_SEAT`, then `START_GAME`. Messages are defined in [`protocol.ts`](../packages/engine/src/protocol.ts).

If a move is refused with `UNAVAILABLE`, nothing changed and the same command can be sent again.

| Close code | Meaning |
|---|---|
| 4400 | Malformed message, or over 4 KB |
| 4401 | Missing, invalid or expired token |
| 4403 | The match has started and you have no seat |
| 4404 | No such room |
| 4409 | Replaced by a newer connection (more than 3 for one player) |
| 4410 | Room closed |
| 4429 | More than 20 messages in one second |

## Limits

- Cloudflare's free plan allows 100,000 saved rows a day across all tables, resetting at 00:00 UTC. A move saves one row,
  plus at most one for a timer. Past the limit, moves fail until the reset.
- One player can open 20 tables a minute, and one address can create 10 guests a minute. There is no daily cap per player.

## Recovery test

`pnpm bench:recovery` plays 40 four-player games at once and kills the server five times mid-game. In the last run
([`recovery.json`](../bench/results/recovery.json)) all 40 finished, with every result delivered once. It runs on one
machine, so it says nothing about speed over a network.

## Load test

`bench/load.js` is a k6 script. `ROOMS=1`, the default, plays one match. More rooms open over 30 seconds, then play for
three minutes, and the `phase:steady` figures leave out the opening. Run 25 first, and 100 only if that passes.
**It has not been run against a deployed server**, so there are no latency numbers yet. Large runs use a good share of a
day's free allowance.

```bash
k6 run -e BASE_URL=https://... -e GAME_TOKEN_SECRET=... -e ROOMS=25 bench/load.js
```
