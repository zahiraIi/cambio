import { createHmac } from 'node:crypto';
import { getAuthTables } from 'better-auth/db';
import { eq, getTableColumns, sql } from 'drizzle-orm';
import { decodeJwt, jwtVerify } from 'jose';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Auth, createAuth } from '../src/server/auth.ts';
import { type Db, openNeon } from '../src/server/db.ts';
import { getStandings, hasPlayed, monthStart, TOP } from '../src/server/leaderboard.ts';
import { openLocal } from '../src/server/local-db.ts';
import { receiveMatch } from '../src/server/matches.ts';
import { getOrCreateProfile, getStats, NameTakenError, streakOf, updateProfile } from '../src/server/profiles.ts';
import * as schema from '../src/server/schema.ts';
import { mintToken } from '../src/server/token.ts';

const ORIGIN = 'http://localhost:3000';
const SECRET = 'test-webhook-secret-0123456789abcdef';
let db: Db;
let auth: Auth;

beforeAll(async () => {
  // Set this to an empty Neon branch to test the live driver. Everything in it is deleted.
  const { TEST_DATABASE_URL } = process.env;
  db = TEST_DATABASE_URL ? openNeon(TEST_DATABASE_URL) : await openLocal();
  auth = createAuth(db, {
    baseURL: ORIGIN, secret: 'test-auth-secret-0123456789abcdefgh', google: { clientId: 'client', clientSecret: 'shh' },
  });
});
beforeEach(() => db.execute(sql`truncate "user", "verification", "completed_matches" cascade`));
afterEach(() => vi.unstubAllGlobals());

/** A browser, as far as cookies go. */
class Browser {
  private readonly jar = new Map<string, string>();
  async call(path: string, body?: object): Promise<Response> {
    const response = await auth.handler(new Request(new URL(path, ORIGIN), {
      method: body ? 'POST' : 'GET',
      headers: { ...this.headers(), Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    }));
    for (const cookie of response.headers.getSetCookie()) {
      const [name, value] = cookie.split(';')[0]!.split(/=(.*)/s) as [string, string];
      if (value && !/max-age=0/i.test(cookie)) this.jar.set(name, value);
      else this.jar.delete(name);
    }
    return response;
  }
  headers = () => ({ Cookie: [...this.jar].map(([name, value]) => `${name}=${value}`).join('; ') });
  user = async () => (await auth.api.getSession({ headers: new Headers(this.headers()) }))?.user;
  async playAsGuest() {
    expect((await this.call('/api/auth/sign-in/anonymous', {})).status).toBe(200);
    return (await this.user())!;
  }
  /** Goes through the whole Google flow, with Google itself played by a stub. */
  async useGoogle(id = 'g-1', name = 'Sam Example') {
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const idToken = `${encode({ alg: 'none' })}.${encode({
      sub: id, name, given_name: name.split(' ')[0], email: `${id}@example.com`, email_verified: true, picture: 'https://photos.example/p.jpg',
      iss: 'https://accounts.google.com', aud: 'client', exp: Math.floor(Date.now() / 1000) + 3600,
    })}.x`;
    const realFetch = fetch;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => (
      new URL(input instanceof Request ? input.url : input).host === 'oauth2.googleapis.com'
        ? Response.json({ access_token: 'a', id_token: idToken, token_type: 'Bearer', expires_in: 3600 })
        : realFetch(input, init)));
    const start = await this.call('/api/auth/sign-in/social', { provider: 'google', callbackURL: '/' });
    const { url } = await start.json() as { url: string };
    const state = new URL(url).searchParams.get('state')!;
    const done = await this.call(`/api/auth/callback/google?${new URLSearchParams({ code: 'c', state })}`);
    expect(done.headers.get('Location')).toBe('/');
    return (await this.user())!;
  }
}

type Seat = { userId?: string; score: number; placement: number };
const report = (matchId: string, seats: Seat[], finishedAt = '2026-12-21T12:00:00.000Z') => ({
  matchId, roomCode: 'ABCDEF', mode: 'solo_bot', reason: 'CAMBIO', seed: 'ab', seedHash: 'cd', totalTurns: 12, finishedAt,
  participants: seats.map(({ userId, score, placement }, seatIndex) => ({
    seatIndex, userId: userId ?? null, isGuest: false, isBot: !userId, displayName: userId ? 'Me' : `Bot ${seatIndex}`,
    finalScore: score, placement, calledCambio: seatIndex === 0,
  })),
});
const sign = (body: string) => createHmac('sha256', SECRET).update(body).digest('hex');
const post = (body: string, signature = sign(body)) => receiveMatch(new Request(`${ORIGIN}/api/matches/complete`, {
  method: 'POST', body, headers: { 'X-Cambio-Signature': signature },
}), db, SECRET);
const play = async (...args: Parameters<typeof report>) => expect((await post(JSON.stringify(report(...args)))).status).toBe(204);

