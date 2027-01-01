import type { MoveLogEntry, SeatView } from '@cambio/engine';
import { CROSS_MS, FOLLOW_MS, GLIDE, REACH_MS, REVEAL_GAP_MS, SLAP_MS } from './scene.ts';

export type Sound = 'slide' | 'place' | 'slap' | 'fan' | 'shuffle' | 'wrong' | 'turn' | 'cambio' | 'win' | 'lose' | 'tap' | 'thud';
export interface Cue { sound: Sound; delayMs: number }

/** Recordings, in `public/sounds`. One of each list is picked at random. The other sounds are generated. */
export const CLIPS = {
  slide: ['slide-1', 'slide-2', 'slide-3'],
  place: ['place-1', 'place-2'],
  slap: ['place-1'],
  fan: ['fan'],
  shuffle: ['shuffle'],
} satisfies Partial<Record<Sound, string[]>>;

const DEAL_GAP_MS = 75;
/** A card is heard landing just before it comes to rest. */
const LANDING_MS = GLIDE.duration - 100;

/** How long the cards take to turn over at the end. The result is held back until then. */
export const revealMs = (seats: number): number => 120 + seats * 4 * REVEAL_GAP_MS + GLIDE.duration;

/** What a change to the table sounds like, timed to match how the cards move. */
export function cuesFor(before: SeatView | null, next: SeatView, events: MoveLogEntry[]): Cue[] {
  const me = next.viewerSeatId;
  const cues = events.flatMap((event): Cue[] => {
    switch (event.type) {
      case 'GAME_STARTED':
        return next.seats.flatMap((seat) => seat.slots).map((_, i) => ({ sound: 'slide', delayMs: i * DEAL_GAP_MS }));
      case 'DREW_DECK':
      case 'DREW_DISCARD':
        return [{ sound: 'slide', delayMs: 0 }];
      case 'DISCARDED':
        return [{ sound: 'place', delayMs: LANDING_MS }];
      case 'SWAPPED':
        return [{ sound: 'slide', delayMs: 0 }, { sound: 'place', delayMs: LANDING_MS }, { sound: 'place', delayMs: LANDING_MS + FOLLOW_MS }];
      case 'BLIND_SWAPPED':
      case 'KING_SWAPPED':
        return [
          { sound: 'slide', delayMs: 120 }, { sound: 'slide', delayMs: 420 },
          { sound: 'place', delayMs: 120 + CROSS_MS * 0.88 }, { sound: 'thud', delayMs: 120 + CROSS_MS * 0.88 },
        ];
      case 'SNAPPED':
        return [{ sound: 'slap', delayMs: REACH_MS + SLAP_MS }];
      case 'SNAP_FAILED': {
        const wrong: Cue = { sound: 'wrong', delayMs: REACH_MS };
        return event.ownSlotIndex === undefined ? [wrong] : [wrong, { sound: 'slide', delayMs: 620 }];
      }
      case 'GAVE_CARD':
        return [{ sound: 'slide', delayMs: 80 }, { sound: 'place', delayMs: 780 }];
      case 'RESHUFFLED':
        return [{ sound: 'shuffle', delayMs: 0 }];
      case 'CAMBIO_CALLED':
        return [{ sound: 'cambio', delayMs: 0 }];
      case 'SHOWDOWN':
        return [
          { sound: 'fan', delayMs: LANDING_MS + 150 },
          { sound: next.result!.winners.includes(me) ? 'win' : 'lose', delayMs: revealMs(next.seats.length) },
        ];
      default:
        return [];
    }
  });
  const isMyTurn = next.phase === 'DRAW' && next.turnSeatId === me;
  // Giving a card pauses a turn that has already been announced.
  const isAnnounced = before?.turnSeatId === me && before.turnCount === next.turnCount && before.phase !== 'INIT_PEEK';
  if (isMyTurn && !isAnnounced) cues.push({ sound: 'turn', delayMs: LANDING_MS + 200 });
  return cues;
}

