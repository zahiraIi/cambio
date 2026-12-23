import { DurableObject } from 'cloudflare:workers';
import type { CommandCtx, EngineCommand, EngineEvent, GameCommand, S2C } from '@cambio/engine';
import { applyCommand, C2SSchema, createSeed, eventsForSeat, projectForSeat, removeSeat } from '@cambio/engine';
import { z } from 'zod';
import type { Player } from './auth.ts';
import { botCommand, planBots } from './bots.ts';
import { openRoom } from './codes.ts';
import { newRecord, RecordStore, type RoomRecord } from './record.ts';
import { DELAYS, type Due, nextDue } from './schedule.ts';
import { buildReport, deliver, retryDelay } from './settlement.ts';
import { CLOSE, type CloseCode, PLAYER_HEADER, refuse, upgraded } from './sockets.ts';

const MAX_MESSAGE_BYTES = 4096;
const MAX_MESSAGES_PER_SECOND = 20;
const MAX_CONNECTIONS_PER_PLAYER = 3;
const SAVED_ACKS = 32;
const REMEMBERED_REJECTIONS = 256;
const RECENT_LOG = 50;
const MAX_DUE_PER_ALARM = 200;
const RETRY_ALARM_MS = 30_000;

type Ack = Extract<S2C, { type: 'CMD_ACK' }>;
/** Survives hibernation with its socket. */
interface Attachment {
  player: Player;
  seatId: string | null;
  connectedAtMs: number;
}
interface Sender {
  socket: WebSocket;
  userId: string;
  clientCmdId: string;
}
interface CommitOptions {
  /** When it happened, if not now. */
  nowMs?: number;
  /** The client to acknowledge. */
  sender?: Sender;
  /** Further changes to save in the same write. */
  amend?: (next: RoomRecord) => void;
  /** Someone who has just taken a seat. */
  newcomer?: { userId: string; seatId: string };
}

const envelope = z.object({ clientCmdId: z.uuidv4() });

