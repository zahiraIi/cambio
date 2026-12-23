'use client';

import { MAX_SEATS, MIN_SEATS, type MoveLogEntry, type SeatView, type SlotRef } from '@cambio/engine';
import { type CSSProperties, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { type Me, themeOf } from '../cosmetics.ts';
import { Avatar } from './Avatar.tsx';
import { Connection, type GameOptions } from './connection.ts';
import { CARD, type Layout, project, slotPlace, TALL, WIDE } from './layout.ts';
import {
  alertFor, buttonsFor, clickOn, describe, hostOf, type Move, nameOf, promptFor, REASONS, tagFor, type Target, type Tone,
} from './rules.ts';
import { Scene } from './scene.ts';
import { WaitingRoom } from './WaitingRoom.tsx';

const TAG_MS = 2600;
const ALERT_MS = 5000;
const NOTE_MS = 3500;
/** A double click must not turn into a wrong snap. */
const SNAP_GUARD_MS = 450;
const ABILITY_PEEK_MS = 5000;

interface Tag { text: string; tone: Tone; key: number }
interface Props {
  room: string;
  me: Me;
  /** Set when playing only against bots, which starts at once. */
  start: GameOptions | null;
  settings: GameOptions;
  onChange: (part: Partial<GameOptions>) => void;
  onLeave: (reason?: string) => void;
  onAgain: () => void;
  /** Moves to the table opened for playing again. */
  onMove: (room: string) => void;
}

/** Shows something for a while, then clears it. Showing something else starts over. */
function useBrief<T>(ms: number): [T | null, (value: T) => void] {
  const [value, setValue] = useState<T | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const show = useCallback((next: T) => {
    clearTimeout(timer.current);
    setValue(next);
    timer.current = setTimeout(() => setValue(null), ms);
  }, [ms]);
  return [value, show];
}

export function Table({ room, me, start, settings, onChange, onLeave, onAgain, onMove }: Props) {
  const areaRef = useRef<HTMLDivElement>(null);
  const planeRef = useRef<HTMLDivElement>(null);
  const scene = useRef<Scene>(null);
  const connection = useRef<Connection>(null);
  /** When each peeked card goes face down, by card id. */
  const shownUntil = useRef(new Map<string, number>());
  const lastSentMs = useRef(0);
  const leave = useRef(onLeave);
  leave.current = onLeave;
  const move = useRef(onMove);
  move.current = onMove;
  const isAskingAgain = useRef(false);

  const [view, setView] = useState<SeatView | null>(null);
  const [away, setAway] = useState<string[]>([]);
  const [again, setAgain] = useState<{ room: string; seatId: string } | null>(null);
  const [log, setLog] = useState<MoveLogEntry[]>([]);
  const [tags, setTags] = useState<Record<string, Tag>>({});
  const [chosen, setChosen] = useState<SlotRef | null>(null);
  const [isConnected, setIsConnected] = useState(true);
  const [note, showNote] = useBrief<string>(NOTE_MS);
  const [alert, showAlert] = useBrief<string>(ALERT_MS);
  const [layout, setLayout] = useState<Layout>(WIDE);
  const [zoom, setZoom] = useState(1);
  const [isLogOpen, setIsLogOpen] = useState(false);
  const [isReduced, setIsReduced] = useState(false);

  useLayoutEffect(() => {
    // Some people feel ill from motion and have told their device so.
    setIsReduced(matchMedia('(prefers-reduced-motion: reduce)').matches);
    const area = areaRef.current!;
    const fit = () => {
      const { clientWidth: width, clientHeight: height } = area;
      const next = width / height < 1.05 ? TALL : WIDE;
      setLayout(next);
      setZoom(Math.min(width / next.width, height / next.height));
    };
    const observer = new ResizeObserver(fit);
    observer.observe(area);
    fit();
    scene.current = new Scene(planeRef.current!, WIDE);
    return () => {
      observer.disconnect();
      scene.current?.destroy();
    };
  }, []);

  useEffect(() => {
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const reveals = new Map<string, number>();
    const isShown = (cardId: string) => (shownUntil.current.get(cardId) ?? 0) > Date.now();
    let latest: SeatView | null = null;
    let tagKey = 0;

    const onView = (next: SeatView, events: MoveLogEntry[], isSnapshot: boolean, nowAway: string[]) => {
      for (const seat of next.seats) {
        for (const slot of seat.slots) {
          if (!slot?.faceUp || next.phase === 'SHOWDOWN') continue;
          const revealed = reveals.get(`${seat.seatId}:${slot.slotIndex}`);
          const until = next.phase === 'INIT_PEEK'
            ? next.deadlineMs!
            : revealed ?? shownUntil.current.get(slot.cardId) ?? Date.now() + ABILITY_PEEK_MS;
          if (shownUntil.current.get(slot.cardId) === until) continue;
          shownUntil.current.set(slot.cardId, until);
          // The server sends nothing when a peek runs out.
          timers.add(setTimeout(() => {
            if (latest) scene.current!.update(latest, [], isShown);
            setView((v) => v && { ...v });
          }, Math.max(0, until - Date.now()) + 20));
        }
      }
      reveals.clear();
      const isNewStep = !latest || latest.turnCount !== next.turnCount || latest.phase !== next.phase
        || latest.ability?.ability !== next.ability?.ability;
      if (isNewStep) setChosen(null);
      latest = next;
      scene.current!.update(next, isSnapshot ? [] : events, isShown);
      setView(next);
      setAway(nowAway);
      setLog((old) => (isSnapshot ? events : [...old, ...events]));
      if (isSnapshot) return;
      for (const event of events) {
        const tag = tagFor(event);
        if (tag && event.seatId) {
          const { seatId } = event;
          const key = ++tagKey;
          setTags((old) => ({ ...old, [seatId]: { ...tag, key } }));
          timers.add(setTimeout(() => setTags((old) => {
            const { [seatId]: current, ...rest } = old;
            return current?.key === key ? rest : old;
          }), TAG_MS));
        }
        const news = alertFor(next, event);
        if (news) showAlert(news);
      }
    };

    const link = new Connection(room, start, {
      onView,
      onPeek: (peek) => reveals.set(`${peek.seatId}:${peek.slotIndex}`, Date.now() + peek.durationMs),
      onRematch: (next, seatId) => {
        if (isAskingAgain.current) move.current(next);
        else setAgain({ room: next, seatId });
      },
      onRefused: (reason) => showNote(REASONS[reason] ?? 'You can’t do that right now.'),
      onConnected: setIsConnected,
      onEnded: (reason) => leave.current(reason),
    });
    connection.current = link;
    return () => {
      link.close();
      timers.forEach(clearTimeout);
    };
    // One connection for the life of this table. Its props never change: `key` is the room.
  }, []);

  const send = (move: Move) => {
    if (move.type === 'SNAP_ATTEMPT' && Date.now() - lastSentMs.current < SNAP_GUARD_MS) return;
    lastSentMs.current = Date.now();
    if (!connection.current!.send(move)) showNote('Not connected. Trying again.');
  };

  useLayoutEffect(() => {
    const current = scene.current!;
    current.isReduced = isReduced;
    current.setLayout(layout);
    if (!view) return;
    // Settles cards into a new layout. Does nothing when they are already in place.
    current.update(view, [], (id) => (shownUntil.current.get(id) ?? 0) > Date.now());
    current.setClicks((target) => clickOn(view, target, chosen), chosen);
    current.onPress = (target: Target) => {
      const click = clickOn(view, target, chosen);
      if (click?.kind === 'choose') setChosen(click.slot);
      if (click?.kind === 'move') send(click.move);
    };
  });

  const isWaiting = !start && view?.phase === 'LOBBY';
  const host = view && hostOf(view, away);
  const isHost = host === view?.viewerSeatId;
  const isShared = !start && view && view.seats.filter((seat) => !seat.isBot).length > 1;
  const bots = view ? Math.min(settings.bots, MAX_SEATS - view.seats.length) : 0;

  const quit = () => {
    // Frees the seat now. Otherwise the table holds it in case we come back.
    if (view?.phase === 'LOBBY') connection.current!.send({ type: 'LEAVE_SEAT' });
    onLeave();
  };
  const playAgain = () => {
    if (!isShared) return onAgain();
    if (again) return onMove(again.room);
    isAskingAgain.current = connection.current!.send({ type: 'REMATCH' });
    if (!isAskingAgain.current) showNote('This table has closed. Leave and make a new one.');
  };
  const prompt = () => {
    if (!view) return 'Joining the table';
    if (!isWaiting) return promptFor(view, chosen);
    if (!isHost) return `Waiting for ${host ? nameOf(view, host) : 'the host'} to start`;
    return view.seats.length > 1 ? 'Start when everyone’s here' : 'Invite someone, or start with bots';
  };

  const canSnap = view?.snap?.open && ['DRAW', 'DECIDE', 'ABILITY'].includes(view.phase)
    && view.drawn?.seatId !== view.viewerSeatId;
  return (
    <main className={`game${isReduced ? ' calm' : ''}`} style={themeOf(me)}>
      <header>
        <strong className="logo">Cambio</strong>
        {!isWaiting && <button className="quiet" aria-expanded={isLogOpen} onClick={() => setIsLogOpen(!isLogOpen)}>Moves</button>}
        <button className="quiet" onClick={quit}>Leave</button>
      </header>

      <div className="area" ref={areaRef}>
        <div className="stage" style={{
          width: layout.width, height: layout.height, scale: `${zoom}`,
          perspective: `${layout.perspective}px`, perspectiveOrigin: `50% ${layout.centreY}px`,
        }}>
          <div className="world" style={{ top: layout.centreY, rotate: `x ${layout.tilt}deg` }}>
            <div className="felt" style={{
              width: layout.felt.width, height: layout.felt.height, borderRadius: layout.felt.radius,
              translate: `${-layout.felt.width / 2}px ${-layout.felt.height / 2}px`,
            }} />
            <div className="plane" ref={planeRef} />
          </div>
          {view && view.phase !== 'LOBBY' && view.seats.map((seat, i) => (
            <Plate key={seat.seatId} {...{ view, seat, layout }} tag={tags[seat.seatId]}
              order={(i - view.seats.findIndex((s) => s.seatId === view.viewerSeatId) + view.seats.length) % view.seats.length} />
          ))}
        </div>
        {isWaiting && <WaitingRoom {...{ room, view, away, settings, onChange }} />}
        <div className="alert" role="status">{alert && <span key={alert}>{alert}</span>}</div>
      </div>

      <footer>
        <p className="prompt" role="status">{prompt()}</p>
        <p className="hint">
          {!isConnected ? 'Connection lost. Reconnecting' : note ?? (canSnap ? `Snap open. Click any card you think matches the ${view.snap!.rank === 'JOKER' ? 'joker' : view.snap!.rank}` : '')}
        </p>
        <div className="buttons">
          {view && buttonsFor(view).map(({ text, move, isMain }) => (
            <button key={text} className={`button${isMain ? ' main' : ''}`} onClick={() => send(move)}>{text}</button>
          ))}
          {isWaiting && isHost && (
            <button className="button main" disabled={view.seats.length + bots < MIN_SEATS}
              onClick={() => send({ type: 'START_GAME', botCount: bots, botDifficulty: settings.skill })}>Start game</button>
          )}
          {view?.phase === 'SHOWDOWN' && (
            <button className="button main" onClick={playAgain}>{again ? `Join ${nameOf(view, again.seatId)} again` : 'Play again'}</button>
          )}
        </div>
      </footer>

      {isLogOpen && view && (
        <aside aria-label="Moves">
          <ol>
            {log.map((entry, i) => ({ text: describe(view, entry), entry, i })).filter(({ text }) => text).reverse()
              .map(({ text, entry, i }) => <li key={i} className={entry.seatId === view.viewerSeatId ? 'mine' : ''}>{text}</li>)}
          </ol>
          <details>
            <summary>How to play</summary>
            <p>The lowest total wins. Joker 0, ace 1, jack and queen 10, black king 10, red king −1.</p>
            <p>Take a card, then swap it into your hand or discard it. When you think you’re lowest, call Cambio instead: everyone else gets one more turn.</p>
            <p>Nobody can take the burn card, which is the one turned up at the start, or a card that was snapped onto the pile.</p>
            <p>Discarding straight from the deck can use a power. 7 and 8 look at someone else’s card, 9 and 10 at your own. Jack and queen swap two cards unseen. A black king looks, then may swap.</p>
            <p>After any discard, click a card of the same rank to snap it away. Get it wrong and you take a penalty card. Snap someone else’s and you give them one of yours.</p>
            <p>A small dot marks a card you’ve seen.</p>
          </details>
        </aside>
      )}
    </main>
  );
}

function Plate({ view, seat, layout, order, tag }: {
  view: SeatView; seat: SeatView['seats'][number]; layout: Layout; order: number; tag: Tag | undefined;
}) {
  const isMine = order === 0;
  const place = slotPlace(layout, order, view.seats.length, 0, 4);
  const half = CARD.height * place.scale / 2;
  const centreX = isMine ? 0 : layout.opponents[view.seats.length - 1]![order - 1]!.x;
  const at = project(layout, { x: centreX, y: isMine ? place.y + half + 6 : place.y - half - 4 });
  const isActing = (view.give ? view.give.fromSeatId : view.turnSeatId) === seat.seatId;
  const result = view.result;
  const hasWon = result?.winners.includes(seat.seatId);
  const seen = view.phase === 'INIT_PEEK' && seat.slots.filter((slot) => slot?.knownByViewer).length;
  const style = { left: at.x, top: at.y } as CSSProperties;
  return (
    <div className={`plate${isMine ? ' mine' : ''}${isActing ? ' acting' : ''}${hasWon ? ' won' : ''}`} style={style}>
      <span className="face">
        <Avatar name={seat.displayName} seatIndex={seat.seatIndex} isBot={seat.isBot} config={seat.cosmetics?.avatarConfig} />
        {isActing && view.deadlineMs && (
          <svg className="clock" viewBox="0 0 52 52" key={view.deadlineMs} aria-hidden="true">
            <circle cx="26" cy="26" r="24" pathLength="1" style={{ animationDuration: `${Math.max(0, view.deadlineMs - Date.now())}ms` }} />
          </svg>
        )}
      </span>
      <span className="name">
        {nameOf(view, seat.seatId)}
        {result && <b>{result.scores[seat.seatId]} {result.scores[seat.seatId] === 1 ? 'point' : 'points'}</b>}
        {!result && view.cambio?.callerSeatId === seat.seatId && <b>Called Cambio</b>}
        {isMine && seen !== false && <b>{seen} of 2</b>}
      </span>
      {tag && !result && <span key={tag.key} className={`tag ${tag.tone}`}>{tag.text}</span>}
    </div>
  );
}
