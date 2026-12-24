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

Pushing to `main` does it all ([`deploy.yml`](../.github/workflows/deploy.yml)): it runs the tests, updates the database,
then deploys the game server and the site. If a step fails, the rest do not run. The game server is skipped when its code
has not changed, because updating it briefly disconnects players. Pushes that change only documents deploy nothing.

- **Watch it:** `gh run watch`
- **Undo it:** `npx wrangler rollback` in `apps/web` or `apps/realtime`. This does not undo database changes.
- **Database changes** in `apps/web/drizzle` run before the new code is live, so they must also suit the old code. Only
  add things. Run any change that deletes data by hand.

It uses three GitHub secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` and `DATABASE_URL`.

To deploy by hand instead, with `wrangler` logged in, deploy the game server first, then the site:

```bash
pnpm --filter @cambio/realtime run deploy
pnpm --filter @cambio/web run deploy
```

If you added a file to `apps/web/drizzle`, first run `pnpm --filter @cambio/web db:migrate` with `DATABASE_URL` set to the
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

Just before each kill, players stop hearing the server, so some moves are saved without the player being told. Sending such
a move again must return its original reply. The last run had 164: 83 replies the test threw away, and 81 that died with the
server.

The website itself does not send a move again. It reconnects and shows the table as the server has it.

## Cleanup test

[`cleanup.test.ts`](../apps/realtime/test/cleanup.test.ts) disconnects 25 tables of four at once and counts what the server
still holds. It runs with the other tests, on a simulated clock.

| | Open sockets | Saved rooms | Alarms |
|---|---|---|---|
| Playing | 100 | 25 | 25 |
| Everyone has just dropped | 0 | 25 | 25 |
| 2 minutes later | 0 | 0 | 0 |

Players who vanish without closing their connection still count as present, so those rooms close after 30 minutes without a
move.

## Load test

`bench/load.js` is a k6 script. `ROOMS=1`, the default, plays one match. More rooms open over 30 seconds, then play for
three minutes, and the `phase:steady` figures leave out the opening. Run 25 first, and 100 only if that passes.

Results from 24 December 2026 ([`load.json`](../bench/results/load.json)), from one laptop to a staging server on Cloudflare:

| Rooms | Players | Errors | Median | p95 | p99 | Slowest |
|---|---|---|---|---|---|---|
| 25 | 100 | 0 of 4,919 | 45 ms | 66 ms | 83 ms | 3.3 s |
| 100 | 400 | 0 of 19,748 | 48 ms | 65 ms | 88 ms | 289 ms |

Times are from sending a move to its `CMD_ACK`, once all rooms are open. The one 3.3 s reply is unexplained and did not
happen again.

Never aim it at the live server: it would save its made-up games to the live database. Deploy a separate one without
`WEB_API_URL`, and delete it afterwards. It still shares the account's daily allowance, and 100 rooms may use up to
40,000 saved rows.

```bash
cd apps/realtime
npx wrangler deploy --name cambio-realtime-staging --secrets-file <file with both secrets>
k6 run -e BASE_URL=https://... -e GAME_TOKEN_SECRET=... -e ROOMS=25 ../../bench/load.js
npx wrangler delete --name cambio-realtime-staging
```
