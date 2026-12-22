import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { PARTS_DIR, SHARDS } from './config.ts';
import { emptyTally, fuzzMatch } from './play.ts';

/** Matches per seat count across all shards. */
const PLAN = [{ seats: 4, games: 10_002 }, { seats: 2, games: 1_002 }, { seats: 6, games: 1_002 }];

/** Runs one shard. Shards share no seeds, so each can run in its own worker. */
export function fuzzShard(shard: number): void {
  const replay = process.env.FUZZ_SEED;
  if (replay !== undefined) {
    it.runIf(shard === 0)(`replays seed ${replay}`, () => {
      fuzzMatch(Number(replay), Number(process.env.FUZZ_SEATS ?? 4), emptyTally());
    });
    return;
  }
  it(`survives randomized matches, shard ${shard + 1} of ${SHARDS}`, { timeout: 180_000 }, () => {
    const tally = emptyTally();
    let firstSeed = 0;
    for (const { seats, games } of PLAN) {
      for (let seed = firstSeed + shard; seed < firstSeed + games; seed += SHARDS) fuzzMatch(seed, seats, tally);
      firstSeed += games;
    }
    expect(tally.games).toBe(PLAN.reduce((sum, p) => sum + p.games / SHARDS, 0));
    for (const seen of [tally.snaps, tally.penalties, tally.reshuffles, tally.handsCleared, tally.rejected]) {
      expect(seen).toBeGreaterThan(0);
    }
    mkdirSync(PARTS_DIR, { recursive: true });
    writeFileSync(new URL(`${shard}.json`, PARTS_DIR), JSON.stringify(tally));
  });
}
