import { describe, expect, it } from 'vitest';
import type { RoomState } from '../src/types.ts';
import {
  entries, expectFullDeck, face, hand, label, NOW, rejects, rig, run, script, seatOf, slot, top,
} from './helpers.ts';

const draw = { type: 'DRAW_DECK' };
const toss = { type: 'DISCARD_DRAWN', useAbility: false };
const play = { type: 'DISCARD_DRAWN' };
const give = (ownSlotIndex: number) => ({ type: 'GIVE_CARD', ownSlotIndex });
/** A snap aimed at whatever card is in the slot now. */
const snap = (s: RoomState, targetSeatId: string, targetSlotIndex: number, extra: object = {}) => ({
  type: 'SNAP_ATTEMPT', targetSeatId, targetSlotIndex,
  targetCardId: slot(s, targetSeatId, targetSlotIndex)?.id ?? 'none',
  discardSeq: s.snapWindow?.discardSeq ?? 0,
  ...extra,
});

/** s0 discards the 5 of clubs; it is then s1's draw. */
const FIVES = [['5H', '2H', '3H', '4H'], ['5D', '2D', '3D', '4D'], ['5S', '2S', '3S', '4S']];
const opened = (hands = FIVES, deck: string[] = []) =>
  script(rig({ hands, deck: [...deck, '5C'] }), ['s0', draw], ['s0', toss]);

describe('snapping your own card', () => {
  it('snaps own card', () => {
    const s = opened();
    const r = run(s, 's0', snap(s, 's0', 0), NOW + 700);
    expect(hand(r.nextState, 's0')).toEqual(['-', '2H', '3H', '4H']);
    expect(top(r.nextState)).toBe('5H');
    expect(r.nextState).toMatchObject({
      phase: 'DRAW', turnSeatId: 's1', deadlineMs: s.deadlineMs,
      snapWindow: { discardSeq: s.snapWindow!.discardSeq, claimed: true },
    });
    expect(entries(r)).toMatchObject([{ type: 'SNAPPED', seatId: 's0', card: face('5H') }]);
    expectFullDeck(r.nextState);
  });

  it.each([['s1', 's2'], ['s2', 's1']])('resolves a race: %s before %s', (first, second) => {
    const s = opened();
    const slower = snap(s, second, 0, { expectedSeq: s.seq });
    const won = run(s, first, snap(s, first, 0)).nextState;
    expect(hand(won, first)[0]).toBe('-');
    rejects(won, second, slower, 'SNAP_REJECTED');
  });

  it('accepts a snap sent before an unrelated move landed', () => {
    const s = opened();
    const late = snap(s, 's2', 0, { expectedSeq: s.seq });
    const missed = run(s, 's0', snap(s, 's0', 1)).nextState;
    expect(run(missed, 's2', late).nextState.snapWindow!.claimed).toBe(true);
  });

  it('a losing wrong-rank snap costs nothing', () => {
    const s = opened();
    const won = run(s, 's1', snap(s, 's1', 0)).nextState;
    rejects(won, 's2', snap(s, 's2', 1), 'SNAP_REJECTED');
  });

  it('a snap for an earlier discard costs nothing', () => {
    const s = opened(FIVES, ['6C']);
    const next = script(s, ['s1', draw], ['s1', toss]);
    rejects(next, 's2', snap(s, 's2', 0), 'SNAP_REJECTED');
  });
});

