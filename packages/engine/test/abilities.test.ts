import { describe, expect, it } from 'vitest';
import { abilityFor, validTargets } from '../src/abilities.ts';
import type { RoomState } from '../src/types.ts';
import {
  entries, expectFullDeck, face, hand, NOW, peeks, rejects, rig, run, script, slot,
} from './helpers.ts';

const HANDS = [['AH', '2H', '3H', '4H'], ['AD', '2D', '3D', '4D'], ['AS', '2S', '3S', '4S']];
const draw = { type: 'DRAW_DECK' };
const play = { type: 'DISCARD_DRAWN' };
const toss = { type: 'DISCARD_DRAWN', useAbility: false };
const decline = { type: 'DECLINE_ABILITY' };
const use = (targetSeatId: string, targetSlotIndex: number, ownSlotIndex?: number) => ({
  type: 'USE_ABILITY_TARGET', targetSeatId, targetSlotIndex,
  ...(ownSlotIndex === undefined ? {} : { ownSlotIndex }),
});
/** s0 has just discarded `card` and may use its ability. */
const after = (card: string, hands = HANDS): RoomState =>
  script(rig({ hands, deck: [card] }), ['s0', draw], ['s0', play]);

describe('abilities', () => {
  it.each([
    ['7H', 'PEEK_SELF'], ['8S', 'PEEK_SELF'], ['9D', 'PEEK_OPP'], ['10C', 'PEEK_OPP'],
    ['JH', 'BLIND_SWAP'], ['QC', 'BLIND_SWAP'], ['KS', 'BLACK_KING_PEEK'], ['KC', 'BLACK_KING_PEEK'],
    ['KH', null], ['KD', null], ['AS', null], ['6C', null], ['JOKER', null],
  ])('maps ranks: %s', (card, kind) => {
    expect(abilityFor(face(card))).toBe(kind);
  });

  it('waits for a target', () => {
    expect(after('7C')).toMatchObject({
      phase: 'ABILITY', turnSeatId: 's0', ability: { kind: 'PEEK_SELF', kingTarget: null },
      deadlineMs: NOW + 15_000,
    });
  });

  it.each([['7C', 's0', '3H'], ['9C', 's1', '3D']])('peeks with %s', (card, target, seen) => {
    const r = run(after(card), 's0', use(target, 2));
    expect(peeks(r)).toEqual([
      { audience: 's0', seatId: target, slotIndex: 2, card: face(seen), durationMs: 5000 },
    ]);
    expect(entries(r)).toEqual([
      { seq: r.nextState.seq, atMs: NOW, type: 'PEEKED', seatId: 's0', target: { seatId: target, slotIndex: 2 } },
    ]);
    expect(slot(r.nextState, target, 2)!.knownBy).toEqual(['s0']);
    expect(r.nextState).toMatchObject({ phase: 'DRAW', turnSeatId: 's1', ability: null });
    expect(r.nextState.peeks).toMatchObject([
      { viewerSeatId: 's0', seatId: target, slotIndex: 2, expiresAtMs: NOW + 5000 },
    ]);
  });

  it('blind swaps', () => {
    const s = after('JC');
    s.seats[0]!.slots[1]!.knownBy = ['s0'];
    const [mine, theirs] = [slot(s, 's0', 1)!, slot(s, 's1', 3)!];
    rejects(s, 's0', use('s1', 3), 'INVALID_TARGET');
    const r = run(s, 's0', use('s1', 3, 1));
    expect(slot(r.nextState, 's1', 3)).toEqual(mine);
    expect(slot(r.nextState, 's0', 1)).toEqual(theirs);
    expect(JSON.stringify(r.events)).not.toContain('rank');
    expect(entries(r)[0]).toMatchObject({
      type: 'BLIND_SWAPPED', target: { seatId: 's1', slotIndex: 3 }, ownSlotIndex: 1,
    });
    expect(r.nextState.turnSeatId).toBe('s1');
    expectFullDeck(r.nextState);
  });

  it('black king peeks then swaps', () => {
    const peeked = run(after('KS'), 's0', use('s2', 0), NOW + 100);
    expect(peeks(peeked)).toMatchObject([{ audience: 's0', card: face('AS') }]);
    expect(peeked.nextState).toMatchObject({
      phase: 'ABILITY', turnSeatId: 's0', deadlineMs: NOW + 15_100,
      ability: { kind: 'BLACK_KING_SWAP', kingTarget: { seatId: 's2', slotIndex: 0 } },
    });
    rejects(peeked.nextState, 's0', use('s1', 0, 3), 'INVALID_TARGET');
    rejects(peeked.nextState, 's0', use('s2', 0), 'INVALID_TARGET');
    const s = run(peeked.nextState, 's0', use('s2', 0, 3)).nextState;
    expect(hand(s, 's0')).toEqual(['AH', '2H', '3H', 'AS']);
    expect(hand(s, 's2')).toEqual(['4H', '2S', '3S', '4S']);
    expect(slot(s, 's0', 3)!.knownBy).toEqual(['s0']);
    expect(s).toMatchObject({ phase: 'DRAW', turnSeatId: 's1', peeks: [] });
  });

  it('black king can decline at either stage', () => {
    expect(run(after('KC'), 's0', decline).nextState).toMatchObject({ phase: 'DRAW', turnSeatId: 's1' });
    const s = script(after('KC'), ['s0', use('s1', 0)], ['s0', decline]);
    expect(s).toMatchObject({ phase: 'DRAW', turnSeatId: 's1', ability: null });
    expect(hand(s, 's1')).toEqual(HANDS[1]);
  });

  it.each(['7C', '9C', 'QC'])('declines any ability: %s', (card) => {
    const r = run(after(card), 's0', decline);
    expect(entries(r)[0]).toMatchObject({ type: 'ABILITY_SKIPPED', seatId: 's0' });
    expect(r.nextState.turnSeatId).toBe('s1');
  });

  it('rejects impossible targets', () => {
    const gap = [['AH', '-', '3H', '4H'], ['AD', '-', '3D', '4D']];
    for (const [card, target] of [['7C', 's0'], ['9C', 's1'], ['KC', 's1']] as const) {
      const s = after(card, gap);
      rejects(s, 's0', use(target, 1), 'INVALID_TARGET');
      rejects(s, 's0', use(target, 7), 'INVALID_TARGET');
      rejects(s, 's0', use('ghost', 0), 'INVALID_TARGET');
      rejects(s, 's0', use(target === 's0' ? 's1' : 's0', 0), 'INVALID_TARGET');
      rejects(s, 's1', use(target, 0), 'NOT_YOUR_TURN');
    }
    rejects(after('JC', gap), 's0', use('s1', 0, 1), 'INVALID_TARGET');
    rejects(after('JC', gap), 's0', use('s0', 0, 2), 'INVALID_TARGET');
    expect(validTargets(after('9C', gap)).map((t) => t.slotIndex)).toEqual([0, 2, 3]);
  });

  it('times out', () => {
    const s = after('KC');
    rejects(s, null, { type: 'TIMEOUT' }, 'NOT_EXPIRED', NOW + 14_999);
    const r = run(s, null, { type: 'TIMEOUT' }, NOW + 15_000);
    expect(entries(r)[0]).toMatchObject({ type: 'ABILITY_SKIPPED', timedOut: true });
    expect(r.nextState).toMatchObject({ phase: 'DRAW', turnSeatId: 's1' });
  });

  it("works on the caller's hand", () => {
    const s = rig({ hands: HANDS.slice(0, 2), deck: ['JC'] });
    const end = script(s, ['s0', { type: 'CALL_CAMBIO' }], ['s1', draw], ['s1', play], ['s1', use('s0', 0, 3)]);
    expect(end.phase).toBe('SHOWDOWN');
    expect(hand(end, 's0')[0]).toBe('4D');
  });

  it('ends a peek when its card moves', () => {
    let s = run(after('9C'), 's0', use('s1', 2)).nextState;
    expect(s.peeks).toHaveLength(1);
    s = script(s, ['s1', draw], ['s1', { type: 'SWAP_DRAWN_WITH_SLOT', slotIndex: 2 }]);
    expect(s.peeks).toEqual([]);
  });

  it('drops expired peeks', () => {
    const s = run(after('9C'), 's0', use('s1', 2)).nextState;
    expect(run(s, 's1', draw, NOW + 5000).nextState.peeks).toEqual([]);
  });

  it('skips the ability of a card tossed in the previous turn', () => {
    const s = script(rig({ hands: HANDS, deck: ['5C', '7C'] }), ['s0', draw], ['s0', toss], ['s1', draw]);
    expect(run(s, 's1', play).nextState.ability).toBeNull();
  });
});
