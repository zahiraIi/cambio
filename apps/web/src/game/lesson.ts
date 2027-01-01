import { applyCommand, type CardFace, createRoom, createSeed, type EngineCommand, eventsForSeat, projectForSeat, type RoomState } from '@cambio/engine';
import type { Me } from '../cosmetics.ts';
import type { Handlers, Link } from './connection.ts';
import type { Move } from './rules.ts';

const ME = 'you';
const BOT = 'bot-1';
const BOT_MS = 1500;
/** The opening look lasts until the player says so, so its clock is set far ahead. */
const AHEAD_MS = 3_600_000;
const LAST_LOOK_MS = 3000;

const cards = (text: string): CardFace[] => text.split(' ').map((card) => ({ rank: card.slice(0, -1), suit: card.slice(-1) }) as CardFace);
const MINE = cards('QC 3H 8S 4H');
const THEIRS = cards('5C AC 6C JD');
const OPENING = cards('5S');
/** In the order they are drawn. */
const DRAWS = cards('2D 3C 9S 7H 10S KD');

/** What the player is told, and the only moves that work meanwhile. Nothing is said while the bot plays. */
export interface Coach { say: string; why: string; allows: (move: Move) => boolean; next: { text: string; go: () => void } | null }

type Beat =
  | { say: string; why: string; allows: (move: Move) => boolean }
  /** Waits for a button, then lets time run out. */
  | { say: string; why: string; next: string }
  | { bot: Move }
  | { wait: number };

const only = (type: Move['type'], slotIndex?: number) => (move: Move): boolean => move.type === type && (
  slotIndex === undefined || ('slotIndex' in move && move.slotIndex === slotIndex) || ('targetSlotIndex' in move && move.targetSlotIndex === slotIndex && move.targetSeatId === ME));
const looks = (move: Move): boolean => move.type === 'PEEK_INITIAL' && move.slotIndex < 2;
const draw: Beat = { bot: { type: 'DRAW_DECK' } };

export const BEATS: Beat[] = [
  { say: 'These four cards are yours. Look at the two that glow', why: 'The lowest total wins. You only get to see two', allows: looks },
  { say: 'And the other one', why: 'You have to remember them', allows: looks },
  { say: 'A queen is 10 points, and a 3 is 3', why: 'So the queen has to go. Remember where they are', next: 'Got it' },
  { say: 'Your turn. Take the top card of the deck', why: 'Only you will see it', allows: only('DRAW_DECK') },
  { say: 'A 2 is far better than your queen. Tap your first card', why: 'The 2 takes its place, and the queen is thrown away', allows: only('SWAP_DRAWN_WITH_SLOT', 0) },
  draw, { bot: { type: 'DISCARD_DRAWN', useAbility: false } },
  { say: 'The bot threw away a 3, and you have one. Tap your 3', why: 'That’s a snap. Anyone can do it, on any turn, until someone draws', allows: only('SNAP_ATTEMPT', 1) },
  { say: 'One card fewer. Now take your turn', why: 'A wrong snap would have cost you an extra card', allows: only('DRAW_DECK') },
  { say: 'A 9 has a power: it lets you look at one of your cards', why: 'Powers only work on a card straight from the deck', allows: (move) => move.type === 'DISCARD_DRAWN' && move.useAbility === true },
  { say: 'Look at the card in the middle', why: 'You haven’t seen this one', allows: only('USE_ABILITY_TARGET', 2) },
  { say: 'An 8. That’s your worst card now', why: 'Other powers look at someone else’s card, or swap cards', allows: only('DECLINE_ABILITY') },
  draw, { bot: { type: 'SWAP_DRAWN_WITH_SLOT', slotIndex: 1 } },
  { say: 'The bot threw away an ace, worth 1. Take it', why: 'You can take from the discard pile instead of the deck', allows: only('DRAW_DISCARD') },
  { say: 'Swap it for your 8', why: 'It’s the card in the middle', allows: only('SWAP_DRAWN_WITH_SLOT', 2) },
  draw, { bot: { type: 'DISCARD_DRAWN', useAbility: false } },
  { say: 'You have a 2, an ace, and one you haven’t seen. Call Cambio', why: 'Call it when you think you’re lowest. Everyone else gets one more turn', allows: only('CALL_CAMBIO') },
  draw, { bot: { type: 'SWAP_DRAWN_WITH_SLOT', slotIndex: 3 } },
  { wait: LAST_LOOK_MS },
];

