import { sql } from 'drizzle-orm';
import { boolean, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import type { AvatarConfig, ProfilePatch } from '../cosmetics.ts';

const time = (name: string) => timestamp(name, { withTimezone: true });
const created = () => time('created_at').notNull().defaultNow();
const updated = () => time('updated_at').notNull().defaultNow().$onUpdate(() => new Date());

// The next four belong to Better Auth, which decides their columns.
export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  isAnonymous: boolean('is_anonymous').default(false),
  createdAt: created(),
  updatedAt: updated(),
});
const owner = () => text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' });

export const session = pgTable('session', {
  id: text('id').primaryKey(),
  userId: owner(),
  token: text('token').notNull().unique(),
  expiresAt: time('expires_at').notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [index('session_user').on(t.userId)]);

export const account = pgTable('account', {
  id: text('id').primaryKey(),
  userId: owner(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: time('access_token_expires_at'),
  refreshTokenExpiresAt: time('refresh_token_expires_at'),
  scope: text('scope'),
  password: text('password'),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [index('account_user').on(t.userId)]);

export const verification = pgTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: time('expires_at').notNull(),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [index('verification_identifier').on(t.identifier)]);

export const playerProfiles = pgTable('player_profiles', {
  userId: owner().primaryKey(),
  username: text('username').notNull(),
  /** False while the name is one we made up, or their first name from Google. */
  hasPickedName: boolean('has_picked_name').notNull().default(false),
  avatarConfig: jsonb('avatar_config').$type<AvatarConfig>().notNull(),
  cardBackTheme: text('card_back_theme').$type<NonNullable<ProfilePatch['cardBackTheme']>>().notNull().default('red'),
  feltTheme: text('felt_theme').$type<NonNullable<ProfilePatch['feltTheme']>>().notNull().default('green'),
  updatedAt: updated(),
}, (t) => [uniqueIndex('profile_username').on(sql`lower(${t.username})`)]);

/** Where a guest's games went. A result can arrive after its guest has upgraded. */
export const linkedGuests = pgTable('linked_guests', { guestId: text('guest_id').primaryKey(), userId: owner() });

export const completedMatches = pgTable('completed_matches', {
  /** Chosen by the game server, so saving the same result twice changes nothing. */
  matchId: text('match_id').primaryKey(),
  roomCode: text('room_code').notNull(),
  mode: text('mode').$type<'ranked' | 'casual' | 'solo_bot'>().notNull(),
  reason: text('reason').notNull(),
  seed: text('seed').notNull(),
  seedHash: text('seed_hash').notNull(),
  totalTurns: integer('total_turns').notNull(),
  finishedAt: time('finished_at').notNull(),
});

export const matchParticipants = pgTable('match_participants', {
  matchId: text('match_id').notNull().references(() => completedMatches.matchId, { onDelete: 'cascade' }),
  seatIndex: integer('seat_index').notNull(),
  /** Null for bots and deleted accounts. */
  userId: text('user_id').references(() => user.id, { onDelete: 'set null' }),
  displayName: text('display_name').notNull(),
  isBot: boolean('is_bot').notNull(),
  finalScore: integer('final_score').notNull(),
  placement: integer('placement').notNull(),
  calledCambio: boolean('called_cambio').notNull(),
}, (t) => [
  primaryKey({ columns: [t.matchId, t.seatIndex] }),
  index('participant_user').on(t.userId),
]);
