import {
  ACESFilmicToneMapping, AdditiveBlending, BufferAttribute, BufferGeometry, Color, Fog, Group, HemisphereLight, type Material, Mesh, PCFShadowMap, PerspectiveCamera, PMREMGenerator, PointLight, Points, PointsMaterial, Scene, SpotLight,
  Sprite, SpriteMaterial, Texture, Vector3, WebGLRenderer,
} from 'three';
import { type Layout, layoutFor } from '../game/layout.ts';
import { applyPose, type Frame, mixPose, type Pose, seatPose, shotPose } from './camera.ts';
import { Cards, FACES, type Trick } from './cards.ts';
import { cardShape, LAMP_HEIGHT, makeLamp, makePendant, makeReflections, makeTable, makeWalls } from './furniture.ts';
import { backOfCard, frontOfCard, glow, type Print, smoke } from './textures.ts';

/** Where the camera is. Every one but `seat` belongs to the menu. */
export type Shot = 'home' | 'bots' | 'friends' | 'join' | 'lobby' | 'seat';

const FLIGHT_MS = { menu: 1600, seat: 1900 };
/** Slower than this on average, and the room becomes a still picture. */
const SLOW_FRAME_MS = 45;
const SAMPLE_FRAMES = 30;
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** From, to, and height of view in degrees. Upright screens stand further back. */
const SHOTS: Record<Exclude<Shot, 'seat'>, [from: [number, number, number], to: [number, number, number], fov: number]> = {
  home: [[0, -1180, 300], [0, 0, 322], 39],
  bots: [[0, -1120, 620], [0, -10, 20], 38],
  friends: [[-330, -900, 400], [20, -30, 60], 38],
  join: [[0, -1060, 330], [0, 0, 165], 36],
  lobby: [[-330, -1130, 520], [-215, 60, 60], 42],
};
const TRICKS: Record<Shot, Trick> = { home: 'spiral', bots: 'hands', friends: 'ribbon', join: 'code', lobby: 'hands', seat: 'deck' };
const MOTES = 110;

/** The 3D room behind everything. Cards in play are not part of it: see `Scene`. */
export class Room {
  /** Called once there is something to see, and with false if the picture is lost. */
  onReady: (isReady: boolean) => void = () => {};
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera();
  // Made in `build`, a piece at a time.
  private walls!: Group;
  private lamp!: Group;
  private cards!: Cards;
  private readonly key = new SpotLight('#ffd6a0', 6, 0, 0.76, 1, 0);
  private readonly wisps: Sprite[] = [];
  private motes!: Points;
  private table = new Group();
  private layout: Layout | null = null;
  private isLookNew = true;
  private back: Promise<Print> | null = null;
  private felt: readonly string[] = [];
  /** How many opponents have cards in the menu. */
  private company = 3;
  private typed = 0;
  private frame: Frame | null = null;
  private shot: Shot | null = null;
  private from: Pose | null = null;
  private pose: Pose | null = null;
  /** 0 in the menu, 1 in the seat. */
  private seated = 0;
  private seatedFrom = 0;
  private startedMs = 0;
  private loop = 0;
  private lastMs = 0;
  private samples: number[] = [];
  private shadowsAreOld = true;
  private isBuilt = false;
  private isDead = false;

  constructor(private readonly canvas: HTMLCanvasElement, private isStill: boolean) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    const { scene } = this;
    scene.background = new Color('#050707');
    scene.fog = new Fog('#070a0a', 1500, 3600);
    this.key.castShadow = true;
    const isPhone = matchMedia('(pointer: coarse)').matches;
    this.key.shadow.mapSize.setScalar(isPhone ? 1024 : 2048);
    this.key.shadow.camera.near = 60;
    this.key.shadow.camera.far = 1700;
    this.key.shadow.bias = -0.0006;
    this.key.shadow.normalBias = 1.5;
    this.key.shadow.radius = 5;
    this.key.position.set(0, 0, LAMP_HEIGHT + 20);
    // Cool light from behind draws the edges of things. Warm light comes back up off the table.
    const behind = (x: number) => {
      const light = new SpotLight('#9fc4c4', 3.2, 0, 0.7, 1, 0);
      light.position.set(x, 1500, 900);
      light.target.position.set(0, 0, 150);
      return [light, light.target];
    };
    const bounce = new PointLight('#e0a060', 0.34, 0, 0);
    bounce.position.set(0, 0, 50);
    scene.add(this.key, this.key.target, ...behind(-1100), ...behind(1100), bounce, new HemisphereLight('#7f9a9a', '#1a120c', 0.16));

