import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { anonymous } from 'better-auth/plugins';
import { type Db, getDb } from './db.ts';
import { moveGuest } from './profiles.ts';
import * as schema from './schema.ts';

interface Options {
  baseURL: string | undefined;
  secret: string | undefined;
  google: { clientId: string; clientSecret: string } | null;
}

export function createAuth(db: Db, { baseURL, secret, google }: Options) {
  return betterAuth({
    baseURL,
    secret,
    telemetry: { enabled: false },
    // Set by Cloudflare. Visitors can put anything in the others.
    advanced: { ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] } },
    // Long, because a guest who is signed out has lost their games.
    session: { expiresIn: 180 * 86_400 },
    database: drizzleAdapter(db, { provider: 'pg', schema, transaction: false }),
    socialProviders: google ? {
      google: {
        ...google,
        prompt: 'select_account',
        // Other players see the name, and nobody needs the photo.
        mapProfileToUser: (profile) => ({ name: profile.given_name || 'Player', image: undefined }),
      },
    } : {},
    plugins: [anonymous({
      generateName: () => 'Guest',
      onLinkAccount: ({ anonymousUser, newUser }) => moveGuest(db, anonymousUser.user.id, newUser.user.id),
    })],
  });
}
export type Auth = ReturnType<typeof createAuth>;

export function googleKeys(): Options['google'] {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret } = process.env;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

let auth: Promise<Auth> | undefined;
export function getAuth(): Promise<Auth> {
  auth ??= getDb().then((db) => createAuth(db, {
    baseURL: process.env.BETTER_AUTH_URL, secret: process.env.BETTER_AUTH_SECRET, google: googleKeys(),
  })).catch((error: unknown) => {
    auth = undefined;
    throw error;
  });
  return auth;
}
