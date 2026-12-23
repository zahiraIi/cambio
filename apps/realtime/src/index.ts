import { z } from 'zod';
import { verifyToken } from './auth.ts';
import { CLOSE, PLAYER_HEADER, PROTOCOL, refuse } from './sockets.ts';

export { CambioRoom } from './room.ts';

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;
const ROOM_CODE = new RegExp(`^[${ALPHABET}]{${CODE_LENGTH}}$`);
const ROOM_SOCKET = /^\/rooms\/([^/]+)\/ws$/;
const roomOptions = z.strictObject({ jokers: z.boolean().default(true) });

/** An unambiguous code: no 0, O, 1, I or L. */
function newRoomCode(): string {
  const unbiased = Math.floor(256 / ALPHABET.length) * ALPHABET.length;
  let code = '';
  while (code.length < CODE_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(16))) {
      if (byte < unbiased && code.length < CODE_LENGTH) code += ALPHABET[byte % ALPHABET.length];
    }
  }
  return code;
}

export default {
  async fetch(request, env): Promise<Response> {
    const origin = request.headers.get('Origin');
    // Tools send no Origin. They still need a token, which is the real check.
    if (origin !== null && !env.ALLOWED_ORIGINS.split(',').includes(origin)) {
      return new Response('Origin not allowed', { status: 403 });
    }
    const { pathname } = new URL(request.url);
    if (pathname === '/rooms') {
      if (request.method === 'OPTIONS') return withCors(new Response(null, { status: 204 }), origin);
      if (request.method === 'POST') return withCors(await createRoom(request, env), origin);
    }
    const socketPath = ROOM_SOCKET.exec(pathname);
    if (socketPath && request.method === 'GET') return connect(request, env, socketPath[1]!.toUpperCase());
    return new Response('Not found', { status: 404 });
  },
} satisfies ExportedHandler<Env>;

function withCors(response: Response, origin: string | null): Response {
  if (origin !== null) {
    response.headers.set('Access-Control-Allow-Origin', origin);
    response.headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    response.headers.set('Access-Control-Allow-Methods', 'POST');
    response.headers.set('Vary', 'Origin');
  }
  return response;
}

async function createRoom(request: Request, env: Env): Promise<Response> {
  const token = request.headers.get('Authorization')?.replace(/^Bearer /, '') ?? '';
  const player = await verifyToken(token, env.GAME_TOKEN_SECRET);
  if (!player) return new Response('Unauthorized', { status: 401 });
  const { success } = await env.NEW_ROOMS.limit({ key: player.userId });
  if (!success) return new Response('You’re opening games too quickly. Wait a minute.', { status: 429 });

  let options: z.infer<typeof roomOptions>;
  try {
    options = roomOptions.parse(JSON.parse(await request.text() || '{}'));
  } catch {
    return new Response('Invalid room options', { status: 400 });
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    const roomCode = newRoomCode();
    const created = await env.ROOMS.get(env.ROOMS.idFromName(roomCode)).create(roomCode, options);
    if (created) return Response.json({ roomCode }, { status: 201 });
  }
  return new Response('No free room code', { status: 503 });
}

async function connect(request: Request, env: Env, roomCode: string): Promise<Response> {
  if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
    return new Response('Expected a WebSocket', { status: 426 });
  }
  const offered = (request.headers.get('Sec-WebSocket-Protocol') ?? '').split(',').map((s) => s.trim());
  const token = offered.find((protocol) => protocol !== PROTOCOL);
  const player = token ? await verifyToken(token, env.GAME_TOKEN_SECRET) : null;
  if (!player) return refuse(CLOSE.UNAUTHORIZED, 'Invalid or expired token');
  if (!ROOM_CODE.test(roomCode)) return refuse(CLOSE.NO_SUCH_ROOM, 'No such room');

  return env.ROOMS.get(env.ROOMS.idFromName(roomCode)).fetch(new Request('https://room/', {
    headers: { Upgrade: 'websocket', [PLAYER_HEADER]: encodeURIComponent(JSON.stringify(player)) },
  }));
}
