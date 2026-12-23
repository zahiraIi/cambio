import { tablePath, withTable } from '../table-code.ts';

/** Calls one of this site's own routes. Throws with a message people can read. */
export async function call(path: string, method: string, body: object = {}): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new Error('You seem to be offline. Try again in a moment.');
  }
  if (response.ok) return response;
  const isText = response.headers.get('Content-Type')?.startsWith('text/plain') && response.status < 500;
  throw new Error(isText ? await response.text() : 'Something went wrong. Try again.');
}

/** Leaves for Google, which sends people back to the table they were invited to, or the front page. */
export async function goToGoogle(table?: string): Promise<void> {
  const response = await call('/api/auth/sign-in/social', 'POST', {
    provider: 'google', callbackURL: tablePath(table), errorCallbackURL: withTable('/sign-in', table),
  });
  location.href = (await response.json() as { url: string }).url;
}
