import type { CardFace, MoveLogEntry, SeatView, SlotRef } from '@cambio/engine';
import {
  armOrigin, armTurn, drawnPlace, type Layout, type Place, type Point, slotPlace,
} from './layout.ts';
import { isCourt, loadFaces, pictureOf, signOf } from '../cards/pictures.ts';
import { type Click, isRed, nameOf, spotsOf, type Target } from './rules.ts';

type Face = CardFace | null;
interface CardNode {
  id: string;
  root: HTMLElement;
  tilt: HTMLElement;
  flip: HTMLElement;
  front: HTMLElement;
  shadow: HTMLElement;
  place: Place;
  face: Face;
}
interface Goal { isSeen?: boolean; id: string; place: Place; face: Face; target: Target | null; label: string }
interface Motion {
  duration: number;
  delay: number;
  /** Height of the arc. */
  lift: number;
  /** How far the path bows sideways. */
  bend: number;
  ease: (t: number) => number;
  /** The share of the time spent settling after the card touches down. */
  settle?: number;
  /** Degrees it swings round on the way, and back. */
  sway?: number;
  /** Rises before it goes and drops once it is there, rather than following an arc. */
  isLifted?: boolean;
}

/** Cards leave fast and arrive gently, as if thrown. */
export const GLIDE: Motion = { duration: 540, delay: 0, lift: 78, bend: 0, ease: toss, settle: 0.18, sway: 7 };
/** When one of your own cards is swapped out, the new one follows it. */
export const FOLLOW_MS = 150;
export const REVEAL_GAP_MS = 55;
export const CROSS_MS = 1350;
export const REACH_MS = 260;
export const SLAP_MS = 300;
const MARK_MS = 4500;
const SAMPLES = 24;
/** Degrees a card leans into its flight, per pixel of each step, and at most. */
const BANK = 0.75;
const MAX_BANK = 30;
const SPARKS = 14;
/** Cards kept under the top of the discard pile. */
const PILE_DEPTH = 6;
const ARM_COLOURS = ['#f2b441', '#5b8def', '#e2604f', '#46b38a', '#a879e6', '#e58a3c'];
export const seatColour = (seatIndex: number): string => ARM_COLOURS[seatIndex % ARM_COLOURS.length]!;

function easeInOut(t: number): number {
  return t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
}
function toss(t: number): number {
  return mix(t * t * (3 - 2 * t), 1 - (1 - t) ** 3, 0.6);
}
/** Waits for the card to be picked up, and is there before it drops. */
const carry = (t: number) => easeInOut(Math.min(1, Math.max(0, (t - 0.14) / 0.68)));
const smooth = (from: number, to: number, t: number) => {
  const at = Math.min(1, Math.max(0, (t - from) / (to - from)));
  return at * at * (3 - 2 * at);
};
/** Speeds up all the way, so a card lands with a slap. */
const slam = (t: number) => t ** 2.4;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** One drawn edge stands for two cards, which is enough to look like paper. */
const CARDS_PER_SHEET = 2;
const MAX_DECK_SHEETS = 27;

/**
 * The cards. Each is one element for as long as it is in play, found by `cardId`, so it always
 * travels from wherever it is now. New state applies at once: motion only shows how it came about.
 */
export class Scene {
  isReduced = false;
  onPress: (target: Target) => void = () => {};
  private readonly plane: HTMLElement;
  private readonly trails: SVGSVGElement;
  private readonly deck: HTMLElement;
  private readonly sheets: HTMLElement[] = [];
  private readonly deckBack = make('div', 'sheet back');
  private readonly pool = make('div', 'pool');
  private deckHeight = 0;
  private readonly cards = new Map<string, CardNode>();
  private readonly targets = new Map<HTMLElement, Target>();
  private readonly bases = new Map<string, HTMLElement>();
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private pile: string[] = [];
  private layout: Layout;
  private view: SeatView | null = null;

  constructor(plane: HTMLElement, layout: Layout) {
    this.plane = plane;
    this.layout = layout;
    this.trails = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.trails.setAttribute('class', 'trails');
    this.deck = make('div', 'deck');
    this.deck.append(make('div', 'shadow'));
    for (let i = 0; i < MAX_DECK_SHEETS; i++) {
      const sheet = make('div', 'sheet');
      // Cards never sit perfectly square, so nudge each one a little.
      sheet.style.translate = `${Math.sin(i * 2.4) * 0.5}px ${Math.cos(i * 3.7) * 0.4}px ${i}px`;
      this.sheets.push(sheet);
    }
    this.deck.append(...this.sheets, this.deckBack);
    plane.replaceChildren(this.pool, this.trails, this.deck);
    loadFaces();
    plane.addEventListener('pointerdown', this.handlePointer);
    plane.addEventListener('keydown', this.handleKey);
    plane.addEventListener('pointermove', this.handleHover);
    this.placeDeck();
  }

  destroy(): void {
    this.plane.removeEventListener('pointerdown', this.handlePointer);
    this.plane.removeEventListener('keydown', this.handleKey);
    this.plane.removeEventListener('pointermove', this.handleHover);
    this.timers.forEach(clearTimeout);
    this.plane.replaceChildren();
  }

