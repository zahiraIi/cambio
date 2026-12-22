import { abortAllDurableObjects, runDurableObjectAlarm } from 'cloudflare:test';
import type { BotMemory, RoomState } from '@cambio/engine';
import { decideTurn, observe } from '@cambio/engine';
import { describe, expect, it } from 'vitest';
import type { CambioRoom } from '../src/room.ts';
import { TestClient } from './client.ts';
import {
  advance, alarmTime, inside, readRecord, readState, seatedRoomAt, setClock, startedRoom, stubFor,
} from './rooms.ts';

const START = 5_000_000_000_000;

/** One human and three bots, on a fake clock so real alarms never interfere. */
async function soloRoom(): Promise<{ code: string; me: TestClient }> {
  const { code, clients: [me] } = await seatedRoomAt(START, 'ana');
  me!.send({ type: 'START_GAME', botCount: 3, botDifficulty: 'tactical' });
  await me!.next('STATE_PATCH', (m) => m.view.phase === 'INIT_PEEK');
  return { code, me: me! };
}

/** Two people and no bots, just dealt. */
async function dealtRoom(): Promise<{ code: string; ana: TestClient }> {
  const { code, clients: [ana] } = await seatedRoomAt(START, 'ana', 'ben');
  ana!.send({ type: 'START_GAME' });
  await ana!.next('STATE_PATCH', (m) => m.view.phase === 'INIT_PEEK');
  return { code, ana: ana! };
}

/** Lets the bots look at their cards and play begin. Returns the time. */
async function beginPlay(code: string): Promise<number> {
  for (;;) {
    const nowMs = await advance(code);
    if ((await readState(code)).phase === 'DRAW') return nowMs;
  }
}

/** Keeps a client inside the server's 20 messages a second. */
const sentAt = new WeakMap<TestClient, number[]>();
async function pace(c: TestClient): Promise<void> {
  const recent = (sentAt.get(c) ?? []).filter((t) => t > Date.now() - 1000);
  if (recent.length >= 18) await new Promise((resolve) => setTimeout(resolve, recent[0]! + 1001 - Date.now()));
  sentAt.set(c, [...recent, Date.now()]);
}

/** Plays a client's moves, and fires the alarm whenever the room is waiting on someone else. */
async function playOut(code: string, clients: TestClient[], onState?: (s: RoomState, nowMs: number) => void) {
  const memories = new Map<TestClient, BotMemory>();
  for (let i = 0; i < 1500; i++) {
    const s = await readState(code);
    const nowMs = await inside(code, (room) => room.now());
    onState?.(s, nowMs);
    if (s.phase === 'SHOWDOWN') return s;
    let acted = false;
    for (const c of clients) {
      if (c.view.seq !== s.seq) await c.next('STATE_PATCH', (m) => m.seq === s.seq);
      const memory = observe(memories.get(c) ?? {}, c.view, 'tactical', Math.random);
      memories.set(c, memory);
      const cmd = acted ? null : decideTurn(c.view, memory);
      if (!cmd) continue;
      await pace(c);
      const id = c.send(cmd);
      expect(await c.next('CMD_ACK', (m) => m.clientCmdId === id)).toMatchObject({ accepted: true });
      acted = true;
    }
    if (!acted) await advance(code);
  }
  throw new Error('match did not finish');
}

