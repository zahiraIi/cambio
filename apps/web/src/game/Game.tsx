'use client';

import Link from 'next/link';
import dynamic from 'next/dynamic';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Face } from '../account/Face.tsx';
import { CARD_BACKS, FELTS, type Me } from '../cosmetics.ts';
import type { Frame } from '../room/camera.ts';
import type { Shot } from '../room/room.ts';
import { tableCode } from '../table-code.ts';
import { createRoom, type GameOptions, type Handlers, type Link as TableLink } from './connection.ts';
import { RulesButton } from './RulesSheet.tsx';
import { Still } from '../room/Still.tsx';
import { Table } from './Table.tsx';

/** In the browser only: the 3D code is large, and the server has nothing to draw on. */
const Backdrop = dynamic(() => import('../room/Backdrop.tsx'), { ssr: false });

type Step = 'home' | 'bots' | 'friends' | 'join';
/** `start` is set only for a new game against bots. */
interface Session { room: string; start: GameOptions | null; openLesson?: (handlers: Handlers) => TableLink }

const DEFAULTS: GameOptions = { bots: 3, skill: 'casual', jokers: true };
const read = <T,>(store: Storage, key: string): T | null => JSON.parse(store.getItem(key) ?? 'null') as T | null;

/** Shows the table's own link in the address bar, so refreshing or sharing the page leads back to it. */
const showAddress = (path: string) => window.history.replaceState(null, '', path);

