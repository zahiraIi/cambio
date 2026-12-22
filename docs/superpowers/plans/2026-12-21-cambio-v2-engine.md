# Cambio v2 Engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the old repo contents with a pnpm monorepo containing `@cambio/engine`, a pure, tested TypeScript Cambio engine.

**Architecture:** A synchronous reducer turns `(state, command, ctx)` into a new state plus events. A separate allow-list projection turns state into each seat's view. Time, seeds and bot randomness are always passed in.

**Tech Stack:** Node 20.18, pnpm 10, TypeScript 5 (strict, ESM), Vitest 3, Zod 4, `@noble/hashes` 1.x.

**Spec:** `docs/superpowers/specs/2026-12-21-cambio-v2-engine-design.md`. It wins over the `-architecture-source.md` file beside it.

## Global Constraints

- Work on `main`. Never push. Never touch untracked `CLAUDE.md`, `reports/`, `research_notes/`, `.playwright-mcp/`; stage files by path.
- Engine source has no I/O, `Date.now`, `Math.random`, timers or async. The only exception is `createSeed()`.
- `applyCommand` never mutates its input and never throws on a schema-valid command.
- Rejections change nothing. Every accepted command raises `seq` by exactly 1.
- 2-6 seats; at most 8 slots per seat (0-7); 54 cards, or 52 without jokers.
- Milliseconds: starting peek 10000, draw 30000, decide 30000, ability 15000, give 10000, ability peek 5000.
- Vite is overridden to `^6` in the root `package.json` (`pnpm.overrides`), because Vite 7 needs Node 20.19+.

## Review Focus

1. **A card moves just before a snap on it arrives.** No penalty. Task 5, `rejects a snap when the target card moved`.
2. **A snap arrives while someone owes a card.** Rejected without penalty, and the pending give is intact. Task 5, `pauses all play during a give`.
3. **A command targets an empty, out-of-range or unknown slot or seat.** Rejected without penalty or exception. Task 4, `rejects impossible targets`; Task 5, `rejects snaps on empty slots`.
4. **A timer fires early, twice, or after the player acted.** Nothing happens. Task 3, `ignores early and repeated timeouts`.
5. **Someone wins by emptying their hand while another player holds a drawn card.** The match ends cleanly and no card is lost. Task 5, `ends the match while a card is held`.

## File map

