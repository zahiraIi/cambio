import { describe, expect, it } from 'vitest';
import { validTargets } from '../src/abilities.ts';
import { hashSeed } from '../src/deck.ts';
import { eventsForSeat, projectForSeat } from '../src/projection.ts';
import { S2CSchema, type SeatView } from '../src/protocol.ts';
import type { RoomState } from '../src/types.ts';
import {
  allCards, face, label, NOW, rig, run, script, seatOf, SEED, slot, type Accepted,
} from './helpers.ts';
import { apply, randomMove, rngFrom, seedHex, startMatch, TIMEOUT } from './random.ts';

/** Phases that only the clock ends. */
const WAITS = ['INIT_PEEK', 'LAST_SNAP'];

const HANDS = [['AH', '2H', '3H', '4H'], ['AD', '2D', '3D', '4D'], ['AS', '2S', '3S', '4S']];
const draw = { type: 'DRAW_DECK' };
const play = { type: 'DISCARD_DRAWN' };
const toss = { type: 'DISCARD_DRAWN', useAbility: false };
const use = (targetSeatId: string, targetSlotIndex: number, ownSlotIndex?: number) => ({
  type: 'USE_ABILITY_TARGET', targetSeatId, targetSlotIndex,
  ...(ownSlotIndex === undefined ? {} : { ownSlotIndex }),
});
const after = (card: string) => script(rig({ hands: HANDS, deck: [card] }), ['s0', draw], ['s0', play]);
const cardIn = (view: SeatView, seatId: string, i: number) =>
  view.seats.find((x) => x.seatId === seatId)!.slots[i]!;

/** What the rules let a viewer see, derived from state alone and never from projection code. */
function allowedIds(s: RoomState, viewer: string, nowMs: number): Set<string> {
  if (s.phase === 'SHOWDOWN') return new Set(allCards(s).map((c) => c.id));
  const ids = new Set<string>();
  const top = s.discard.at(-1);
  if (top) ids.add(top.id);
  for (const p of s.peeks) {
    // A peek covers a card only while it stays in the slot that was peeked.
    const inPlace = seatOf(s, p.seatId).slots[p.slotIndex]?.id === p.cardId;
    if (inPlace && p.viewerSeatId === viewer && nowMs < p.expiresAtMs) ids.add(p.cardId);
  }
  if (s.drawn && (s.drawn.source === 'DISCARD' || s.turnSeatId === viewer)) ids.add(s.drawn.card.id);
  return ids;
}

/** Ids of every face-bearing object, taking the id from the nearest enclosing `cardId`. */
function exposedIds(node: unknown, enclosing: string | null = null, out: string[] = []): string[] {
  if (Array.isArray(node)) node.forEach((x) => exposedIds(x, enclosing, out));
  else if (node && typeof node === 'object') {
    const o = node as Record<string, unknown>;
    const id = typeof o.cardId === 'string' ? o.cardId : enclosing;
    if ('rank' in o && 'suit' in o) out.push(id ?? 'UNIDENTIFIED');
    Object.values(o).forEach((x) => exposedIds(x, id, out));
  }
  return out;
}