describe('sign-in', () => {
  it('has every column Better Auth needs', () => {
    for (const [name, table] of Object.entries(getAuthTables(auth.options))) {
      const columns = getTableColumns(schema[name as 'user']);
      expect(Object.keys(columns)).toEqual(expect.arrayContaining(Object.keys(table.fields)));
    }
  });

  it('lets someone play as a guest', async () => {
    const user = await new Browser().playAsGuest();
    expect(user.isAnonymous).toBe(true);
    expect((await getOrCreateProfile(db, user)).username).toMatch(/^Guest \d{4}$/);
  });

  it('starts a Google player with only their first name, and keeps no photo', async () => {
    const user = await new Browser().useGoogle();
    expect(user.isAnonymous).toBeFalsy();
    expect((await getOrCreateProfile(db, user)).username).toBe('Sam');
    const [saved] = await db.select().from(schema.user);
    expect(saved).toMatchObject({ name: 'Sam', image: null });
  });

  it('gives a second Sam a different name', async () => {
    await getOrCreateProfile(db, await new Browser().useGoogle('g-1'));
    const second = await getOrCreateProfile(db, await new Browser().useGoogle('g-2'));
    expect(second.username).toMatch(/^Sam \d{4}$/);
  });
});

describe('guest upgrade', () => {
  it('takes the games, name and look to a new account', async () => {
    const browser = new Browser();
    const guest = await browser.playAsGuest();
    await getOrCreateProfile(db, guest);
    await updateProfile(db, guest.id, { username: 'Card Shark', feltTheme: 'blue' });
    await play('m1', [{ userId: guest.id, score: 3, placement: 1 }, { score: 9, placement: 2 }]);

    const user = await browser.useGoogle();
    expect(user.id).not.toBe(guest.id);
    expect(await getOrCreateProfile(db, user)).toMatchObject({ username: 'Card Shark', feltTheme: 'blue' });
    expect(await getStats(db, user.id, 'UTC')).toMatchObject({ games: 1, wins: 1, bestScore: 3 });
    expect(await db.select().from(schema.user).where(eq(schema.user.id, guest.id))).toEqual([]);
  });

  it('adds the games to an existing account, which keeps its own name', async () => {
    const first = await new Browser().useGoogle();
    await getOrCreateProfile(db, first);
    await play('m1', [{ userId: first.id, score: 8, placement: 2 }]);
    const browser = new Browser();
    const guest = await browser.playAsGuest();
    await getOrCreateProfile(db, guest);
    await play('m2', [{ userId: guest.id, score: 3, placement: 1 }]);

    const user = await browser.useGoogle();
    expect(user.id).toBe(first.id);
    expect((await getOrCreateProfile(db, user)).username).toBe('Sam');
    expect(await getStats(db, user.id, 'UTC')).toMatchObject({ games: 2, wins: 1, bestScore: 3 });
  });

  it('credits a game that finishes after the upgrade', async () => {
    const browser = new Browser();
    const guest = await browser.playAsGuest();
    const user = await browser.useGoogle();
    await play('late', [{ userId: guest.id, score: 3, placement: 1 }]);
    expect((await getStats(db, user.id, 'UTC')).games).toBe(1);
  });
});

