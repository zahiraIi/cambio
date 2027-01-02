import { describe, expect, it } from 'vitest';
import { TestClient } from './client.ts';
import { advance, inside, startedRoomAt, type TestRoom, until } from './rooms.ts';

const START = 5_000_000_000_000;
const MINUTE = 60_000;
const ROOMS = 25;
const NAMES = ['ana', 'ben', 'cat', 'dan'];
const SOCKETS = ROOMS * NAMES.length;

const startRooms = (): Promise<TestRoom[]> =>
  Promise.all(Array.from({ length: ROOMS }, () => startedRoomAt(START, ...NAMES)));

/** What the server itself holds for these rooms, in total. */
async function census(rooms: TestRoom[]) {
  const each = await Promise.all(rooms.map(({ code }) => inside(code, async (room, ctx) => ({
    sockets: ctx.getWebSockets().filter((socket) => socket.readyState === WebSocket.OPEN).length,
    away: Object.keys(room.record?.awaySinceMs ?? {}).length,
    rooms: room.record ? 1 : 0,
    saved: ctx.storage.sql.exec("SELECT name FROM sqlite_master WHERE name = 'room'").toArray().length,
    alarms: await ctx.storage.getAlarm() === null ? 0 : 1,
  }))));
  return each.reduce((a, b) => ({
    sockets: a.sockets + b.sockets, away: a.away + b.away, rooms: a.rooms + b.rooms,
    saved: a.saved + b.saved, alarms: a.alarms + b.alarms,
  }));
}

const PLAYING = { sockets: SOCKETS, away: 0, rooms: ROOMS, saved: ROOMS, alarms: ROOMS };
const DROPPED = { sockets: 0, away: SOCKETS, rooms: ROOMS, saved: ROOMS, alarms: ROOMS };
const GONE = { sockets: 0, away: 0, rooms: 0, saved: 0, alarms: 0 };

async function dropEveryone(rooms: TestRoom[]): Promise<void> {
  for (const { clients } of rooms) for (const client of clients) client.socket.close(1000);
  await until(async () => (await census(rooms)).away === SOCKETS);
}

/** Fires a room's own alarms, one after another, until it closes. Returns when that was. */
async function runUntilClosed({ code }: TestRoom): Promise<number> {
  for (let i = 0; i < 200; i++) {
    const nowMs = await advance(code);
    if (await inside(code, (room) => room.record === null)) return nowMs;
  }
  throw new Error('the room never closed');
}

describe('100 players dropping at once', () => {
  it('leaves no socket, saved room or alarm behind', async () => {
    const rooms = await startRooms();
    expect(await census(rooms)).toEqual(PLAYING);
    await dropEveryone(rooms);
    expect(await census(rooms)).toEqual(DROPPED);

    const closedAt = await Promise.all(rooms.map(runUntilClosed));
    expect(new Set(closedAt)).toEqual(new Set([START + 2 * MINUTE]));
    expect(await census(rooms)).toEqual(GONE);
  });

  it('gives everyone their seat back, with one socket each', async () => {
    const rooms = await startRooms();
    await dropEveryone(rooms);
    await Promise.all(rooms.flatMap(({ code, clients }) => clients.map(async (before, i) => {
      const back = await TestClient.connect(code, NAMES[i]!);
      const { view } = await back.next('STATE_SNAPSHOT');
      expect(view.viewerSeatId).toBe(before.view.viewerSeatId);
    })));
    expect(await census(rooms)).toEqual(PLAYING);
  });

  it('lets go of players who vanish without hanging up', async () => {
    const rooms = await startRooms();
    // Each player's place is taken by a connection that will never answer or close.
    await Promise.all(rooms.flatMap(({ code, clients }) => clients.map(async (client, i) => {
      await (await TestClient.stubborn(code, NAMES[i]!)).next('STATE_SNAPSHOT');
      client.socket.close(1000);
    })));
    await until(async () => (await census(rooms)).sockets === SOCKETS);
    // Nothing tells the server they have gone, so they still count as here.
    expect(await census(rooms)).toEqual(PLAYING);

    const closedAt = await Promise.all(rooms.map(runUntilClosed));
    // Timeouts play the turns until the limit on matches nobody moves in.
    expect(new Set(closedAt)).toEqual(new Set([START + 30 * MINUTE]));
    expect(await census(rooms)).toEqual(GONE);
    // Half an hour of turns at every table takes a slow machine more than the usual five seconds.
  }, 20_000);
});
