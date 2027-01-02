import {
  AdditiveBlending, BackSide, BoxGeometry, BufferAttribute, type BufferGeometry, Color, CylinderGeometry, DoubleSide, Group, LatheGeometry, Mesh,
  MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, Scene, Shape, ShapeGeometry, SphereGeometry, SplineCurve, Sprite, SpriteMaterial, TorusGeometry, Vector2, Vector3,
} from 'three';
import { CARD, type Layout } from '../game/layout.ts';
import { loft } from './solids.ts';
import { glow, grain } from './textures.ts';

export const LAMP_HEIGHT = 640;
/** How far the rim reaches past the felt. */
const RIM = 38;

function roundedShape(width: number, height: number, radius: number): Shape {
  const [x, y] = [width / 2, height / 2];
  return new Shape()
    .moveTo(-x + radius, -y).lineTo(x - radius, -y).absarc(x - radius, -y + radius, radius, -Math.PI / 2, 0, false)
    .lineTo(x, y - radius).absarc(x - radius, y - radius, radius, 0, Math.PI / 2, false)
    .lineTo(-x + radius, y).absarc(-x + radius, y - radius, radius, Math.PI / 2, Math.PI, false)
    .lineTo(-x, -y + radius).absarc(-x + radius, -y + radius, radius, Math.PI, Math.PI * 1.5, false);
}

/** Runs a cross-section, given as [distance outwards, height], round the edge of the felt. */
function edging({ width, height, radius }: Layout['felt'], section: [number, number][]): BufferGeometry {
  return loft(section.map(([out, z]) => {
    const ring: Vector3[] = [];
    for (let corner = 0; corner < 4; corner++) {
      const [sx, sy] = [[1, 1], [-1, 1], [-1, -1], [1, -1]][corner]!;
      for (let i = 0; i <= 28; i++) {
        const angle = (corner + i / 28) * Math.PI / 2;
        ring.push(new Vector3(
          sx! * (width / 2 - radius) + Math.cos(angle) * (radius + out), sy! * (height / 2 - radius) + Math.sin(angle) * (radius + out), z,
        ));
      }
    }
    return ring;
  }));
}

export function makeTable({ felt }: Layout, [middle, inner]: readonly string[]): Group {
  const table = new Group();
  const cloth = new Mesh(new ShapeGeometry(roundedShape(felt.width, felt.height, felt.radius), 32), new MeshStandardMaterial({
    color: new Color(inner).multiplyScalar(0.62).lerp(new Color(middle), 0.12), roughness: 0.96, bumpMap: grain(256, 0, 0.011), bumpScale: 1.1, envMapIntensity: 0.1,
  }));
  const leather = new MeshStandardMaterial({ color: '#2a1710', roughness: 0.42, bumpMap: grain(256, 1.4, 1), bumpScale: 1.3, envMapIntensity: 0.55, side: DoubleSide });
  leather.bumpMap!.repeat.set(70, 1.5);
  const rim = new Mesh(edging(felt, [[0, -4], [0, 5], [3, 12], [10, 17], [19, 18], [28, 15], [35, 7], [RIM, -6], [36, -24], [26, -34], [-20, -40]]), leather);
  const inlay = new Mesh(
    edging(felt, [[-5, 0], [-5, 2.5], [0, 4], [1, 0]]), new MeshStandardMaterial({ color: '#b9bec4', metalness: 1, roughness: 0.28, side: DoubleSide }),
  );
  const line = new Mesh(
    edging(felt, [[-28, 0.4], [-26.4, 0.4]]), new MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.1, side: DoubleSide, depthWrite: false }),
  );
  const foot = new Mesh(new CylinderGeometry(70, 80, 430, 40), new MeshStandardMaterial({ color: '#0d0a09', roughness: 0.6 }));
  foot.rotation.x = Math.PI / 2;
  foot.position.z = -250;
  for (const part of [cloth, rim]) Object.assign(part, { receiveShadow: true, castShadow: true });
  table.add(cloth, rim, inlay, line, foot);
  return table;
}

/** The hanging lamp on phones, where little more than its glow is in view. */
export function makeLamp(): Group {
  const lamp = new Group();
  const shell = [[20, 92], [34, 90], [44, 70], [120, 26], [176, 0]].map(([x, y]) => new Vector2(x, y));
  const outside = new Mesh(new LatheGeometry(shell, 64), new MeshStandardMaterial({ color: '#0e1312', roughness: 0.35, metalness: 0.6, side: BackSide }));
  const inside = new Mesh(new LatheGeometry(shell, 64), new MeshBasicMaterial({ color: new Color('#ffb257').multiplyScalar(0.8) }));
  inside.scale.setScalar(0.985);
  const bulb = new Mesh(new SphereGeometry(26, 24, 16), new MeshBasicMaterial({ color: new Color('#ffedc8').multiplyScalar(4) }));
  bulb.position.y = 16;
  const cord = new Mesh(new CylinderGeometry(2.5, 2.5, 1600, 8), new MeshBasicMaterial({ color: '#040505' }));
  cord.position.y = 880;
  const halo = new Sprite(new SpriteMaterial({
    map: glow([[0, '#ffe3b0ff'], [0.08, '#ffd08ac0'], [0.25, '#ffb45a38'], [1, '#ffb45a00']]), blending: AdditiveBlending, depthWrite: false, transparent: true,
  }));
  halo.scale.setScalar(620);
  halo.position.y = 4;
  lamp.add(outside, inside, bulb, cord, halo);
  lamp.rotation.x = Math.PI / 2;
  lamp.position.z = LAMP_HEIGHT;
  return lamp;
}

