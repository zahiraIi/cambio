# Cambio v2

Multiplayer Cambio card game, designed to run on free hosting tiers.

| Project | Path | Status |
|---|---|---|
| Rules engine | `packages/engine` | Built and tested |
| Real-time server (Cloudflare Durable Objects) | `apps/realtime` | Planned |
| Accounts API (Vercel, Neon) | `apps/web` | Planned |

## Test

```bash
pnpm install
pnpm test
pnpm typecheck
```

Every run plays 12,006 random matches (2, 4 and 6 players, about 1.27 million commands). After each command it
checks that no card is lost or duplicated and that the match can continue. Totals are written to
`bench/results/engine-fuzz.json`. To replay one failing match:

```bash
FUZZ_SEED=8435 FUZZ_SEATS=4 pnpm --filter @cambio/engine exec vitest run test/fuzz
```

Rules and design decisions: `docs/superpowers/specs/`.

The original Go version is preserved at the git tag `v1-final`.
