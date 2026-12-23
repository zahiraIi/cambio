import { describe, expect, it } from 'vitest';
import { decideSnap, decideTurn, observe, type BotMemory } from '../src/bot.ts';
import { projectForSeat } from '../src/projection.ts';
import type { Difficulty, RoomState } from '../src/types.ts';
import { BotTable } from './bots.ts';
import { face, NOW, rig, script, seatOf, slot } from './helpers.ts';
import { mustApply, rngFrom, startMatch, TIMEOUT } from './random.ts';

const never = () => 0.999;
const draw = { type: 'DRAW_DECK' };
const play = { type: 'DISCARD_DRAWN' };
const toss = { type: 'DISCARD_DRAWN', useAbility: false };

/** Memory of the listed slots, read straight from state. */
const knows = (s: RoomState, ...refs: [seatId: string, slot: number][]): BotMemory =>
  Object.fromEntries(refs.map(([id, i]) => {
    const card = seatOf(s, id).slots[i]!;
    return [card.id, { rank: card.rank, suit: card.suit }];
  }));
const turn = (s: RoomState, seat: string, memory: BotMemory) =>
  decideTurn(projectForSeat(s, seat, NOW), memory);
const snap = (s: RoomState, seat: string, memory: BotMemory, d: Difficulty = 'tactical', rng = never) =>
  decideSnap(projectForSeat(s, seat, NOW), memory, d, rng);

function playMatch(seed: number, difficulties: Difficulty[]): RoomState {
  let s = startMatch({ seed, seats: difficulties.length });
  const bots = new BotTable(Object.fromEntries(difficulties.map((d, i) => [`s${i}`, d])), rngFrom(seed));
  let nowMs = 0;
  bots.observe(s, nowMs);
  for (let i = 0; s.phase !== 'SHOWDOWN'; i++) {
    if (i > 5000) throw new Error(`match ${seed} did not finish`);
    nowMs += 1000;
    const picked = s.phase === 'INIT_PEEK' && s.peeks.length === s.seats.length * 2;
    const move = picked ? TIMEOUT : bots.next(s, nowMs) ?? (s.phase === 'LAST_SNAP' ? TIMEOUT : null);
    if (move === TIMEOUT) nowMs = s.deadlineMs!;
    if (!move) throw new Error(`match ${seed}: no bot will act in ${s.phase}`);
    s = mustApply(s, move, nowMs);
    bots.observe(s, nowMs);
  }
  return s;
}

describe('bot memory', () => {
  it('remembers what it is shown and drops cards that leave play', () => {
    const s = script(
      rig({ hands: [['AH', '2H'], ['AD', '2D']], deck: ['6C', '7C'] }), ['s0', draw], ['s0', play],
      ['s0', { type: 'USE_ABILITY_TARGET', targetSeatId: 's1', targetSlotIndex: 1 }],
    );
    const memory = observe({ gone: face('KS') }, projectForSeat(s, 's0', NOW), 'tactical', never);
    expect(memory).toEqual(knows(s, ['s1', 1]));
    const later = projectForSeat(s, 's0', NOW + 60_000);
    expect(observe(memory, later, 'tactical', () => 0)).toEqual(memory);
    expect(observe(memory, later, 'casual', () => 0.11)).toEqual({});
    expect(observe(memory, later, 'casual', () => 0.12)).toEqual(memory);
  });
});

describe('bot memory after a blind swap', () => {
  // s1 is the bot. It knows its own 5D, which s0 swaps for a 9H the bot has never seen.
  const start = rig({ hands: [['9H', 'AH', '2H', '3H'], ['5D', 'AD', '2D', '3D']], deck: ['9S', '9C', 'QC'] });
  const before = observe(knows(start, ['s1', 0]), projectForSeat(start, 's1', NOW), 'tactical', never);
  const swapped = script(start, ['s0', draw], ['s0', play],
    ['s0', { type: 'USE_ABILITY_TARGET', targetSeatId: 's1', targetSlotIndex: 0, ownSlotIndex: 0 }]);
  const see = (s: RoomState, memory: BotMemory) => observe(memory, projectForSeat(s, 's1', NOW), 'tactical', never);

  it('knows nothing about the card it was given, so cannot snap it', () => {
    const memory = see(swapped, before);
    expect(memory).not.toHaveProperty([slot(swapped, 's1', 0)!.id]);
    expect(projectForSeat(swapped, 's1', NOW).seats[1]!.slots[0]).toMatchObject({ knownByViewer: false, faceUp: false });
    const nine = script(swapped, ['s1', draw], ['s1', toss]);
    expect(snap(nine, 's1', see(nine, memory))).toBeNull();
  });

  it('knows that card once it has peeked at it', () => {
    const looking = script(swapped, ['s1', draw], ['s1', play],
      ['s1', { type: 'USE_ABILITY_TARGET', targetSeatId: 's1', targetSlotIndex: 0 }]);
    expect(snap(looking, 's1', see(looking, see(swapped, before)))).toMatchObject({
      type: 'SNAP_ATTEMPT', targetSeatId: 's1', targetSlotIndex: 0,
    });
  });
});

