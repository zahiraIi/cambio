import { abilityFor, declineAbility, useAbilityTarget, validTargets } from './abilities.ts';
import { discardCard, drawFromDeck, findSeat, log, markKnown } from './cards.ts';
import { buildDeck, hashSeed, shuffleCards } from './deck.ts';
import type { CommandOf, EngineCommand, EngineEvent, RejectReason } from './protocol.ts';
import { giveCard, snapAttempt } from './snap.ts';
import { endTurn, enterPhase, passTurn, showdown } from './turns.ts';
import type { Card, Cosmetics, GameConfig, Phase, RoomState, Seat } from './types.ts';
import { HAND_SIZE, INIT_LOOK_MS, INIT_PEEK_COUNT, MAX_SEATS, MIN_SEATS } from './types.ts';

export interface CommandCtx {
  /** The authenticated sender, or null for the host's `TIMEOUT`. */
  seatId: string | null;
  nowMs: number;
  /** Required for `START_GAME`. */
  seed?: string;
  /** Who may `START_GAME`. The first seat unless the room says otherwise. */
  hostSeatId?: string | undefined;
  /** Required for `JOIN_SEAT`. */
  joiner?: { displayName: string; cosmetics: Cosmetics | null };
}

export type ApplyResult =
  | { ok: true; nextState: RoomState; events: EngineEvent[] }
  | { ok: false; reason: RejectReason };

export function createRoom(matchId: string, config: Partial<GameConfig> = {}): RoomState {
  return {
    matchId,
    config: { jokers: true, blackKingValue: 10, ...config },
    seq: 0,
    phase: 'LOBBY',
    seats: [],
    turnSeatId: null,
    turnCount: 0,
    deadlineMs: null,
    deck: [],
    discard: [],
    isDiscardLocked: false,
    drawn: null,
    ability: null,
    snapWindow: null,
    give: null,
    cambio: null,
    peeks: [],
    seed: null,
    seedHash: null,
    shuffleCount: 0,
    result: null,
  };
}

/** Frees a lobby seat and closes the gap, so newcomers sit after those already waiting. Once a match has started, seats stay and timeouts play for them. */
export function removeSeat(state: RoomState, seatId: string): RoomState {
  if (state.phase !== 'LOBBY' || !findSeat(state, seatId)) return state;
  return {
    ...state,
    seq: state.seq + 1,
    seats: state.seats.filter((seat) => seat.seatId !== seatId).map((seat, seatIndex) => ({ ...seat, seatIndex })),
  };
}

export function applyCommand(state: RoomState, cmd: EngineCommand, ctx: CommandCtx): ApplyResult {
  const blocked = checkAllowed(state, cmd, ctx);
  if (blocked) return { ok: false, reason: blocked };

  const draft = structuredClone(state);
  draft.seq += 1;
  draft.peeks = draft.peeks.filter((peek) => peek.expiresAtMs > ctx.nowMs);
  const events: EngineEvent[] = [];
  const reason = dispatch(draft, cmd, ctx, events);
  return reason ? { ok: false, reason } : { ok: true, nextState: draft, events };
}

/** The phase in which the player whose turn it is may send each command. */
const TURN_PHASE: Partial<Record<EngineCommand['type'], Phase>> = {
  DRAW_DECK: 'DRAW',
  DRAW_DISCARD: 'DRAW',
  CALL_CAMBIO: 'DRAW',
  DISCARD_DRAWN: 'DECIDE',
  SWAP_DRAWN_WITH_SLOT: 'DECIDE',
  USE_ABILITY_TARGET: 'ABILITY',
  DECLINE_ABILITY: 'ABILITY',
};

const SNAP_PHASES: readonly Phase[] = ['DRAW', 'DECIDE', 'ABILITY', 'LAST_SNAP'];

