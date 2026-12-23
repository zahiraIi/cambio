'use client';

import { useState } from 'react';

const KEY = 'playsUpright';

/** Asks someone holding a phone upright to turn it. CSS shows it only then. Turning the phone is enough to dismiss it. */
export function TurnPhone() {
  const [isHidden, setIsHidden] = useState(() => sessionStorage.getItem(KEY) !== null);
  if (isHidden) return null;
  const stayUpright = () => {
    sessionStorage.setItem(KEY, 'yes');
    setIsHidden(true);
  };
  return (
    <section className="turn-phone" aria-label="Turn your phone">
      <svg viewBox="0 0 120 120" aria-hidden="true">
        <rect x="42" y="22" width="36" height="66" rx="7" fill="none" stroke="currentColor" strokeWidth="5" />
        <path d="M54 80h12" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
      </svg>
      <h2>Turn your phone sideways</h2>
      <p>The cards are bigger and easier to tap. If the screen doesn’t turn, switch off rotation lock.</p>
      <button type="button" className="button" onClick={stayUpright}>Play upright</button>
    </section>
  );
}
