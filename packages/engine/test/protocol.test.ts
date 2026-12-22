import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { C2SSchema, S2CSchema, type SeatView } from '../src/protocol.ts';

const base = { clientCmdId: randomUUID(), expectedSeq: 3 };

const commands = [
  { type: 'JOIN_SEAT' },
  { type: 'JOIN_SEAT', seatIndex: 5 },
  { type: 'START_GAME' },
  { type: 'START_GAME', botCount: 3, botDifficulty: 'tactical' },
  { type: 'PEEK_INITIAL', slotIndex: 3 },
  { type: 'DRAW_DECK' },
  { type: 'DRAW_DISCARD' },
  { type: 'DISCARD_DRAWN' },
  { type: 'DISCARD_DRAWN', useAbility: false },
  { type: 'SWAP_DRAWN_WITH_SLOT', slotIndex: 7 },
  { type: 'USE_ABILITY_TARGET', targetSeatId: 's1', targetSlotIndex: 0 },
  { type: 'USE_ABILITY_TARGET', targetSeatId: 's1', targetSlotIndex: 0, ownSlotIndex: 2 },
  { type: 'DECLINE_ABILITY' },
  { type: 'SNAP_ATTEMPT', targetSeatId: 's1', targetSlotIndex: 0, targetCardId: 'ab', discardSeq: 3 },
  { type: 'GIVE_CARD', ownSlotIndex: 1 },
  { type: 'CALL_CAMBIO' },
];

const view: SeatView = {
  matchId: 'm', seq: 4, phase: 'ABILITY', config: { jokers: true, blackKingValue: 10 },
  viewerSeatId: 's0',
  seats: [
    {
      seatId: 's0', seatIndex: 0, displayName: 'Ana', isBot: false, difficulty: null,
      cosmetics: {
        avatarConfig: { bg: 'a', shape: 'b', eyes: 'c', accessory: 'd', accent: 'e' },
        deckFaceTheme: 'classic_ivory', cardBackTheme: 'emerald_lattice',
      },
      slots: [
        { slotIndex: 0, cardId: 'ab', faceUp: false, knownByViewer: false },
        null,
        { slotIndex: 2, cardId: 'cd', faceUp: true, card: { rank: '7', suit: 'H' }, knownByViewer: true },
      ],
    },
  ],
  turnSeatId: 's0', turnCount: 1, deadlineMs: 5, deckCount: 40, discardCount: 1,
  discardTop: { rank: 'J', suit: 'S', cardId: 'ef', canTake: false },
  drawn: { seatId: 's0', source: 'DECK', cardId: 'gh' },
  ability: {
    actorSeatId: 's0', ability: 'BLIND_SWAP', promptText: 'Pick', validOwnSlots: [0],
    validTargets: [{ seatId: 's1', slotIndex: 0 }], expiresAtMs: 5,
  },
  snap: { discardSeq: 4, rank: 'J', open: true },
  give: null, cambio: null, seedHash: 'aa', result: null,
};
const entry = { seq: 4, type: 'DREW_DECK', atMs: 1, seatId: 's0' };

const messages = [
  { type: 'STATE_SNAPSHOT', seq: 4, view, recentLog: [entry] },
  { type: 'CMD_ACK', clientCmdId: base.clientCmdId, seq: 4, accepted: true },
  { type: 'CMD_ACK', clientCmdId: base.clientCmdId, seq: 4, accepted: false, reason: 'STALE_SEQ', deduped: true },
  { type: 'STATE_PATCH', seq: 4, view, events: [entry, entry] },
  { type: 'PEEK_REVEAL', seatId: 's0', slotIndex: 1, card: { rank: '7', suit: 'H' }, durationMs: 5000 },
  { type: 'SERVER_RESTARTING', retryAfterMs: 1000 },
  { type: 'PONG', clientTs: 1, serverTs: 2 },
];

describe('protocol', () => {
  it.each(commands)('accepts every command: %j', (cmd) => {
    const message = { ...base, ...cmd };
    expect(C2SSchema.parse(message)).toEqual(message);
  });

  it('accepts a ping without command fields', () => {
    expect(C2SSchema.safeParse({ type: 'PING', clientTs: 1 }).success).toBe(true);
  });

  it.each([
    ['missing clientCmdId', { type: 'DRAW_DECK', expectedSeq: 0 }],
    ['non-UUID id', { ...base, clientCmdId: 'x', type: 'DRAW_DECK' }],
    ['negative seq', { ...base, expectedSeq: -1, type: 'DRAW_DECK' }],
    ['slot 8', { ...base, type: 'GIVE_CARD', ownSlotIndex: 8 }],
    ['slot -1', { ...base, type: 'GIVE_CARD', ownSlotIndex: -1 }],
    ['slot 1.5', { ...base, type: 'GIVE_CARD', ownSlotIndex: 1.5 }],
    ['unknown type', { ...base, type: 'CHEAT' }],
    ['extra key', { ...base, type: 'DRAW_DECK', seatId: 's1' }],
    ['client TIMEOUT', { ...base, type: 'TIMEOUT' }],
    ['not an object', 'DRAW_DECK'],
  ])('rejects malformed commands: %s', (_name, message) => {
    expect(C2SSchema.safeParse(message).success).toBe(false);
  });

  it.each(messages)('accepts every server message: $type', (message) => {
    expect(S2CSchema.parse(message)).toEqual(message);
  });

  it('rejects a server message with undeclared fields', () => {
    const leaky = { type: 'STATE_PATCH', seq: 4, view: { ...view, deck: [] }, events: [] };
    expect(S2CSchema.safeParse(leaky).success).toBe(false);
  });
});
