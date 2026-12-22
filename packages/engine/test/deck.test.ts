import { describe, expect, it } from 'vitest';
import { buildDeck, cardValue, createSeed, hashSeed, shuffleCards } from '../src/deck.ts';
import type { CardFace } from '../src/types.ts';

const config = { jokers: true, blackKingValue: 10 };
const seedOf = (n: number) => n.toString(16).padStart(64, '0');
const faceKey = (c: CardFace) => c.rank + c.suit;

describe('deck', () => {
  it('builds 54 or 52 unique faces', () => {
    const full = buildDeck(config);
    expect(full).toHaveLength(54);
    expect(full.filter((c) => c.rank === 'JOKER')).toHaveLength(2);
    const plain = buildDeck({ ...config, jokers: false });
    expect(plain).toHaveLength(52);
    expect(new Set(plain.map(faceKey)).size).toBe(52);
  });

  it('scores cards', () => {
    const v = (rank: CardFace['rank'], suit: CardFace['suit'], c = config) => cardValue({ rank, suit }, c);
    expect(v('K', 'H')).toBe(-1);
    expect(v('K', 'D')).toBe(-1);
    expect(v('JOKER', 'JOKER')).toBe(0);
    expect(v('A', 'S')).toBe(1);
    expect(v('7', 'C')).toBe(7);
    expect(v('10', 'C')).toBe(10);
    expect(v('J', 'H')).toBe(10);
    expect(v('Q', 'S')).toBe(10);
    expect(v('K', 'S')).toBe(10);
    expect(v('K', 'C', { jokers: true, blackKingValue: 13 })).toBe(13);
  });

  it('shuffles deterministically', () => {
    const faces = buildDeck(config);
    const base = shuffleCards(faces, seedOf(1), 0);
    expect(shuffleCards(faces, seedOf(1), 0)).toEqual(base);
    expect(shuffleCards(faces, seedOf(2), 0).map(faceKey)).not.toEqual(base.map(faceKey));
    expect(shuffleCards(faces, seedOf(1), 1).map(faceKey)).not.toEqual(base.map(faceKey));
  });

  it('preserves every face', () => {
    const faces = buildDeck(config);
    const shuffled = shuffleCards(faces, seedOf(3), 0);
    expect(shuffled.map(faceKey).sort()).toEqual(faces.map(faceKey).sort());
  });

  it('gives opaque unique ids', () => {
    const faces = buildDeck(config);
    const first = shuffleCards(faces, seedOf(4), 0);
    const second = shuffleCards(faces, seedOf(4), 1);
    expect(new Set([...first, ...second].map((c) => c.id)).size).toBe(108);
    for (const card of first) {
      expect(card.id).toMatch(/^[0-9a-f]{16}$/);
      expect(card.knownBy).toEqual([]);
    }
  });

  it('commits to the seed bytes', () => {
    expect(hashSeed('00'.repeat(32))).toBe(
      '66687aadf862bd776c8fc18b8e9f8e20089714856ee233b3902a591d0d5f2925',
    );
  });

  it('creates distinct 32-byte seeds', () => {
    expect(createSeed()).toMatch(/^[0-9a-f]{64}$/);
    expect(createSeed()).not.toBe(createSeed());
  });

  it('is unbiased', { timeout: 60_000 }, () => {
    const faces = buildDeck(config);
    const counts = new Array<number>(54).fill(0);
    const runs = 20_000;
    for (let i = 0; i < runs; i++) {
      const at = shuffleCards(faces, seedOf(i), 0).findIndex((c) => c.rank === 'A' && c.suit === 'S');
      counts[at]!++;
    }
    const mean = runs / 54;
    for (const count of counts) expect(Math.abs(count - mean)).toBeLessThan(mean * 0.25);
  });
});
