import { z } from 'zod';
import type {
  AbilityKind, CardFace, GameConfig, MatchResult, Phase, Rank, Seat, SlotRef,
} from './types.ts';
import { MAX_SEATS, MAX_SLOTS } from './types.ts';

// ---------------------------------------------------------------- domain types

export type RejectReason =
  | 'STALE_SEQ' | 'WRONG_PHASE' | 'NOT_YOUR_TURN' | 'NOT_SEATED' | 'NOT_HOST' | 'ALREADY_SEATED'
  | 'SEAT_TAKEN' | 'ROOM_FULL' | 'NOT_ENOUGH_PLAYERS' | 'INVALID_TARGET' | 'PLAY_PAUSED'
  | 'FINISH_DRAW_FIRST' | 'SNAP_REJECTED' | 'SNAP_PAUSED' | 'HAND_FULL' | 'HAND_LOCKED' | 'NOT_EXPIRED';

const LOG_TYPES = [
  'PLAYER_JOINED', 'GAME_STARTED', 'TURNS_BEGAN', 'DREW_DECK', 'DREW_DISCARD', 'DISCARDED',
  'SWAPPED', 'PEEKED', 'BLIND_SWAPPED', 'KING_SWAPPED', 'ABILITY_SKIPPED', 'SNAPPED',
  'SNAP_FAILED', 'GAVE_CARD', 'CAMBIO_CALLED', 'RESHUFFLED', 'SHOWDOWN',
] as const;
export type LogType = (typeof LOG_TYPES)[number];

/** Public move history. `card` is only ever a card everyone can see. */
export interface MoveLogEntry {
  seq: number;
  type: LogType;
  atMs: number;
  seatId: string | null;
  target?: SlotRef | undefined;
  ownSlotIndex?: number | undefined;
  card?: CardFace | undefined;
  timedOut?: boolean | undefined;
}

export type PeekReveal = SlotRef & { card: CardFace; durationMs: number };

/** `audience` is `'all'` or the only seat id allowed to receive the peek. */
export type EngineEvent =
  | { audience: 'all'; entry: MoveLogEntry }
  | { audience: string; peek: PeekReveal };

export interface ProjectedCardSlot {
  slotIndex: number;
  cardId: string;
  faceUp: boolean;
  card?: CardFace | undefined;
  knownByViewer: boolean;
}

export interface AbilityTargetingState {
  actorSeatId: string;
  ability: AbilityKind;
  promptText: string;
  validTargets: SlotRef[];
  validOwnSlots: number[];
  expiresAtMs: number;
}

export interface SeatView {
  matchId: string;
  seq: number;
  phase: Phase;
  config: GameConfig;
  viewerSeatId: string;
  seats: Array<Omit<Seat, 'slots'> & { slots: (ProjectedCardSlot | null)[] }>;
  turnSeatId: string | null;
  turnCount: number;
  deadlineMs: number | null;
  deckCount: number;
  discardCount: number;
  discardTop: (CardFace & { cardId: string; canTake: boolean }) | null;
  drawn: {
    seatId: string;
    source: 'DECK' | 'DISCARD';
    cardId: string;
    card?: CardFace | undefined;
  } | null;
  ability: AbilityTargetingState | null;
  snap: { discardSeq: number; rank: Rank; open: boolean } | null;
  give: { fromSeatId: string; to: SlotRef } | null;
  cambio: { callerSeatId: string; turnsLeft: number } | null;
  seedHash: string | null;
  /** Present only at showdown. */
  seed?: string | undefined;
  result: MatchResult | null;
}

// ------------------------------------------------------------- client to server

const slotIndex = z.int().min(0).max(MAX_SLOTS - 1);
const seatId = z.string().min(1).max(64);
const counter = z.int().min(0);

const command = <T extends string, S extends z.ZodRawShape>(type: T, shape: S) =>
  z.strictObject({
    type: z.literal(type),
    clientCmdId: z.uuidv4(),
    expectedSeq: counter,
    ...shape,
  });

export const C2SSchema = z.discriminatedUnion('type', [
  command('JOIN_SEAT', { seatIndex: z.int().min(0).max(MAX_SEATS - 1).optional() }),
  command('START_GAME', {
    botCount: z.int().min(0).max(MAX_SEATS - 1).optional(),
    botDifficulty: z.enum(['casual', 'tactical']).optional(),
  }),
  command('PEEK_INITIAL', { slotIndex }),
  command('DRAW_DECK', {}),
  command('DRAW_DISCARD', {}),
  command('DISCARD_DRAWN', { useAbility: z.boolean().optional() }),
  command('SWAP_DRAWN_WITH_SLOT', { slotIndex }),
  command('USE_ABILITY_TARGET', {
    targetSeatId: seatId,
    targetSlotIndex: slotIndex,
    ownSlotIndex: slotIndex.optional(),
  }),
  command('DECLINE_ABILITY', {}),
  command('SNAP_ATTEMPT', {
    targetSeatId: seatId,
    targetSlotIndex: slotIndex,
    targetCardId: z.string().min(1).max(64),
    discardSeq: counter,
  }),
  command('GIVE_CARD', { ownSlotIndex: slotIndex }),
  command('CALL_CAMBIO', {}),
  command('LEAVE_SEAT', {}),
  command('REMATCH', {}),
  z.strictObject({ type: z.literal('PING'), clientTs: z.number() }),
]);

