'use client';

import { MAX_SEATS, type SeatView } from '@cambio/engine';
import { useState } from 'react';
import { Avatar } from './Avatar.tsx';
import type { GameOptions } from './connection.ts';
import { hostOf } from './rules.ts';

interface Props {
  room: string;
  view: SeatView;
  away: string[];
  settings: GameOptions;
  onChange: (part: Partial<GameOptions>) => void;
}

/** Who has come to a table that has not started yet, and how to bring more. */
export function WaitingRoom({ room, view, away, settings, onChange }: Props) {
  const [note, setNote] = useState('');
  const host = hostOf(view, away);
  const isHost = host === view.viewerSeatId;
  const free = MAX_SEATS - view.seats.length;

  const share = async () => {
    const url = `${location.origin}/t/${room}`;
    // Phones have a share sheet. Elsewhere, copying is quicker.
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      await navigator.share({ title: 'Cambio', text: 'Join my Cambio table', url }).catch(() => {});
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      setNote('Link copied');
    } catch {
      setNote(url);
    }
  };

  return (
    <section className="waiting" aria-label="Waiting room">
      <div className="panel">
        <p>Table code</p>
        <strong className="code" aria-label={[...room].join(' ')}>{room}</strong>
        <button className="button" onClick={() => void share()}>Share link</button>
        <p className="copied" role="status">{note}</p>
        <ul>
          {view.seats.map((seat) => (
            <li key={seat.seatId} className={away.includes(seat.seatId) ? 'away' : ''}>
              <Avatar name={seat.displayName} seatIndex={seat.seatIndex} isBot={false} config={seat.cosmetics?.avatarConfig} />
              <span>{seat.displayName}{seat.seatId === view.viewerSeatId && ' (you)'}</span>
              <small>{away.includes(seat.seatId) ? 'Away' : seat.seatId === host ? 'Host' : ''}</small>
            </li>
          ))}
        </ul>
        {isHost && free > 0 && (
          <div className="options">
            <label>Bots
              <select value={Math.min(settings.bots, free)} onChange={(e) => onChange({ bots: Number(e.target.value) })}>
                {Array.from({ length: free + 1 }, (_, bots) => <option key={bots}>{bots}</option>)}
              </select>
            </label>
            <label>Skill
              <select value={settings.skill} onChange={(e) => onChange({ skill: e.target.value as GameOptions['skill'] })}>
                <option value="casual">Forgetful</option>
                <option value="tactical">Sharp</option>
              </select>
            </label>
          </div>
        )}
      </div>
    </section>
  );
}