interface Note { pitch: number; at: number; length: number; volume: number; wave: OscillatorType }
const note = (pitch: number, at: number, length = 0.5, volume = 0.16, wave: OscillatorType = 'sine'): Note =>
  ({ pitch, at, length, volume, wave });
const TUNES: Partial<Record<Sound, Note[]>> = {
  turn: [note(659, 0), note(880, 0.11, 0.6)],
  wrong: [note(165, 0, 0.16, 0.12, 'sawtooth'), note(123, 0.15, 0.28, 0.12, 'sawtooth')],
  cambio: [note(523, 0, 1.1), note(784, 0.1, 1.1), note(1047, 0.2, 1.4)],
  win: [note(523, 0), note(659, 0.12), note(784, 0.24), note(1047, 0.36, 1.1, 0.2)],
  lose: [note(440, 0, 0.5, 0.12), note(349, 0.18, 0.8, 0.12)],
  // The thud under the slap of the card.
  slap: [note(95, 0, 0.14, 0.5)],
  thud: [note(70, 0, 0.16, 0.3)],
  tap: [note(1250, 0, 0.04, 0.05, 'triangle'), note(210, 0, 0.06, 0.12)],
};
const VOLUME: Record<keyof typeof CLIPS, number> = { slide: 0.3, place: 0.5, slap: 1, fan: 0.5, shuffle: 0.45 };

/** Plays sounds at a table. Browsers keep it silent until the player first taps the page. */
export class SoundBox {
  isOn = true;
  private readonly context = new AudioContext();
  private readonly output: AudioNode;
  private readonly clips = new Map<string, AudioBuffer>();

  constructor() {
    // Several sounds at once are held down rather than distorted.
    this.output = this.context.createDynamicsCompressor();
    this.output.connect(this.context.destination);
    for (const name of new Set(Object.values(CLIPS).flat())) void this.load(name);
    addEventListener('pointerup', this.wake);
    addEventListener('keydown', this.wake);
  }

  play(cues: Cue[]): void {
    // While asleep, sounds would pile up and all play on the first tap.
    if (!this.isOn || this.context.state !== 'running') return;
    for (const { sound, delayMs } of cues) {
      const at = this.context.currentTime + delayMs / 1000;
      if (sound in CLIPS) this.clip(sound as keyof typeof CLIPS, at);
      for (const tone of TUNES[sound] ?? []) this.tone(tone, at);
    }
  }

  close(): void {
    removeEventListener('pointerup', this.wake);
    removeEventListener('keydown', this.wake);
    void this.context.close();
  }

  /** Phones also put sound to sleep after a call or a locked screen, so every tap checks. */
  private readonly wake = (): void => {
    if (this.context.state !== 'running') this.context.resume().catch(() => {});
  };

  private async load(name: string): Promise<void> {
    try {
      const file = await fetch(`/sounds/${name}.mp3`);
      if (file.ok) this.clips.set(name, await this.context.decodeAudioData(await file.arrayBuffer()));
    } catch {
      // The game plays on without this sound.
    }
  }

  private clip(sound: keyof typeof CLIPS, at: number): void {
    const names = CLIPS[sound];
    const buffer = this.clips.get(names[Math.floor(Math.random() * names.length)]!);
    if (!buffer) return;
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    // No two cards sound quite alike.
    source.playbackRate.value = 0.94 + Math.random() * 0.12;
    const gain = this.context.createGain();
    gain.gain.value = VOLUME[sound];
    source.connect(gain).connect(this.output);
    source.start(at);
  }

  private tone({ pitch, at, length, volume, wave }: Note, startAt: number): void {
    const start = startAt + at;
    const oscillator = this.context.createOscillator();
    oscillator.type = wave;
    oscillator.frequency.value = pitch;
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(volume, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
    oscillator.connect(gain).connect(this.output);
    oscillator.start(start);
    oscillator.stop(start + length);
  }
}
