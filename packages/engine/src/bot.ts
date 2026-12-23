import { cardValue } from './deck.ts';
import type { GameCommand, SeatView } from './protocol.ts';
import type { CardFace, Difficulty, SlotRef } from './types.ts';
import { INIT_PEEK_COUNT, MAX_SLOTS } from './types.ts';

/** Returns a number in [0, 1). */
export type Rng = () => number;
/** Faces a bot remembers, by card id. */
export type BotMemory = Record<string, CardFace>;
type WithoutEnvelope<C> = C extends GameCommand ? Omit<C, 'clientCmdId' | 'expectedSeq'> : never;
export type BotAction = WithoutEnvelope<GameCommand>;

const UNKNOWN_VALUE = 6;
const CAMBIO_AT = 5;
const CAMBIO_BY_TURN = 60;
const TAKE_DISCARD_GAIN = 3;
const CASUAL_FORGET = 0.12;
const CASUAL_MISS_SNAP = 0.5;

/**
 * Updates a bot's memory from its own view. Bots are given nothing but `SeatView`, so they know
 * only what a player in that seat could. Call it after every state change.
 */
export function observe(
  memory: BotMemory, view: SeatView, difficulty: Difficulty, rng: Rng,
): BotMemory {
  const next: BotMemory = {};
  const recall = (cardId: string, visible: CardFace | undefined) => {
    if (visible) next[cardId] = visible;
    else if (memory[cardId] && !(difficulty === 'casual' && rng() < CASUAL_FORGET)) {
      next[cardId] = memory[cardId];
    }
  };
  for (const seat of view.seats) {
    for (const slot of seat.slots) if (slot) recall(slot.cardId, slot.card);
  }
  if (view.drawn) recall(view.drawn.cardId, view.drawn.card);
  return next;
}

interface KnownSlot extends SlotRef {
  cardId: string;
  face: CardFace | undefined;
  /** Remembered value, or the average for an unknown card. */
  value: number;
}

/** Every card on the table as this bot understands it, split into its own and others'. */
function readTable(view: SeatView, memory: BotMemory): { own: KnownSlot[]; others: KnownSlot[] } {
  const all = view.seats.flatMap((seat) => seat.slots.flatMap((slot): KnownSlot[] => {
    if (!slot) return [];
    const face = slot.card ?? memory[slot.cardId];
    return [{
      seatId: seat.seatId, slotIndex: slot.slotIndex, cardId: slot.cardId, face,
      value: face ? cardValue(face, view.config) : UNKNOWN_VALUE,
    }];
  }));
  return {
    own: all.filter((slot) => slot.seatId === view.viewerSeatId),
    others: all.filter((slot) => slot.seatId !== view.viewerSeatId),
  };
}

const highest = (slots: KnownSlot[]): KnownSlot | undefined =>
  slots.reduce<KnownSlot | undefined>((best, s) => (!best || s.value > best.value ? s : best), undefined);
const lowest = (slots: KnownSlot[]): KnownSlot | undefined =>
  slots.reduce<KnownSlot | undefined>((best, s) => (!best || s.value < best.value ? s : best), undefined);

/** The bot's move if the table is waiting on it, otherwise null. */
export function decideTurn(view: SeatView, memory: BotMemory): BotAction | null {
  const { own, others } = readTable(view, memory);
  const worst = highest(own);
  if (!worst) return null;
  if (view.phase === 'GIVE') {
    return view.give!.fromSeatId === view.viewerSeatId
      ? { type: 'GIVE_CARD', ownSlotIndex: worst.slotIndex }
      : null;
  }
  if (view.phase === 'INIT_PEEK') {
    const { slots } = view.seats.find((seat) => seat.seatId === view.viewerSeatId)!;
    const next = slots.findLast((slot) => slot && !slot.knownByViewer);
    const picked = slots.filter((slot) => slot?.knownByViewer).length;
    return next && picked < INIT_PEEK_COUNT ? { type: 'PEEK_INITIAL', slotIndex: next.slotIndex } : null;
  }
  if (view.turnSeatId !== view.viewerSeatId) return null;
  switch (view.phase) {
    case 'DRAW':
      return decideDraw(view, own, worst);
    case 'DECIDE':
      return cardValue(view.drawn!.card!, view.config) < worst.value
        ? { type: 'SWAP_DRAWN_WITH_SLOT', slotIndex: worst.slotIndex }
        : { type: 'DISCARD_DRAWN', useAbility: true };
    case 'ABILITY':
      return decideAbility(view, own, others, worst);
    default:
      return null;
  }
}