  setLayout(layout: Layout): void {
    if (layout === this.layout) return;
    this.layout = layout;
    this.placeDeck();
    this.bases.forEach((base) => base.remove());
    this.bases.clear();
  }

  /** `isShown` says whether a peeked card is still up. The server does not announce when one ends. */
  update(view: SeatView, events: MoveLogEntry[], isShown: (cardId: string) => boolean): void {
    if (this.view && this.view.matchId !== view.matchId) this.clear();
    const before = this.view;
    const isFirst = before === null;
    this.view = view;
    if (events.some((event) => event.type === 'RESHUFFLED')) this.sweepPile(view.discardTop?.cardId);

    const goals = this.goals(view, isShown);
    this.drawBases(view);
    this.deck.style.visibility = view.phase === 'LOBBY' ? 'hidden' : 'visible';
    this.stackDeck(view.deckCount);
    this.light(view);

    const effects = this.effects(view, events);
    this.targets.clear();
    this.targets.set(this.deck, { kind: 'deck' });
    for (const goal of goals) {
      let card = this.cards.get(goal.id);
      if (!card) {
        // Something new to us was drawn from the deck, unless we have just arrived.
        const isDealt = !isFirst && events.length > 0 && goal.target?.kind !== 'discard';
        const isTurnedOver = events.some((e) => ['DISCARDED', 'GAME_STARTED'].includes(e.type));
        card = this.add(goal, isDealt || (!isFirst && isTurnedOver) ? this.deckTop() : goal.place);
      }
      if (goal.target) this.targets.set(card.root, goal.target);
      card.root.classList.toggle('inert', !goal.target);
      if (!goal.target) card.root.classList.remove('live', 'prompted', 'chosen');
      card.root.setAttribute('aria-label', goal.isSeen && !goal.face ? `${goal.label}, seen` : goal.label);
      card.root.classList.toggle('seen', goal.isSeen === true);
      this.move(card, goal.place, goal.face, effects.get(goal.id) ?? GLIDE);
    }
    const kept = new Set(goals.map((goal) => goal.id));
    for (const [id, card] of this.cards) if (!kept.has(id)) this.remove(card);
    for (const event of events) this.flourish(view, event, before ?? view);
  }

  /** Marks what can be clicked, and what the player is being asked to click. */
  setClicks(clickFor: (target: Target) => Click | null, chosen: SlotRef | null): void {
    for (const [node, target] of this.targets) {
      const click = clickFor(target);
      const isPrompted = click?.kind === 'choose' || (click?.kind === 'move' && click.isPrompted);
      node.classList.toggle('live', click !== null);
      node.classList.toggle('prompted', isPrompted);
      node.classList.toggle('chosen', target.kind === 'slot' && chosen !== null
        && target.seatId === chosen.seatId && target.slotIndex === chosen.slotIndex);
      if (click) {
        node.setAttribute('role', 'button');
        node.tabIndex = 0;
      } else {
        node.removeAttribute('role');
        node.removeAttribute('tabindex');
      }
    }
  }

  // ------------------------------------------------------------------- goals

  private order(view: SeatView, seatId: string): number {
    const index = (id: string) => view.seats.findIndex((seat) => seat.seatId === id);
    return (index(seatId) - index(view.viewerSeatId) + view.seats.length) % view.seats.length;
  }

  private slot(view: SeatView, ref: SlotRef): Place {
    const order = this.order(view, ref.seatId);
    let index = ref.slotIndex;
    let count = view.seats.find((seat) => seat.seatId === ref.seatId)!.slots.length;
    // The viewer's row closes up as cards go. Everyone else's stay put, so you can keep track of them.
    if (order === 0) {
      const spots = spotsOf(view, ref.seatId);
      index = spots.filter((spot) => spot < ref.slotIndex).length;
      count = spots.length;
    }
    return slotPlace(this.layout, order, view.seats.length, index, Math.max(count, index + 1));
  }

  private goals(view: SeatView, isShown: (cardId: string) => boolean): Goal[] {
    const goals: Goal[] = [];
    for (const seat of view.seats) {
      const isMine = seat.seatId === view.viewerSeatId;
      for (const slot of seat.slots) {
        if (!slot) continue;
        const ref = { seatId: seat.seatId, slotIndex: slot.slotIndex };
        const isUp = slot.faceUp && (view.phase === 'SHOWDOWN' || isShown(slot.cardId));
        const place = this.slot(view, ref);
        // A card you are looking at comes up to meet you.
        if (isUp && view.phase !== 'SHOWDOWN') {
          Object.assign(place, isMine
            ? { z: place.z + 34, y: place.y - 14, tilt: -30 }
            : { z: 110, scale: place.scale * 1.55, tilt: -32 });
        }
        const owner = isMine ? 'Your' : `${seat.displayName}’s`;
        goals.push({
          isSeen: slot.knownByViewer, id: slot.cardId, place, face: isUp ? slot.card! : null, target: { kind: 'slot', ...ref },
          label: `${owner} card ${slot.slotIndex + 1}, ${isUp ? spoken(slot.card!) : 'face down'}`,
        });
      }
    }
    if (view.drawn) {
      const { cardId, seatId, card } = view.drawn;
      goals.push({
        id: cardId, face: card ?? null, target: null, place: drawnPlace(this.layout, this.order(view, seatId), view.seats.length),
        label: `${nameOf(view, seatId)} drew ${card ? spoken(card) : 'a card'}`,
      });
    }
    goals.push(...this.pileGoals(view));
    return goals;
  }

