'use client';

import Link from 'next/link';
import { type FormEvent, useEffect, useState } from 'react';
import { Face } from '../account/Face.tsx';
import type { Me } from '../cosmetics.ts';
import { tableCode } from '../table-code.ts';
import { createRoom, type GameOptions } from './connection.ts';
import { RulesButton } from './RulesSheet.tsx';
import { Table } from './Table.tsx';

/** `start` is set only for a new game against bots. */
interface Session { room: string; start: GameOptions | null }

const DEFAULTS: GameOptions = { bots: 3, skill: 'casual', jokers: true };
const read = <T,>(store: Storage, key: string): T | null => JSON.parse(store.getItem(key) ?? 'null') as T | null;

/** Shows the table's own link in the address bar, so refreshing or sharing the page leads back to it. */
const showAddress = (path: string) => window.history.replaceState(null, '', path);

export function Game({ me, table }: { me: Me; table?: string }) {
  const [settings, setSettings] = useState<GameOptions | null>(null);
  /** What fills the empty seats at a table with friends. Kept for playing again. */
  const [extras, setExtras] = useState<GameOptions>({ ...DEFAULTS, bots: 0 });
  const [session, setSession] = useState<Session | null>(null);
  const [problem, setProblem] = useState('');
  const [isStarting, setIsStarting] = useState(false);
  const [typed, setTyped] = useState('');

  useEffect(() => {
    setSettings({ ...DEFAULTS, ...read<GameOptions>(localStorage, 'settings') });
    // Refreshing the page mid-game rejoins it.
    const current = read<Omit<Session, 'start'>>(sessionStorage, 'game');
    if (table !== undefined) sit(table);
    else if (current) setSession({ ...current, start: null });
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

  function leave(reason = ''): void {
    sessionStorage.removeItem('game');
    showAddress('/');
    setSession(null);
    setProblem(reason);
  }

  const change = (part: Partial<GameOptions>) => setSettings((old) => old && { ...old, ...part });
  if (!settings) return null;
  if (session) {
    return (
      <Table key={session.room} {...session} me={me} settings={extras} onChange={(part) => setExtras({ ...extras, ...part })} onLeave={leave} onMove={sit}
        onAgain={() => void begin(settings)} />
    );
  }
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void begin(settings);
  };
  const join = (event: FormEvent) => {
    event.preventDefault();
    sit(typed);
  };
  return (
    <main className="setup">
      <div className="corner"><RulesButton className="quiet" /></div>
      <Link className="who" href="/profile"><span className="mini-face"><Face {...me.avatarConfig} /></span>{me.username}</Link>
      <div className="fan" aria-hidden="true">
        {['7♣', 'K♥', 'A♠'].map((card) => <span key={card} className={card.includes('♥') ? 'red' : ''}>{card}</span>)}
      </div>
      <h1>Cambio</h1>
      <p>Remember your cards. Swap, peek and snap. Finish with the lowest hand.</p>
      <form onSubmit={submit}>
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
        <label className="check"><input type="checkbox" checked={settings.jokers} onChange={(e) => change({ jokers: e.target.checked })} />Play with jokers</label>
        <button className="button main" disabled={isStarting}>{isStarting ? 'Dealing' : 'Play against bots'}</button>
        <button type="button" className="button" disabled={isStarting} onClick={() => void begin(settings, true)}>Play with friends</button>
      </form>
      <form className="join" onSubmit={join}>
        <input aria-label="Table code" placeholder="Table code" value={typed} autoComplete="off" autoCapitalize="characters" spellCheck={false} onChange={(e) => setTyped(e.target.value)} />
        <button className="button" disabled={!typed.trim()}>Join</button>
      </form>
      <p className="problem" role="alert">{problem}</p>
    </main>
  );
}
