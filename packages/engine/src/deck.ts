import { sha256 } from '@noble/hashes/sha2';
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from '@noble/hashes/utils';
import type { Card, CardFace, GameConfig, Rank, Suit } from './types.ts';

const SUITS: readonly Suit[] = ['H', 'D', 'C', 'S'];
const RANKS: readonly Rank[] = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

/** The engine's only source of randomness. Hosts call it once per match. */
export function createSeed(): string {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
}

/** Public commitment to a seed. */
export function hashSeed(seedHex: string): string {
  return bytesToHex(sha256(hexToBytes(seedHex)));
}

export function buildDeck(config: GameConfig): CardFace[] {
  const faces: CardFace[] = SUITS.flatMap((suit) => RANKS.map((rank) => ({ rank, suit })));
  if (config.jokers) {
    faces.push({ rank: 'JOKER', suit: 'JOKER' }, { rank: 'JOKER', suit: 'JOKER' });
  }
  return faces;
}

const labelledHash = (seed: Uint8Array, label: string) =>
  sha256(concatBytes(seed, utf8ToBytes(label)));

/** Returns a function giving unbiased integers in [0, bound), from a SHA-256 counter stream. */
function seededIntegers(seed: Uint8Array, shuffleIndex: number): (bound: number) => number {
  let block = 0;
  let words: number[] = [];
  const nextWord = (): number => {
    if (words.length === 0) {
      const bytes = labelledHash(seed, `cambio:shuffle:${shuffleIndex}:${block++}`);
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      words = Array.from({ length: 8 }, (_, i) => view.getUint32(i * 4));
    }
    return words.shift()!;
  };
  return (bound) => {
    // Values past the last whole multiple of `bound` would favour low results.
    const limit = Math.floor(2 ** 32 / bound) * bound;
    let word = nextWord();
    while (word >= limit) word = nextWord();
    return word % bound;
  };
}

/** Shuffles and assigns fresh opaque ids, so a reshuffled card cannot be recognised. */
export function shuffleCards(faces: CardFace[], seedHex: string, shuffleIndex: number): Card[] {
  const seed = hexToBytes(seedHex);
  const nextInt = seededIntegers(seed, shuffleIndex);
  const order = faces.map(({ rank, suit }) => ({ rank, suit }));
  for (let i = order.length - 1; i > 0; i--) {
    const j = nextInt(i + 1);
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  return order.map((face, position) => ({
    ...face,
    id: bytesToHex(labelledHash(seed, `cambio:id:${shuffleIndex}:${position}`)).slice(0, 16),
    knownBy: [],
  }));
}

export function cardValue(card: CardFace, config: GameConfig): number {
  switch (card.rank) {
    case 'JOKER':
      return 0;
    case 'A':
      return 1;
    case 'J':
    case 'Q':
      return 10;
    case 'K':
      return card.suit === 'H' || card.suit === 'D' ? -1 : config.blackKingValue;
    default:
      return Number(card.rank);
  }
}