  private pileGoals(view: SeatView): Goal[] {
    const top = view.discardTop;
    if (!top) {
      this.pile = [];
      return [];
    }
    const at = this.pile.indexOf(top.cardId);
    this.pile = at >= 0 ? this.pile.slice(0, at + 1) : [...this.pile, top.cardId].slice(-PILE_DEPTH);
    // Cards that have gone back into play are no longer in the pile.
    const elsewhere = new Set(view.seats.flatMap((seat) => seat.slots.map((slot) => slot?.cardId)));
    this.pile = this.pile.filter((id) => !elsewhere.has(id) && id !== view.drawn?.cardId);
    return this.pile.map((id, i) => {
      const isTop = id === top.cardId;
      const jitter = scatter(id);
      return {
        id,
        face: isTop ? top : this.cards.get(id)?.face ?? null,
        target: isTop ? { kind: 'discard' } : null,
        label: isTop ? `Discard pile, ${spoken(top)}` : '',
        place: {
          x: this.layout.discard.x + jitter.x, y: this.layout.discard.y + jitter.y, z: 2 + i * 2.5,
          turn: jitter.turn, scale: 1, tilt: 0,
        },
      };
    });
  }

  // ----------------------------------------------------------------- motions

  /** How each card named by an event should travel. */
  private effects(view: SeatView, events: MoveLogEntry[]): Map<string, Motion> {
    const effects = new Map<string, Motion>();
    const cardAt = (ref: SlotRef) => view.seats.find((s) => s.seatId === ref.seatId)?.slots[ref.slotIndex]?.cardId;
    for (const event of events) {
      const { target } = event;
      switch (event.type) {
        case 'GAME_STARTED':
          view.seats.forEach((seat, i) => seat.slots.forEach((slot, round) => {
            effects.set(slot!.cardId, { ...GLIDE, duration: 420, lift: 60, delay: (round * view.seats.length + i) * 75 });
          }));
          if (view.discardTop) effects.set(view.discardTop.cardId, { ...GLIDE, delay: view.seats.length * 4 * 75 + 150 });
          break;
        case 'BLIND_SWAPPED':
        case 'KING_SWAPPED': {
          const cross: Motion = { duration: CROSS_MS, delay: 120, lift: 120, bend: 105, ease: carry, settle: 0.1, sway: 16, isLifted: true };
          const own = { seatId: event.seatId!, slotIndex: event.ownSlotIndex! };
          for (const ref of [own, target!]) if (cardAt(ref)) effects.set(cardAt(ref)!, cross);
          break;
        }
        case 'SWAPPED': {
          // Out with the old one, high and spinning. The new one slides in underneath.
          if (view.discardTop) effects.set(view.discardTop.cardId, { ...GLIDE, lift: 135, bend: 26, sway: 24 });
          const kept = cardAt({ seatId: event.seatId!, slotIndex: event.ownSlotIndex! });
          if (kept) effects.set(kept, { ...GLIDE, delay: FOLLOW_MS, lift: 44, sway: 5 });
          break;
        }
        case 'SHOWDOWN':
          // One card at a time, and the viewer's own hand last.
          view.seats.forEach((seat) => seat.slots.forEach((slot, i) => {
            const turn = (this.order(view, seat.seatId) + view.seats.length - 1) % view.seats.length;
            if (slot) effects.set(slot.cardId, { ...GLIDE, delay: 120 + (turn * 4 + i) * REVEAL_GAP_MS });
          }));
          break;
        case 'GAVE_CARD':
          if (cardAt(target!)) effects.set(cardAt(target!)!, { duration: 800, delay: 80, lift: 110, bend: 60, ease: carry, settle: 0.12, sway: 14, isLifted: true });
          break;
        case 'SNAPPED':
          if (view.discardTop) {
            effects.set(view.discardTop.cardId, { duration: SLAP_MS, delay: REACH_MS, lift: 85, bend: 0, ease: slam });
          }
          break;
        case 'SNAP_FAILED': {
          const penalty = event.ownSlotIndex !== undefined && cardAt({ seatId: event.seatId!, slotIndex: event.ownSlotIndex });
          if (penalty) effects.set(penalty, { ...GLIDE, duration: 620, delay: 620, lift: 110 });
          break;
        }
        default:
          break;
      }
    }
    return effects;
  }

