'use client';

import type { CardFace } from '@cambio/engine';
import { useRef } from 'react';

const card = (rank: CardFace['rank'], suit: CardFace['suit'] = 'S'): CardFace => ({ rank, suit });
/** A name, its points, and the cards it covers, which a test checks against the engine. */
export const VALUES: [name: string, points: number, ...cards: CardFace[]][] = [
  ['Red king', -1, card('K', 'H'), card('K', 'D')],
  ['Joker', 0, card('JOKER', 'JOKER')],
  ['Ace', 1, card('A')],
  ['Jack, queen', 10, card('J'), card('Q')],
  ['Black king', 10, card('K', 'S'), card('K', 'C')],
];
const POWERS = [
  ['7 or 8', 'Look at one of someone else’s cards'],
  ['9 or 10', 'Look at one of your own cards'],
  ['Jack or queen', 'Swap any card of yours with someone else’s, without looking'],
  ['Black king', 'Look at someone else’s card, then swap it with yours if you like'],
];

/** A button that opens the rules over whatever is on screen. */
export function RulesButton({ className, isPlaying = false }: { className: string; isPlaying?: boolean }) {
  const sheet = useRef<HTMLDialogElement>(null);
  const close = () => sheet.current!.close();
  return (
    <>
      <button type="button" className={className} onClick={() => sheet.current!.showModal()}>Rules</button>
      {/* A click that lands on the dialog itself is outside its content. */}
      <dialog className="rules" ref={sheet} aria-labelledby="rules-title" onClick={(event) => event.target === sheet.current && close()}>
        <div>
          <header>
            <h2 id="rules-title">How to play</h2>
            <button type="button" className="quiet" onClick={close}>Close</button>
          </header>
          {isPlaying && <p className="note">The game keeps going while you read.</p>}

          <p><b>Finish with the lowest total.</b> You have four cards face down. Look at two of them at the start, and remember them.</p>

          <h3>Your turn</h3>
          <ol>
            <li>Take the top card of the deck, or the top of the discard pile.</li>
            <li>Swap it for one of your cards, or discard it.</li>
          </ol>
          <p>You can’t take the first card turned up, or a card that was snapped onto the pile.</p>

          <h3>Card values</h3>
          <dl>
            {VALUES.map(([name, points]) => <div key={name}><dt>{name}</dt><dd>{String(points).replace('-', '−')}</dd></div>)}
            <div><dt>2 to 10</dt><dd>Face value</dd></div>
          </dl>

          <h3>Powers</h3>
          <p>Discard one of these straight from the deck and you may use its power.</p>
          <dl>{POWERS.map(([name, power]) => <div key={name}><dt>{name}</dt><dd>{power}</dd></div>)}</dl>

          <h3>Snapping</h3>
          <ul>
            <li>When a card is discarded, anyone can tap a card of the same rank to throw it away too. The first correct one wins, and only one snap counts for each discard.</li>
            <li>Get it wrong and you take an extra card, and wait 3 seconds before you can try again.</li>
            <li>Snap before you draw. Once you’re holding a new card, you have to play it first.</li>
            <li>Snap someone else’s card and you give them one of yours.</li>
            <li>Get rid of your last card and you win at once.</li>
          </ul>

          <h3>Calling Cambio</h3>
          <p>Think you’re lowest? Call Cambio at the start of your turn, instead of taking a card. Your hand is then locked, so nobody can swap or snap your cards, and you can’t snap either. Everyone else gets one more turn and can still snap. After the last discard there are 6 seconds left to snap it, then all cards are turned over. If you tie for lowest, you lose the tie.</p>

          <p>A small dot marks a card you’ve seen.</p>
        </div>
      </dialog>
    </>
  );
}
