/*
 * Draws the cards: `node art/cards.ts` writes the pictures in `src/cards`.
 * The look is that of an illuminated Persian page. A card is a sheet of gold with enamel laid over it, so each design is written as two
 * files: the enamel in its colours, and a stencil that is clear wherever the gold shows, and can shine.
 */
import { writeFileSync } from 'node:fs';

const [W, H] = [252, 354];
type Point = [number, number];
const n = (value: number) => String(Math.round(value * 10) / 10);
const line = (points: Point[], isClosed = false) => `M${points.map(([x, y]) => `${n(x)} ${n(y)}`).join('L')}${isClosed ? 'Z' : ''}`;
const polar = (x: number, y: number, r: number, angle: number): Point => [x + Math.cos(angle) * r, y + Math.sin(angle) * r];

/** Points along a chain of cubic curves, each given as two handles and an end. */
function trace(start: Point, curves: [Point, Point, Point][]): Point[] {
  const points: Point[] = [start];
  for (const [a, b, end] of curves) {
    const from = points.at(-1)!;
    for (let i = 1; i <= 14; i++) {
      const t = i / 14;
      const at = (k: 0 | 1) => (1 - t) ** 3 * from[k] + 3 * (1 - t) ** 2 * t * a[k] + 3 * (1 - t) * t * t * b[k] + t ** 3 * end[k];
            points.push([at(0), at(1)]);
    }
  }
  return points;
}
/** Completes an outline drawn for the top right quarter. */
function mirrored(quarter: Point[]): Point[] {
  const flip = (points: Point[], x: number, y: number): Point[] => points.map(([a, b]) => [a * x, b * y]);
  return [...quarter, ...flip(quarter, 1, -1).reverse(), ...flip(quarter, -1, -1), ...flip(quarter, -1, 1).reverse()];
}

/** A drop-shaped leaf with its point at the far end. */
const leaf = (x: number, y: number, length: number, angle: number, width = 0.34) => {
  const [dx, dy] = [Math.cos(angle) * length, Math.sin(angle) * length];
  const [sx, sy] = [-dy * width, dx * width];
  return `M${n(x)} ${n(y)}C${n(x + dx * 0.1 + sx * 1.5)} ${n(y + dy * 0.1 + sy * 1.5)} ${n(x + dx * 0.6 + sx)} ${n(y + dy * 0.6 + sy)} ${n(x + dx)} ${n(y + dy)}`
    + `C${n(x + dx * 0.6 - sx)} ${n(y + dy * 0.6 - sy)} ${n(x + dx * 0.1 - sx * 1.5)} ${n(y + dy * 0.1 - sy * 1.5)} ${n(x)} ${n(y)}Z`;
};
/** A tendril that curls in on itself, with leaves on the outside and a berry at its heart. */
function vine(x: number, y: number, r: number, from: number, turn: 1 | -1, turns = 1.55): { stem: string; leaves: string } {
  const points: Point[] = [];
  let leaves = '';
  for (let i = 0; i <= 44; i++) {
    const t = i / 44;
    const angle = from + turn * t * turns * Math.PI * 2;
    const reach = r * (1 - t) ** 0.8 + r * 0.14;
    points.push(polar(x, y, reach, angle));
    if (i % 7 === 3 && t < 0.66) leaves += leaf(...polar(x, y, reach, angle), r * 0.52 * (1 - t * 0.5), angle + turn * 0.75);
  }
  const [hx, hy] = points.at(-1)!;
  return { stem: line(points), leaves: `${leaves}M${n(hx - r * 0.15)} ${n(hy)}a${n(r * 0.15)} ${n(r * 0.15)} 0 1 0 ${n(r * 0.3)} 0a${n(r * 0.15)} ${n(r * 0.15)} 0 1 0 ${n(-r * 0.3)} 0Z` };
}
/** A flower seen from above. */
const flower = (x: number, y: number, r: number, petals: number, width = 0.3) =>
  Array.from({ length: petals }, (_, i) => leaf(...polar(x, y, r * 0.3, i / petals * Math.PI * 2 - Math.PI / 2), r * 0.7, i / petals * Math.PI * 2 - Math.PI / 2, width)).join('');
