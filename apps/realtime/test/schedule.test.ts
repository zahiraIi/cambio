import type { RoomState } from '@cambio/engine';
import { applyCommand, createRoom } from '@cambio/engine';
import { describe, expect, it } from 'vitest';
import { botCommand, planBots } from '../src/bots.ts';
import { newRecord, type RoomRecord } from '../src/record.ts';
import { DELAYS, nextDue } from '../src/schedule.ts';
import { step } from './rooms.ts';

const half = () => 0.5;

/** One human, `me`, and three bots, with the human to draw unless told otherwise. */
function soloRecord(phase: 'INIT_PEEK' | 'DRAW' = 'DRAW'): RoomRecord {
  const join = applyCommand(createRoom('m'), { type: 'JOIN_SEAT', clientCmdId: '', expectedSeq: 0 }, {
    seatId: 'me', nowMs: 0, joiner: { displayName: 'Me', cosmetics: null },
  });
  if (!join.ok) throw new Error(join.reason);
  const start = applyCommand(join.nextState, { type: 'START_GAME', clientCmdId: '', expectedSeq: 1, botCount: 3 }, {
    seatId: 'me', nowMs: 0, seed: '07'.repeat(32),
  });
  if (!start.ok) throw new Error(start.reason);
  const record = newRecord('ABCDEF', {}, 0);
  record.state = phase === 'INIT_PEEK' ? start.nextState : step(start.nextState, null, { type: 'TIMEOUT' }, 15_000);
  return record;
}
const humanTurn = (s: RoomState, now: number) =>
  step(step(s, 'me', { type: 'DRAW_DECK' }, now), 'me', { type: 'DISCARD_DRAWN', useAbility: false }, now);

describe('nextDue', () => {
  it('returns null for nothing', () => {
    const record = newRecord('ABCDEF', {}, 0);
    record.emptySinceMs = null;
    record.state.phase = 'SHOWDOWN';
    expect(nextDue(record)).toBeNull();
  });

  it('picks the earliest', () => {
    const record = soloRecord();
    record.emptySinceMs = null;
    expect(nextDue(record)).toEqual({ kind: 'TIMEOUT', atMs: 45_000 });
    record.bots.turn = { seatId: 'bot-1', atMs: 12_000, key: 'k', cmd: null };
    expect(nextDue(record)).toEqual({ kind: 'BOT_TURN', atMs: 12_000 });
    record.bots.snap = { seatId: 'bot-2', atMs: 11_500, key: 'k', cmd: null };
    expect(nextDue(record)).toEqual({ kind: 'BOT_SNAP', atMs: 11_500 });
    // A draw would end the chance to snap.
    record.bots.turn.atMs = 11_500;
    expect(nextDue(record)).toEqual({ kind: 'BOT_SNAP', atMs: 11_500 });
  });
});