    canvas.addEventListener('webglcontextlost', this.handleLoss);
    document.addEventListener('visibilitychange', this.wake);
    addEventListener('resize', this.handleResize);
    void this.build();
  }

  /** Puts the room together a little at a time, so that the page still answers while it loads. */
  private async build(): Promise<void> {
    const { scene } = this;
    const pause = () => new Promise((resume) => { setTimeout(resume, 0); });
    await pause();
    if (this.isDead) return;
    const reflections = new PMREMGenerator(this.renderer);
    scene.environment = reflections.fromScene(makeReflections(), 0.09).texture;
    scene.environmentRotation.x = Math.PI / 2;
    reflections.dispose();

    await pause();
    if (this.isDead) return;
    this.cards = new Cards(cardShape());
    this.fit();
    this.cards.setBack(await this.back!);
    for (const face of FACES) {
      await pause();
      const print = await frontOfCard(face);
      if (this.isDead) return;
      this.cards.addFront(print);
    }
    const puff = smoke();
    const steps: (() => Group)[] = [
      () => (this.walls = makeWalls()), () => (this.lamp = Math.min(innerWidth, innerHeight) < 600 ? makeLamp() : makePendant()),
      () => {
        this.furnish(layoutFor(innerWidth, innerHeight - 150));
        return this.table;
      },
      () => {
        this.cards.update({ layout: this.layout!, others: this.company, typed: 0 }, 0, true);
        return this.cards.group;
      },
      () => {
        this.motes = makeMotes();
        return new Group().add(this.motes);
      },
      () => new Group().add(...Array.from({ length: 9 }, (_, i) => {
        const wisp = new Sprite(new SpriteMaterial({ map: puff, color: '#c9d6d2', transparent: true, opacity: 0, depthWrite: false }));
        this.wisps[i] = wisp;
        return wisp;
      })),
    ];
    const pieces: Group[] = [];
    for (const step of steps) {
      await pause();
      if (this.isDead) return;
      const piece = step();
      pieces.push(piece);
      // Shaders are made ready in the background where the browser can do that.
      await this.renderer.compileAsync(piece, this.camera, scene);
    }
    // Then each piece goes to the graphics card on its own, still unseen.
    applyPose(this.camera, this.menuPose('home', innerWidth / innerHeight, 0));
    for (const piece of pieces) {
      await pause();
      if (this.isDead) return;
      scene.add(piece);
      piece.traverse((node) => { node.frustumCulled = false; });
      this.renderer.shadowMap.needsUpdate = true;
      this.renderer.render(scene, this.camera);
      piece.traverse((node) => { node.frustumCulled = true; });
    }
    this.isBuilt = true;
    if (this.shot) this.cards.play(TRICKS[this.shot], -1e9);
    this.wake();
  }

  destroy(): void {
    this.isDead = true;
    cancelAnimationFrame(this.loop);
    this.canvas.removeEventListener('webglcontextlost', this.handleLoss);
    document.removeEventListener('visibilitychange', this.wake);
    removeEventListener('resize', this.handleResize);
    empty(this.scene);
    this.scene.environment?.dispose();
    this.renderer.dispose();
  }

  setLook(felt: readonly string[], back: string): void {
    this.felt = felt;
    this.isLookNew = true;
    const isFirst = this.back === null;
    this.back = backOfCard(back);
    if (isFirst) return;
    void this.back.then((print) => {
      if (this.isDead || !this.isBuilt) return;
      this.cards.setBack(print);
      this.wake();
    });
  }

  /** How many opponents to deal to. */
  setCompany(count: number): void {
    if (count === this.company) return;
    this.company = count;
    this.shuffle();
  }

  /** How many letters of a table code are in. A card turns over for each. */
  setTyped(count: number): void {
    if (count === this.typed) return;
    this.typed = count;
    if (this.shot === 'join') this.shuffle();
  }

  /** Sends the cards to where they now belong. */
  private shuffle(): void {
    if (this.isBuilt && this.shot) this.cards.play(TRICKS[this.shot], performance.now());
    this.wake();
  }

  setFrame(frame: Frame | null): void {
    this.frame = frame;
    this.wake();
  }

  /** The first shot is a cut. Later ones are flights. */
  go(shot: Shot): void {
    if (shot === this.shot) return;
    const isCut = this.shot === null || this.isStill;
    this.shot = shot;
    this.from = isCut ? null : this.pose;
    this.seatedFrom = this.seated;
    this.startedMs = performance.now();
    this.shuffle();
  }

  private readonly handleLoss = (event: Event): void => {
    event.preventDefault();
    cancelAnimationFrame(this.loop);
    this.isDead = true;
    this.onReady(false);
  };

  private readonly handleResize = (): void => this.wake();

  private readonly wake = (): void => {
    if (this.isDead || !this.isBuilt || this.loop || document.hidden) return;
    this.samples = [];
    this.lastMs = 0;
    this.loop = requestAnimationFrame(this.tick);
  };

  private readonly tick = (now: number): void => {
    this.loop = 0;
    if (this.isDead || !this.shot || (this.shot === 'seat' && !this.frame)) return;
    this.measure(now);
    const isMoving = this.draw(now);
    this.onReady(true);
    if ((isMoving || (this.shot !== 'seat' && !this.isStill)) && !document.hidden) this.loop = requestAnimationFrame(this.tick);
  };

  /** Gives up on movement if this device cannot keep up with it. */
  private measure(now: number): void {
    if (this.lastMs) this.samples.push(now - this.lastMs);
    this.lastMs = now;
    if (this.samples.length < SAMPLE_FRAMES) return;
    const typical = this.samples.sort((a, b) => a - b)[SAMPLE_FRAMES / 2]!;
    this.samples = [];
    if (typical > SLOW_FRAME_MS) this.isStill = true;
  }

  /** Returns whether anything is still on its way somewhere. */
  private draw(now: number): boolean {
    const [width, height] = [innerWidth, innerHeight];
    const shot = this.shot!;
    this.fit();
    const layout = (shot === 'seat' && this.frame?.layout) || layoutFor(width, height - 150);
    if (layout !== this.layout || this.isLookNew) this.furnish(layout);

    const flight = this.isStill || !this.from ? 1 : Math.min(1, (now - this.startedMs) / FLIGHT_MS[shot === 'seat' ? 'seat' : 'menu']);
    const t = ease(flight);
    const goal = shot === 'seat' ? seatPose(this.frame!) : this.menuPose(shot, width / height, now);
    this.pose = this.from ? mixPose(this.from, goal, t) : goal;
    if (flight === 1) this.from = null;
    applyPose(this.camera, this.pose);
    // The glow on the wall stays behind the table, wherever you look from.
    this.walls.rotation.z = Math.atan2(this.camera.position.x, -this.camera.position.y);

    this.seated = mix(this.seatedFrom, shot === 'seat' ? 1 : 0, t);
    this.lamp.position.z = LAMP_HEIGHT + this.seated * 1100 + (width < height ? 420 : 0);
    const isMoving = this.cards.update({ layout, others: this.company, typed: this.typed }, now, this.isStill);
    // The page draws its own deck in the same place.
    this.cards.group.visible = this.seated < 1;
    this.drift(now / 1000);
    this.float(this.isStill ? 0 : now / 1000);
    // The spiral never rests. Otherwise shadows only change when something has moved.
    const isBusy = isMoving || flight < 1;
    if (isBusy || this.shadowsAreOld || (!this.isStill && shot !== 'seat')) this.renderer.shadowMap.needsUpdate = true;
    this.shadowsAreOld = isBusy;
    this.renderer.render(this.scene, this.camera);
    return isBusy;
  }

  /** Matches the picture to the screen. Play gets a sharper one, as it is drawn only once. */
  private fit(): void {
    const ratio = Math.min(devicePixelRatio, this.shot === 'seat' ? 2 : 1.75);
    if (this.canvas.width === Math.floor(innerWidth * ratio) && this.canvas.height === Math.floor(innerHeight * ratio)) return;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(innerWidth, innerHeight, false);
  }

  private menuPose(shot: Exclude<Shot, 'seat'>, aspect: number, now: number): Pose {
    const [from, to, fov] = SHOTS[shot];
    const time = this.isStill ? 0 : now / 1000;
    const back = aspect < 1 ? 1.32 : 1;
    const at = new Vector3(...from).multiplyScalar(back).add(new Vector3(Math.sin(time * 0.17) * 70, Math.sin(time * 0.11) * 30, Math.sin(time * 0.23) * 14));
    const target = new Vector3(...to);
    // The waiting room's panel is beside the table on wide screens, and above it on upright ones.
    if (shot === 'lobby' && aspect < 1) [at.x, target.x, target.z] = [0, 0, 300];
    return shotPose(at, target, aspect < 1 ? fov * 1.18 : fov, aspect);
  }

  private drift(seconds: number): void {
    this.wisps.forEach((wisp, i) => {
      const age = (seconds * 0.035 + i / this.wisps.length) % 1;
      const around = i * 2.4 + seconds * 0.02;
      wisp.position.set(Math.cos(around) * 330, Math.sin(around) * 210 + 60, 90 + age * 460);
      wisp.scale.setScalar(380 + age * 420);
      wisp.material.rotation = i + seconds * 0.02;
      wisp.material.opacity = Math.sin(age * Math.PI) * 0.13 * (1 - this.seated);
    });
  }

  private float(seconds: number): void {
    this.motes.rotation.z = seconds * 0.02;
    this.motes.position.z = Math.sin(seconds * 0.13) * 22;
    (this.motes.material as PointsMaterial).opacity = 0.5 * (1 - this.seated);
  }

  private furnish(layout: Layout): void {
    this.layout = layout;
    this.isLookNew = false;
    this.scene.remove(this.table);
    empty(this.table);
    this.table = makeTable(layout, this.felt);
    this.scene.add(this.table);
    this.shadowsAreOld = true;
  }
}

/** Frees everything below a node from the graphics card. */
function empty(root: Group | Scene): void {
  root.traverse((node) => {
    if (!(node instanceof Mesh || node instanceof Sprite || node instanceof Points)) return;
    node.geometry.dispose();
    const material = node.material as Material;
    for (const value of Object.values(material)) if (value instanceof Texture) value.dispose();
    material.dispose();
  });
}

/** Dust in the lamplight. */
function makeMotes(): Points {
  const places = new Float32Array(MOTES * 3);
  for (let i = 0; i < MOTES; i++) {
    const [angle, away] = [i * 2.4, 60 + (i * 37 % 100) * 4.4];
    places.set([Math.cos(angle) * away, Math.sin(angle) * away, 40 + (i * 61 % 100) * 5.4], i * 3);
  }
  const dust = new BufferGeometry().setAttribute('position', new BufferAttribute(places, 3));
  return new Points(dust, new PointsMaterial({
    map: glow([[0, '#ffffffff'], [0.3, '#ffffff70'], [1, '#ffffff00']]), color: '#ffe2b0', size: 6.5, transparent: true, opacity: 0.5, blending: AdditiveBlending,
    depthWrite: false,
  }));
}
