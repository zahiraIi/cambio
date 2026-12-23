import { Face } from '../account/Face.tsx';
import { avatarSchema } from '../cosmetics.ts';
import { seatColour } from './scene.ts';

export function Avatar({ name, seatIndex, isBot, config }: { name: string; seatIndex: number; isBot: boolean; config: object | undefined }) {
  const colour = seatColour(seatIndex);
  if (!isBot) {
    const face = avatarSchema.safeParse(config).data;
    if (face) return <span className="avatar"><Face {...face} /></span>;
    return <span className="avatar" style={{ background: colour }} aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>;
  }
  const isRound = seatIndex % 2 === 0;
  return (
    <span className="avatar" aria-hidden="true">
      <svg viewBox="0 0 48 48">
        <path d="M24 5v7" stroke="#d8d2c4" strokeWidth="3" strokeLinecap="round" />
        <circle cx="24" cy="5" r="3.5" fill={colour} />
        <rect x="4" y="21" width="6" height="12" rx="3" fill="#8f897c" />
        <rect x="38" y="21" width="6" height="12" rx="3" fill="#8f897c" />
        <rect x="8" y="11" width="32" height="31" rx={isRound ? 14 : 7} fill={colour} />
        <rect x="13" y="18" width="22" height="13" rx="6.5" fill="#1d1b18" />
        <circle cx="19" cy="24.5" r="2.8" fill="#fff" />
        <circle cx="29" cy="24.5" r="2.8" fill="#fff" />
        <path d="M19 36h10" stroke="#1d1b18" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
    </span>
  );
}
