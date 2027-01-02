/*
 * Models the bots' portraits. They are photographed once and kept in `public/bots`, one for each seat, so the game never runs this.
 * Seats take the same colours as `seatColour` in `src/game/scene.ts`.
 */
import {
  ACESFilmicToneMapping, BackSide, BoxGeometry, CapsuleGeometry, Color, CylinderGeometry, Group, type Material, Mesh, MeshBasicMaterial, MeshPhysicalMaterial,
  MeshStandardMaterial, PerspectiveCamera, PlaneGeometry, PMREMGenerator, PointLight, Scene, SphereGeometry, SpotLight, TorusGeometry, WebGLRenderer,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { glow } from '../src/room/textures.ts';

const COLOURS = ['#f2b441', '#5b8def', '#e2604f', '#46b38a', '#a879e6', '#e58a3c'];

function robot(kind: number, colour: string): Group {
  const head = new Group();
  const shell = new MeshPhysicalMaterial({ color: new Color(colour).multiplyScalar(0.95), roughness: 0.34, metalness: 0.25, clearcoat: 1, clearcoatRoughness: 0.12 });
  const silver = new MeshStandardMaterial({ color: '#cfd5da', metalness: 1, roughness: 0.22 });
  const dark = new MeshStandardMaterial({ color: '#15181a', metalness: 0.7, roughness: 0.4 });
  const glass = new MeshPhysicalMaterial({ color: '#030405', roughness: 0.08, metalness: 0.2, clearcoat: 1 });
  const light = new MeshBasicMaterial({ color: new Color('#fff1d0').multiplyScalar(2.4) });
  const add = (geometry: Mesh['geometry'], material: Material, at: [number, number, number], turn: [number, number, number] = [0, 0, 0], size: [number, number, number] = [1, 1, 1]) => {
    const mesh = new Mesh(geometry, material);
    mesh.position.set(...at);
    mesh.rotation.set(...turn);
    mesh.scale.set(...size);
    Object.assign(mesh, { castShadow: material !== light, receiveShadow: true });
    head.add(mesh);
  };
  const box = (w: number, h: number, d: number, r: number) => new RoundedBoxGeometry(w, h, d, 8, r);
  const ears = (x: number, r = 0.27) => {
    for (const side of [-1, 1]) {
      add(new CylinderGeometry(r, r, 0.2, 40), silver, [side * x, 0, 0], [0, 0, Math.PI / 2]);
      add(new CylinderGeometry(r * 0.62, r * 0.62, 0.26, 40), dark, [side * x, 0, 0], [0, 0, Math.PI / 2]);
    }
  };
  const eyes = (shape: Mesh['geometry'], x: number, y: number, z: number, turn = 0) => {
    for (const side of [-1, 1]) add(shape, light, [side * x, y, z], [0, 0, side * turn]);
  };
  switch (kind) {
    case 0: // A round helmet with a wide visor.
      add(new SphereGeometry(1, 64, 48), shell, [0, 0, 0], [0, 0, 0], [1, 0.98, 0.98]);
      add(box(1.5, 0.78, 0.9, 0.36), silver, [0, 0.04, 0.68]);
      add(box(1.38, 0.66, 0.9, 0.31), glass, [0, 0.04, 0.73]);
      eyes(new CapsuleGeometry(0.09, 0.15, 8, 20), 0.31, 0.04, 1.16);
      ears(1);
      break;
    case 1: // A square head, with a grille for a mouth.
      add(box(1.72, 1.6, 1.5, 0.34), shell, [0, 0, 0]);
      add(box(1.34, 0.58, 0.2, 0.1), glass, [0, 0.22, 0.72]);
      eyes(new TorusGeometry(0.135, 0.04, 16, 40), 0.33, 0.22, 0.84);
      for (let i = -3; i <= 3; i++) add(box(0.065, 0.24, 0.08, 0.03), silver, [i * 0.135, -0.42, 0.75]);
      ears(0.92, 0.3);
      add(new CylinderGeometry(0.035, 0.035, 0.5, 16), silver, [0.5, 1, 0]);
      add(new SphereGeometry(0.1, 24, 16), light, [0.5, 1.27, 0]);
      break;
    case 2: // One large eye.
      add(new SphereGeometry(1, 64, 48), shell, [0, 0, 0], [0, 0, 0], [0.98, 1.04, 0.96]);
      add(new TorusGeometry(0.5, 0.09, 24, 64), silver, [0, 0.08, 0.84]);
      add(new SphereGeometry(0.49, 48, 32), glass, [0, 0.08, 0.72], [0, 0, 0], [1, 1, 0.62]);
      add(new TorusGeometry(0.2, 0.045, 16, 48), light, [0, 0.08, 1.02]);
      add(new SphereGeometry(0.06, 20, 16), light, [0, 0.08, 1.03]);
      ears(0.97);
      break;
    case 3: // Tall, with narrowed eyes.
      add(new CapsuleGeometry(0.8, 0.55, 24, 64), shell, [0, 0, 0]);
      add(box(1.2, 0.95, 0.7, 0.26), glass, [0, 0.1, 0.62]);
      eyes(new CapsuleGeometry(0.055, 0.24, 8, 20), 0.27, 0.16, 0.97, 1.5);
      add(box(0.34, 0.05, 0.05, 0.02), light, [0, -0.17, 0.96]);
      ears(0.84, 0.24);
      add(new TorusGeometry(0.85, 0.055, 16, 64, Math.PI), silver, [0, 0, 0]);
      break;
    case 4: // Smiling, under a dome.
      add(box(1.84, 1.3, 1.5, 0.52), shell, [0, -0.12, 0]);
      add(box(1.5, 0.86, 0.3, 0.3), glass, [0, -0.1, 0.68]);
      eyes(new TorusGeometry(0.14, 0.042, 12, 32, Math.PI), 0.34, -0.1, 0.85);
      add(new SphereGeometry(0.5, 40, 24, 0, Math.PI * 2, 0, Math.PI / 2), silver, [0, 0.48, 0]);
      add(new SphereGeometry(0.13, 24, 16), light, [0, 1.02, 0]);
      ears(0.96, 0.25);
      break;
    default: // Goggles and a riveted jaw.
      add(new SphereGeometry(1, 64, 48), shell, [0, 0.06, 0], [0, 0, 0], [0.96, 0.98, 0.94]);
      add(box(1.22, 0.6, 1.3, 0.24), silver, [0, -0.58, 0.14]);
      for (let i = -2; i <= 2; i++) add(box(0.07, 0.3, 0.08, 0.03), dark, [i * 0.2, -0.6, 0.79]);
      for (const side of [-1, 1]) {
        add(new CylinderGeometry(0.35, 0.37, 0.3, 48), silver, [side * 0.37, 0.14, 0.82], [Math.PI / 2, 0, 0]);
        add(new CylinderGeometry(0.28, 0.28, 0.32, 48), glass, [side * 0.37, 0.14, 0.83], [Math.PI / 2, 0, 0]);
      }
      eyes(new SphereGeometry(0.1, 24, 16), 0.37, 0.14, 0.97);
      add(new TorusGeometry(0.97, 0.07, 16, 64), dark, [0, 0.14, 0], [Math.PI / 2, 0, 0]);
  }
  add(new CylinderGeometry(0.42, 0.5, 0.7, 40), dark, [0, -1.25, -0.1]);
  add(new CylinderGeometry(0.95, 1.35, 0.5, 48), shell, [0, -1.75, -0.1]);
  add(new TorusGeometry(0.6, 0.08, 16, 48), silver, [0, -1.48, -0.1], [Math.PI / 2, 0, 0]);
  return head;
}

/** Draws one bot into a square canvas. */
export function photograph(canvas: HTMLCanvasElement, kind: number): void {
  const colour = COLOURS[kind]!;
  const renderer = new WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  const studio = new Scene();
  studio.add(new Mesh(new BoxGeometry(20, 20, 20), new MeshBasicMaterial({ color: '#1a2120', side: BackSide })));
  for (const [x, y, z, w, h, strength] of [[-6, 4, 5, 3, 7, 5], [6, 2, 2, 1.2, 9, 4], [0, 9, 1, 8, 0.2, 5]] as const) {
    const panel = new Mesh(new BoxGeometry(w, h, 0.2), new MeshBasicMaterial({ color: new Color('#fff4e2').multiplyScalar(strength) }));
    panel.position.set(x, y, z);
    panel.lookAt(0, 0, 0);
    studio.add(panel);
  }
  const scene = new Scene();
  scene.environment = new PMREMGenerator(renderer).fromScene(studio, 0.03).texture;
  const wall = new Mesh(new PlaneGeometry(13, 13), new MeshBasicMaterial({
    map: glow([[0, `#${new Color(colour).multiplyScalar(0.8).lerp(new Color('#6f8480'), 0.3).getHexString()}`], [0.6, '#26312f'], [1, '#0b0f0f']]),
  }));
  wall.position.set(0, 0.4, -4);
  const key = new SpotLight('#ffe0b0', 70, 0, 0.6, 0.8);
  key.position.set(-2.6, 4.6, 4.4);
  key.castShadow = true;
  key.shadow.mapSize.setScalar(2048);
  key.shadow.normalBias = 0.03;
  const edge = new PointLight(colour, 60);
  edge.position.set(3.2, 1.4, -2.4);
  scene.add(wall, key, edge, robot(kind, colour));
  scene.children.at(-1)!.rotation.set(0.04, [-0.36, 0.34, -0.26, 0.36, -0.34, 0.3][kind]!, [0.05, 0, -0.04, 0.03, 0.05, -0.05][kind]!);
  const camera = new PerspectiveCamera(21, 1, 0.1, 60);
  camera.position.set(0, 0.15, 6.9);
  camera.lookAt(0, 0.02, 0);
  renderer.setSize(canvas.width, canvas.height, false);
  renderer.render(scene, camera);
}
