import type { MatchResult, Seat } from '@cambio/engine';
import { describe, expect, it } from 'vitest';
import { newRecord, type RoomRecord } from '../src/record.ts';
import { buildReport, deliver, retryDelay, sign } from '../src/settlement.ts';

function finished(o: {
  scores: number[]; winners: number[]; caller?: number; bots?: number[]; guests?: number[]; reason?: MatchResult['reason'];
}): RoomRecord {
  const record = newRecord('ABCDEF', {}, 0);
  const id = (i: number) => `seat-${i}`;
  record.state.seats = o.scores.map((_, i): Seat => ({
    seatId: id(i), seatIndex: i, displayName: `P${i}`, cosmetics: null, slots: [],
    isBot: o.bots?.includes(i) ?? false, difficulty: null,
  }));
  o.scores.forEach((_, i) => {
    if (o.bots?.includes(i)) return;
    record.players[id(i)] = {
      userId: `user-${i}`, displayName: `P${i}`, isGuest: o.guests?.includes(i) ?? false,
      cosmetics: { avatarConfig: { bg: '', shape: '', eyes: '', accessory: '', accent: '' }, deckFaceTheme: '', cardBackTheme: '' },
    };
  });
  Object.assign(record.state, { phase: 'SHOWDOWN', seed: 'ab', seedHash: 'cd', turnCount: 12 });
  if (o.caller !== undefined) record.state.cambio = { callerSeatId: id(o.caller), turnsLeft: 0 };
  record.state.result = {
    reason: o.reason ?? 'CAMBIO',
    scores: Object.fromEntries(o.scores.map((score, i) => [id(i), score])),
    winners: o.winners.map(id),
  };
  record.finishedAtMs = Date.UTC(2026, 11, 21);
  return record;
}
const placements = (o: Parameters<typeof finished>[0]) => buildReport(finished(o)).participants.map((p) => p.placement);

describe('buildReport', () => {
  it('places players', () => {
    expect(placements({ scores: [3, 5, 5, 9], winners: [0] })).toEqual([1, 2, 2, 4]);
    expect(placements({ scores: [4, 4, 9], winners: [0, 1] })).toEqual([1, 1, 3]);
    expect(placements({ scores: [5, 5], winners: [1], caller: 0 })).toEqual([2, 1]);
    expect(placements({ scores: [0, -2, 7], winners: [0], reason: 'HAND_CLEARED' })).toEqual([1, 2, 3]);
  });

  it('labels the mode', () => {
    const mode = (o: object) => buildReport(finished({ scores: [1, 2, 3], winners: [0], ...o })).mode;
    expect(mode({})).toBe('ranked');
    expect(mode({ guests: [1] })).toBe('casual');
    expect(mode({ bots: [2] })).toBe('casual');
    expect(mode({ bots: [1, 2] })).toBe('solo_bot');
  });

  it('describes the match', () => {
    const record = finished({ scores: [3, 5], winners: [0], caller: 0, bots: [1] });
    expect(buildReport(record)).toEqual({
      matchId: record.state.matchId, roomCode: 'ABCDEF', mode: 'solo_bot', reason: 'CAMBIO',
      seed: 'ab', seedHash: 'cd', totalTurns: 12, finishedAt: '2026-12-21T00:00:00.000Z',
      participants: [
        { seatIndex: 0, userId: 'user-0', isGuest: false, isBot: false, displayName: 'P0', finalScore: 3, placement: 1, calledCambio: true },
        { seatIndex: 1, userId: null, isGuest: false, isBot: true, displayName: 'P1', finalScore: 5, placement: 2, calledCambio: false },
      ],
    });
  });
});

describe('delivery', () => {
  it('signs the raw body', async () => {
    // RFC 4231, test case 2.
    expect(await sign('what do ya want for nothing?', 'Jefe'))
      .toBe('5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843');
  });

  it('posts to the accounts service', async () => {
    const calls: Request[] = [];
    const fetcher = (async (input: RequestInfo, init?: RequestInit) => {
      calls.push(new Request(input, init));
      return new Response(null, { status: 204 });
    }) as typeof fetch;
    expect(await deliver('{"a":1}', 'https://accounts.example/', 'Jefe', fetcher)).toBe(true);
    expect(calls[0]!.url).toBe('https://accounts.example/api/matches/complete');
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.headers.get('X-Cambio-Signature')).toBe(await sign('{"a":1}', 'Jefe'));
    expect(await calls[0]!.text()).toBe('{"a":1}');
  });

  it('reports failure without throwing', async () => {
    const status = (code: number) => (async () => new Response(null, { status: code })) as unknown as typeof fetch;
    expect(await deliver('', 'https://a.example', 's', status(500))).toBe(false);
    expect(await deliver('', 'https://a.example', 's', status(401))).toBe(false);
    const broken = (async () => { throw new Error('offline'); }) as unknown as typeof fetch;
    expect(await deliver('', 'https://a.example', 's', broken)).toBe(false);
  });

  it('does not mistake a redirect for delivery', async () => {
    const loginPage = (async (_url: string, init?: RequestInit) => (init?.redirect === 'manual'
      ? new Response(null, { status: 302, headers: { Location: '/login' } })
      : new Response('Please log in'))) as unknown as typeof fetch;
    expect(await deliver('', 'https://a.example', 's', loginPage)).toBe(false);
  });

  it('backs off', () => {
    expect([1, 2, 3, 11, 12, 100].map(retryDelay)).toEqual([2000, 4000, 8000, 2_048_000, 3_600_000, 3_600_000]);
  });
});
