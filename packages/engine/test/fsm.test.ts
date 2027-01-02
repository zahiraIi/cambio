import { describe, expect, it } from 'vitest';
import { hashSeed } from '../src/deck.ts';
import { createRoom, removeSeat } from '../src/fsm.ts';
import type { RoomState } from '../src/types.ts';
import {
  allCards, deepFreeze, entries, expectFullDeck, hand, label, NOW, peeks, rejects, rig, run,
  script, SEED, seatOf, slot, top,
} from './helpers.ts';

const joiner = { displayName: 'Ana', cosmetics: null };
const join = (s: RoomState, id: string, seatIndex?: number) =>
  run(s, id, { type: 'JOIN_SEAT', ...(seatIndex === undefined ? {} : { seatIndex }) }, NOW, { joiner }).nextState;
const lobby = (n: number) => {
  let s = createRoom('m');
  for (let i = 0; i < n; i++) s = join(s, `s${i}`);
  return s;
};
const begin = (s: RoomState, cmd: object = {}) =>
  run(s, 's0', { type: 'START_GAME', ...cmd }, NOW, { seed: SEED });

const LOW = ['A', '2', '3', '4'];
const plain = (suit: string) => LOW.map((r) => r + suit);
const draw = { type: 'DRAW_DECK' };
const toss = { type: 'DISCARD_DRAWN', useAbility: false };
const cambio = { type: 'CALL_CAMBIO' };
const timeout = { type: 'TIMEOUT' };

describe('lobby', () => {
  it('seats players', () => {
    let s = join(createRoom('m'), 'a', 1);
    s = join(s, 'b');
    s = join(s, 'c');
    expect(s.seats.map((x) => [x.seatId, x.seatIndex])).toEqual([['b', 0], ['a', 1], ['c', 2]]);
    rejects(s, 'd', { type: 'JOIN_SEAT', seatIndex: 1 }, 'SEAT_TAKEN', NOW, { joiner });
    rejects(s, 'a', { type: 'JOIN_SEAT' }, 'ALREADY_SEATED', NOW, { joiner });
    rejects(lobby(6), 'x', { type: 'JOIN_SEAT' }, 'ROOM_FULL', NOW, { joiner });
  });

  it('lets a newcomer join without knowing the sequence number', () => {
    const s = lobby(2);
    expect(run(s, 'new', { type: 'JOIN_SEAT', expectedSeq: 0 }, NOW, { joiner }).nextState.seats).toHaveLength(3);
  });

  it('only the lowest seat starts', () => {
    rejects(lobby(2), 's1', { type: 'START_GAME' }, 'NOT_HOST', NOW, { seed: SEED });
    rejects(lobby(2), 'ghost', { type: 'START_GAME' }, 'NOT_SEATED', NOW, { seed: SEED });
  });

  it('lets the room say who hosts', () => {
    rejects(lobby(2), 's0', { type: 'START_GAME' }, 'NOT_HOST', NOW, { seed: SEED, hostSeatId: 's1' });
    expect(run(lobby(2), 's1', { type: 'START_GAME' }, NOW, { seed: SEED, hostSeatId: 's1' }).nextState.phase).toBe('INIT_PEEK');
  });

  it('seats a newcomer after those already waiting', () => {
    const s = join(removeSeat(lobby(3), 's0'), 'late');
    expect(s.seats.map((x) => [x.seatId, x.seatIndex])).toEqual([['s1', 0], ['s2', 1], ['late', 2]]);
  });

  it('needs two seats', () => {
    rejects(lobby(1), 's0', { type: 'START_GAME' }, 'NOT_ENOUGH_PLAYERS', NOW, { seed: SEED });
  });

  it('adds bots', () => {
    const s = begin(lobby(1), { botCount: 3, botDifficulty: 'casual' }).nextState;
    expect(s.seats.map((x) => x.isBot)).toEqual([false, true, true, true]);
    expect(s.seats[1]!.difficulty).toBe('casual');
    expect(new Set(s.seats.map((x) => x.seatId)).size).toBe(4);
    rejects(lobby(2), 's0', { type: 'START_GAME', botCount: 5 }, 'ROOM_FULL', NOW, { seed: SEED });
  });

  it('removes a lobby seat', () => {
    const s = removeSeat(lobby(2), 's0');
    expect(s.seats.map((x) => x.seatId)).toEqual(['s1']);
    const live = rig({ hands: [plain('H'), plain('D')] });
    expect(removeSeat(live, 's0')).toBe(live);
  });

  it('closes the lobby once started', () => {
    rejects(begin(lobby(2)).nextState, 'x', { type: 'JOIN_SEAT' }, 'WRONG_PHASE', NOW, { joiner });
  });
});