  /** Everything around the cards themselves: hands, trails, marks and shakes. */
  private flourish(view: SeatView, event: MoveLogEntry, before: SeatView): void {
    const { seatId, target } = event;
    if (!seatId) return;
    const cardAt = (ref: SlotRef) => {
      const slot = view.seats.find((s) => s.seatId === ref.seatId)?.slots[ref.slotIndex];
      return slot ? this.cards.get(slot.cardId) : undefined;
    };
    switch (event.type) {
      case 'SNAPPED': {
        // The card has left its spot, so reach for where it was.
        this.sweepArm(view, seatId, this.slot(before, target!), { ...this.layout.discard, z: 14 });
        this.after(REACH_MS + SLAP_MS, () => {
          this.shake(1);
          this.spark(this.layout.discard, seatColour(view.seats.find((seat) => seat.seatId === seatId)!.seatIndex));
        });
        break;
      }
      case 'SNAP_FAILED': {
        const card = cardAt(target!);
        this.sweepArm(view, seatId, this.slot(view, target!), null);
        if (card) this.after(REACH_MS, () => this.refuse(card));
        break;
      }
      case 'BLIND_SWAPPED':
      case 'KING_SWAPPED': {
        const own = { seatId, slotIndex: event.ownSlotIndex! };
        const [from, to] = [this.slot(view, own), this.slot(view, target!)];
        const colour = seatColour(view.seats.find((s) => s.seatId === seatId)!.seatIndex);
        this.trail(from, to, 105, colour);
        this.trail(to, from, 105, '#ffffff');
        this.after(120 + CROSS_MS * 0.9, () => {
          this.shake(0.45);
          for (const place of [from, to]) this.ripple(place, 1.3);
        });
        const pair = [cardAt(own), cardAt(target!)].filter((card) => card !== undefined);
        for (const card of pair) this.mark(card.root, 'marked', MARK_MS);
        if (target!.seatId === view.viewerSeatId || seatId === view.viewerSeatId) this.spotlight(pair);
        break;
      }
      case 'GAVE_CARD': {
        const card = cardAt(target!);
        if (card) this.mark(card.root, 'marked', MARK_MS);
        break;
      }
      case 'PEEKED':
        if (seatId !== view.viewerSeatId) {
          const card = cardAt(target!);
          if (card) this.lean(view, card, seatId);
        }
        break;
      default:
        break;
    }
  }

  private move(card: CardNode, to: Place, face: Face, motion: Motion): void {
    const from = this.current(card);
    const isStill = Math.hypot(from.x - to.x, from.y - to.y, from.z - to.z) < 1
      && Math.abs(from.scale - to.scale) < 0.01 && Math.abs(from.turn - to.turn) < 0.5;
    const isSameGoal = JSON.stringify(card.place) === JSON.stringify(to);
    if (!isSameGoal || (isStill && card.root.getAnimations().length === 0)) {
      this.fly(card, from, to, motion, isStill);
    }
    this.turnOver(card, face, motion);
  }

  private fly(card: CardNode, from: Place, to: Place, motion: Motion, isStill: boolean): void {
    for (const node of [card.root, card.tilt, card.shadow]) node.getAnimations().forEach((a) => a.cancel());
    card.place = to;
    rest(card, to);
    if (isStill) return;
    const { duration, delay, lift, bend, ease, settle = 0, sway = 0, isLifted = false } = this.isReduced
      ? { duration: 160, delay: 0, lift: 0, bend: 0, ease: easeInOut } : motion;
    const timing: KeyframeAnimationOptions = { duration, delay, fill: 'backwards' };
    const clamp = (degrees: number) => Math.max(-MAX_BANK, Math.min(MAX_BANK, degrees));
    const body: Keyframe[] = [];
    const shadow: Keyframe[] = [];
    const lean: Keyframe[] = [];
    let last: Point = from;
    for (let i = 0; i <= SAMPLES; i++) {
      const flown = Math.min(1, i / SAMPLES / (1 - settle));
      const landed = settle ? Math.max(0, (i / SAMPLES - 1 + settle) / settle) : 0;
      const t = ease(flown);
      const at = along(from, to, bend, t);
      const height = isLifted ? smooth(0, 0.2, flown) * (1 - smooth(0.8, 1, flown) ** 2) : Math.sin(Math.PI * flown);
      // A small bounce, then still.
      const bounce = Math.sin(Math.PI * landed) * (1 - landed) * Math.min(12, lift * 0.13);
      const z = mix(from.z, to.z, t) + height * lift + bounce;
      const swing = Math.sin(Math.PI * flown) * sway * (to.x < from.x ? -1 : 1);
      body.push({
        translate: `${at.x}px ${at.y}px ${z}px`, rotate: `${mix(from.turn, to.turn, t) + swing}deg`,
        scale: `${mix(from.scale, to.scale, t) * (1 + height * lift / 1400)}`,
      });
      shadow.push(shadowAt(z));
      // It leans the way it is going, like anything flat thrown through the air.
      const bank = this.isReduced || i === SAMPLES ? [0, 0] : [clamp((at.x - last.x) * BANK), clamp((last.y - at.y) * BANK)];
      lean.push({ rotate: `x ${mix(from.tilt, to.tilt, t)}deg`, transform: `rotateY(${bank[0]}deg) rotateX(${bank[1]}deg)` });
      last = at;
    }
    card.root.animate(body, timing);
    card.shadow.animate(shadow, timing);
    card.tilt.animate(lean, timing);
  }

