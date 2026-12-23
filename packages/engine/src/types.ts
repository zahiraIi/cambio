export type Rank =
  | 'A' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '10' | 'J' | 'Q' | 'K' | 'JOKER';
export type Suit = 'H' | 'D' | 'C' | 'S' | 'JOKER';

export interface CardFace {
  rank: Rank;
  suit: Suit;
}

export interface Card extends CardFace {
  id: string;
  /** Seat ids of players who have seen this card. */
  knownBy: string[];
}

export interface GameConfig {
  jokers: boolean;
  blackKingValue: number;
}

export type Difficulty = 'casual' | 'tactical';

export interface Cosmetics {
  avatarConfig: { bg: string; shape: string; eyes: string; accessory: string; accent: string };
  deckFaceTheme: string;
  cardBackTheme: string;
}

export interface Seat {
  seatId: string;
  seatIndex: number;
  displayName: string;
  cosmetics: Cosmetics | null;
  isBot: boolean;
  difficulty: Difficulty | null;
  slots: (Card | null)[];
}

export type Phase =
  | 'LOBBY' | 'INIT_PEEK' | 'DRAW' | 'DECIDE' | 'ABILITY' | 'GIVE'
  /** Every turn has been played, and the final discard can still be snapped. */
  | 'LAST_SNAP'
  | 'SHOWDOWN';

export type AbilityKind =
  | 'PEEK_SELF' | 'PEEK_OPP' | 'BLIND_SWAP' | 'BLACK_KING_PEEK' | 'BLACK_KING_SWAP'
  /** Has used a peek and is still looking. The turn ends with the look. */
  | 'LOOKING';

export interface SlotRef {
  seatId: string;
  slotIndex: number;
}

export interface ActivePeek extends SlotRef {
  viewerSeatId: string;
  cardId: string;
  expiresAtMs: number;
}

export interface MatchResult {
  reason: 'CAMBIO' | 'HAND_CLEARED';
  scores: Record<string, number>;
  winners: string[];
}

/** Authoritative state. Never send this to a client; use `projectForSeat`. */
export interface RoomState {
  matchId: string;
  config: GameConfig;
  seq: number;
  phase: Phase;
  seats: Seat[];
  turnSeatId: string | null;
  turnCount: number;
  deadlineMs: number | null;
  /** Top card is the last element. */
  deck: Card[];
  /** Top card is the last element. */
  discard: Card[];
  /** The top discard is the burn card or was snapped there, so nobody may take it. */
  isDiscardLocked: boolean;
  drawn: { card: Card; source: 'DECK' | 'DISCARD'; seatId: string } | null;
  ability: { kind: AbilityKind; lookedAt: SlotRef | null } | null;
  /** `discardSeq` is the `seq` of the command that made the discard. */
  snapWindow: { discardSeq: number; rank: Rank; claimed: boolean } | null;
  /** Each player's last wrong snap. Missing in rooms saved before this was added. */
  snapMisses?: Record<string, { discardSeq: number; untilMs: number }>;
  give: { from: string; to: SlotRef; resumePhase: Phase; resumeRemainingMs: number } | null;
  cambio: { callerSeatId: string; turnsLeft: number } | null;
  peeks: ActivePeek[];
  seed: string | null;
  seedHash: string | null;
  shuffleCount: number;
  result: MatchResult | null;
}

export const MIN_SEATS = 2;
export const MAX_SEATS = 6;
export const HAND_SIZE = 4;
export const MAX_SLOTS = 8;
/** How many of their own cards each player may look at before play begins. */
export const INIT_PEEK_COUNT = 2;

export const INIT_PEEK_MS = 15_000;
/** The least time a card picked at the start stays up. */
export const INIT_LOOK_MS = 4_000;
export const DRAW_MS = 30_000;
export const DECIDE_MS = 30_000;
export const ABILITY_MS = 15_000;
/** How long a wrong snap stops that player from trying another, so a slip costs only one card. */
export const SNAP_PAUSE_MS = 3_000;
/** How long the final discard can be snapped before all cards are turned over. */
export const LAST_SNAP_MS = 6_000;
export const GIVE_MS = 10_000;
export const ABILITY_PEEK_MS = 5_000;
