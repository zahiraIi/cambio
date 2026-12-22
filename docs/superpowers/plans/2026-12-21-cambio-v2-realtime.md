# Cambio v2 Real-Time Server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `apps/realtime`, a Cloudflare Worker and Durable Object that hosts Cambio rooms durably, plus its recovery and load benchmarks.

**Architecture:** The Worker verifies the token and routes to one `CambioRoom` per room code. The room keeps one record in SQLite, applies commands through `@cambio/engine`, and drives timers, bots, cleanup and result delivery from a single alarm. Decisions about time, bots and results live in pure modules; `room.ts` only connects them to sockets and storage.

**Tech Stack:** Node 22.23.5, Wrangler 4, Workers runtime with SQLite Durable Objects, Vitest 4.1 with `@cloudflare/vitest-plugin`, jose 6, Zod 4, k6.

**Spec:** `docs/superpowers/specs/2026-12-21-cambio-v2-realtime-design.md`

## Global Constraints

- Work on `main`. Do not push or deploy. Leave the user's global Node version alone; `.nvmrc` pins this repo.
- No `setTimeout`, `setInterval` or standard-API WebSockets in the room.
- Save before sending. Every send goes through `projectForSeat` or `eventsForSeat`.
- Never log tokens, secrets, seeds or room records.
- Secrets come from `.dev.vars` (git-ignored); commit only `.dev.vars.example`.
- Delays, close codes, limits and payloads are exactly those in the spec's tables.

## Review Focus

1. **A player has the game open in two tabs and closes one.** They stay connected. Task 5, `stays present while another tab is open`.
2. **A restart lands after a command is saved but before its reply arrives.** The resend returns the saved reply and changes nothing. Task 3, `answers a resend after a restart`.
3. **A client keeps sending junk or floods.** Its socket closes; others play on. Task 3, `isolates a bad client`.
4. **The alarm fires late, after several things are due.** All are handled in time order, once each. Task 4, `catches up after a late alarm`.
5. **The accounts service is down when a match ends.** The result arrives later, exactly as first signed. Task 5, `delivers after an outage`.

## File map

| Path in `apps/realtime` | Responsibility |
|---|---|
| `wrangler.jsonc`, `.dev.vars.example`, `vitest.config.ts`, `tsconfig.json` | Configuration |
| `src/index.ts` | Routes, CORS, origin check, room codes |
| `src/auth.ts` | `verifyToken` |
| `src/record.ts` | `RoomRecord`, load and save |
| `src/schedule.ts` | Delays and `nextWake` |
| `src/bots.ts` | Bot memory and plans |
| `src/settlement.ts` | Result payload, signature, delivery |
| `src/room.ts` | `CambioRoom` |
| `test/*.test.ts`, `test/client.ts` | Tests and a WebSocket test client |

Also `bench/recovery.ts`, `bench/load.js`, `bench/token.ts` at the root.

---

### Task 1: Toolchain, tokens and routes

**Interfaces, produces:**

```ts
// auth.ts
export interface Player {
  userId: string; displayName: string; isGuest: boolean; cosmetics: Cosmetics;
}
export function verifyToken(token: string, secret: string): Promise<Player | null>; // null on any failure
// index.ts
export function newRoomCode(): string;
export default { fetch(request: Request, env: Env): Promise<Response> };
// room.ts (stub here, completed later)
export class CambioRoom extends DurableObject<Env> {
  create(roomCode: string, options: { jokers: boolean }): Promise<boolean>; // false if the code is in use
}
// test/client.ts
export function mintToken(claims?: Partial<Claims>, options?: { secret?: string; expiresIn?: string }): Promise<string>;
export class TestClient {
  static connect(code: string, token: string): Promise<TestClient>;
  send(cmd: object): string;                         // adds clientCmdId and the latest expectedSeq; returns the id
  next<T extends S2C['type']>(type: T): Promise<Extract<S2C, { type: T }>>;
  closed: Promise<{ code: number }>;
  view: SeatView;                                    // latest received
}
```