/** Plays an arranged game in the browser, in place of a connection to a room. */
export class Lesson implements Link {
  private state: RoomState;
  private at = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly handlers: Handlers, me: Me) {
    this.state = createRoom('lesson', { jokers: false });
    const { username, avatarConfig, cardBackTheme } = me;
    this.state = this.apply({ type: 'JOIN_SEAT' }, ME, { displayName: username, cosmetics: { avatarConfig, cardBackTheme, deckFaceTheme: 'classic_ivory' } })!;
    this.state = arrange(this.apply({ type: 'START_GAME', botCount: 1 }, ME)!);
    // After the table is ready to listen.
    this.timer = setTimeout(() => {
      this.handlers.onView(this.view(), [], true, []);
      this.play();
    }, 0);
  }

  send(move: Parameters<Link['send']>[0]): boolean {
    const beat = BEATS[this.at];
    if (beat && 'allows' in beat && beat.allows(move as Move) && this.take(move as Move, ME)) this.advance();
    return true;
  }

  close(): void {
    clearTimeout(this.timer);
  }

  private advance(): void {
    this.at += 1;
    this.play();
  }

  private play(): void {
    const beat = BEATS[this.at];
    const { onCoach } = this.handlers;
    const quiet = { say: '', why: '', allows: () => false, next: null };
    if (!beat) return onCoach!({ ...quiet, why: 'A red king is the best card of all, at −1. The rest is under Rules' });
    const runOut = () => {
      if (this.take({ type: 'TIMEOUT' }, null)) this.advance();
    };
    if ('allows' in beat) onCoach!({ ...beat, next: null });
    else if ('next' in beat) onCoach!({ ...beat, allows: () => false, next: { text: beat.next, go: runOut } });
    else {
      onCoach!(quiet);
      this.timer = setTimeout('wait' in beat ? runOut : () => {
        if (this.take(beat.bot, BOT)) this.advance();
      }, 'wait' in beat ? beat.wait : BOT_MS);
    }
  }

  private take(move: Move | { type: 'TIMEOUT' }, seatId: string | null): boolean {
    const events: Parameters<typeof eventsForSeat>[0] = [];
    const next = this.apply(move, seatId, undefined, events);
    if (!next) return false;
    this.state = next;
    const mine = eventsForSeat(events, ME);
    for (const event of mine) if ('peek' in event) this.handlers.onPeek({ type: 'PEEK_REVEAL', ...event.peek });
    this.handlers.onView(this.view(), mine.flatMap((event) => ('entry' in event ? [event.entry] : [])), false, []);
    return true;
  }

  private view() {
    const view = projectForSeat(this.state, ME, Date.now());
    // Nobody is against the clock here, so none is shown.
    return ['DRAW', 'DECIDE', 'ABILITY'].includes(view.phase) ? { ...view, deadlineMs: null } : view;
  }

  private apply(
    move: Move | { type: 'TIMEOUT' }, seatId: string | null, joiner?: NonNullable<Parameters<typeof applyCommand>[2]['joiner']>,
    events: Parameters<typeof eventsForSeat>[0] = [],
  ): RoomState | null {
    const command = { ...move, clientCmdId: '', expectedSeq: this.state.seq } as EngineCommand;
    const isOpening = this.state.phase === 'LOBBY' || this.state.phase === 'INIT_PEEK';
    const nowMs = move.type === 'TIMEOUT' ? this.state.deadlineMs! : Date.now() + (isOpening ? AHEAD_MS : 0);
    const result = applyCommand(this.state, command, { seatId, nowMs, seed: createSeed(), ...(joiner && { joiner }) });
    if (!result.ok) return null;
    events.push(...result.events);
    return result.nextState;
  }
}

/** Puts the lesson's cards where they belong, by trading places, so it is still one whole deck. */
function arrange(state: RoomState): RoomState {
  const [mine, theirs] = state.seats.map((seat) => seat.slots.map((card) => card!));
  const places = [...mine!, ...theirs!, ...state.discard, ...state.deck.toReversed()];
  [...MINE, ...THEIRS, ...OPENING, ...DRAWS].forEach(({ rank, suit }, i) => {
    const from = places.find((card) => card.rank === rank && card.suit === suit)!;
    const to = places[i]!;
    Object.assign(from, { rank: to.rank, suit: to.suit });
    Object.assign(to, { rank, suit });
  });
  return state;
}
