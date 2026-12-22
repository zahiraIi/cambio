import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** A game token like the ones the accounts API will issue. */
export function gameToken(name: string, secret: string, lifetimeSeconds = 3600): string {
  const unsigned = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({
    iss: 'cambio-web',
    aud: 'cambio-realtime',
    exp: Math.floor(Date.now() / 1000) + lifetimeSeconds,
    sub: name,
    username: name,
    isGuest: false,
    elo: 1200,
    avatarConfig: { bg: 'slate', shape: 'round', eyes: 'dots', accessory: 'none', accent: 'gold' },
    deckFaceTheme: 'classic_ivory',
    cardBackTheme: 'emerald_lattice',
  })}`;
  return `${unsigned}.${createHmac('sha256', secret).update(unsigned).digest('base64url')}`;
}

// `node bench/token.ts ana` prints a token for the local server.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const vars = readFileSync(new URL('../apps/realtime/.dev.vars', import.meta.url), 'utf8');
  const secret = /^GAME_TOKEN_SECRET=(.+)$/m.exec(vars)?.[1];
  if (!secret) throw new Error('GAME_TOKEN_SECRET is missing from apps/realtime/.dev.vars');
  console.log(gameToken(process.argv[2] ?? 'ana', secret));
}
