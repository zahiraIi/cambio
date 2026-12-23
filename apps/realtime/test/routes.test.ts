import { runInDurableObject } from 'cloudflare:test';
import { env, exports } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BASE, createRoom, mintToken, post, TestClient } from './client.ts';

const authorized = async (extra: Record<string, string> = {}) =>
  ({ headers: { Authorization: `Bearer ${await mintToken()}`, ...extra } });

afterEach(() => vi.restoreAllMocks());

describe('POST /rooms', () => {
  it('creates a room', async () => {
    const response = await post('/rooms', await authorized());
    expect(response.status).toBe(201);
    expect((await response.json<{ roomCode: string }>()).roomCode).toMatch(/^[A-HJKMNP-Z2-9]{6}$/);
  });

  it('retries a used code', async () => {
    const taken = await createRoom();
    const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    const real = crypto.getRandomValues.bind(crypto);
    let calls = 0;
    vi.spyOn(crypto, 'getRandomValues').mockImplementation((array) => {
      if (calls++ > 0) return real(array);
      (array as unknown as Uint8Array).set([...taken].map((c) => alphabet.indexOf(c)));
      return array;
    });
    const code = await createRoom();
    expect(calls).toBeGreaterThan(1);
    expect(code).not.toBe(taken);
  });

  it('refuses without a token', async () => {
    expect((await post('/rooms')).status).toBe(401);
    expect((await post('/rooms', { headers: { Authorization: 'Bearer nope' } })).status).toBe(401);
  });

  it('refuses a bad body', async () => {
    expect((await post('/rooms', { ...await authorized(), body: '{"jokers":"yes"}' })).status).toBe(400);
    expect((await post('/rooms', { ...await authorized(), body: 'x' })).status).toBe(400);
  });

  it('refuses a foreign origin', async () => {
    expect((await post('/rooms', await authorized({ Origin: 'https://evil.example' }))).status).toBe(403);
    const allowed = await post('/rooms', await authorized({ Origin: 'https://play.example' }));
    expect(allowed.status).toBe(201);
    expect(allowed.headers.get('Access-Control-Allow-Origin')).toBe('https://play.example');
  });

  it('answers CORS preflight', async () => {
    const response = await exports.default.fetch(new Request(`${BASE}/rooms`, {
      method: 'OPTIONS', headers: { Origin: 'https://other.example' },
    }));
    expect(response.status).toBe(204);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://other.example');
    expect(response.headers.get('Access-Control-Allow-Headers')).toContain('Authorization');
  });

  it('stops one player opening room after room', async () => {
    const statuses = async (sub: string, count: number) => {
      const headers = { Authorization: `Bearer ${await mintToken({ sub })}` };
      const all: number[] = [];
      for (let i = 0; i < count; i++) all.push((await post('/rooms', { headers })).status);
      return all;
    };
    expect(await statuses('greedy', 21)).toEqual([...Array<number>(20).fill(201), 429]);
    expect(await statuses('patient', 1)).toEqual([201]);
  });

  it('knows no other routes', async () => {
    expect((await exports.default.fetch(new Request(`${BASE}/`))).status).toBe(404);
    expect((await exports.default.fetch(new Request(`${BASE}/rooms`))).status).toBe(404);
    expect((await exports.default.fetch(new Request(`${BASE}/rooms/ABCDEF/ws`))).status).toBe(426);
  });
});

describe('websocket upgrades', () => {
  it('closes with a reason', async () => {
    const code = await createRoom();
    expect(await (await TestClient.open(code, null)).closed).toEqual({ code: 4401 });
    expect(await (await TestClient.open(code, 'bad')).closed).toEqual({ code: 4401 });
    expect(await (await TestClient.connect('ZZZZZZ', 'ana')).closed).toEqual({ code: 4404 });
    expect(await (await TestClient.connect('lower!', 'ana')).closed).toEqual({ code: 4404 });
  });

  it('leaves no trace of an unknown code', async () => {
    await (await TestClient.connect('YYYYYY', 'ana')).closed;
    const tables = await runInDurableObject(env.ROOMS.get(env.ROOMS.idFromName('YYYYYY')), (_room, state) =>
      state.storage.sql.exec("SELECT name FROM sqlite_master WHERE name NOT LIKE '\\_%' ESCAPE '\\'").toArray());
    expect(tables).toEqual([]);
  });

  it('refuses a foreign origin', async () => {
    const code = await createRoom();
    await expect(TestClient.open(code, await mintToken(), { Origin: 'https://evil.example' })).rejects.toThrow('403');
  });

  it('negotiates the protocol without echoing the token', async () => {
    const response = await exports.default.fetch(new Request(`${BASE}/rooms/${await createRoom()}/ws`, {
      headers: { Upgrade: 'websocket', 'Sec-WebSocket-Protocol': `cambio.v1, ${await mintToken()}` },
    }));
    expect(response.status).toBe(101);
    expect(response.headers.get('Sec-WebSocket-Protocol')).toBe('cambio.v1');
    response.webSocket!.accept();
    response.webSocket!.close();
  });
});
