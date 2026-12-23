import { type AvatarConfig, COLOURS } from '../cosmetics.ts';

const INK = '#1d1b18';
const HEADS: Record<AvatarConfig['shape'], { x: number; y: number; width: number; height: number; rx: number }> = {
  round: { x: 9, y: 14, width: 30, height: 29, rx: 14.5 },
  square: { x: 10, y: 15, width: 28, height: 27, rx: 7 },
  tall: { x: 13, y: 12, width: 22, height: 32, rx: 11 },
};

/** A player's avatar. Its container decides the size and the outline. */
export function Face({ bg, shape, accent, eyes, accessory }: AvatarConfig) {
  const head = HEADS[shape];
  const right = head.x + head.width;
  return (
    <svg className="portrait" viewBox="0 0 48 48" aria-hidden="true">
      <rect width="48" height="48" fill={COLOURS[bg]} />
      <rect {...head} fill={COLOURS[accent]} stroke={INK} strokeOpacity=".2" />
      {[19, 29].map((x) => <Eye key={x} x={x} kind={eyes} />)}
      <path d="M20.5 34q3.5 3 7 0" fill="none" stroke={INK} strokeWidth="2" strokeLinecap="round" />
      {accessory === 'glasses' && (
        <g fill="#ffffff40" stroke={INK} strokeWidth="1.8">
          <circle cx="18.5" cy="26.5" r="4.8" /><circle cx="29.5" cy="26.5" r="4.8" /><path d="M23.3 26h1.4" />
        </g>
      )}
      {accessory === 'crown' && (
        <path d={`M15 ${head.y + 3}l-1.5-10 6 4.5 4.5-6.5 4.5 6.5 6-4.5-1.5 10z`} fill="#ffd257" stroke={INK} strokeWidth="1.3" strokeLinejoin="round" />
      )}
      {accessory === 'headphones' && (
        <g>
          <path d={`M${head.x} 27C${head.x} ${head.y - 9} ${right} ${head.y - 9} ${right} 27`} fill="none" stroke={INK} strokeWidth="2.8" />
          <rect x={head.x - 3.5} y="23" width="6" height="11" rx="3" fill={INK} /><rect x={right - 2.5} y="23" width="6" height="11" rx="3" fill={INK} />
        </g>
      )}
      {accessory === 'bow' && (
        <g transform={`translate(31 ${head.y + 2})rotate(18)`} fill="#e2604f" stroke={INK} strokeWidth="1.2" strokeLinejoin="round">
          <path d="M0 0l-7-4v8zM0 0l7-4v8z" /><circle r="2" />
        </g>
      )}
    </svg>
  );
}

function Eye({ x, kind }: { x: number; kind: AvatarConfig['eyes'] }) {
  switch (kind) {
    case 'dots': return <circle cx={x} cy="26.5" r="2.2" fill={INK} />;
    case 'wide': return <g><circle cx={x} cy="26.5" r="3.8" fill="#fff" /><circle cx={x} cy="26.5" r="2" fill={INK} /></g>;
    case 'happy': return <path d={`M${x - 2.8} 27.5q2.8-4 5.6 0`} fill="none" stroke={INK} strokeWidth="2" strokeLinecap="round" />;
    case 'sleepy': return <path d={`M${x - 2.8} 26q2.8 3 5.6 0`} fill="none" stroke={INK} strokeWidth="2" strokeLinecap="round" />;
  }
}