/** The hanging lamp on larger screens: a spun metal dome, dark outside and brass within, over a glass globe. */
export function makePendant(): Group {
  const pendant = new Group();
  const curve = new SplineCurve([[188, 0], [184, 20], [168, 50], [136, 80], [92, 102], [48, 114], [24, 118]].map(([x, y]) => new Vector2(x, y)));
  const shade = curve.getSpacedPoints(56);
  const brass = new MeshStandardMaterial({ color: '#b98a4a', metalness: 1, roughness: 0.28 });
  const outside = new Mesh(new LatheGeometry(shade, 128), new MeshStandardMaterial({ color: '#1b2221', metalness: 0.85, roughness: 0.38 }));

  // The light inside is painted on: strongest by the globe, and gone to a deep amber at the lip.
  const lining = new LatheGeometry(shade.map(({ x, y }) => new Vector2(x - 2.5, y - 2)), 128);
  const at = lining.getAttribute('position');
  const colours = new Float32Array(at.count * 3);
  const [deep, warm] = [new Color('#3a1c08'), new Color('#ffb765')];
  const colour = new Color();
  for (let i = 0; i < at.count; i++) {
    const [out, up] = [Math.hypot(at.getX(i), at.getZ(i)), at.getY(i)];
    const near = 1 / (1 + (Math.hypot(out, up - 34) / 92) ** 3.2);
    const spun = 1 + 0.07 * Math.sin(i % shade.length * 2.4);
    colour.lerpColors(deep, warm, near).multiplyScalar(spun * (0.55 + near * 0.75)).toArray(colours, i * 3);
  }
  lining.setAttribute('color', new BufferAttribute(colours, 3));
  const inside = new Mesh(lining, new MeshBasicMaterial({ vertexColors: true, side: BackSide }));

  const lip = new Mesh(new TorusGeometry(187, 2.6, 16, 160), brass);
  lip.rotation.x = Math.PI / 2;
  const turned = [[25, 114], [27, 118], [27, 126], [22, 129], [19, 133], [19, 156], [15, 162], [7, 166], [5, 178], [0, 179]];
  const cap = new Mesh(new LatheGeometry(turned.map(([x, y]) => new Vector2(x, y)), 64), brass);
  const socket = new Mesh(new CylinderGeometry(13, 17, 46, 40), brass);
  socket.position.y = 84;
  const cord = new Mesh(new CylinderGeometry(1.8, 1.8, 1600, 12), new MeshBasicMaterial({ color: '#040505' }));
  cord.position.y = 975;

  const soft = (size: number, stops: [number, string][]) => {
    const light = new Sprite(new SpriteMaterial({ map: glow(stops), blending: AdditiveBlending, depthWrite: false, transparent: true }));
    light.scale.setScalar(size);
    light.position.y = 38;
    return light;
  };
  // A frosted globe: white at the heart and amber towards the edge, whichever side it is seen from.
  const globe = new Mesh(new SphereGeometry(29, 48, 32), new MeshBasicMaterial({ color: '#e08c3c', depthWrite: false }));
  globe.position.y = 38;
  const heart = soft(60, [[0, '#fffdf4ff'], [0.45, '#ffeec8f0'], [0.8, '#ffc98070'], [1, '#ffb45a00']]);
  pendant.add(outside, inside, lip, cap, socket, cord, globe, heart, soft(460, [[0, '#ffc98a70'], [0.14, '#ffb56a38'], [0.4, '#ff9f4a12'], [1, '#ff9f4a00']]));
  pendant.rotation.x = Math.PI / 2;
  pendant.position.z = LAMP_HEIGHT;
  return pendant;
}

/** A dim wall and floor. Their glow is what everything else stands out against. */
export function makeWalls(): Group {
  const walls = new Group();
  const wall = new Mesh(new PlaneGeometry(7600, 3300), new MeshBasicMaterial({
    map: glow([[0, '#62736f'], [0.2, '#414f4c'], [0.42, '#1f2827'], [0.72, '#0a0d0d'], [1, '#050707']]), fog: false,
  }));
  wall.rotation.x = Math.PI / 2;
  wall.position.set(0, 1900, 640);
  const floor = new Mesh(new PlaneGeometry(4800, 4800), new MeshBasicMaterial({
    map: glow([[0, '#34403d'], [0.3, '#1d2523'], [0.6, '#0b0f0f'], [1, '#050707']]), fog: false,
  }));
  floor.position.z = -460;
  walls.add(wall, floor);
  return walls;
}

/** What shiny things reflect: two long strips of light in a dark room. */
export function makeReflections(): Scene {
  const scene = new Scene();
  const strip = (size: [number, number, number], at: [number, number, number], colour: string, strength: number) => {
    const light = new Mesh(new BoxGeometry(...size), new MeshBasicMaterial({ color: new Color(colour).multiplyScalar(strength) }));
    light.position.set(...at);
    scene.add(light);
  };
  scene.add(new Mesh(new BoxGeometry(20, 20, 20), new MeshBasicMaterial({ color: '#59615f', side: BackSide })));
  strip([5, 1.4, 0.1], [0, 3, 7], '#ffe9c8', 3.2);
  strip([1, 9, 0.1], [-6, 2, 5], '#dbe8ea', 2.4);
  strip([1, 9, 0.1], [6, 5, 4], '#e8eff0', 2.4);
  strip([9, 0.1, 3], [0, 9, 2], '#c3d3d3', 1.8);
  return scene;
}

export const cardShape = (): Shape => roundedShape(CARD.width, CARD.height, 9);