describe('profile', () => {
  it('changes only what was sent', async () => {
    const user = await new Browser().playAsGuest();
    const before = await getOrCreateProfile(db, user);
    const after = await updateProfile(db, user.id, { cardBackTheme: 'blue' });
    expect(after).toEqual({ ...before, cardBackTheme: 'blue', updatedAt: after.updatedAt });
  });

  it('knows whether someone has picked their name', async () => {
    const browser = new Browser();
    const guest = await browser.playAsGuest();
    expect((await getOrCreateProfile(db, guest)).hasPickedName).toBe(false);
    expect((await updateProfile(db, guest.id, { feltTheme: 'blue' })).hasPickedName).toBe(false);
    expect((await updateProfile(db, guest.id, { username: 'Zed' })).hasPickedName).toBe(true);
    // Signing in with Google for the first time keeps the name, so there is nothing more to ask.
    expect((await getOrCreateProfile(db, await browser.useGoogle())).hasPickedName).toBe(true);
    expect((await getOrCreateProfile(db, await new Browser().useGoogle('g-2'))).hasPickedName).toBe(false);
  });

  it('refuses a name someone has, whatever the capitals', async () => {
    const [one, two] = [await new Browser().playAsGuest(), await new Browser().playAsGuest()];
    await getOrCreateProfile(db, one);
    await getOrCreateProfile(db, two);
    await updateProfile(db, one.id, { username: 'Zed' });
    await expect(updateProfile(db, two.id, { username: 'zED' })).rejects.toThrow(NameTakenError);
    await updateProfile(db, one.id, { username: 'ZED' });
  });

  it('counts nothing for a new player', async () => {
    const user = await new Browser().playAsGuest();
    expect(await getStats(db, user.id, 'UTC')).toEqual({ games: 0, wins: 0, bestScore: null, streak: 0, recent: [] });
  });

  it('lists the last 10 games, newest first, with every score in finishing order', async () => {
    const { id: userId } = await new Browser().playAsGuest();
    for (let day = 1; day <= 12; day++) {
      await play(`m${day}`, [{ userId, score: day, placement: 2 }, { score: -1, placement: 1 }], `2026-12-${String(day).padStart(2, '0')}T12:00:00.000Z`);
    }
    const { recent, games } = await getStats(db, userId, 'UTC');
    expect(games).toBe(12);
    expect(recent.map((game) => game.matchId)).toEqual(['m12', 'm11', 'm10', 'm9', 'm8', 'm7', 'm6', 'm5', 'm4', 'm3']);
    expect(recent[0]).toEqual({
      matchId: 'm12', finishedAt: '2026-12-12T12:00:00.000Z', placement: 2,
      players: [
        { seatIndex: 1, name: 'Bot 1', score: -1, isMe: false, isBot: true },
        { seatIndex: 0, name: 'Me', score: 12, isMe: true, isBot: false },
      ],
    });
  });

  it('counts days in the player’s own time zone', async () => {
    const { id: userId } = await new Browser().playAsGuest();
    // Both are Dec 20 in Toronto, but Dec 20 and 21 in UTC.
    await play('a', [{ userId, score: 1, placement: 1 }], '2026-12-20T12:00:00.000Z');
    await play('b', [{ userId, score: 1, placement: 1 }], '2026-12-21T02:00:00.000Z');
    const now = new Date('2026-12-21T15:00:00.000Z');
    expect((await getStats(db, userId, 'UTC', now)).streak).toBe(2);
    expect((await getStats(db, userId, 'America/Toronto', now)).streak).toBe(1);
  });

  it('keeps a streak until a full day is missed', () => {
    expect(streakOf(['2026-12-21', '2026-12-20', '2026-12-18'], '2026-12-21')).toBe(2);
    expect(streakOf(['2026-12-21', '2026-12-20'], '2026-12-22')).toBe(2);
    expect(streakOf(['2026-12-21', '2026-12-20'], '2026-12-23')).toBe(0);
    expect(streakOf(['2027-01-01', '2026-12-31'], '2027-01-01')).toBe(2);
    expect(streakOf([], '2026-12-21')).toBe(0);
  });
});

describe('match results', () => {
  it('saves a result once, however often it is sent', async () => {
    const { id: userId } = await new Browser().playAsGuest();
    await play('m1', [{ userId, score: 3, placement: 1 }]);
    await play('m1', [{ userId, score: 3, placement: 1 }]);
    expect((await getStats(db, userId, 'UTC')).games).toBe(1);
  });

  it('refuses a missing or wrong signature, or a changed body', async () => {
    const body = JSON.stringify(report('m1', [{ score: 1, placement: 1 }]));
    expect((await post(body, '')).status).toBe(401);
    expect((await post(body, 'zz')).status).toBe(401);
    expect((await post(`${body} `, sign(body))).status).toBe(401);
    expect(await db.select().from(schema.completedMatches)).toEqual([]);
  });

  it('refuses a signed body it does not understand', async () => {
    expect((await post('not json')).status).toBe(400);
    expect((await post('{}')).status).toBe(400);
  });

  it('saves all of a result or none of it', async () => {
    const twice = report('m1', [{ score: 1, placement: 1 }]);
    await expect(db.atomic((tx) => [
      tx.insert(schema.completedMatches).values({ ...twice, mode: 'casual', finishedAt: new Date() }),
      tx.insert(schema.matchParticipants).values({ ...twice.participants[0]!, matchId: 'no such match' }),
    ])).rejects.toThrow();
    expect(await db.select().from(schema.completedMatches)).toEqual([]);
  });

  it('accepts a player whose account is gone', async () => {
    await play('m1', [{ userId: 'nobody', score: 3, placement: 1 }]);
    expect((await db.select().from(schema.matchParticipants))[0]!.userId).toBeNull();
  });
});

