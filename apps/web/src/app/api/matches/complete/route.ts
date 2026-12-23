import { getDb } from '../../../../server/db.ts';
import { receiveMatch } from '../../../../server/matches.ts';

export async function POST(request: Request): Promise<Response> {
  const secret = process.env.WEBHOOK_SECRET;
  if (!secret) throw new Error('WEBHOOK_SECRET is not set');
  return receiveMatch(request, await getDb(), secret);
}