describe('deal', () => {
  it('deals four each, all face down', () => {
    const r = begin(lobby(3));
    const s = r.nextState;
    expect(s.phase).toBe('INIT_PEEK');
    expect(s.seats.map((x) => x.slots.length)).toEqual([4, 4, 4]);
    expect(s.discard).toHaveLength(1);
    expect(s.snapWindow).toBeNull();
    expect(s.seedHash).toBe(hashSeed(SEED));
    expect(s.deadlineMs).toBe(NOW + 15_000);
    expectFullDeck(s);
    expect(s.peeks).toEqual([]);
    expect(peeks(r)).toEqual([]);
    expect(s.seats.flatMap((x) => x.slots.flatMap((c) => c!.knownBy))).toEqual([]);
  });

  it('begins turns after the peek', () => {
    const s = begin(lobby(2)).nextState;
    rejects(s, 's0', draw, 'WRONG_PHASE');
    const next = run(s, null, timeout, NOW + 15_000).nextState;
    expect(next).toMatchObject({ phase: 'DRAW', turnSeatId: 's0', peeks: [], deadlineMs: NOW + 45_000 });
  });
});

describe('picking two cards to look at', () => {
  const pick = (slotIndex: number) => ({ type: 'PEEK_INITIAL', slotIndex });
  const dealt = (n = 2) => begin(lobby(n)).nextState;

  it('shows a picked card to its owner alone', () => {
    const r = run(dealt(), 's1', pick(0), NOW + 1000);
    const card = slot(r.nextState, 's1', 0)!;
    expect(peeks(r)).toEqual([{
      audience: 's1', seatId: 's1', slotIndex: 0, card: { rank: card.rank, suit: card.suit }, durationMs: 14_000,
    }]);
    expect(entries(r)).toEqual([{
      seq: r.nextState.seq, atMs: NOW + 1000, type: 'PEEKED', seatId: 's1', target: { seatId: 's1', slotIndex: 0 },
    }]);
    expect(card.knownBy).toEqual(['s1']);
  });

  it('allows any two, once each', () => {
    const one = run(dealt(), 's0', pick(1)).nextState;
    rejects(one, 's0', pick(1), 'INVALID_TARGET');
    rejects(one, 's0', pick(7), 'INVALID_TARGET');
    const two = run(one, 's0', pick(2)).nextState;
    expect(two.peeks.map((p) => p.slotIndex)).toEqual([1, 2]);
    rejects(two, 's0', pick(3), 'INVALID_TARGET');
  });

  it('accepts a pick made just after someone else’s', () => {
    const s = dealt();
    const other = run(s, 's1', pick(0)).nextState;
    expect(run(other, 's0', { ...pick(0), expectedSeq: s.seq }).nextState.peeks).toHaveLength(2);
  });

  it('starts soon after everyone has picked', () => {
    let s = dealt();
    for (const [i, seat] of ['s0', 's1', 's0'].entries()) s = run(s, seat, pick(i), NOW + 1000).nextState;
    expect(s.deadlineMs).toBe(NOW + 15_000);
    s = run(s, 's1', pick(3), NOW + 2000).nextState;
    expect(s.deadlineMs).toBe(NOW + 6000);
    expect(s.peeks.map((p) => p.expiresAtMs)).toEqual([NOW + 6000, NOW + 6000, NOW + 6000, NOW + 6000]);
    expect(run(s, null, timeout, NOW + 6000).nextState).toMatchObject({ phase: 'DRAW', peeks: [] });
  });

  it('leaves time to look at a late pick', () => {
    const s = run(dealt(), 's0', pick(0), NOW + 14_500).nextState;
    expect(s.deadlineMs).toBe(NOW + 18_500);
  });

  it('is only for the start', () => {
    rejects(rig({ hands: [plain('H'), plain('D')] }), 's0', pick(0), 'WRONG_PHASE');
  });
});

describe('burn card', () => {
  const takePile = { type: 'DRAW_DISCARD' };
  const burning = () => {
    const s = begin(lobby(2)).nextState;
    return run(s, null, { type: 'TIMEOUT' }, s.deadlineMs!).nextState;
  };

  it('cannot be taken, even after a Cambio call', () => {
    rejects(burning(), 's0', takePile, 'INVALID_TARGET');
    rejects(script(burning(), ['s0', { type: 'CALL_CAMBIO' }]), 's1', takePile, 'INVALID_TARGET');
  });

  it('is covered by the first discard, which can be taken', () => {
    const s = script(burning(), ['s0', { type: 'DRAW_DECK' }], ['s0', { type: 'DISCARD_DRAWN', useAbility: false }]);
    expect(run(s, 's1', takePile).nextState.drawn!.card.id).toBe(s.discard.at(-1)!.id);
  });
});

