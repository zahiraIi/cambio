import { validOwnSlots, validTargets } from './abilities.ts';
import { findSeat } from './cards.ts';
import type { AbilityTargetingState, EngineEvent, ProjectedCardSlot, SeatView } from './protocol.ts';
import type { AbilityKind, Card, CardFace, RoomState } from './types.ts';

const PROMPTS: Record<AbilityKind, string> = {
  PEEK_SELF: 'Select one of your cards to peek',
  PEEK_OPP: "Select an opponent's card to peek",
  BLIND_SWAP: "Select one of your cards and an opponent's card to swap",
  BLACK_KING_PEEK: "Select an opponent's card to peek",
  BLACK_KING_SWAP: 'Swap the card you peeked with one of yours, or keep your hand',
  LOOKING: 'Remember the card, then end your turn',
};

/**
 * Builds everything one seat may see. Every object is listed field by field: spreading a
 * `RoomState`, `Seat` or `Card` here would leak any private field added later.
 */
export function projectForSeat(state: RoomState, viewerSeatId: string, nowMs: number): SeatView {
  if (!findSeat(state, viewerSeatId)) throw new Error(`not seated: ${viewerSeatId}`);
  const over = state.phase === 'SHOWDOWN';
  const peeked = new Set(state.peeks
    .filter((peek) => peek.viewerSeatId === viewerSeatId && nowMs < peek.expiresAtMs)
    .map((peek) => peek.cardId));

  const slotView = (card: Card, slotIndex: number): ProjectedCardSlot => {
    const faceUp = over || peeked.has(card.id);
    return {
      slotIndex,
      cardId: card.id,
      faceUp,
      ...(faceUp && { card: faceOf(card) }),
      knownByViewer: card.knownBy.includes(viewerSeatId),
    };
  };

  const top = state.discard.at(-1);
  return {
    matchId: state.matchId,
    seq: state.seq,
    phase: state.phase,
    config: { jokers: state.config.jokers, blackKingValue: state.config.blackKingValue },
    viewerSeatId,
    seats: state.seats.map((seat) => ({
      seatId: seat.seatId,
      seatIndex: seat.seatIndex,
      displayName: seat.displayName,
      cosmetics: seat.cosmetics,
      isBot: seat.isBot,
      difficulty: seat.difficulty,
      slots: seat.slots.map((card, i) => (card ? slotView(card, i) : null)),
    })),
    turnSeatId: state.turnSeatId,
    turnCount: state.turnCount,
    deadlineMs: state.deadlineMs,
    deckCount: state.deck.length,
    discardCount: state.discard.length,
    discardTop: top ? { ...faceOf(top), cardId: top.id, canTake: !state.isDiscardLocked } : null,
    drawn: drawnView(state, viewerSeatId),
    ability: abilityView(state),
    snap: state.snapWindow && {
      discardSeq: state.snapWindow.discardSeq,
      rank: state.snapWindow.rank,
      open: !state.snapWindow.claimed,
    },
    give: state.give && {
      fromSeatId: state.give.from,
      to: { seatId: state.give.to.seatId, slotIndex: state.give.to.slotIndex },
    },
    cambio: state.cambio && {
      callerSeatId: state.cambio.callerSeatId,
      turnsLeft: state.cambio.turnsLeft,
    },
    seedHash: state.seedHash,
    ...(over && state.seed && { seed: state.seed }),
    result: state.result && {
      reason: state.result.reason,
      scores: { ...state.result.scores },
      winners: [...state.result.winners],
    },
  };
}

/** Events a seat may receive: everything public, plus its own peeks. */
export function eventsForSeat(events: EngineEvent[], seatId: string): EngineEvent[] {
  return events.filter((event) => 'entry' in event || event.audience === seatId);
}

const faceOf = (card: Card): CardFace => ({ rank: card.rank, suit: card.suit });

function drawnView(state: RoomState, viewerSeatId: string): SeatView['drawn'] {
  if (!state.drawn) return null;
  const { card, source, seatId } = state.drawn;
  const visible = source === 'DISCARD' || seatId === viewerSeatId || state.phase === 'SHOWDOWN';
  return { seatId, source, cardId: card.id, ...(visible && { card: faceOf(card) }) };
}

function abilityView(state: RoomState): AbilityTargetingState | null {
  if (state.phase !== 'ABILITY' || !state.ability) return null;
  return {
    actorSeatId: state.turnSeatId!,
    ability: state.ability.kind,
    promptText: PROMPTS[state.ability.kind],
    validTargets: validTargets(state),
    validOwnSlots: validOwnSlots(state),
    expiresAtMs: state.deadlineMs!,
  };
}