function checkAllowed(state: RoomState, cmd: EngineCommand, ctx: CommandCtx): RejectReason | null {
  if (cmd.type === 'TIMEOUT') {
    if (state.deadlineMs === null) return 'WRONG_PHASE';
    return ctx.nowMs < state.deadlineMs ? 'NOT_EXPIRED' : null;
  }
  if (cmd.type === 'JOIN_SEAT') return state.phase === 'LOBBY' ? null : 'WRONG_PHASE';
  if (!findSeat(state, ctx.seatId)) return 'NOT_SEATED';
  if (state.phase === 'GIVE' && !(cmd.type === 'GIVE_CARD' && state.give!.from === ctx.seatId)) {
    return 'PLAY_PAUSED';
  }
  // Snaps race on `discardSeq`, so an unrelated move in between must not make them stale.
  if (cmd.type === 'SNAP_ATTEMPT') return SNAP_PHASES.includes(state.phase) ? null : 'WRONG_PHASE';
  // Everyone picks at once, and no card can move meanwhile.
  if (cmd.type === 'PEEK_INITIAL') return state.phase === 'INIT_PEEK' ? null : 'WRONG_PHASE';
  // A snap may land just before a draw. The draw still counts, unless the snap covered the discard it wanted.
  const isDraw = cmd.type === 'DRAW_DECK' || cmd.type === 'DRAW_DISCARD';
  if (!isDraw && cmd.expectedSeq !== state.seq) return 'STALE_SEQ';
  if (cmd.type === 'START_GAME') return state.phase === 'LOBBY' ? null : 'WRONG_PHASE';
  if (cmd.type === 'GIVE_CARD') return state.phase === 'GIVE' ? null : 'WRONG_PHASE';
  if (state.phase !== TURN_PHASE[cmd.type]) return 'WRONG_PHASE';
  return ctx.seatId === state.turnSeatId ? null : 'NOT_YOUR_TURN';
}

function dispatch(
  draft: RoomState, cmd: EngineCommand, ctx: CommandCtx, events: EngineEvent[],
): RejectReason | null {
  switch (cmd.type) {
    case 'JOIN_SEAT':
      return joinSeat(draft, cmd, ctx, events);
    case 'START_GAME':
      return startGame(draft, cmd, ctx, events);
    case 'PEEK_INITIAL':
      return peekInitial(draft, cmd.slotIndex, ctx.seatId!, ctx.nowMs, events);
    case 'DRAW_DECK':
      return drawDeck(draft, ctx.nowMs, events);
    case 'DRAW_DISCARD':
      return drawDiscard(draft, ctx.nowMs, events);
    case 'DISCARD_DRAWN':
      return discardDrawn(draft, cmd.useAbility ?? true, ctx.nowMs, events);
    case 'SWAP_DRAWN_WITH_SLOT':
      return swapDrawn(draft, cmd.slotIndex, ctx.nowMs, events);
    case 'USE_ABILITY_TARGET':
      return useAbilityTarget(draft, cmd, ctx.nowMs, events);
    case 'DECLINE_ABILITY':
      return declineAbility(draft, ctx.nowMs, events);
    case 'SNAP_ATTEMPT':
      return snapAttempt(draft, cmd, ctx.seatId!, ctx.nowMs, events);
    case 'GIVE_CARD':
      return giveCard(draft, cmd.ownSlotIndex, ctx.nowMs, events);
    case 'CALL_CAMBIO':
      return callCambio(draft, ctx.nowMs, events);
    case 'TIMEOUT':
      return applyTimeout(draft, ctx.nowMs, events);
  }
}

// ----------------------------------------------------------------------- lobby

const freeIndex = (draft: RoomState): number | undefined =>
  Array.from({ length: MAX_SEATS }, (_, i) => i)
    .find((i) => draft.seats.every((seat) => seat.seatIndex !== i));

function addSeat(draft: RoomState, seat: Omit<Seat, 'slots'>): void {
  draft.seats.push({ ...seat, slots: [] });
  draft.seats.sort((a, b) => a.seatIndex - b.seatIndex);
}

function joinSeat(
  draft: RoomState, cmd: CommandOf<'JOIN_SEAT'>, ctx: CommandCtx, events: EngineEvent[],
): RejectReason | null {
  if (!ctx.seatId || !ctx.joiner) throw new Error('JOIN_SEAT needs ctx.seatId and ctx.joiner');
  if (findSeat(draft, ctx.seatId)) return 'ALREADY_SEATED';
  const seatIndex = cmd.seatIndex ?? freeIndex(draft);
  if (seatIndex === undefined || draft.seats.length >= MAX_SEATS) return 'ROOM_FULL';
  if (draft.seats.some((seat) => seat.seatIndex === seatIndex)) return 'SEAT_TAKEN';
  addSeat(draft, { seatId: ctx.seatId, seatIndex, ...ctx.joiner, isBot: false, difficulty: null });
  log(draft, events, ctx.nowMs, { type: 'PLAYER_JOINED', seatId: ctx.seatId });
  return null;
}

