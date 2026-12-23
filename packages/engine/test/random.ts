import { randomUUID } from 'node:crypto';
import { validTargets } from '../src/abilities.ts';
import { applyCommand, createRoom, type ApplyResult } from '../src/fsm.ts';
import type { EngineCommand } from '../src/protocol.ts';
import type { Difficulty, RoomState, Seat } from '../src/types.ts';

export type Rng = () => number;

/** Small deterministic generator (mulberry32) for repeatable tests. */
export function rngFrom(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

export const seedHex = (n: number) => n.toString(16).padStart(64, '0');
export const pick = <T>(items: readonly T[], rng: Rng): T => items[Math.floor(rng() * items.length)]!;

export interface Move { seat: string | null; cmd: object }
export const TIMEOUT: Move = { seat: null, cmd: { type: 'TIMEOUT' } };

let commandCount = 0;
const uuidTail = randomUUID().slice(13);
/** randomUUID per command dominates large runs, and the engine never reads the id. */
const nextCmdId = () => (++commandCount % 2 ** 32).toString(16).padStart(8, '0') + '-0000' + uuidTail;

export function apply(s: RoomState, move: Move, nowMs: number, seed?: string): ApplyResult {
  const cmd = { clientCmdId: nextCmdId(), expectedSeq: s.seq, ...move.cmd } as unknown as EngineCommand;
  return applyCommand(s, cmd, {
    seatId: move.seat, nowMs, ...(seed && { seed }), joiner: { displayName: 'P', cosmetics: null },
  });
}

export function mustApply(s: RoomState, move: Move, nowMs: number, seed?: string): RoomState {
  const r = apply(s, move, nowMs, seed);
  if (!r.ok) throw new Error(`${JSON.stringify(move)} rejected: ${r.reason}`);
  return r.nextState;
}

export function startMatch(o: {
  seed: number; seats: number; jokers?: boolean; bots?: Difficulty; nowMs?: number;
}): RoomState {
  let s = createRoom(`match-${o.seed}`, { jokers: o.jokers ?? true });
  const humans = o.bots ? 1 : o.seats;
  for (let i = 0; i < humans; i++) s = mustApply(s, { seat: `s${i}`, cmd: { type: 'JOIN_SEAT' } }, 0);
  const cmd = { type: 'START_GAME', botCount: o.seats - humans, botDifficulty: o.bots ?? 'casual' };
  return mustApply(s, { seat: 's0', cmd }, o.nowMs ?? 0, seedHex(o.seed));
}

export const occupied = (seat: Seat): number[] =>
  seat.slots.flatMap((card, i) => (card ? [i] : []));

/** Whether a wrong snap still stops this player from trying another. */
export function mustWait(s: RoomState, seat: Seat, nowMs: number): boolean {
  const miss = s.snapMisses?.[seat.seatId];
  if (!miss) return false;
  return nowMs < miss.untilMs || (occupied(seat).length >= 8 && miss.discardSeq === s.snapWindow?.discardSeq);
}

/** A legal move by whoever may act. Snaps are aimed at random cards, so most are penalised. */
export function randomMove(s: RoomState, rng: Rng, o: { cambioFrom: number; snapChance: number; nowMs?: number }): Move {
  const own = (id: string) => pick(occupied(s.seats.find((x) => x.seatId === id)!), rng);
  const turn = s.turnSeatId!;
  if (s.phase === 'INIT_PEEK') {
    const picks = s.seats.flatMap(({ seatId, slots }) => (slots.filter((c) => c!.knownBy.length > 0).length < 2
      ? slots.flatMap((c, slotIndex) => (c!.knownBy.length > 0 ? [] : [{ seatId, slotIndex }]))
      : []));
    if (picks.length === 0 || rng() < 0.05) return TIMEOUT;
    const { seatId, slotIndex } = pick(picks, rng);
    return { seat: seatId, cmd: { type: 'PEEK_INITIAL', slotIndex } };
  }
  if (s.phase === 'GIVE') {
    return { seat: s.give!.from, cmd: { type: 'GIVE_CARD', ownSlotIndex: own(s.give!.from) } };
  }
  if (s.snapWindow && !s.snapWindow.claimed && rng() < (s.phase === 'LAST_SNAP' ? 0.5 : o.snapChance)) {
    const unlocked = s.seats.filter((x) => x.seatId !== s.cambio?.callerSeatId);
    const snappers = unlocked.filter((x) => !mustWait(s, x, o.nowMs ?? 0) && !(s.drawn && x.seatId === turn));
    const targets = unlocked.flatMap((x) => occupied(x).map((i) => ({ x, i, card: x.slots[i]! })));
    // Half the time aim at a real match, so successful snaps are common too.
    const matches = targets.filter((t) => t.card.rank === s.snapWindow!.rank);
    if (snappers.length > 0) {
      const t = pick(matches.length > 0 && rng() < 0.5 ? matches : targets, rng);
      return {
        seat: pick(snappers, rng).seatId,
        cmd: {
          type: 'SNAP_ATTEMPT', targetSeatId: t.x.seatId, targetSlotIndex: t.i,
          targetCardId: t.card.id, discardSeq: s.snapWindow.discardSeq,
        },
      };
    }
  }
  if (s.phase === 'LAST_SNAP') return TIMEOUT;
  if (s.phase === 'DRAW') {
    if (!s.cambio && s.turnCount >= o.cambioFrom && rng() < 0.15) return { seat: turn, cmd: { type: 'CALL_CAMBIO' } };
    return { seat: turn, cmd: { type: rng() < 0.75 || s.isDiscardLocked ? 'DRAW_DECK' : 'DRAW_DISCARD' } };
  }
  if (s.phase === 'DECIDE') {
    return {
      seat: turn,
      cmd: rng() < 0.5
        ? { type: 'SWAP_DRAWN_WITH_SLOT', slotIndex: own(turn) }
        : { type: 'DISCARD_DRAWN', useAbility: rng() < 0.9 },
    };
  }
  if (rng() < 0.1 || s.ability!.kind === 'LOOKING') return { seat: turn, cmd: { type: 'DECLINE_ABILITY' } };
  const target = pick(validTargets(s), rng);
  const swaps = s.ability!.kind === 'BLIND_SWAP' || s.ability!.kind === 'BLACK_KING_SWAP';
  return {
    seat: turn,
    cmd: {
      type: 'USE_ABILITY_TARGET', targetSeatId: target.seatId, targetSlotIndex: target.slotIndex,
      ...(swaps && { ownSlotIndex: own(turn) }),
    },
  };
}
