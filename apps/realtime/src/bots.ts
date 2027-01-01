import type { BotAction, Rng, Seat } from '@cambio/engine';
import { decideSnap, decideTurn, observe, projectForSeat } from '@cambio/engine';
import type { BotPlan, RoomRecord } from './record.ts';
import { DELAYS } from './schedule.ts';

/** Updates bot memories and plans their next move. Call after every change to the state. */
export function planBots(record: RoomRecord, nowMs: number, rng: Rng, scale: number): void {
  const { state, bots } = record;
  const seats = state.seats.filter((seat) => seat.isBot);
  if (seats.length === 0) return;
  if (state.phase === 'SHOWDOWN') {
    bots.turn = null;
    bots.snap = null;
    return;
  }
  for (const { seatId, difficulty } of seats) {
    const view = projectForSeat(state, seatId, nowMs);
    bots.memories[seatId] = observe(bots.memories[seatId] ?? {}, view, difficulty!, rng);
  }
  planTurn(record, seats, nowMs, rng, scale);
  planSnap(record, seats, nowMs, rng, scale);
}

/** The move a plan leads to now, or null if there is no longer one to make. */
export function botCommand(record: RoomRecord, plan: BotPlan, nowMs: number): BotAction | null {
  if (plan.cmd) return plan.cmd;
  return decideTurn(projectForSeat(record.state, plan.seatId, nowMs), record.bots.memories[plan.seatId] ?? {});
}

function planTurn(record: RoomRecord, seats: Seat[], nowMs: number, rng: Rng, scale: number): void {
  const { state, bots } = record;
  const isLooking = state.phase === 'INIT_PEEK';
  const actor = isLooking
    ? seats.find(({ seatId }) => decideTurn(projectForSeat(state, seatId, nowMs), {}))
    : seats.find(({ seatId }) => seatId === (state.give ? state.give.from : state.turnSeatId));
  if (!actor) {
    bots.turn = null;
    return;
  }
  // Other players' snaps change the state, but not this key, so they cannot delay a bot.
  const looks = state.peeks.filter((peek) => peek.viewerSeatId === actor.seatId).length;
  const key = [actor.seatId, state.turnCount, state.phase, isLooking ? looks : state.ability?.kind].join(':');
  if (bots.turn?.key === key) return;
  const last = record.log.at(-1);
  const watchMs = last?.seq === state.seq ? DELAYS.watchMs[last.type] ?? 0 : 0;
  const turnMs = DELAYS.botTurnMinMs + rng() * (DELAYS.botTurnMaxMs - DELAYS.botTurnMinMs);
  // A draw ends snapping, so leave time for it.
  const canSnap = state.phase === 'DRAW' && state.snapWindow?.claimed === false;
  const thinkMs = isLooking ? DELAYS.botLookMs : canSnap ? Math.max(turnMs, DELAYS.botSnapMs) : turnMs;
  bots.turn = { seatId: actor.seatId, atMs: Math.round(nowMs + (thinkMs + watchMs) * scale), key, cmd: null };
}

function planSnap(record: RoomRecord, seats: Seat[], nowMs: number, rng: Rng, scale: number): void {
  const { state, bots } = record;
  const window = state.snapWindow;
  if (!window || window.claimed) {
    bots.snap = null;
    return;
  }
  if (bots.consideredDiscardSeq === window.discardSeq) return;
  bots.consideredDiscardSeq = window.discardSeq;

  const willing = seats.flatMap(({ seatId, difficulty }) => {
    const view = projectForSeat(state, seatId, nowMs);
    const cmd = decideSnap(view, bots.memories[seatId] ?? {}, difficulty!, rng);
    return cmd ? [{ seatId, cmd }] : [];
  });
  const chosen = willing[Math.floor(rng() * willing.length)];
  bots.snap = chosen
    ? { ...chosen, atMs: nowMs + DELAYS.botSnapMs * scale, key: `snap:${window.discardSeq}` }
    : null;
}
