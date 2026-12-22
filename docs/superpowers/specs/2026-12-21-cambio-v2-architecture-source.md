# Cambio v2 — Backend & Real-Time Architecture Specification (Agent Handoff)

## 1. Mission & Engineering Constraints

Build **Cambio v2** from the ground up as a **24/7 cloud-hosted, $0/mo-compatible** multiplayer card game using a split **Cold Account Plane (Vercel + Neon)** and **Hot Real-Time Plane (Cloudflare Workers + SQLite Durable Objects)**.

### Non-Negotiable Engineering Goals
1. **Durable Matches & Zero-Loss Recovery:** Every active match persists state transitions in its Durable Object's embedded SQLite. Server restarts, WebSocket hibernation, or client disconnects must cleanly recover active hands.
2. **Strict Fog-of-War (Zero Private-View Leakage):** Face-down card values must *never* be serialized to unauthorized seats over WebSockets. The server computes per-seat state projections.
3. **Idempotent Commands & Deterministic Snap Races:** Every client action carries a `client_cmd_id` and expected `seq`. Duplicate commands return the cached acknowledgment without mutating state. Simultaneous out-of-turn "stick/snap" attempts resolve deterministically inside the single-threaded Durable Object actor.
4. **Frontend-Ready Contracts:** All WebSocket frames, cosmetic payloads, ability-targeting states, and sequence numbers must be designed upfront for a **Gambit.com / Chess.com-style React UI** (2×2 seat pods, 3D peek flips, ability target highlights, move log, and live RTT/reconnect banner).
5. **Scope Guardrails (Do NOT Build):** Do not add Stripe, ads, Kubernetes, LLM coaches, or PyTorch/ONNX serving. Keep solo bots lightweight (TypeScript heuristic + optional exported JSON policy weights from `models/`).

---

## 2. Architecture & Data Flow

```text
[Browser / Gambit UI]
   │
   ├── 1. Auth, Lobby, Cosmetics, Leaderboards (HTTPS)
   │      └──► Vercel (Next.js App Router)
   │             ├── Better Auth (Google OAuth + Anonymous Guest + Account Linking)
   │             ├── Cloudflare Turnstile verification (guest entry / room create)
   │             ├── Neon PostgreSQL (Drizzle ORM: users, profiles, Elo, match archive)
   │             └── POST /api/game-token ──► Mints 5-min HS256/EdDSA JWT
   │
   └── 2. Live Gameplay (WSS + JWT)
          └──► Cloudflare Worker (Edge JWT Verify <1ms, zero DB hit)
                 └──► Durable Object: CambioRoom (1 DO per roomId)
                        ├── Embedded SQLite (room_state, match_events, command_dedup)
                        ├── WebSocket Hibernation API
                        ├── Single-threaded FSM (@cambio/engine)
                        └── On Match End ──► HMAC-signed POST /api/matches/complete ──► Vercel ──► Neon
```

---

## 3. Monorepo Structure (`pnpm` Workspaces)

