import { abortAllDurableObjects } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { TestClient } from './client.ts';
import { inside, playUntil, readRecord, readState, seatedRoom, setState, startedRoom } from './rooms.ts';

const over = (code: string) => setState(code, (s) => playUntil(s, 'SHOWDOWN'));
const seatId = (c: TestClient) => c.view.viewerSeatId;

describe('waiting room', () => {
  it('says who is away', async () => {
    const { code, clients: [ana, ben] } = await seatedRoom('ana', 'ben');
    ana!.socket.close(1000);
    expect((await ben!.next('STATE_PATCH', (m) => m.away!.length > 0)).away).toEqual([seatId(ana!)]);
    const back = await TestClient.connect(code, 'ana');
    expect((await back.next('STATE_SNAPSHOT')).away).toEqual([]);
    expect((await ben!.next('STATE_PATCH')).away).toEqual([]);
  });

  it('says nothing about it once the match starts', async () => {
    const { code, clients: [ana, ben] } = await startedRoom('ana', 'ben');
    expect(ana!.received.at(-1)).not.toHaveProperty('away');
    const before = ben!.received.length;
    ana!.socket.close(1000);
    await expect.poll(async () => Object.keys((await readRecord(code)).awaySinceMs)).toHaveLength(1);
    expect(ben!.received).toHaveLength(before);
  });

  it('lets the next player start only while the host is away', async () => {
    const { clients: [ana, ben] } = await seatedRoom('ana', 'ben');
    ben!.send({ type: 'START_GAME' });
    expect(await ben!.next('CMD_ACK', (m) => !m.accepted)).toMatchObject({ reason: 'NOT_HOST' });
    ana!.socket.close(1000);
    await ben!.next('STATE_PATCH', (m) => m.away!.length > 0);
    ben!.send({ type: 'START_GAME' });
    await ben!.next('STATE_PATCH', (m) => m.view.phase === 'INIT_PEEK');
  });

  it('frees the seat of someone who leaves on purpose', async () => {
    const { code, clients: [ana, ben] } = await seatedRoom('ana', 'ben');
    ana!.send({ type: 'LEAVE_SEAT' });
    expect(await ana!.closed).toEqual({ code: 1000 });
    const { view } = await ben!.next('STATE_PATCH', (m) => m.view.seats.length === 1);
    expect(view.seats[0]).toMatchObject({ displayName: 'ben', seatIndex: 0 });
    // They can change their mind.
    const back = await TestClient.connect(code, 'ana');
    back.send({ type: 'JOIN_SEAT' });
    expect((await back.next('STATE_SNAPSHOT')).view.seats.map((s) => s.displayName)).toEqual(['ben', 'ana']);
  });

  it('cannot be left once the match has started, or by a stranger', async () => {
    const { code, clients: [ana] } = await startedRoom('ana', 'ben');
    ana!.send({ type: 'LEAVE_SEAT' });
    expect(await ana!.next('CMD_ACK', (m) => !m.accepted)).toMatchObject({ reason: 'WRONG_PHASE' });
    expect((await readState(code)).seats).toHaveLength(2);
    const lobby = await seatedRoom('cat');
    const stranger = await TestClient.connect(lobby.code, 'eve');
    stranger.send({ type: 'LEAVE_SEAT' });
    expect(await stranger.next('CMD_ACK')).toMatchObject({ accepted: false, reason: 'NOT_SEATED' });
  });
});

describe('playing again', () => {
  it('brings everyone to one new table with the same options', async () => {
    const { code, clients: [ana, ben] } = await startedRoom('ana', 'ben');
    await inside(code, (room) => {
      room.record!.state.config.jokers = false;
    });
    await over(code);
    ana!.send({ type: 'REMATCH' });
    ben!.send({ type: 'REMATCH' });
    const { roomCode, seatId: asker } = await ana!.next('REMATCH');
    expect(roomCode).not.toBe(code);
    expect(asker).toBe(seatId(ana!));
    expect((await ben!.next('REMATCH')).roomCode).toBe(roomCode);
    expect(await readState(roomCode)).toMatchObject({ phase: 'LOBBY', seats: [], config: { jokers: false } });

    // Someone who asks later, even after a restart, gets the same table.
    await abortAllDurableObjects();
    const back = await TestClient.connect(code, 'ben');
    back.send({ type: 'REMATCH' });
    expect((await back.next('REMATCH')).roomCode).toBe(roomCode);
  });

  it('waits for the match to end', async () => {
    const { code, clients: [ana] } = await startedRoom('ana', 'ben');
    ana!.send({ type: 'REMATCH' });
    expect(await ana!.next('CMD_ACK', (m) => !m.accepted)).toMatchObject({ reason: 'WRONG_PHASE' });
    expect((await readRecord(code)).nextRoomCode).toBeUndefined();
  });
});