  private turnOver(card: CardNode, face: Face, motion: Motion): void {
    const wasUp = card.face !== null;
    card.face = face;
    if (face) paint(card.front, face);
    if (wasUp === (face !== null)) return;
    const angle = getComputedStyle(card.flip).rotate;
    card.flip.getAnimations().forEach((a) => a.cancel());
    const to = `y ${face ? 180 : 0}deg`;
    card.flip.style.rotate = to;
    const { duration, delay } = this.isReduced ? { duration: 120, delay: 0 } : motion;
    card.flip.animate(
      [{ rotate: angle === 'none' ? 'y 0deg' : angle }, { rotate: to }],
      { duration: duration * 0.7, delay: delay + duration * 0.08, easing: 'cubic-bezier(.3,.1,.3,1)', fill: 'backwards' },
    );
    // One that turns over where it lies has to clear the table.
    if (!this.isReduced && card.root.getAnimations().length === 0) {
      card.tilt.animate([{ translate: '0 0 0' }, { translate: '0 0 46px', offset: 0.4 }, { translate: '0 0 0' }], { duration: duration * 0.8, delay, easing: 'ease-in-out' });
    }
    // Do not leave a hidden card's face in the page.
    if (!face) this.after(duration + delay, () => card.face === null && card.front.replaceChildren());
  }

  /** Where a card is at this instant, even in mid-air. */
  private current(card: CardNode): Place {
    if (card.root.getAnimations().length === 0) return card.place;
    const style = getComputedStyle(card.root);
    const [x = 0, y = 0, z = 0] = style.translate.split(' ').map(parseFloat);
    return {
      x, y, z, turn: parseFloat(style.rotate) || 0, scale: parseFloat(style.scale) || 1,
      tilt: parseFloat(getComputedStyle(card.tilt).rotate.replace('x ', '')) || 0,
    };
  }

  /** An arm reaches in, takes the card to the pile and pulls back. Without `to`, it only taps. */
  private sweepArm(view: SeatView, seatId: string, card: Place, to: (Point & { z: number }) | null): void {
    if (this.isReduced) return;
    const order = this.order(view, seatId);
    const origin = armOrigin(this.layout, order, view.seats.length);
    const colour = seatColour(view.seats.find((seat) => seat.seatId === seatId)!.seatIndex);
    const arm = make('div', 'arm');
    arm.innerHTML = armPicture(colour);
    const size = order === 0 ? 1.15 : 1;
    // The viewer's own cards stand up towards them, so the hand must come over the top.
    const grip = card.z + (order === 0 || card.tilt !== 0 ? 95 : 46);
    const pose = (at: Point, z: number, offset: number, scale = 1): Keyframe => ({
      offset,
      translate: `${at.x}px ${at.y}px ${z}px`,
      rotate: `${armTurn(origin, at)}deg`,
      scale: `${size * scale}`,
    });
    const hold = 170;
    const back = 420;
    const total = REACH_MS + (to ? SLAP_MS : 0) + hold + back;
    const start = along(origin, card, 0, 0.1);
    const frames: Keyframe[] = [{ ...pose(start, 130, 0), easing: 'cubic-bezier(.2,.8,.3,1)' }];
    frames.push(pose(card, grip, REACH_MS / total, 1));
    if (to) {
      for (let i = 1; i <= 8; i++) {
        const t = slam(i / 8);
        const z = mix(grip, to.z + 14, t) + Math.sin(Math.PI * t) * 85;
        frames.push(pose(along(card, to, 0, t), z, (REACH_MS + SLAP_MS * i / 8) / total, i === 8 ? 0.94 : 1));
      }
    }
    const end = to ?? card;
    frames.push({ ...pose(end, to ? to.z + 14 : grip, (total - back) / total), easing: 'cubic-bezier(.5,0,.8,.4)' });
    frames.push(pose(start, 130, 1));
    this.plane.append(arm);
    arm.animate(frames, { duration: total, fill: 'both' }).finished.then(() => arm.remove(), () => arm.remove());
  }