it('mints a short token the game server accepts', async () => {
  const user = await new Browser().playAsGuest();
  const profile = await getOrCreateProfile(db, user);
  const token = await mintToken(profile, true, SECRET);
  const { payload } = await jwtVerify(token, new TextEncoder().encode(SECRET), { issuer: 'cambio-web', audience: 'cambio-realtime' });
  expect(payload).toMatchObject({ sub: user.id, username: profile.username, isGuest: true, avatarConfig: profile.avatarConfig });
  expect(decodeJwt(token).exp! - decodeJwt(token).iat!).toBe(300);
});

describe('leaderboard', () => {
  const join = async (name: string, isPicked = true) => {
    const user = await new Browser().useGoogle(`g-${name}`, name);
    await getOrCreateProfile(db, user);
    if (isPicked) await updateProfile(db, user.id, { username: name });
    return user.id;
  };
  const human = (userId: string, placement: number) => ({ userId, score: placement, placement });
  const names = async (since: Date | null = null, viewer: string | null = null) =>
    (await getStandings(db, since, viewer)).map(({ rank, username, wins, games }) => [rank, username, wins, games]);

  it('ranks by wins, then by fewer games, and shares a rank for equal records', async () => {
    const [ann, bea, cal, dan] = [await join('Ann'), await join('Bea'), await join('Cal'), await join('Dan')];
    await play('m1', [human(ann, 1), human(bea, 2)]);
    await play('m2', [human(ann, 1), human(bea, 2)]);
    await play('m3', [human(bea, 1), human(ann, 2)]);
    await play('m4', [human(dan, 1), human(cal, 2)]);
    await play('m5', [human(cal, 1), human(dan, 2)]);
    expect(await names()).toEqual([[1, 'Ann', 2, 3], [2, 'Cal', 1, 2], [2, 'Dan', 1, 2], [4, 'Bea', 1, 3]]);
  });

  it('leaves out every game with a bot in it', async () => {
    const [ann, bea] = [await join('Ann'), await join('Bea')];
    await play('solo', [human(ann, 1), { score: 9, placement: 2 }]);
    await play('mixed', [human(ann, 1), human(bea, 2), { score: 9, placement: 3 }]);
    expect(await names()).toEqual([]);
    expect(await hasPlayed(db, ann)).toBe(true);
  });

  it('leaves out guests and names nobody picked, but counts beating them', async () => {
    const [ann, zed] = [await join('Ann'), await join('Zed', false)];
    const guest = await new Browser().playAsGuest();
    await getOrCreateProfile(db, guest);
    await updateProfile(db, guest.id, { username: 'Visitor' });
    await play('m1', [human(guest.id, 1), human(ann, 2)]);
    await play('m2', [human(zed, 1), human(ann, 2)]);
    await play('m3', [human(ann, 1), human(guest.id, 2)]);
    expect(await names()).toEqual([[1, 'Ann', 1, 3]]);
    expect(await hasPlayed(db, 'nobody')).toBe(false);
  });

  it('can count only this month', async () => {
    const [ann, bea] = [await join('Ann'), await join('Bea')];
    await play('old', [human(ann, 1), human(bea, 2)], '2026-12-31T23:59:59.000Z');
    await play('new', [human(bea, 1), human(ann, 2)], '2027-01-01T00:00:00.000Z');
    expect(await names(monthStart(new Date('2027-01-20T12:00:00Z')))).toEqual([[1, 'Bea', 1, 1]]);
  });

  it('adds the viewer below the top', async () => {
    const [ann, me] = [await join('Ann'), await join('Zoe')];
    const others = Array.from({ length: TOP }, (_, i) => `p${String(i).padStart(2, '0')}`);
    await db.insert(schema.user).values(others.map((id) => ({ id, name: id, email: `${id}@example.com` })));
    for (const id of others) await getOrCreateProfile(db, { id, name: id });
    await db.update(schema.playerProfiles).set({ hasPickedName: true });
    await play('mine', [human(me, 1), human(ann, 2)]);
    await play('lost', [human(ann, 1), human(me, 2)]);
    for (const id of others) await play(`w-${id}`, [human(id, 1), human(ann, 2)]);
    const standings = await getStandings(db, null, me);
    expect(standings).toHaveLength(TOP + 1);
    expect(standings.at(-1)).toMatchObject({ rank: TOP + 1, username: 'Zoe', isMe: true });
    expect(await getStandings(db, null, null)).toHaveLength(TOP);
  }, 20_000);
});
