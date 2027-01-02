import type { AbilityKind, CardFace, GameCommand, MoveLogEntry, SeatView, SlotRef } from '@cambio/engine';

type WithoutEnvelope<C> = C extends GameCommand ? Omit<C, 'clientCmdId' | 'expectedSeq'> : never;
export type Move = WithoutEnvelope<GameCommand>;

const SUITS = { H: '♥', D: '♦', C: '♣', S: '♠', JOKER: '★' } as const;
export const suitSign = (card: CardFace): string => SUITS[card.suit];
export const isRed = (card: CardFace): boolean => card.suit === 'H' || card.suit === 'D';
export const cardName = (card: CardFace): string => (card.rank === 'JOKER' ? 'Joker' : card.rank + SUITS[card.suit]);

/** What discarding this card from the deck lets you do. Hands may all be locked against swaps. */
function powerOf(card: CardFace, canSwap: boolean): string | null {
  switch (card.rank) {
    case '7': case '8': return 'peek at theirs';
    case '9': case '10': return 'peek at your own';
    case 'J': case 'Q': return canSwap ? 'blind swap' : null;
    case 'K': return isRed(card) ? null : canSwap ? 'peek and swap' : 'peek at theirs';
    default: return null;
  }
}

export type Target = { kind: 'deck' } | { kind: 'discard' } | ({ kind: 'slot' } & SlotRef);
/** What clicking a target does now. */
export type Click =
  | { kind: 'move'; move: Move; isPrompted: boolean }
  /** Chooses the first of the two cards a blind swap needs. */
  | { kind: 'choose'; slot: SlotRef };

export const seatOf = (view: SeatView, seatId: string) => view.seats.find((seat) => seat.seatId === seatId)!;
export const mySeat = (view: SeatView) => seatOf(view, view.viewerSeatId);
export const lookedAt = (view: SeatView): number => mySeat(view).slots.filter((slot) => slot?.knownByViewer).length;

/** The spots in a hand worth showing: those with a card, and one still waiting for the card it is owed. */
export const spotsOf = (view: SeatView, seatId: string): number[] => {
  const owed = view.phase === 'GIVE' && view.give?.to.seatId === seatId ? view.give.to.slotIndex : null;
  return seatOf(view, seatId).slots.flatMap((slot, i) => (slot || i === owed ? [i] : []));
};

/** Nobody may swap or snap the cards of whoever called Cambio, who may not snap either. */
const isLocked = (view: SeatView, seatId: string): boolean => view.cambio?.callerSeatId === seatId;

const canTakeDiscard = (view: SeatView): boolean => view.discardTop?.canTake ?? false;

export function clickOn(view: SeatView, target: Target, chosen: SlotRef | null): Click | null {
  const me = view.viewerSeatId;
  const isMyTurn = view.turnSeatId === me;
  const prompted = (move: Move): Click => ({ kind: 'move', move, isPrompted: true });

  if (target.kind !== 'slot') {
    if (view.phase !== 'DRAW' || !isMyTurn) return null;
    if (target.kind === 'deck') return prompted({ type: 'DRAW_DECK' });
    return canTakeDiscard(view) ? prompted({ type: 'DRAW_DISCARD' }) : null;
  }

  const { seatId, slotIndex } = target;
  const card = seatOf(view, seatId).slots[slotIndex];
  if (!card) return null;
  const isMine = seatId === me;
  switch (view.phase) {
    case 'INIT_PEEK':
      return isMine && !card.knownByViewer && lookedAt(view) < 2 ? prompted({ type: 'PEEK_INITIAL', slotIndex }) : null;
    case 'GIVE':
      return isMine && view.give!.fromSeatId === me ? prompted({ type: 'GIVE_CARD', ownSlotIndex: slotIndex }) : null;
    case 'DECIDE':
      if (isMyTurn) return isMine ? prompted({ type: 'SWAP_DRAWN_WITH_SLOT', slotIndex }) : null;
      break;
    case 'ABILITY':
      if (isMyTurn && view.ability!.ability !== 'LOOKING') return abilityClick(view, { seatId, slotIndex }, chosen);
      break;
    case 'DRAW':
    case 'LAST_SNAP':
      break;
    default:
      return null;
  }
  if (!view.snap?.open || isLocked(view, me) || isLocked(view, seatId)) return null;
  return {
    kind: 'move',
    isPrompted: false,
    move: {
      type: 'SNAP_ATTEMPT', targetSeatId: seatId, targetSlotIndex: slotIndex,
      targetCardId: card.cardId, discardSeq: view.snap.discardSeq,
    },
  };
}

