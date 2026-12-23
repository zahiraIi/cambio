import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { ProfileView } from '../../account/ProfileView.tsx';
import { getSignedIn } from '../../server/me.ts';

export const metadata: Metadata = { title: 'Profile · Cambio' };

export default async function Page() {
  const signedIn = await getSignedIn(await headers());
  if (!signedIn) redirect('/sign-in');
  return <ProfileView me={signedIn.me} joinedAt={signedIn.user.joinedAt} />;
}
