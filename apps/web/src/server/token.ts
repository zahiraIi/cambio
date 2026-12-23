import { SignJWT } from 'jose';
import type { Profile } from './profiles.ts';

/** Lets a player into the game server, which checks it only when they connect. */
export function mintToken({ userId, username, avatarConfig, cardBackTheme }: Profile, isGuest: boolean, secret: string): Promise<string> {
  return new SignJWT({ username, isGuest, avatarConfig, cardBackTheme, deckFaceTheme: 'classic_ivory' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer('cambio-web')
    .setAudience('cambio-realtime')
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(new TextEncoder().encode(secret));
}