function startGame(
  draft: RoomState, cmd: CommandOf<'START_GAME'>, ctx: CommandCtx, events: EngineEvent[],
): RejectReason | null {
  if (!ctx.seed) throw new Error('START_GAME needs ctx.seed');
  if ((ctx.hostSeatId ?? draft.seats[0]!.seatId) !== ctx.seatId) return 'NOT_HOST';
  const botCount = cmd.botCount ?? 0;
  if (draft.seats.length + botCount > MAX_SEATS) return 'ROOM_FULL';
  if (draft.seats.length + botCount < MIN_SEATS) return 'NOT_ENOUGH_PLAYERS';
  addBots(draft, botCount, cmd.botDifficulty ?? 'casual');

  draft.seed = ctx.seed;
  draft.seedHash = hashSeed(ctx.seed);
  draft.deck = shuffleCards(buildDeck(draft.config), ctx.seed, 0);
  draft.shuffleCount = 1;
  for (let round = 0; round < HAND_SIZE; round++) {
    for (const seat of draft.seats) seat.slots.push(draft.deck.pop()!);
  }
  const opening = draft.deck.pop()!;
  opening.knownBy = draft.seats.map((seat) => seat.seatId);
  draft.discard = [opening];
  draft.isDiscardLocked = true;

  log(draft, events, ctx.nowMs, { type: 'GAME_STARTED', seatId: ctx.seatId });
  enterPhase(draft, 'INIT_PEEK', ctx.nowMs);
  return null;
}

/** Shows a player one of their own cards. Play begins soon after everyone has picked. */
function peekInitial(
  draft: RoomState, slotIndex: number, seatId: string, nowMs: number, events: EngineEvent[],
): RejectReason | null {
  const isKnownTo = (id: string) => (card: Card | null) => card!.knownBy.includes(id);
  const { slots } = findSeat(draft, seatId)!;
  const card = slots[slotIndex];
  if (!card || isKnownTo(seatId)(card)) return 'INVALID_TARGET';
  if (slots.filter(isKnownTo(seatId)).length >= INIT_PEEK_COUNT) return 'INVALID_TARGET';
  markKnown(card, seatId);

  const isEveryoneDone = draft.seats
    .every((seat) => seat.slots.filter(isKnownTo(seat.seatId)).length >= INIT_PEEK_COUNT);
  const lookUntilMs = nowMs + INIT_LOOK_MS;
  draft.deadlineMs = isEveryoneDone ? lookUntilMs : Math.max(draft.deadlineMs!, lookUntilMs);
  draft.peeks.push({ viewerSeatId: seatId, seatId, slotIndex, cardId: card.id, expiresAtMs: draft.deadlineMs });
  // These cards all go face down together, when play begins.
  for (const peek of draft.peeks) peek.expiresAtMs = draft.deadlineMs;

  events.push({
    audience: seatId,
    peek: { seatId, slotIndex, card: { rank: card.rank, suit: card.suit }, durationMs: draft.deadlineMs - nowMs },
  });
  log(draft, events, nowMs, { type: 'PEEKED', seatId, target: { seatId, slotIndex } });
  return null;
}

function addBots(draft: RoomState, count: number, difficulty: Seat['difficulty']): void {
  let number = 0;
  for (let added = 0; added < count; added++) {
    do number += 1; while (findSeat(draft, `bot-${number}`));
    addSeat(draft, {
      seatId: `bot-${number}`, seatIndex: freeIndex(draft)!, displayName: `Bot ${added + 1}`,
      cosmetics: null, isBot: true, difficulty,
    });
  }
}

// ----------------------------------------------------------------------- turns

