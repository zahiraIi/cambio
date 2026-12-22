import { SignJWT } from 'jose';

/**
 * Stands in for the accounts service while developing. It signs a token for anyone who asks, so it
 * answers only under `next dev`, and only to this machine's own address.
 */
export async function GET(request: Request): Promise<Response> {
  const secret = process.env.GAME_TOKEN_SECRET;
  if (process.env.NODE_ENV !== 'development' || !secret || request.headers.get('host') !== 'localhost:3000') {
    return new Response('Not found', { status: 404 });
  }
  const { searchParams } = new URL(request.url);
  const name = (searchParams.get('name') ?? '').trim().slice(0, 20) || 'Player';
  const id = (searchParams.get('id') ?? '').slice(0, 40) || name;
  const token = await new SignJWT({
    username: name,
    isGuest: true,
    elo: 1200,
    avatarConfig: { bg: 'slate', shape: 'round', eyes: 'dots', accessory: 'none', accent: 'gold' },
    deckFaceTheme: 'classic_ivory',
    cardBackTheme: 'emerald_lattice',
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer('cambio-web')
    .setAudience('cambio-realtime')
    .setSubject(`dev-${id}`)
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(secret));
  return new Response(token);
}
