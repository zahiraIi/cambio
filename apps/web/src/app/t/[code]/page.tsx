import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { Game } from '../../../game/Game.tsx';
import { getSignedIn } from '../../../server/me.ts';
import { withTable } from '../../../table-code.ts';

export const metadata: Metadata = { title: 'Join a game · Cambio', robots: { index: false } };

export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const signedIn = await getSignedIn(await headers());
  if (!signedIn) redirect(withTable('/sign-in', code));
  if (!signedIn.profile.hasPickedName) redirect(withTable('/welcome', code));
  return <Game me={signedIn.me} table={code} />;
}
