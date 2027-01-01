'use client';

import Link from 'next/link';
import { type CSSProperties, type FormEvent, type ReactNode, useState } from 'react';
import { pictureOf, signOf } from '../cards/pictures.ts';
import { type AvatarConfig, avatarSchema, CARD_BACKS, COLOURS, FELTS, type Me, themeOf } from '../cosmetics.ts';
import { call } from './api.ts';
import { Face } from './Face.tsx';

const { bg, shape, accent, eyes, accessory } = avatarSchema.shape;
const keys = <T extends string>(options: Record<T, unknown>) => Object.keys(options) as T[];

const SAMPLE = { rank: '7', suit: 'C' } as const;

export function EditProfile({ me }: { me: Me }) {
  const [draft, setDraft] = useState(me);
  const [problem, setProblem] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const change = (part: Partial<Me>) => setDraft((old) => ({ ...old, ...part }));
  const avatar = draft.avatarConfig;
  const redraw = (part: Partial<AvatarConfig>) => change({ avatarConfig: { ...avatar, ...part } });

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setIsSaving(true);
    setProblem('');
    const { isGuest: _, ...patch } = draft;
    try {
      await call('/api/profile', 'PATCH', patch);
      location.href = '/profile';
    } catch (error) {
      setProblem((error as Error).message);
      setIsSaving(false);
    }
  };

  const colours = (label: string, part: 'bg' | 'accent', options: readonly AvatarConfig['bg'][]) => (
    <Choice label={label} options={options} value={avatar[part]} onChange={(colour) => redraw({ [part]: colour })}
      draw={(colour) => <span className="swatch" style={{ background: COLOURS[colour] }} />} />
  );
  const faces = <K extends 'shape' | 'eyes' | 'accessory'>(label: string, part: K, options: readonly AvatarConfig[K][]) => (
    <Choice label={label} options={options} value={avatar[part]} onChange={(value) => redraw({ [part]: value })}
      draw={(value) => <span className="mini-face"><Face {...avatar} {...{ [part]: value }} /></span>} />
  );
  return (
    <main className="account">
      <nav><Link className="logo" href="/">Cambio</Link></nav>
      <form className="panel edit" onSubmit={save}>
        <h1>Edit profile</h1>
        <div className="preview" style={themeOf(draft)}>
          <span className="big-face"><Face {...avatar} /></span>
          <span className="sample back" />
          <span className="sample front black">
            <i className="main" style={{ '--picture': `url(${pictureOf(SAMPLE)})` } as CSSProperties} /><b className="rank">{SAMPLE.rank}</b>
            <i className="pip" style={{ '--picture': `url(${signOf(SAMPLE)})` } as CSSProperties} />
          </span>
        </div>
        <label className="field">Name
          <input value={draft.username} minLength={2} maxLength={20} required autoComplete="nickname" onChange={(e) => change({ username: e.target.value })} />
        </label>
        <h2>Avatar</h2>
        {faces('Head', 'shape', shape.options)}
        {colours('Head colour', 'accent', accent.options)}
        {faces('Eyes', 'eyes', eyes.options)}
        {faces('Extra', 'accessory', accessory.options)}
        {colours('Background', 'bg', bg.options)}
        <h2>Your table</h2>
        <Choice label="Card back" options={keys(CARD_BACKS)} value={draft.cardBackTheme} onChange={(cardBackTheme) => change({ cardBackTheme })}
          draw={(cardBackTheme) => <span className="sample back" style={themeOf({ ...draft, cardBackTheme })} />} />
        <Choice label="Table" options={keys(FELTS)} value={draft.feltTheme} onChange={(feltTheme) => change({ feltTheme })}
          draw={(feltTheme) => <span className="swatch" style={{ background: FELTS[feltTheme][0] } as CSSProperties} />} />
        <p className="problem" role="alert">{problem}</p>
        <div className="actions">
          <button className="button main" disabled={isSaving}>{isSaving ? 'Saving' : 'Save'}</button>
          <Link className="button" href="/profile">Cancel</Link>
        </div>
      </form>
    </main>
  );
}

function Choice<T extends string>({ label, options, value, onChange, draw }: {
  label: string; options: readonly T[]; value: T; onChange: (value: T) => void; draw: (value: T) => ReactNode;
}) {
  return (
    <fieldset className="choice">
      <legend>{label}</legend>
      {options.map((option) => (
        <label key={option} title={option}>
          <input type="radio" name={label} aria-label={option} checked={option === value} onChange={() => onChange(option)} />
          {draw(option)}
        </label>
      ))}
    </fieldset>
  );
}
