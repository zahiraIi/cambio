import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { applyCommand, createRoom, type EngineCommand, projectForSeat, type RoomState } from '@cambio/engine';
import { describe, expect, it } from 'vitest';
import { CLIPS, cuesFor } from '../src/game/sounds.ts';

interface Step { before: RoomState; after: RoomState; log: Parameters<typeof cuesFor>[2] }
const step = (s: RoomState, seatId: string | null, cmd: object): Step => {
  const full = { clientCmdId: randomUUID(), expectedSeq: s.seq, ...cmd } as unknown as EngineCommand;
  const nowMs = seatId ? 0 : s.deadlineMs!;
  const r = applyCommand(s, full, { seatId, nowMs, seed: '07'.repeat(32), joiner: { displayName: `${seatId}`, cosmetics: null } });
  if (!r.ok) throw new Error(`${JSON.stringify(cmd)}: ${r.reason}`);
  return { before: s, after: r.nextState, log: r.events.flatMap((e) => ('entry' in e ? [e.entry] : [])) };
};
const heard = ({ before, after, log }: Step, seatId = 'ana') =>
  cuesFor(projectForSeat(before, seatId, 0), projectForSeat(after, seatId, 0), log);
const sounds = (s: Step, seatId?: string) => heard(s, seatId).map((cue) => cue.sound);

const lobby = () => step(step(createRoom('m'), 'ana', { type: 'JOIN_SEAT' }).after, 'ben', { type: 'JOIN_SEAT' }).after;
const deal = () => step(lobby(), 'ana', { type: 'START_GAME' });
const begin = () => step(deal().after, null, { type: 'TIMEOUT' });
/** Ana has drawn `rank`, and Ben's first card is a 5. */
const drawn = (rank = '5') => {
  const s = structuredClone(begin().after);
  Object.assign(s.deck.at(-1)!, { rank, suit: 'S' });
  s.seats.forEach((seat) => seat.slots.forEach((card, i) => Object.assign(card!, { rank: i === 0 ? '5' : '2' })));
  return step(s, 'ana', { type: 'DRAW_DECK' });
};
const snap = (s: RoomState, slot: number) => step(s, 'ben', {
  type: 'SNAP_ATTEMPT', targetSeatId: 'ben', targetSlotIndex: slot,
  targetCardId: s.seats[1]!.slots[slot]!.id, discardSeq: s.snapWindow!.discardSeq,
});

describe('sounds', () => {
  it('deal one card at a time', () => {
    const cues = heard(deal());
    expect(cues.map((c) => c.sound)).toEqual(Array(8).fill('slide'));
    expect(new Set(cues.map((c) => c.delayMs)).size).toBe(8);
  });

  it('chime only for the player whose turn begins', () => {
    expect(sounds(begin())).toEqual(['turn']);
    expect(sounds(begin(), 'ben')).toEqual([]);
    const discard = step(drawn().after, 'ana', { type: 'DISCARD_DRAWN' });
    expect(sounds(discard, 'ben')).toEqual(['place', 'turn']);
    expect(sounds(discard)).toEqual(['place']);
  });

  it('do not chime again when a snap interrupts your turn', () => {
    const s = step(drawn().after, 'ana', { type: 'DISCARD_DRAWN' }).after;
    expect(sounds(snap(s, 0), 'ben')).toEqual(['slap']);
    expect(sounds(snap(s, 1), 'ben')).toEqual(['wrong', 'slide']);
  });

  it('follow a card being drawn and kept', () => {
    expect(sounds(drawn())).toEqual(['slide']);
    expect(sounds(step(drawn().after, 'ana', { type: 'SWAP_DRAWN_WITH_SLOT', slotIndex: 0 }))).toEqual(['slide', 'place', 'place']);
  });

  it('call Cambio, then tell each player how it ended', () => {
    const called = step(begin().after, 'ana', { type: 'CALL_CAMBIO' });
    expect(sounds(called)).toEqual(['cambio']);
    const s = structuredClone(called.after);
    s.seats.forEach((seat, i) => seat.slots.forEach((card) => Object.assign(card!, { rank: i === 0 ? 'A' : '9', suit: 'S' })));
    Object.assign(s.deck.at(-1)!, { rank: '6', suit: 'S' });
    const end = step(step(s, 'ben', { type: 'DRAW_DECK' }).after, 'ben', { type: 'DISCARD_DRAWN' });
    expect(sounds(end)).toEqual(['place']);
    const over = step(end.after, null, { type: 'TIMEOUT' });
    expect(over.after.phase).toBe('SHOWDOWN');
    expect(sounds(over)).toEqual(['fan', 'win']);
    expect(sounds(over, 'ben')).toEqual(['fan', 'lose']);
  });

  it('have a file for every recording', () => {
    for (const file of Object.values(CLIPS).flat()) {
      expect(existsSync(new URL(`../public/sounds/${file}.mp3`, import.meta.url)), file).toBe(true);
    }
  });
});
