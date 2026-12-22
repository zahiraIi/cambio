import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import type { EngineCommand, Phase, RoomState } from '@cambio/engine';
import { applyCommand } from '@cambio/engine';
import type { RecordStore, RoomRecord } from '../src/record.ts';
import type { CambioRoom } from '../src/room.ts';
import { createRoom, TestClient } from './client.ts';

/** The private fields tests are allowed to reach. */
export interface Insides {
  now: () => number;
  record: RoomRecord | null;
  store: RecordStore;
}

export const stubFor = (code: string) => env.ROOMS.get(env.ROOMS.idFromName(code));

export const inside = <T>(code: string, run: (room: Insides, ctx: DurableObjectState) => T | Promise<T>): Promise<T> =>
  runInDurableObject(stubFor(code), (room: CambioRoom, ctx) => run(room as unknown as Insides, ctx)) as Promise<T>;

export const readRecord = (code: string): Promise<RoomRecord> =>
  inside(code, (room) => structuredClone(room.record!));
export const readState = async (code: string): Promise<RoomState> => (await readRecord(code)).state;

/** Replaces a room's state as if play had reached it, saved to disk. */
export const setState = (code: string, change: (state: RoomState) => RoomState): Promise<RoomState> =>
  inside(code, (room) => {
    room.record!.state = change(room.record!.state);
    room.store.save(room.record!);
    return structuredClone(room.record!.state);
  });

export function step(state: RoomState, seatId: string | null, cmd: object, nowMs: number): RoomState {
  const full = { clientCmdId: crypto.randomUUID(), expectedSeq: state.seq, ...cmd } as unknown as EngineCommand;
  const r = applyCommand(state, full, { seatId, nowMs });
  if (!r.ok) throw new Error(`${JSON.stringify(cmd)}: ${r.reason}`);
  return r.nextState;
}

/** Plays legal moves until a phase is reached. Snaps are aimed at real matches. */
export function playUntil(start: RoomState, phase: Phase): RoomState {
  let s = start;
  for (let i = 0; i < 5000 && s.phase !== phase; i++) {
    const now = Date.now();
    const turn = s.turnSeatId;
    const actor = s.seats.find((x) => x.seatId === (s.give?.from ?? turn));
    const own = actor?.slots.findIndex((c) => c) ?? 0;
    if (s.phase === 'INIT_PEEK') s = step(s, null, { type: 'TIMEOUT' }, s.deadlineMs!);
    else if (s.phase === 'GIVE') s = step(s, s.give!.from, { type: 'GIVE_CARD', ownSlotIndex: own }, now);
    else if (s.phase === 'ABILITY') s = step(s, turn, { type: 'DECLINE_ABILITY' }, now);
    else if (s.phase === 'DECIDE') s = step(s, turn, { type: 'DISCARD_DRAWN', useAbility: phase === 'ABILITY' }, now);
    else if (s.phase === 'DRAW') {
      const window = s.snapWindow;
      const hit = phase !== 'GIVE' || !window || window.claimed ? undefined : s.seats
        .flatMap((x) => x.slots.map((card, slotIndex) => ({ x, card, slotIndex })))
        .find((t) => t.card?.rank === window.rank);
      const snapper = hit && s.seats.find((x) => x !== hit.x);
      if (hit && snapper) {
        s = step(s, snapper.seatId, {
          type: 'SNAP_ATTEMPT', targetSeatId: hit.x.seatId, targetSlotIndex: hit.slotIndex,
          targetCardId: hit.card!.id, discardSeq: window!.discardSeq,
        }, now);
      } else {
        s = step(s, turn, { type: phase === 'SHOWDOWN' && !s.cambio ? 'CALL_CAMBIO' : 'DRAW_DECK' }, now);
      }
    } else throw new Error(`cannot play on from ${s.phase}`);
  }
  if (s.phase !== phase) throw new Error(`never reached ${phase}`);
  return s;
}

/** A room whose named players have joined, in seat order. */
export async function seatedRoom(...names: string[]): Promise<{ code: string; clients: TestClient[] }> {
  const code = await createRoom();
  const clients: TestClient[] = [];
  for (const name of names) {
    const client = await TestClient.connect(code, name);
    client.send({ type: 'JOIN_SEAT' });
    await client.next('STATE_SNAPSHOT');
    clients.push(client);
  }
  await Promise.all(clients.map((c) => c === clients.at(-1) ? null
    : c.next('STATE_PATCH', (m) => m.view.seats.length === names.length)));
  return { code, clients };
}

export async function startedRoom(...names: string[]): Promise<{ code: string; clients: TestClient[] }> {
  const room = await seatedRoom(...names);
  room.clients[0]!.send({ type: 'START_GAME' });
  await Promise.all(room.clients.map((c) => c.next('STATE_PATCH', (m) => m.view.phase === 'INIT_PEEK')));
  return room;
}

/** Sets the room's clock. A restart puts the real one back. */
export const setClock = (code: string, nowMs: number): Promise<void> =>
  inside(code, (room) => {
    room.now = () => nowMs;
  });

export const alarmTime = (code: string): Promise<number | null> => inside(code, (_room, ctx) => ctx.storage.getAlarm());

/** Moves the clock to the room's alarm and fires it. Returns the new time. */
export async function advance(code: string, lateByMs = 0): Promise<number> {
  const at = await alarmTime(code);
  if (at === null) throw new Error('no alarm set');
  await setClock(code, at + lateByMs);
  await runDurableObjectAlarm(stubFor(code));
  return at + lateByMs;
}