function abilityClick(view: SeatView, slot: SlotRef, chosen: SlotRef | null): Click | null {
  const { ability, validTargets } = view.ability!;
  const isMine = slot.seatId === view.viewerSeatId;
  const use = (target: SlotRef, ownSlotIndex?: number): Click => ({
    kind: 'move',
    isPrompted: true,
    move: {
      type: 'USE_ABILITY_TARGET', targetSeatId: target.seatId, targetSlotIndex: target.slotIndex,
      ...(ownSlotIndex !== undefined && { ownSlotIndex }),
    },
  });
  if (ability === 'BLACK_KING_SWAP') return isMine ? use(validTargets[0]!, slot.slotIndex) : null;
  if (ability === 'BLIND_SWAP') {
    if (isLocked(view, slot.seatId)) return null;
    if (!chosen || (chosen.seatId === view.viewerSeatId) === isMine) return { kind: 'choose', slot };
    return isMine ? use(chosen, slot.slotIndex) : use(slot, chosen.slotIndex);
  }
  return validTargets.some((t) => t.seatId === slot.seatId && t.slotIndex === slot.slotIndex) ? use(slot) : null;
}

export interface Button { text: string; move: Move; isMain?: boolean }

export function buttonsFor(view: SeatView): Button[] {
  if (view.turnSeatId !== view.viewerSeatId) return [];
  if (view.phase === 'DRAW' && !view.cambio) return [{ text: 'Call Cambio', move: { type: 'CALL_CAMBIO' } }];
  if (view.phase === 'DECIDE') {
    const { source, card } = view.drawn!;
    const power = source === 'DECK' && card ? powerOf(card, view.seats.some((seat) => seat.seatId !== view.viewerSeatId && !isLocked(view, seat.seatId))) : null;
    const discard: Button = {
      text: power ? 'Just discard' : 'Discard', move: { type: 'DISCARD_DRAWN', useAbility: false },
    };
    return power
      ? [{ text: `Discard and ${power}`, move: { type: 'DISCARD_DRAWN', useAbility: true }, isMain: true }, discard]
      : [discard];
  }
  if (view.phase === 'ABILITY') {
    const { ability } = view.ability!;
    const text = ability === 'BLACK_KING_SWAP' ? 'Keep my hand' : ability === 'LOOKING' ? 'Done looking' : 'Skip';
    return [{ text, move: { type: 'DECLINE_ABILITY' } }];
  }
  return [];
}

const ABILITY_PROMPTS: Record<AbilityKind, string> = {
  PEEK_SELF: 'Pick one of your cards to look at',
  PEEK_OPP: 'Pick another player’s card to look at',
  BLIND_SWAP: 'Pick one of your cards and one of theirs to swap',
  BLACK_KING_PEEK: 'Pick another player’s card to look at',
  BLACK_KING_SWAP: 'Swap it with one of yours, or keep your hand',
  LOOKING: 'Remember it',
};

export const nameOf = (view: SeatView, seatId: string): string =>
  (seatId === view.viewerSeatId ? 'You' : seatOf(view, seatId).displayName);