const svg = (width: number, height: number, body: string, isCentred = false) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${isCentred ? `${-width / 2} ${-height / 2}` : '0 0'} ${width} ${height}">${body}</svg>\n`;
const write = (name: string, text: string) => writeFileSync(new URL(`../src/cards/${name}.svg`, import.meta.url), text.replace(/\n\s*/g, ''));

// ------------------------------------------------------------------ enamel

/** What a shape is made of: bare gold, the player's own colour, or a colour of enamel. */
type Stuff = string;
const GOLD = 'gold';
interface Shape { d: string; fill?: Stuff; stroke?: Stuff; width?: number; way?: string; alpha?: number }
const QUARTERS = ['', 'scale(-1 1)', 'scale(1 -1)', 'scale(-1 -1)'];
const inQuarters = (shapes: Shape[]): Shape[] => QUARTERS.flatMap((way) => shapes.map((shape) => ({ ...shape, way: `${way} ${shape.way ?? ''}`.trim() })));

/** Writes a design as its enamel and its stencil. Later shapes lie over earlier ones. */
function engrave(name: string, shapes: Shape[], defs = '', lines = `${name}-lines`): void {
  const draw = (paint: (stuff: Stuff) => string, keep: (shape: Shape) => boolean) => {
    const known = new Map<string, string>();
    return shapes.filter(keep).map(({ d, fill, stroke, width, way, alpha }) => {
      const style = `fill="${fill ? paint(fill) : 'none'}"${stroke ? ` stroke="${paint(stroke)}" stroke-width="${width}"` : ''}${alpha ? ` fill-opacity="${alpha}"` : ''}`;
      const key = d + style;
      const id = known.get(key);
      const place = way ? ` transform="${way}"` : '';
      if (id) return `<use href="#${id}"${place}/>`;
      const next = `s${known.size}`;
      known.set(key, next);
      // The shape itself must not carry a place, or its copies would inherit it.
      return way ? `<g${place}><path id="${next}" d="${d}" ${style}/></g>` : `<path id="${next}" d="${d}" ${style}/>`;
    }).join('');
  };
  const card = `<rect x="${-W / 2}" y="${-H / 2}" width="${W}" height="${H}" rx="33" fill="#fff"`;
  const open = '<g stroke-linecap="round" stroke-linejoin="round">';
  write(name, svg(W, H, `${defs}${open}${draw((stuff) => stuff, ({ fill, stroke }) => (fill ?? stroke) !== GOLD || (stroke !== undefined && stroke !== GOLD))}</g>`, true));
  write(lines, svg(W, H, `<mask id="m">${card}/>${open}${draw((stuff) => (stuff === GOLD ? '#000' : '#fff'), ({ alpha }) => !alpha)}</g></mask>${card} mask="url(#m)"/>`, true));
}

const rect = (inset: number, r = 0): string => {
  const [x, y] = [W / 2 - inset, H / 2 - inset];
  return r ? `M${-x + r} ${-y}H${x - r}A${r} ${r} 0 0 1 ${x} ${-y + r}V${y - r}A${r} ${r} 0 0 1 ${x - r} ${y}H${-x + r}A${r} ${r} 0 0 1 ${-x} ${y - r}V${-y + r}A${r} ${r} 0 0 1 ${-x + r} ${-y}Z` : `M${-x} ${-y}H${x}V${y}H${-x}Z`;
};
/** All that lies between two outlines. The inner one runs the other way, so it cuts a hole. */
const ring = (outer: number, r: number, inner: number, r2 = 0): string => {
  const [x, y] = [W / 2 - inner, H / 2 - inner];
  const hole = r2 ? `M${-x + r2} ${-y}A${r2} ${r2} 0 0 0 ${-x} ${-y + r2}V${y - r2}A${r2} ${r2} 0 0 0 ${-x + r2} ${y}H${x - r2}A${r2} ${r2} 0 0 0 ${x} ${y - r2}V${-y + r2}A${r2} ${r2} 0 0 0 ${x - r2} ${-y}Z` : `M${-x} ${-y}V${y}H${x}V${-y}Z`;
  return rect(outer, r) + hole;
};
const gild = (d: string, width: number, way?: string): Shape => ({ d, stroke: GOLD, width, ...(way && { way }) });
const vines = (list: ReturnType<typeof vine>[], width = 2.4, stuff: Stuff = GOLD): Shape[] => list.flatMap(({ stem, leaves }) => [{ d: stem, stroke: stuff, width }, { d: leaves, fill: stuff }]);

