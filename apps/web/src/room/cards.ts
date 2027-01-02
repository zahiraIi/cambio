import type { CardFace } from '@cambio/engine';
import {
  ExtrudeGeometry, Group, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, type Shape, ShapeGeometry, Vector3,
} from 'three';
import { CARD, type Layout, slotPlace } from '../game/layout.ts';
import type { Print } from './textures.ts';

/** What the cards in the menu are doing. */
export type Trick = 'spiral' | 'hands' | 'ribbon' | 'code' | 'deck';
/** `others` is how many opponents have hands. `typed` is how many letters of a table code are in. */
export interface Staging { layout: Layout; others: number; typed: number }

export const FACES: CardFace[] = [
  { rank: 'A', suit: 'S' }, { rank: 'K', suit: 'H' }, { rank: '7', suit: 'C' }, { rank: 'Q', suit: 'D' }, { rank: 'J', suit: 'S' }, { rank: '2', suit: 'H' },
];
/** As many of each face as the next. */
const COUNT = 7 * FACES.length;
/** The rest stay in the deck. */
const IN_TRICK = 30;
const IN_SPIRAL = 22;
const MOVE_MS = 850;
const STAGGER_MS = 16;

interface Pose { at: Vector3; turn: Quaternion; size: number }
const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);
const turned = (axis: Vector3, degrees: number) => new Quaternion().setFromAxisAngle(axis, degrees * Math.PI / 180);
const OVER = turned(Y, 180);
const smooth = (from: number, to: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
const settle = (t: number) => 1 - (1 - t) ** 3;

/** The gold cards in the menu. The ones in play are drawn by `Scene` instead. */
export class Cards {
  readonly group = new Group();
  private readonly body: InstancedMesh;
  private readonly back: InstancedMesh;
  private readonly fronts: InstancedMesh[] = [];
  private readonly from: Pose[] = [];
  private readonly now: Pose[] = [];
  private trick: Trick = 'deck';
  private changedMs = -1e9;

  constructor(private readonly shape: Shape) {
    const solid = new ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false, curveSegments: 6 }).translate(0, 0, -0.5);
    this.body = new InstancedMesh(solid, new MeshStandardMaterial({ color: '#c99a42', metalness: 0.9, roughness: 0.3 }), COUNT);
    this.back = new InstancedMesh(this.face().rotateY(Math.PI), printed(), COUNT);
    this.add(this.body, this.back);
    for (let i = 0; i < COUNT; i++) {
      this.from.push({ at: new Vector3(), turn: new Quaternion(), size: 1 });
      this.now.push({ at: new Vector3(), turn: new Quaternion(), size: 1 });
    }
  }

  addFront(print: Print): void {
    const front = new InstancedMesh(this.face(), printed(print), COUNT / FACES.length);
    this.fronts.push(front);
    this.add(front);
  }

  setBack({ colour, finish }: Print): void {
    const material = this.back.material as MeshStandardMaterial;
    material.map?.dispose();
    material.roughnessMap?.dispose();
    Object.assign(material, { map: colour, roughnessMap: finish, metalnessMap: finish });
    // Close under the lamp, deep colours would wash out.
    material.color.setScalar(0.85);
    material.needsUpdate = true;
  }

  /** Sends every card from wherever it is to its place in another trick. */
  play(trick: Trick, now: number): void {
    this.trick = trick;
    this.changedMs = now;
    this.now.forEach((pose, i) => {
      const from = this.from[i]!;
      from.at.copy(pose.at);
      from.turn.copy(pose.turn);
      from.size = pose.size;
    });
  }

  /** Places the cards for this moment, and returns whether any are still on their way. */
  update(staging: Staging, now: number, isStill: boolean): boolean {
    const seconds = isStill ? 0 : now / 1000;
    const matrix = new Matrix4();
    const size = new Vector3();
    for (let i = 0; i < COUNT; i++) {
      const goal = this.goal(i, staging, seconds);
      const pose = this.now[i]!;
      const t = isStill ? 1 : Math.min(1, Math.max(0, (now - this.changedMs - i * STAGGER_MS) / MOVE_MS));
      const eased = settle(t);
      const from = this.from[i]!;
      pose.at.lerpVectors(from.at, goal.at, eased);
      pose.at.z += Math.sin(Math.PI * eased) * Math.min(120, from.at.distanceTo(goal.at) * 0.35);
      pose.turn.slerpQuaternions(from.turn, goal.turn, eased);
      pose.size = from.size + (goal.size - from.size) * eased;
      matrix.compose(pose.at, pose.turn, size.setScalar(Math.max(0.001, pose.size)));
      this.body.setMatrixAt(i, matrix);
      this.back.setMatrixAt(i, matrix);
      this.fronts[i % FACES.length]!.setMatrixAt(Math.floor(i / FACES.length), matrix);
    }
    for (const mesh of [this.body, this.back, ...this.fronts]) mesh.instanceMatrix.needsUpdate = true;
    return !isStill && now - this.changedMs < MOVE_MS + COUNT * STAGGER_MS;
  }

  private goal(i: number, { layout, others, typed }: Staging, seconds: number): Pose {
    // Upright screens have a narrower table, and less room beside it.
    const wide = Math.max(0.6, layout.felt.width / 1120);
    if (i < IN_TRICK) {
      switch (this.trick) {
        case 'spiral': {
          if (i >= IN_SPIRAL) break;
          const up = (i / IN_SPIRAL + seconds * 0.014) % 1;
          const angle = up * Math.PI * 4.3 + seconds * 0.16;
          const reach = (80 + 225 * Math.sin(Math.PI * Math.min(1, up * 1.06)) ** 0.8) * Math.max(0.78, wide);
          const out = new Vector3(Math.cos(angle), Math.sin(angle), 0.24).normalize();
          const side = new Vector3().crossVectors(Z, out).normalize();
          const turn = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(side, new Vector3().crossVectors(out, side), out));
          turn.multiply(turned(Z, -14 + Math.sin(seconds * 0.7 + i) * 5));
          if (i % 2) turn.multiply(OVER);
          return {
            at: new Vector3(layout.deck.x * (1 - smooth(0, 0.2, up)) + Math.cos(angle) * reach, Math.sin(angle) * reach, 40 + up * 560),
            turn, size: 1.28 * smooth(0, 0.1, up) * (1 - smooth(0.86, 1, up)),
          };
        }
        case 'ribbon': {
          const along = i / (IN_TRICK - 1) * 2 - 1;
          const wave = Math.exp(-(((along - Math.sin(seconds * 0.55) * 1.15) / 0.2) ** 2));
          return {
            at: new Vector3(along * 345 * wide, -60 - 90 * along ** 2, 6 + i * 0.9 + wave * 34),
            turn: turned(Z, -along * 24).multiply(turned(Y, 9 + wave * 26)), size: 1.35 * Math.max(0.78, wide),
          };
        }
        case 'code': {
          if (i >= 6) break;
          const isIn = i < typed;
          return {
            at: new Vector3((i - 2.5) * 128 * (wide < 1 ? 0.55 : 1), -120, 205 + Math.sin(seconds * 1.1 + i * 0.7) * 7 + (isIn ? 18 : 0)),
            turn: turned(X, 76).multiply(turned(Y, (isIn ? 0 : 180) + Math.sin(seconds * 0.8 + i * 0.9) * 7)), size: wide < 1 ? 0.74 : 1.34,
          };
        }
        case 'hands': {
          const order = i % (others + 1);
          const slot = Math.floor(i / (others + 1));
          if (slot >= 4) break;
          const { x, y, z, scale, tilt } = slotPlace(layout, order, others + 1, slot, 4);
          return { at: new Vector3(x, -y, z), turn: turned(X, -tilt).multiply(OVER), size: scale };
        }
        case 'deck':
          break;
      }
    }
    return {
      at: new Vector3(layout.deck.x, -layout.deck.y, 1.5 + (COUNT - i) * 0.7), turn: turned(Z, Math.sin(i * 2.4) * 1.3).multiply(OVER), size: 1,
    };
  }

  private face(): ShapeGeometry {
    const face = new ShapeGeometry(this.shape, 6);
    const { position, uv } = face.attributes;
    for (let i = 0; i < position!.count; i++) uv!.setXY(i, position!.getX(i) / CARD.width + 0.5, position!.getY(i) / CARD.height + 0.5);
    return face.translate(0, 0, 0.56);
  }

  private add(...meshes: InstancedMesh[]): void {
    for (const mesh of meshes) {
      // They roam, so the outline worked out at the start would hide them too soon.
      Object.assign(mesh, { frustumCulled: false, receiveShadow: true, castShadow: mesh === this.body });
      this.group.add(mesh);
    }
  }
}

const printed = (print?: Print): MeshStandardMaterial => new MeshStandardMaterial({
  ...(print && { map: print.colour, roughnessMap: print.finish, metalnessMap: print.finish }), metalness: 1, roughness: 1, envMapIntensity: 1.7,
});