export function promptFor(view: SeatView, chosen: SlotRef | null): string {
  const isMyTurn = view.turnSeatId === view.viewerSeatId;
  const who = view.turnSeatId ? nameOf(view, view.turnSeatId) : '';
  switch (view.phase) {
    case 'LOBBY':
      return 'Setting the table';
    case 'INIT_PEEK': {
      const left = 2 - lookedAt(view);
      if (left === 2) return 'Pick two of your cards to look at';
      return left === 1 ? 'Pick one more' : 'Remember them';
    }
    case 'DRAW':
      if (!isMyTurn) return `${who} is drawing`;
      if (view.cambio) return `Last turn. Take a card from ${canTakeDiscard(view) ? 'either pile' : 'the deck'}`;
      return `Your turn. Take a card${canTakeDiscard(view) ? '' : ' from the deck'}, or call Cambio`;
    case 'DECIDE':
      return isMyTurn ? 'Swap it for one of your cards, or discard it' : `${who} is deciding`;
    case 'ABILITY':
      if (!isMyTurn) return `${who} is ${view.ability!.ability === 'LOOKING' ? 'looking at a card' : 'using a power'}`;
      if (chosen) return chosen.seatId === view.viewerSeatId ? 'Now pick one of theirs' : 'Now pick one of yours';
      if (view.cambio && view.ability!.ability === 'BLIND_SWAP') {
        return `${ABILITY_PROMPTS.BLIND_SWAP}. ${nameOf(view, view.cambio.callerSeatId)}’s are locked`;
      }
      return ABILITY_PROMPTS[view.ability!.ability];
    case 'GIVE':
      return view.give!.fromSeatId === view.viewerSeatId
        ? `Nice snap. Pick a card to give ${nameOf(view, view.give!.to.seatId)}`
        : `${nameOf(view, view.give!.fromSeatId)} is giving a card away`;
    case 'LAST_SNAP':
      return isLocked(view, view.viewerSeatId) ? 'Last chance for the others to snap' : 'Last chance to snap';
    case 'SHOWDOWN': {
      const names = view.result!.winners.map((id) => nameOf(view, id));
      const verb = names.length === 1 && names[0] !== 'You' ? 'wins' : 'win';
      return `${names.join(' and ')} ${verb}${view.result!.reason === 'HAND_CLEARED' ? ' with no cards left' : ''}`;
    }
  }
}

/** One line of move history, or null for entries not worth showing. */
export function describe(view: SeatView, entry: MoveLogEntry): string | null {
  const isMe = entry.seatId === view.viewerSeatId;
  const who = entry.seatId ? nameOf(view, entry.seatId) : '';
  const s = isMe ? '' : 's';
  const card = entry.card ? cardName(entry.card) : '';
  const late = entry.timedOut ? ' (out of time)' : '';
  const own = entry.ownSlotIndex === undefined ? '' : `card ${entry.ownSlotIndex + 1}`;
  const { target } = entry;
  let owner = '';
  if (target) {
    if (target.seatId === view.viewerSeatId) owner = 'your';
    else owner = target.seatId === entry.seatId ? 'their own' : `${nameOf(view, target.seatId)}’s`;
  }
  const aimed = target ? `${owner} card ${target.slotIndex + 1}` : '';
  switch (entry.type) {
    case 'PLAYER_JOINED': return null;
    case 'GAME_STARTED': return 'Cards dealt';
    case 'TURNS_BEGAN': return 'Play begins';
    case 'DREW_DECK': return `${who} draw${s} from the deck${late}`;
    case 'DREW_DISCARD': return `${who} take${s} ${card} from the discard pile`;
    case 'DISCARDED': return `${who} discard${s} ${card}${late}`;
    case 'SWAPPED': return `${who} swap${s} out ${own}, ${card}`;
    case 'PEEKED': return `${who} look${s} at ${aimed}`;
    case 'BLIND_SWAPPED':
    case 'KING_SWAPPED': return `${who} swap${s} ${isMe ? 'your' : 'their'} ${own} with ${aimed}`;
    case 'ABILITY_SKIPPED': return `${who} skip${s} the power${late}`;
    case 'SNAPPED': return `${who} snap${s} ${aimed}, ${card}`;
    case 'SNAP_FAILED': return `${who} miss${isMe ? '' : 'es'} a snap on ${aimed}${own && ` and take${s} a penalty card`}`;
    case 'GAVE_CARD': return `${who} give${s} a card to ${target!.seatId === view.viewerSeatId ? 'you' : nameOf(view, target!.seatId)}${late}`;
    case 'CAMBIO_CALLED': return `${who} call${s} Cambio`;
    case 'RESHUFFLED': return 'The discard pile is shuffled back into the deck';
    case 'SHOWDOWN': return 'Cards revealed';
  }
}

