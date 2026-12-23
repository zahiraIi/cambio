import { abortAllDurableObjects, runDurableObjectAlarm } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRoom, TestClient } from './client.ts';
import {
  advance, alarmTime, inside, playUntil, readRecord, readState, seatedRoomAt, setClock, setState, startedRoom, startedRoomAt, stubFor, until,
} from './rooms.ts';

const START = 5_000_000_000_000;
const MINUTE = 60_000;

afterEach(() => vi.restoreAllMocks());

/** Fires the alarm as if the room's clock read `nowMs`, whatever it was set for. */
async function alarmAt(code: string, nowMs: number): Promise<void> {
  await setClock(code, nowMs);
  await runDurableObjectAlarm(stubFor(code));
}
const isOpen = (code: string) => inside(code, (room) => room.record !== null);
async function leave(code: string, c: TestClient): Promise<void> {
  const { viewerSeatId } = c.view;
  c.socket.close(1000);
  await until(async () => viewerSeatId in (await readRecord(code)).awaySinceMs);
}
/** Ends a match by letting the last chance to snap after a Cambio call run out. */
async function finish(code: string, webApiUrl: string): Promise<void> {
  await inside(code, (room) => {
    room.env = { ...room.env, WEB_API_URL: webApiUrl };
  });
  await setState(code, (s) => ({
    ...playUntil(s, 'DRAW'), phase: 'LAST_SNAP', turnSeatId: null, deadlineMs: START,
    cambio: { callerSeatId: s.seats[1]!.seatId, turnsLeft: 0 },
  }));
  await setClock(code, START);
  await inside(code, (_room, ctx) => ctx.storage.setAlarm(START));
}

describe('leaving', () => {
  it('holds a lobby seat for 10 min', async () => {
    const { code, clients: [ana, ben] } = await seatedRoomAt(START, 'ana', 'ben');
    await leave(code, ana!);
    await alarmAt(code, START + 10 * MINUTE - 1);
    expect((await readState(code)).seats).toHaveLength(2);
    await alarmAt(code, START + 10 * MINUTE);
    const patch = await ben!.next('STATE_PATCH', (m) => m.view.seats.length === 1);
    expect(patch.view.seats.map((s) => s.displayName)).toEqual(['ben']);
    // The seat is really free, and the remaining player now hosts.
    const back = await TestClient.connect(code, 'ana');
    back.send({ type: 'JOIN_SEAT' });
    await back.next('STATE_SNAPSHOT');
    await ben!.next('STATE_PATCH', (m) => m.view.seats.length === 2);
  });

  it('keeps the seat of a player who returns', async () => {
    const { code, clients: [ana] } = await seatedRoomAt(START, 'ana', 'ben');
    await leave(code, ana!);
    await (await TestClient.connect(code, 'ana')).next('STATE_SNAPSHOT');
    await alarmAt(code, START + MINUTE);
    expect((await readRecord(code))).toMatchObject({ awaySinceMs: {}, state: { seats: [{}, {}] } });
  });

  it('stays present while another tab is open', async () => {
    const { code, clients: [ana, ben] } = await seatedRoomAt(START, 'ana', 'ben');
    const tab = await TestClient.connect(code, 'ana');
    await tab.next('STATE_SNAPSHOT');
    ana!.socket.close(1000);
    await leave(code, ben!);
    expect(Object.keys((await readRecord(code)).awaySinceMs)).toEqual([ben!.view.viewerSeatId]);
  });

  it('keeps seats once a match has started', async () => {
    const { code, clients: [ana] } = await startedRoomAt(START, 'ana', 'ben');
    await leave(code, ana!);
    await alarmAt(code, START + MINUTE);
    expect((await readState(code)).seats).toHaveLength(2);
  });

  it('lets a player back in when saving fails', async () => {
    const { code, clients: [ana] } = await startedRoomAt(START, 'ana', 'ben');
    await leave(code, ana!);
    await inside(code, (room) => {
      room.store.save = () => { throw new Error('SQLITE_FULL'); };
    });
    await (await TestClient.connect(code, 'ana')).next('STATE_SNAPSHOT');
    expect((await readRecord(code)).awaySinceMs).toEqual({});
  });

  it('counts absent players after a restart', async () => {
    const { code } = await startedRoom('ana', 'ben');
    const before = Date.now();
    await abortAllDurableObjects();
    const record = await readRecord(code);
    expect(Object.keys(record.awaySinceMs)).toHaveLength(2);
    expect(record.emptySinceMs).toBeGreaterThanOrEqual(before);
    await (await TestClient.connect(code, 'ana')).next('STATE_SNAPSHOT');
    const after = await readRecord(code);
    expect(Object.keys(after.awaySinceMs)).toHaveLength(1);
    expect(after.emptySinceMs).toBeNull();
  });
});

