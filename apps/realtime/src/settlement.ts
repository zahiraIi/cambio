import type { MatchResult } from '@cambio/engine';
import type { RoomRecord } from './record.ts';
import { DELAYS } from './schedule.ts';

const DELIVERY_TIMEOUT_MS = 10_000;

/** What the accounts service is told about a finished match. `matchId` makes it idempotent. */
export interface MatchReport {
  matchId: string;
  roomCode: string;
  mode: 'ranked' | 'casual' | 'solo_bot';
  reason: MatchResult['reason'];
  seed: string;
  seedHash: string;
  totalTurns: number;
  finishedAt: string;
  participants: Array<{
    seatIndex: number;
    /** Null for bots. */
    userId: string | null;
    isGuest: boolean;
    isBot: boolean;
    displayName: string;
    finalScore: number;
    placement: number;
    calledCambio: boolean;
  }>;
}

export function buildReport(record: RoomRecord): MatchReport {
  const { state, players, roomCode, finishedAtMs } = record;
  const { reason, scores, winners } = state.result!;
  const beats = (a: string, b: string) => (winners.includes(a)
    ? !winners.includes(b)
    : !winners.includes(b) && scores[a]! < scores[b]!);
  return {
    matchId: state.matchId,
    roomCode,
    mode: modeOf(record),
    reason,
    seed: state.seed!,
    seedHash: state.seedHash!,
    totalTurns: state.turnCount,
    finishedAt: new Date(finishedAtMs!).toISOString(),
    participants: state.seats.map(({ seatId, seatIndex, isBot, displayName }) => ({
      seatIndex,
      userId: players[seatId]?.userId ?? null,
      isGuest: players[seatId]?.isGuest ?? false,
      isBot,
      displayName,
      finalScore: scores[seatId]!,
      placement: 1 + state.seats.filter((other) => beats(other.seatId, seatId)).length,
      calledCambio: state.cambio?.callerSeatId === seatId,
    })),
  };
}

function modeOf({ state, players }: RoomRecord): MatchReport['mode'] {
  const humans = Object.values(players);
  if (humans.length === state.seats.length) {
    return humans.some((player) => player.isGuest) ? 'casual' : 'ranked';
  }
  return humans.length === 1 ? 'solo_bot' : 'casual';
}

/** Hex HMAC-SHA256. */
export async function sign(body: string, secret: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(body));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Posts a report. False means try again later, whatever the reason. */
export async function deliver(
  body: string, url: string, secret: string, fetcher: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const response = await fetcher(new URL('/api/matches/complete', url).href, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Cambio-Signature': await sign(body, secret) },
      body,
      // Following one would turn the POST into a GET and lose the result.
      redirect: 'manual',
      signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
    });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}

/** How long to wait after a number of failed attempts. */
export const retryDelay = (attempts: number): number =>
  Math.min(DELAYS.retryMinMs * 2 ** (attempts - 1), DELAYS.retryMaxMs);
