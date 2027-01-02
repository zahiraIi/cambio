import type { CSSProperties } from 'react';
import { Face } from '../account/Face.tsx';
import { avatarSchema } from '../cosmetics.ts';
import { seatColour } from './scene.ts';

export function Avatar({ name, seatIndex, isBot, config }: { name: string; seatIndex: number; isBot: boolean; config: object | undefined }) {
  const colour = seatColour(seatIndex);
  if (!isBot) {
    const face = avatarSchema.safeParse(config).data;
    if (face) return <span className="avatar" style={{ '--seat': colour } as CSSProperties}><Face {...face} /></span>;
    return <span className="avatar" style={{ background: colour }} aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>;
  }
  return (
    <span className="avatar" style={{ '--seat': colour } as CSSProperties} aria-hidden="true"><img src={`/bots/${seatIndex % 6}.webp`} width={96} height={96} alt="" /></span>
  );
}