/** A running vine for a narrow border: a wave with a curl in every hollow. */
function runner(length: number, height: number, step: number): { wave: string; curls: string } {
  const count = Math.round(length / step);
  const s = length / count;
  let wave = `M${n(-length / 2)} 0`;
  let curls = '';
  for (let i = 0; i < count; i++) {
    const up = i % 2 ? 1 : -1;
    const x = -length / 2 + i * s;
    wave += `C${n(x + s * 0.25)} ${n(up * height)} ${n(x + s * 0.75)} ${n(up * height)} ${n(x + s)} 0`;
    curls += leaf(x + s * 0.15, up * height * 0.25, s * 0.62, -up * 0.15 + (up > 0 ? -0.5 : 0.5), 0.36) + leaf(x + s * 0.55, up * height * 0.9, s * 0.4, up * 0.9, 0.3);
  }
  return { wave, curls };
}
/** The same border on all four sides. */
function border(inset: number, height: number, step: number, ground: Stuff, thickness: number): Shape[] {
  const [across, down] = [W - inset * 2 - 10, H - inset * 2 - 10];
  const [x, y] = [W / 2 - inset, H / 2 - inset];
  const along = (length: number, ways: string[]): Shape[] => {
    const { wave, curls } = runner(length, height, step);
    return ways.flatMap((way) => [gild(wave, 1.5, way), { d: curls, fill: GOLD, way }]);
  };
  return [{ d: rect(inset), stroke: ground, width: thickness }, ...along(across, [`translate(0 ${-y})`, `translate(0 ${y}) scale(-1)`]), ...along(down, [`translate(${x} 0) rotate(90)`, `translate(${-x} 0) rotate(-90)`])];
}

