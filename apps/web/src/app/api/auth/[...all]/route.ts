import { getCloudflareContext } from '@opennextjs/cloudflare';
import { getAuth } from '../../../../server/auth.ts';

interface Limits { NEW_GUESTS: { limit: (options: { key: string }) => Promise<{ success: boolean }> } }

/** Each guest is a new account, so one visitor may only make so many. */
async function mayMakeGuest(request: Request): Promise<boolean> {
  if (process.env.NODE_ENV !== 'production') return true;
  const { NEW_GUESTS } = getCloudflareContext().env as unknown as Limits;
  return (await NEW_GUESTS.limit({ key: request.headers.get('cf-connecting-ip') ?? '' })).success;
}

const handle = async (request: Request): Promise<Response> => (await getAuth()).handler(request);

export async function POST(request: Request): Promise<Response> {
  if (new URL(request.url).pathname.endsWith('/sign-in/anonymous') && !await mayMakeGuest(request)) {
    return new Response('Too many new guests from here. Wait a minute.', { status: 429 });
  }
  return handle(request);
}
export { handle as GET };
