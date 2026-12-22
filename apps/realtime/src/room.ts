import { DurableObject } from 'cloudflare:workers';
import { CLOSE, refuse } from './sockets.ts';

export class CambioRoom extends DurableObject<Env> {
  /** Claims this room code. Returns false if it is already in use. */
  async create(roomCode: string, _options: { jokers: boolean }): Promise<boolean> {
    if (this.ctx.storage.kv.get('code') !== undefined) return false;
    this.ctx.storage.kv.put('code', roomCode);
    return true;
  }

  override async fetch(_request: Request): Promise<Response> {
    if (this.ctx.storage.kv.get('code') === undefined) return refuse(CLOSE.NO_SUCH_ROOM, 'No such room');
    const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': 'cambio.v1' } });
  }
}
