import { cardValue } from '@cambio/engine';
import { describe, expect, it } from 'vitest';
import { VALUES } from '../src/game/RulesSheet.tsx';

describe('rules sheet', () => {
  it.each(VALUES.flatMap(([, points, ...cards]) => cards.map((card) => [card, points] as const)))(
    'gives the value the game uses for %o', (card, points) => {
      expect(cardValue(card, { jokers: true, blackKingValue: 10 })).toBe(points);
    });
});
