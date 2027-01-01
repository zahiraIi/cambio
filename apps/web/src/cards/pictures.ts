import type { CardFace } from '@cambio/engine';
import signC from './sign-C.svg';
import signD from './sign-D.svg';
import signH from './sign-H.svg';
import signS from './sign-S.svg';
import suitC from './suit-C.svg';
import suitD from './suit-D.svg';
import suitH from './suit-H.svg';
import suitJOKER from './suit-JOKER.svg';
import suitS from './suit-S.svg';

const SUITS = { H: suitH, D: suitD, C: suitC, S: suitS, JOKER: suitJOKER };
const SIGNS = { H: signH, D: signD, C: signC, S: signS };

/** The address of the large picture of a card's suit. */
export const pictureOf = (card: CardFace): string => SUITS[card.suit].src;
/** The plain mark under the rank. A joker has none. */
export const signOf = (card: CardFace): string | undefined => (card.suit === 'JOKER' ? undefined : SIGNS[card.suit].src);
/** Kings, queens and jacks are laid on gold instead of parchment. */
export const isCourt = (card: CardFace): boolean => 'KQJ'.includes(card.rank);

/** Fetches everything a face needs, so the first card turned over is not half drawn. */
export function loadFaces(): void {
  for (const { src } of [SUITS, SIGNS].flatMap((set) => Object.values(set))) new Image().src = src;
  void document.fonts.load('700 24px Ranks', 'A');
}
