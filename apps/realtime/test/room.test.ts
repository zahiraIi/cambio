import { abortAllDurableObjects, evictDurableObject, runDurableObjectAlarm } from 'cloudflare:test';
import type { Phase } from '@cambio/engine';
import { projectForSeat } from '@cambio/engine';
import { exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { BASE, createRoom, mintToken, TestClient } from './client.ts';
import { inside, playUntil, readState, seatedRoom, setState, startedRoom, stubFor } from './rooms.ts';

const quiet = () => new Promise((resolve) => setTimeout(resolve, 50));
const count = (c: TestClient, type: string) => c.received.filter((m) => m.type === type).length;

describe('joining and playing', () => {
  it('seats players and starts a match', async () => {
    const { clients } = await startedRoom('ana', 'ben');
    for (const c of clients) for (const slotIndex of [0, 3]) c.send({ type: 'PEEK_INITIAL', slotIndex });
    for (const c of clients) {
      await c.next('STATE_PATCH', (m) => m.view.seats.every((x) => x.seatId !== c.view.viewerSeatId
        || x.slots.filter((slot) => slot?.card).length === 2));
      const mine = c.view.viewerSeatId;
      const faces = c.view.seats.flatMap((s) => s.slots.flatMap((slot) => (slot?.card ? [`${s.seatId}:${slot.slotIndex}`] : [])));
      expect(faces).toEqual([`${mine}:0`, `${mine}:3`]);
      const peeks = c.received.filter((m) => m.type === 'PEEK_REVEAL');
      expect(peeks.map((p) => [p.seatId, p.slotIndex])).toEqual([[mine, 0], [mine, 3]]);
    }
    expect(clients[0]!.view.seats.map((s) => s.displayName)).toEqual(['ana', 'ben']);
  });

  it('acknowledges then broadcasts', async () => {
    const { clients: [ana, ben] } = await startedRoom('ana', 'ben');
    const types = ana!.received.map((m) => m.type);
    expect(types.lastIndexOf('CMD_ACK')).toBeLessThan(types.lastIndexOf('STATE_PATCH'));
    expect(ben!.received.at(-1)).toMatchObject({ type: 'STATE_PATCH', events: [{ type: 'GAME_STARTED' }] });
  });

  it('rejects without broadcasting', async () => {
    const { code, clients: [ana, ben] } = await startedRoom('ana', 'ben');
    const s = await setState(code, (x) => playUntil(x, 'DRAW'));
    const before = [count(ana!, 'STATE_PATCH'), count(ben!, 'STATE_PATCH')];
    const id = ben!.send({ type: 'DRAW_DECK', expectedSeq: s.seq });
    expect(await ben!.next('CMD_ACK', (m) => m.clientCmdId === id))
      .toMatchObject({ accepted: false, reason: 'NOT_YOUR_TURN', seq: s.seq });
    await quiet();
    expect([count(ana!, 'STATE_PATCH'), count(ben!, 'STATE_PATCH')]).toEqual(before);
    expect((await readState(code)).seq).toBe(s.seq);
  });

  it('hides account ids', async () => {
    const { clients } = await startedRoom('account-ana', 'account-ben');
    const patches = clients.flatMap((c) => c.received).map((m) => JSON.stringify(m));
    // Display names reuse the account name in this helper, so only names may contain it.
    for (const text of patches) expect(text.replaceAll(/"displayName":"[^"]*"/g, '')).not.toContain('account-');
  });

  it('never forwards client identity', async () => {
    const code = await createRoom();
    const forged = encodeURIComponent(JSON.stringify({ userId: 'eve', displayName: 'Eve', isGuest: false, cosmetics: null }));
    const c = await TestClient.open(code, await mintToken(), { 'X-Cambio-Player': forged });
    c.send({ type: 'JOIN_SEAT' });
    expect((await c.next('STATE_SNAPSHOT')).view.seats[0]!.displayName).toBe('Ana');
  });

  it('seats one player once across tabs', async () => {
    const code = await createRoom();
    const [a, b] = [await TestClient.connect(code, 'ana'), await TestClient.connect(code, 'ana')];
    a.send({ type: 'JOIN_SEAT' });
    await Promise.all([a.next('STATE_SNAPSHOT'), b.next('STATE_SNAPSHOT')]);
    b.send({ type: 'JOIN_SEAT' });
    expect(await b.next('CMD_ACK')).toMatchObject({ accepted: false, reason: 'ALREADY_SEATED' });
  });

  it('ignores play from someone without a seat', async () => {
    const c = await TestClient.connect(await createRoom(), 'ana');
    c.send({ type: 'START_GAME' });
    expect(await c.next('CMD_ACK')).toMatchObject({ accepted: false, reason: 'NOT_SEATED' });
  });
});

describe('repeated commands', () => {
  it('applies a burst of duplicates once', async () => {
    const { code, clients: [ana] } = await seatedRoom('ana', 'ben');
    const { seq } = await readState(code);
    const clientCmdId = crypto.randomUUID();
    for (let i = 0; i < 10; i++) ana!.send({ type: 'START_GAME', clientCmdId, expectedSeq: seq });
    const acks = [];
    for (let i = 0; i < 10; i++) acks.push(await ana!.next('CMD_ACK', (m) => m.clientCmdId === clientCmdId));
    expect(acks.filter((a) => a.deduped)).toHaveLength(9);
    expect(acks.every((a) => a.accepted && a.seq === seq + 1)).toBe(true);
    expect((await readState(code)).seq).toBe(seq + 1);
  });

  it('answers a resend after a restart', async () => {
    const { code, clients: [ana] } = await startedRoom('ana', 'ben');
    const s = await setState(code, (x) => playUntil(x, 'DRAW'));
    const command = { type: 'DRAW_DECK', clientCmdId: crypto.randomUUID(), expectedSeq: s.seq };
    ana!.send(command);
    const first = await ana!.next('CMD_ACK', (m) => m.clientCmdId === command.clientCmdId);
    await abortAllDurableObjects();
    const back = await TestClient.connect(code, 'ana');
    back.send(command);
    expect(await back.next('CMD_ACK')).toEqual({ ...first, deduped: true });
    expect(await readState(code)).toMatchObject({ seq: s.seq + 1, phase: 'DECIDE' });
  });

  it('repeats a rejection', async () => {
    const { clients: [, ben] } = await seatedRoom('ana', 'ben');
    const command = { type: 'START_GAME', clientCmdId: crypto.randomUUID() };
    ben!.send(command);
    ben!.send(command);
    expect(await ben!.next('CMD_ACK', (m) => m.reason === 'NOT_HOST')).not.toHaveProperty('deduped');
    expect(await ben!.next('CMD_ACK')).toMatchObject({ reason: 'NOT_HOST', deduped: true });
  });

  it('does not share ids between players', async () => {
    const code = await createRoom();
    const clientCmdId = crypto.randomUUID();
    for (const name of ['ana', 'ben']) {
      const c = await TestClient.connect(code, name);
      c.send({ type: 'JOIN_SEAT', clientCmdId });
      expect(await c.next('CMD_ACK')).toMatchObject({ accepted: true });
    }
    expect((await readState(code)).seats).toHaveLength(2);
  });

  it('remembers the last 32 per player', async () => {
    const { code, clients: [ana] } = await seatedRoom('ana', 'ben');
    await inside(code, (room) => {
      const mine = room.record!.acks.ana!;
      while (mine.length < 32) mine.push({ clientCmdId: crypto.randomUUID(), seq: 1 });
    });
    ana!.send({ type: 'START_GAME' });
    await ana!.next('STATE_PATCH', (m) => m.view.phase === 'INIT_PEEK');
    expect(await inside(code, (room) => room.record!.acks.ana!.length)).toBe(32);
  });
});

describe('restarts', () => {
  it.each<Phase>(['LOBBY', 'INIT_PEEK', 'DRAW', 'DECIDE', 'ABILITY', 'GIVE', 'SHOWDOWN'])(
    'restores every phase after a restart: %s', async (phase) => {
      const { code } = phase === 'LOBBY' ? await seatedRoom('ana', 'ben') : await startedRoom('ana', 'ben');
      const s = await setState(code, (x) => playUntil(x, phase));
      const seatId = s.seats[1]!.seatId;
      const before = projectForSeat(s, seatId, Date.now());
      await abortAllDurableObjects();
      const back = await TestClient.connect(code, 'ben');
      const snapshot = await back.next('STATE_SNAPSHOT');
      expect(snapshot.view).toEqual(JSON.parse(JSON.stringify(before)));
      expect(snapshot.recentLog.length).toBeGreaterThan(0);
    },
  );

  it('keeps sockets through hibernation', async () => {
    const { code, clients: [ana, ben] } = await seatedRoom('ana', 'ben');
    await evictDurableObject(stubFor(code));
    ana!.send({ type: 'START_GAME' });
    await ben!.next('STATE_PATCH', (m) => m.view.phase === 'INIT_PEEK');
  });

  it('changes nothing when saving fails', async () => {
    const { code, clients: [ana, ben] } = await seatedRoom('ana', 'ben');
    const before = await readState(code);
    await inside(code, (room) => {
      const save = room.store.save;
      room.store.save = () => {
        room.store.save = save;
        throw new Error('SQLITE_FULL');
      };
    });
    const id = ana!.send({ type: 'START_GAME' });
    expect(await ana!.next('CMD_ACK', (m) => m.clientCmdId === id)).toMatchObject({ accepted: false, reason: 'UNAVAILABLE' });
    expect(await readState(code)).toEqual(before);
    ana!.send({ type: 'START_GAME', clientCmdId: id });
    await ben!.next('STATE_PATCH', (m) => m.view.phase === 'INIT_PEEK');
  });
});

describe('connections', () => {
  it('isolates a bad client', async () => {
    const { code, clients: [ana, ben] } = await seatedRoom('ana', 'ben');
    const bad = async (...texts: string[]) => {
      const c = await TestClient.connect(code, `bad-${crypto.randomUUID().slice(0, 8)}`);
      texts.forEach((t) => c.raw(t));
      return (await c.closed).code;
    };
    expect(await bad('junk')).toBe(4400);
    expect(await bad('{"type":"DRAW_DECK"}')).toBe(4400);
    expect(await bad(JSON.stringify({ type: 'PING', clientTs: 1, pad: 'x'.repeat(5000) }))).toBe(4400);
    // Enough that one clock second must see more than 20.
    expect(await bad(...Array<string>(45).fill('{"type":"PING","clientTs":1}'))).toBe(4429);
    const id = ben!.send({ type: 'GIVE_CARD', ownSlotIndex: 99 });
    expect(await ben!.next('CMD_ACK', (m) => m.clientCmdId === id)).toMatchObject({ accepted: false, reason: 'INVALID_COMMAND' });
    ana!.send({ type: 'START_GAME' });
    await ben!.next('STATE_PATCH', (m) => m.view.phase === 'INIT_PEEK');
  });

  it('ignores a client that will not hang up', async () => {
    const { code, clients: [ana] } = await seatedRoom('ana', 'ben');
    const bad = await TestClient.stubborn(code, 'bad');
    bad.send({ type: 'JOIN_SEAT' });
    await bad.next('STATE_SNAPSHOT');
    bad.raw('junk');
    expect(await bad.closed).toEqual({ code: 4400 });
    // It counts as gone at once, and nothing it sends is played.
    expect(Object.keys((await inside(code, (room) => room.record!.awaySinceMs)))).toEqual([bad.view.viewerSeatId]);
    const { seq } = await readState(code);
    bad.send({ type: 'START_GAME' });
    bad.send({ type: 'JOIN_SEAT' });
    await quiet();
    expect((await readState(code)).seq).toBe(seq);

    // Nor after the room has slept.
    await evictDurableObject(stubFor(code));
    bad.send({ type: 'START_GAME' });
    await quiet();
    expect((await readState(code)).seq).toBe(seq);

    // Its seat is freed while its socket lingers. Everyone else plays on.
    await inside(code, async (room) => {
      room.record!.awaySinceMs[bad.view.viewerSeatId] = 0;
    });
    await runDurableObjectAlarm(stubFor(code));
    await inside(code, (_room, ctx) => ctx.storage.setAlarm(Date.now() + 60_000));
    await runDurableObjectAlarm(stubFor(code));
    expect((await readState(code)).seats).toHaveLength(2);
    const late = await TestClient.connect(code, 'cat');
    late.send({ type: 'JOIN_SEAT' });
    await late.next('STATE_SNAPSHOT');
    const id = ana!.send({ type: 'START_GAME', expectedSeq: (await readState(code)).seq });
    expect(await ana!.next('CMD_ACK', (m) => m.clientCmdId === id)).toMatchObject({ accepted: true });
    for (const c of [ana!, late]) await c.next('STATE_PATCH', (m) => m.view.phase === 'INIT_PEEK');
  });

  it('turns away spectators when the match starts', async () => {
    const { code, clients: [ana] } = await seatedRoom('ana', 'ben');
    const watcher = await TestClient.connect(code, 'cat');
    ana!.send({ type: 'START_GAME' });
    expect(await watcher.closed).toEqual({ code: 4403 });
  });

  it('refuses a latecomer', async () => {
    const { code } = await startedRoom('ana', 'ben');
    expect(await (await TestClient.connect(code, 'cat')).closed).toEqual({ code: 4403 });
  });

  it('replaces a fourth connection', async () => {
    const { code, clients: [first] } = await seatedRoom('ana');
    for (let i = 0; i < 3; i++) await (await TestClient.connect(code, 'ana')).next('STATE_SNAPSHOT');
    expect(await first!.closed).toEqual({ code: 4409 });
  });

  it('answers ping without the room', async () => {
    const c = await TestClient.connect(await createRoom(), 'ana');
    const pong = new Promise((resolve) => c.socket.addEventListener('message', (e) => resolve(e.data)));
    c.raw('ping');
    expect(await pong).toBe('pong');
  });

  it('returns server time for PING', async () => {
    const c = await TestClient.connect(await createRoom(), 'ana');
    const before = Date.now();
    c.raw(JSON.stringify({ type: 'PING', clientTs: 7 }));
    const pong = await c.next('PONG');
    expect(pong.clientTs).toBe(7);
    expect(pong.serverTs).toBeGreaterThanOrEqual(before);
  });

  it('keeps the room itself unreachable from outside', async () => {
    expect((await exports.default.fetch(new Request(`${BASE}/room`))).status).toBe(404);
  });
});