| Path | Responsibility |
|---|---|
| `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `.gitignore`, `README.md` | Workspace |
| `packages/engine/src/types.ts` | Domain types and constants |
| `packages/engine/src/deck.ts` | Seed, commitment, shuffle, card values |
| `packages/engine/src/protocol.ts` | Zod schemas, view types, log types |
| `packages/engine/src/fsm.ts` | `createRoom`, `removeSeat`, `applyCommand` dispatch, turns, timeouts, showdown |
| `packages/engine/src/abilities.ts` | Ability handlers |
| `packages/engine/src/snap.ts` | Snap, penalty and give handlers |
| `packages/engine/src/cards.ts` | Shared helpers: draw with reshuffle, move card, end peeks |
| `packages/engine/src/projection.ts` | `projectForSeat`, `eventsForSeat` |
| `packages/engine/src/bot.ts` | Bot memory and decisions |
| `packages/engine/src/index.ts` | Public exports |
| `packages/engine/test/helpers.ts` | `rig` and assertions |
| `packages/engine/test/*.test.ts` | `deck`, `protocol`, `fsm`, `abilities`, `snap`, `privacy`, `bot`, `fuzz` |

---

### Task 1: Replace the repo, add types and deck

**Interfaces, produces (`types.ts`):**

```ts
export type Rank = 'A'|'2'|'3'|'4'|'5'|'6'|'7'|'8'|'9'|'10'|'J'|'Q'|'K'|'JOKER';
export type Suit = 'H'|'D'|'C'|'S'|'JOKER';
export interface CardFace { rank: Rank; suit: Suit }
export interface Card extends CardFace { id: string; knownBy: string[] } // seatIds
export interface GameConfig { jokers: boolean; blackKingValue: number }  // default true, 10
export type Difficulty = 'casual' | 'tactical';
export interface Cosmetics {
  avatarConfig: { bg: string; shape: string; eyes: string; accessory: string; accent: string };
  deckFaceTheme: string; cardBackTheme: string;
}
export interface Seat {
  seatId: string; seatIndex: number; displayName: string; cosmetics: Cosmetics | null;
  isBot: boolean; difficulty: Difficulty | null; slots: (Card | null)[];
}
export type Phase = 'LOBBY'|'INIT_PEEK'|'DRAW'|'DECIDE'|'ABILITY'|'GIVE'|'SHOWDOWN';
export type AbilityKind = 'PEEK_SELF'|'PEEK_OPP'|'BLIND_SWAP'|'BLACK_KING_PEEK'|'BLACK_KING_SWAP';
export interface SlotRef { seatId: string; slotIndex: number }
export interface ActivePeek extends SlotRef { viewerSeatId: string; cardId: string; expiresAtMs: number }
export interface MatchResult {
  reason: 'CAMBIO' | 'HAND_CLEARED'; scores: Record<string, number>; winners: string[];
}
export interface RoomState {
  matchId: string; config: GameConfig; seq: number; phase: Phase; seats: Seat[];
  turnSeatId: string | null; turnCount: number; deadlineMs: number | null;
  deck: Card[]; discard: Card[];                       // top of each is the last element
  drawn: { card: Card; source: 'DECK' | 'DISCARD' } | null;
  ability: { kind: AbilityKind; kingTarget: SlotRef | null } | null;
  snapWindow: { discardSeq: number; rank: Rank; claimed: boolean } | null;
  give: { from: string; to: SlotRef; resumePhase: Phase; resumeRemainingMs: number } | null;
  cambio: { callerSeatId: string; turnsLeft: number } | null;
  peeks: ActivePeek[]; seed: string | null; seedHash: string | null; shuffleCount: number;
  result: MatchResult | null;
}
```

`discardSeq` is the `seq` of the command that made the discard.

**Produces (`deck.ts`):**

```ts
export function createSeed(): string;                  // 32 bytes from crypto.getRandomValues, hex
export function hashSeed(seedHex: string): string;     // SHA-256 of the raw bytes, hex
export function buildDeck(config: GameConfig): CardFace[];
export function shuffleCards(faces: CardFace[], seedHex: string, shuffleIndex: number): Card[];
export function cardValue(card: CardFace, config: GameConfig): number;
```

- [ ] **Step 1: Tag and clear.** Run `git tag v1-final`, then `git rm -r --quiet` on: `Dockerfile README.md ai cmd deploy docker-compose.yml go.mod go.sum infra internal models scripts web`. Expected: `git ls-files` lists only `docs/` and any root dotfiles, and `git status --short` still shows the four untracked paths.
- [ ] **Step 2: Scaffold.** Create the workspace files and `packages/engine` (`"name": "@cambio/engine"`, `"type": "module"`, `exports` pointing to `src/index.ts`, scripts `test: vitest run`, `typecheck: tsc --noEmit`). Root scripts `test` and `typecheck` run `pnpm -r`. `.gitignore`: `node_modules`, `dist`, `.wrangler`, `.next`, `.env*`, `.DS_Store`. README: what v2 is, the three projects, test commands, and that v1 lives at tag `v1-final`. Run `pnpm install`.
- [ ] **Step 3: Write `types.ts`** as above and failing `deck.test.ts`:
  - `builds 54 or 52 unique faces`
  - `scores cards`: red K -1, JOKER 0, A 1, 7 is 7, J and Q 10, black K 10, black K 13 when `blackKingValue` is 13.
  - `shuffles deterministically`: same seed and index give deep-equal output; changing either changes order.
  - `preserves every face`: sorted faces are equal before and after.
  - `gives opaque unique ids`: ids are unique; no id is shared between shuffle index 0 and 1; `knownBy` is `[]`.
  - `commits to the seed bytes`: `hashSeed('00'.repeat(32))` is `66687aadf862bd776c8fc18b8e9f8e20089714856ee233b3902a591d0d5f2925`.
  - `is unbiased`: over 20,000 seeds derived from a counter, a chosen card's frequency in each of 54 positions is within 25% of the mean.
- [ ] **Step 4: Run** `pnpm --filter @cambio/engine test`. Expected: FAIL, `deck.ts` missing.
- [ ] **Step 5: Implement `deck.ts`.** Stream block `i` is `SHA-256(seedBytes || utf8("cambio:shuffle:" + shuffleIndex + ":" + i))`, read as big-endian uint32s. For a bound `n`, discard values at or above `floor(2^32 / n) * n`. Fisher-Yates runs from the last index down. After shuffling, the card at position `p` gets the id: first 16 hex characters of `SHA-256(seedBytes || utf8("cambio:id:" + shuffleIndex + ":" + p))`.
- [ ] **Step 6: Run** tests and `pnpm typecheck`. Expected: PASS.
- [ ] **Step 7: Commit** by path: `feat!: replace v1 with v2 workspace and deck`.

### Task 2: Protocol

**Interfaces, produces (`protocol.ts`):** Zod schemas `C2SSchema` and `S2CSchema` (discriminated on `type`, strict objects), with inferred types `C2S` and `S2C`.

```ts
export type GameCommand = Exclude<C2S, { type: 'PING' }>;
export type EngineCommand = GameCommand | { type: 'TIMEOUT' };
export type RejectReason =
  | 'STALE_SEQ' | 'WRONG_PHASE' | 'NOT_YOUR_TURN' | 'NOT_SEATED' | 'NOT_HOST' | 'ALREADY_SEATED'
  | 'SEAT_TAKEN' | 'ROOM_FULL' | 'NOT_ENOUGH_PLAYERS' | 'INVALID_TARGET' | 'PLAY_PAUSED'
  | 'FINISH_DRAW_FIRST' | 'SNAP_REJECTED' | 'HAND_FULL' | 'NOT_EXPIRED';
export type LogType =
  | 'PLAYER_JOINED' | 'GAME_STARTED' | 'TURNS_BEGAN' | 'DREW_DECK' | 'DREW_DISCARD' | 'DISCARDED'
  | 'SWAPPED' | 'PEEKED' | 'BLIND_SWAPPED' | 'KING_SWAPPED' | 'ABILITY_SKIPPED' | 'SNAPPED'
  | 'SNAP_FAILED' | 'GAVE_CARD' | 'CAMBIO_CALLED' | 'RESHUFFLED' | 'SHOWDOWN';
export interface MoveLogEntry {
  seq: number; type: LogType; atMs: number; seatId: string | null;
  target?: SlotRef; ownSlotIndex?: number; card?: CardFace; timedOut?: boolean;
}
export type EngineEvent =
  | { audience: 'all'; entry: MoveLogEntry }
  | { audience: string; peek: SlotRef & { card: CardFace; durationMs: number } }; // audience = seatId
export interface ProjectedCardSlot {
  slotIndex: number; cardId: string; faceUp: boolean; card?: CardFace; knownByViewer: boolean;
}
export interface AbilityTargetingState {
  actorSeatId: string; ability: AbilityKind; promptText: string;
  validTargets: SlotRef[]; validOwnSlots: number[]; expiresAtMs: number;
}
export interface SeatView {
  matchId: string; seq: number; phase: Phase; config: GameConfig; viewerSeatId: string;
  seats: Array<Omit<Seat, 'slots'> & { slots: (ProjectedCardSlot | null)[] }>;
  turnSeatId: string | null; turnCount: number; deadlineMs: number | null;
  deckCount: number; discardCount: number; discardTop: (CardFace & { cardId: string }) | null;
  drawn: { seatId: string; source: 'DECK'|'DISCARD'; cardId: string; card?: CardFace } | null;
  ability: AbilityTargetingState | null;
  snap: { discardSeq: number; rank: Rank; open: boolean } | null;
  give: { fromSeatId: string; to: SlotRef } | null;
  cambio: { callerSeatId: string; turnsLeft: number } | null;
  seedHash: string | null; seed?: string; result: MatchResult | null;
}
```

Every C2S message except `PING` has `clientCmdId` (UUID v4) and `expectedSeq` (integer ≥ 0). Payloads follow source §4.3 with the design's changes:

- `JOIN_SEAT { seatIndex?: 0-5 }`; `START_GAME { botCount?: 0-5, botDifficulty? }`; `DRAW_DECK`; `DRAW_DISCARD`; `CALL_CAMBIO`; `DECLINE_ABILITY`
- `DISCARD_DRAWN { useAbility?: boolean }`; `SWAP_DRAWN_WITH_SLOT { slotIndex }`; `GIVE_CARD { ownSlotIndex }`
- `USE_ABILITY_TARGET { targetSeatId, targetSlotIndex, ownSlotIndex? }`
- `SNAP_ATTEMPT { targetSeatId, targetSlotIndex, targetCardId, discardSeq }`

All slot indices are 0-7. S2C follows source §4.3, except `STATE_PATCH { seq, view, events: MoveLogEntry[] }`.

- [ ] **Step 1: Write failing `protocol.test.ts`:** `accepts every command` (one valid sample per type); `rejects malformed commands` (missing `clientCmdId`, non-UUID id, slot 8, slot -1, slot 1.5, unknown `type`, extra key, `TIMEOUT` from a client); `accepts every server message`.
- [ ] **Step 2: Run** the test. Expected: FAIL, module missing.
- [ ] **Step 3: Implement `protocol.ts`.** Type the view schema as `z.ZodType<SeatView>` so the two cannot drift.
- [ ] **Step 4: Run** tests and typecheck. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(engine): add wire protocol`.

### Task 3: Lobby, turns, Cambio, showdown, timeouts

**Interfaces, produces:**

```ts
// fsm.ts
export interface CommandCtx {
  seatId: string | null; nowMs: number;                 // seatId is null for TIMEOUT
  seed?: string;                                        // required for START_GAME
  joiner?: { displayName: string; cosmetics: Cosmetics | null }; // required for JOIN_SEAT
}
export type ApplyResult =
  | { ok: true; nextState: RoomState; events: EngineEvent[] }
  | { ok: false; reason: RejectReason };
export function createRoom(matchId: string, config?: Partial<GameConfig>): RoomState;
export function removeSeat(state: RoomState, seatId: string): RoomState; // LOBBY only, else same state
export function applyCommand(state: RoomState, cmd: EngineCommand, ctx: CommandCtx): ApplyResult;
// cards.ts, all operating on a draft the reducer already cloned
export function drawFromDeck(draft: RoomState, events: EngineEvent[], nowMs: number): Card;
export function endPeeksOn(draft: RoomState, cardId: string): void;
export function discardCard(draft: RoomState, card: Card): void; // pushes, ends peeks, opens snap window
// test/helpers.ts
export function rig(o: { hands: string[][]; deck?: string[]; discard?: string[]; jokers?: boolean }): RoomState;
export function run(s: RoomState, seat: string, cmd: object, nowMs?: number): Extract<ApplyResult, { ok: true }>;
export function rejects(s: RoomState, seat: string, cmd: object, reason: RejectReason, nowMs?: number): void;
```

`rig` uses seats `s0`, `s1`…, phase `DRAW`, turn `s0`, `nowMs` 1000, and notation such as `'7H'`, `'10S'`, `'JOKER'`, with `'-'` for an empty slot. The last item of `deck` is drawn first. Unlisted cards fill the bottom of the deck. `run` and `rejects` add `clientCmdId` and the current `expectedSeq` unless given; `rejects` also asserts the input state is unchanged.

Checks run in this order: seated, paused by give, `expectedSeq`, phase, turn, target. During a give, everything except `GIVE_CARD` from the giver and `TIMEOUT` is `PLAY_PAUSED`.

- [ ] **Step 1: Write `helpers.ts` and failing `fsm.test.ts`:**
  - Lobby: `seats players` (lowest free index by default; `SEAT_TAKEN`, `ALREADY_SEATED`, `ROOM_FULL`); `only the lowest seat starts` (`NOT_HOST`); `needs two seats` (`NOT_ENOUGH_PLAYERS`); `adds bots` (one human with `botCount: 3` gives four seats; exceeding six is `ROOM_FULL`); `removes a lobby seat`.
  - Deal: four cards each, one discard, `snapWindow` null, `seedHash === hashSeed(seed)`, deadline now + 10000; each seat has peeks on slots 2 and 3 only.
  - `begins turns after the peek`: `TIMEOUT` at the deadline gives phase `DRAW`, turn on the lowest seat, no peeks.
  - `swaps a drawn card in`: old card is on top of discard, the new card's `knownBy` has only the actor, turn advances, window rank is the old card's.
  - `swapping out a 7 triggers nothing`; `a discarded 7 taken from the pile triggers nothing`; `useAbility false skips it`.
  - `rejects out-of-order play`: wrong turn, second draw, discard before draw, Cambio after draw, stale seq, swap into empty slot.
  - `reshuffles an empty deck`: top discard stays; reshuffled ids are all new; `knownBy` is empty; `shuffleCount` rises; a card is drawn.
  - `gives everyone else one final turn`: three seats; `s1` calls; `s2` and `s0` play; then `SHOWDOWN`. A second Cambio is `WRONG_PHASE`.
  - `scores and breaks ties`: caller 5 vs 6, caller wins; caller 5 vs 5, other wins; caller 5 vs 5 vs 5, both non-callers win; caller 9 vs 4 vs 4, both non-callers win.
  - `applies timeouts`: `DRAW` draws and discards without an ability; `DECIDE` discards without an ability; both advance the turn and log `timedOut: true`.
  - `ignores early and repeated timeouts`: before the deadline is `NOT_EXPIRED`; a second one at the same `nowMs` is `NOT_EXPIRED`; in `LOBBY` or `SHOWDOWN` it is `WRONG_PHASE`.
  - `never mutates input`: deep-freeze the state before each command of a scripted match.
- [ ] **Step 2: Run** the test. Expected: FAIL.
- [ ] **Step 3: Implement `cards.ts` and `fsm.ts`.** `applyCommand` uses `structuredClone` once, then dispatches. Until Task 4, an ability discard advances the turn.
- [ ] **Step 4: Run** tests and typecheck. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(engine): add lobby, turns and showdown`.

### Task 4: Abilities

**Interfaces, produces (`abilities.ts`):** `abilityFor(card: CardFace): AbilityKind | null`; `validTargets(state: RoomState): SlotRef[]`; and draft handlers `useAbilityTarget`, `declineAbility` called from `applyCommand`.

- [ ] **Step 1: Write failing `abilities.test.ts`:**
  - `maps ranks`: 7, 8 `PEEK_OPP`; 9, 10 `PEEK_SELF`; J, Q `BLIND_SWAP`; KS, KC `BLACK_KING_PEEK`; KH, A, JOKER null.
  - `peeks own` and `peeks opponent`: one private event for the actor with the right card and `durationMs: 5000`; the public `PEEKED` entry has no `card`; `knownBy` gains the actor; turn advances and the peek stays active.
  - `blind swaps`: cards trade slots, ids and `knownBy` move with them, no card appears in any event. Missing `ownSlotIndex` is `INVALID_TARGET`.
  - `black king peeks then swaps`: the first target gives kind `BLACK_KING_SWAP`, `kingTarget` set, fresh 15000 deadline; the second swaps. A different second target is `INVALID_TARGET`.
  - `black king can decline` at either stage; `declines any ability`.
  - `rejects impossible targets`: empty slot, slot 7 on a four-card hand, unknown seat, self for `PEEK_OPP`, opponent for `PEEK_SELF`.
  - `times out`: at 15000 the ability is skipped and the turn advances.
  - `works on the caller's hand` during the final round.
  - `ends a peek when its card moves`.
- [ ] **Step 2: Run** the test. Expected: FAIL.
- [ ] **Step 3: Implement** and enter phase `ABILITY` from `DISCARD_DRAWN`.
- [ ] **Step 4: Run** all tests and typecheck. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(engine): add card abilities`.

### Task 5: Snaps

**Interfaces, produces (`snap.ts`):** draft handlers `snapAttempt` and `giveCard(draft, ownSlotIndex, ctx, events, timedOut)`.

Checks in order: give pending is `PLAY_PAUSED`; phase must be `DRAW`, `DECIDE` or `ABILITY`; Cambio called, no window, wrong `discardSeq` or claimed is `SNAP_REJECTED`; snapper holding the drawn card is `FINISH_DRAW_FIRST`; 8 cards is `HAND_FULL`; empty slot or unknown seat is `INVALID_TARGET`; card id mismatch is `SNAP_REJECTED`; then compare ranks. `expectedSeq` is ignored.

- [ ] **Step 1: Write failing `snap.test.ts`:**
  - `snaps own card`: slot empties, card tops the discard, window claimed, turn and deadline unchanged.
  - `resolves a race`: two valid snaps with the same `expectedSeq` and `discardSeq`; first wins, second is `SNAP_REJECTED`; both orders tested.
  - `a losing wrong-rank snap costs nothing` once the window is claimed.
  - `penalizes a wrong rank`: one card in the lowest empty slot, `knownBy` empty, window still open, no card face in any event. With four cards it lands in slot 4; with slot 1 empty it lands in slot 1.
  - `rejects a snap when the target card moved`: blind swap, then snap with the old id: no penalty.
  - `rejects snaps on empty slots`, `rejects at eight cards`, `rejects while holding a drawn card`, `rejects after Cambio`, `rejects on the opening discard`.
  - `snaps an opponent card without a prior peek`, then `GIVE_CARD` fills the emptied slot; the giver stays in the given card's `knownBy` if they knew it.
  - `pauses all play during a give`: draw, snap and Cambio from every seat are `PLAY_PAUSED`; afterwards the earlier phase resumes with its remaining time (12000 left before means now + 12000 after).
  - `gives automatically on timeout`: lowest occupied slot.
  - `wins on an empty hand` by own snap and by giving the last card. `does not win while owed a card`: the target's last card is snapped.
  - `ends the match while a card is held`: `s1` clears during `s0`'s `DECIDE`; result is `HAND_CLEARED`, winner `s1`, and every card is still present once.
  - `cancels a black king whose peeked card is snapped`: turn advances after the give.
- [ ] **Step 2: Run** the test. Expected: FAIL.
- [ ] **Step 3: Implement `snap.ts`.** For the King case, the give resumes by advancing the turn.
- [ ] **Step 4: Run** all tests and typecheck. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(engine): add snap races and penalties`.

### Task 6: Projection and privacy

**Interfaces, produces (`projection.ts`):**

```ts
export function projectForSeat(state: RoomState, viewerSeatId: string, nowMs: number): SeatView;
export function eventsForSeat(events: EngineEvent[], seatId: string): EngineEvent[];
```

- [ ] **Step 1: Write failing `privacy.test.ts`.** An independent oracle in the test, not shared with `projection.ts`, computes which card ids a viewer may see: discard top; the viewer's unexpired peeks; the drawn card if the viewer drew it or it came from the discard; everything in `SHOWDOWN`.
  - `leaks nothing in any phase`: play 300 seeded random 4-player matches with random legal commands. After every command and for every seat, walk `JSON.parse(JSON.stringify(view))`; every object with `rank` and `suit` must belong to an allowed id, and the seed string must not appear before `SHOWDOWN`. Assert that every phase and at least one reshuffle was visited.
  - `views are blind to hidden values`: swap the faces of two hidden cards in state; the viewer's serialized view is byte-identical.
  - `private events reach only their viewer`; `public entries name only visible cards`.
  - `hides an expired peek`: visible at 4999 ms, hidden at 5000 ms.
  - `knownByViewer follows a swapped card` and is false after a reshuffle.
  - `reveals all at showdown`, including `seed`, with `hashSeed(view.seed) === view.seedHash`.
  - `ability targets go to every seat` with `promptText`, matching `validTargets`.
  - `views satisfy the wire schema` through `S2CSchema`.
- [ ] **Step 2: Run** the test. Expected: FAIL.
- [ ] **Step 3: Implement `projection.ts`** by constructing each object field by field. No spreading of `RoomState`, `Seat` or `Card`.
- [ ] **Step 4: Run** all tests and typecheck. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(engine): add per-seat projection`.

### Task 7: Bots, fuzzing and results

**Interfaces, produces (`bot.ts`):**

```ts
export type Rng = () => number;                        // [0, 1)
export type BotMemory = Record<string, CardFace>;      // by cardId
export type BotAction = GameCommand extends infer C
  ? C extends GameCommand ? Omit<C, 'clientCmdId' | 'expectedSeq'> : never : never;
export function observe(memory: BotMemory, view: SeatView, difficulty: Difficulty, rng: Rng): BotMemory;
export function decideTurn(view: SeatView, memory: BotMemory, difficulty: Difficulty, rng: Rng): BotAction | null;
export function decideSnap(view: SeatView, memory: BotMemory, difficulty: Difficulty, rng: Rng): BotAction | null;
```

Both return null when the bot has nothing to do. `observe` records every face visible in the view and drops ids no longer in any hand or drawn. `casual` forgets each remembered card with probability 0.12 per call and skips a possible snap with probability 0.5.

Tactical policy: an unknown card counts as 6. Take the discard if it is at least 3 below the highest expected own card. Swap a drawn card into the highest expected slot if that lowers the total; otherwise discard and use the ability. Peek unknown cards first. Swap with a King only if it lowers its own total; blind swap only when its highest known card exceeds 6, otherwise decline. Snap only cards it remembers. Give the highest expected card. Call Cambio at an expected total of 5 or less, or from turn 60 onward.

- [ ] **Step 1: Write failing `bot.test.ts`:** `always acts legally` (200 matches of each difficulty; every action is accepted); `snaps only remembered cards`; `gives its worst card`; `calls Cambio when low`; `tactical beats casual` (over 1,000 seeded 2-player matches with alternating seats, tactical takes more than 55% with ties as 0.5).
- [ ] **Step 2: Run** the test. Expected: FAIL.
- [ ] **Step 3: Implement `bot.ts`** and export the public API from `index.ts`.
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Write `fuzz.test.ts`:** 10,000 four-player matches, plus 1,000 each with 2 and 6 players, alternating 52 and 54 cards. Mix random legal moves, bot moves, deliberately illegal commands and timeouts. After every command assert: total cards equal 52/54 with unique ids; at most 8 slots; `seq` rises by 1 on success only; a non-terminal state has a deadline. Fail any match over 5,000 commands. From turn 40, random players call Cambio when they can. On failure print the match seed and command index; `FUZZ_SEED=<seed>` replays one match. Write `{ games, commands, rejected, reshuffles, maxCommands, durationMs }` to `bench/results/engine-fuzz.json`.
- [ ] **Step 6: Run** `pnpm test && pnpm typecheck`. Expected: PASS and the results file exists. If a match fails, fix the engine, add a named regression test, and rerun.
- [ ] **Step 7: Update the README** with the measured numbers and **commit:** `feat(engine): add bots and fuzz verification`.
