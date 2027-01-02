'use client';

import { MAX_SEATS, MIN_SEATS, SNAP_PAUSE_MS, type MoveLogEntry, type SeatView, type SlotRef } from '@cambio/engine';
import { type CSSProperties, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { type Me, themeOf } from '../cosmetics.ts';
import { Avatar } from './Avatar.tsx';
import { Connection, type GameOptions, type Handlers, type Link } from './connection.ts';
import type { Frame } from '../room/camera.ts';
import type { Coach } from './lesson.ts';
import { CARD, type Layout, layoutFor, project, slotPlace, WIDE } from './layout.ts';
import {
  alertFor, buttonsFor, clickOn, describe, hostOf, type Move, nameOf, promptFor, snapHint, tagFor, type Target, type Tone, whyNot,
} from './rules.ts';
import { RulesButton } from './RulesSheet.tsx';
import { Scene } from './scene.ts';
import { SoundButton } from './SoundButton.tsx';
import { cuesFor, revealMs, SoundBox } from './sounds.ts';
import { TurnPhone } from './TurnPhone.tsx';
import { WaitingRoom } from './WaitingRoom.tsx';

const TAG_MS = 2600;
const ALERT_MS = 5000;
const NOTE_MS = 3500;
/** A double click must not turn into a wrong snap. */
const SNAP_GUARD_MS = 450;
const ABILITY_PEEK_MS = 5000;
/** A small knock in the hand, on phones that can. */
const buzz = (pattern: number | number[]) => navigator.vibrate?.(pattern);

interface Tag { text: string; tone: Tone; key: number }
interface Props {
  room: string;
  me: Me;
  /** Set when playing only against bots, which starts at once. */
  start: GameOptions | null;
  /** Set for the lesson, which takes the place of the server. */
  openLesson?: ((handlers: Handlers) => Link) | undefined;
  settings: GameOptions;
  onChange: (part: Partial<GameOptions>) => void;
  onLeave: (reason?: string) => void;
  onAgain: () => void;
  /** Moves to the table opened for playing again. */
  onMove: (room: string) => void;
  /** Set when the camera is on its way to the seat, so the cards wait for it. */
  isArriving: boolean;
  /** Where the table is on the screen. */
  onFrame: (frame: Frame) => void;
  /** Called when the table turns out to be waiting, or under way, and as people come and go. */
  onStage: (isWaiting: boolean, others: number) => void;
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

export function Table({ room, me, start, openLesson, settings, onChange, onLeave, onAgain, onMove, isArriving, onFrame, onStage }: Props) {
  const areaRef = useRef<HTMLDivElement>(null);
  const planeRef = useRef<HTMLDivElement>(null);
  const scene = useRef<Scene>(null);
  const connection = useRef<Link>(null);
  const sounds = useRef<SoundBox>(null);
  /** When each peeked card goes face down, by card id. */
  const shownUntil = useRef(new Map<string, number>());
  const lastSentMs = useRef(0);
  const leave = useRef(onLeave);
  leave.current = onLeave;
  const move = useRef(onMove);
  move.current = onMove;
  const isAskingAgain = useRef(false);

  const [view, setView] = useState<SeatView | null>(null);
  const [coach, setCoach] = useState<Coach | null>(null);
  const [away, setAway] = useState<string[]>([]);
  const [again, setAgain] = useState<{ room: string; seatId: string } | null>(null);
  const [log, setLog] = useState<MoveLogEntry[]>([]);
  const [tags, setTags] = useState<Record<string, Tag>>({});
  const [chosen, setChosen] = useState<SlotRef | null>(null);
  const [isConnected, setIsConnected] = useState(true);
  const [note, showNote] = useBrief<string>(NOTE_MS);
  const [alert, showAlert] = useBrief<string>(ALERT_MS);
  const [miss, showMiss] = useBrief<MoveLogEntry>(SNAP_PAUSE_MS);
  const [layout, setLayout] = useState<Layout>(WIDE);
  const [zoom, setZoom] = useState(1);
  const [isLogOpen, setIsLogOpen] = useState(false);
  const [isReduced, setIsReduced] = useState(false);
  const [isSoundOn, setIsSoundOn] = useState(true);

  useLayoutEffect(() => {
    // Some people feel ill from motion and have told their device so.
    setIsReduced(matchMedia('(prefers-reduced-motion: reduce)').matches);
    const area = areaRef.current!;
    const fit = () => {
      const { clientWidth: width, clientHeight: height } = area;
      const next = layoutFor(width, height);
      const scale = Math.min(width / next.width, height / next.height);
      setLayout(next);
      setZoom(scale);
      const { left, top } = area.getBoundingClientRect();
      onFrame({
        layout: next, width: innerWidth, height: innerHeight, zoom: scale,
        x: left + width / 2, y: top + height / 2 + (next.centreY - next.height / 2) * scale,
      });
    };
    const observer = new ResizeObserver(fit);
    observer.observe(area);
    // The window can grow without the table's space changing.
    addEventListener('resize', fit);
    fit();
    scene.current = new Scene(planeRef.current!, WIDE);
    return () => {
      observer.disconnect();
      removeEventListener('resize', fit);
      scene.current?.destroy();
    };
  }, []);

  useEffect(() => {
    setIsSoundOn(localStorage.getItem('sound') !== 'off');
    sounds.current = new SoundBox();
    return () => sounds.current?.close();
  }, []);
  useEffect(() => {
    sounds.current!.isOn = isSoundOn;
  }, [isSoundOn]);

  useEffect(() => {
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const reveals = new Map<string, number>();
    const isShown = (cardId: string) => (shownUntil.current.get(cardId) ?? 0) > Date.now();
    let latest: SeatView | null = null;
    let tagKey = 0;
    let recent: MoveLogEntry[] = [];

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
      if (!isSnapshot) sounds.current!.play(cuesFor(latest, next, events));
      latest = next;
      recent = [...(isSnapshot ? [] : recent), ...events].slice(-20);
      scene.current!.update(next, isSnapshot ? [] : events, isShown);
      setView(next);
      setAway(nowAway);
      setLog((old) => (isSnapshot ? events : [...old, ...events]));
      if (isSnapshot) return;
      for (const event of events) {
        const isMine = event.seatId === next.viewerSeatId;
        if (event.type === 'SNAP_FAILED' && isMine) {
          showMiss(event);
          buzz([40, 50, 90]);
        }
        if (event.type === 'SNAPPED' && isMine) buzz(35);
        if (event.type === 'CAMBIO_CALLED') buzz([20, 60, 20]);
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
        // The caller's nameplate says so for the rest of the round.
        if (news && event.type !== 'CAMBIO_CALLED') showAlert(news);
      }
    };

    const handlers: Handlers = {
      onView,
      onPeek: (peek) => reveals.set(`${peek.seatId}:${peek.slotIndex}`, Date.now() + peek.durationMs),
      onRematch: (next, seatId) => {
        if (isAskingAgain.current) move.current(next);
        else setAgain({ room: next, seatId });
      },
      onRefused: (reason) => showNote(whyNot(latest, reason, recent)),
      onConnected: setIsConnected,
      onEnded: (reason) => leave.current(reason),
      onCoach: setCoach,
    };
    const link = openLesson ? openLesson(handlers) : new Connection(room, start, handlers);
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
    sounds.current!.play([{ sound: 'tap', delayMs: 0 }]);
    buzz(8);
    if (!connection.current!.send(move)) showNote('Not connected. Trying again.');
  };

  /** What a click does. The lesson allows one thing at a time, and points to it. */
  const clickFor = (target: Target) => {
    const click = view && clickOn(view, target, chosen);
    if (!coach || !click) return click;
    return click.kind === 'move' && coach.allows(click.move) ? { ...click, isPrompted: true } : null;
  };
  const buttons = view ? buttonsFor(view).filter(({ move }) => !coach || coach.allows(move)) : [];

  useLayoutEffect(() => {
    const current = scene.current!;
    current.isReduced = isReduced;
    current.setLayout(layout);
    if (!view) return;
    // Settles cards into a new layout. Does nothing when they are already in place.
    current.update(view, [], (id) => (shownUntil.current.get(id) ?? 0) > Date.now());
    current.setClicks(clickFor, chosen);
    current.onPress = (target: Target) => {
      const click = clickFor(target);
      if (click?.kind === 'choose') {
        setChosen(click.slot);
        sounds.current!.play([{ sound: 'tap', delayMs: 0 }]);
      }
      if (click?.kind === 'move') send(click.move);
    };
  });

  const isWaiting = !start && view?.phase === 'LOBBY';
  const host = view && hostOf(view, away);
  const isHost = host === view?.viewerSeatId;
  const isShared = !start && view && view.seats.filter((seat) => !seat.isBot).length > 1;
  const bots = view ? Math.min(settings.bots, MAX_SEATS - view.seats.length) : 0;

  const others = view ? view.seats.length - 1 + (isWaiting && isHost ? bots : 0) : null;
  useEffect(() => {
    // Against bots there is nobody to wait for, so sit down at once.
    if (start) onStage(false, start.bots);
    else if (others !== null) onStage(isWaiting, others);
  }, [isWaiting, others]);

  const changeSound = (isOn: boolean) => {
    setIsSoundOn(isOn);
    localStorage.setItem('sound', isOn ? 'on' : 'off');
  };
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
    if (coach?.say) return coach.say;
    if (!view) return 'Joining the table';
    if (!isWaiting) return promptFor(view, chosen);
    if (!isHost) return `Waiting for ${host ? nameOf(view, host) : 'the host'} to start`;
    return view.seats.length > 1 ? 'Start when everyone’s here' : 'Invite someone, or start with bots';
  };

  const isLastRound = !!view?.cambio && !view.result;
  const hint = () => {
    if (!isConnected) return 'Connection lost. Reconnecting';
    if (coach) return coach.why;
    return note ?? (view ? snapHint(view) || (isLastRound ? 'Last round' : '') : '');
  };

  return (
    <main className={`game${isReduced ? ' calm' : ''}${isWaiting ? ' lobby' : ''}${view?.phase === 'SHOWDOWN' ? ' over' : ''}${isLastRound ? ' last' : ''}${openLesson ? ' lesson' : ''}${isArriving && !isReduced ? ' arriving' : ''}`} style={{ ...themeOf(me), '--reveal': `${revealMs(view?.seats.length ?? 0)}ms` } as CSSProperties}>
      <header>
        <strong className="logo">Cambio</strong>
        {!isWaiting && <button className="quiet" aria-expanded={isLogOpen} onClick={() => setIsLogOpen(!isLogOpen)}>Moves</button>}
        <SoundButton isOn={isSoundOn} onChange={changeSound} />
        <RulesButton className="quiet" isPlaying={!isWaiting && !openLesson} />
        <button className="quiet" onClick={quit}>{openLesson ? 'Skip' : 'Leave'}</button>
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
        {miss && (
          <div className="miss" role="alertdialog" aria-label="Wrong card" key={miss.seq}>
            <div>
              <strong>Wrong card</strong>
              <p>{miss.ownSlotIndex === undefined ? 'That one didn’t match.' : 'That one didn’t match, so you take an extra card.'}</p>
              <span className="wait" style={{ animationDuration: `${SNAP_PAUSE_MS}ms` }} />
            </div>
          </div>
        )}
        <div className="alert" role="status">{alert && <span key={alert}>{alert}</span>}</div>
      </div>

      <footer>
        <div className="words">
          <p className="prompt" role="status">{prompt()}</p>
          <p className="hint">{hint()}</p>
          {view?.phase === 'LAST_SNAP' && (
            <span className="wait" style={{ animationDuration: `${Math.max(0, view.deadlineMs! - Date.now())}ms` }} />
          )}
        </div>
        <div className="buttons">
          {buttons.map(({ text, move, isMain }) => (
            <button key={text} className={`button${isMain || coach ? ' main' : ''}`} onClick={() => send(move)}>{text}</button>
          ))}
          {coach?.next && <button className="button main" onClick={coach.next.go}>{coach.next.text}</button>}
          {isWaiting && isHost && (
            <button className="button main" disabled={view.seats.length + bots < MIN_SEATS}
              onClick={() => send({ type: 'START_GAME', botCount: bots, botDifficulty: settings.skill })}>Start game</button>
          )}
          {view?.phase === 'SHOWDOWN' && (
            <button className="button main" onClick={playAgain}>{again ? `Join ${nameOf(view, again.seatId)} again` : openLesson ? 'Play a real game' : 'Play again'}</button>
          )}
        </div>
      </footer>

      {view && !isWaiting && <TurnPhone />}

      {isLogOpen && view && (
        <aside aria-label="Moves">
          <ol>
            {log.map((entry, i) => ({ text: describe(view, entry), entry, i })).filter(({ text }) => text).reverse()
              .map(({ text, entry, i }) => <li key={i} className={entry.seatId === view.viewerSeatId ? 'mine' : ''}>{text}</li>)}
          </ol>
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
  const at = project(layout, isMine && layout.myPlate ? layout.myPlate : { x: centreX, y: isMine ? place.y + half + 6 : place.y - half - 4 });
  const isActing = (view.give ? view.give.fromSeatId : view.turnSeatId) === seat.seatId;
  const result = view.result;
  const hasWon = result?.winners.includes(seat.seatId);
  const seen = view.phase === 'INIT_PEEK' && seat.slots.filter((slot) => slot?.knownByViewer).length;
  const style = { left: at.x, top: at.y } as CSSProperties;
  return (
    <div className={`plate${isMine ? ' mine' : ''}${isActing ? ' acting' : ''}${hasWon ? ' won' : ''}${view.cambio?.callerSeatId === seat.seatId ? ' called' : ''}`} style={style}>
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
