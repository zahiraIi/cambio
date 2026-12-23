import { and, asc, count, desc, eq, inArray, min, notExists, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { profilePatch, type ProfilePatch, randomAvatar } from '../cosmetics.ts';
import type { Db } from './db.ts';
import { completedMatches, linkedGuests, matchParticipants, playerProfiles } from './schema.ts';

export type Profile = typeof playerProfiles.$inferSelect;
export class NameTakenError extends Error {}

const RECENT_GAMES = 10;
const DAY_MS = 86_400_000;

export interface Stats {
  games: number;
  wins: number;
  bestScore: number | null;
  streak: number;
  recent: Array<{
    matchId: string;
    finishedAt: string;
    placement: number;
    players: Array<{ seatIndex: number; name: string; score: number; isMe: boolean; isBot: boolean }>;
  }>;
}

const findProfile = async (db: Db, userId: string): Promise<Profile | undefined> =>
  (await db.select().from(playerProfiles).where(eq(playerProfiles.userId, userId)))[0];

export async function getOrCreateProfile(
  db: Db, { id: userId, name, isAnonymous }: { id: string; name: string; isAnonymous?: boolean | null },
): Promise<Profile> {
  const wanted = profilePatch.shape.username.safeParse(name.slice(0, 15)).data ?? 'Player';
  for (let attempt = 0; attempt < 20; attempt++) {
    const found = await findProfile(db, userId);
    if (found) return found;
    const username = attempt === 0 && !isAnonymous ? wanted : `${wanted} ${1000 + Math.floor(Math.random() * 9000)}`;
    // Does nothing if the name is taken, or if another request has just made this profile.
    await db.insert(playerProfiles).values({ userId, username, avatarConfig: randomAvatar() }).onConflictDoNothing();
  }
  throw new Error('could not find a free name');
}

export async function updateProfile(db: Db, userId: string, patch: ProfilePatch): Promise<Profile> {
  try {
    const [saved] = await db.update(playerProfiles).set({ ...patch, ...(patch.username && { hasPickedName: true }), updatedAt: new Date() })
      .where(eq(playerProfiles.userId, userId)).returning();
    if (!saved) throw new Error('no such profile');
    return saved;
  } catch (error) {
    if (((error as Error).cause as { code?: string } | undefined)?.code === '23505') throw new NameTakenError();
    throw error;
  }
}

/** Gives a guest's games to the account they signed in to, and their name and look if it is new. */
export async function moveGuest(db: Db, guestId: string, userId: string): Promise<void> {
  if (guestId === userId) return;
  const own = alias(playerProfiles, 'own');
  await db.atomic((tx) => [
    tx.insert(linkedGuests).values({ guestId, userId }).onConflictDoNothing(),
    tx.update(matchParticipants).set({ userId }).where(eq(matchParticipants.userId, guestId)),
    tx.update(playerProfiles).set({ userId }).where(and(
      eq(playerProfiles.userId, guestId), notExists(tx.select().from(own).where(eq(own.userId, userId))),
    )),
  ]);
}

export async function getStats(db: Db, userId: string, timeZone: string, now = new Date()): Promise<Stats> {
  const isMine = eq(matchParticipants.userId, userId);
  const joined = eq(completedMatches.matchId, matchParticipants.matchId);
  const [totals] = await db.select({
    games: count(),
    wins: sql<number>`count(*) filter (where ${matchParticipants.placement} = 1)`.mapWith(Number),
    bestScore: min(matchParticipants.finalScore),
  }).from(matchParticipants).where(isMine);
  const days = await db.select({
    day: sql<string>`distinct (${completedMatches.finishedAt} at time zone ${timeZone})::date::text`,
  }).from(matchParticipants).innerJoin(completedMatches, joined).where(isMine).orderBy(sql`1 desc`);
  const recent = await db.select({
    matchId: completedMatches.matchId, finishedAt: completedMatches.finishedAt, placement: matchParticipants.placement,
  }).from(matchParticipants).innerJoin(completedMatches, joined).where(isMine)
    .orderBy(desc(completedMatches.finishedAt)).limit(RECENT_GAMES);
  const seats = await db.select().from(matchParticipants)
    .where(inArray(matchParticipants.matchId, recent.map((game) => game.matchId)))
    .orderBy(asc(matchParticipants.placement), asc(matchParticipants.seatIndex));
  return {
    ...totals!,
    // 'en-CA' writes dates the way Postgres does.
    streak: streakOf(days.map(({ day }) => day), new Intl.DateTimeFormat('en-CA', { timeZone }).format(now)),
    recent: recent.map(({ matchId, finishedAt, placement }) => ({
      matchId,
      finishedAt: finishedAt.toISOString(),
      placement,
      players: seats.filter((seat) => seat.matchId === matchId).map((seat) => ({
        seatIndex: seat.seatIndex, name: seat.displayName, score: seat.finalScore, isMe: seat.userId === userId, isBot: seat.isBot,
      })),
    })),
  };
}

/** Days are `YYYY-MM-DD`, newest first. Today may still be missing: there is time left to play. */
export function streakOf(days: string[], today: string): number {
  const numbers = days.map((day) => Date.parse(day) / DAY_MS);
  const newest = numbers[0];
  if (newest === undefined || Date.parse(today) / DAY_MS - newest > 1) return 0;
  const end = numbers.findIndex((day, i) => day !== newest - i);
  return end === -1 ? numbers.length : end;
}