/** News about the viewer's own cards that must not be missed. */
export function alertFor(view: SeatView, entry: MoveLogEntry): string | null {
  if (entry.type === 'CAMBIO_CALLED') return `${describe(view, entry)}. Everyone else gets one more turn`;
  const isAboutMe = entry.target?.seatId === view.viewerSeatId && entry.seatId !== view.viewerSeatId;
  return isAboutMe ? describe(view, entry) : null;
}

export type Tone = 'plain' | 'good' | 'bad' | 'swap' | 'look';

/** The tag shown on a player after they act. */
export function tagFor(entry: MoveLogEntry): { text: string; tone: Tone } | null {
  switch (entry.type) {
    case 'DREW_DECK': return { text: 'Draws', tone: 'plain' };
    case 'DREW_DISCARD': return { text: 'Takes', tone: 'plain' };
    case 'DISCARDED': return { text: 'Discards', tone: 'plain' };
    case 'SWAPPED': return { text: 'Keeps it', tone: 'plain' };
    case 'PEEKED': return { text: 'Looks', tone: 'look' };
    case 'BLIND_SWAPPED':
    case 'KING_SWAPPED': return { text: 'Swaps', tone: 'swap' };
    case 'SNAPPED': return { text: 'Snap!', tone: 'good' };
    case 'SNAP_FAILED': return { text: 'Missed', tone: 'bad' };
    case 'GAVE_CARD': return { text: 'Gives', tone: 'swap' };
    case 'CAMBIO_CALLED': return { text: 'Cambio!', tone: 'good' };
    default: return null;
  }
}

/** Who can start: the first player who is connected. The room decides the same way. */
export const hostOf = (view: SeatView, away: string[]): string | undefined =>
  view.seats.find((seat) => !away.includes(seat.seatId))?.seatId;

export const REASONS: Record<string, string> = {
  NOT_HOST: 'Only the host can start.',
  NOT_ENOUGH_PLAYERS: 'You need at least two at the table. Add a bot or invite someone.',
  ROOM_FULL: 'That’s more than six at the table. Choose fewer bots.',
  STALE_SEQ: 'The table changed just before that. Try again.',
  PLAY_PAUSED: 'Wait for the card to be given.',
  HAND_LOCKED: 'That hand is locked, because its player called Cambio.',
  SNAP_PAUSED: 'Wrong card. Wait a moment before you snap again.',
  HAND_FULL: 'With 8 cards you get one guess for each discard.',
  UNAVAILABLE: 'The server couldn’t save that move. Try again.',
};

/** Why a move was refused. Says who won when a snap or a draw came second. */
export function whyNot(view: SeatView | null, reason: string, log: MoveLogEntry[]): string {
  const last = log.findLast((entry) => ['SNAPPED', 'DISCARDED', 'SWAPPED', 'DREW_DECK', 'DREW_DISCARD'].includes(entry.type));
  const winner = view && last?.seatId ? nameOf(view, last.seatId) : null;
  if (winner && last!.type === 'SNAPPED' && ['SNAP_REJECTED', 'INVALID_TARGET'].includes(reason)) return `${winner} snapped first.`;
  if (reason !== 'SNAP_REJECTED') return REASONS[reason] ?? 'You can’t do that right now.';
  return winner && last!.type.startsWith('DREW') ? `${winner} drew first.` : 'Too late to snap that one.';
}

/** Tells the player that they can snap, or why they cannot. */
export function snapHint(view: SeatView): string {
  if (!view.snap?.open || !['DRAW', 'ABILITY', 'LAST_SNAP'].includes(view.phase)) return '';
  if (isLocked(view, view.viewerSeatId)) return 'Your hand is locked';
  const isMyTurn = view.turnSeatId === view.viewerSeatId;
  if (isMyTurn && view.phase === 'ABILITY' && view.ability!.ability !== 'LOOKING') return '';
  const rank = view.snap.rank === 'JOKER' ? 'joker' : view.snap.rank;
  const article = ['A', '8'].includes(rank) ? 'an' : 'a';
  return `Snap open. Tap any card you think is ${article} ${rank}${isMyTurn && view.phase === 'DRAW' ? ', before you draw' : ''}${view.cambio ? `. ${nameOf(view, view.cambio.callerSeatId)}’s are locked` : ''}`;
}