describe('fog of war', () => {
  it.concurrent.each([0, 1, 2])('leaks nothing in any phase: batch %i', { timeout: 60_000 }, async (batch) => {
    const phases = new Set<string>();
    let reshuffles = 0;
    let checks = 0;
    for (let n = batch * 100; n < batch * 100 + 100; n++) {
      const rng = rngFrom(n);
      let nowMs = 0;
      let s = startMatch({ seed: n, seats: 4 });
      const check = () => {
        phases.add(s.phase);
        for (const { seatId } of s.seats) {
          const text = JSON.stringify(projectForSeat(s, seatId, nowMs));
          const allowed = allowedIds(s, seatId, nowMs);
          const leaked = exposedIds(JSON.parse(text)).filter((id) => !allowed.has(id));
          if (leaked.length > 0) throw new Error(`match ${n} seq ${s.seq} ${seatId}: leaked ${leaked}`);
          if (s.phase !== 'SHOWDOWN' && text.includes(seedHex(n))) throw new Error('seed leaked');
          if (s.deck.some((c) => text.includes(c.id))) throw new Error('deck order leaked');
          checks++;
        }
      };
      check();
      while (s.phase !== 'SHOWDOWN') {
        nowMs += Math.floor(rng() * 3000);
        const expired = nowMs >= s.deadlineMs!;
        if (WAITS.includes(s.phase)) nowMs = s.deadlineMs!;
        const r = apply(s, expired ? TIMEOUT : randomMove(s, rng, { cambioFrom: 40, snapChance: 0.15 }), nowMs);
        if (!r.ok) throw new Error(`match ${n}: ${r.reason}`);
        s = r.nextState;
        check();
      }
      reshuffles += s.shuffleCount - 1;
    }
    expect([...phases].sort()).toEqual(['ABILITY', 'DECIDE', 'DRAW', 'GIVE', 'INIT_PEEK', 'LAST_SNAP', 'SHOWDOWN']);
    expect(reshuffles).toBeGreaterThan(0);
    expect(checks).toBeGreaterThan(10_000);
  });

  it.each([['7C', 'PEEK_OPP'], ['KC', 'BLACK_KING_PEEK']])(
    'keeps a card hidden from its owner while someone else looks at it: %s', (power) => {
      const s = after(power);
      // The owner looked at it earlier, so has it memorised. That must not turn it face up again.
      slot(s, 's1', 2)!.knownBy.push('s1');
      const r = run(s, 's0', use('s1', 2));
      expect(cardIn(projectForSeat(r.nextState, 's0', NOW), 's1', 2)).toMatchObject({ faceUp: true, card: face('3D') });
      for (const other of ['s1', 's2']) {
        const seen = cardIn(projectForSeat(r.nextState, other, NOW), 's1', 2);
        expect(seen.faceUp).toBe(false);
        expect(seen).not.toHaveProperty('card');
        const events = eventsForSeat(r.events, other);
        expect(events).toHaveLength(1);
        expect(JSON.stringify(events)).not.toContain('rank');
      }
    },
  );

  it('views are blind to hidden values', () => {
    const s = script(rig({ hands: HANDS }), ['s0', draw]);
    const swapped = structuredClone(s);
    const [a, b] = [slot(swapped, 's1', 0)!, slot(swapped, 's0', 3)!];
    [a.rank, a.suit, b.rank, b.suit] = [b.rank, b.suit, a.rank, a.suit];
    const [c, d] = [swapped.drawn!.card, swapped.deck[0]!];
    [c.rank, c.suit, d.rank, d.suit] = [d.rank, d.suit, c.rank, c.suit];
    for (const viewer of ['s1', 's2']) {
      expect(JSON.stringify(projectForSeat(swapped, viewer, NOW)))
        .toBe(JSON.stringify(projectForSeat(s, viewer, NOW)));
    }
  });

  it('shows a drawn deck card only to the player who drew it', () => {
    const s = script(rig({ hands: HANDS, deck: ['5C'] }), ['s0', draw]);
    expect(projectForSeat(s, 's0', NOW).drawn!.card).toEqual(face('5C'));
    expect(projectForSeat(s, 's1', NOW).drawn).toEqual({ seatId: 's0', source: 'DECK', cardId: s.drawn!.card.id });
    const open = script(rig({ hands: HANDS, discard: ['9C'] }), ['s0', { type: 'DRAW_DISCARD' }]);
    expect(projectForSeat(open, 's1', NOW).drawn!.card).toEqual(face('9C'));
  });

  it('hides an expired peek', () => {
    const s = run(after('7C'), 's0', use('s1', 2)).nextState;
    expect(cardIn(projectForSeat(s, 's0', NOW + 4999), 's1', 2)).toMatchObject({ faceUp: true, card: face('3D') });
    const hidden = cardIn(projectForSeat(s, 's0', NOW + 5000), 's1', 2);
    expect(hidden).toEqual({
      slotIndex: 2, cardId: slot(s, 's1', 2)!.id, faceUp: false, knownByViewer: true,
    });
    expect(cardIn(projectForSeat(s, 's1', NOW), 's1', 2)).toMatchObject({ faceUp: false, knownByViewer: false });
  });

  it('knownByViewer follows a swapped card', () => {
    const s = script(
      rig({ hands: HANDS, deck: ['JC', '7C'] }),
      ['s0', draw], ['s0', play], ['s0', use('s1', 2)], ['s0', { type: 'DECLINE_ABILITY' }],
      ['s1', draw], ['s1', play], ['s1', use('s2', 0, 2)],
    );
    const view = projectForSeat(s, 's0', NOW);
    expect(label(slot(s, 's2', 0))).toBe('3D');
    expect(cardIn(view, 's2', 0)).toMatchObject({ knownByViewer: true, faceUp: false });
    expect(cardIn(view, 's1', 2).knownByViewer).toBe(false);
  });

  it('forgets cards on a reshuffle', () => {
    const s = rig({ hands: HANDS, discard: ['9C'] });
    for (const c of s.deck) c.knownBy = ['s0', 's1'];
    s.discard = [...s.deck, ...s.discard];
    s.deck = [];
    const next = script(s, ['s0', draw], ['s0', { type: 'SWAP_DRAWN_WITH_SLOT', slotIndex: 0 }]);
    expect(cardIn(projectForSeat(next, 's1', NOW), 's0', 0).knownByViewer).toBe(false);
  });

  it('reveals all at showdown', () => {
    const last = script(rig({ hands: HANDS.slice(0, 2) }), ['s0', { type: 'CALL_CAMBIO' }], ['s1', draw], ['s1', toss]);
    expect(projectForSeat(last, 's1', NOW).seats[0]!.slots.map((c) => label(c!.card))).toEqual(['-', '-', '-', '-']);
    const end = run(last, null, { type: 'TIMEOUT' }, last.deadlineMs!).nextState;
    const view = projectForSeat(end, 's1', NOW);
    expect(view.seats[0]!.slots.map((c) => label(c!.card))).toEqual(HANDS[0]);
    expect(view.seed).toBe(SEED);
    expect(hashSeed(view.seed!)).toBe(view.seedHash);
    expect(projectForSeat(rig({ hands: HANDS }), 's1', NOW)).not.toHaveProperty('seed');
  });
});