/** A lobed cartouche that breaks through the frame halfway along each side. Its foot is outside, and its point reaches in. */
const LOBE = mirrored(trace([0, -24], [[[5, -17], [10, -17], [15, -16]], [[20, -15], [20, -10], [25, -9]], [[32, -8], [34, -3], [43, 0]]]));
const sides = (inset: number): string[] => [
  `translate(0 ${n(inset - H / 2)})`, `translate(0 ${n(H / 2 - inset)}) scale(1 -1)`, `translate(${n(inset - W / 2)} 0) rotate(-90)`, `translate(${n(W / 2 - inset)} 0) rotate(90)`,
];
const cartouches = (inset: number, pale: Stuff, heart: Stuff, size = 1): Shape[] => sides(inset).flatMap((side) => {
  const way = `${side} scale(${size})`;
  const curls = [vine(19, -3, 6.4, Math.PI, 1, 1.15), vine(8, 9.5, 4, -0.6, 1, 1)];
  return [
    { d: line(LOBE, true), fill: pale, stroke: GOLD, width: 2.6, way },
    ...[1, -1].flatMap((x) => vines(curls, 1.5).map((shape) => ({ ...shape, way: `${way} scale(${x} 1)` }))),
    { d: `${leaf(0, 14, 26, -Math.PI / 2, 0.36)}`, fill: heart, stroke: GOLD, width: 1.7, way },
    { d: leaf(0, 8, 11, -Math.PI / 2, 0.32), fill: GOLD, way },
  ];
});
/** A knot of leaves for each corner, in the colour that the border is not. */
const corners = (inset: number, colour: Stuff, light: Stuff): Shape[] => inQuarters([
  { d: `M0 -17C7 -15 9 -9 15 -15C17 -9 9 -7 17 0C9 7 17 9 15 15C9 9 7 15 0 17C-7 15 -9 9 -15 15C-17 9 -9 7 -17 0C-9 -7 -17 -9 -15 -15C-9 -9 -7 -15 0 -17Z`, fill: colour, stroke: GOLD, width: 2, way: `translate(${W / 2 - inset} ${inset - H / 2})` },
  { d: flower(0, 0, 10.5, 4, 0.42), fill: light, way: `translate(${W / 2 - inset} ${inset - H / 2})` },
  { d: flower(0, 0, 7.5, 4, 0.3), fill: GOLD, way: `translate(${W / 2 - inset} ${inset - H / 2}) rotate(45)` },
]);
/** Long thin panels let into the border between the corners and the cartouches. */
function panels(inset: number, colour: Stuff, height: number): Shape[] {
  const bar = (from: number, to: number) => `M${from} 0L${from + 6} ${-height}H${to - 6}L${to} 0L${to - 6} ${height}H${from + 6}Z`;
  const arrow = (from: number, to: number) => { const c = (from + to) / 2; const r = (to - from) * 0.3; return `M${n(c - r)} -.8H${n(c + r)}V.8H${n(c - r)}Z${leaf(c - r * 0.2, 0, r * 0.8, 0, 0.3)}${leaf(c + r * 0.2, 0, r * 0.8, Math.PI, 0.3)}${leaf(c + r * 0.7, 0, 7, 0, 0.45)}${leaf(c - r * 0.7, 0, 7, Math.PI, 0.45)}`; };
  const [x, y] = [W / 2 - inset, H / 2 - inset];
  const across: [number, number] = [45, x - 15];
  const down: [number, number] = [45, y - 15];
  return inQuarters([
    { d: bar(...across), fill: colour, stroke: GOLD, width: 1.7, way: `translate(0 ${-y})` }, { d: arrow(...across), fill: GOLD, way: `translate(0 ${-y})` },
    { d: bar(...down), fill: colour, stroke: GOLD, width: 1.7, way: `translate(${x} 0) rotate(-90)` }, { d: arrow(...down), fill: GOLD, way: `translate(${x} 0) rotate(-90)` },
  ]);
}

const INK = '#17110d';
const IVORY = '#f6ecd6';

// -------------------------------------------------------------------- back

const OGEE = mirrored(trace([0, -112], [
  [[4, -97], [12, -94], [20, -92]], [[33, -88], [33, -76], [38, -70]], [[52, -66], [58, -54], [57, -42]], [[57, -32], [66, -26], [68, -16]], [[69, -8], [71, -4], [76, 0]],
]));
const HEART = mirrored(trace([0, -84], [[[3, -72], [12, -70], [16, -66]], [[25, -62], [24, -52], [30, -48]], [[42, -44], [44, -32], [42, -24]], [[42, -14], [50, -10], [56, 0]]]));