describe('penalties', () => {
  it('penalizes a wrong rank', () => {
    const s = opened(FIVES, ['9C']);
    const r = run(s, 's2', snap(s, 's2', 1));
    expect(hand(r.nextState, 's2')).toEqual(['5S', '2S', '3S', '4S', '9C']);
    expect(slot(r.nextState, 's2', 4)!.knownBy).toEqual([]);
    expect(r.nextState.snapWindow!.claimed).toBe(false);
    expect(JSON.stringify(r.events)).not.toContain('rank');
    expect(entries(r)).toMatchObject([
      { type: 'SNAP_FAILED', seatId: 's2', target: { seatId: 's2', slotIndex: 1 }, ownSlotIndex: 4 },
    ]);
    expect(run(r.nextState, 's1', snap(s, 's1', 0)).nextState.snapWindow!.claimed).toBe(true);
    expectFullDeck(r.nextState);
  });

  it('makes only that player wait before trying again', () => {
    const s = opened(FIVES, ['9C', '9D']);
    const missed = run(s, 's2', snap(s, 's2', 1)).nextState;
    rejects(missed, 's2', snap(missed, 's2', 2), 'SNAP_PAUSED', NOW + 2999);
    rejects(missed, 's2', snap(missed, 's2', 0), 'SNAP_PAUSED', NOW + 2999);
    expect(run(missed, 's2', snap(missed, 's2', 0), NOW + 3000).nextState.snapWindow!.claimed).toBe(true);
    expect(run(missed, 's1', snap(missed, 's1', 0)).nextState.snapWindow!.claimed).toBe(true);
  });

  it('never extends the turn with a penalty', () => {
    const s = opened(FIVES, ['9C']);
    const next = run(s, 's2', snap(s, 's2', 1), NOW + 900).nextState;
    expect(next).toMatchObject({ phase: 'DRAW', turnSeatId: 's1', deadlineMs: s.deadlineMs });
  });

  it('puts a penalty in the lowest gap', () => {
    const s = opened([['5H', '-', '3H', '4H'], FIVES[1]!], ['9C']);
    expect(hand(run(s, 's0', snap(s, 's0', 2)).nextState, 's0')).toEqual(['5H', '9C', '3H', '4H']);
  });

  it('penalizes a wrong opponent card without touching it', () => {
    const s = opened(FIVES, ['9C']);
    const next = run(s, 's0', snap(s, 's1', 1)).nextState;
    expect(hand(next, 's1')).toEqual(FIVES[1]);
    expect(hand(next, 's0')).toHaveLength(5);
  });
});

