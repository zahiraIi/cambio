import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { Game } from '../game/Game.tsx';
import { getDb } from '../server/db.ts';
import { hasPlayed } from '../server/leaderboard.ts';
import { getSignedIn } from '../server/me.ts';

export default async function Page() {
  const signedIn = await getSignedIn(await headers());
  if (!signedIn) redirect('/sign-in');
  if (!signedIn.profile.hasPickedName) redirect('/welcome');
  return (
    <>
      {/* After a refresh mid-game, keeps the menu from flashing up before the table does. */}
      <script dangerouslySetInnerHTML={{ __html: "sessionStorage.getItem('game')&&document.documentElement.setAttribute('data-returning','')" }} />
      <Game me={signedIn.me} isNew={!await hasPlayed(await getDb(), signedIn.user.id)} />
    </>
  );
}
