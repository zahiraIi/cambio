import type { C2S, MoveLogEntry, S2C, SeatView } from '@cambio/engine';
import type { Coach } from './lesson.ts';
import type { Move } from './rules.ts';

const SERVER = process.env.NEXT_PUBLIC_REALTIME_URL ?? 'http://localhost:8787';
/** The room will not take us back after these. */
const FINAL: Record<number, string> = {
  4401: 'Your sign-in ran out. Refresh the page.',
  4403: 'That game has already started.',
  4404: 'There’s no table with that code. It may have closed.',
  4410: 'That table has closed.',
};
const MAX_RETRY_MS = 5000;

export interface GameOptions { bots: number; skill: 'casual' | 'tactical'; jokers: boolean }
type Sent = Move | { type: Extract<C2S['type'], 'LEAVE_SEAT' | 'REMATCH'> };
export interface Handlers {
  /** `away` lists the seats whose players are disconnected. It is only known before the game starts. */
  onView: (view: SeatView, events: MoveLogEntry[], isSnapshot: boolean, away: string[]) => void;
  /** Someone here has opened a new table to play again. */
  onRematch: (roomCode: string, seatId: string) => void;
  onPeek: (peek: Extract<S2C, { type: 'PEEK_REVEAL' }>) => void;
  onRefused: (reason: string) => void;
  onConnected: (isConnected: boolean) => void;
  onEnded: (reason: string) => void;
  /** Only in the lesson. */
  onCoach?: (coach: Coach) => void;
}
/** What the table plays through: a room on the server, or the lesson. `send` returns false if there is no connection. */
export interface Link { send: (move: Sent) => boolean; close: () => void }

class SignedOutError extends Error {
  override message = 'You’ve been signed out. Refresh the page to sign in again.';
}

async function fetchToken(): Promise<string> {
  const response = await fetch('/api/game-token', { method: 'POST' });
  if (response.status === 401) throw new SignedOutError();
  if (!response.ok) throw new Error('Try again in a moment.');
  return response.text();
}

export async function createRoom(jokers: boolean): Promise<string> {
  const response = await fetch(`${SERVER}/rooms`, {
    method: 'POST', headers: { Authorization: `Bearer ${await fetchToken()}` }, body: JSON.stringify({ jokers }),
  });
  if (!response.ok) throw new Error(await response.text());
  return (await response.json() as { roomCode: string }).roomCode;
}

/** One player's connection to a room, kept open until `close`. */
export class Connection implements Link {
  private socket: WebSocket | null = null;
  private view: SeatView | null = null;
  private attempts = 0;
  private isClosed = false;
  private joinId = '';
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly room: string,
    /** Set when playing only against bots: starts as soon as we are seated. */
    private start: GameOptions | null, private readonly handlers: Handlers,
  ) {
    void this.open();
  }

  send(move: Sent): boolean {
    return this.post(move) !== null;
  }

  private post(move: Sent): string | null {
    if (this.socket?.readyState !== WebSocket.OPEN) return null;
    const clientCmdId = crypto.randomUUID();
    this.socket.send(JSON.stringify({ ...move, clientCmdId, expectedSeq: this.view?.seq ?? 0 }));
    return clientCmdId;
  }

  close(): void {
    this.isClosed = true;
    clearTimeout(this.timer);
    this.socket?.close();
  }

  private async open(): Promise<void> {
    let token: string;
    try {
      token = await fetchToken();
    } catch (error) {
      if (error instanceof SignedOutError) return this.handlers.onEnded(error.message);
      return this.retry();
    }
    if (this.isClosed) return;
    const socket = new WebSocket(`${SERVER.replace(/^http/, 'ws')}/rooms/${this.room}/ws`, ['cambio.v1', token]);
    this.socket = socket;
    socket.onopen = () => {
      this.attempts = 0;
      this.handlers.onConnected(true);
      // Harmless if we already have a seat. After a long absence we may have lost it.
      if (!this.view || this.view.phase === 'LOBBY') this.joinId = this.post({ type: 'JOIN_SEAT' }) ?? '';
    };
    socket.onmessage = (event) => {
      if (!this.isClosed) this.receive(JSON.parse(event.data as string) as S2C);
    };
    socket.onclose = (event) => {
      if (this.isClosed) return;
      const ending = FINAL[event.code];
      if (ending) {
        // Leave the final scores up.
        if (this.view?.phase !== 'SHOWDOWN') this.handlers.onEnded(ending);
        return;
      }
      this.retry();
    };
  }

  private retry(): void {
    if (this.isClosed) return;
    this.handlers.onConnected(false);
    this.timer = setTimeout(() => void this.open(), Math.min(MAX_RETRY_MS, 400 * 2 ** this.attempts++));
  }

  private receive(message: S2C): void {
    if (message.type === 'PEEK_REVEAL') return this.handlers.onPeek(message);
    if (message.type === 'CMD_ACK') {
      if (message.accepted) return;
      if (message.clientCmdId !== this.joinId) return this.handlers.onRefused(message.reason ?? '');
      if (message.reason === 'ROOM_FULL') this.handlers.onEnded('That table is full.');
      // Closing tries again. Any other refusal means we already have a seat.
      if (message.reason === 'UNAVAILABLE') this.socket?.close();
      return;
    }
    if (message.type === 'REMATCH') return this.handlers.onRematch(message.roomCode, message.seatId);
    if (message.type !== 'STATE_PATCH' && message.type !== 'STATE_SNAPSHOT') return;
    this.view = message.view;
    if (this.start && message.view.phase === 'LOBBY') {
      const { bots, skill } = this.start;
      this.start = null;
      this.send({ type: 'START_GAME', botCount: bots, botDifficulty: skill });
    }
    const isSnapshot = message.type === 'STATE_SNAPSHOT';
    this.handlers.onView(message.view, isSnapshot ? message.recentLog : message.events, isSnapshot, message.away ?? []);
  }
}
