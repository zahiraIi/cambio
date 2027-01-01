import { and, asc, count, eq, gte, lte, notExists, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { AvatarConfig } from '../cosmetics.ts';
import type { Db } from './db.ts';
import { completedMatches, matchParticipants, playerProfiles, user } from './schema.ts';

export const TOP = 50;
const KEEP_MS = 30_000;

export interface Standing { rank: number; username: string; avatarConfig: AvatarConfig; wins: number; games: number; isMe: boolean }

export const monthStart = (now = new Date()): Date => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth()));

/** The players with the most wins since a moment, or ever. The viewer comes last if they are below the top. */
export async function getStandings(db: Db, since: Date | null, viewerId: string | null): Promise<Standing[]> {
  const other = alias(matchParticipants, 'other');
  const wins = sql<number>`count(*) filter (where ${matchParticipants.placement} = 1)`;
  const ranked = db.select({
    userId: matchParticipants.userId,
    wins: wins.mapWith(Number).as('wins'),
    games: count().as('games'),
    rank: sql<number>`rank() over (order by ${wins} desc, count(*))`.mapWith(Number).as('rank'),
  }).from(matchParticipants)
    .innerJoin(completedMatches, eq(completedMatches.matchId, matchParticipants.matchId))
    .innerJoin(user, eq(user.id, matchParticipants.userId))
    .innerJoin(playerProfiles, eq(playerProfiles.userId, matchParticipants.userId))
    .where(and(
      // Only games between people.
      notExists(db.select({ one: sql`1` }).from(other).where(and(eq(other.matchId, matchParticipants.matchId), eq(other.isBot, true)))),
      sql`${user.isAnonymous} is not true`,
      // Until then it may be their own first name, from Google.
      eq(playerProfiles.hasPickedName, true),
      since ? gte(completedMatches.finishedAt, since) : undefined,
    ))
    .groupBy(matchParticipants.userId).having(sql`${wins} > 0`).as('ranked');
  const rows = await db.select({
    userId: ranked.userId, rank: ranked.rank, wins: ranked.wins, games: ranked.games,
    username: playerProfiles.username, avatarConfig: playerProfiles.avatarConfig,
  }).from(ranked).innerJoin(playerProfiles, eq(playerProfiles.userId, ranked.userId))
    .where(or(lte(ranked.rank, TOP), viewerId ? eq(ranked.userId, viewerId) : undefined))
    .orderBy(asc(ranked.rank), asc(playerProfiles.username)).limit(TOP * 2);
  const top = rows.slice(0, TOP);
  const mine = rows.slice(TOP).find(({ userId }) => userId === viewerId);
  return [...top, ...(mine ? [mine] : [])].map(({ userId, ...row }) => ({ ...row, isMe: userId === viewerId }));
}

/** Whether someone has ever finished a game. */
export async function hasPlayed(db: Db, userId: string): Promise<boolean> {
  return (await db.select({ id: matchParticipants.matchId }).from(matchParticipants).where(eq(matchParticipants.userId, userId)).limit(1)).length > 0;
}

const kept = new Map<string, { untilMs: number; standings: Standing[] }>();
/** The same, for visitors who are not signed in. Kept briefly, since anyone may ask as often as they like. */
export async function getPublicStandings(db: Db, since: Date | null): Promise<Standing[]> {
  const key = since?.toISOString() ?? 'ever';
  const found = kept.get(key);
  if (found && Date.now() < found.untilMs) return found.standings;
  const standings = await getStandings(db, since, null);
  kept.set(key, { untilMs: Date.now() + KEEP_MS, standings });
  return standings;
}
