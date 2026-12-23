import { endPeeksOn, findSeat, log, markKnown } from './cards.ts';
import type { CommandOf, EngineEvent, RejectReason } from './protocol.ts';
import { endTurn, enterPhase } from './turns.ts';
import type { AbilityKind, CardFace, RoomState, Seat, SlotRef } from './types.ts';
import { ABILITY_PEEK_MS } from './types.ts';

export function abilityFor(card: CardFace): AbilityKind | null {
  switch (card.rank) {
    case '7':
    case '8':
      return 'PEEK_OPP';
    case '9':
    case '10':
      return 'PEEK_SELF';
    case 'J':
    case 'Q':
      return 'BLIND_SWAP';
    case 'K':
      return card.suit === 'S' || card.suit === 'C' ? 'BLACK_KING_PEEK' : null;
    default:
      return null;
  }
}

const occupied = (seat: Seat): SlotRef[] =>
  seat.slots.flatMap((card, slotIndex) => (card ? [{ seatId: seat.seatId, slotIndex }] : []));

/** Calling Cambio locks the caller's hand: its cards may be looked at, but not swapped. */
const isLocked = (state: RoomState, seatId: string): boolean => state.cambio?.callerSeatId === seatId;

/** Slots the pending ability may target. */
export function validTargets(state: RoomState): SlotRef[] {
  if (!state.ability) return [];
  const { kind, lookedAt } = state.ability;
  if (kind === 'LOOKING') return [];
  if (kind === 'BLACK_KING_SWAP') return [lookedAt!];
  const wantsOwn = kind === 'PEEK_SELF';
  return state.seats
    .filter((seat) => (seat.seatId === state.turnSeatId) === wantsOwn)
    .filter((seat) => kind !== 'BLIND_SWAP' || !isLocked(state, seat.seatId))
    .flatMap(occupied);
}

/** The actor's slots that may be given up in a swap. Empty when the ability is not a swap. */
export function validOwnSlots(state: RoomState): number[] {
  const kind = state.ability?.kind;
  if (kind !== 'BLIND_SWAP' && kind !== 'BLACK_KING_SWAP') return [];
  return occupied(findSeat(state, state.turnSeatId)!).map((ref) => ref.slotIndex);
}

export function useAbilityTarget(
  draft: RoomState, cmd: CommandOf<'USE_ABILITY_TARGET'>, nowMs: number, events: EngineEvent[],
): RejectReason | null {
  const target: SlotRef = { seatId: cmd.targetSeatId, slotIndex: cmd.targetSlotIndex };
  const isValid = validTargets(draft)
    .some((ref) => ref.seatId === target.seatId && ref.slotIndex === target.slotIndex);
  if (!isValid) return 'INVALID_TARGET';

  const { kind } = draft.ability!;
  if (kind === 'BLIND_SWAP' || kind === 'BLACK_KING_SWAP') {
    const own = cmd.ownSlotIndex;
    if (own === undefined || !validOwnSlots(draft).includes(own)) return 'INVALID_TARGET';
    swapSlots(draft, { seatId: draft.turnSeatId!, slotIndex: own }, target);
    log(draft, events, nowMs, {
      type: kind === 'BLIND_SWAP' ? 'BLIND_SWAPPED' : 'KING_SWAPPED',
      seatId: draft.turnSeatId, target, ownSlotIndex: own,
    });
    endTurn(draft, events, nowMs);
    return null;
  }

  peek(draft, target, nowMs, events);
  if (kind === 'BLACK_KING_PEEK' && !isLocked(draft, target.seatId)) {
    draft.ability = { kind: 'BLACK_KING_SWAP', lookedAt: target };
    enterPhase(draft, 'ABILITY', nowMs);
  } else {
    draft.ability = { kind: 'LOOKING', lookedAt: target };
    draft.deadlineMs = nowMs + ABILITY_PEEK_MS;
  }
  return null;
}

/** Gives up an ability, or finishes looking at a card. */
export function declineAbility(
  draft: RoomState, nowMs: number, events: EngineEvent[], timedOut?: true,
): null {
  if (draft.ability!.kind !== 'LOOKING') {
    log(draft, events, nowMs, {
      type: 'ABILITY_SKIPPED', seatId: draft.turnSeatId, ...(timedOut && { timedOut }),
    });
  }
  endTurn(draft, events, nowMs);
  return null;
}

function peek(draft: RoomState, target: SlotRef, nowMs: number, events: EngineEvent[]): void {
  const viewer = draft.turnSeatId!;
  const card = findSeat(draft, target.seatId)!.slots[target.slotIndex]!;
  markKnown(card, viewer);
  draft.peeks.push({
    ...target, viewerSeatId: viewer, cardId: card.id, expiresAtMs: nowMs + ABILITY_PEEK_MS,
  });
  events.push({
    audience: viewer,
    peek: { ...target, card: { rank: card.rank, suit: card.suit }, durationMs: ABILITY_PEEK_MS },
  });
  log(draft, events, nowMs, { type: 'PEEKED', seatId: viewer, target });
}

function swapSlots(draft: RoomState, a: SlotRef, b: SlotRef): void {
  const slotsA = findSeat(draft, a.seatId)!.slots;
  const slotsB = findSeat(draft, b.seatId)!.slots;
  const cardA = slotsA[a.slotIndex]!;
  const cardB = slotsB[b.slotIndex]!;
  endPeeksOn(draft, cardA.id);
  endPeeksOn(draft, cardB.id);
  slotsA[a.slotIndex] = cardB;
  slotsB[b.slotIndex] = cardA;
}
