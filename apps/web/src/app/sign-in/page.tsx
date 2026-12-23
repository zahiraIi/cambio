import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { SignIn } from '../../account/SignIn.tsx';
import { googleKeys } from '../../server/auth.ts';
import { getSignedIn } from '../../server/me.ts';

export const metadata: Metadata = { title: 'Sign in · Cambio' };

export default async function Page({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const signedIn = await getSignedIn(await headers());
  if (signedIn && !signedIn.user.isGuest) redirect('/');
  return <SignIn hasGoogle={googleKeys() !== null} isGuest={signedIn !== null} hasFailed={Boolean((await searchParams).error)} />;
}