describe('closing rooms', () => {
  it('closes an abandoned match after 2 min', async () => {
    const send = vi.spyOn(globalThis, 'fetch');
    const { code, clients } = await startedRoomAt(START, 'ana', 'ben');
    for (const c of clients) await leave(code, c);
    await alarmAt(code, START + 2 * MINUTE - 1);
    expect(await isOpen(code)).toBe(true);
    await alarmAt(code, START + 2 * MINUTE);
    expect(await isOpen(code)).toBe(false);
    expect(await alarmTime(code)).toBeNull();
    expect(await inside(code, (_room, ctx) =>
      ctx.storage.sql.exec("SELECT name FROM sqlite_master WHERE name = 'room'").toArray())).toEqual([]);
    expect(send).not.toHaveBeenCalled();
    expect(await (await TestClient.connect(code, 'ana')).closed).toEqual({ code: 4404 });
  });

  it('keeps a match someone returns to', async () => {
    const { code, clients } = await startedRoomAt(START, 'ana', 'ben');
    for (const c of clients) await leave(code, c);
    await setClock(code, START + 2 * MINUTE - 1000);
    await (await TestClient.connect(code, 'ben')).next('STATE_SNAPSHOT');
    await alarmAt(code, START + 5 * MINUTE);
    expect(await isOpen(code)).toBe(true);
  });

  it('keeps a waiting room for 10 min while everyone is away', async () => {
    const { code, clients: [ana] } = await seatedRoomAt(START, 'ana');
    await leave(code, ana!);
    await alarmAt(code, START + 10 * MINUTE - 1);
    expect(await isOpen(code)).toBe(true);
    await alarmAt(code, START + 10 * MINUTE);
    expect(await isOpen(code)).toBe(false);
  });

  it('closes an unused room after 10 min', async () => {
    const code = await createRoom();
    const { createdAtMs } = await readRecord(code);
    await alarmAt(code, createdAtMs + 10 * MINUTE - 1);
    expect(await isOpen(code)).toBe(true);
    await alarmAt(code, createdAtMs + 10 * MINUTE);
    expect(await isOpen(code)).toBe(false);
  });

  it('closes a match nobody has moved in for 30 min', async () => {
    const { code, clients: [ana] } = await startedRoomAt(START, 'ana', 'ben');
    await alarmAt(code, START + 30 * MINUTE - 1);
    expect(await isOpen(code)).toBe(true);
    await alarmAt(code, START + 30 * MINUTE);
    expect(await ana!.closed).toEqual({ code: 4410 });
  });

  it('closes a lobby that never starts after 2 h', async () => {
    const { code, clients: [ana] } = await seatedRoomAt(START, 'ana', 'ben');
    expect(await alarmTime(code)).toBe(START + 120 * MINUTE);
    await alarmAt(code, START + 120 * MINUTE - 1);
    expect(await isOpen(code)).toBe(true);
    await alarmAt(code, START + 120 * MINUTE);
    expect(await ana!.closed).toEqual({ code: 4410 });
  });

  it('tries again when a room cannot be deleted', async () => {
    const code = await createRoom();
    const closeAtMs = (await readRecord(code)).createdAtMs + 10 * MINUTE;
    await inside(code, (_room, ctx) => {
      const { deleteAll } = ctx.storage;
      ctx.storage.deleteAll = async () => {
        ctx.storage.deleteAll = deleteAll;
        throw new Error('SQLITE_FULL');
      };
    });
    await alarmAt(code, closeAtMs);
    expect(await isOpen(code)).toBe(true);
    expect(await alarmTime(code)).toBe(closeAtMs + 30_000);
    await alarmAt(code, closeAtMs + 30_000);
    expect(await isOpen(code)).toBe(false);
  });

  it('can reuse the code of a closed room', async () => {
    const code = await createRoom();
    await alarmAt(code, (await readRecord(code)).createdAtMs + 10 * MINUTE);
    expect(await stubFor(code).create(code, { jokers: true })).toBe(true);
  });
});