describe('the alarm', () => {
  it('plays a timed-out turn', async () => {
    const { code, clients: [ana, ben] } = await seatedRoomAt(START, 'ana', 'ben');
    ana!.send({ type: 'START_GAME' });
    await ben!.next('STATE_PATCH', (m) => m.view.phase === 'INIT_PEEK');
    expect(await alarmTime(code)).toBe(START + 15_000);
    await advance(code);
    await ben!.next('STATE_PATCH', (m) => m.view.phase === 'DRAW');
    await advance(code);
    const patch = await ben!.next('STATE_PATCH');
    expect(patch.view).toMatchObject({ phase: 'DRAW', turnSeatId: ben!.view.viewerSeatId, deadlineMs: START + 75_000 });
    expect(patch.events.map((e) => [e.type, e.timedOut])).toEqual([['DREW_DECK', true], ['DISCARDED', true]]);
  });

  it('ignores an early alarm', async () => {
    const { code } = await dealtRoom();
    await setClock(code, START + 14_999);
    await runDurableObjectAlarm(stubFor(code));
    expect((await readState(code)).phase).toBe('INIT_PEEK');
    expect(await alarmTime(code)).toBe(START + 15_000);
  });

  it('catches up after a late alarm', async () => {
    const { code } = await dealtRoom();
    await advance(code, 95_000);
    const { state, log } = await readRecord(code);
    // The peek ends at 15 s and turns time out at 45, 75 and 105 s. It is now 110 s.
    expect(state.turnCount).toBe(3);
    expect(log.filter((e) => e.type === 'DISCARDED').map((e) => e.atMs - START)).toEqual([45_000, 75_000, 105_000]);
    expect(await alarmTime(code)).toBe(START + 135_000);
  });

  it('survives a restart mid-bot-turn', async () => {
    const { code, me } = await soloRoom();
    let nowMs = await beginPlay(code);
    await me.next('STATE_PATCH', (m) => m.view.phase === 'DRAW');
    me.send({ type: 'DRAW_DECK' });
    await me.next('STATE_PATCH', (m) => m.view.phase === 'DECIDE');
    me.send({ type: 'DISCARD_DRAWN', useAbility: false });
    await me.next('STATE_PATCH', (m) => m.view.phase === 'DRAW');
    const before = await readRecord(code);
    await abortAllDurableObjects();
    expect(await alarmTime(code)).not.toBeNull();
    await (await TestClient.connect(code, 'ana')).next('STATE_SNAPSHOT');
    while ((await readState(code)).seq === before.state.seq) nowMs = await advance(code);
    expect(before.bots.turn!.seatId).toBe('bot-1');
    expect(nowMs).toBeLessThanOrEqual(before.bots.turn!.atMs);
  });

  it('tries again after a failed save', async () => {
    const { code } = await dealtRoom();
    await inside(code, (room) => {
      const save = room.store.save;
      room.store.save = () => {
        room.store.save = save;
        throw new Error('SQLITE_FULL');
      };
    });
    await advance(code);
    expect((await readState(code)).phase).toBe('INIT_PEEK');
    expect(await alarmTime(code)).toBe(START + 45_000);
    await advance(code);
    expect((await readState(code)).phase).not.toBe('INIT_PEEK');
  });

  it('recovers when neither the match nor the alarm can be saved', async () => {
    const { code, ana } = await dealtRoom();
    await setClock(code, START + 15_000);
    const failure = await inside(code, async (room, ctx) => {
      const { save } = room.store;
      const { setAlarm } = ctx.storage;
      room.store.save = () => { throw new Error('SQLITE_FULL'); };
      ctx.storage.setAlarm = async () => { throw new Error('SQLITE_FULL'); };
      await ctx.storage.deleteAlarm();
      // Failing outright makes Cloudflare retry, instead of the match stopping silently.
      const thrown = await (room as unknown as CambioRoom).alarm().then(() => null, (e: Error) => e.message);
      room.store.save = save;
      ctx.storage.setAlarm = setAlarm;
      return thrown;
    });
    expect(failure).toBe('SQLITE_FULL');
    expect(await alarmTime(code)).toBeNull();
    ana.raw(JSON.stringify({ type: 'PING', clientTs: 1 }));
    await ana.next('PONG');
    expect(await alarmTime(code)).toBe(START + 15_000);
  });

  it('drops a bot move the engine refuses', async () => {
    const { code } = await soloRoom();
    await beginPlay(code);
    await inside(code, (room) => {
      room.record!.bots.snap = {
        seatId: 'bot-1', atMs: START, key: 'stale',
        cmd: { type: 'SNAP_ATTEMPT', targetSeatId: 'bot-1', targetSlotIndex: 0, targetCardId: 'gone', discardSeq: 1 },
      };
      room.store.save(room.record!);
    });
    const { seq } = await readState(code);
    await runDurableObjectAlarm(stubFor(code));
    expect(await readRecord(code)).toMatchObject({ state: { seq }, bots: { snap: null } });
  });
});

describe('whole matches', () => {
  it('plays a solo match', { timeout: 30_000 }, async () => {
    const { code, me } = await soloRoom();
    const saves: number[] = [];
    let alarms = 0;
    await inside(code, (room, ctx) => {
      const save = room.store.save.bind(room.store);
      room.store.save = (record) => {
        saves.push(record.state.seq);
        return save(record);
      };
      const setAlarm = ctx.storage.setAlarm.bind(ctx.storage);
      ctx.storage.setAlarm = (...args) => {
        alarms++;
        return setAlarm(...args);
      };
    });
    const first = (await readState(code)).seq;
    const end = await playOut(code, [me]);
    expect(end.result!.winners.length).toBeGreaterThan(0);

    const { log } = await readRecord(code);
    expect(log.some((e) => e.seatId?.startsWith('bot-'))).toBe(true);
    // People get 1.5 s to snap before any bot does.
    for (const snapped of log.filter((e) => e.type === 'SNAPPED' && e.seatId!.startsWith('bot-'))) {
      const discard = log.filter((e) => ['DISCARDED', 'SWAPPED'].includes(e.type) && e.seq < snapped.seq).at(-1)!;
      expect(snapped.atMs - discard.atMs).toBeGreaterThanOrEqual(1500);
    }
    // Spends few writes: one row per move, plus at most one alarm.
    const moves = end.seq - first;
    expect(moves).toBeGreaterThan(10);
    expect(saves.length).toBeLessThanOrEqual(moves + 3);
    expect(alarms).toBeLessThanOrEqual(moves);
  });

  it('leaks nothing over the wire', { timeout: 30_000 }, async () => {
    const { code, clients } = await startedRoom('ana', 'ben', 'cat', 'dan');
    await setClock(code, Date.now());
    const states = new Map<number, RoomState>();
    await playOut(code, clients, (s) => states.set(s.seq, s));
    let checked = 0;
    for (const c of clients) {
      const me = c.view.viewerSeatId;
      for (const m of c.received) {
        if (m.type !== 'STATE_PATCH') continue;
        const s = states.get(m.seq);
        if (!s) continue;
        const allowed = new Set([
          s.discard.at(-1)?.id,
          ...s.peeks.filter((p) => p.viewerSeatId === me).map((p) => p.cardId),
          ...(s.drawn && (s.drawn.seatId === me || s.drawn.source === 'DISCARD') ? [s.drawn.card.id] : []),
        ]);
        const shown = [
          ...m.view.seats.flatMap((x) => x.slots.filter((slot) => slot?.card).map((slot) => slot!.cardId)),
          ...(m.view.drawn?.card ? [m.view.drawn.cardId] : []),
        ];
        if (s.phase !== 'SHOWDOWN') for (const id of shown) expect(allowed).toContain(id);
        expect(JSON.stringify(m).includes(s.seed!)).toBe(s.phase === 'SHOWDOWN');
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(50);
  });
});
