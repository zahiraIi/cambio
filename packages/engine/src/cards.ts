import { shuffleCards } from './deck.ts';
import type { EngineEvent, MoveLogEntry } from './protocol.ts';
import type { Card, RoomState, Seat } from './types.ts';

// Helpers that edit a draft the reducer has already cloned.

export function log(
  draft: RoomState, events: EngineEvent[], nowMs: number, entry: Omit<MoveLogEntry, 'seq' | 'atMs'>,
): void {
  events.push({ audience: 'all', entry: { seq: draft.seq, atMs: nowMs, ...entry } });
}

export function findSeat(state: RoomState, seatId: string | null): Seat | undefined {
  return state.seats.find((seat) => seat.seatId === seatId);
}

export function markKnown(card: Card, seatId: string): void {
  if (!card.knownBy.includes(seatId)) card.knownBy.push(seatId);
}

/** A peek ends as soon as its card moves. */
export function endPeeksOn(draft: RoomState, cardId: string): void {
  draft.peeks = draft.peeks.filter((peek) => peek.cardId !== cardId);
}

/** Puts a card face up on the pile, where every seat sees it. */
export function placeOnDiscard(draft: RoomState, card: Card): void {
  endPeeksOn(draft, card.id);
  card.knownBy = draft.seats.map((seat) => seat.seatId);
  draft.discard.push(card);
}

/** Calling Cambio locks the caller's hand: its cards may be looked at, but not swapped or snapped. */
export const isLocked = (state: RoomState, seatId: string): boolean => state.cambio?.callerSeatId === seatId;

/** A turn's discard. Opens a new snap window. */
export function discardCard(draft: RoomState, card: Card): void {
  placeOnDiscard(draft, card);
  draft.isDiscardLocked = false;
  draft.snapWindow = { discardSeq: draft.seq, rank: card.rank, claimed: false };
}

export function drawFromDeck(draft: RoomState, events: EngineEvent[], nowMs: number): Card {
  if (draft.deck.length === 0) {
    const top = draft.discard.pop();
    draft.deck = shuffleCards(draft.discard, draft.seed!, draft.shuffleCount);
    draft.discard = top ? [top] : [];
    draft.shuffleCount += 1;
    log(draft, events, nowMs, { type: 'RESHUFFLED', seatId: null });
  }
  const card = draft.deck.pop();
  // Six full hands, the top discard and a held card use at most 50 of 52 cards.
  if (!card) throw new Error('invariant: no card left to draw');
  return card;
}