export class CambioRoom extends DurableObject<Env> {
  /** The room's clock. Tests replace it. */
  now = (): number => Date.now();
  private readonly store = new RecordStore(this.ctx.storage);
  private record: RoomRecord | null = this.store.load();
  /** The alarm now set. Kept in memory because reading it back is cheap and saving it is not. */
  private alarmAtMs: number | null = null;
  /** Set while a new table is being opened, so two people asking at once get the same one. */
  private nextRoom: Promise<string | null> | null = null;
  /** Set while catching up, when the next alarm is not yet known. */
  private isHandlingAlarm = false;
  /** Lost on restart, which is harmless: a rejected command changed nothing. */
  private readonly rejections = new Map<string, Ack>();
  private readonly messageRates = new WeakMap<WebSocket, { second: number; count: number }>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Answered by the runtime, so heartbeats never wake a hibernating room.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    void ctx.blockConcurrencyWhile(async () => {
      this.alarmAtMs = await ctx.storage.getAlarm();
      // A restart drops every socket without a close event.
      this.refreshPresence();
    });
  }

  /** Claims this room code. Returns false if it is already in use. */
  async create(roomCode: string, options: { jokers: boolean }): Promise<boolean> {
    if (this.record) return false;
    this.save(newRecord(roomCode, options, this.now()));
    return true;
  }

  // ------------------------------------------------------------- connections

  override async fetch(request: Request): Promise<Response> {
    const player = JSON.parse(decodeURIComponent(request.headers.get(PLAYER_HEADER)!)) as Player;
    if (!this.record) return refuse(CLOSE.NO_SUCH_ROOM, 'No such room');
    const seatId = this.seatOf(player.userId);
    if (!seatId && this.record.state.phase !== 'LOBBY') {
      return refuse(CLOSE.MATCH_STARTED, 'Match already started');
    }

    const others = this.openSockets(player.userId)
      .sort((a, b) => attachmentOf(a).connectedAtMs - attachmentOf(b).connectedAtMs);
    for (const old of others.slice(0, Math.max(0, others.length + 1 - MAX_CONNECTIONS_PER_PLAYER))) {
      this.disconnect(old, CLOSE.REPLACED, 'Replaced by a newer connection');
    }

    const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
    this.ctx.acceptWebSocket(server, [player.userId]);
    server.serializeAttachment({ player, seatId, connectedAtMs: this.now() } satisfies Attachment);
    this.refreshPresence();
    if (seatId) this.sendSnapshot(server, seatId);
    return upgraded(client);
  }

  override async webSocketMessage(socket: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    // A client can keep sending after we close its socket, by never answering.
    if (socket.readyState !== WebSocket.OPEN) return;
    if (!this.record) return close(socket, CLOSE.ROOM_CLOSED, 'Room closed');
    // Normally does nothing. It revives a match whose alarm could not be saved.
    this.arm();
    if (this.isFlooding(socket)) return this.disconnect(socket, CLOSE.TOO_FAST, 'Too many messages');
    const message = parse(raw);
    if (message === undefined) return this.disconnect(socket, CLOSE.BAD_MESSAGE, 'Malformed message');

    const { player, seatId } = attachmentOf(socket);
    const command = C2SSchema.safeParse(message);
    if (!command.success) {
      const id = envelope.safeParse(message);
      if (!id.success) return this.disconnect(socket, CLOSE.BAD_MESSAGE, 'Malformed message');
      return send(socket, this.rejection(id.data.clientCmdId, 'INVALID_COMMAND'));
    }
    const cmd = command.data;
    if (cmd.type === 'PING') {
      return send(socket, { type: 'PONG', clientTs: cmd.clientTs, serverTs: this.now() });
    }

    const sender: Sender = { socket, userId: player.userId, clientCmdId: cmd.clientCmdId };
    const repeated = this.earlierReply(sender);
    if (repeated) return send(socket, { ...repeated, deduped: true });

    let reason: string | null;
    try {
      switch (cmd.type) {
        case 'JOIN_SEAT':
          reason = this.join(player, seatId, cmd, sender);
          break;
        case 'LEAVE_SEAT':
          reason = this.leave(player, seatId);
          break;
        case 'REMATCH':
          reason = await this.rematch(seatId);
          break;
        case 'START_GAME':
          reason = this.commit(cmd, { seatId, seed: createSeed(), hostSeatId: this.host() }, { sender });
          break;
        default:
          reason = this.commit(cmd, { seatId }, { sender });
      }
    } catch (error) {
      // Most likely the daily write quota. Nothing was applied, so a resend may succeed.
      console.error('command failed', error instanceof Error ? error.message : error);
      return send(socket, this.rejection(cmd.clientCmdId, 'UNAVAILABLE'));
    }
    if (reason) {
      const ack = this.rejection(cmd.clientCmdId, reason);
      this.rememberRejection(sender, ack);
      send(socket, ack);
    }
  }

  override webSocketClose(socket: WebSocket, code: number, reason: string): void {
    // 1005 and 1006 are reserved and may not be sent back.
    this.disconnect(socket, code === 1005 || code === 1006 ? 1000 : code, reason);
  }

  override webSocketError(socket: WebSocket): void {
    this.disconnect(socket, 1011, 'Connection error');
  }

  /** Sockets we have closed stay listed until the client answers, so leave those out. */
  private openSockets(userId?: string): WebSocket[] {
    return this.ctx.getWebSockets(userId).filter((socket) => socket.readyState === WebSocket.OPEN);
  }

  private disconnect(socket: WebSocket, code: CloseCode | number, reason: string): void {
    close(socket, code, reason);
    this.refreshPresence(socket);
  }

  /** Records who is connected. Saves only when that has changed. */
  private refreshPresence(leaving?: WebSocket): void {
    if (!this.record) return;
    const open = this.openSockets().filter((socket) => socket !== leaving);
    const present = new Set(open.map((socket) => attachmentOf(socket).seatId));
    const nowMs = this.now();
    const awaySinceMs: Record<string, number> = {};
    for (const seatId of Object.keys(this.record.players)) {
      if (!present.has(seatId)) awaySinceMs[seatId] = this.record.awaySinceMs[seatId] ?? nowMs;
    }
    const emptySinceMs = open.length > 0 ? null : this.record.emptySinceMs ?? nowMs;

    const before = this.record.awaySinceMs;
    const isSameAway = Object.keys(before).length === Object.keys(awaySinceMs).length
      && Object.keys(awaySinceMs).every((seatId) => seatId in before);
    if (isSameAway && emptySinceMs === this.record.emptySinceMs) return this.arm();
    const next = { ...this.record, awaySinceMs, emptySinceMs };
    try {
      this.save(next);
    } catch (error) {
      // Presence is worked out again after a restart, so losing it must not lock players out.
      console.error('presence not saved', error instanceof Error ? error.message : error);
      this.record = next;
      this.arm();
    }
    if (!isSameAway && next.state.phase === 'LOBBY') this.broadcast([]);
  }

  // ------------------------------------------------------------------ alarms

  /** Handles everything due, oldest first and at its own time, so a late alarm replays in order. */
  override async alarm(): Promise<void> {
    this.alarmAtMs = null;
    this.isHandlingAlarm = true;
    let retryAtMs: number | null = null;
    try {
      for (let i = 0; this.record && i < MAX_DUE_PER_ALARM; i++) {
        const due = nextDue(this.record);
        if (!due || due.atMs > this.now()) break;
        await this.handle(due);
      }
    } catch (error) {
      // Most likely the daily write quota. Without another alarm the match would stop for good.
      console.error('alarm failed', error instanceof Error ? error.message : error);
      retryAtMs = this.now() + RETRY_ALARM_MS;
    }
    this.isHandlingAlarm = false;
    if (retryAtMs === null) return this.arm();
    // If this fails too, the error reaches Cloudflare, which retries the alarm itself.
    await this.ctx.storage.setAlarm(retryAtMs);
    this.alarmAtMs = retryAtMs;
  }

  private async handle(due: Due): Promise<void> {
    switch (due.kind) {
      case 'TIMEOUT':
        this.commit({ type: 'TIMEOUT' }, { seatId: null }, { nowMs: due.atMs });
        return;
      case 'BOT_TURN':
      case 'BOT_SNAP':
        return this.playBot(due.kind === 'BOT_TURN' ? 'turn' : 'snap', due.atMs);
      case 'FREE_SEAT':
        return this.freeSeat(due.seatId);
      case 'SETTLE':
        return this.settle();
      case 'CLOSE':
        return this.closeRoom();
    }
  }

  private playBot(which: 'turn' | 'snap', nowMs: number): void {
    const plan = this.record!.bots[which]!;
    const action = botCommand(this.record!, plan, nowMs);
    const spend = (next: RoomRecord) => {
      next.bots[which] = null;
    };
    const rejected = !action || this.commit(
      { ...action, clientCmdId: crypto.randomUUID(), expectedSeq: this.record!.state.seq } as GameCommand,
      { seatId: plan.seatId }, { nowMs, amend: spend },
    );
    // A plan can be overtaken, for example by a faster snap. Forget it or it would stay due.
    if (rejected) this.amend(spend);
  }

  private freeSeat(seatId: string): void {
    this.amend((next) => {
      const { userId } = next.players[seatId]!;
      next.state = removeSeat(next.state, seatId);
      delete next.players[seatId];
      delete next.awaySinceMs[seatId];
      // Otherwise a repeated JOIN_SEAT would be answered as if the seat were still theirs.
      delete next.acks[userId];
    });
    this.broadcast([]);
  }

  private async settle(): Promise<void> {
    const { body, attempts, firstAtMs } = this.record!.settlement!;
    const nowMs = this.now();
    if (nowMs - firstAtMs >= DELAYS.retryForMs) {
      console.error('gave up delivering a result', this.record!.state.matchId);
      this.amend((next) => {
        next.settlement = null;
      });
      return;
    }
    // Saved before trying, so a crash during delivery still backs off.
    this.amend((next) => {
      next.settlement = { body, firstAtMs, attempts: attempts + 1, nextAtMs: nowMs + retryDelay(attempts + 1) };
    });
    if (await deliver(body, this.env.WEB_API_URL, this.env.WEBHOOK_SECRET)) {
      this.amend((next) => {
        next.settlement = null;
      });
    }
  }

  private async closeRoom(): Promise<void> {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    this.record = null;
    this.rejections.clear();
    for (const socket of this.ctx.getWebSockets()) close(socket, CLOSE.ROOM_CLOSED, 'Room closed');
  }

  /** Sets the alarm if something is due before it. Every other change of plan costs no write. */
  private arm(): void {
    if (this.isHandlingAlarm) return;
    const due = this.record && nextDue(this.record);
    if (!due || (this.alarmAtMs !== null && this.alarmAtMs <= due.atMs)) return;
    this.setAlarm(due.atMs);
  }

  private setAlarm(atMs: number): void {
    this.alarmAtMs = atMs;
    this.ctx.storage.setAlarm(atMs).catch(() => {
      // Unset, so the next message or connection arms it again.
      this.alarmAtMs = null;
    });
  }

  // ---------------------------------------------------------------- commands

  private join(
    player: Player, seated: string | null, cmd: EngineCommand, sender: Sender,
  ): string | null {
    const seatId = seated ?? `seat-${crypto.randomUUID().slice(0, 8)}`;
    return this.commit(cmd, {
      seatId, joiner: { displayName: player.displayName, cosmetics: player.cosmetics },
    }, {
      sender,
      amend: (next) => {
        next.players[seatId] = player;
      },
      newcomer: { userId: player.userId, seatId },
    });
  }

  /** The first seated player who is connected, so a table never waits for someone who has gone. */
  private host(): string | undefined {
    const { state, awaySinceMs } = this.record!;
    return state.seats.find((seat) => !(seat.seatId in awaySinceMs))?.seatId;
  }

  private leave(player: Player, seatId: string | null): string | null {
    if (!seatId) return 'NOT_SEATED';
    if (this.record!.state.phase !== 'LOBBY') return 'WRONG_PHASE';
    for (const socket of this.openSockets(player.userId)) this.disconnect(socket, 1000, 'Left the table');
    this.freeSeat(seatId);
    return null;
  }

  /** Opens one new table for everyone here and tells them where it is. */
  private async rematch(seatId: string | null): Promise<string | null> {
    if (!seatId) return 'NOT_SEATED';
    const { state, nextRoomCode } = this.record!;
    if (state.phase !== 'SHOWDOWN') return 'WRONG_PHASE';
    let roomCode: string | null = nextRoomCode ?? null;
    if (!roomCode) {
      this.nextRoom ??= openRoom(this.env, { jokers: state.config.jokers });
      try {
        roomCode = await this.nextRoom;
      } finally {
        this.nextRoom = null;
      }
      if (!roomCode || !this.record) return 'UNAVAILABLE';
      // Someone else may have asked while this waited, and been answered first.
      if (this.record.nextRoomCode) return null;
      const opened = roomCode;
      this.amend((next) => {
        next.nextRoomCode = opened;
      });
    }
    for (const socket of this.openSockets()) {
      if (attachmentOf(socket).seatId) send(socket, { type: 'REMATCH', roomCode, seatId });
    }
    return null;
  }

  /**
   * The only way a match changes: apply, save, then send. The record is replaced only after a
   * successful save, so a storage failure leaves the room as it was. Returns a rejection reason.
   */
  private commit(
    cmd: EngineCommand, ctx: Omit<CommandCtx, 'nowMs'>, o: CommitOptions = {},
  ): string | null {
    const nowMs = o.nowMs ?? this.now();
    const result = applyCommand(this.record!.state, cmd, { ...ctx, nowMs });
    if (!result.ok) return result.reason;

    const { sender, newcomer } = o;
    this.amend((next) => {
      next.state = result.nextState;
      for (const event of result.events) if ('entry' in event) next.log.push(event.entry);
      if (sender) {
        const acks = [...(next.acks[sender.userId] ?? []), { clientCmdId: sender.clientCmdId, seq: next.state.seq }];
        next.acks[sender.userId] = acks.slice(-SAVED_ACKS);
        next.lastHumanMoveMs = nowMs;
      }
      o.amend?.(next);
      if (next.state.phase === 'SHOWDOWN') this.recordResult(next, nowMs);
      planBots(next, nowMs, Math.random, Number(this.env.BOT_DELAY_SCALE));
    });

    if (newcomer) {
      for (const socket of this.openSockets(newcomer.userId)) {
        socket.serializeAttachment({ ...attachmentOf(socket), seatId: newcomer.seatId });
      }
    }
    if (sender) send(sender.socket, accepted(sender.clientCmdId, result.nextState.seq));
    this.broadcast(result.events, newcomer?.seatId);
    return null;
  }

  private recordResult(next: RoomRecord, nowMs: number): void {
    next.finishedAtMs = nowMs;
    if (this.env.WEB_API_URL) {
      next.settlement = { body: JSON.stringify(buildReport(next)), attempts: 0, nextAtMs: nowMs, firstAtMs: nowMs };
    } else {
      console.warn('WEB_API_URL is not set, so this result is not delivered');
    }
  }

  /** Edits a copy of the record and saves it. */
  private amend(edit: (next: RoomRecord) => void): void {
    const next = structuredClone(this.record!);
    edit(next);
    this.save(next);
  }

  private save(next: RoomRecord): void {
    this.store.save(next);
    this.record = next;
    this.arm();
  }

  private earlierReply({ userId, clientCmdId }: Sender): Ack | undefined {
    const saved = this.record!.acks[userId]?.find((ack) => ack.clientCmdId === clientCmdId);
    return saved ? accepted(clientCmdId, saved.seq) : this.rejections.get(`${userId} ${clientCmdId}`);
  }

  private rejection(clientCmdId: string, reason: string): Ack {
    return { type: 'CMD_ACK', clientCmdId, seq: this.record!.state.seq, accepted: false, reason };
  }

  private rememberRejection({ userId, clientCmdId }: Sender, ack: Ack): void {
    this.rejections.set(`${userId} ${clientCmdId}`, ack);
    if (this.rejections.size > REMEMBERED_REJECTIONS) {
      this.rejections.delete(this.rejections.keys().next().value!);
    }
  }

  // ----------------------------------------------------------------- sending

  /** Sends each seat its own view. A newcomer has no history, so gets a snapshot instead. */
  private broadcast(events: EngineEvent[], newcomer?: string): void {
    const { state } = this.record!;
    const nowMs = this.now();
    for (const socket of this.openSockets()) {
      const { seatId } = attachmentOf(socket);
      if (!seatId) {
        if (state.phase !== 'LOBBY') this.disconnect(socket, CLOSE.MATCH_STARTED, 'Match already started');
        continue;
      }
      if (seatId === newcomer) {
        this.sendSnapshot(socket, seatId);
        continue;
      }
      const visible = eventsForSeat(events, seatId);
      for (const event of visible) if ('peek' in event) send(socket, { type: 'PEEK_REVEAL', ...event.peek });
      send(socket, {
        type: 'STATE_PATCH',
        seq: state.seq,
        view: projectForSeat(state, seatId, nowMs),
        events: visible.flatMap((event) => ('entry' in event ? [event.entry] : [])),
        ...this.absences(),
      });
    }
  }

  private sendSnapshot(socket: WebSocket, seatId: string): void {
    const { state, log } = this.record!;
    send(socket, {
      type: 'STATE_SNAPSHOT',
      seq: state.seq,
      view: projectForSeat(state, seatId, this.now()),
      recentLog: log.slice(-RECENT_LOG),
      ...this.absences(),
    });
  }

  private absences(): { away?: string[] } {
    const { state, awaySinceMs } = this.record!;
    return state.phase === 'LOBBY' ? { away: Object.keys(awaySinceMs) } : {};
  }

  private seatOf(userId: string): string | null {
    const seat = Object.entries(this.record!.players).find(([, player]) => player.userId === userId);
    return seat?.[0] ?? null;
  }

  private isFlooding(socket: WebSocket): boolean {
    const second = Math.floor(Date.now() / 1000);
    const rate = this.messageRates.get(socket);
    const count = rate?.second === second ? rate.count + 1 : 1;
    this.messageRates.set(socket, { second, count });
    return count > MAX_MESSAGES_PER_SECOND;
  }
}

const attachmentOf = (socket: WebSocket): Attachment => socket.deserializeAttachment() as Attachment;

const accepted = (clientCmdId: string, seq: number): Ack =>
  ({ type: 'CMD_ACK', clientCmdId, seq, accepted: true });

function parse(raw: string | ArrayBuffer): unknown {
  if (typeof raw !== 'string' || new TextEncoder().encode(raw).length > MAX_MESSAGE_BYTES) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/** A socket can close at any moment, and one player's must not disturb the rest. */
function send(socket: WebSocket, message: S2C): void {
  try {
    socket.send(JSON.stringify(message));
  } catch {
    // Its close event follows.
  }
}

function close(socket: WebSocket, code: CloseCode | number, reason: string): void {
  try {
    socket.close(code, reason);
  } catch {
    // Already closed.
  }
}