  private trail(from: Point, to: Point, bend: number, colour: string): void {
    if (this.isReduced) return;
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    const points = Array.from({ length: 25 }, (_, i) => along(from, to, bend, i / 24));
    path.setAttribute('d', points.map(({ x, y }, i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(''));
    path.setAttribute('pathLength', '1');
    path.setAttribute('stroke', colour);
    this.trails.append(path);
    path.animate([
      { strokeDashoffset: 1, opacity: 0.9 }, { strokeDashoffset: 0, opacity: 0.9, offset: 0.55 },
      { strokeDashoffset: 0, opacity: 0 },
    ], { duration: CROSS_MS + 1100, delay: 180, fill: 'both' }).finished.then(() => path.remove(), () => path.remove());
  }

  /** Someone else looks at a card: it tips up towards them, back towards you. */
  private lean(view: SeatView, card: CardNode, seatId: string): void {
    this.mark(card.root, 'watched', 1500);
    if (this.isReduced) return;
    const viewer = armOrigin(this.layout, this.order(view, seatId), view.seats.length);
    const { place } = card;
    const away = Math.hypot(viewer.x - place.x, viewer.y - place.y) || 1;
    const up = {
      translate: `${place.x + (viewer.x - place.x) / away * 26}px ${place.y + (viewer.y - place.y) / away * 26}px ${place.z + 62}px`,
      rotate: `${place.turn + Math.sign(viewer.x - place.x) * 7}deg`,
    };
    const down = { translate: `${place.x}px ${place.y}px ${place.z}px`, rotate: `${place.turn}deg` };
    card.root.animate(
      [down, { ...up, offset: 0.22 }, { ...up, offset: 0.78 }, down], { duration: 1500, easing: 'ease-in-out' },
    );
  }

  private refuse(card: CardNode): void {
    this.mark(card.root, 'refused', 900);
    if (this.isReduced) return;
    card.tilt.animate(
      [0, -9, 9, -7, 7, -3, 0].map((x) => ({ translate: `${x}px 0 0` })), { duration: 380 },
    );
  }

  /** Jolts the cards. 1 is a full snap. */
  private shake(strength: number): void {
    if (this.isReduced) return;
    const frames = [[0, 0], [-7, 6], [6, -5], [-4, 3], [2, -2], [0, 0]].map(([x, y]) => ({ translate: `${x! * strength}px ${y! * strength}px` }));
    this.plane.animate(frames, { duration: 300, easing: 'ease-out' });
    if (strength === 1) this.ripple(this.layout.discard, 2.4);
  }

  /** A ring of light that spreads over the felt from where a card lands. */
  private ripple({ x, y }: Point, size: number): void {
    if (this.isReduced) return;
    const ring = make('div', 'impact');
    ring.style.translate = `${x}px ${y}px 1px`;
    this.plane.append(ring);
    ring.animate([{ scale: '0.5', opacity: 0.85 }, { scale: `${size}`, opacity: 0 }], { duration: 560, easing: 'cubic-bezier(.1,.7,.3,1)', fill: 'both' })
      .finished.then(() => ring.remove(), () => ring.remove());
  }

  /** Slivers of silver, thrown up by a snap. */
  private spark({ x, y }: Point, colour: string): void {
    if (this.isReduced) return;
    for (let i = 0; i < SPARKS; i++) {
      const sliver = make('div', 'spark');
      const angle = i / SPARKS * Math.PI * 2 + Math.random() * 0.4;
      const reach = 90 + Math.random() * 120;
      if (i % 3 === 0) sliver.style.background = colour;
      const at = (share: number, z: number) => `${x + Math.cos(angle) * reach * share}px ${y + Math.sin(angle) * reach * share}px ${z}px`;
      const rotate = `${angle * 180 / Math.PI}deg`;
      this.plane.append(sliver);
      sliver.animate([
        { translate: at(0.25, 20), rotate, scale: '1 1', opacity: 1 }, { translate: at(0.8, 46 + Math.random() * 40), rotate, scale: '1.5 1', opacity: 1, offset: 0.4 },
        { translate: at(1, 2), rotate, scale: '.2 .6', opacity: 0 },
      ], { duration: 480 + Math.random() * 260, easing: 'cubic-bezier(.1,.7,.4,1)', fill: 'both' }).finished.then(() => sliver.remove(), () => sliver.remove());
    }
  }

  /** The lamplight leans towards whoever has to act. */
  private light(view: SeatView): void {
    const winners = view.result?.winners;
    for (const { seatId, slots } of view.seats) {
      for (const slot of slots) if (slot) this.cards.get(slot.cardId)?.root.classList.toggle('lost', !!winners && !winners.includes(seatId));
    }
    // A shared win has no one place to shine.
    const seatId = winners ? (winners.length === 1 ? winners[0]! : null) : view.give?.fromSeatId ?? view.turnSeatId;
    const isOn = seatId !== null && view.phase !== 'LOBBY' && view.phase !== 'INIT_PEEK';
    // It must not give the winner away before the cards have turned over.
    this.pool.style.transitionDelay = winners ? 'var(--reveal)' : '';
    this.pool.style.opacity = isOn ? '1' : '0';
    if (!isOn) return;
    const order = this.order(view, seatId);
    const at = order === 0 ? { x: 0, y: this.layout.mine.y } : this.layout.opponents[view.seats.length - 1]![order - 1]!;
    this.pool.style.translate = `${at.x}px ${at.y}px 0.3px`;
  }

  /** Darkens everything except these cards for a moment. */
  private spotlight(cards: CardNode[]): void {
    this.mark(this.plane, 'dimmed', CROSS_MS + 700);
    for (const card of cards) this.mark(card.root, 'lit', CROSS_MS + 700);
  }

  private sweepPile(topId: string | undefined): void {
    for (const id of this.pile) {
      const card = this.cards.get(id);
      if (!card || id === topId) continue;
      this.cards.delete(id);
      this.move(card, this.deckTop(), null, GLIDE);
      this.after(GLIDE.duration, () => card.root.remove());
    }
    this.pile = this.pile.filter((id) => id === topId);
  }

  // ---------------------------------------------------------------- elements

  private add(goal: Goal, start: Place): CardNode {
    const root = make('div', 'card');
    const shadow = make('div', 'shadow');
    const tilt = make('div', 'tilt');
    const flip = make('div', 'flip');
    const front = make('div', 'side front');
    const back = make('div', 'side back');
    back.append(make('span', 'dot'));
    flip.append(back, front);
    tilt.append(flip);
    root.append(shadow, tilt);
    root.dataset.id = goal.id;
    this.plane.append(root);
    const card: CardNode = { id: goal.id, root, shadow, tilt, flip, front, place: start, face: null };
    rest(card, start);
    // A card already lying face up when we arrive should not flip.
    if (start === goal.place && goal.face) {
      card.face = goal.face;
      paint(front, goal.face);
      flip.style.rotate = 'y 180deg';
    }
    this.cards.set(goal.id, card);
    return card;
  }

  private remove(card: CardNode): void {
    this.cards.delete(card.id);
    this.targets.delete(card.root);
    card.root.remove();
  }

  private clear(): void {
    for (const card of [...this.cards.values()]) this.remove(card);
    this.bases.forEach((base) => base.remove());
    this.bases.clear();
    this.pile = [];
  }

  /** Marks where cards lie. A mark goes when its card does. */
  private drawBases(view: SeatView): void {
    const wanted = new Set<string>();
    for (const seat of view.seats) {
      for (const slotIndex of spotsOf(view, seat.seatId)) {
        const key = `${seat.seatId}:${slotIndex}`;
        wanted.add(key);
        let base = this.bases.get(key);
        if (!base) {
          base = make('div', 'base');
          this.bases.set(key, base);
          this.pool.after(base);
        }
        const { x, y, scale } = this.slot(view, { seatId: seat.seatId, slotIndex });
        base.style.translate = `${x}px ${y}px 0.5px`;
        base.style.scale = `${scale}`;
      }
    }
    for (const [key, base] of this.bases) {
      if (wanted.has(key)) continue;
      base.remove();
      this.bases.delete(key);
    }
  }

  private deckTop(): Place {
    return { ...this.layout.deck, z: this.deckHeight + 2, turn: 0, scale: 1, tilt: 0 };
  }

  /** The deck gets visibly shorter as cards are drawn. */
  private stackDeck(count: number): void {
    this.deckHeight = Math.min(MAX_DECK_SHEETS, Math.ceil(count / CARDS_PER_SHEET));
    this.sheets.forEach((sheet, i) => { sheet.hidden = i >= this.deckHeight; });
    this.deckBack.hidden = count === 0;
    this.deckBack.style.translate = `0 0 ${this.deckHeight}px`;
  }

  private placeDeck(): void {
    this.deck.style.translate = `${this.layout.deck.x}px ${this.layout.deck.y}px 1px`;
    this.deck.setAttribute('aria-label', 'Deck');
  }

  private mark(node: HTMLElement, name: string, forMs: number): void {
    node.classList.add(name);
    this.after(forMs, () => node.classList.remove(name));
  }

  private after(ms: number, run: () => void): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      run();
    }, ms);
    this.timers.add(timer);
  }

  private targetOf(event: Event): Target | null {
    const node = (event.target as Element).closest<HTMLElement>('.card, .deck');
    return node && node.classList.contains('live') ? this.targets.get(node) ?? null : null;
  }

  /** A card under the mouse leans towards it, and its shine follows. */
  private readonly handleHover = (event: PointerEvent): void => {
    if (event.pointerType !== 'mouse' || this.isReduced) return;
    const node = (event.target as Element).closest<HTMLElement>('.card.live');
    if (!node) return;
    const { left, top, width, height } = node.getBoundingClientRect();
    const [x, y] = [(event.clientX - left) / width - 0.5, (event.clientY - top) / height - 0.5];
    node.style.setProperty('--lean', `rotateY(${(x * 20).toFixed(1)}deg) rotateX(${(-y * 16).toFixed(1)}deg)`);
    node.style.setProperty('--glance', `${(x * -45).toFixed(0)}%`);
  };

  // On press rather than release: snaps are a race.
  private readonly handlePointer = (event: PointerEvent): void => {
    const target = event.button === 0 ? this.targetOf(event) : null;
    if (target) this.onPress(target);
  };

  private readonly handleKey = (event: KeyboardEvent): void => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const target = this.targetOf(event);
    if (!target) return;
    event.preventDefault();
    this.onPress(target);
  };
}

