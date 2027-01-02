'use client';

import { type FormEvent, useState } from 'react';
import type { Me } from '../cosmetics.ts';
import { Still } from '../room/Still.tsx';
import { call } from './api.ts';
import { Face } from './Face.tsx';

export function PickName({ me, next }: { me: Me; next: string }) {
  const [username, setUsername] = useState(me.isGuest ? '' : me.username);
  const [problem, setProblem] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setIsSaving(true);
    setProblem('');
    try {
      await call('/api/profile', 'PATCH', { username });
      location.href = next;
    } catch (error) {
      setProblem((error as Error).message);
      setIsSaving(false);
    }
  };
  return (
    <main className="sign-in">
      <Still />
      <strong className="logo">Cambio</strong>
      <form className="panel" onSubmit={save}>
        <span className="big-face"><Face {...me.avatarConfig} /></span>
        <h2>Pick your name</h2>
        <label className="field">Name
          <input value={username} minLength={2} maxLength={20} required autoFocus autoComplete="nickname" onChange={(e) => setUsername(e.target.value)} />
        </label>
        <p className="problem" role="alert">{problem}</p>
        <button className="button main" disabled={isSaving}>{isSaving ? 'Saving' : 'Continue'}</button>
        <p className="foot">Other players see this. You can change it later in your profile.</p>
      </form>
    </main>
  );
}
