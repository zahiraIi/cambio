import type { Cosmetics } from '@cambio/engine';
import { jwtVerify } from 'jose';
import { z } from 'zod';

/** A verified account. `userId` stays on the server; other players only see a seat id. */
export interface Player {
  userId: string;
  displayName: string;
  isGuest: boolean;
  cosmetics: Cosmetics;
}

const theme = z.string().min(1).max(64);
const claims = z.object({
  sub: z.string().min(1).max(128),
  username: z.string().min(1).max(32),
  isGuest: z.boolean(),
  avatarConfig: z.strictObject({
    bg: theme, shape: theme, eyes: theme, accessory: theme, accent: theme,
  }),
  deckFaceTheme: theme,
  cardBackTheme: theme,
});

/** Returns the player a game token names, or null if anything about it is wrong. */
export async function verifyToken(token: string, secret: string): Promise<Player | null> {
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), {
      algorithms: ['HS256'],
      issuer: 'cambio-web',
      audience: 'cambio-realtime',
      requiredClaims: ['exp'],
    });
    const { sub, username, isGuest, avatarConfig, deckFaceTheme, cardBackTheme } = claims.parse(payload);
    return {
      userId: sub,
      displayName: username,
      isGuest,
      cosmetics: { avatarConfig, deckFaceTheme, cardBackTheme },
    };
  } catch {
    return null;
  }
}
