'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { Me } from '../cosmetics.ts';
import type { Stats } from '../server/profiles.ts';
import { call } from './api.ts';
import { Face } from './Face.tsx';

const place = (n: number) => `${n}${['th', 'st', 'nd', 'rd'][n] ?? 'th'}`;
const dateOf = (text: string, options: Intl.DateTimeFormatOptions) => new Date(text).toLocaleDateString(undefined, options);

export function ProfileView({ me, joinedAt }: { me: Me; joinedAt: string }) {
  const [stats, setStats] = useState<Stats | null>(null);
  const [joined, setJoined] = useState('');
  const [problem, setProblem] = useState('');
  const [isLeaving, setIsLeaving] = useState(false);

  useEffect(() => {
    setJoined(dateOf(joinedAt, { year: 'numeric', month: 'short', day: 'numeric' }));
    const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
    fetch(`/api/profile?${new URLSearchParams({ tz: timeZone })}`)
      .then(async (response) => {
        if (!response.ok) throw new Error();
        setStats(await response.json() as Stats);
      })
      .catch(() => setProblem('Couldn’t load your games. Refresh to try again.'));
  }, [joinedAt]);

  const signOut = async () => {
    // A guest has no way back in, so ask first.
    if (me.isGuest && !isLeaving) return setIsLeaving(true);
    try {
      await call('/api/auth/sign-out', 'POST');
      sessionStorage.removeItem('game');
      location.href = '/sign-in';
    } catch (error) {
      setProblem((error as Error).message);
    }
  };

  const tiles = stats && [
    ['Games', stats.games], ['Wins', stats.wins], ['Best score', stats.bestScore ?? '–'],
    ['Day streak', stats.streak],
  ] as const;
  return (
    <main className="account">
      <nav><Link className="logo" href="/">Cambio</Link><Link className="button main" href="/">Play</Link></nav>

      <section className="panel identity">
        <span className="big-face"><Face {...me.avatarConfig} /></span>
        <div>
          <h1>{me.username}</h1>
          <p>{joined && `Joined ${joined}`}</p>
        </div>
        <Link className="button" href="/profile/edit">Edit profile</Link>
      </section>

      {me.isGuest && (
        <section className="panel upgrade">
          <p><b>You’re playing as a guest.</b> Sign in and your games come with you.</p>
          <Link className="button" href="/sign-in">Sign in</Link>
        </section>
      )}

      <p className="problem" role="alert">{problem}</p>
      <dl className="tiles" aria-busy={!stats && !problem}>
        {(tiles ?? [['Games', ''], ['Wins', ''], ['Best score', ''], ['Day streak', '']] as const)
          .map(([label, value]) => <div className="panel" key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>

      <section className="panel recent">
        <h2>Recent games</h2>
        {stats?.recent.length === 0 && <p>No games yet. Finish one and it shows up here.</p>}
        <ol>
          {stats?.recent.map((game) => (
            <li key={game.matchId}>
              <span className={game.placement === 1 ? 'result won' : 'result'}>{game.placement === 1 ? 'Won' : place(game.placement)}</span>
              <span className="scores">
                {game.players.map((player) => (
                  <span key={player.seatIndex} className={player.isMe ? 'me' : ''}>{player.isMe ? 'You' : player.name} <b>{String(player.score).replace('-', '−')}</b></span>
                ))}
              </span>
              <time dateTime={game.finishedAt}>{dateOf(game.finishedAt, { month: 'short', day: 'numeric' })}</time>
            </li>
          ))}
        </ol>
      </section>

      <section className="leaving">
        {isLeaving && <p>Signing out as a guest loses your games for good. Sign in with Google first to keep them.</p>}
        <button className="button danger" onClick={() => void signOut()}>{isLeaving ? 'Sign out anyway' : 'Sign out'}</button>
        {isLeaving && <button className="quiet" onClick={() => setIsLeaving(false)}>Stay</button>}
      </section>
    </main>
  );
}
