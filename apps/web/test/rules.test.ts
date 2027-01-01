import { randomUUID } from 'node:crypto';
import {
  applyCommand, createRoom, decideTurn, type EngineCommand, projectForSeat, type RoomState, type SeatView,
} from '@cambio/engine';
import { describe as group, expect, it } from 'vitest';
import { alertFor, buttonsFor, clickOn, describe, promptFor, snapHint, spotsOf, whyNot } from '../src/game/rules.ts';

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

group('spots in a hand', () => {
  it('go when their cards do', () => {
    const s = structuredClone(playing());
    const ana = s.seats.find((seat) => seat.seatId === 'ana')!;
    expect(spotsOf(see(s), 'ana')).toEqual([0, 1, 2, 3]);
    ana.slots[1] = null;
    expect(spotsOf(see(s), 'ana')).toEqual([0, 2, 3]);
    ana.slots = [null, null, null, null];
    expect(spotsOf(see(s), 'ana')).toEqual([]);
    expect(spotsOf(see(s), 'ben')).toEqual([0, 1, 2, 3]);
  });

  it('stay while a card is owed to them', () => {
    const s = structuredClone(playing());
    s.seats.find((seat) => seat.seatId === 'ana')!.slots[1] = null;
    s.phase = 'GIVE';
    s.give = { from: 'ben', to: { seatId: 'ana', slotIndex: 1 }, resumePhase: 'DRAW', resumeRemainingMs: 1000 };
    expect(spotsOf(see(s), 'ana')).toEqual([0, 1, 2, 3]);
    expect(spotsOf(see(s), 'ben')).toEqual([0, 1, 2, 3]);
  });
});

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
  });

  it('take a discard, but never the burn card', () => {
    const s = playing();
    expect(clickOn(see(s), { kind: 'discard' }, null)).toBeNull();
    expect(promptFor(see(s), null)).toBe('Your turn. Take a card from the deck, or call Cambio');
    const called = step(s, 'ana', { type: 'CALL_CAMBIO' });
    expect(promptFor(see(called, 'ben'), null)).toBe('Last turn. Take a card from the deck');
    const next = step(drawing('2', 'H'), 'ana', { type: 'DISCARD_DRAWN' });
    expect(click(next, 'ben', { kind: 'discard' }).drawn!.source).toBe('DISCARD');
    expect(promptFor(see(next, 'ben'), null)).toBe('Your turn. Take a card, or call Cambio');
    Object.assign(next.seats[0]!.slots[0]!, { rank: '2' });
    const stacked = click(next, 'ana', slot('ana', 0));
    expect(clickOn(see(stacked, 'ben'), { kind: 'discard' }, null)).toBeNull();
  });

  it('leave the hand of whoever called Cambio alone', () => {
    const lastTurn = (rank: string, players = 3) => {
      let s = step(createRoom('m'), 'ana', { type: 'JOIN_SEAT' });
      for (const name of ['ben', 'cat'].slice(0, players - 1)) s = step(s, name, { type: 'JOIN_SEAT' });
      s = step(s, 'ana', { type: 'START_GAME' });
      s = step(step(s, null, { type: 'TIMEOUT' }, s.deadlineMs!), 'ana', { type: 'CALL_CAMBIO' });
      s = structuredClone(s);
      Object.assign(s.deck.at(-1)!, { rank, suit: 'S' });
      return click(s, 'ben', { kind: 'deck' });
    };
    const texts = (s: RoomState) => buttonsFor(see(s, 'ben')).map((b) => b.text);
    const swapping = step(lastTurn('J'), 'ben', { type: 'DISCARD_DRAWN' });
    expect(clickOn(see(swapping, 'ben'), slot('ana', 0), null)).toBeNull();
    expect(clickOn(see(swapping, 'ben'), slot('ana', 0), { seatId: 'ben', slotIndex: 0 })).toBeNull();
    expect(clickOn(see(swapping, 'ben'), slot('cat', 0), null)).toMatchObject({ kind: 'choose' });
    expect(promptFor(see(swapping, 'ben'), null)).toBe('Pick one of your cards and one of theirs to swap. ana’s are locked');
    // The final discard can still be snapped, by anyone but the caller.
    const last = step(lastTurn('6', 2), 'ben', { type: 'DISCARD_DRAWN' });
    expect(last.phase).toBe('LAST_SNAP');
    expect(clickOn(see(last, 'ben'), slot('ben', 0), null)).toMatchObject({ kind: 'move', move: { type: 'SNAP_ATTEMPT' } });
    expect(clickOn(see(last, 'ben'), slot('ana', 0), null)).toBeNull();
    expect(clickOn(see(last), slot('ana', 0), null)).toBeNull();
    expect(promptFor(see(last, 'ben'), null)).toBe('Last chance to snap');
    expect(snapHint(see(last, 'ben'))).toBe('Snap open. Tap any card you think is a 6. ana’s are locked');
    expect(promptFor(see(last), null)).toBe('Last chance for the others to snap');
    expect(snapHint(see(last))).toBe('Your hand is locked');
    // With nobody else to swap with, the button must not promise a swap.
    expect(texts(lastTurn('J'))).toEqual(['Discard and blind swap', 'Just discard']);
    expect(texts(lastTurn('J', 2))).toEqual(['Discard']);
    expect(texts(lastTurn('K', 2))).toEqual(['Discard and peek at theirs', 'Just discard']);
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

group('looking at a card', () => {
  const used = step(drawing('7', 'H'), 'ana', { type: 'DISCARD_DRAWN' });
  const s = click(used, 'ana', slot('ben', 0));

  it('lasts until you say so, still on your turn', () => {
    expect(see(s).seats[1]!.slots[0]).toMatchObject({ faceUp: true });
    expect(promptFor(see(s), null)).toBe('Remember it');
    expect(promptFor(see(s, 'ben'), null)).toBe('ana is looking at a card');
    const [done] = buttonsFor(see(s));
    expect(done!.text).toBe('Done looking');
    expect(see(step(s, 'ana', done!.move)).seats[1]!.slots[0]).toMatchObject({ faceUp: false });
  });

  it('does not stop you snapping', () => {
    expect(clickOn(see(s), slot('ana', 1), null)).toMatchObject({ move: { type: 'SNAP_ATTEMPT' } });
  });
});

group('buttons', () => {
  it('offer a power only for a card from the deck', () => {
    expect(buttonsFor(see(drawing('7', 'H'))).map((b) => b.text)).toEqual(['Discard and peek at theirs', 'Just discard']);
    expect(buttonsFor(see(drawing('10', 'H'))).map((b) => b.text)).toEqual(['Discard and peek at your own', 'Just discard']);
    expect(buttonsFor(see(drawing('K', 'H'))).map((b) => b.text)).toEqual(['Discard']);
    const s = step(drawing('7', 'H'), 'ana', { type: 'DISCARD_DRAWN', useAbility: false });
    expect(buttonsFor(see(click(s, 'ben', { kind: 'discard' }), 'ben')).map((b) => b.text)).toEqual(['Discard']);
    expect(buttonsFor(see(s))).toEqual([]);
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

group('snapping messages', () => {
  const open = step(drawing('2', 'H'), 'ana', { type: 'DISCARD_DRAWN', useAbility: false });

  it('warn whoever is next to snap before drawing', () => {
    expect(snapHint(see(playing()))).toBe('');
    expect(snapHint(see(open, 'ana'))).toBe('Snap open. Tap any card you think is a 2');
    expect(snapHint(see(open, 'ben'))).toBe('Snap open. Tap any card you think is a 2, before you draw');
    const drawn = click(open, 'ben', { kind: 'deck' });
    expect(snapHint(see(drawn, 'ana'))).toBe('');
    expect(snapHint(see(drawn, 'ben'))).toBe('');
    expect(clickOn(see(drawn, 'ana'), slot('ana', 0), null)).toBeNull();
  });

  it('say who got there first', () => {
    const entry = { seq: 1, type: 'SNAPPED', atMs: 0, seatId: 'ben' } as const;
    expect(whyNot(see(open), 'SNAP_REJECTED', [entry])).toBe('ben snapped first.');
    expect(whyNot(see(open), 'SNAP_REJECTED', [entry, { ...entry, type: 'DISCARDED' }])).toBe('Too late to snap that one.');
    expect(whyNot(see(open), 'SNAP_REJECTED', [entry, { ...entry, type: 'DREW_DECK' }])).toBe('ben drew first.');
    expect(whyNot(see(open, 'ben'), 'SNAP_REJECTED', [{ ...entry, type: 'DREW_DECK' }])).toBe('You drew first.');
    // Taking a discard that has just been covered.
    expect(whyNot(see(open, 'ana'), 'INVALID_TARGET', [entry])).toBe('ben snapped first.');
    expect(whyNot(see(open), 'INVALID_TARGET', [{ ...entry, type: 'DISCARDED' }])).toBe('You can’t do that right now.');
    expect(whyNot(see(open), 'SOMETHING_ELSE', [])).toBe('You can’t do that right now.');
  });

  it('do not claim a penalty card when none was taken', () => {
    const missed = { seq: 1, type: 'SNAP_FAILED', atMs: 0, seatId: 'ana', target: { seatId: 'ana', slotIndex: 1 } } as const;
    expect(describe(see(open), { ...missed, ownSlotIndex: 4 })).toBe('You miss a snap on your card 2 and take a penalty card');
    expect(describe(see(open), missed)).toBe('You miss a snap on your card 2');
  });
});
