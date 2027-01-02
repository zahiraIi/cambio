# Cambio v2: engine design (project 1 of 3)

Status: approach and rules approved in conversation on 2026-12-21. Items marked **(call)** are the builder's choices.

Source: `2026-12-21-cambio-v2-architecture-source.md`. Where the two differ, this document wins.

## Intent

Replace the Go/vanilla-JS/Python game with a free-to-host, always-on multiplayer Cambio whose reliability and privacy claims are backed by reproducible tests. Three projects, in order, each with its own plan:

1. **Engine** (this document): `packages/engine`, pure TypeScript.
2. **Real-time**: `apps/realtime`, plus the recovery and load benchmarks.
3. **Accounts**: `apps/web` API, plus the Neon query proof.

## Goals

- All rules in a pure, synchronous, deterministic reducer with no I/O or clock.
- No unauthorized card value reaches any seat, in any phase.
- Frontend-ready protocol, validated with Zod.
- 10,000+ randomized full games with cards conserved and no deadlocks.

## Non-goals

UI, networking, persistence, Elo, neural-net bots, Stripe, ads, Kubernetes, LLM coaching. The existing weights are not carried over: they were trained on the old rules.

## Approaches

- **Full replacement in TypeScript (chosen).** One language and one engine shared by server and UI. Cost: the rules are rewritten and retested.
- **Keep the Go engine, add persistence.** Less rewriting, but it cannot run natively in a Durable Object.
- **Compile Go to WASM.** Keeps the code, but adds payload and awkward debugging, and the rules change anyway.

## Repository

Work directly on `main`. Tag the current commit `v1-final`, then remove the Go, Python, web, Docker, Terraform and model files. Keep `docs/`. Leave the untracked `CLAUDE.md`, `reports/`, `research_notes/` and `.playwright-mcp/` untouched. No AWS resources exist. Pushing is a separate step.

## Rules

- 2-6 seats. 54 cards (jokers configurable off). Red King -1, Joker 0, Ace 1, 2-10 face value, J/Q 10, Black King 10 (configurable).
- Four face-down cards each, slots 0-3. Slots 2 and 3 are shown to their owner automatically for 10 seconds, then seat 0 begins **(call: automatic, so no peek command is needed)**.
- The card turned face up at the deal is the burn card: nobody may take it. Nor may anyone take a card that was snapped onto the pile. The next turn discard can be taken as usual.
- A turn: call Cambio, or draw from the deck or discard pile. Then swap the drawn card into an occupied slot, or discard it.
- Discarding a card drawn from the deck may trigger its ability; the player can opt out. Swapped-out cards and cards taken from the discard pile never trigger one.
- 7/8: peek opponent. 9/10: peek own. J/Q: blind swap. Black King: peek one opponent card, then optionally swap it with one of your own.
- If a snap removes the card a Black King just peeked, the ability ends **(call)**.

### Snapping

- Each turn discard opens a window identified by `discardSeq`; the initial face-up card does not. One successful snap per window. A snapped card does not open a new window.
- The window closes when the next player takes that card from the discard pile **(call)**.
- Any seat may snap its own or any opponent's card, without having peeked at it. Drawing from either pile ends snapping for everyone.
- Right rank: the card goes to the discard pile. For an opponent's card, the snapper then gives one of their own cards into the emptied slot. All other play pauses until they do **(call)**.
- Wrong rank: the snapper takes one face-down penalty card that nobody sees, in the lowest empty slot, up to slot 7. The attempted card stays hidden.
- A stale or already-won `discardSeq` is `SNAP_REJECTED`: no penalty and no state change.
- A snap names the card it aims at (`targetCardId`). If another card has moved into that slot, it is `SNAP_REJECTED` with no penalty **(call)**.
- After a wrong snap, that player alone must wait 3 seconds before trying another (`SNAP_PAUSED`), so a slip costs one card.
- A seat holding 8 cards takes no penalty card, so it gets one guess for each discard, then `HAND_FULL`. This keeps guessing costly and guarantees the deck can always be replenished. (Until 2026-12-22 such a seat could not snap at all, which locked players out for good.)
- Snapping goes on after Cambio is called, except by the caller or on the caller's cards (`HAND_LOCKED`, no penalty). When every turn has been played and the final discard is unsnapped, the `LAST_SNAP` phase leaves 4 seconds to snap it before showdown (6 until 2027-01-01). (Until 2026-12-22 a Cambio call ended all snapping.)

### Ending