/** `isNew` is for someone who has never finished a game. */
export function Game({ me, table, isNew = false }: { me: Me; table?: string; isNew?: boolean }) {
  const [settings, setSettings] = useState(DEFAULTS);
  /** Whether this browser's own settings, and any game under way, have been read. The server cannot know them. */
  const [isLoaded, setIsLoaded] = useState(false);
  /** What fills the empty seats at a table with friends. Kept for playing again. */
  const [extras, setExtras] = useState<GameOptions>({ ...DEFAULTS, bots: 0 });
  const [session, setSession] = useState<Session | null>(null);
  const [problem, setProblem] = useState('');
  const [isStarting, setIsStarting] = useState(false);
  /** Later steps slide in. The first is simply there. */
  const [hasChosen, setHasChosen] = useState(false);
  const [typed, setTyped] = useState('');
  const [step, setStep] = useState<Step>('home');
  /** The camera at the table. Null in the menu, and until we know whether the table is waiting. */
  const [stage, setStage] = useState<{ shot: Shot; company: number; isArriving: boolean } | null>(null);
  const [frame, setFrame] = useState<Frame | null>(null);
  const [hasLearned, setHasLearned] = useState(false);
  const [isIdle, setIsIdle] = useState(false);
  const [hasRoom, setHasRoom] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const hasMoved = useRef(false);
  /** Whether the menu was on screen before the table. */
  const isFromMenu = useRef(false);

  useEffect(() => {
    setSettings({ ...DEFAULTS, ...read<GameOptions>(localStorage, 'settings') });
    setHasLearned(localStorage.getItem('hasLearned') !== null);
    // Refreshing the page mid-game rejoins it.
    const current = read<Omit<Session, 'start'>>(sessionStorage, 'game');
    if (table !== undefined) sit(table);
    else if (current) setSession({ ...current, start: null });
    else isFromMenu.current = true;
    setIsLoaded(true);
    document.documentElement.removeAttribute('data-returning');
    // The 3D room is heavy, so it waits until the page is up and answering.
    const show = () => setIsIdle(true);
    if (!('requestIdleCallback' in window)) return void setTimeout(show, 300);
    requestIdleCallback(show, { timeout: 1500 });
  }, []);

  /** Joins a table that others can join too. */
  function sit(text: string): void {
    const room = tableCode(text);
    if (!room) return leave('That isn’t a table code. Codes have 6 letters and numbers.');
    sessionStorage.removeItem('game');
    showAddress(`/t/${room}`);
    setProblem('');
    setSession({ room, start: null });
  }

  async function begin(chosen: GameOptions, isShared = false): Promise<void> {
    setIsStarting(true);
    setProblem('');
    if (!isShared) localStorage.setItem('settings', JSON.stringify(chosen));
    try {
      const room = await createRoom(chosen.jokers);
      if (isShared) sit(room);
      else {
        sessionStorage.setItem('game', JSON.stringify({ room }));
        showAddress('/');
        setSession({ room, start: chosen });
      }
    } catch (error) {
      leave(`Couldn’t start a game. ${error instanceof TypeError ? 'The game server isn’t answering.' : (error as Error).message}`);
    }
    setIsStarting(false);
  }

  async function learn(): Promise<void> {
    setIsStarting(true);
    setProblem('');
    try {
      const { Lesson } = await import('./lesson.ts');
      setSession({ room: 'lesson', start: { bots: 1, skill: 'casual', jokers: false }, openLesson: (handlers) => new Lesson(handlers, me) });
    } catch {
      setProblem('Couldn’t load the lesson. Check your connection and try again.');
    }
    setIsStarting(false);
  }

  /** After the lesson, on to choosing a real game. */
  function graduate(): void {
    localStorage.setItem('hasLearned', 'yes');
    setHasLearned(true);
    leave();
    setStep('bots');
  }

  function leave(reason = ''): void {
    sessionStorage.removeItem('game');
    showAddress('/');
    setSession(null);
    setStage(null);
    setStep('home');
    isFromMenu.current = true;
    setProblem(reason);
  }

  useEffect(() => {
    // Keyboards and screen readers follow the menu as it changes.
    if (hasMoved.current) panel.current?.focus({ preventScroll: true });
    hasMoved.current = true;
    if (step === 'home') return;
    setHasChosen(true);
    const back = (event: KeyboardEvent) => event.key === 'Escape' && !document.querySelector('dialog[open]') && setStep('home');
    addEventListener('keydown', back);
    return () => removeEventListener('keydown', back);
  }, [step]);

  const change = (part: Partial<GameOptions>) => setSettings((old) => ({ ...old, ...part }));
  // A table's link leads straight to the table.
  if (!isLoaded && table !== undefined) return <div className="backdrop"><Still /></div>;
  const isPlaying = session !== null;
  const company = isPlaying && stage ? stage.company : settings.bots;
  const backdrop = (
    <div className={`backdrop${hasRoom ? ' ready' : ''}${stage?.shot === 'seat' ? ' playing' : ''}`}>
      {!isPlaying && <Still />}
      {isIdle && <Backdrop shot={isPlaying ? stage?.shot ?? null : step} {...{ company, frame }} typed={Math.min(6, typed.trim().length)} felt={FELTS[me.feltTheme]} back={CARD_BACKS[me.cardBackTheme]} onReady={setHasRoom} />}
    </div>
  );
  const jokers = <label className="check"><input type="checkbox" checked={settings.jokers} onChange={(e) => change({ jokers: e.target.checked })} />Jokers</label>;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (step === 'join') sit(typed);
    else void begin(settings, step === 'friends');
  };
  return (
    <>
      {backdrop}
      {session ? (
        <Table key={session.room} {...session} me={me} settings={extras} onChange={(part) => setExtras({ ...extras, ...part })} onLeave={leave} onMove={sit}
          onAgain={session.openLesson ? graduate : () => void begin(settings)} onFrame={setFrame} isArriving={hasRoom && stage?.shot === 'seat' && stage.isArriving}
          onStage={(isWaiting, others) => setStage((old) => {
            const shot = isWaiting ? 'lobby' : 'seat';
            // After a refresh there is nowhere to fly from.
            return { shot, company: others, isArriving: old?.shot === shot ? old.isArriving : old !== null || isFromMenu.current };
          })} />
      ) : (
        <main className={hasChosen ? 'menu' : 'menu first'}>
          <header>
            <h1 className="logo">Cambio</h1>
            <Link className="quiet" href="/leaderboard">Leaderboard</Link>
            <RulesButton className="quiet" />
            <Link className="who" href="/profile"><span className="who-name">{me.username}</span><span className="mini-face"><Face {...me.avatarConfig} /></span></Link>
          </header>
          <p className="problem" role="alert">{problem}</p>
          <div className="choices" key={step} ref={panel} tabIndex={-1}>
            {step === 'home' && (
              <>
                <button onClick={() => setStep('bots')}><b>Play against bots</b>A quick game, right now</button>
                <button onClick={() => setStep('friends')}><b>Play with friends</b>Open a table and share it</button>
                <button onClick={() => setStep('join')}><b>Join a table</b>Enter a six-character code</button>
                <button className={isNew && !hasLearned ? 'new' : ''} disabled={isStarting} onClick={() => void learn()}><b>Learn to play</b>{isNew && !hasLearned ? 'New here? Start with this' : 'A short guided game'}</button>
              </>
            )}
            {step !== 'home' && (
              <form onSubmit={submit}>
                <button type="button" className="quiet" onClick={() => setStep('home')}>Back</button>
                {step === 'bots' && (
                  <>
                    <fieldset>
                      <legend>Bots</legend>
                      {[1, 2, 3, 4, 5].map((bots) => (
                        <label key={bots}><input type="radio" name="bots" checked={settings.bots === bots} onChange={() => change({ bots })} />{bots}</label>
                      ))}
                    </fieldset>
                    <fieldset>
                      <legend>Bot skill</legend>
                      <label><input type="radio" name="skill" checked={settings.skill === 'casual'} onChange={() => change({ skill: 'casual' })} />Forgetful</label>
                      <label><input type="radio" name="skill" checked={settings.skill === 'tactical'} onChange={() => change({ skill: 'tactical' })} />Sharp</label>
                    </fieldset>
                    {jokers}
                    <button className="button main" disabled={isStarting}>{isStarting ? 'Dealing' : 'Deal'}</button>
                  </>
                )}
                {step === 'friends' && (
                  <>
                    <p>Two to six players. Bots can fill the empty seats.</p>
                    {jokers}
                    <button className="button main" disabled={isStarting}>{isStarting ? 'Opening' : 'Open a table'}</button>
                  </>
                )}
                {step === 'join' && (
                  <>
                    <label className="code-field">Table code
                      <input value={typed} autoComplete="off" autoCapitalize="characters" spellCheck={false} onChange={(e) => setTyped(e.target.value)} />
                    </label>
                    <button className="button main" disabled={!typed.trim()}>Join</button>
                  </>
                )}
              </form>
            )}
          </div>
        </main>
      )}
    </>
  );
}