function drawDeck(
  draft: RoomState, nowMs: number, events: EngineEvent[], timedOut?: true,
): null {
  const card = drawFromDeck(draft, events, nowMs);
  markKnown(card, draft.turnSeatId!);
  draft.drawn = { card, source: 'DECK', seatId: draft.turnSeatId! };
  // Whoever acts first wins: a draw from either pile ends snapping.
  draft.snapWindow = null;
  log(draft, events, nowMs, { type: 'DREW_DECK', seatId: draft.turnSeatId, ...(timedOut && { timedOut }) });
  enterPhase(draft, 'DECIDE', nowMs);
  return null;
}

function drawDiscard(draft: RoomState, nowMs: number, events: EngineEvent[]): RejectReason | null {
  if (draft.isDiscardLocked) return 'INVALID_TARGET';
  const card = draft.discard.pop();
  if (!card) return 'INVALID_TARGET';
  draft.drawn = { card, source: 'DISCARD', seatId: draft.turnSeatId! };
  draft.snapWindow = null;
  log(draft, events, nowMs, {
    type: 'DREW_DISCARD', seatId: draft.turnSeatId, card: { rank: card.rank, suit: card.suit },
  });
  enterPhase(draft, 'DECIDE', nowMs);
  return null;
}

function discardDrawn(
  draft: RoomState, useAbility: boolean, nowMs: number, events: EngineEvent[], timedOut?: true,
): null {
  const { card, source } = draft.drawn!;
  draft.drawn = null;
  discardCard(draft, card);
  log(draft, events, nowMs, {
    type: 'DISCARDED', seatId: draft.turnSeatId, card: { rank: card.rank, suit: card.suit },
    ...(timedOut && { timedOut }),
  });
  const kind = useAbility && source === 'DECK' ? abilityFor(card) : null;
  draft.ability = kind && { kind, lookedAt: null };
  // A blind swap has no targets when the only other hand is locked.
  if (validTargets(draft).length > 0) {
    enterPhase(draft, 'ABILITY', nowMs);
  } else {
    draft.ability = null;
    endTurn(draft, events, nowMs);
  }
  return null;
}

function swapDrawn(
  draft: RoomState, slotIndex: number, nowMs: number, events: EngineEvent[],
): RejectReason | null {
  const { slots } = findSeat(draft, draft.turnSeatId)!;
  const old = slots[slotIndex];
  if (!old) return 'INVALID_TARGET';
  slots[slotIndex] = draft.drawn!.card;
  draft.drawn = null;
  discardCard(draft, old);
  log(draft, events, nowMs, {
    type: 'SWAPPED', seatId: draft.turnSeatId, ownSlotIndex: slotIndex,
    card: { rank: old.rank, suit: old.suit },
  });
  endTurn(draft, events, nowMs);
  return null;
}

function callCambio(draft: RoomState, nowMs: number, events: EngineEvent[]): RejectReason | null {
  if (draft.cambio) return 'WRONG_PHASE';
  draft.cambio = { callerSeatId: draft.turnSeatId!, turnsLeft: draft.seats.length - 1 };
  log(draft, events, nowMs, { type: 'CAMBIO_CALLED', seatId: draft.turnSeatId });
  passTurn(draft, nowMs);
  return null;
}

// -------------------------------------------------------------------- timeouts

function applyTimeout(draft: RoomState, nowMs: number, events: EngineEvent[]): null {
  switch (draft.phase) {
    case 'INIT_PEEK':
      draft.peeks = [];
      draft.turnSeatId = draft.seats[0]!.seatId;
      log(draft, events, nowMs, { type: 'TURNS_BEGAN', seatId: draft.turnSeatId });
      enterPhase(draft, 'DRAW', nowMs);
      break;
    case 'DRAW':
      drawDeck(draft, nowMs, events, true);
      discardDrawn(draft, false, nowMs, events, true);
      break;
    case 'DECIDE':
      discardDrawn(draft, false, nowMs, events, true);
      break;
    case 'ABILITY':
      declineAbility(draft, nowMs, events, true);
      break;
    case 'GIVE':
      giveCard(draft, null, nowMs, events);
      break;
    case 'LAST_SNAP':
      showdown(draft, events, nowMs, { reason: 'CAMBIO', timedOut: true });
      break;
  }
  return null;
}