export type C2S = z.infer<typeof C2SSchema>;
/** What the engine handles. The room itself answers the rest. */
export type GameCommand = Exclude<C2S, { type: 'PING' | 'LEAVE_SEAT' | 'REMATCH' }>;
export type CommandOf<T extends GameCommand['type']> = Extract<GameCommand, { type: T }>;
/** `TIMEOUT` is issued by the host when `deadlineMs` passes. Clients cannot send it. */
export type EngineCommand = GameCommand | { type: 'TIMEOUT' };

// ------------------------------------------------------------- server to client

const rank = z.enum(['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'JOKER']);
const suit = z.enum(['H', 'D', 'C', 'S', 'JOKER']);
const cardFace: z.ZodType<CardFace> = z.strictObject({ rank, suit });
const slotRef = z.strictObject({ seatId, slotIndex });

const logEntry: z.ZodType<MoveLogEntry> = z.strictObject({
  seq: counter,
  type: z.enum(LOG_TYPES),
  atMs: z.number(),
  seatId: seatId.nullable(),
  target: slotRef.optional(),
  ownSlotIndex: slotIndex.optional(),
  card: cardFace.optional(),
  timedOut: z.boolean().optional(),
});

const seatView: z.ZodType<SeatView> = z.strictObject({
  matchId: z.string(),
  seq: counter,
  phase: z.enum(['LOBBY', 'INIT_PEEK', 'DRAW', 'DECIDE', 'ABILITY', 'GIVE', 'LAST_SNAP', 'SHOWDOWN']),
  config: z.strictObject({ jokers: z.boolean(), blackKingValue: z.number() }),
  viewerSeatId: seatId,
  seats: z.array(z.strictObject({
    seatId,
    seatIndex: z.int().min(0).max(MAX_SEATS - 1),
    displayName: z.string(),
    cosmetics: z.strictObject({
      avatarConfig: z.strictObject({
        bg: z.string(), shape: z.string(), eyes: z.string(), accessory: z.string(), accent: z.string(),
      }),
      deckFaceTheme: z.string(),
      cardBackTheme: z.string(),
    }).nullable(),
    isBot: z.boolean(),
    difficulty: z.enum(['casual', 'tactical']).nullable(),
    slots: z.array(z.strictObject({
      slotIndex,
      cardId: z.string(),
      faceUp: z.boolean(),
      card: cardFace.optional(),
      knownByViewer: z.boolean(),
    }).nullable()).max(MAX_SLOTS),
  })),
  turnSeatId: seatId.nullable(),
  turnCount: counter,
  deadlineMs: z.number().nullable(),
  deckCount: counter,
  discardCount: counter,
  discardTop: z.strictObject({
    rank,
    suit,
    cardId: z.string(),
    canTake: z.boolean(),
  }).nullable(),
  drawn: z.strictObject({
    seatId,
    source: z.enum(['DECK', 'DISCARD']),
    cardId: z.string(),
    card: cardFace.optional(),
  }).nullable(),
  ability: z.strictObject({
    actorSeatId: seatId,
    ability: z.enum(['PEEK_SELF', 'PEEK_OPP', 'BLIND_SWAP', 'BLACK_KING_PEEK', 'BLACK_KING_SWAP', 'LOOKING']),
    promptText: z.string(),
    validTargets: z.array(slotRef),
    validOwnSlots: z.array(slotIndex),
    expiresAtMs: z.number(),
  }).nullable(),
  snap: z.strictObject({
    discardSeq: counter,
    rank,
    open: z.boolean(),
  }).nullable(),
  give: z.strictObject({ fromSeatId: seatId, to: slotRef }).nullable(),
  cambio: z.strictObject({ callerSeatId: seatId, turnsLeft: counter }).nullable(),
  seedHash: z.string().nullable(),
  seed: z.string().optional(),
  result: z.strictObject({
    reason: z.enum(['CAMBIO', 'HAND_CLEARED']),
    scores: z.record(z.string(), z.number()),
    winners: z.array(seatId),
  }).nullable(),
});

/** Seats whose player is disconnected. Sent only in the lobby. */
const away = z.array(seatId).optional();

export const S2CSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('STATE_SNAPSHOT'), seq: counter, view: seatView, recentLog: z.array(logEntry), away,
  }),
  z.strictObject({
    type: z.literal('CMD_ACK'),
    clientCmdId: z.uuidv4(),
    seq: counter,
    accepted: z.boolean(),
    reason: z.string().optional(),
    deduped: z.boolean().optional(),
  }),
  z.strictObject({
    type: z.literal('STATE_PATCH'), seq: counter, view: seatView, events: z.array(logEntry), away,
  }),
  z.strictObject({
    type: z.literal('PEEK_REVEAL'), seatId, slotIndex, card: cardFace, durationMs: z.number(),
  }),
  /** `seatId` wants to play again, at this new table. */
  z.strictObject({ type: z.literal('REMATCH'), roomCode: z.string(), seatId }),
  z.strictObject({ type: z.literal('SERVER_RESTARTING'), retryAfterMs: z.number() }),
  z.strictObject({ type: z.literal('PONG'), clientTs: z.number(), serverTs: z.number() }),
]);
export type S2C = z.infer<typeof S2CSchema>;