function decideDraw(view: SeatView, own: KnownSlot[], worst: KnownSlot): BotAction {
  const total = own.reduce((sum, slot) => sum + slot.value, 0);
  if (!view.cambio && (total <= CAMBIO_AT || view.turnCount >= CAMBIO_BY_TURN)) {
    return { type: 'CALL_CAMBIO' };
  }
  const top = view.discardTop;
  return top?.canTake && worst.value - cardValue(top, view.config) >= TAKE_DISCARD_GAIN
    ? { type: 'DRAW_DISCARD' }
    : { type: 'DRAW_DECK' };
}

function decideAbility(
  view: SeatView, own: KnownSlot[], others: KnownSlot[], worst: KnownSlot,
): BotAction {
  const target = (slot: KnownSlot, ownSlotIndex?: number): BotAction => ({
    type: 'USE_ABILITY_TARGET', targetSeatId: slot.seatId, targetSlotIndex: slot.slotIndex,
    ...(ownSlotIndex !== undefined && { ownSlotIndex }),
  });
  const decline: BotAction = { type: 'DECLINE_ABILITY' };
  const swappable = others.filter((slot) => slot.seatId !== view.cambio?.callerSeatId);
  const unknownIn = (slots: KnownSlot[]) => slots.find((slot) => !slot.face);

  switch (view.ability!.ability) {
    case 'LOOKING':
      return decline;
    case 'PEEK_SELF': {
      const slot = unknownIn(own);
      return slot ? target(slot) : decline;
    }
    case 'PEEK_OPP': {
      const slot = unknownIn(others);
      return slot ? target(slot) : decline;
    }
    case 'BLACK_KING_PEEK': {
      const slot = unknownIn(swappable) ?? lowest(swappable);
      return slot ? target(slot) : decline;
    }
    case 'BLIND_SWAP': {
      const bad = highest(own.filter((slot) => slot.face));
      const best = lowest(swappable);
      return bad && best && bad.value > UNKNOWN_VALUE && best.value < bad.value
        ? target(best, bad.slotIndex)
        : decline;
    }
    case 'BLACK_KING_SWAP': {
      const [ref] = view.ability!.validTargets;
      const peeked = others.find((s) => s.seatId === ref!.seatId && s.slotIndex === ref!.slotIndex)!;
      // A casual bot may already have forgotten the card it looked at.
      return peeked.face && peeked.value < worst.value ? target(peeked, worst.slotIndex) : decline;
    }
  }
}

/** A snap on a card the bot remembers, or null. Ask once per seat for each `discardSeq`. */
export function decideSnap(
  view: SeatView, memory: BotMemory, difficulty: Difficulty, rng: Rng,
): BotAction | null {
  if (!view.snap?.open || view.phase === 'GIVE' || view.phase === 'SHOWDOWN') return null;
  if (view.drawn?.seatId === view.viewerSeatId) return null;
  const { own, others } = readTable(view, memory);
  if (own.length >= MAX_SLOTS) return null;
  const caller = view.cambio?.callerSeatId;
  if (caller === view.viewerSeatId) return null;

  const { rank, discardSeq } = view.snap;
  const matches = (slot: KnownSlot) => slot.face?.rank === rank;
  // Losing a red king raises the total, and a swap for one's worst card must shed points.
  const match = own.find((slot) => matches(slot) && slot.value >= 0)
    ?? (highest(own)!.value > 0 ? others.find((slot) => matches(slot) && slot.seatId !== caller) : undefined);
  if (!match) return null;
  if (difficulty === 'casual' && rng() < CASUAL_MISS_SNAP) return null;
  return {
    type: 'SNAP_ATTEMPT', targetSeatId: match.seatId, targetSlotIndex: match.slotIndex,
    targetCardId: match.cardId, discardSeq,
  };
}