describe('events', () => {
  const visible = (r: Accepted, seatId: string) => eventsForSeat(r.events, seatId);

  it('private events reach only their viewer', () => {
    const r = run(after('7C'), 's0', use('s1', 2));
    expect(visible(r, 's0')).toHaveLength(2);
    for (const other of ['s1', 's2']) {
      expect(visible(r, other)).toHaveLength(1);
      expect(JSON.stringify(visible(r, other))).not.toContain('rank');
    }
  });

  it('keeps peeks private from a seat named like a broadcast', () => {
    const events = [{ audience: 'all', peek: { seatId: 'all', slotIndex: 2, card: face('5C'), durationMs: 1 } }];
    expect(eventsForSeat(events, 's1')).toEqual([]);
    expect(eventsForSeat(events, 'all')).toEqual(events);
  });

  it('public entries name only visible cards', () => {
    for (let n = 0; n < 40; n++) {
      const rng = rngFrom(n);
      let s = startMatch({ seed: n, seats: 4 });
      while (s.phase !== 'SHOWDOWN') {
        const nowMs = WAITS.includes(s.phase) ? s.deadlineMs! : 10_000;
        const r = apply(s, randomMove(s, rng, { cambioFrom: 20, snapChance: 0.15 }), nowMs);
        if (!r.ok) throw new Error(r.reason);
        const faceUp = [...r.nextState.discard, ...(r.nextState.drawn?.source === 'DISCARD' ? [r.nextState.drawn.card] : [])];
        for (const e of r.events) {
          if ('entry' in e && e.entry.card) expect(faceUp.map(label)).toContain(label(e.entry.card));
        }
        s = r.nextState;
      }
    }
  });
});

describe('view contents', () => {
  it('ability targets go to every seat', () => {
    const s = after('JC');
    for (const { seatId } of s.seats) {
      const { ability } = projectForSeat(s, seatId, NOW);
      expect(ability).toMatchObject({
        actorSeatId: 's0', ability: 'BLIND_SWAP', validTargets: validTargets(s),
        validOwnSlots: [0, 1, 2, 3], expiresAtMs: NOW + 15_000,
      });
      expect(ability!.promptText.length).toBeGreaterThan(0);
    }
  });

  it('hides ability targeting while a give is pending', () => {
    const s = script(rig({ hands: [['2H', '3H'], ['9D', '3D']], deck: ['9C'] }), ['s0', draw], ['s0', play]);
    const paused = run(s, 's0', {
      type: 'SNAP_ATTEMPT', targetSeatId: 's1', targetSlotIndex: 0,
      targetCardId: slot(s, 's1', 0)!.id, discardSeq: s.snapWindow!.discardSeq,
    }).nextState;
    expect(projectForSeat(paused, 's1', NOW)).toMatchObject({
      ability: null, give: { fromSeatId: 's0', to: { seatId: 's1', slotIndex: 0 } },
      snap: { open: false },
    });
  });

  it('refuses a viewer who is not seated', () => {
    expect(() => projectForSeat(rig({ hands: HANDS }), 'ghost', NOW)).toThrow();
  });

  it('views satisfy the wire schema', () => {
    for (let n = 0; n < 10; n++) {
      const rng = rngFrom(n);
      let s = startMatch({ seed: n, seats: 3 });
      for (;;) {
        for (const { seatId } of s.seats) {
          const view = projectForSeat(s, seatId, 10_000);
          S2CSchema.parse(JSON.parse(JSON.stringify({ type: 'STATE_PATCH', seq: s.seq, view, events: [] })));
        }
        if (s.phase === 'SHOWDOWN') break;
        const nowMs = WAITS.includes(s.phase) ? s.deadlineMs! : 10_000;
        const r = apply(s, randomMove(s, rng, { cambioFrom: 10, snapChance: 0.1 }), nowMs);
        if (!r.ok) throw new Error(r.reason);
        s = r.nextState;
      }
      expect(seatOf(s, 's0')).toBeDefined();
    }
  });
});
