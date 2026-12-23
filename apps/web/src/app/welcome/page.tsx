import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { PickName } from '../../account/PickName.tsx';
import { getSignedIn } from '../../server/me.ts';
import { tablePath, withTable } from '../../table-code.ts';

export const metadata: Metadata = { title: 'Pick your name · Cambio' };

export default async function Page({ searchParams }: { searchParams: Promise<{ table?: string }> }) {
  const { table } = await searchParams;
  const signedIn = await getSignedIn(await headers());
  if (!signedIn) redirect(withTable('/sign-in', table));
  if (signedIn.profile.hasPickedName) redirect(tablePath(table));
  return <PickName me={signedIn.me} next={tablePath(table)} />;
}