- [ ] **Step 1: Move the workspace to Node 22.** Add `.nvmrc` (`22.23.5`), set root `engines.node` to `>=22.19`, drop the Vite override, and move the engine to Vitest `^4.1`. Vitest 4 has no `minWorkers`; keep `maxWorkers: 6`. Run `pnpm test && pnpm typecheck` under Node 22. Expected: 161 tests pass, `bench/results/engine-fuzz.json` is unchanged, and the run is not slower than about 35 s.
- [ ] **Step 2: Scaffold `apps/realtime`.** `wrangler.jsonc`: name `cambio-realtime`, compatibility date `2026-12-01`, binding `ROOMS` to `CambioRoom`, migration `new_sqlite_classes: ["CambioRoom"]`, vars `ALLOWED_ORIGINS`, `WEB_API_URL`, `BOT_DELAY_SCALE` (default `"1"`). Secrets `GAME_TOKEN_SECRET`, `WEBHOOK_SECRET`. Generate types with `wrangler types`. Set up the test plugin from https://developers.cloudflare.com/workers/testing/vitest-integration/write-your-first-test/.
- [ ] **Step 3: Write failing `auth.test.ts` and `routes.test.ts`:**
  - `accepts a valid token`; `rejects bad tokens`: wrong secret, expired, missing `exp`, wrong issuer, wrong audience, `alg: none`, missing claim, 33-character username, garbage.
  - `creates a room`: 201, code matches `/^[A-HJKMNP-Z2-9]{6}$/`; `retries a used code`; `refuses without a token`: 401; `refuses a foreign origin`: 403; `answers CORS preflight`.
  - `closes with a reason`: missing token 4401, unknown room 4404. Probing an unknown code leaves its storage empty.
  - `never forwards client identity`: an identity header sent by the client is ignored.
- [ ] **Step 4: Run** them. Expected: FAIL.
- [ ] **Step 5: Implement.** The Worker passes the verified `Player` to the room in a header it always overwrites.
- [ ] **Step 6: Run** the full suite and typecheck. Expected: PASS.
- [ ] **Step 7: Commit:** `feat(realtime): add worker routes and token checks`.

### Task 2: The room record

**Interfaces, produces (`record.ts`):**

```ts
export interface RoomRecord {
  version: 1; roomCode: string; createdAtMs: number;
  state: RoomState; log: MoveLogEntry[];
  players: Record<string, Player>;                              // by seatId, humans only
  acks: Record<string, Array<{ clientCmdId: string; seq: number }>>; // by userId, newest last, max 32
  awaySinceMs: Record<string, number>;                          // by seatId
  emptySinceMs: number | null; finishedAtMs: number | null;
  bots: { memories: Record<string, BotMemory>; turn: BotPlan | null; snap: BotPlan | null };
  settlement: { body: string; attempts: number; nextAtMs: number; firstAtMs: number } | null;
  alarmAtMs: number | null;
}
export interface BotPlan { seatId: string; atMs: number; key: string; cmd: BotAction | null }
export function newRecord(roomCode: string, config: Partial<GameConfig>, nowMs: number): RoomRecord;
export class RecordStore {
  constructor(storage: DurableObjectStorage);
  load(): RoomRecord | null;                                    // null, and nothing written, if never created
  save(record: RoomRecord): number;                             // rows written
}
```

One table, `room (id INTEGER PRIMARY KEY CHECK (id = 1), record TEXT NOT NULL)`, created on first save.

