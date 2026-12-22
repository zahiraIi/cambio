import type { RoomRecord } from './record.ts';

export const DELAYS = {
  botTurnMinMs: 1000,
  botTurnMaxMs: 2000,
  /** Gives people the first chance to snap. */
  botSnapMs: 1500,
} as const;

/** Something the room must do at a set time. */
export interface Due {
  kind: 'TIMEOUT' | 'BOT_TURN' | 'BOT_SNAP';
  atMs: number;
}

/** The earliest thing due. A room has one alarm, which is always set for this. */
export function nextDue(record: RoomRecord): Due | null {
  const { state, bots } = record;
  const due: Due[] = [];
  if (state.deadlineMs !== null) due.push({ kind: 'TIMEOUT', atMs: state.deadlineMs });
  if (bots.turn) due.push({ kind: 'BOT_TURN', atMs: bots.turn.atMs });
  if (bots.snap) due.push({ kind: 'BOT_SNAP', atMs: bots.snap.atMs });
  return due.reduce<Due | null>((first, d) => (!first || d.atMs < first.atMs ? d : first), null);
}