function back(): void {
  const navy = '#171b45';
  // Ribbons drawn for one quarter cross their own reflections, and so weave.
  const ribbons = [
    'M0 -76C21 -63 25 -46 0 -33C-20 -22 -20 -10 0 0', 'M0 -56C30 -56 41 -37 31 -22C24 -11 34 -4 50 0', 'M52 0C42 -17 27 -18 14 -8C6 -2 6 4 14 8', 'M0 -44C12 -38 20 -24 36 -28', 'M0 -18C10 -20 20 -10 30 0',
  ].join('');
  const field = [vine(66, -116, 15, Math.PI * 0.95, 1), vine(36, -119, 11, Math.PI * 0.2, -1, 1.35), vine(69, -84, 12, Math.PI * 0.55, -1, 1.4), vine(73, -54, 9, Math.PI * 1.2, 1, 1.25)];
  const band = [vine(26, -79, 6.5, Math.PI * 0.8, 1, 1.1), vine(47, -51, 7, Math.PI * 1.1, 1, 1.1), vine(58, -20, 7, Math.PI * 1.2, 1, 1.1), vine(8, -93, 4.5, 2, -1, 1)];
  engrave('back', [
    // Only the field is left unpainted, for the player's colour.
    { d: ring(0, 33, 9, 25), fill: '#eadfd2' }, { d: ring(9, 25, 46), fill: '#0d0f22' }, gild(rect(9, 25), 2), gild(rect(4, 29.5), 1.1),
    ...panels(20, '#3a3a9c', 7),
    ...border(37, 4.4, 17, '#140f0c', 13), gild(rect(30), 2.2), gild(rect(44.5), 2.6),
    ...inQuarters(vines(field, 2.3)),
    { d: line(OGEE, true), fill: '#f4dbe2', stroke: GOLD, width: 4.4 },
    ...inQuarters(vines(band, 1.7)),
    { d: line(HEART, true), fill: GOLD, stroke: navy, width: 5 },
    ...inQuarters([{ d: ribbons, stroke: navy, width: 4.4 }, { d: `${leaf(20, -40, 10, -1, 0.4)}${leaf(36, -10, 9, -0.2, 0.4)}${leaf(9, -62, 8, -1.2, 0.4)}`, fill: '#b2431f' }]),
    { d: flower(0, 0, 12, 8, 0.32), fill: '#b2431f' },
    ...['', 'scale(1 -1)'].flatMap((way): Shape[] => [{ d: `${leaf(0, -80, 26, -Math.PI / 2, 0.34)}${leaf(0, -84, 15, -0.95, 0.3)}${leaf(0, -84, 15, -2.19, 0.3)}`, fill: navy, way }, { d: leaf(0, -84, 14, -Math.PI / 2, 0.26), fill: GOLD, way }]),
    ...corners(21, '#1f9a97', '#bfeee6'),
    ...cartouches(22, '#e9b8c9', navy),
  ]);
}

// ------------------------------------------------------------------ fronts

/** The strip that holds the rank, large enough to read at a glance. */
const PLATE = 'M-119 -150C-119 -160 -113 -166 -103 -166H-69C-59 -166 -52 -160 -52 -150V-37C-52 -28 -60 -27 -66 -25C-74 -22 -79 -17 -85.500 -10C-92 -17 -97 -22 -105 -25C-111 -27 -119 -28 -119 -37Z';
function front(name: string, enamel: Stuff, other: Stuff, pale: Stuff, isCourt: boolean): void {
  engrave(name, [
    { d: rect(0, 33), fill: IVORY }, { d: rect(7, 27), fill: '#120e10' }, gild(rect(7, 27), 2),
    ...panels(16, enamel, 6),
    ...border(30, 3.7, 15, '#1c140e', 10.5), gild(rect(24.5), 1.9), gild(rect(36), 2.4),
    { d: rect(39), fill: isCourt ? GOLD : 'url(#p)' }, { d: rect(39), stroke: INK, width: 1.4 },
    ...(isCourt ? [] : inQuarters(vines([vine(68, -118, 13, Math.PI * 0.95, 1), vine(42, -124, 9, Math.PI * 0.2, -1, 1.3), vine(75, -88, 9, Math.PI * 0.55, -1, 1.3)], 1.7))),
    ...corners(17, other, IVORY),
    ...cartouches(17, pale, other, 0.95),
    { d: PLATE, fill: enamel, stroke: GOLD, width: 3.4 }, { d: PLATE, stroke: GOLD, width: 1, way: 'translate(-85.5 -90) scale(.84 .92) translate(85.5 90)' },
  ], isCourt ? '' : `<radialGradient id="p" r=".75"><stop offset=".3" stop-color="#fbf2dc"/><stop offset="1" stop-color="#e9d5a9"/></radialGradient>`, isCourt ? 'court-lines' : 'front-lines');
}

