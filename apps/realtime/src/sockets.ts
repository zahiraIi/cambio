export const PROTOCOL = 'cambio.v1';
/** Carries the verified player from the Worker to the room. The Worker always overwrites it. */
export const PLAYER_HEADER = 'X-Cambio-Player';

export const CLOSE = {
  BAD_MESSAGE: 4400,
  UNAUTHORIZED: 4401,
  MATCH_STARTED: 4403,
  NO_SUCH_ROOM: 4404,
  REPLACED: 4409,
  ROOM_CLOSED: 4410,
  TOO_FAST: 4429,
} as const;
export type CloseCode = (typeof CLOSE)[keyof typeof CLOSE];

export const upgraded = (client: WebSocket): Response =>
  new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': PROTOCOL } });

/** Browsers hide a failed upgrade's status, so refusals open the socket and close it with a code. */
export function refuse(code: CloseCode, reason: string): Response {
  const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
  server.accept();
  server.close(code, reason);
  return upgraded(client);
}
