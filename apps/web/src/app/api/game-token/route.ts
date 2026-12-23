import { getSignedIn } from '../../../server/me.ts';
import { mintToken } from '../../../server/token.ts';

export async function POST(request: Request): Promise<Response> {
  const secret = process.env.GAME_TOKEN_SECRET;
  if (!secret) throw new Error('GAME_TOKEN_SECRET is not set');
  const signedIn = await getSignedIn(request.headers, true);
  if (!signedIn) return new Response('Sign in to play', { status: 401 });
  // Every game passes through here, so people who keep playing stay signed in.
  return new Response(await mintToken(signedIn.profile, signedIn.user.isGuest, secret), { headers: signedIn.headers });
}
