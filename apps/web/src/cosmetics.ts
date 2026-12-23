import type { CSSProperties } from 'react';
import { z } from 'zod';

export const COLOURS = {
  gold: '#f2b441', coral: '#ef7a5f', pink: '#e98bb8', violet: '#9a7ae0', blue: '#5b8def', teal: '#3fb6b2', green: '#5fb56a', cream: '#f3e6cc',
} as const;
export const CARD_BACKS = { red: '#b3202c', blue: '#25479c', green: '#1d6b4a', purple: '#5c3391', black: '#26242a' } as const;
/** Middle, inner and outer colour of the table's felt. */
export const FELTS = {
  green: ['#2f8a68', '#1f6a50', '#0d2c23'],
  blue: ['#33709f', '#24557f', '#0f2538'],
  burgundy: ['#8f3a4b', '#6d2737', '#2e1018'],
  charcoal: ['#5a5852', '#42403b', '#1c1b18'],
} as const;

const keysOf = <T extends string>(options: Record<T, unknown>) => z.enum(Object.keys(options) as [T, ...T[]]);
const colour = keysOf(COLOURS);
export const avatarSchema = z.strictObject({
  /** Behind the head. */
  bg: colour,
  /** The head. */
  shape: z.enum(['round', 'square', 'tall']),
  accent: colour,
  eyes: z.enum(['dots', 'happy', 'sleepy', 'wide']),
  accessory: z.enum(['none', 'glasses', 'crown', 'headphones', 'bow']),
});
export type AvatarConfig = z.infer<typeof avatarSchema>;

const username = z.string().trim().transform((name) => name.replace(/\s+/g, ' ')).pipe(
  z.string().min(2, 'Use at least 2 characters.').max(20, 'Use 20 characters or fewer.')
    .regex(/^[\p{L}\p{N}][\p{L}\p{N} _.'-]*$/u, 'Use letters, numbers, spaces and simple punctuation.'),
);
export const profilePatch = z.strictObject({
  username, avatarConfig: avatarSchema, cardBackTheme: keysOf(CARD_BACKS), feltTheme: keysOf(FELTS),
}).partial();
export type ProfilePatch = z.infer<typeof profilePatch>;

/** What the pages need to know about the signed-in player. */
export type Me = Required<ProfilePatch> & { isGuest: boolean };

/** Style for anything that shows this player's cards or table. */
export function themeOf({ cardBackTheme, feltTheme }: Pick<Me, 'cardBackTheme' | 'feltTheme'>): CSSProperties {
  const [middle, inner, outer] = FELTS[feltTheme];
  return { '--back': CARD_BACKS[cardBackTheme], '--felt-middle': middle, '--felt-inner': inner, '--felt-outer': outer } as CSSProperties;
}

const pick = <T,>(options: readonly T[]): T => options[Math.floor(Math.random() * options.length)]!;
export function randomAvatar(): AvatarConfig {
  const { bg, shape, eyes } = avatarSchema.shape;
  const back = pick(bg.options);
  return {
    bg: back, shape: pick(shape.options), accent: pick(bg.options.filter((other) => other !== back)), eyes: pick(eyes.options), accessory: 'none',
  };
}
