import { drawFromDeck, endPeeksOn, findSeat, isLocked, log, placeOnDiscard } from './cards.ts';
import type { CommandOf, EngineEvent, RejectReason } from './protocol.ts';
import { endTurn, enterPhase, showdown } from './turns.ts';
import type { RoomState, Seat, SlotRef } from './types.ts';
import { MAX_SLOTS, SNAP_PAUSE_MS } from './types.ts';

const cardCount = (seat: Seat): number => seat.slots.filter((card) => card !== null).length;

/**
 * Snaps race on `discardSeq`: commands are applied one at a time, so the first valid one claims
 * the window and later ones are rejected. Only a wrong rank is penalised, and with a full hand, which
 * has no room for a penalty card, there is one guess for each discard.
 */
export function snapAttempt(
  draft: RoomState, cmd: CommandOf<'SNAP_ATTEMPT'>, snapperId: string, nowMs: number,
  events: EngineEvent[],
): RejectReason | null {
  const { snapWindow } = draft;
  if (!snapWindow || snapWindow.claimed || snapWindow.discardSeq !== cmd.discardSeq) {
    return 'SNAP_REJECTED';
  }
  if (draft.drawn?.seatId === snapperId) return 'FINISH_DRAW_FIRST';
  if (isLocked(draft, snapperId) || isLocked(draft, cmd.targetSeatId)) return 'HAND_LOCKED';
  const snapper = findSeat(draft, snapperId)!;
  const miss = draft.snapMisses?.[snapperId];
  if (miss && nowMs < miss.untilMs) return 'SNAP_PAUSED';
  const isFull = cardCount(snapper) >= MAX_SLOTS;
  if (isFull && miss?.discardSeq === cmd.discardSeq) return 'HAND_FULL';

  const target: SlotRef = { seatId: cmd.targetSeatId, slotIndex: cmd.targetSlotIndex };
  const owner = findSeat(draft, target.seatId);
  const card = owner?.slots[target.slotIndex];
  if (!owner || !card) return 'INVALID_TARGET';
  // The card moved after the snap was sent, so the player is not at fault.
  if (card.id !== cmd.targetCardId) return 'SNAP_REJECTED';

  if (card.rank !== snapWindow.rank) {
    const penalty = isFull ? {} : { ownSlotIndex: takePenalty(draft, snapper, events, nowMs) };
    draft.snapMisses = { ...draft.snapMisses, [snapperId]: { discardSeq: cmd.discardSeq, untilMs: nowMs + SNAP_PAUSE_MS } };
    log(draft, events, nowMs, {
      type: 'SNAP_FAILED', seatId: snapperId, target, ...penalty,
    });
    return null;
  }

  snapWindow.claimed = true;
  owner.slots[target.slotIndex] = null;
  placeOnDiscard(draft, card);
  draft.isDiscardLocked = true;
  log(draft, events, nowMs, {
    type: 'SNAPPED', seatId: snapperId, target, card: { rank: card.rank, suit: card.suit },
  });
  cancelLookAt(draft, target);

  if (owner !== snapper) {
    draft.give = {
      from: snapperId,
      to: target,
      resumePhase: draft.phase,
      resumeRemainingMs: Math.max(0, draft.deadlineMs! - nowMs),
    };
    enterPhase(draft, 'GIVE', nowMs);
  } else if (cardCount(snapper) === 0) {
    showdown(draft, events, nowMs, { reason: 'HAND_CLEARED', clearedSeatId: snapperId });
  } else {
    moveOn(draft, events, nowMs);
  }
  return null;
}

/** Hands over the card owed for snapping an opponent's. Without a slot, gives the lowest one. */
export function giveCard(
  draft: RoomState, ownSlotIndex: number | null, nowMs: number, events: EngineEvent[],
): RejectReason | null {
  const { from, to, resumePhase, resumeRemainingMs } = draft.give!;
  const giver = findSeat(draft, from)!;
  const slotIndex = ownSlotIndex ?? giver.slots.findIndex((card) => card !== null);
  const card = giver.slots[slotIndex];
  if (!card) return 'INVALID_TARGET';

  giver.slots[slotIndex] = null;
  endPeeksOn(draft, card.id);
  findSeat(draft, to.seatId)!.slots[to.slotIndex] = card;
  log(draft, events, nowMs, {
    type: 'GAVE_CARD', seatId: from, target: to, ownSlotIndex: slotIndex,
    ...(ownSlotIndex === null && { timedOut: true }),
  });

  cancelLookAt(draft, { seatId: from, slotIndex });

  if (cardCount(giver) === 0) {
    showdown(draft, events, nowMs, { reason: 'HAND_CLEARED', clearedSeatId: from });
    return null;
  }
  draft.give = null;
  draft.phase = resumePhase;
  draft.deadlineMs = nowMs + resumeRemainingMs;
  moveOn(draft, events, nowMs);
  return null;
}

function takePenalty(
  draft: RoomState, seat: Seat, events: EngineEvent[], nowMs: number,
): number {
  const card = drawFromDeck(draft, events, nowMs);
  const gap = seat.slots.indexOf(null);
  const slotIndex = gap === -1 ? seat.slots.length : gap;
  seat.slots[slotIndex] = card;
  return slotIndex;
}

/** Nobody can go on looking at, or swap, a card that has just been snapped or given away. */
function cancelLookAt(draft: RoomState, target: SlotRef): void {
  const lookedAt = draft.ability?.lookedAt;
  if (lookedAt?.seatId === target.seatId && lookedAt.slotIndex === target.slotIndex) {
    draft.ability = null;
  }
}

/** A snap can end the turn it interrupted, or the match once every turn has been played. */
function moveOn(draft: RoomState, events: EngineEvent[], nowMs: number): void {
  if (draft.phase === 'ABILITY' && !draft.ability) endTurn(draft, events, nowMs);
  else if (draft.phase === 'LAST_SNAP') showdown(draft, events, nowMs, { reason: 'CAMBIO' });
}