describe('rejected snaps', () => {
  it('rejects a snap when the target card moved', () => {
    // s0's Jack opens a window, then its blind swap moves the card s1 is snapping.
    const s = script(
      rig({ hands: [['2H', '3H'], ['JD', '3D']], deck: ['JC'] }), ['s0', draw], ['s0', play],
    );
    const inFlight = snap(s, 's1', 0);
    const moved = run(s, 's0', {
      type: 'USE_ABILITY_TARGET', targetSeatId: 's1', targetSlotIndex: 0, ownSlotIndex: 0,
    }).nextState;
    rejects(moved, 's1', inFlight, 'SNAP_REJECTED');
  });

  it('rejects snaps on empty slots', () => {
    const s = opened([['5H', '-'], ['5D', '-']]);
    rejects(s, 's0', snap(s, 's0', 1), 'INVALID_TARGET');
    rejects(s, 's0', snap(s, 's1', 7), 'INVALID_TARGET');
    rejects(s, 's0', { ...snap(s, 's1', 0), targetSeatId: 'ghost' }, 'INVALID_TARGET');
    rejects(s, 'ghost', snap(s, 's0', 0), 'NOT_SEATED');
  });

  describe('with eight cards', () => {
    const full = ['5H', 'AH', '2H', '3H', '4H', '6H', '7H', '8H'];
    it('still lets a player snap', () => {
      const s = opened([full, FIVES[1]!]);
      expect(hand(run(s, 's0', snap(s, 's0', 0)).nextState, 's0')[0]).toBe('-');
    });

    it('allows one wrong guess for each discard, which costs no card', () => {
      const s = opened([full, FIVES[1]!], ['6C']);
      const r = run(s, 's0', snap(s, 's0', 1));
      expect(hand(r.nextState, 's0')).toEqual(full);
      expect(entries(r)).toMatchObject([{ type: 'SNAP_FAILED', seatId: 's0' }]);
      rejects(r.nextState, 's0', snap(s, 's0', 0), 'HAND_FULL', NOW + 20_000);
      const next = script(r.nextState, ['s1', draw], ['s1', toss]);
      expect(hand(run(next, 's0', snap(next, 's0', 5), NOW + 20_000).nextState, 's0')[5]).toBe('-');
    });
  });

  describe('racing a draw', () => {
    it.each(['DRAW_DECK', 'DRAW_DISCARD'])('%s first ends snapping for everyone, at no cost', (type) => {
      const s = opened();
      const drawn = run(s, 's1', { type }).nextState;
      expect(drawn.snapWindow).toBeNull();
      for (const seat of ['s0', 's1', 's2']) {
        rejects(drawn, seat, snap(s, seat, 0), 'SNAP_REJECTED');
        rejects(drawn, seat, snap(s, seat, 1), 'SNAP_REJECTED');
      }
    });

    it('still draws from the deck when a snap lands first', () => {
      const s = opened();
      const late = { ...draw, expectedSeq: s.seq };
      const snapped = run(s, 's2', snap(s, 's2', 0)).nextState;
      expect(run(snapped, 's1', late).nextState).toMatchObject({ phase: 'DECIDE', drawn: { source: 'DECK', seatId: 's1' } });
      const giving = run(s, 's2', snap(s, 's0', 0)).nextState;
      rejects(giving, 's1', late, 'PLAY_PAUSED');
    });

    it('takes the discard unless a snap has covered it', () => {
      const s = opened();
      const late = { type: 'DRAW_DISCARD', expectedSeq: s.seq };
      const missed = run(s, 's2', snap(s, 's2', 1)).nextState;
      expect(label(run(missed, 's1', late).nextState.drawn!.card)).toBe('5C');
      const snapped = run(s, 's2', snap(s, 's2', 0)).nextState;
      rejects(snapped, 's1', late, 'INVALID_TARGET');
    });
  });

  it('puts a card on the pile that nobody may take until the next discard', () => {
    const s = opened();
    const stacked = run(s, 's2', snap(s, 's2', 0)).nextState;
    rejects(stacked, 's1', { type: 'DRAW_DISCARD' }, 'INVALID_TARGET');
    const called = run(stacked, 's1', { type: 'CALL_CAMBIO' }).nextState;
    rejects(called, 's2', { type: 'DRAW_DISCARD' }, 'INVALID_TARGET');
    const next = script(stacked, ['s1', draw], ['s1', toss]);
    expect(run(next, 's2', { type: 'DRAW_DISCARD' }).nextState.drawn!.source).toBe('DISCARD');
  });

  it('closes the window when its card is taken from the pile', () => {
    const s = opened();
    const inFlight = snap(s, 's2', 0);
    const taken = run(s, 's1', { type: 'DRAW_DISCARD' }).nextState;
    expect(taken.snapWindow).toBeNull();
    rejects(taken, 's2', inFlight, 'SNAP_REJECTED');
    const next = run(taken, 's1', toss).nextState;
    expect(next.snapWindow).toMatchObject({ rank: '5', claimed: false, discardSeq: next.seq });
    expect(run(next, 's2', snap(next, 's2', 0)).nextState.snapWindow!.claimed).toBe(true);
  });

  describe('once Cambio is called', () => {
    const called = (deck: string[] = []) => run(opened(FIVES, deck), 's1', { type: 'CALL_CAMBIO' }).nextState;

    it('goes on for everyone but the caller, whose hand is locked', () => {
      const s = called();
      expect(run(s, 's2', snap(s, 's2', 0)).nextState.snapWindow!.claimed).toBe(true);
      rejects(s, 's1', snap(s, 's1', 0), 'HAND_LOCKED');
      rejects(s, 's1', snap(s, 's2', 0), 'HAND_LOCKED');
      // Wrong or right, it costs nothing to try.
      rejects(s, 's2', snap(s, 's1', 0), 'HAND_LOCKED');
      rejects(s, 's2', snap(s, 's1', 1), 'HAND_LOCKED');
    });

    /** Everyone has had their last turn, and s0 has just discarded the 2 of clubs. */
    const last = () => script(called(['2C', '9S']), ['s2', draw], ['s2', toss], ['s0', draw], ['s0', toss]);

    it('leaves time to snap the very last discard', () => {
      const s = last();
      expect(s).toMatchObject({ phase: 'LAST_SNAP', turnSeatId: null, deadlineMs: NOW + 6000, result: null });
      rejects(s, 's0', draw, 'WRONG_PHASE');
      rejects(s, null, { type: 'TIMEOUT' }, 'NOT_EXPIRED', NOW + 5999);
      const done = run(s, null, { type: 'TIMEOUT' }, NOW + 6000);
      expect(done.nextState).toMatchObject({ phase: 'SHOWDOWN', result: { reason: 'CAMBIO' } });
      expect(entries(done)).toMatchObject([{ type: 'SHOWDOWN', timedOut: true }]);
    });

    it('counts a snap of the last discard, and ends once it is settled', () => {
      const s = last();
      const own = run(s, 's0', snap(s, 's0', 1), NOW + 3000).nextState;
      expect(own).toMatchObject({ phase: 'SHOWDOWN', result: { reason: 'CAMBIO', scores: { s0: 12, s2: 14 } } });
      const giving = run(s, 's0', snap(s, 's2', 1), NOW + 3000).nextState;
      expect(giving.phase).toBe('GIVE');
      const given = run(giving, 's0', give(0), NOW + 4000).nextState;
      expect(given).toMatchObject({ phase: 'SHOWDOWN', result: { scores: { s0: 9, s2: 17 } } });
    });

    it('does not end early for a wrong snap', () => {
      const s = last();
      const r = run(s, 's0', snap(s, 's0', 0), NOW + 1000).nextState;
      expect(r).toMatchObject({ phase: 'LAST_SNAP', deadlineMs: NOW + 6000 });
      expect(hand(r, 's0')).toHaveLength(5);
      expect(run(r, 's2', snap(r, 's2', 1), NOW + 2000).nextState.phase).toBe('SHOWDOWN');
    });

    it('does not wait when the last discard was already snapped', () => {
      const s = script(called(['JC', '9S']), ['s2', draw], ['s2', toss], ['s0', draw], ['s0', play]);
      seatOf(s, 's2').slots[1]!.rank = 'J';
      const snapped = run(s, 's2', snap(s, 's2', 1)).nextState;
      expect(run(snapped, 's0', { type: 'DECLINE_ABILITY' }).nextState.phase).toBe('SHOWDOWN');
    });
  });

  it('rejects on the opening discard and outside play', () => {
    const s = rig({ hands: FIVES, discard: ['5C'] });
    rejects(s, 's0', snap(s, 's0', 0), 'SNAP_REJECTED');
    rejects({ ...s, phase: 'INIT_PEEK' }, 's0', snap(s, 's0', 0), 'WRONG_PHASE');
  });
});

