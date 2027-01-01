import type { LogType } from '@cambio/engine';
import type { RoomRecord } from './record.ts';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

export const DELAYS = {
  botTurnMinMs: 1 * SECOND,
  botTurnMaxMs: 2 * SECOND,
  /** Between the cards bots look at before play begins. */
  botLookMs: 0.4 * SECOND,
  /** Added to the next bot's turn, so people can follow what just happened. */
  watchMs: {
    GAME_STARTED: 2 * SECOND,
    BLIND_SWAPPED: 1.5 * SECOND, KING_SWAPPED: 1.5 * SECOND, SNAPPED: 1 * SECOND, SNAP_FAILED: 1 * SECOND,
    GAVE_CARD: 0.8 * SECOND, PEEKED: 0.8 * SECOND,
  } as Partial<Record<LogType, number>>,
  /** Gives people the first chance to snap. Bots do not draw any sooner either. */
  botSnapMs: 1.5 * SECOND,
  /** How long a lobby waits for people who are not connected. Long enough to go and send someone the link. */
  lobbyAwayMs: 10 * MINUTE,
  /** How long a match outlives its last connected human. */
  emptyRoomMs: 2 * MINUTE,
  /** How long a lobby may go without starting. */
  lobbyMs: 2 * HOUR,
  /** A match nobody moves in would otherwise time out turns forever. */
  idleMatchMs: 30 * MINUTE,
  finishedRoomMs: 30 * MINUTE,
  retryMinMs: 2 * SECOND,
  retryMaxMs: 1 * HOUR,
  retryForMs: 72 * HOUR,
} as const;

/** Something the room must do at a set time. */
export type Due =
  | { kind: 'TIMEOUT' | 'BOT_TURN' | 'BOT_SNAP' | 'CLOSE' | 'SETTLE'; atMs: number }
  | { kind: 'FREE_SEAT'; atMs: number; seatId: string };

/** The earliest thing due. A room has one alarm, which is always set for this. */
export function nextDue(record: RoomRecord): Due | null {
  const { state, bots, settlement } = record;
  const due: Due[] = [];
  if (state.deadlineMs !== null) due.push({ kind: 'TIMEOUT', atMs: state.deadlineMs });
  // Before a turn due at the same moment, whose draw would end snapping.
  if (bots.snap) due.push({ kind: 'BOT_SNAP', atMs: bots.snap.atMs });
  if (bots.turn) due.push({ kind: 'BOT_TURN', atMs: bots.turn.atMs });
  if (settlement) due.push({ kind: 'SETTLE', atMs: settlement.nextAtMs });
  if (state.phase === 'LOBBY') {
    for (const [seatId, sinceMs] of Object.entries(record.awaySinceMs)) {
      due.push({ kind: 'FREE_SEAT', atMs: sinceMs + DELAYS.lobbyAwayMs, seatId });
    }
  }
  const closeAtMs = closesAt(record);
  if (closeAtMs !== null) due.push({ kind: 'CLOSE', atMs: closeAtMs });
  return due.reduce<Due | null>((first, d) => (!first || d.atMs < first.atMs ? d : first), null);
}

function closesAt(record: RoomRecord): number | null {
  // An undelivered result keeps its room.
  if (record.settlement) return null;
  const { emptySinceMs, finishedAtMs, lastHumanMoveMs, state } = record;
  const times: number[] = [];
  if (emptySinceMs !== null) times.push(emptySinceMs + (state.phase === 'LOBBY' ? DELAYS.lobbyAwayMs : DELAYS.emptyRoomMs));
  if (state.phase === 'LOBBY') times.push(record.createdAtMs + DELAYS.lobbyMs);
  if (finishedAtMs !== null) times.push(finishedAtMs + DELAYS.finishedRoomMs);
  else if (state.phase !== 'LOBBY' && lastHumanMoveMs !== null) times.push(lastHumanMoveMs + DELAYS.idleMatchMs);
  return times.length > 0 ? Math.min(...times) : null;
}