describe('turns', () => {
  const two = (deck: string[], extra = {}) =>
    rig({ hands: [plain('H'), plain('D')], deck, discard: ['9C'], ...extra });

  it('swaps a drawn card in', () => {
    const drawn = run(two(['5C']), 's0', draw);
    expect(entries(drawn)[0]).toEqual({ seq: 11, type: 'DREW_DECK', atMs: NOW, seatId: 's0' });
    const r = run(drawn.nextState, 's0', { type: 'SWAP_DRAWN_WITH_SLOT', slotIndex: 1 });
    const s = r.nextState;
    expect(hand(s, 's0')).toEqual(['AH', '5C', '3H', '4H']);
    expect(top(s)).toBe('2H');
    expect(slot(s, 's0', 1)!.knownBy).toEqual(['s0']);
    expect(s).toMatchObject({
      phase: 'DRAW', turnSeatId: 's1', drawn: null,
      snapWindow: { discardSeq: s.seq, rank: '2', claimed: false },
    });
    expectFullDeck(s);
  });

  it('remembers that everyone saw a card taken from the discard pile', () => {
    const s = script(two([]), ['s0', { type: 'DRAW_DISCARD' }], ['s0', { type: 'SWAP_DRAWN_WITH_SLOT', slotIndex: 0 }]);
    expect(label(slot(s, 's0', 0))).toBe('9C');
    expect(top(s)).toBe('AH');
    const again = script(s, ['s1', { type: 'DRAW_DISCARD' }], ['s1', { type: 'SWAP_DRAWN_WITH_SLOT', slotIndex: 0 }]);
    expect(slot(again, 's1', 0)!.knownBy.slice().sort()).toEqual(['s0', 's1']);
  });

  it('swapping out a 7 triggers nothing', () => {
    const s = rig({ hands: [['7H', '2H', '3H', '4H'], plain('D')], deck: ['5C'] });
    const next = script(s, ['s0', draw], ['s0', { type: 'SWAP_DRAWN_WITH_SLOT', slotIndex: 0 }]);
    expect(next).toMatchObject({ phase: 'DRAW', turnSeatId: 's1', ability: null });
  });

  it('a discarded 7 taken from the pile triggers nothing', () => {
    const s = rig({ hands: [plain('H'), plain('D')], discard: ['7C'] });
    const next = script(s, ['s0', { type: 'DRAW_DISCARD' }], ['s0', { type: 'DISCARD_DRAWN' }]);
    expect(next).toMatchObject({ phase: 'DRAW', turnSeatId: 's1', ability: null });
  });

  it('useAbility false skips it', () => {
    expect(script(two(['7C']), ['s0', draw], ['s0', toss])).toMatchObject({ phase: 'DRAW', turnSeatId: 's1' });
  });

  it('rejects out-of-order play', () => {
    const s = two(['5C']);
    rejects(s, 's1', draw, 'NOT_YOUR_TURN');
    rejects(s, 's0', toss, 'WRONG_PHASE');
    rejects(s, 's0', { ...cambio, expectedSeq: 9 }, 'STALE_SEQ');
    rejects(s, 'ghost', draw, 'NOT_SEATED');
    rejects(s, 's0', { type: 'GIVE_CARD', ownSlotIndex: 0 }, 'WRONG_PHASE');
    const holding = run(s, 's0', draw).nextState;
    rejects(holding, 's0', draw, 'WRONG_PHASE');
    rejects(holding, 's0', cambio, 'WRONG_PHASE');
    rejects(holding, 's0', { type: 'SWAP_DRAWN_WITH_SLOT', slotIndex: 6 }, 'INVALID_TARGET');
    const gap = rig({ hands: [['AH', '-', '3H', '4H'], plain('D')], deck: ['5C'] });
    rejects(run(gap, 's0', draw).nextState, 's0', { type: 'SWAP_DRAWN_WITH_SLOT', slotIndex: 1 }, 'INVALID_TARGET');
  });

  it('reshuffles an empty deck', () => {
    const s = two(['5C']);
    s.discard = [...s.deck, ...s.discard];
    s.deck = [];
    const before = new Set(allCards(s).map((c) => c.id));
    const r = run(s, 's0', draw);
    expect(entries(r).map((e) => e.type)).toEqual(['RESHUFFLED', 'DREW_DECK']);
    expect(top(r.nextState)).toBe('9C');
    expect(r.nextState.discard).toHaveLength(1);
    expect(r.nextState.shuffleCount).toBe(2);
    for (const card of [...r.nextState.deck]) {
      expect(before.has(card.id)).toBe(false);
      expect(card.knownBy).toEqual([]);
    }
    expectFullDeck(r.nextState);
  });
});

