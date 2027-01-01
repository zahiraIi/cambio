import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { type Layout, project, SHORT, TALL, WIDE } from '../src/game/layout.ts';
import { applyPose, type Frame, mixPose, seatPose, shotPose } from '../src/room/camera.ts';

/** Where the 3D camera shows a point on the table, in pixels from the top left. `y` runs towards the viewer, as in CSS. */
function seen(frame: Frame, camera: PerspectiveCamera, { x, y, z }: { x: number; y: number; z: number }) {
  const at = new Vector3(x, -y, z).project(camera);
  return { x: (at.x + 1) / 2 * frame.width, y: (1 - at.y) / 2 * frame.height };
}

const SCREENS = [{ width: 1440, height: 900, x: 720, y: 420, zoom: 1.02 }, { width: 390, height: 844, x: 195, y: 350, zoom: 0.61 }];
const POINTS = [[0, 0, 0], [-410, 0, 2], [0, 245, 26], [215, 45, 70], [420, -205, 0]].map(([x, y, z]) => ({ x: x!, y: y!, z: z! }));

describe.each<[string, Layout]>([['wide', WIDE], ['tall', TALL], ['short', SHORT]])('camera over the %s table', (_name, layout) => {
  it.each(SCREENS)('sees the table exactly as the cards do at $width by $height', (screen) => {
    const frame = { ...screen, layout };
    const camera = new PerspectiveCamera();
    applyPose(camera, seatPose(frame));
    for (const point of POINTS) {
      const flat = project(layout, point);
      const at = seen(frame, camera, point);
      expect(at.x).toBeCloseTo(screen.x + (flat.x - layout.width / 2) * screen.zoom, 2);
      expect(at.y).toBeCloseTo(screen.y + (flat.y - layout.centreY) * screen.zoom, 2);
    }
  });
});

describe('moving the camera', () => {
  const from = shotPose(new Vector3(0, -900, 300), new Vector3(0, 0, 100), 35, 1.6);
  const to = seatPose({ ...SCREENS[0]!, layout: WIDE });

  it('looks at its target with the horizon level', () => {
    const camera = new PerspectiveCamera();
    applyPose(camera, from);
    const target = new Vector3(0, 0, 100).project(camera);
    expect(target.x).toBeCloseTo(0, 5);
    expect(target.y).toBeCloseTo(0, 5);
    expect(new Vector3(100, 0, 100).project(camera).y).toBeCloseTo(0, 5);
  });

  it('starts and ends exactly on the two views', () => {
    for (const [t, pose] of [[0, from], [1, to]] as const) {
      const mixed = mixPose(from, to, t);
      expect(mixed.position.distanceTo(pose.position)).toBeLessThan(1e-6);
      expect(mixed.quaternion.angleTo(pose.quaternion)).toBeLessThan(1e-6);
      mixed.edges.forEach((edge, i) => expect(edge).toBeCloseTo(pose.edges[i]!, 8));
    }
  });
});