```text
cambio/
├── package.json                  # pnpm workspaces root
├── pnpm-workspace.yaml
├── packages/
│   └── engine/                   # Pure, zero-I/O TypeScript game engine
│       ├── src/
│       │   ├── types.ts          # Card, Seat, Phase, Ability, CosmeticConfig
│       │   ├── protocol.ts       # Zod schemas for C2S commands & S2C events
│       │   ├── deck.ts           # CSPRNG shuffle + SHA-256 seed commitment
│       │   ├── fsm.ts            # Pure reducer: applyCommand(state, cmd) -> { nextState, events }
│       │   ├── projection.ts     # projectForSeat(state, seatId) -> SeatView (Fog-of-War)
│       │   └── bot.ts            # Lightweight heuristic / exported-weight bot decision
│       └── test/
│           ├── fsm.test.ts       # Rules, abilities, snap races, penalty cards, Cambio final round
│           ├── privacy.test.ts   # Exhaustive private-view leakage assertions
│           └── fuzz.test.ts      # 10,000+ randomized full-game invariant checks
├── apps/
│   ├── realtime/                 # Cloudflare Worker + SQLite Durable Objects
│   │   ├── wrangler.toml
│   │   └── src/
│   │       ├── index.ts          # Edge router, CORS, JWT verification, DO stub routing
│   │       ├── cambio-room.ts    # DurableObject class (WebSocket Hibernation + SQLite)
│   │       ├── storage.ts        # SQLite schema & transactional commit/dedup helpers
│   │       ├── auth.ts           # Edge JWT verification (jose / Web Crypto)
│   │       └── webhook.ts        # HMAC-SHA256 match settlement poster with retries
│   └── web/                      # Next.js App Router (Vercel) — Phase 1: API & Auth only
│       └── src/
│           ├── db/
│           │   ├── index.ts      # Neon serverless driver + Drizzle
│           │   └── schema.ts     # Better Auth + player_profiles + completed_matches
│           ├── lib/
│           │   ├── auth.ts       # Better Auth config (Google + Anonymous + onLinkAccount)
│           │   ├── jwt.ts        # Game token minter
│           │   ├── turnstile.ts  # Cloudflare Turnstile server verifier
│           │   └── elo.ts        # Multiplayer Elo/Glicko-2 delta calculator
│           └── app/api/
│               ├── auth/[...all]/route.ts
│               ├── game-token/route.ts
│               ├── profile/route.ts
│               ├── leaderboard/route.ts
│               └── matches/complete/route.ts
└── bench/
    ├── load.js                   # k6 steady-state WebSocket load test (move_ack_ms p95)
    ├── recovery.ts               # Automated disconnect/restart recovery harness
    └── neon-explain.sql          # EXPLAIN ANALYZE verification queries
```

---

## 4. Shared Engine & Frontend-Ready Protocol (`packages/engine`)

### 4.1 Core Game Rules & Invariants
* **Deck:** Standard 52-card deck (+ optional 2 Jokers = 54). Card values: Red Kings (`K♥`, `K♦`) = `-1`, Jokers = `0`, Ace = `1`, `2–10` = face value, `J/Q` = `10`, Black Kings (`K♠`, `K♣`) = `10` (or configurable house rule).
* **Initial Deal:** 4 face-down cards per seat in a `2×2` slot grid (`slotIndex: 0..3`, expanding to `4..7` if penalty cards are dealt). Players get an initial timed peek at their bottom two cards (`slots 2 & 3`).
* **Card Abilities (when drawn from deck and immediately discarded):**
  * `7` or `8`: Peek one of an **opponent's** face-down cards.
  * `9` or `10`: Peek one of **your own** face-down cards.
  * `J` or `Q`: **Blind swap** one of your cards with one of an opponent's cards.
  * `K♠` or `K♣` (Black King): **Peek** one opponent card, then optionally **swap** it with one of your own.
