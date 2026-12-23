import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { Game } from '../game/Game.tsx';
import { getSignedIn } from '../server/me.ts';

export default async function Page() {
  const signedIn = await getSignedIn(await headers());
  if (!signedIn) redirect('/sign-in');
  return <Game me={signedIn.me} />;
}