- [ ] **Step 1: Write failing `record.test.ts`** with `runInDurableObject`: `round-trips a record`; `reports an uncreated room without writing`; `writes one row per save`.
- [ ] **Step 2: Run** it. Expected: FAIL.
- [ ] **Step 3: Implement** `record.ts` and use it in `create`.
- [ ] **Step 4: Run** the suite. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(realtime): add durable room record`.

### Task 3: Sockets and commands

**Interfaces, produces (`room.ts`):** `now: () => number` (a field, so tests can set the clock); hibernation handlers `fetch`, `webSocketMessage`, `webSocketClose`, `webSocketError`; private `commit(cmd, ctx)` which applies, appends to the log, saves and broadcasts. Every later source of commands uses `commit`.

- [ ] **Step 1: Write failing `room.test.ts`:**
  - `seats players and starts a match`: two clients join, both get snapshots, host starts, both reach `INIT_PEEK` with only their own two cards visible, and each gets exactly its own two `PEEK_REVEAL`s.
  - `acknowledges then broadcasts`: the sender's `CMD_ACK` precedes its `STATE_PATCH`; every message parses with `S2CSchema`.
  - `rejects without broadcasting`: `NOT_YOUR_TURN` reaches only the sender and `seq` is unchanged.
  - `applies a burst of duplicates once`: the same id 10 times gives one state change and nine `deduped: true`.
  - `answers a resend after a restart`: accept a draw, `abortAllDurableObjects`, reconnect, resend the id: `deduped: true`, same `seq`.
  - `does not share ids between players`.
  - `restores every phase after a restart`: for `LOBBY`, `INIT_PEEK`, `DRAW`, `DECIDE`, `ABILITY`, `GIVE`, `SHOWDOWN`, abort, reconnect, and the view equals the one before.
  - `keeps sockets through hibernation`: `evictDurableObject`, then play on over the same sockets.
  - `isolates a bad client`: junk text closes 4400, 5 KB closes 4400, 21 messages in a second closes 4429; a bad body with a good id gets `INVALID_COMMAND`; the other client still plays.
  - `refuses a latecomer` 4403; `replaces a fourth connection` 4409; `hides account ids` (no view or event contains a `userId`).
  - `leaks nothing over the wire`: play one seeded 4-client match; no client ever receives a face for a card its rules do not allow, judged from the room's state.
  - `answers ping without the room`; `returns server time for PING`.
- [ ] **Step 2: Run** it. Expected: FAIL.
- [ ] **Step 3: Implement.** Attach `{ userId, seatId }` to each socket and tag it with the user id. Generate the match seed with `createSeed()`.
- [ ] **Step 4: Run** the suite and typecheck. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(realtime): host matches over websockets`.

### Task 4: One alarm for timers and bots

**Interfaces, produces:**

```ts
// schedule.ts
export const DELAYS: { botTurnMinMs: 1000; botTurnMaxMs: 2000; botSnapMs: 1500; lobbySeatMs: 30_000;
  abandonMs: 120_000; unusedRoomMs: 600_000; finishedMaxMs: 1_800_000; retryMinMs: 2000;
  retryMaxMs: 3_600_000; retryForMs: 259_200_000 };
export type Due =
  | { kind: 'TIMEOUT' | 'BOT_TURN' | 'BOT_SNAP' | 'CLOSE' | 'SETTLE'; atMs: number }
  | { kind: 'FREE_SEAT'; seatId: string; atMs: number };
export function nextDue(record: RoomRecord): Due | null;        // earliest
// bots.ts
export function planBots(record: RoomRecord, nowMs: number, rng: Rng, scale: number): void; // after every change
export function botCommand(record: RoomRecord, plan: BotPlan, nowMs: number): BotAction | null;
```

A bot turn plan's `key` is `turnCount:phase:abilityKind`, so other players' snaps do not restart its delay. A snap plan is made once per `discardSeq`, among the bots that want to snap, and stores its command, so the engine rejects it if someone was faster. `BOT_DELAY_SCALE` multiplies bot delays only.

- [ ] **Step 1: Write failing `schedule.test.ts` (pure) and `alarm.test.ts`:**
  - `picks the earliest`; `returns null for nothing`; `keeps a bot's delay when others act`; `plans one snap per discard`.
  - `plays a timed-out turn`: advance the clock to the deadline, run the alarm, turn passes, clients get `STATE_PATCH`.
  - `ignores an early alarm` and re-arms it for the real deadline.
  - `catches up after a late alarm`: clock 95 s late plays every overdue turn in order, each once, with no error.
  - `plays a solo match`: one client plus three bots, driven only by alarms and the client's moves, reaches `SHOWDOWN`.
  - `lets people snap first`: a bot never snaps earlier than 1500 ms after the discard.
  - `survives a restart mid-bot-turn`: abort, run the alarm, the bot still moves.
  - `spends few writes`: over a full solo match, saves equal state changes, and `setAlarm` calls are at most one per change.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.** In `alarm()`, clear `alarmAtMs`, then loop: take `nextDue`; if it is not due, stop; otherwise handle it at its own `atMs` so late alarms replay in order. At most 200 per run, then re-arm for now.
