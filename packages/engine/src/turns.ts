import { log } from './cards.ts';
import { cardValue } from './deck.ts';
import type { EngineEvent } from './protocol.ts';
import type { MatchResult, RoomState } from './types.ts';
import { ABILITY_MS, DECIDE_MS, DRAW_MS, GIVE_MS, INIT_PEEK_MS } from './types.ts';

const PHASE_MS = {
  INIT_PEEK: INIT_PEEK_MS,
  DRAW: DRAW_MS,
  DECIDE: DECIDE_MS,
  ABILITY: ABILITY_MS,
  GIVE: GIVE_MS,
};

export function enterPhase(draft: RoomState, phase: keyof typeof PHASE_MS, nowMs: number): void {
  draft.phase = phase;
  draft.deadlineMs = nowMs + PHASE_MS[phase];
}

export function passTurn(draft: RoomState, nowMs: number): void {
  const current = draft.seats.findIndex((seat) => seat.seatId === draft.turnSeatId);
  draft.turnSeatId = draft.seats[(current + 1) % draft.seats.length]!.seatId;
  draft.turnCount += 1;
  draft.ability = null;
  draft.peeks = [];
  enterPhase(draft, 'DRAW', nowMs);
}

/** Finishes the current turn, ending the match after the last one owed to a Cambio call. */
export function endTurn(draft: RoomState, events: EngineEvent[], nowMs: number): void {
  if (draft.cambio) {
    draft.cambio.turnsLeft -= 1;
    if (draft.cambio.turnsLeft === 0) {
      showdown(draft, events, nowMs, 'CAMBIO');
      return;
    }
  }
  passTurn(draft, nowMs);
}

export function showdown(
  draft: RoomState, events: EngineEvent[], nowMs: number,
  reason: MatchResult['reason'], clearedSeatId?: string,
): void {
  const scores = Object.fromEntries(draft.seats.map((seat) => [
    seat.seatId,
    seat.slots.reduce((sum, card) => sum + (card ? cardValue(card, draft.config) : 0), 0),
  ]));
  draft.result = {
    reason,
    scores,
    winners: clearedSeatId ? [clearedSeatId] : lowestScorers(scores, draft.cambio?.callerSeatId),
  };
  draft.phase = 'SHOWDOWN';
  draft.deadlineMs = null;
  draft.turnSeatId = null;
  draft.ability = null;
  draft.give = null;
  draft.snapWindow = null;
  draft.peeks = [];
  log(draft, events, nowMs, { type: 'SHOWDOWN', seatId: clearedSeatId ?? null });
}

function lowestScorers(scores: Record<string, number>, callerSeatId?: string): string[] {
  const lowest = Math.min(...Object.values(scores));
  const tied = Object.keys(scores).filter((seatId) => scores[seatId] === lowest);
  // The caller only wins outright.
  return tied.length > 1 ? tied.filter((seatId) => seatId !== callerSeatId) : tied;
}