function make(tag: string, className: string): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  return node;
}

/** A point on the way between two others, bowed to the left of travel so that swaps pass each other. */
function along(from: Point, to: Point, bend: number, t: number): Point {
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const length = Math.hypot(dx, dy) || 1;
  const bow = Math.sin(Math.PI * t) * bend;
  return { x: from.x + dx * t + dy / length * bow, y: from.y + dy * t - dx / length * bow };
}

function rest(card: CardNode, { x, y, z, turn, scale, tilt }: Place): void {
  Object.assign(card.root.style, { translate: `${x}px ${y}px ${z}px`, rotate: `${turn}deg`, scale: `${scale}` });
  card.tilt.style.rotate = `x ${tilt}deg`;
  Object.assign(card.shadow.style, shadowAt(z));
  // The lamp catches each card differently, so its shine slides as it travels.
  card.root.style.setProperty('--shine', `${Math.round(50 + x * 0.09 - y * 0.05)}%`);
}

/** Stays on the table while the card rises, drifting and softening with height. */
const shadowAt = (z: number) => ({
  translate: `${(z * 0.18).toFixed(1)}px ${(z * 0.3).toFixed(1)}px ${(1 - z).toFixed(1)}px`,
  opacity: `${Math.max(0.16, 0.5 - z / 330).toFixed(2)}`,
});

