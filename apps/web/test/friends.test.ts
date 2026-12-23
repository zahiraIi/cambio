import type { SeatView } from '@cambio/engine';
import { describe, expect, it } from 'vitest';
import { hostOf } from '../src/game/rules.ts';
import { tableCode, tablePath } from '../src/table-code.ts';

describe('table codes', () => {
  it.each([
    ['K7QM2X'], ['k7qm2x'], [' k7q m2x '], ['K7Q-M2X'],
    ['https://cambio.example/t/K7QM2X'], ['cambio.example/t/k7qm2x?utm=1'],
  ])('reads %s', (text) => expect(tableCode(text)).toBe('K7QM2X'));

  it.each([[''], ['K7QM2'], ['K7QM2XX'], ['//evil.example'], ['K7QM2X/../..'], [undefined]])(
    'refuses %s', (text) => expect(tableCode(text)).toBeNull());

  it('only ever leads to a table or the front page', () => {
    expect(tablePath('k7qm2x')).toBe('/t/K7QM2X');
    for (const bad of ['//evil.example', 'https://evil.example', undefined]) expect(tablePath(bad)).toBe('/');
  });
});

describe('host', () => {
  const view = { seats: [{ seatId: 'a' }, { seatId: 'b' }, { seatId: 'c' }] } as SeatView;
  it('is the first player who is connected', () => {
    expect(hostOf(view, [])).toBe('a');
    expect(hostOf(view, ['a'])).toBe('b');
    expect(hostOf(view, ['b'])).toBe('a');
  });
});
