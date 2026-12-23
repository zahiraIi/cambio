'use client';

import Link from 'next/link';
import { type FormEvent, useEffect, useState } from 'react';
import { Face } from '../account/Face.tsx';
import type { Me } from '../cosmetics.ts';
import { createRoom, type GameOptions } from './connection.ts';
import { Table } from './Table.tsx';

interface Session { room: string; start: GameOptions | null }

const DEFAULTS: GameOptions = { bots: 3, skill: 'casual', jokers: true };
const read = <T,>(store: Storage, key: string): T | null => JSON.parse(store.getItem(key) ?? 'null') as T | null;

export function Game({ me }: { me: Me }) {
  const [settings, setSettings] = useState<GameOptions | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [problem, setProblem] = useState('');
  const [isStarting, setIsStarting] = useState(false);

  useEffect(() => {
    setSettings({ ...DEFAULTS, ...read<GameOptions>(localStorage, 'settings') });
    // Refreshing the page mid-game rejoins it.
    const current = read<Omit<Session, 'start'>>(sessionStorage, 'game');
    if (current) setSession({ ...current, start: null });
  }, []);

  async function begin(chosen: GameOptions): Promise<void> {
    setIsStarting(true);
    setProblem('');
    localStorage.setItem('settings', JSON.stringify(chosen));
    try {
      const room = await createRoom(chosen.jokers);
      sessionStorage.setItem('game', JSON.stringify({ room }));
      setSession({ room, start: chosen });
    } catch (error) {
      leave(`Couldn’t start a game. ${error instanceof TypeError ? 'The game server isn’t answering.' : (error as Error).message}`);
    }
    setIsStarting(false);
  }

  function leave(reason = ''): void {
    sessionStorage.removeItem('game');
    setSession(null);
    setProblem(reason);
  }

  if (!settings) return null;
  if (session) {
    return <Table key={session.room} {...session} me={me} onLeave={leave} onAgain={() => void begin(settings)} />;
  }

  const change = (part: Partial<GameOptions>) => setSettings({ ...settings, ...part });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void begin(settings);
  };
  return (
    <main className="setup">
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
        <button className="button main" disabled={isStarting}>{isStarting ? 'Dealing' : 'Deal'}</button>
        <p className="problem" role="alert">{problem}</p>
      </form>
    </main>
  );
}
