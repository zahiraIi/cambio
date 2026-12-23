import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { SignIn } from '../../account/SignIn.tsx';
import { googleKeys } from '../../server/auth.ts';
import { getSignedIn } from '../../server/me.ts';
import { tableCode, tablePath } from '../../table-code.ts';

interface Props { searchParams: Promise<{ error?: string; table?: string }> }

/** An invitation's preview shows this page, because whoever makes the preview is signed out. */
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  return { title: tableCode((await searchParams).table) ? 'Join a game of Cambio' : 'Sign in · Cambio' };
}

export default async function Page({ searchParams }: Props) {
  const { error, table } = await searchParams;
  const signedIn = await getSignedIn(await headers());
  if (signedIn && !signedIn.user.isGuest) redirect(tablePath(table));
  return (
    <SignIn hasGoogle={googleKeys() !== null} isGuest={signedIn !== null} hasFailed={Boolean(error)} table={tableCode(table) ?? undefined} />
  );
}