describe("snapping an opponent's card", () => {
  it('snaps an opponent card without a prior peek', () => {
    const s = opened();
    seatOf(s, 's0').slots[1]!.knownBy = ['s0'];
    const r = run(s, 's0', snap(s, 's1', 0));
    expect(r.nextState).toMatchObject({
      phase: 'GIVE', deadlineMs: NOW + 10_000, turnSeatId: 's1',
      give: { from: 's0', to: { seatId: 's1', slotIndex: 0 } },
    });
    rejects(r.nextState, 's0', give(6), 'INVALID_TARGET');
    const given = run(r.nextState, 's0', give(1));
    expect(hand(given.nextState, 's1')).toEqual(['2H', '2D', '3D', '4D']);
    expect(hand(given.nextState, 's0')).toEqual(['5H', '-', '3H', '4H']);
    expect(slot(given.nextState, 's1', 0)!.knownBy).toEqual(['s0']);
    expect(JSON.stringify(given.events)).not.toContain('rank');
    expect(entries(given)).toMatchObject([
      { type: 'GAVE_CARD', seatId: 's0', ownSlotIndex: 1, target: { seatId: 's1', slotIndex: 0 } },
    ]);
    expectFullDeck(given.nextState);
  });

  it('pauses all play during a give', () => {
    const s = opened();
    // 12 seconds remain on s1's draw timer when the snap lands.
    const at = s.deadlineMs! - 12_000;
    const paused = run(s, 's0', snap(s, 's1', 0), at).nextState;
    for (const id of ['s0', 's1', 's2']) {
      rejects(paused, id, draw, 'PLAY_PAUSED', at);
      rejects(paused, id, { type: 'CALL_CAMBIO' }, 'PLAY_PAUSED', at);
      rejects(paused, id, snap(paused, id, 1), 'PLAY_PAUSED', at);
    }
    rejects(paused, 's1', give(1), 'PLAY_PAUSED', at);
    const resumed = run(paused, 's0', give(1), at + 4000).nextState;
    expect(resumed).toMatchObject({
      phase: 'DRAW', turnSeatId: 's1', give: null, deadlineMs: at + 4000 + 12_000,
    });
  });

  it('ends a peek on a card that is given away', () => {
    // s0 peeks its own 2H, then snaps s1's 9D and hands that 2H over.
    const s = script(
      rig({ hands: [['2H', '3H'], ['9D', '3D']], deck: ['9C'] }), ['s0', draw], ['s0', play],
      ['s0', { type: 'USE_ABILITY_TARGET', targetSeatId: 's0', targetSlotIndex: 0 }],
    );
    expect(s.peeks).toHaveLength(1);
    expect(script(s, ['s0', snap(s, 's1', 0)], ['s0', give(0)]).peeks).toEqual([]);
  });

  it('gives automatically on timeout', () => {
    const s = opened([['-', '2H', '3H'], ['5D', '2D']]);
    const paused = run(s, 's0', snap(s, 's1', 0)).nextState;
    const r = run(paused, null, { type: 'TIMEOUT' }, NOW + 10_000);
    expect(hand(r.nextState, 's1')).toEqual(['2H', '2D']);
    expect(entries(r)).toMatchObject([{ type: 'GAVE_CARD', timedOut: true }]);
  });

  it('cancels a black king whose peeked card is snapped', () => {
    const hands = [['2H', '3H'], ['KD', '3D'], ['2S', '3S']];
    const peeked = script(
      rig({ hands, deck: ['KC'] }), ['s0', draw], ['s0', play],
      ['s0', { type: 'USE_ABILITY_TARGET', targetSeatId: 's1', targetSlotIndex: 0 }],
    );
    const byOwner = run(peeked, 's1', snap(peeked, 's1', 0)).nextState;
    expect(byOwner).toMatchObject({ phase: 'DRAW', turnSeatId: 's1', ability: null });
    const byOther = script(peeked, ['s2', snap(peeked, 's1', 0)], ['s2', give(0)]);
    expect(byOther).toMatchObject({ phase: 'DRAW', turnSeatId: 's1', ability: null });
    expect(byOther.deadlineMs).toBe(NOW + 30_000);
    expect(hand(byOther, 's1')).toEqual(['2S', '3D']);
  });

  it('cancels a black king whose peeked card is given away', () => {
    const peeked = script(
      rig({ hands: [['2H', '3H'], ['4D', '3D'], ['KD', '3S']], deck: ['KC'] }), ['s0', draw], ['s0', play],
      ['s0', { type: 'USE_ABILITY_TARGET', targetSeatId: 's1', targetSlotIndex: 0 }],
    );
    const next = script(peeked, ['s1', snap(peeked, 's2', 0)], ['s1', give(0)]);
    expect(next).toMatchObject({ phase: 'DRAW', turnSeatId: 's1', ability: null });
    expect(hand(next, 's2')).toEqual(['4D', '3S']);
  });

  it('ends the turn of a player whose looked-at card is snapped', () => {
    const s = script(
      rig({ hands: [['2H', '3H'], ['7D', '3D'], ['2S', '3S']], deck: ['7C'] }), ['s0', draw], ['s0', play],
      ['s0', { type: 'USE_ABILITY_TARGET', targetSeatId: 's1', targetSlotIndex: 0 }],
    );
    expect(run(s, 's1', snap(s, 's1', 0)).nextState).toMatchObject({ phase: 'DRAW', turnSeatId: 's1', peeks: [] });
  });

  it('keeps a pending ability when another card is snapped', () => {
    const s = script(
      rig({ hands: [['2H', '3H'], ['9D', '3D'], ['2S', '3S']], deck: ['9C'] }), ['s0', draw], ['s0', play],
    );
    const after = script(s, ['s2', snap(s, 's1', 0)], ['s2', give(0)]);
    expect(after).toMatchObject({ phase: 'ABILITY', turnSeatId: 's0', ability: { kind: 'PEEK_SELF' } });
  });
});

describe('emptying a hand', () => {
  it('wins on an empty hand', () => {
    const s = opened([['5H', '-'], ['KH', 'KD']]);
    const r = run(s, 's0', snap(s, 's0', 0));
    expect(r.nextState.phase).toBe('SHOWDOWN');
    expect(r.nextState.result).toEqual({ reason: 'HAND_CLEARED', scores: { s0: 0, s1: -2 }, winners: ['s0'] });
  });

  it('wins by giving the last card', () => {
    const s = opened([['2H'], ['5D', '2D']]);
    const end = script(s, ['s0', snap(s, 's1', 0)], ['s0', give(0)]);
    expect(end.result).toMatchObject({ reason: 'HAND_CLEARED', winners: ['s0'] });
    expectFullDeck(end);
  });

  it('does not win while owed a card', () => {
    const s = opened([['2H', '3H'], ['5D']]);
    const paused = run(s, 's0', snap(s, 's1', 0)).nextState;
    expect(paused.phase).toBe('GIVE');
    expect(hand(run(paused, 's0', give(0)).nextState, 's1')).toEqual(['2H']);
  });
});
