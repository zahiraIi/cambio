import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { PARTS_DIR, SHARDS } from './config.ts';
import type { Tally } from './play.ts';

const RESULTS_DIR = new URL('../../../../bench/results/', import.meta.url);

/** Merges shard tallies into one artifact, but only when every shard passed. */
export default function setup(): () => void {
  rmSync(PARTS_DIR, { recursive: true, force: true });
  return () => {
    const files = Array.from({ length: SHARDS }, (_, i) => new URL(`${i}.json`, PARTS_DIR));
    if (!files.every((file) => existsSync(file))) return;
    const total = files
      .map((file) => JSON.parse(readFileSync(file, 'utf8')) as Tally)
      .reduce((a, b) => ({
        games: a.games + b.games,
        commands: a.commands + b.commands,
        rejected: a.rejected + b.rejected,
        snaps: a.snaps + b.snaps,
        penalties: a.penalties + b.penalties,
        reshuffles: a.reshuffles + b.reshuffles,
        handsCleared: a.handsCleared + b.handsCleared,
        maxCommands: Math.max(a.maxCommands, b.maxCommands),
      }));
    mkdirSync(RESULTS_DIR, { recursive: true });
    writeFileSync(new URL('engine-fuzz.json', RESULTS_DIR), `${JSON.stringify(total, null, 2)}\n`);
  };
}