const INKS = { red: '#9a0f1f', black: '#10182b' };
const INLAY = '#d9a944';
const SUITS: Record<string, [ink: string, body: string, trim: string]> = {
  H: [INKS.red, 'M50 93C42 80 8 62 7 34C6 14 22 6 34 9C43 11 48 18 50 25C52 18 57 11 66 9C78 6 94 14 93 34C92 62 58 80 50 93Z', flower(50, 42, 21, 8)],
  D: [INKS.red, 'M50 4C57 22 72 40 88 50C72 60 57 78 50 96C43 78 28 60 12 50C28 40 43 22 50 4Z', flower(50, 50, 21, 8)],
  C: [INKS.black, 'M50 5C64 5 72 16 70 28C69 33 67 36 65 39C80 33 95 43 94 58C93 73 76 80 63 72C59 70 56 67 54 63C55 77 59 86 69 94H31C41 86 45 77 46 63C44 67 41 70 37 72C24 80 7 73 6 58C5 43 20 33 35 39C33 36 31 33 30 28C28 16 36 5 50 5Z',
    flower(50, 25, 11, 6) + flower(25, 56, 11, 6) + flower(75, 56, 11, 6)],
  S: [INKS.black, 'M50 4C56 20 92 38 93 61C94 76 78 83 66 77C60 74 56 70 54 65C55 78 59 86 69 95H31C41 86 45 78 46 65C44 70 40 74 34 77C22 83 6 76 7 61C8 38 44 20 50 4Z', flower(50, 50, 21, 8)],
  JOKER: ['#4a2f8f', line(Array.from({ length: 16 }, (_, i) => polar(50, 50, i % 2 ? 30 : 47, i / 16 * Math.PI * 2 - Math.PI / 2)), true), flower(50, 50, 24, 8)],
};
/** Scrolls that fill a suit, for its right half. */
const FILIGREE: Record<string, ReturnType<typeof vine>[]> = {
  H: [vine(69, 31, 9.5, Math.PI * 0.9, 1), vine(63, 55, 6.5, Math.PI * 1.1, 1, 1.3)],
  D: [vine(64, 50, 7.5, Math.PI, 1, 1.4), vine(56, 30, 3.6, 2, 1, 1), vine(56, 70, 3.6, 4, -1, 1)],
  C: [vine(76, 56, 8.5, Math.PI, 1, 1.4), vine(57, 24, 4.6, 2, 1, 1.1)],
  S: [vine(70, 59, 9, Math.PI, 1), vine(59, 40, 6, Math.PI * 0.8, 1, 1.3)],
  JOKER: [],
};
const suit = (name: string, [ink, body, trim]: [string, string, string]) => {
  const scrolls = FILIGREE[name]!.map(({ stem, leaves }) => `<path d="${stem}" fill="none" stroke="${INLAY}" stroke-width="1.5"/><path fill="${INLAY}" d="${leaves}"/>`).join('');
  const middle = scrolls ? leaf(50, name === 'C' ? 74 : 82, name === 'C' ? 38 : 30, -Math.PI / 2, 0.2) + leaf(50, 24, name === 'C' ? 12 : 26, Math.PI / 2, 0.22) : trim;
  return svg(100, 100, `<path fill="${ink}" d="${body}"/><g fill="none" stroke="${INLAY}" stroke-width="2" stroke-linejoin="round" transform="translate(50 50) scale(.88) translate(-50 -50)"><path d="${body}"/></g><g id="a">${scrolls}</g><use href="#a" transform="translate(100) scale(-1 1)"/><path fill="${INLAY}" d="${middle}"/>`);
};

back();
for (const [tone, enamel, other, pale] of [['red', '#a01c27', '#23407f', '#d9bcc0'], ['black', '#1d2f66', '#a3232c', '#b4bdd2']] as const) {
  front(`front-${tone}`, enamel, other, pale, false);
  front(`court-${tone}`, enamel, other, pale, true);
}
front('front-joker', '#45298a', '#1f8f8b', '#cdbfe2', false);
for (const [name, parts] of Object.entries(SUITS)) {
  write(`suit-${name}`, suit(name, parts));
  write(`sign-${name}`, svg(100, 100, `<path fill="${IVORY}" d="${parts[1]}"/>`));
}
