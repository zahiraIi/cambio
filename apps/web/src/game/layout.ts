/** Card size on the table, before scaling. */
export const CARD = { width: 84, height: 118 } as const;

export interface Point { x: number; y: number }
/** Where a card rests. `x` and `y` lie on the table, measured from its centre. `z` is height above it. */
export interface Place extends Point { z: number; turn: number; scale: number; tilt: number }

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
  opponents: Record<number, Point[]>;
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
    5: [{ x: -425, y: 65 }, { x: -340, y: -190 }, { x: 0, y: -220 }, { x: 340, y: -190 }, { x: 425, y: 65 }],
  },
};

export const TALL: Layout = {
  width: 600, height: 860, centreY: 425, tilt: 26, perspective: 1400,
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
  const { column, row } = gridCell(slotIndex);
  const columns = Math.max(2, Math.ceil(slotCount / 2));
  const scale = layout.seatScale;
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
