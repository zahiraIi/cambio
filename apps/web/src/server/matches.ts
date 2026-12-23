import { createHmac, timingSafeEqual } from 'node:crypto';
import { inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from './db.ts';
import { completedMatches, linkedGuests, matchParticipants, user } from './schema.ts';

const MAX_BODY = 64_000;

/** Written by `buildReport` in `apps/realtime/src/settlement.ts`. */
const reportSchema = z.object({
  matchId: z.string().min(1).max(128),
  roomCode: z.string().max(16),
  mode: z.enum(['ranked', 'casual', 'solo_bot']),
  reason: z.string().max(32),
  seed: z.string().max(256),
  seedHash: z.string().max(256),
  totalTurns: z.int(),
  finishedAt: z.iso.datetime().transform((text) => new Date(text)),
  participants: z.array(z.object({
    seatIndex: z.int(),
    userId: z.string().max(128).nullable(),
    isBot: z.boolean(),
    displayName: z.string().max(64),
    finalScore: z.int(),
    placement: z.int().min(1),
    calledCambio: z.boolean(),
  })).min(1).max(6),
});
type Report = z.infer<typeof reportSchema>;

function isSigned(body: string, signature: string, secret: string): boolean {
  const expected = createHmac('sha256', secret).update(body).digest();
  const given = Buffer.from(signature, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Takes a finished match from the game server, which retries until it gets a 2xx. */
export async function receiveMatch(request: Request, db: Db, secret: string): Promise<Response> {
  const body = await request.text();
  if (body.length > MAX_BODY) return new Response('Too large', { status: 413 });
  if (!isSigned(body, request.headers.get('X-Cambio-Signature') ?? '', secret)) {
    return new Response('Bad signature', { status: 401 });
  }
  let report: Report;
  try {
    report = reportSchema.parse(JSON.parse(body));
  } catch {
    return new Response('Not a match report', { status: 400 });
  }
  await saveMatch(db, report);
  return new Response(null, { status: 204 });
}

async function saveMatch(db: Db, { participants, ...match }: Report): Promise<void> {
  const ids = participants.flatMap(({ userId }) => userId ?? []);
  const [current, moved] = await Promise.all([
    db.select({ id: user.id }).from(user).where(inArray(user.id, ids)),
    db.select().from(linkedGuests).where(inArray(linkedGuests.guestId, ids)),
  ]);
  const owners = new Map([
    ...current.map(({ id }) => [id, id] as const), ...moved.map(({ guestId, userId }) => [guestId, userId] as const),
  ]);
  const seats = participants.map((seat) => ({ ...seat, matchId: match.matchId, userId: owners.get(seat.userId ?? '') ?? null }));
  // If an account goes away in between, this fails as a whole and the game server sends the result again.
  await db.atomic((tx) => [
    tx.insert(completedMatches).values(match).onConflictDoNothing(),
    tx.insert(matchParticipants).values(seats).onConflictDoNothing(),
  ]);
}
