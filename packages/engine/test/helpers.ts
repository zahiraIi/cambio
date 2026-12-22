import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { buildDeck, hashSeed } from '../src/deck.ts';
import { applyCommand, createRoom, type ApplyResult, type CommandCtx } from '../src/fsm.ts';
import type { EngineCommand, MoveLogEntry, PeekReveal, RejectReason } from '../src/protocol.ts';
import type { Card, CardFace, Rank, RoomState, Seat, Suit } from '../src/types.ts';

export const SEED = '11'.repeat(32);
export const NOW = 1000;

/** '7H' -> 7 of hearts, 'JOKER' -> joker. */
export function face(text: string): CardFace {
  if (text === 'JOKER') return { rank: 'JOKER', suit: 'JOKER' };
  return { rank: text.slice(0, -1) as Rank, suit: text.slice(-1) as Suit };
}

export function label(card: CardFace | null | undefined): string {
  if (!card) return '-';
  return card.rank === 'JOKER' ? 'JOKER' : card.rank + card.suit;
}

export function makeSeat(index: number, isBot = false): Seat {
  return {
    seatId: `s${index}`, seatIndex: index, displayName: `Player ${index}`,
    cosmetics: null, isBot, difficulty: isBot ? 'tactical' : null, slots: [],
  };
}

/** A room mid-match on s0's draw. The last item of `deck` is drawn first; '-' is an empty slot. */
export function rig(o: {
  hands: string[][]; deck?: string[]; discard?: string[]; jokers?: boolean;
}): RoomState {
  const config = { jokers: o.jokers ?? true, blackKingValue: 10 };
  const pool = buildDeck(config);
  let nextId = 0;
  const take = (text: string): Card => {
    const at = pool.findIndex((c) => label(c) === text);
    if (at < 0) throw new Error(`rig: ${text} is not available`);
    const [picked] = pool.splice(at, 1);
    return { ...picked!, id: `c${nextId++}`, knownBy: [] };
  };
  const seats = o.hands.map((hand, i) => ({
    ...makeSeat(i),
    slots: hand.map((text) => (text === '-' ? null : take(text))),
  }));
  const deckTop = (o.deck ?? []).map(take);
  const discard = (o.discard ?? [label(pool[0])]).map(take);
  const deckRest = [...pool].map((c) => take(label(c)));
  return {
    ...createRoom('match', config),
    seq: 10, phase: 'DRAW', seats, turnSeatId: 's0', deadlineMs: NOW + 30_000,
    deck: [...deckRest, ...deckTop], discard,
    seed: SEED, seedHash: hashSeed(SEED), shuffleCount: 1,
  };
}

function send(s: RoomState, seat: string | null, cmd: object, nowMs: number, ctx: Partial<CommandCtx>) {
  const full = { clientCmdId: randomUUID(), expectedSeq: s.seq, ...cmd } as unknown as EngineCommand;
  return applyCommand(s, full, { seatId: seat, nowMs, ...ctx });
}

export type Accepted = Extract<ApplyResult, { ok: true }>;

export function run(
  s: RoomState, seat: string | null, cmd: object, nowMs = NOW, ctx: Partial<CommandCtx> = {},
): Accepted {
  const result = send(s, seat, cmd, nowMs, ctx);
  if (!result.ok) throw new Error(`${JSON.stringify(cmd)} rejected: ${result.reason}`);
  expect(result.nextState.seq).toBe(s.seq + 1);
  return result;
}

export function rejects(
  s: RoomState, seat: string | null, cmd: object, reason: RejectReason, nowMs = NOW,
  ctx: Partial<CommandCtx> = {},
): void {
  const before = structuredClone(s);
  expect(send(s, seat, cmd, nowMs, ctx)).toEqual({ ok: false, reason });
  expect(s).toEqual(before);
}

/** Runs several commands in order and returns the final state. */
export function script(s: RoomState, ...steps: [seat: string | null, cmd: object, nowMs?: number][]) {
  return steps.reduce((state, [seat, cmd, nowMs]) => run(state, seat, cmd, nowMs).nextState, s);
}

export const seatOf = (s: RoomState, id: string) => s.seats.find((x) => x.seatId === id)!;
export const hand = (s: RoomState, id: string) => seatOf(s, id).slots.map(label);
export const slot = (s: RoomState, id: string, i: number) => seatOf(s, id).slots[i] ?? null;
export const top = (s: RoomState) => label(s.discard.at(-1));
export const entries = (r: Accepted): MoveLogEntry[] =>
  r.events.flatMap((e) => ('entry' in e ? [e.entry] : []));
export const peeks = (r: Accepted): (PeekReveal & { audience: string })[] =>
  r.events.flatMap((e) => ('peek' in e ? [{ audience: e.audience, ...e.peek }] : []));

export const allCards = (s: RoomState): Card[] => [
  ...s.seats.flatMap((x) => x.slots.filter((c) => c !== null)),
  ...s.deck, ...s.discard, ...(s.drawn ? [s.drawn.card] : []),
];

export function expectFullDeck(s: RoomState): void {
  const cards = allCards(s);
  expect(cards.map(label).sort()).toEqual(buildDeck(s.config).map(label).sort());
  expect(new Set(cards.map((c) => c.id)).size).toBe(cards.length);
}

export function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}