- [ ] **Step 4: Run** the suite and typecheck. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(realtime): drive timers and bots from one alarm`.

### Task 5: Leaving, cleanup and results

**Interfaces, produces (`settlement.ts`):**

```ts
export interface MatchReport {
  matchId: string; roomCode: string; mode: 'ranked' | 'casual' | 'solo_bot';
  reason: 'CAMBIO' | 'HAND_CLEARED'; seed: string; seedHash: string; totalTurns: number; finishedAt: string;
  participants: Array<{ seatIndex: number; userId: string | null; isGuest: boolean; isBot: boolean;
    displayName: string; finalScore: number; placement: number; calledCambio: boolean }>;
}
export function buildReport(record: RoomRecord): MatchReport;
export function sign(body: string, secret: string): Promise<string>;
export function deliver(body: string, url: string, secret: string, fetcher?: typeof fetch): Promise<boolean>;
export function retryDelay(attempts: number): number;           // 2000, 4000 ... capped at 3_600_000
```

- [ ] **Step 1: Write failing `settlement.test.ts` and `lifecycle.test.ts`:**
  - `places players`: scores 3, 5, 5, 9 give 1, 2, 2, 4; tied winners both 1; a caller tied with the winner is 2; a hand-clearer with a higher score is 1.
  - `labels the mode`: all four combinations from the spec. `signs the raw body`: matches Node's `createHmac` value for a fixed vector. `backs off`.
  - `delivers once` on 200. `delivers after an outage`: 500, network error, then 200; every attempt has the same body and signature. `gives up after 3 days` and closes. `skips without a URL`.
  - `frees a lobby seat after 30 s` but not at 29.9 s, and not if the player returned.
  - `stays present while another tab is open`.
  - `closes an abandoned match after 2 min`: storage is empty, no result was sent, reconnecting gives 4404. A return at 1:59 cancels it.
  - `closes an unused room after 10 min`; `closes a finished room` 2 min after the last human leaves and at 30 min regardless, with 4410; `keeps an undelivered result` past both.
  - `counts absent players after a restart`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.** Save the settlement before the first attempt. Closing calls `deleteAlarm()` and `deleteAll()`.
- [ ] **Step 4: Run** the suite and typecheck. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(realtime): settle results and clean up rooms`.

### Task 6: Recovery proof, load script, docs

- [ ] **Step 1: Write `bench/recovery.ts`** (root script `bench:recovery`). It starts `wrangler dev` with a temporary state folder and a local result receiver, then plays 40 four-client matches at once, choosing moves with the engine's `decideTurn` and `decideSnap`. It kills and restarts the server process 5 times mid-match, sends every tenth command three times, and reconnects with backoff. A match is recovered when it finishes, its `seq` never went backwards, no accepted command was lost or applied twice, and its signed result arrived exactly once per `matchId`. Target run time is about a minute.
- [ ] **Step 2: Run** `pnpm bench:recovery`. Expected: `recovered / attempted: 40 / 40`, and `bench/results/recovery.json` with those counts, restarts, duplicates sent and duplicates answered. Any miss is a bug to fix with a named test, not a rerun.
- [ ] **Step 3: Write `bench/load.js`:** k6 scenarios for 25 and 100 four-player rooms, `Trend('move_ack_ms', true)`, error rate, rooms tested, 30 s ramp and 3 min hold, tokens signed in the script from `GAME_TOKEN_SECRET`, target from `BASE_URL`. Check its syntax with `node --check`. Mark it in the README as not yet run.
- [ ] **Step 4: Update the README:** Node 22, how to run the server locally, `.dev.vars` setup, close codes, recovery numbers, daily quota.
- [ ] **Step 5: Run** all tests, typecheck and `wrangler deploy --dry-run`. Expected: PASS, and the bundle builds. Nothing is deployed.
- [ ] **Step 6: Commit:** `feat(realtime): add recovery and load benchmarks`.
