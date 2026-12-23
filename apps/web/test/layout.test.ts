import { describe, expect, it } from 'vitest';
import { armOrigin, armTurn, CARD, type Layout, type Place, project, SHORT, slotPlace, TALL, WIDE } from '../src/game/layout.ts';

const box = (p: Place) => ({
  left: p.x - CARD.width * p.scale / 2, right: p.x + CARD.width * p.scale / 2,
  top: p.y - CARD.height * p.scale / 2, bottom: p.y + CARD.height * p.scale / 2,
});
const overlaps = (a: Place, b: Place) => {
  const [p, q] = [box(a), box(b)];
  return p.left < q.right - 0.01 && q.left < p.right - 0.01 && p.top < q.bottom - 0.01 && q.top < p.bottom - 0.01;
};
const flat = (at: { x: number; y: number }): Place => ({ ...at, z: 0, turn: 0, scale: 1, tilt: 0 });

describe.each<[string, Layout]>([['wide', WIDE], ['tall', TALL], ['short', SHORT]])('%s table', (_name, layout) => {
  it.each([2, 3, 4, 5, 6])('keeps every card apart and on stage with %i players', (seats) => {
    const places: Place[] = [flat(layout.deck), flat(layout.discard)];
    for (let order = 0; order < seats; order++) {
      for (let slot = 0; slot < 6; slot++) places.push(slotPlace(layout, order, seats, slot, 6));
    }
    places.forEach((a, i) => places.slice(i + 1).forEach((b) => expect(overlaps(a, b), JSON.stringify([a, b])).toBe(false)));
    for (const place of places) {
      const at = project(layout, place);
      expect(at.x).toBeGreaterThan(20);
      expect(at.x).toBeLessThan(layout.width - 20);
      expect(at.y).toBeGreaterThan(20);
      expect(at.y).toBeLessThan(layout.height - 20);
    }
  });

  it.each([2, 3, 4, 5, 6])('never spins an arm on its way from a card to the pile with %i players', (seats) => {
    for (let order = 0; order < seats; order++) {
      const origin = armOrigin(layout, order, seats);
      const atPile = armTurn(origin, layout.discard);
      for (let owner = 0; owner < seats; owner++) {
        for (let slot = 0; slot < 8; slot++) {
          const atCard = armTurn(origin, slotPlace(layout, owner, seats, slot, 8));
          expect(Math.abs(atCard - atPile), `seat ${order} takes card ${slot} of seat ${owner}`).toBeLessThan(90);
        }
      }
    }
  });

  it('fits a full hand of eight', () => {
    const hand = Array.from({ length: 8 }, (_, i) => slotPlace(layout, 0, 4, i, 8));
    hand.slice(1).forEach((place, i) => expect(overlaps(hand[i]!, place)).toBe(false));
  });
});

it('draws nearer things larger', () => {
  expect(project(WIDE, { x: 0, y: 200 }).scale).toBeGreaterThan(project(WIDE, { x: 0, y: -200 }).scale);
  expect(project(WIDE, { x: 0, y: 0 })).toEqual({ x: 640, y: 345, scale: 1 });
});

describe('a phone held sideways', () => {
  /** Width in pixels of the viewer's cards and the others', on the given screen. */
  const sizes = (layout: Layout, width: number, height: number, seats: number) => {
    const zoom = Math.min(width / layout.width, height / layout.height);
    return [0, 1].map((order) => CARD.width * slotPlace(layout, order, seats, 0, 4).scale * zoom);
  };
  it.each([2, 4, 6])('shows bigger cards than upright with %i players', (seats) => {
    const upright = sizes(TALL, 390, 610, seats);
    const sideways = sizes(SHORT, 750, 342, seats);
    sideways.forEach((size, i) => expect(size).toBeGreaterThan(upright[i]! * 1.15));
  });
});