describe('bot turns', () => {
  it('picks two cards to look at, then waits', () => {
    let s = startMatch({ seed: 1, seats: 2 });
    for (let i = 0; i < 2; i++) s = mustApply(s, { seat: 's1', cmd: turn(s, 's1', {})! }, 0);
    expect(s.peeks.filter((p) => p.viewerSeatId === 's1')).toHaveLength(2);
    expect(turn(s, 's1', {})).toBeNull();
  });

  const hands = [['AH', '9H', '3H', '4H'], ['AD', 'JD', '3D', '4D']];

  it('calls Cambio when low', () => {
    const s = rig({ hands: [['AH', '2H'], ['AD', '2D']] });
    expect(turn(s, 's0', knows(s, ['s0', 0], ['s0', 1]))).toEqual({ type: 'CALL_CAMBIO' });
    expect(turn(s, 's0', knows(s, ['s0', 0]))).not.toEqual({ type: 'CALL_CAMBIO' });
    expect(turn({ ...s, turnCount: 60 }, 's0', {})).toEqual({ type: 'CALL_CAMBIO' });
  });

  it('takes a good discard and leaves a poor one', () => {
    const good = rig({ hands, discard: ['3C'] });
    expect(turn(good, 's0', {})).toEqual({ type: 'DRAW_DISCARD' });
    const poor = rig({ hands, discard: ['4C'] });
    expect(turn(poor, 's0', {})).toEqual({ type: 'DRAW_DECK' });
  });

  it('leaves a pile card it may not take, however good', () => {
    expect(turn({ ...rig({ hands, discard: ['KH'] }), isDiscardLocked: true }, 's0', {})).toEqual({ type: 'DRAW_DECK' });
  });

  it('swaps into its worst slot only when that helps', () => {
    const low = script(rig({ hands, deck: ['5C'] }), ['s0', draw]);
    expect(turn(low, 's0', knows(low, ['s0', 1]))).toEqual({ type: 'SWAP_DRAWN_WITH_SLOT', slotIndex: 1 });
    const high = script(rig({ hands, deck: ['QC'] }), ['s0', draw]);
    expect(turn(high, 's0', knows(high, ['s0', 1]))).toEqual({ type: 'DISCARD_DRAWN', useAbility: true });
  });

  it.each([['7C', 's1'], ['8C', 's1'], ['9C', 's0'], ['10C', 's0']])('uses %s to look at a card of %s', (card, seat) => {
    const s = script(rig({ hands, deck: [card] }), ['s0', draw], ['s0', play]);
    expect(turn(s, 's0', {})).toMatchObject({ type: 'USE_ABILITY_TARGET', targetSeatId: seat });
  });

  it('peeks cards it does not know, else declines', () => {
    const s = script(rig({ hands, deck: ['9C'] }), ['s0', draw], ['s0', play]);
    expect(turn(s, 's0', knows(s, ['s0', 0], ['s0', 1], ['s0', 3])))
      .toEqual({ type: 'USE_ABILITY_TARGET', targetSeatId: 's0', targetSlotIndex: 2 });
    expect(turn(s, 's0', knows(s, ['s0', 0], ['s0', 1], ['s0', 2], ['s0', 3]))).toEqual({ type: 'DECLINE_ABILITY' });
  });

  it('ends its turn once it has looked', () => {
    const s = script(rig({ hands, deck: ['9C'] }), ['s0', draw], ['s0', play],
      ['s0', { type: 'USE_ABILITY_TARGET', targetSeatId: 's0', targetSlotIndex: 0 }]);
    expect(turn(s, 's0', {})).toEqual({ type: 'DECLINE_ABILITY' });
  });

  it('blind swaps only a card it knows is bad', () => {
    const s = script(rig({ hands, deck: ['JC'] }), ['s0', draw], ['s0', play]);
    expect(turn(s, 's0', {})).toEqual({ type: 'DECLINE_ABILITY' });
    expect(turn(s, 's0', knows(s, ['s0', 1], ['s1', 0]))).toEqual({
      type: 'USE_ABILITY_TARGET', targetSeatId: 's1', targetSlotIndex: 0, ownSlotIndex: 1,
    });
  });

  it('completes a king swap only when it helps', () => {
    const at = (i: number) => script(rig({ hands, deck: ['KC'] }), ['s0', draw], ['s0', play],
      ['s0', { type: 'USE_ABILITY_TARGET', targetSeatId: 's1', targetSlotIndex: i }]);
    const good = at(0);
    expect(turn(good, 's0', knows(good, ['s0', 1], ['s1', 0]))).toMatchObject({ ownSlotIndex: 1, targetSlotIndex: 0 });
    const bad = at(1);
    expect(turn(bad, 's0', knows(bad, ['s0', 1], ['s1', 1]))).toEqual({ type: 'DECLINE_ABILITY' });
  });

  it("leaves a Cambio caller's locked hand alone", () => {
    const called = (card: string) => script(rig({ hands: [['AH', 'KH'], ['9H', '9C'], ['2D', '5D']], deck: [card] }),
      ['s0', { type: 'CALL_CAMBIO' }], ['s1', draw], ['s1', play]);
    const jack = called('JC');
    expect(turn(jack, 's1', knows(jack, ['s0', 1], ['s1', 0], ['s2', 0]))).toMatchObject({ targetSeatId: 's2' });
    expect(turn(called('KC'), 's1', {})).toMatchObject({ targetSeatId: 's2' });
  });

  it('waits when it is not its turn', () => {
    expect(turn(rig({ hands }), 's1', {})).toBeNull();
  });
});

