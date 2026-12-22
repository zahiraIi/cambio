import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { newRecord, RecordStore } from '../src/record.ts';

/** Runs against real Durable Object storage. */
const withStorage = <T>(run: (storage: DurableObjectStorage) => T): Promise<T> =>
  runInDurableObject(env.ROOMS.get(env.ROOMS.newUniqueId()), (_room, state) => run(state.storage));

describe('RecordStore', () => {
  it('round-trips a record', async () => {
    const { before, after } = await withStorage((storage) => {
      const before = newRecord('ABCDEF', { jokers: false }, 123);
      before.log.push({ seq: 1, type: 'PLAYER_JOINED', atMs: 5, seatId: 'p' });
      new RecordStore(storage).save(before);
      return { before, after: new RecordStore(storage).load() };
    });
    expect(after).toEqual(before);
    expect(after).toMatchObject({ roomCode: 'ABCDEF', createdAtMs: 123, emptySinceMs: 123 });
    expect(after!.state.config.jokers).toBe(false);
  });

  it('gives every match its own id', () => {
    expect(newRecord('ABCDEF', {}, 0).state.matchId).not.toBe(newRecord('ABCDEF', {}, 0).state.matchId);
  });

  it('reports an uncreated room without writing', async () => {
    const { loaded, tables } = await withStorage((storage) => ({
      loaded: new RecordStore(storage).load(),
      tables: storage.sql.exec("SELECT name FROM sqlite_master WHERE name = 'room'").toArray(),
    }));
    expect(loaded).toBeNull();
    expect(tables).toEqual([]);
  });

  it('writes one row per save', async () => {
    const written = await withStorage((storage) => {
      const store = new RecordStore(storage);
      const record = newRecord('ABCDEF', {}, 0);
      store.save(record);
      return [store.save(record), store.save(record)];
    });
    expect(written).toEqual([1, 1]);
  });
});
