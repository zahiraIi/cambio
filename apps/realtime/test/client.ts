import { env, exports } from 'cloudflare:workers';
import type { S2C, SeatView } from '@cambio/engine';
import { S2CSchema } from '@cambio/engine';
import { SignJWT } from 'jose';

export const BASE = 'https://realtime.example';
const encoder = new TextEncoder();

export const CLAIMS = {
  sub: 'user-ana',
  username: 'Ana',
  isGuest: false,
  elo: 1200,
  avatarConfig: { bg: 'a', shape: 'b', eyes: 'c', accessory: 'd', accent: 'e' },
  deckFaceTheme: 'classic_ivory',
  cardBackTheme: 'emerald_lattice',
};

export function mintToken(
  claims: Record<string, unknown> = {},
  o: { secret?: string; expiresIn?: string | null; issuer?: string; audience?: string } = {},
): Promise<string> {
  const jwt = new SignJWT({ ...CLAIMS, ...claims })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(o.issuer ?? 'cambio-web')
    .setAudience(o.audience ?? 'cambio-realtime');
  if (o.expiresIn !== null) jwt.setExpirationTime(o.expiresIn ?? '5m');
  return jwt.sign(encoder.encode(o.secret ?? env.GAME_TOKEN_SECRET));
}

export const post = (path: string, init: RequestInit = {}) =>
  exports.default.fetch(new Request(BASE + path, { method: 'POST', ...init }));

export async function createRoom(options: object = {}): Promise<string> {
  const response = await post('/rooms', {
    // A new player each time, because each may only open so many.
    headers: { Authorization: `Bearer ${await mintToken({ sub: crypto.randomUUID() })}` },
    body: JSON.stringify(options),
  });
  return (await response.json<{ roomCode: string }>()).roomCode;
}

type Of<T extends S2C['type']> = Extract<S2C, { type: T }>;

/** A minimal player: checks every message against the wire schema and queues it. */
export class TestClient {
  readonly received: S2C[] = [];
  readonly closed: Promise<{ code: number }>;
  view!: SeatView;
  private closeCode: number | null = null;
  private unread: S2C[] = [];
  private waiting: (() => void)[] = [];

  private constructor(readonly socket: WebSocket, ignoresClose = false) {
    this.closed = new Promise((resolve) => {
      socket.addEventListener('close', (e) => {
        this.closeCode = e.code;
        resolve({ code: e.code });
      });
    });
    socket.addEventListener('message', (e) => {
      if (e.data === 'pong') return;
      const message = S2CSchema.parse(JSON.parse(e.data as string));
      if ('view' in message) this.view = message.view;
      this.received.push(message);
      this.unread.push(message);
      this.waiting.splice(0).forEach((wake) => wake());
    });
    socket.accept({ allowHalfOpen: ignoresClose });
  }

  static async open(
    code: string, token: string | null, headers: Record<string, string> = {}, ignoresClose = false,
  ): Promise<TestClient> {
    const response = await exports.default.fetch(new Request(`${BASE}/rooms/${code}/ws`, {
      headers: {
        Upgrade: 'websocket',
        'Sec-WebSocket-Protocol': token === null ? 'cambio.v1' : `cambio.v1, ${token}`,
        ...headers,
      },
    }));
    if (!response.webSocket) throw new Error(`no websocket: ${response.status}`);
    return new TestClient(response.webSocket, ignoresClose);
  }

  /** Connects as a player named after `userId`. */
  static async connect(code: string, userId: string, claims: object = {}): Promise<TestClient> {
    return TestClient.open(code, await mintToken({ sub: userId, username: userId, ...claims }));
  }

  /** A client that never answers when the server closes its socket. */
  static async stubborn(code: string, userId: string): Promise<TestClient> {
    return TestClient.open(code, await mintToken({ sub: userId, username: userId }), {}, true);
  }

  /** Sends a command, filling in the envelope. Returns its id. */
  send(cmd: object): string {
    const full = { clientCmdId: crypto.randomUUID() as string, expectedSeq: this.view?.seq ?? 0, ...cmd };
    this.raw(JSON.stringify(full));
    return full.clientCmdId;
  }

  raw(text: string): void {
    this.socket.send(text);
  }

  /** The next unread message of a type, discarding earlier ones. */
  async next<T extends S2C['type']>(type: T, where: (m: Of<T>) => boolean = () => true): Promise<Of<T>> {
    const deadline = Date.now() + 3000;
    for (;;) {
      const at = this.unread.findIndex((m) => m.type === type && where(m as Of<T>));
      if (at >= 0) return this.unread.splice(0, at + 1).at(-1) as Of<T>;
      if (Date.now() > deadline) {
        throw new Error(`no ${type}; close code ${this.closeCode}; saw ${this.received.map((m) => m.type).join()}`);
      }
      await new Promise<void>((resolve) => {
        this.waiting.push(resolve);
        setTimeout(resolve, 100);
      });
    }
  }
}
