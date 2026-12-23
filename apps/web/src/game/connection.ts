import type { MoveLogEntry, S2C, SeatView } from '@cambio/engine';
import type { Move } from './rules.ts';

const SERVER = process.env.NEXT_PUBLIC_REALTIME_URL ?? 'http://localhost:8787';
/** The room will not take us back after these. */
const FINAL_CODES = [4401, 4403, 4404, 4410];
const MAX_RETRY_MS = 5000;

export interface GameOptions { bots: number; skill: 'casual' | 'tactical'; jokers: boolean }
export interface Handlers {
  onView: (view: SeatView, events: MoveLogEntry[], isSnapshot: boolean) => void;
  onPeek: (peek: Extract<S2C, { type: 'PEEK_REVEAL' }>) => void;
  onRefused: (reason: string) => void;
  onConnected: (isConnected: boolean) => void;
  onEnded: (reason: string) => void;
}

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
export class Connection {
  private socket: WebSocket | null = null;
  private view: SeatView | null = null;
  private attempts = 0;
  private isClosed = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly room: string,
    /** Set when opening a new room: takes a seat, then starts. */
    private start: GameOptions | null, private readonly handlers: Handlers,
  ) {
    void this.open();
  }

  /** Returns false if there is no connection to send on. */
  send(move: Move): boolean {
    if (this.socket?.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify({ ...move, clientCmdId: crypto.randomUUID(), expectedSeq: this.view?.seq ?? 0 }));
    return true;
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
      if (this.start) this.send({ type: 'JOIN_SEAT' });
    };
    socket.onmessage = (event) => {
      if (!this.isClosed) this.receive(JSON.parse(event.data as string) as S2C);
    };
    socket.onclose = (event) => {
      if (this.isClosed || this.view?.phase === 'SHOWDOWN') return;
      if (FINAL_CODES.includes(event.code)) return this.handlers.onEnded(event.reason || 'That game has ended.');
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
      if (!message.accepted) this.handlers.onRefused(message.reason ?? '');
      return;
    }
    if (message.type !== 'STATE_PATCH' && message.type !== 'STATE_SNAPSHOT') return;
    this.view = message.view;
    if (this.start && message.view.phase === 'LOBBY') {
      const { bots, skill } = this.start;
      this.start = null;
      this.send({ type: 'START_GAME', botCount: bots, botDifficulty: skill });
    }
    const isSnapshot = message.type === 'STATE_SNAPSHOT';
    this.handlers.onView(message.view, isSnapshot ? message.recentLog : message.events, isSnapshot);
  }
}