describe('planBots', () => {
  it('waits for a human', () => {
    const record = soloRecord();
    planBots(record, 10_000, half, 1);
    expect(record.bots.turn).toBeNull();
    expect(Object.keys(record.bots.memories).sort()).toEqual(['bot-1', 'bot-2', 'bot-3']);
  });

  it('gives a bot one to two seconds to think', () => {
    const at = (rng: () => number, scale = 1) => {
      const record = soloRecord();
      record.state = humanTurn(record.state, 20_000);
      record.state.snapWindow!.claimed = true;
      planBots(record, 20_000, rng, scale);
      return record.bots.turn!;
    };
    expect(at(() => 0)).toMatchObject({ seatId: 'bot-1', atMs: 21_000 });
    expect(at(() => 0.999).atMs).toBeLessThanOrEqual(22_000);
    expect(at(half, 0).atMs).toBe(20_000);
  });

  it('leaves time to snap before a bot draws', () => {
    const record = soloRecord();
    record.state = humanTurn(record.state, 20_000);
    planBots(record, 20_000, () => 0, 1);
    expect(record.bots.turn!.atMs).toBe(21_500);
  });

  it('has bots look at two cards each, one bot at a time', () => {
    const record = soloRecord('INIT_PEEK');
    const looks: string[] = [];
    let nowMs = 0;
    for (;;) {
      planBots(record, nowMs, half, 1);
      const plan = record.bots.turn;
      if (!plan) break;
      expect(plan.atMs - nowMs).toBeLessThan(600);
      nowMs = plan.atMs;
      looks.push(plan.seatId);
      record.state = step(record.state, plan.seatId, botCommand(record, plan, nowMs)!, nowMs);
    }
    expect(looks).toEqual(['bot-1', 'bot-1', 'bot-2', 'bot-2', 'bot-3', 'bot-3']);
    expect(record.state.phase).toBe('INIT_PEEK');
  });

  it('waits for the deal before looking', () => {
    const record = soloRecord('INIT_PEEK');
    record.log.push({ seq: record.state.seq, type: 'GAME_STARTED', atMs: 0, seatId: 'me' });
    planBots(record, 0, half, 1);
    expect(record.bots.turn!.atMs).toBe(DELAYS.watchMs.GAME_STARTED! + DELAYS.botLookMs);
  });

  it('gives people time to follow a swap', () => {
    const record = soloRecord();
    record.state = humanTurn(record.state, 20_000);
    record.log.push({ seq: record.state.seq, type: 'BLIND_SWAPPED', atMs: 20_000, seatId: 'me' });
    planBots(record, 20_000, () => 0, 1);
    expect(record.bots.turn!.atMs).toBe(21_500 + DELAYS.watchMs.BLIND_SWAPPED!);
  });

  it("keeps a bot's delay when others act", () => {
    const record = soloRecord();
    record.state = humanTurn(record.state, 20_000);
    planBots(record, 20_000, half, 1);
    const plan = record.bots.turn!;
    // A penalty elsewhere changes the state but not whose move it is.
    const window = record.state.snapWindow!;
    const wrong = record.state.seats[0]!.slots.findIndex((c) => c!.rank !== window.rank);
    record.state = step(record.state, 'me', {
      type: 'SNAP_ATTEMPT', targetSeatId: 'me', targetSlotIndex: wrong,
      targetCardId: record.state.seats[0]!.slots[wrong]!.id, discardSeq: window.discardSeq,
    }, 20_800);
    planBots(record, 20_800, half, 1);
    expect(record.bots.turn).toEqual(plan);
    record.state = step(record.state, 'bot-1', { type: 'DRAW_DECK' }, 21_500);
    planBots(record, 21_500, half, 1);
    expect(record.bots.turn).toMatchObject({ seatId: 'bot-1', atMs: 23_000 });
  });

  it('plans one snap per discard', () => {
    const record = soloRecord();
    record.state = humanTurn(record.state, 20_000);
    const { state } = record;
    // Give a bot a card it knows and can snap.
    const card = state.seats[2]!.slots[0]!;
    card.rank = state.snapWindow!.rank;
    record.bots.memories['bot-2'] = { [card.id]: { rank: card.rank, suit: card.suit } };
    planBots(record, 20_000, half, 1);
    expect(record.bots.snap).toMatchObject({
      seatId: 'bot-2', atMs: 21_500, cmd: { type: 'SNAP_ATTEMPT', targetCardId: card.id },
    });
    expect(botCommand(record, record.bots.snap!, 21_500)).toEqual(record.bots.snap!.cmd);
    record.bots.snap = null;
    planBots(record, 20_100, half, 1);
    expect(record.bots.snap).toBeNull();
  });

  it('stops at showdown', () => {
    const record = soloRecord();
    record.state = humanTurn(record.state, 20_000);
    planBots(record, 20_000, half, 1);
    record.state = { ...record.state, phase: 'SHOWDOWN', snapWindow: null, deadlineMs: null, turnSeatId: null };
    planBots(record, 21_000, half, 1);
    expect(record.bots).toMatchObject({ turn: null, snap: null });
  });
});
