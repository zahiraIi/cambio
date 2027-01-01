/** Card size on the table, before scaling. */
export const CARD = { width: 84, height: 118 } as const;

export interface Point { x: number; y: number }
/** Where a card rests. `x` and `y` lie on the table, measured from its centre. `z` is height above it. */
export interface Place extends Point { z: number; turn: number; scale: number; tilt: number }

/** Where an opponent's cards are centred. They lie two by two unless `isRow`. */
export interface Spot extends Point { scale?: number; isRow?: true }

export interface Layout {
  width: number;
  height: number;
  /** The table's centre on the stage. */
  centreY: number;
  tilt: number;
  perspective: number;
  felt: { width: number; height: number; radius: number };
  deck: Point;
  discard: Point;
  myDrawn: Place;
  mine: { y: number; scale: number; pitch: number; maxWidth: number };
  seatScale: number;
  /** Opponents' positions, clockwise from the viewer's left, by how many there are. */
  opponents: Record<number, Spot[]>;
  /** Where the viewer's name goes, if not under their cards. */
  myPlate?: Point;
}

export const WIDE: Layout = {
  width: 1280, height: 700, centreY: 345, tilt: 38, perspective: 1500,
  felt: { width: 1120, height: 620, radius: 270 },
  deck: { x: -62, y: -10 }, discard: { x: 62, y: -10 },
  myDrawn: { x: 215, y: 45, z: 70, turn: 0, scale: 1.15, tilt: -22 },
  mine: { y: 245, scale: 1.12, pitch: 106, maxWidth: 800 },
  seatScale: 0.74,
  opponents: {
    1: [{ x: 0, y: -215 }],
    2: [{ x: -290, y: -190 }, { x: 290, y: -190 }],
    3: [{ x: -410, y: 0 }, { x: 0, y: -215 }, { x: 410, y: 0 }],
    4: [{ x: -420, y: 35 }, { x: -220, y: -205 }, { x: 220, y: -205 }, { x: 420, y: 35 }],
    5: [{ x: -425, y: 88 }, { x: -340, y: -190 }, { x: 0, y: -220 }, { x: 340, y: -190 }, { x: 425, y: 88 }],
  },
};

export const TALL: Layout = {
  width: 600, height: 890, centreY: 425, tilt: 26, perspective: 1400,
  felt: { width: 580, height: 800, radius: 230 },
  deck: { x: -48, y: 20 }, discard: { x: 48, y: 20 },
  myDrawn: { x: 0, y: 165, z: 60, turn: 0, scale: 1, tilt: -16 },
  mine: { y: 320, scale: 1.12, pitch: 106, maxWidth: 560 },
  seatScale: 0.6,
  opponents: {
    1: [{ x: 0, y: -290 }],
    2: [{ x: -150, y: -280 }, { x: 150, y: -280 }],
    3: [{ x: -205, y: -120 }, { x: 0, y: -310 }, { x: 205, y: -120 }],
    4: [{ x: -210, y: -40 }, { x: -120, y: -310 }, { x: 120, y: -310 }, { x: 210, y: -40 }],
    5: [{ x: -215, y: 0 }, { x: -205, y: -270 }, { x: 0, y: -320 }, { x: 205, y: -270 }, { x: 215, y: 0 }],
  },
};

/** For a phone held sideways, where height is precious: names and buttons go in the corners. */
export const SHORT: Layout = {
  width: 1060, height: 500, centreY: 258, tilt: 18, perspective: 1500,
  felt: { width: 1010, height: 490, radius: 215 },
  deck: { x: -54, y: 2 }, discard: { x: 54, y: 2 },
  myDrawn: { x: 290, y: 28, z: 60, turn: 0, scale: 1.1, tilt: -14 },
  mine: { y: 160, scale: 1.3, pitch: 117, maxWidth: 640 },
  seatScale: 0.68,
  opponents: {
    1: [{ x: 0, y: -148, scale: 0.92, isRow: true }],
    2: [{ x: -230, y: -148, scale: 0.8, isRow: true }, { x: 230, y: -148, scale: 0.8, isRow: true }],
    3: [{ x: -385, y: -55 }, { x: 0, y: -158, isRow: true }, { x: 385, y: -55 }],
    4: [{ x: -410, y: -55 }, { x: -200, y: -112 }, { x: 200, y: -112 }, { x: 410, y: -55 }],
    5: [{ x: -430, y: -55 }, { x: -215, y: -112 }, { x: 0, y: -132, scale: 0.55 }, { x: 215, y: -112 }, { x: 430, y: -55 }],
  },
  myPlate: { x: -400, y: 60 },
};
/** Matches the media query in globals.css. */
export const SHORT_SCREEN = '(orientation: landscape) and (max-height: 500px)';