describe('cambio', () => {
  it('gives everyone else one final turn', () => {
    let s = rig({ hands: [plain('H'), plain('D'), plain('S')], deck: ['5C', '5S', '5D'] });
    s = script(s, ['s0', draw], ['s0', toss], ['s1', cambio]);
    expect(s).toMatchObject({ turnSeatId: 's2', cambio: { callerSeatId: 's1', turnsLeft: 2 } });
    rejects(s, 's2', cambio, 'WRONG_PHASE');
    s = script(s, ['s2', draw], ['s2', toss]);
    expect(s).toMatchObject({ turnSeatId: 's0', phase: 'DRAW' });
    const end = script(s, ['s0', draw]);
    const r = run(run(end, 's0', toss).nextState, null, timeout, NOW + 6000);
    expect(r.nextState).toMatchObject({ phase: 'SHOWDOWN', deadlineMs: null, turnSeatId: null });
    expect(r.nextState.result!.reason).toBe('CAMBIO');
    expect(entries(r).at(-1)!.type).toBe('SHOWDOWN');
    rejects(r.nextState, 's0', draw, 'WRONG_PHASE');
    expectFullDeck(r.nextState);
  });

  it.each([
    [[['5H'], ['6H']], ['s0']],
    [[['5H'], ['5D']], ['s1']],
    [[['5H'], ['5D'], ['5S']], ['s1', 's2']],
    [[['9H'], ['4D'], ['4S']], ['s1', 's2']],
    [[['A' + 'H'], ['JOKER', 'KH'], ['4S']], ['s1']],
  ])('scores and breaks ties: %j', (hands, winners) => {
    let s = run(rig({ hands }), 's0', cambio).nextState;
    while (s.phase === 'DRAW') s = script(s, [s.turnSeatId, draw], [s.turnSeatId, toss]);
    s = run(s, null, timeout, NOW + 6000).nextState;
    expect(s.result!.winners).toEqual(winners);
  });

  it('reports every score', () => {
    let s = run(rig({ hands: [['KH', 'KS'], ['JOKER', '7D']] }), 's0', cambio).nextState;
    s = run(script(s, ['s1', draw], ['s1', toss]), null, timeout, NOW + 6000).nextState;
    expect(s.result!.scores).toEqual({ s0: 9, s1: 7 });
  });
});

describe('timeouts', () => {
  const s = rig({ hands: [plain('H'), plain('D')], deck: ['7C'] });

  it('applies timeouts while waiting for a draw', () => {
    const r = run(s, null, timeout, NOW + 30_000);
    expect(top(r.nextState)).toBe('7C');
    expect(r.nextState).toMatchObject({ phase: 'DRAW', turnSeatId: 's1', ability: null, deadlineMs: NOW + 60_000 });
    expect(entries(r).every((e) => e.timedOut)).toBe(true);
  });

  it('applies timeouts while waiting for a decision', () => {
    const holding = run(s, 's0', draw, NOW + 5).nextState;
    const r = run(holding, null, timeout, NOW + 30_005);
    expect(top(r.nextState)).toBe('7C');
    expect(r.nextState).toMatchObject({ phase: 'DRAW', turnSeatId: 's1', ability: null });
    expect(entries(r)[0]).toMatchObject({ type: 'DISCARDED', timedOut: true });
  });

  it('ignores early and repeated timeouts', () => {
    rejects(s, null, timeout, 'NOT_EXPIRED', NOW + 29_999);
    const next = run(s, null, timeout, NOW + 30_000).nextState;
    rejects(next, null, timeout, 'NOT_EXPIRED', NOW + 30_000);
    rejects(createRoom('m'), null, timeout, 'WRONG_PHASE', 1e15);
    const last = script(rig({ hands: [['5H'], ['6H']] }), ['s0', cambio], ['s1', draw], ['s1', toss]);
    const over = run(last, null, timeout, NOW + 6000).nextState;
    rejects(over, null, timeout, 'WRONG_PHASE', 1e15);
  });
});

it('never mutates input', () => {
  let s = deepFreeze(begin(lobby(2)).nextState);
  s = deepFreeze(run(s, null, timeout, NOW + 15_000).nextState);
  for (let i = 0; i < 80; i++) {
    s = deepFreeze(run(s, s.turnSeatId, draw).nextState);
    const cmd = i % 2 ? toss : { type: 'SWAP_DRAWN_WITH_SLOT', slotIndex: i % 4 };
    s = deepFreeze(run(s, s.turnSeatId, cmd).nextState);
    expectFullDeck(s);
  }
  expect(s.shuffleCount).toBeGreaterThan(1);
  expect(seatOf(s, 's0').slots).toHaveLength(4);
});
