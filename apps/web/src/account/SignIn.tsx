'use client';

import Link from 'next/link';
import { useState } from 'react';
import { tablePath } from '../table-code.ts';
import { call, goToGoogle } from './api.ts';

const BACKDROP = [['K', '♠'], ['A', '♥'], ['J', '♦'], ['7', '♣'], ['Q', '♠'], ['9', '♥']];

interface Props {
  hasGoogle: boolean;
  isGuest: boolean;
  hasFailed: boolean;
  /** The table they were invited to. */
  table: string | undefined;
}

export function SignIn({ hasGoogle, isGuest, hasFailed, table }: Props) {
  const [isBusy, setIsBusy] = useState(false);
  const [problem, setProblem] = useState(hasFailed ? 'Google sign-in didn’t finish. Try again.' : '');

  const run = (action: () => Promise<void>) => async () => {
    setIsBusy(true);
    setProblem('');
    try {
      await action();
    } catch (error) {
      setProblem((error as Error).message);
      setIsBusy(false);
    }
  };
  const playAsGuest = run(async () => {
    await call('/api/auth/sign-in/anonymous', 'POST');
    location.href = tablePath(table);
  });

  return (
    <main className="sign-in">
      <div className="backdrop" aria-hidden="true">
        {BACKDROP.map(([rank, suit]) => <span key={rank}><b>{rank}</b><i>{suit}</i></span>)}
      </div>
      <h1>Cambio</h1>
      <section className="panel">
        {table && <p>You’re invited to table <b>{table}</b>.</p>}
        <p>{isGuest ? 'Sign in to keep your guest games on every device.' : 'Remember your cards. Finish with the lowest hand.'}</p>
        <button className="button main" disabled={isBusy || !hasGoogle} onClick={run(() => goToGoogle(table))}><GoogleMark />Continue with Google</button>
        {!hasGoogle && <p className="note">Google sign-in needs a key first. The README explains how to add one.</p>}
        <div className="or">or</div>
        {isGuest
          ? <Link className="button" href={tablePath(table)}>Keep playing as guest</Link>
          : <button className="button" disabled={isBusy} onClick={playAsGuest}>Play as guest</button>}
        <p className="problem" role="alert">{problem}</p>
        {!isGuest && <p className="foot">Guests can sign in later and keep their games.</p>}
        <p className="foot"><Link href="/privacy">Privacy</Link></p>
      </section>
    </main>
  );
}

function GoogleMark() {
  return (
    <svg className="google" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v8.5h12.4c-.5 2.9-2.2 5.3-4.6 7v5.8h7.5c4.4-4 6.8-10 6.8-16.8z" />
      <path fill="#34A853" d="M24 47c6.2 0 11.4-2.1 15.2-5.6l-7.5-5.8c-2 1.4-4.7 2.2-7.7 2.2-6 0-11-4-12.8-9.4H3.5v6C7.3 41.9 15 47 24 47z" />
      <path fill="#FBBC05" d="M11.2 28.4a13.8 13.8 0 0 1 0-8.8v-6H3.5a23 23 0 0 0 0 20.8z" />
      <path fill="#EA4335" d="M24 10.2c3.4 0 6.4 1.2 8.8 3.4l6.6-6.6C35.4 3.3 30.2 1 24 1 15 1 7.3 6.1 3.5 13.6l7.7 6C13 14.2 18 10.2 24 10.2z" />
    </svg>
  );
}