/** The layout for a space of this size on the current screen. */
export const layoutFor = (width: number, height: number): Layout => (
  matchMedia(SHORT_SCREEN).matches ? SHORT : width / height < 1.05 ? TALL : WIDE
);

const GAP = 8;

/** Opponents hold two rows of two. Penalty cards add columns on the right. */
function gridCell(slotIndex: number): { column: number; row: number } {
  return slotIndex < 4
    ? { column: slotIndex % 2, row: Math.floor(slotIndex / 2) }
    : { column: Math.floor(slotIndex / 2), row: slotIndex % 2 };
}

/** `order` counts seats clockwise from the viewer, who is 0. */
export function slotPlace(
  layout: Layout, order: number, seatCount: number, slotIndex: number, slotCount: number,
): Place {
  if (order === 0) {
    const pitch = Math.min(layout.mine.pitch, layout.mine.maxWidth / slotCount);
    const scale = Math.min(layout.mine.scale, (pitch - 6) / CARD.width);
    return { x: (slotIndex - (slotCount - 1) / 2) * pitch, y: layout.mine.y, z: 26, turn: 0, scale, tilt: -22 };
  }
  const centre = layout.opponents[seatCount - 1]![order - 1]!;
  const { column, row } = centre.isRow ? { column: slotIndex, row: 0.5 } : gridCell(slotIndex);
  const columns = centre.isRow ? slotCount : Math.max(2, Math.ceil(slotCount / 2));
  const scale = centre.scale ?? layout.seatScale;
  return {
    x: centre.x + (column - (columns - 1) / 2) * (CARD.width * scale + GAP),
    y: centre.y + (row - 0.5) * (CARD.height * scale + GAP),
    z: 2, turn: 0, scale, tilt: 0,
  };
}

/** Where a player's drawn card waits, in front of them. */
export function drawnPlace(layout: Layout, order: number, seatCount: number): Place {
  if (order === 0) return layout.myDrawn;
  const { x, y } = layout.opponents[seatCount - 1]![order - 1]!;
  return { x: x * 0.58, y: y * 0.52 - 4, z: 40, turn: 0, scale: layout.seatScale, tilt: 0 };
}

/** The table's edge beyond a seat, where that player's arm comes from. */
export function armOrigin(layout: Layout, order: number, seatCount: number): Point {
  if (order === 0) return { x: 60, y: layout.felt.height };
  const { x, y } = layout.opponents[seatCount - 1]![order - 1]!;
  const reach = Math.max(layout.felt.width, layout.felt.height) * 0.75 / Math.hypot(x, y);
  return { x: x * reach, y: y * reach };
}

/**
 * The turn, in degrees, that points an arm from its origin at a point. An arm drawn unturned points up.
 * Measured from the way to the middle of the table, so that it never jumps by a whole turn part-way through a reach.
 */
export function armTurn(origin: Point, at: Point): number {
  const middle = Math.atan2(-origin.x, origin.y);
  const aside = Math.atan2(at.x - origin.x, origin.y - at.y) - middle;
  return (middle + Math.atan2(Math.sin(aside), Math.cos(aside))) * 180 / Math.PI;
}

/** Where a point on the tilted table appears on the flat stage. Matches the CSS perspective. */
export function project(layout: Layout, point: Point & { z?: number }): Point & { scale: number } {
  const angle = layout.tilt * Math.PI / 180;
  const z = point.z ?? 0;
  const depth = point.y * Math.sin(angle) + z * Math.cos(angle);
  const scale = layout.perspective / (layout.perspective - depth);
  return {
    x: layout.width / 2 + point.x * scale,
    y: layout.centreY + (point.y * Math.cos(angle) - z * Math.sin(angle)) * scale,
    scale,
  };
}
