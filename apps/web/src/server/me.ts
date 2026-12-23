import type { Me } from '../cosmetics.ts';
import { getAuth } from './auth.ts';
import { getDb } from './db.ts';
import { getOrCreateProfile, type Profile } from './profiles.ts';

export interface SignedIn { user: { id: string; isGuest: boolean; joinedAt: string }; profile: Profile; me: Me; headers: Headers }

/** The signed-in player, or null. Pass `canRenew` where the returned headers can be sent on, to extend the session. */
export async function getSignedIn(headers: Headers, canRenew = false): Promise<SignedIn | null> {
  const { response, headers: renewed } = await (await getAuth()).api.getSession({
    headers, returnHeaders: true, query: { disableRefresh: !canRenew },
  });
  if (!response) return null;
  const { user } = response;
  const profile = await getOrCreateProfile(await getDb(), user);
  const { username, avatarConfig, cardBackTheme, feltTheme } = profile;
  const isGuest = user.isAnonymous === true;
  return {
    user: { id: user.id, isGuest, joinedAt: user.createdAt.toISOString() },
    profile, me: { username, avatarConfig, cardBackTheme, feltTheme, isGuest }, headers: renewed,
  };
}
