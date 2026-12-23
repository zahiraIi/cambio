import { decideSnap, decideTurn, observe, type BotMemory } from '../src/bot.ts';
import { projectForSeat } from '../src/projection.ts';
import type { Difficulty, RoomState } from '../src/types.ts';
import { type Move, mustWait, type Rng } from './random.ts';

/** Drives bots as a host would: observe every state, and consider each snap window once. */
export class BotTable {
  private memories = new Map<string, BotMemory>();
  private consideredSnap = new Map<string, number>();

  constructor(private difficulties: Record<string, Difficulty>, private rng: Rng) {}

  observe(s: RoomState, nowMs: number): void {
    for (const [seatId, difficulty] of Object.entries(this.difficulties)) {
      const view = projectForSeat(s, seatId, nowMs);
      this.memories.set(seatId, observe(this.memories.get(seatId) ?? {}, view, difficulty, this.rng));
    }
  }

  memory(seatId: string): BotMemory {
    return this.memories.get(seatId) ?? {};
  }

  next(s: RoomState, nowMs: number): Move | null {
    const seatIds = Object.keys(this.difficulties);
    const first = Math.floor(this.rng() * seatIds.length);
    const order = [...seatIds.slice(first), ...seatIds.slice(0, first)];
    if (s.snapWindow && s.phase !== 'GIVE') {
      for (const seat of order) {
        if (this.consideredSnap.get(seat) === s.snapWindow.discardSeq) continue;
        // Real bots never miss, but here random moves are made for them too.
        if (mustWait(s, s.seats.find((x) => x.seatId === seat)!, nowMs)) continue;
        this.consideredSnap.set(seat, s.snapWindow.discardSeq);
        const cmd = decideSnap(
          projectForSeat(s, seat, nowMs), this.memory(seat), this.difficulties[seat]!, this.rng,
        );
        if (cmd) return { seat, cmd };
      }
    }
    for (const seat of order) {
      const cmd = decideTurn(projectForSeat(s, seat, nowMs), this.memory(seat));
      if (cmd) return { seat, cmd };
    }
    return null;
  }
}
