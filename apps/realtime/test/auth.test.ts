import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { verifyToken } from '../src/auth.ts';
import { CLAIMS, mintToken } from './client.ts';

const verify = (token: string) => verifyToken(token, env.GAME_TOKEN_SECRET);

describe('verifyToken', () => {
  it('accepts a valid token', async () => {
    expect(await verify(await mintToken())).toEqual({
      userId: 'user-ana',
      displayName: 'Ana',
      isGuest: false,
      cosmetics: {
        avatarConfig: CLAIMS.avatarConfig, deckFaceTheme: 'classic_ivory', cardBackTheme: 'emerald_lattice',
      },
    });
  });

  it.each([
    ['wrong secret', () => mintToken({}, { secret: 'x'.repeat(40) })],
    ['expired', () => mintToken({}, { expiresIn: '-1m' })],
    ['no expiry', () => mintToken({}, { expiresIn: null })],
    ['wrong issuer', () => mintToken({}, { issuer: 'someone' })],
    ['wrong audience', () => mintToken({}, { audience: 'web' })],
    ['missing claim', () => mintToken({ cardBackTheme: undefined })],
    ['empty subject', () => mintToken({ sub: '' })],
    ['long username', () => mintToken({ username: 'x'.repeat(33) })],
    ['garbage', async () => 'not.a.token'],
    ['alg none', async () => {
      const part = (o: object) => btoa(JSON.stringify(o)).replaceAll('=', '');
      const exp = Math.floor(Date.now() / 1000) + 300;
      return `${part({ alg: 'none' })}.${part({ ...CLAIMS, iss: 'cambio-web', aud: 'cambio-realtime', exp })}.`;
    }],
  ])('rejects bad tokens: %s', async (_name, make) => {
    expect(await verify(await make())).toBeNull();
  });
});
