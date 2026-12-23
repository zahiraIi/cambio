import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { EditProfile } from '../../../account/EditProfile.tsx';
import { getSignedIn } from '../../../server/me.ts';

export const metadata: Metadata = { title: 'Edit profile · Cambio' };

export default async function Page() {
  const signedIn = await getSignedIn(await headers());
  if (!signedIn) redirect('/sign-in');
  return <EditProfile me={signedIn.me} />;
}