describe('results', () => {
  it('delivers once, then closes a finished room', async () => {
    const send = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(null, { status: 200 }));
    const { code, clients: [ana, ben] } = await startedRoomAt(START, 'ana', 'ben');
    await finish(code, 'https://accounts.example');
    await alarmAt(code, START);
    expect(send).toHaveBeenCalledTimes(1);
    expect((await readRecord(code)).settlement).toBeNull();
    await alarmAt(code, START + MINUTE);
    expect(send).toHaveBeenCalledTimes(1);

    await leave(code, ana!);
    await leave(code, ben!);
    await alarmAt(code, START + 3 * MINUTE - 1);
    expect(await isOpen(code)).toBe(true);
    await alarmAt(code, START + 3 * MINUTE);
    expect(await isOpen(code)).toBe(false);
  });

  it('closes a finished room at 30 min regardless', async () => {
    const { code, clients: [ana] } = await startedRoomAt(START, 'ana', 'ben');
    await finish(code, '');
    await alarmAt(code, START + 30 * MINUTE - 1);
    expect(await isOpen(code)).toBe(true);
    await alarmAt(code, START + 30 * MINUTE);
    expect(await ana!.closed).toEqual({ code: 4410 });
  });

  it('skips without a URL', async () => {
    const send = vi.spyOn(globalThis, 'fetch');
    const { code } = await startedRoomAt(START, 'ana', 'ben');
    await finish(code, '');
    await alarmAt(code, START);
    expect(await readRecord(code)).toMatchObject({ settlement: null, finishedAtMs: START, state: { phase: 'SHOWDOWN' } });
    expect(send).not.toHaveBeenCalled();
  });

  it('delivers after an outage, across a restart', async () => {
    const posts: { body: string; signature: string | null }[] = [];
    const outcomes = [() => new Response(null, { status: 500 }), () => { throw new Error('offline'); }, () => new Response(null, { status: 200 })];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const request = new Request(input, init);
      posts.push({ body: await request.text(), signature: request.headers.get('X-Cambio-Signature') });
      return outcomes[posts.length - 1]!();
    });
    const { code } = await startedRoomAt(START, 'ana', 'ben');
    const configure = () => inside(code, (room) => {
      room.env = { ...room.env, WEB_API_URL: 'https://accounts.example' };
    });
    await finish(code, 'https://accounts.example');
    await alarmAt(code, START);
    expect((await readRecord(code)).settlement).toMatchObject({ attempts: 1, nextAtMs: START + 2000 });
    await abortAllDurableObjects();
    await configure();
    await alarmAt(code, START + 2000);
    expect((await readRecord(code)).settlement).toMatchObject({ attempts: 2, nextAtMs: START + 6000 });
    await alarmAt(code, START + 6000);
    // Nobody came back after the restart, so delivery was all that kept the room open.
    expect(await isOpen(code)).toBe(false);
    expect(posts).toHaveLength(3);
    expect(new Set(posts.map((p) => JSON.stringify(p))).size).toBe(1);
    expect(JSON.parse(posts[0]!.body)).toMatchObject({ roomCode: code, mode: 'ranked', participants: [{ userId: 'ana' }, { userId: 'ben' }] });
  });

  it('keeps an undelivered result, then gives up after 3 days', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(null, { status: 500 }));
    const { code } = await startedRoomAt(START, 'ana', 'ben');
    await finish(code, 'https://accounts.example');
    await alarmAt(code, START);
    await alarmAt(code, START + 60 * MINUTE);
    expect((await readRecord(code)).settlement).not.toBeNull();
    let nowMs = START + 60 * MINUTE;
    for (let i = 0; i < 200 && await isOpen(code); i++) nowMs = await advance(code);
    expect(await isOpen(code)).toBe(false);
    expect(nowMs - START).toBeGreaterThanOrEqual(72 * 60 * MINUTE);
    expect(nowMs - START).toBeLessThan(74 * 60 * MINUTE);
  });
});