* **Out-of-Turn Stick / Snap:** When any card is discarded, any player may attempt to snap a matching rank from their own hand (or an opponent's hand, then give them one of yours).
  * **Race Resolution:** First valid snap command processed by the DO wins; all subsequent snap commands for that `discardSeq` receive a `SNAP_REJECTED` (or penalty card if wrong rank) without mutating the already-snapped pile.
* **Calling Cambio:** On your turn (before drawing), call `CAMBIO`. Every other player gets one final turn, then all hands reveal (`SHOWDOWN`). Lowest total wins; tie-breaker favors non-caller.
* **Provable Fairness:** Generate a 32-byte CSPRNG seed via `crypto.getRandomValues`, commit `seedHash = SHA-256(seed)` in the initial room state, and reveal `seed` at `SHOWDOWN`.

### 4.2 Strict Fog-of-War Projection (`projection.ts`)
Never send the raw `RoomState` to clients. Every broadcast runs `projectForSeat(roomState, viewerSeatId)` producing:

```ts
export interface ProjectedCardSlot {
  slotIndex: number;
  cardId: string;               // Stable opaque ID for Framer Motion layoutId animations
  faceUp: boolean;
  card?: { rank: Rank; suit: Suit }; // ONLY populated if faceUp === true OR actively peeking by viewerSeatId
  knownByViewer: boolean;       // Subtle UI indicator (e.g. corner dot) that viewer has seen this slot before
}

export interface AbilityTargetingState {
  actorSeatId: string;
  ability: 'PEEK_SELF' | 'PEEK_OPP' | 'BLIND_SWAP' | 'BLACK_KING_PEEK' | 'BLACK_KING_SWAP';
  promptText: string;           // e.g., "Select an opponent's card to peek"
  validTargets: Array<{ seatId: string; slotIndex: number }>;
  expiresAtMs: number;
}
```

### 4.3 WebSocket Protocol (`protocol.ts`, Zod-validated)
Every Client-to-Server (`C2S`) gameplay command **must** include `clientCmdId: string` (UUID v4) and `expectedSeq: number`.

**Client -> Server (`C2S`):**
* `JOIN_SEAT` `{ seatIndex?: number }`
* `START_GAME` `{ botCount?: number, botDifficulty?: 'casual' | 'tactical' }`
* `DRAW_DECK` / `DRAW_DISCARD`
* `DISCARD_DRAWN` / `SWAP_DRAWN_WITH_SLOT` `{ slotIndex: number }`
* `USE_ABILITY_TARGET` `{ targetSeatId: string, targetSlotIndex: number, ownSlotIndex?: number }`
* `SNAP_ATTEMPT` `{ targetSeatId: string, targetSlotIndex: number, discardSeq: number }`
* `CALL_CAMBIO`
* `PING` `{ clientTs: number }` (for Gambit UI live RTT badge)

**Server -> Client (`S2C`):**
* `STATE_SNAPSHOT` `{ seq: number, view: SeatView, recentLog: MoveLogEntry[] }` (sent on connect, reconnect, and after recovery)
* `CMD_ACK` `{ clientCmdId: string, seq: number, accepted: boolean, reason?: string, deduped?: boolean }`
* `STATE_PATCH` `{ seq: number, view: SeatView, event: MoveLogEntry }`
* `PEEK_REVEAL` `{ slotIndex: number, seatId: string, card: { rank, suit }, durationMs: number }` *(sent ONLY to the peeking socket; drives the 3D CSS flip animation)*
* `SERVER_RESTARTING` `{ retryAfterMs: number }` *(triggers Gambit UI reconnect banner)*
* `PONG` `{ clientTs: number, serverTs: number }`

---

## 5. Hot Real-Time Plane (`apps/realtime` — Cloudflare Durable Objects)

### 5.1 Durable Object SQLite Schema (`storage.ts`)
Each `CambioRoom` DO initializes its embedded SQLite tables on first wake:

```sql
CREATE TABLE IF NOT EXISTS room_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  match_id TEXT NOT NULL,
  status TEXT NOT NULL,          -- 'LOBBY' | 'ACTIVE' | 'SHOWDOWN' | 'COMPLETED'
  seq INTEGER NOT NULL,
  state_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS match_events (
  seq INTEGER PRIMARY KEY,
  seat_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS command_dedup (
  client_cmd_id TEXT PRIMARY KEY,
  seq INTEGER NOT NULL,
  ack_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
```

### 5.2 Execution & Hibernation Lifecycle (`cambio-room.ts`)
1. **WebSocket Hibernation:** Use `this.ctx.acceptWebSocket(serverSocket)` and attach `{ userId, seatId, displayName, avatarConfig, deckTheme, cardBack }` via `serverSocket.serializeAttachment(...)` so sockets survive DO hibernation without dropping clients.
2. **State Hydration on Wake:** In `constructor()` (inside `blockConcurrencyWhile`), load `room_state` from SQLite if present. If a client reconnects or the DO wakes from hibernation, immediately send `STATE_SNAPSHOT` projected for their `seatId`.
3. **Atomic Command Processing:** Inside `webSocketMessage(ws, raw)`:
   * Validate JSON with Zod.
   * Check `command_dedup` for `clientCmdId`. If found, immediately reply with stored `ack_json` (`deduped: true`) and return.
   * Run pure `applyCommand(state, cmd)` from `@cambio/engine`.
   * Inside `this.ctx.storage.transactionSync(...)`: insert into `command_dedup`, insert into `match_events`, and `UPSERT` `room_state`.
   * Broadcast per-seat `STATE_PATCH` to all connected sockets (`this.ctx.getWebSockets()`).
4. **Turn Timers via DO Alarms:** Use `this.ctx.storage.setAlarm(turnExpiresAtMs)` instead of `setTimeout` so turn timeouts and peek-close timers survive hibernation.
5. **Match Settlement Webhook:** When `status` transitions to `COMPLETED`, fire an HMAC-SHA256 signed `POST` to `${WEB_API_URL}/api/matches/complete` with `{ matchId, participants, scores, seed, finishedAt }`. Store a `settled_at` flag in SQLite and retry via DO alarm on transient 5xx.

---

## 6. Cold Account Plane (`apps/web` — Vercel + Neon + Better Auth)

### 6.1 Neon PostgreSQL Schema (`apps/web/src/db/schema.ts`)
Use Drizzle ORM with `@neondatabase/serverless`. Alongside Better Auth's core tables (`user`, `session`, `account`, `verification`), define:

```ts
export const playerProfiles = pgTable('player_profiles', {
  userId: text('user_id').primaryKey().references(() => user.id, { onDelete: 'cascade' }),
  username: text('username').notNull().unique(),
  elo: integer('elo').notNull().default(1200),
  gamesPlayed: integer('games_played').notNull().default(0),
  wins: integer('wins').notNull().default(0),
  bestScore: integer('best_score'),
  // Frontend-ready Gambit/SVG cosmetic config
  avatarConfig: jsonb('avatar_config').$type<{
    bg: string; shape: string; eyes: string; accessory: string; accent: string;
  }>().notNull(),
  deckFaceTheme: text('deck_face_theme').notNull().default('classic_ivory'), // 'classic_ivory' | 'gambit_black' | 'four_color'
  cardBackTheme: text('card_back_theme').notNull().default('emerald_lattice'),
  feltTheme: text('felt_theme').notNull().default('gambit_emerald'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (t) => [
  index('idx_profiles_elo_desc').on(desc(t.elo)),
]);

export const completedMatches = pgTable('completed_matches', {
  matchId: text('match_id').primaryKey(), // Idempotency key from Durable Object
  roomCode: text('room_code').notNull(),
  mode: text('mode').notNull(),           // 'ranked' | 'casual' | 'solo_bot'
  seedReveal: text('seed_reveal').notNull(),
  totalTurns: integer('total_turns').notNull(),
  finishedAt: timestamp('finished_at').defaultNow().notNull(),
});

export const matchParticipants = pgTable('match_participants', {
  matchId: text('match_id').notNull().references(() => completedMatches.matchId, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  seatIndex: integer('seat_index').notNull(),
  finalScore: integer('final_score').notNull(),
  placement: integer('placement').notNull(),
  eloBefore: integer('elo_before').notNull(),
  eloAfter: integer('elo_after').notNull(),
  calledCambio: boolean('called_cambio').notNull().default(false),
}, (t) => [
  primaryKey({ columns: [t.matchId, t.userId] }),
  index('idx_participants_user_recent').on(t.userId, t.matchId),
]);
```

### 6.2 Auth & Account Upgrade (`apps/web/src/lib/auth.ts`)
* Configure **Better Auth** with Drizzle adapter (`provider: 'pg'`), **Google OAuth**, and the **`anonymous()` plugin**.
* In `anonymous({ onLinkAccount: async ({ anonymousUser, newUser }) => { ... } })`:
  * Reassign `match_participants.user_id` from `anonymousUser.user.id` to `newUser.user.id`.
  * Merge or transfer `player_profiles` (preserving cosmetics, Elo, and win stats) inside a single Neon transaction.

### 6.3 API Endpoints
1. `POST /api/game-token`:
   * Verifies Better Auth session (or requires valid Cloudflare Turnstile token if creating a fresh guest session).
   * Loads `player_profiles` from Neon.
   * Mints a 5-minute JWT signed with `GAME_TOKEN_SECRET` containing `{ sub, username, isGuest, elo, avatarConfig, deckFaceTheme, cardBackTheme }`.
2. `POST /api/matches/complete`:
   * Verifies `X-Cambio-Signature` (HMAC-SHA256 over raw body using `WEBHOOK_SECRET`).
   * Inside a Neon transaction: `INSERT INTO completed_matches ... ON CONFLICT (match_id) DO NOTHING`. If newly inserted, compute Elo deltas, insert `match_participants`, and update `player_profiles`.
3. `GET /api/leaderboard` & `PATCH /api/profile`:
   * Reads top players using `idx_profiles_elo_desc` and updates character/deck cosmetics (validated with Zod).

---

## 7. Verification, Load Benchmarks & Acceptance Criteria

Before starting the frontend UI, all four verification suites must pass and output reproducible artifacts in `bench/results/`:

1. **Engine & Privacy Verification (`pnpm --filter @cambio/engine test`):**
   * `fsm.test.ts`: All Cambio abilities, snap-race tie-breaking, penalty cards, and Cambio final round.
   * `privacy.test.ts`: Asserts across every game phase that `projectForSeat()` leaks **0** unauthorized card ranks/suits.
   * `fuzz.test.ts`: 10,000+ randomized 4-player games asserting 52/54 card conservation and zero deadlocks.
2. **Duplicate Command & Restart Recovery (`bench/recovery.ts`):**
   * Connects synthetic WebSocket clients to `apps/realtime`, fires duplicate `clientCmdId` bursts (asserting `deduped: true` and single state mutation), forces DO eviction/hibernation + socket drops mid-hand, reconnects, finishes matches, and prints **`recovered / attempted`** ratio (target: 100%).
3. **Steady-State Load Test (`bench/load.js` via `k6`):**
   * Measures `Trend('move_ack_ms', true)` during a steady-state hold window across 25 / 100 synthetic 4-player rooms on deployed Cloudflare Workers.
   * Outputs `p50`, `p95`, `p99` move acknowledgment latency, error rate (%), and rooms tested.
4. **Neon Postgres Query Proof (`bench/neon-explain.sql`):**
   * Runs `EXPLAIN (ANALYZE, BUFFERS)` on the leaderboard query and user match-history query to verify index scans (`idx_profiles_elo_desc`, `idx_participants_user_recent`).

---

## 8. Agent Execution Order

Implement strictly in this order, verifying tests after each step:
1. **Step 1:** Initialize `pnpm` monorepo (`packages/engine`, `apps/realtime`, `apps/web`).
2. **Step 2:** Build `packages/engine` (types, Zod protocol, CSPRNG deck, pure FSM, fog-of-war `projection.ts`, lightweight bot) and pass `fsm.test.ts`, `privacy.test.ts`, and `fuzz.test.ts`.
3. **Step 3:** Build `apps/realtime` (Cloudflare Worker + `CambioRoom` SQLite Durable Object with WebSocket Hibernation, `command_dedup`, DO Alarms, JWT verification, and HMAC webhook).
4. **Step 4:** Build `apps/web` backend routes (Neon Drizzle schema, Better Auth with Google + Anonymous + `onLinkAccount`, Turnstile verifier, `/api/game-token`, `/api/matches/complete`, `/api/profile`, `/api/leaderboard`).
5. **Step 5:** Add `bench/recovery.ts`, `bench/load.js`, and `bench/neon-explain.sql` and verify end-to-end flow locally (`wrangler dev` + `next dev`) before deploying to Cloudflare and Vercel.