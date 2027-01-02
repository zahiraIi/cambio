import { CanvasTexture, RepeatWrapping, SRGBColorSpace, type Texture } from 'three';
import type { CardFace } from '@cambio/engine';
import backLines from '../cards/back-lines.svg';
import back from '../cards/back.svg';
import courtBlack from '../cards/court-black.svg';
import courtLines from '../cards/court-lines.svg';
import courtRed from '../cards/court-red.svg';
import frontBlack from '../cards/front-black.svg';
import frontLines from '../cards/front-lines.svg';
import frontRed from '../cards/front-red.svg';
import { isCourt, pictureOf, signOf } from '../cards/pictures.ts';
import { isRed } from '../game/rules.ts';

type Draw = (ink: CanvasRenderingContext2D, width: number, height: number) => void;

export function paint(width: number, height: number, draw: Draw, isColour = true): CanvasTexture {
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width, height });
  draw(canvas.getContext('2d')!, width, height);
  const texture = new CanvasTexture(canvas);
  if (isColour) texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** Fine random specks, for cloth, or coarser ones, for leather. */
export function grain(size: number, blur: number, repeat: number): Texture {
  const texture = paint(size, size, (ink) => {
    const pixels = ink.createImageData(size, size);
    for (let i = 0; i < pixels.data.length; i += 4) {
      pixels.data.fill(90 + Math.random() * 130, i, i + 3);
      pixels.data[i + 3] = 255;
    }
    ink.putImageData(pixels, 0, 0);
    if (!blur) return;
    ink.filter = `blur(${blur}px) contrast(2.4)`;
    ink.drawImage(ink.canvas, 0, 0);
  }, false);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.repeat.set(repeat, repeat);
  return texture;
}

/** A soft round glow that fades to nothing. */
export const glow = (stops: [number, string][]): Texture => paint(512, 512, (ink, size) => {
  const gradient = ink.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [at, colour] of stops) gradient.addColorStop(at, colour);
  ink.fillStyle = gradient;
  ink.fillRect(0, 0, size, size);
});

/** One drifting wisp, made of many faint blobs. */
export const smoke = (): Texture => paint(256, 256, (ink) => {
  for (let i = 0; i < 46; i++) {
    const [angle, away] = [Math.random() * 7, Math.random() * 66];
    const [x, y, size] = [128 + Math.cos(angle) * away, 128 + Math.sin(angle) * away * 0.7, 18 + Math.random() * 40];
    const blob = ink.createRadialGradient(x, y, 0, x, y, size);
    blob.addColorStop(0, '#ffffff12');
    blob.addColorStop(1, '#ffffff00');
    ink.fillStyle = blob;
    ink.fillRect(0, 0, 256, 256);
  }
});

const CARD_PIXELS = [504, 708] as const;

function gold(ink: CanvasRenderingContext2D, width: number, height: number): void {
  ink.fillStyle = '#dcae50';
  ink.fillRect(0, 0, width, height);
  // Brushed across, like rolled metal.
  for (let y = 0; y < height; y += 1) {
    ink.fillStyle = Math.random() > 0.5 ? '#fff0c01c' : '#7a521414';
    ink.fillRect(0, y, width, 1);
  }
}

/** A card's picture, and where it is bare metal. Enamel does not shine, so it stays readable when the gold flares. */
export interface Print { colour: Texture; finish: Texture }

const print = (enamel: HTMLCanvasElement): Print => ({
  colour: paint(...CARD_PIXELS, (canvas, width, height) => {
    gold(canvas, width, height);
    canvas.drawImage(enamel, 0, 0);
  }),
  // Green is roughness and blue is metal.
  finish: paint(...CARD_PIXELS, (canvas, width, height) => {
    canvas.fillStyle = '#00b400';
    canvas.fillRect(0, 0, width, height);
    const metal = sheet();
    metal.drawImage(enamel, 0, 0);
    metal.globalCompositeOperation = 'source-out';
    metal.fillStyle = '#0048ff';
    metal.fillRect(0, 0, width, height);
    canvas.drawImage(metal.canvas, 0, 0);
  }, false),
});

function sheet(): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = CARD_PIXELS;
  return canvas.getContext('2d')!;
}

/** Loads a picture to fill a given size. Some browsers will not draw an SVG without a size of its own. */
async function load(address: string, width: number, height = width): Promise<HTMLImageElement> {
  const source = await (await fetch(address)).text();
  const url = URL.createObjectURL(new Blob([source.replace('<svg ', `<svg width="${width}" height="${height}" `)], { type: 'image/svg+xml' }));
  const picture = new Image();
  picture.src = url;
  await picture.decode();
  URL.revokeObjectURL(url);
  return picture;
}

/** A colour with a picture over it, cut to the lines of a stencil. */
async function enamel(colour: string, over: string, stencil: string): Promise<CanvasRenderingContext2D> {
  const [top, lines] = await Promise.all([load(over, ...CARD_PIXELS), load(stencil, ...CARD_PIXELS)]);
  const ink = sheet();
  ink.drawImage(lines, 0, 0);
  ink.globalCompositeOperation = 'source-in';
  ink.fillStyle = colour;
  ink.fillRect(0, 0, ...CARD_PIXELS);
  ink.globalCompositeOperation = 'source-atop';
  ink.drawImage(top, 0, 0);
  ink.globalCompositeOperation = 'source-over';
  return ink;
}

/** The card back, in the player's colour. */
export const backOfCard = async (colour: string): Promise<Print> => print((await enamel(colour, back.src, backLines.src)).canvas);

/** Laid out as `.front` is in the style sheet, at six times the size. */
export async function frontOfCard(card: CardFace): Promise<Print> {
  const red = isRed(card);
  const court = isCourt(card);
  const sign = signOf(card);
  const art = court ? (red ? courtRed : courtBlack) : red ? frontRed : frontBlack;
  const [ink, main, mark] = await Promise.all([
    enamel('#120e10', art.src, (court ? courtLines : frontLines).src), load(pictureOf(card), 300),
    sign ? load(sign, 84) : null, document.fonts.load('700 144px Ranks', card.rank),
  ]);
  ink.drawImage(main, 114, 300);
  ink.fillStyle = '#fff6e0';
  ink.textBaseline = 'top';
  ink.textAlign = 'center';
  const size = card.rank === 'Q' ? 114 : 144;
  ink.font = `700 ${size}px Ranks, Georgia, serif`;
  ink.fillText(card.rank, 81, 126 - size / 2);
  if (mark) ink.drawImage(mark, 39, 198);
  return print(ink.canvas);
}
