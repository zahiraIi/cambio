import type { BotAction, BotMemory, GameConfig, MoveLogEntry, RoomState } from '@cambio/engine';
import { createRoom } from '@cambio/engine';
import type { Player } from './auth.ts';

export interface BotPlan {
  seatId: string;
  atMs: number;
  /** What the plan responds to. A different key means the situation has changed. */
  key: string;
  /** A snap is fixed when planned. A turn is decided when it is due. */
  cmd: BotAction | null;
}

/** Everything a room must remember. Saved as one row, so its parts cannot disagree. */
export interface RoomRecord {
  version: 1;
  roomCode: string;
  createdAtMs: number;
  state: RoomState;
  log: MoveLogEntry[];
  /** Humans by seat id. */
  players: Record<string, Player>;
  /** Accepted commands by user id, newest last. */
  acks: Record<string, Array<{ clientCmdId: string; seq: number }>>;
  /** When each disconnected human was last seen, by seat id. */
  awaySinceMs: Record<string, number>;
  /** Since when no human has been connected. */
  emptySinceMs: number | null;
  /** When a human last had a command accepted. */
  lastHumanMoveMs: number | null;
  finishedAtMs: number | null;
  /** The table opened to play again. */
  nextRoomCode?: string;
  bots: {
    memories: Record<string, BotMemory>;
    turn: BotPlan | null;
    snap: BotPlan | null;
    /** The last discard bots considered snapping. They get one chance at each. */
    consideredDiscardSeq: number | null;
  };
  /** A result waiting to reach the accounts service. */
  settlement: { body: string; attempts: number; nextAtMs: number; firstAtMs: number } | null;
}

export function newRecord(roomCode: string, config: Partial<GameConfig>, nowMs: number): RoomRecord {
  return {
    version: 1,
    roomCode,
    createdAtMs: nowMs,
    state: createRoom(crypto.randomUUID(), config),
    log: [],
    players: {},
    acks: {},
    awaySinceMs: {},
    emptySinceMs: nowMs,
    lastHumanMoveMs: null,
    finishedAtMs: null,
    bots: { memories: {}, turn: null, snap: null, consideredDiscardSeq: null },
    settlement: null,
  };
}

export class RecordStore {
  constructor(private readonly storage: DurableObjectStorage) {}

  /** Null for a room that was never created. Probing one writes nothing. */
  load(): RoomRecord | null {
    if (!this.hasTable()) return null;
    const [row] = this.storage.sql.exec<{ record: string }>('SELECT record FROM room').toArray();
    return row ? JSON.parse(row.record) as RoomRecord : null;
  }

  /** Returns the number of rows written, which the free plan limits. */
  save(record: RoomRecord): number {
    if (!this.hasTable()) {
      this.storage.sql.exec(
        'CREATE TABLE room (id INTEGER PRIMARY KEY CHECK (id = 1), record TEXT NOT NULL)',
      );
    }
    return this.storage.sql.exec(
      'INSERT INTO room (id, record) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET record = excluded.record',
      JSON.stringify(record),
    ).rowsWritten;
  }

  private hasTable(): boolean {
    return this.storage.sql.exec("SELECT 1 FROM sqlite_master WHERE name = 'room'").toArray().length > 0;
  }
}