describe('bot snaps', () => {
  it('respect a locked hand, and take the last chance', () => {
    const called = script(rig({ hands: [['5H', '9H'], ['5D', '2D']], deck: ['5C'] }),
      ['s0', { type: 'CALL_CAMBIO' }], ['s1', draw], ['s1', toss]);
    expect(called.phase).toBe('LAST_SNAP');
    expect(decideSnap(projectForSeat(called, 's0', NOW), knows(called, ['s0', 0]), 'tactical', () => 0.9)).toBeNull();
    expect(decideSnap(projectForSeat(called, 's1', NOW), knows(called, ['s0', 0]), 'tactical', () => 0.9)).toBeNull();
    expect(decideSnap(projectForSeat(called, 's1', NOW), knows(called, ['s1', 0]), 'tactical', () => 0.9))
      .toMatchObject({ targetSeatId: 's1', targetSlotIndex: 0 });
  });

  const s = script(rig({ hands: [['5H', '9H'], ['5D', '2D']], deck: ['5C'] }), ['s0', draw], ['s0', toss]);

  it('snaps only remembered cards', () => {
    expect(snap(s, 's0', {})).toBeNull();
    expect(snap(s, 's0', knows(s, ['s0', 1]))).toBeNull();
    expect(snap(s, 's0', knows(s, ['s0', 0]))).toMatchObject({
      type: 'SNAP_ATTEMPT', targetSeatId: 's0', targetSlotIndex: 0, discardSeq: s.snapWindow!.discardSeq,
    });
    expect(snap(s, 's0', knows(s, ['s1', 0]))).toMatchObject({ targetSeatId: 's1', targetSlotIndex: 0 });
  });

  it('casual misses half its chances', () => {
    expect(snap(s, 's0', knows(s, ['s0', 0]), 'casual', () => 0.49)).toBeNull();
    expect(snap(s, 's0', knows(s, ['s0', 0]), 'casual', () => 0.5)).not.toBeNull();
  });

  it('gives its worst card', () => {
    const cmd = snap(s, 's0', knows(s, ['s1', 0]))!;
    const paused = script(s, ['s0', cmd]);
    expect(turn(paused, 's0', knows(paused, ['s0', 1]))).toEqual({ type: 'GIVE_CARD', ownSlotIndex: 1 });
  });
});

describe('whole matches', () => {
  it.each(['casual', 'tactical'] as const)('always acts legally: %s', { timeout: 60_000 }, (d) => {
    for (let n = 0; n < 200; n++) expect(playMatch(n, [d, d, d, d]).result).not.toBeNull();
  });

  it('tactical beats casual', { timeout: 60_000 }, () => {
    let points = 0;
    for (let n = 0; n < 1000; n++) {
      const tacticalSeat = n % 2;
      const { winners } = playMatch(n, tacticalSeat === 0 ? ['tactical', 'casual'] : ['casual', 'tactical']).result!;
      if (winners.includes(`s${tacticalSeat}`)) points += 1 / winners.length;
    }
    expect(points / 1000).toBeGreaterThan(0.55);
  });
});