function paint(front: HTMLElement, face: CardFace): void {
  const key = face.rank + face.suit;
  if (front.dataset.face === key && front.childElementCount > 0) return;
  front.dataset.face = key;
  front.className = `side front ${isRed(face) ? 'red' : 'black'}${face.rank === 'JOKER' ? ' joker' : ''}${isCourt(face) ? ' court' : ''}`;
  const rank = make('b', 'rank');
  rank.textContent = face.rank;
  rank.dataset.rank = face.rank;
  const picture = (kind: string, image: string) => {
    const node = make('span', kind);
    node.style.setProperty('--picture', `url(${image})`);
    return node;
  };
  const sign = signOf(face);
  front.replaceChildren(picture('main', pictureOf(face)), rank, ...(sign ? [picture('pip', sign)] : []));
}

const spoken = (card: CardFace): string => (card.rank === 'JOKER' ? 'joker'
  : `${card.rank} of ${{ H: 'hearts', D: 'diamonds', C: 'clubs', S: 'spades', JOKER: '' }[card.suit]}`);

/** A small, repeatable untidiness for each card on the pile. */
function scatter(id: string): { x: number; y: number; turn: number } {
  let hash = 7;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return { x: hash % 9 - 4, y: (hash >>> 4) % 9 - 4, turn: (hash >>> 8) % 25 - 12 };
}

/** Seen from above, fingers forward, with the palm at the origin. A dark sleeve and glove, and a cufflink in the player's colour. */
const armPicture = (cufflink: string): string => `
<svg viewBox="-90 -80 180 760" width="180" height="760" aria-hidden="true">
  <defs>
    <linearGradient id="sleeve"><stop offset="0" stop-color="#08090b"/><stop offset=".35" stop-color="#2b2e34"/><stop offset="1" stop-color="#0a0b0d"/></linearGradient>
    <linearGradient id="glove"><stop offset="0" stop-color="#16110f"/><stop offset=".4" stop-color="#57443b"/><stop offset="1" stop-color="#1b1412"/></linearGradient>
  </defs>
  <path d="M-38 92 L38 92 L62 680 L-62 680 Z" fill="url(#sleeve)"/>
  <rect x="-41" y="74" width="82" height="26" rx="6" fill="#e9e8e3"/>
  <rect x="-41" y="92" width="82" height="8" fill="#000" opacity=".3"/>
  <circle cx="27" cy="86" r="6" fill="${cufflink}" stroke="#d9dde1" stroke-width="2"/>
  <g fill="url(#glove)" stroke="#0c0807" stroke-width="2" stroke-linejoin="round">
    <path d="M-26 80 C-30 60 -40 40 -38 14 L38 14 C40 40 30 60 26 80 Z"/>
    <rect x="-39" y="-42" width="19" height="70" rx="9.5" transform="rotate(-7 -30 10)"/>
    <rect x="-19" y="-60" width="19" height="84" rx="9.5" transform="rotate(-2 -10 10)"/>
    <rect x="1" y="-58" width="19" height="82" rx="9.5" transform="rotate(3 10 10)"/>
    <rect x="21" y="-40" width="18" height="66" rx="9" transform="rotate(9 30 10)"/>
  </g>
  <path d="M-24 66 L-58 26" stroke="#0c0807" stroke-width="24" stroke-linecap="round"/>
  <path d="M-24 66 L-58 26" stroke="#3b2d27" stroke-width="20" stroke-linecap="round"/>
  <path d="M-30 20 C-34 40 -26 58 -22 74 L22 74 C28 58 34 40 31 20 Z" fill="#3b2d27"/>
  <path d="M-20 24 L-16 54 M0 22 L0 54 M20 24 L16 54" stroke="#15100e" stroke-width="2" stroke-linecap="round" opacity=".7"/>
</svg>`;
