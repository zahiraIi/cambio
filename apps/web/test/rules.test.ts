import { randomUUID } from 'node:crypto';
import {
  applyCommand, createRoom, decideTurn, type EngineCommand, projectForSeat, type RoomState, type SeatView,
} from '@cambio/engine';
import { describe as group, expect, it } from 'vitest';
import { alertFor, buttonsFor, clickOn, describe, promptFor } from '../src/game/rules.ts';

const step = (s: RoomState, seatId: string | null, cmd: object, nowMs = 0): RoomState => {
  const full = { clientCmdId: randomUUID(), expectedSeq: s.seq, ...cmd } as unknown as EngineCommand;
  const r = applyCommand(s, full, { seatId, nowMs, seed: '07'.repeat(32), joiner: { displayName: `${seatId}`, cosmetics: null } });
  if (!r.ok) throw new Error(`${JSON.stringify(cmd)}: ${r.reason}`);
  return r.nextState;
};
const dealt = () => {
  let s = step(createRoom('m'), 'ana', { type: 'JOIN_SEAT' });
  s = step(s, 'ben', { type: 'JOIN_SEAT' });
  return step(s, 'ana', { type: 'START_GAME' });
};
const playing = () => {
  const s = dealt();
  return step(s, null, { type: 'TIMEOUT' }, s.deadlineMs!);
};
const see = (s: RoomState, seatId = 'ana') => projectForSeat(s, seatId, 0);
const slot = (seatId: string, slotIndex: number) => ({ kind: 'slot' as const, seatId, slotIndex });
/** The move a click makes, sent for real. */
const click = (s: RoomState, seatId: string, target: Parameters<typeof clickOn>[1], chosen = null as Parameters<typeof clickOn>[2]) => {
  const action = clickOn(see(s, seatId), target, chosen);
  if (action?.kind !== 'move') throw new Error(`no move: ${JSON.stringify(action)}`);
  return step(s, seatId, action.move);
};
/** Deals the next card from the deck face up in the drawer's hand. */
const drawing = (rank: string, suit: string) => {
  const s = structuredClone(playing());
  Object.assign(s.deck.at(-1)!, { rank, suit });
  return click(s, 'ana', { kind: 'deck' });
};

group('clicks', () => {
  it('look at exactly two of your own cards', () => {
    let s = dealt();
    expect(clickOn(see(s), slot('ben', 0), null)).toBeNull();
    s = click(s, 'ana', slot('ana', 0));
    expect(clickOn(see(s), slot('ana', 0), null)).toBeNull();
    expect(promptFor(see(s), null)).toBe('Pick one more');
    s = click(s, 'ana', slot('ana', 3));
    expect(clickOn(see(s), slot('ana', 1), null)).toBeNull();
  });

  it('draw only on your turn', () => {
    const s = playing();
    expect(clickOn(see(s, 'ben'), { kind: 'deck' }, null)).toBeNull();
    expect(click(s, 'ana', { kind: 'deck' }).drawn!.source).toBe('DECK');
    expect(click(s, 'ana', { kind: 'discard' }).drawn!.source).toBe('DISCARD');
  });

  it('swap a drawn card in, never into someone else’s hand', () => {
    const s = drawing('2', 'H');
    expect(clickOn(see(s), slot('ben', 0), null)).toBeNull();
    const next = click(s, 'ana', slot('ana', 2));
    expect(next.seats[0]!.slots[2]).toMatchObject({ rank: '2', suit: 'H' });
  });

  it('snap any card once there is something to match', () => {
    const before = playing();
    expect(clickOn(see(before), slot('ana', 0), null)).toBeNull();
    const s = step(drawing('2', 'H'), 'ana', { type: 'DISCARD_DRAWN', useAbility: false });
    expect(clickOn(see(s), slot('ben', 1), null)).toMatchObject({
      isPrompted: false, move: { type: 'SNAP_ATTEMPT', targetSeatId: 'ben', targetSlotIndex: 1 },
    });
    click(s, 'ana', slot('ben', 1));
  });

  it('blind swap in either order', () => {
    const s = step(drawing('J', 'H'), 'ana', { type: 'DISCARD_DRAWN' });
    const [mine, theirs] = [s.seats[0]!.slots[1]!.id, s.seats[1]!.slots[3]!.id];
    expect(clickOn(see(s), slot('ana', 1), null)).toEqual({ kind: 'choose', slot: { seatId: 'ana', slotIndex: 1 } });
    for (const next of [
      click(s, 'ana', slot('ben', 3), { seatId: 'ana', slotIndex: 1 }),
      click(s, 'ana', slot('ana', 1), { seatId: 'ben', slotIndex: 3 }),
    ]) {
      expect([next.seats[0]!.slots[1]!.id, next.seats[1]!.slots[3]!.id]).toEqual([theirs, mine]);
    }
  });

  it('peek, then swap, with a black king', () => {
    let s = step(drawing('K', 'S'), 'ana', { type: 'DISCARD_DRAWN' });
    expect(clickOn(see(s), slot('ana', 0), null)).toBeNull();
    s = click(s, 'ana', slot('ben', 2));
    const theirs = s.seats[1]!.slots[2]!.id;
    expect(buttonsFor(see(s)).map((b) => b.text)).toEqual(['Keep my hand']);
    expect(click(s, 'ana', slot('ana', 0)).seats[0]!.slots[0]!.id).toBe(theirs);
  });
});

group('buttons', () => {
  it('offer a power only for a card from the deck', () => {
    expect(buttonsFor(see(drawing('7', 'H'))).map((b) => b.text)).toEqual(['Discard and peek at theirs', 'Just discard']);
    expect(buttonsFor(see(drawing('10', 'H'))).map((b) => b.text)).toEqual(['Discard and peek at your own', 'Just discard']);
    expect(buttonsFor(see(drawing('K', 'H'))).map((b) => b.text)).toEqual(['Discard']);
    const s = structuredClone(playing());
    Object.assign(s.discard.at(-1)!, { rank: '7', suit: 'H' });
    expect(buttonsFor(see(click(s, 'ana', { kind: 'discard' }))).map((b) => b.text)).toEqual(['Discard']);
    expect(buttonsFor(see(s, 'ben'))).toEqual([]);
  });
});

group('words', () => {
  const view = see(playing());
  const swap = { seq: 1, atMs: 0, type: 'BLIND_SWAPPED' as const, seatId: 'ben', target: { seatId: 'ana', slotIndex: 2 }, ownSlotIndex: 0 };

  it('say who did what to whom', () => {
    expect(describe(view, swap)).toBe('ben swaps their card 1 with your card 3');
    expect(describe(see(playing(), 'ben'), swap)).toBe('You swap your card 1 with ana’s card 3');
  });

  it('warn only the player affected', () => {
    expect(alertFor(view, swap)).toBe('ben swaps their card 1 with your card 3');
    expect(alertFor(see(playing(), 'ben'), swap)).toBeNull();
  });
});

it('has words for every state of a real match', () => {
  let s = dealt();
  let view: SeatView = see(s);
  for (let i = 0; s.phase !== 'SHOWDOWN' && i < 3000; i++) {
    const actor = s.seats.find((seat) => decideTurn(see(s, seat.seatId), {}));
    s = actor
      ? step(s, actor.seatId, decideTurn(see(s, actor.seatId), {})!)
      : step(s, null, { type: 'TIMEOUT' }, s.deadlineMs!);
    view = see(s);
    expect(promptFor(view, null)).not.toMatch(/undefined|null/);
    buttonsFor(view);
  }
  expect(promptFor(view, null)).toMatch(/win/);
});
