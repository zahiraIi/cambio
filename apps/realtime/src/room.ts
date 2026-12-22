import { DurableObject } from 'cloudflare:workers';
import { newRecord, RecordStore, type RoomRecord } from './record.ts';
import { CLOSE, refuse, upgraded } from './sockets.ts';

export class CambioRoom extends DurableObject<Env> {
  /** The room's clock. Tests replace it. */
  now = (): number => Date.now();
  private readonly store = new RecordStore(this.ctx.storage);
  private record: RoomRecord | null = this.store.load();

  /** Claims this room code. Returns false if it is already in use. */
  async create(roomCode: string, options: { jokers: boolean }): Promise<boolean> {
    if (this.record) return false;
    this.record = newRecord(roomCode, options, this.now());
    this.store.save(this.record);
    return true;
  }

  override async fetch(_request: Request): Promise<Response> {
    if (!this.record) return refuse(CLOSE.NO_SUCH_ROOM, 'No such room');
    const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
    this.ctx.acceptWebSocket(server);
    return upgraded(client);
  }
}
