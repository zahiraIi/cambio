# Cambio v2

Multiplayer Cambio card game, designed to run on free hosting tiers.

| Project | Path | Status |
|---|---|---|
| Rules engine | `packages/engine` | In progress |
| Real-time server (Cloudflare Durable Objects) | `apps/realtime` | Planned |
| Accounts API (Vercel, Neon) | `apps/web` | Planned |

## Test

```bash
pnpm install
pnpm test
pnpm typecheck
```

Rules and design decisions: `docs/superpowers/specs/`.

The original Go version is preserved at the git tag `v1-final`.
