const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;
export const ROOM_CODE = new RegExp(`^[${ALPHABET}]{${CODE_LENGTH}}$`);

/** An unambiguous code: no 0, O, 1, I or L. */
function newRoomCode(): string {
  const unbiased = Math.floor(256 / ALPHABET.length) * ALPHABET.length;
  let code = '';
  while (code.length < CODE_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(16))) {
      if (byte < unbiased && code.length < CODE_LENGTH) code += ALPHABET[byte % ALPHABET.length];
    }
  }
  return code;
}

/** Opens a room under a code nobody is using. Null if none was found. */
export async function openRoom(env: Env, options: { jokers: boolean }): Promise<string | null> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const roomCode = newRoomCode();
    if (await env.ROOMS.get(env.ROOMS.idFromName(roomCode)).create(roomCode, options)) return roomCode;
  }
  return null;
}
