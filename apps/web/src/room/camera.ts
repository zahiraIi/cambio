import { Matrix4, type PerspectiveCamera, Quaternion, Vector3 } from 'three';
import type { Layout } from '../game/layout.ts';

/*
 * The room is measured in the table's own units, one per CSS pixel before zooming, from the table's centre:
 * x to the right, y away from the viewer, z up. CSS counts y the other way.
 */

/** Where the table is drawn on the screen. */
export interface Frame {
  layout: Layout;
  width: number;
  height: number;
  /** Where the table's centre appears. */
  x: number;
  y: number;
  zoom: number;
}

/** `edges` are the left, right, top and bottom of the view, one unit in front of the camera. */
export interface Pose { position: Vector3; quaternion: Quaternion; edges: [number, number, number, number] }

const RIGHT = new Vector3(1, 0, 0);
const UP = new Vector3(0, 0, 1);
const NEAR = 20;
const FAR = 9000;

/** The view that matches the CSS perspective, so that cards on the page lie on the 3D table. */
export function seatPose({ layout, width, height, x, y, zoom }: Frame): Pose {
  const angle = layout.tilt * Math.PI / 180;
  const distance = layout.perspective;
  const reach = zoom * distance;
  return {
    position: new Vector3(0, -Math.sin(angle) * distance, Math.cos(angle) * distance),
    quaternion: new Quaternion().setFromAxisAngle(RIGHT, angle),
    edges: [-x / reach, (width - x) / reach, y / reach, (y - height) / reach],
  };
}

/** An ordinary view from one point to another. `fov` is the height of the view in degrees. */
export function shotPose(from: Vector3, to: Vector3, fov: number, aspect: number): Pose {
  const top = Math.tan(fov * Math.PI / 360);
  return {
    position: from.clone(),
    quaternion: new Quaternion().setFromRotationMatrix(new Matrix4().lookAt(from, to, UP)),
    edges: [-top * aspect, top * aspect, top, -top],
  };
}

export function mixPose(a: Pose, b: Pose, t: number): Pose {
  return {
    position: a.position.clone().lerp(b.position, t),
    quaternion: a.quaternion.clone().slerp(b.quaternion, t),
    edges: a.edges.map((edge, i) => edge + (b.edges[i]! - edge) * t) as Pose['edges'],
  };
}

export function applyPose(camera: PerspectiveCamera, { position, quaternion, edges }: Pose): void {
  camera.position.copy(position);
  camera.quaternion.copy(quaternion);
  const [left, right, top, bottom] = edges.map((edge) => edge * NEAR) as Pose['edges'];
  camera.projectionMatrix.makePerspective(left, right, top, bottom, NEAR, FAR);
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  camera.updateMatrixWorld();
}