- Cambio: every other seat gets one final turn, then showdown. The caller's hand stays hidden until then and is locked: abilities may look at its cards but not swap them. A black king used on it only looks, and a blind swap with no other hand to target is skipped. (Until 2026-12-22 abilities could swap it.)
- Lowest total wins. A tie involving the caller goes to the non-callers; tied non-callers share the win.
- Emptying your hand wins immediately, unless you are owed a card from an opponent's snap.
- An empty deck is refilled by reshuffling the discard pile except its top card.

### Timeouts **(call: durations)**

The state exposes one `deadlineMs`; the host sends a system `TIMEOUT` when it passes.

| Waiting for | Limit | On timeout |
|---|---|---|
| Starting peek | 10s | Begin turns |
| Draw | 30s | Draw from deck and discard, no ability |
| Decide | 30s | Discard, no ability |
| Ability | 15s | Skip it |
| Give a card | 10s | Give the lowest occupied slot |
| Last snap | 6s | Showdown |

A completed snap or penalty never extends the current turn's deadline. When a give interrupts a turn, the remaining time resumes afterwards.

## Interfaces

`applyCommand(state, cmd, ctx) -> { nextState, events } | { rejected, reason }`. `ctx` carries `seatId` and `nowMs`. Input state is never mutated. A rejection changes nothing, including `seq`; every accepted command raises `seq` by one.

Changes to the source protocol:

- `DISCARD_DRAWN { useAbility?: boolean }`, default true.
- `GIVE_CARD { ownSlotIndex }`, new.
- `DECLINE_ABILITY`, new. Skips any ability, including the King swap.
- `SNAP_ATTEMPT` is checked against `discardSeq`, not `expectedSeq`, so a slower snapper gets `SNAP_REJECTED` rather than a stale-sequence error.
- Other gameplay commands with the wrong `expectedSeq` get `STALE_SEQ`; the client retries from the new view.
- `SNAP_ATTEMPT` gains `targetCardId`.
- `STATE_PATCH` carries `events: MoveLogEntry[]` instead of one `event`, since one command can cause several.
- `START_GAME` is accepted only from the lowest occupied seat **(call)**.
- `TIMEOUT` is internal and is not in the client schema.

Command deduplication belongs to the real-time project.

## Privacy

- `projectForSeat` builds a view from an allow-list; it never copies state and deletes fields.
- It never exposes the seed, deck order, another seat's drawn deck card, or another seat's peeks.
- The viewer sees a face-down card's value only during their own active peek. Moving or discarding the card ends the peek.
- An ability peek lasts up to 5 seconds **(call)**. The turn lasts as long as the look, so the card is face down before the next turn begins. The player can end it early with `DECLINE_ABILITY`. `projectForSeat` takes `nowMs` so an expired peek is never shown.
- Knowledge is tracked per card, so `knownByViewer` follows a card the viewer has seen when it changes slots. It is cleared on reshuffle.
- Card IDs are opaque, derived from the secret seed, and replaced on reshuffle. Otherwise a discarded card could be recognized later.
- Events carry an audience. Public log entries never name a hidden card.
- Validation errors never reveal a card's value.

## Fairness

The host supplies a 32-byte CSPRNG seed at start. `SHA-256(seed)` is public from the deal and the seed is revealed at showdown. Shuffles use a SHA-256 counter stream with rejection sampling and Fisher-Yates, domain-separated by reshuffle number. A synchronous hash library (`@noble/hashes`) keeps the reducer synchronous **(call)**. This proves the deck was not changed after the deal, not that the server chose the seed blindly.

## Bots

A bot receives only its `SeatView` and its own memory of what it was shown, never `RoomState`, so it cannot cheat. `casual` forgets and errs; `tactical` remembers and plays expected value. Randomness is injected.

## Later projects: decisions already made

- Only matches made up entirely of signed-in humans change Elo.
- Guest and bot matches are saved as casual; bots are stored without an account, so `match_participants.user_id` must be nullable with a different primary key.

## Done when

- `fsm.test.ts` covers every rule above, including timeouts and snap races.
- `privacy.test.ts` checks every seat's view and events in every phase, including after a reshuffle.
- `fuzz.test.ts` completes 10,000+ seeded four-player games, plus smaller 2- and 6-player runs, conserving 52/54 cards, with a printed seed for any failure.
- Type-check passes and a results artifact is written to `bench/results/`.

## Left to the builder

File layout within `packages/engine/src`, internal state shape, bot heuristics, event names, test helpers.
