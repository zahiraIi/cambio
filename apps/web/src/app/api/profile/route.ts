import { profilePatch } from '../../../cosmetics.ts';
import { getDb } from '../../../server/db.ts';
import { getSignedIn } from '../../../server/me.ts';
import { getStats, NameTakenError, updateProfile } from '../../../server/profiles.ts';

const isTimeZone = (name: string) => Intl.supportedValuesOf('timeZone').includes(name);

/** The player's record. `tz` decides where one day ends and the next begins. */
export async function GET(request: Request): Promise<Response> {
  const signedIn = await getSignedIn(request.headers);
  if (!signedIn) return new Response('Sign in first', { status: 401 });
  const timeZone = new URL(request.url).searchParams.get('tz') ?? '';
  return Response.json(await getStats(await getDb(), signedIn.user.id, isTimeZone(timeZone) ? timeZone : 'UTC'));
}

export async function PATCH(request: Request): Promise<Response> {
  const signedIn = await getSignedIn(request.headers);
  if (!signedIn) return new Response('Sign in first', { status: 401 });
  const patch = profilePatch.safeParse(await request.json().catch(() => null));
  if (!patch.success) return new Response(patch.error.issues[0]!.message, { status: 400 });
  try {
    await updateProfile(await getDb(), signedIn.user.id, patch.data);
  } catch (error) {
    if (error instanceof NameTakenError) return new Response('Someone already has that name. Pick another.', { status: 409 });
    throw error;
  }
  return new Response(null, { status: 204 });
}
