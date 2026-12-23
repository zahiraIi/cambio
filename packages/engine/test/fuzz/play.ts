import { validTargets } from '../../src/abilities.ts';
import { buildDeck } from '../../src/deck.ts';
import type { CardFace, Difficulty, RoomState } from '../../src/types.ts';
import { BotTable } from '../bots.ts';
import { allCards, label } from '../helpers.ts';
import { apply, occupied, pick, randomMove, rngFrom, startMatch, TIMEOUT, type Move, type Rng } from '../random.ts';

export interface Tally {
  games: number; commands: number; rejected: number; snaps: number; penalties: number;
  reshuffles: number; handsCleared: number; maxCommands: number;
}
export const emptyTally = (): Tally => ({
  games: 0, commands: 0, rejected: 0, snaps: 0, penalties: 0, reshuffles: 0, handsCleared: 0, maxCommands: 0,
});

const MAX_COMMANDS = 5000;

/** How many of each face a set of cards holds. */
function countFaces(cards: CardFace[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const card of cards) {
    const key = label(card);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}
const FULL_DECK = new Map([true, false].map((jokers) =>
  [jokers, countFaces(buildDeck({ jokers, blackKingValue: 10 }))]));

function isFullDeck(cards: CardFace[], jokers: boolean): boolean {
  const expected = FULL_DECK.get(jokers)!;
  const actual = countFaces(cards);
  if (actual.size !== expected.size) return false;
  for (const [key, count] of expected) if (actual.get(key) !== count) return false;
  return true;
}

function checkInvariants(s: RoomState): void {
  const fail = (what: string) => { throw new Error(what); };
  const cards = allCards(s);
  if (!isFullDeck(cards, s.config.jokers)) fail('cards not conserved');
  if (new Set(cards.map((c) => c.id)).size !== cards.length) fail('duplicate card id');
  if (s.seats.some((seat) => seat.slots.length > 8)) fail('more than 8 slots');
  for (const p of s.peeks) {
    const held = s.seats.find((x) => x.seatId === p.seatId)?.slots[p.slotIndex];
    if (held?.id !== p.cardId) fail('peek outlived its card');
  }
  if (s.phase === 'SHOWDOWN') {
    if (!s.result || s.result.winners.length === 0) fail('no winner');
    return;
  }
  if (s.deadlineMs === null) fail('no deadline');
  const phase = s.give ? s.give.resumePhase : s.phase;
  if ((s.phase === 'GIVE') !== (s.give !== null)) fail('give out of step with phase');
  if ((phase === 'DECIDE') !== (s.drawn !== null)) fail('held card out of step with phase');
  if (s.phase === 'ABILITY') {
    const targets = validTargets(s);
    if (targets.length === 0 && s.ability!.kind !== 'LOOKING') fail('ability without targets');
    const filled = (id: string, i: number) => s.seats.find((x) => x.seatId === id)!.slots[i];
    if (targets.some((t) => !filled(t.seatId, t.slotIndex))) fail('ability targets an empty slot');
  }
  for (const seat of s.seats) {
    if (occupied(seat).length === 0 && s.give?.to.seatId !== seat.seatId) fail('empty hand still in play');
  }
}

/** A schema-valid command that is usually illegal at this moment. */
function junkMove(s: RoomState, rng: Rng): Move {
  const slot = () => Math.floor(rng() * 8);
  const anySeat = () => pick([...s.seats.map((x) => x.seatId), 'ghost'], rng);
  const cmd = pick<object>([
    { type: 'JOIN_SEAT', seatIndex: Math.floor(rng() * 6) },
    { type: 'START_GAME', botCount: Math.floor(rng() * 6) },
    { type: 'PEEK_INITIAL', slotIndex: slot() },
    { type: 'DRAW_DECK' }, { type: 'DRAW_DISCARD' }, { type: 'DISCARD_DRAWN' },
    { type: 'SWAP_DRAWN_WITH_SLOT', slotIndex: slot() },
    { type: 'USE_ABILITY_TARGET', targetSeatId: anySeat(), targetSlotIndex: slot(), ownSlotIndex: slot() },
    { type: 'USE_ABILITY_TARGET', targetSeatId: anySeat(), targetSlotIndex: slot() },
    { type: 'DECLINE_ABILITY' }, { type: 'GIVE_CARD', ownSlotIndex: slot() },
    {
      type: 'SNAP_ATTEMPT', targetSeatId: anySeat(), targetSlotIndex: slot(), targetCardId: 'stale',
      discardSeq: s.snapWindow?.discardSeq ?? 0,
    },
    { type: 'DRAW_DECK', expectedSeq: s.seq - 1 },
    { type: 'TIMEOUT' },
  ], rng);
  return { seat: anySeat(), cmd };
}

/** Plays one match to the end, checking every invariant after every command. */
export function fuzzMatch(seed: number, seats: number, tally: Tally): void {
  const rng = rngFrom(seed);
  let nowMs = 0;
  let count = 0;
  try {
    let s = startMatch({ seed, seats, jokers: seed % 2 === 0 });
    const difficulties = Object.fromEntries(s.seats.map((seat, i): [string, Difficulty] =>
      [seat.seatId, i % 2 ? 'casual' : 'tactical']));
    // A quarter of matches are mostly played by bots.
    const bots = seed % 4 === 1 ? new BotTable(difficulties, rng) : null;
    checkInvariants(s);
    bots?.observe(s, nowMs);

    while (s.phase !== 'SHOWDOWN') {
      if (++count > MAX_COMMANDS) throw new Error('match did not finish');
      if (rng() < 0.1) {
        const before = JSON.stringify(s);
        const r = apply(s, junkMove(s, rng), nowMs);
        if (JSON.stringify(s) !== before) throw new Error('input state was mutated');
        if (!r.ok) {
          tally.rejected++;
          continue;
        }
        s = accept(s, r.nextState, tally);
      } else {
        nowMs += Math.floor(rng() * 2500);
        if (rng() < 0.03) nowMs = Math.max(nowMs, s.deadlineMs!);
        const move = nowMs >= s.deadlineMs!
          ? TIMEOUT
          : (rng() < 0.8 && bots?.next(s, nowMs)) || randomMove(s, rng, { cambioFrom: 40, snapChance: 0.12, nowMs });
        if (move === TIMEOUT) nowMs = Math.max(nowMs, s.deadlineMs!);
        const r = apply(s, move, nowMs);
        if (!r.ok) throw new Error(`legal move ${JSON.stringify(move)} rejected: ${r.reason}`);
        for (const e of r.events) {
          if (!('entry' in e)) continue;
          if (e.entry.type === 'SNAPPED') tally.snaps++;
          if (e.entry.type === 'SNAP_FAILED') tally.penalties++;
        }
        s = accept(s, r.nextState, tally);
      }
      bots?.observe(s, nowMs);
    }
    tally.games++;
    tally.reshuffles += s.shuffleCount - 1;
    if (s.result!.reason === 'HAND_CLEARED') tally.handsCleared++;
    tally.maxCommands = Math.max(tally.maxCommands, count);
  } catch (error) {
    throw new Error(
      `match failed at command ${count}: ${(error as Error).message}. ` +
      `Replay with FUZZ_SEED=${seed} FUZZ_SEATS=${seats}`, { cause: error },
    );
  }
}

function accept(before: RoomState, after: RoomState, tally: Tally): RoomState {
  if (after.seq !== before.seq + 1) throw new Error('seq did not rise by one');
  checkInvariants(after);
  tally.commands++;
  return after;
}
