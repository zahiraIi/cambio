# Cambio

A game dear to me and many of my close friends, countless hours and nights spent playing at vela and eigth college. Now we can play with everyone no matter where we are in the world :)

**[Play it now](https://cambio.zahiral1.workers.dev)**. You can join as a guest, with no sign-up.

![A four-player game of Cambio](docs/table.png)

- 2 to 6 players at a table, in any mix of friends and bots
- Invite friends with a link or a six-character code
- Works on phones, best held sideways
- Refresh or lose signal mid-game and you return to your seat

## The game

Everyone has four cards face down. You see two of your own at the start, then have to remember them. Swap out your high cards, sabotage everyone else's, and call **Cambio** when you think you have the lowest total.

### Your turn

1. Take the top card of the deck, or the top of the discard pile.
2. Swap it for one of your cards, or discard it.

You can't take the first card turned up, or a card that was snapped onto the pile.

### Card values

| Card | Points |
|---|---|
| Red king | −1 |
| Joker | 0 |
| Ace | 1 |
| 2 to 10 | Face value |
| Jack, queen, black king | 10 |

### Powers

Discard one of these straight from the deck and you may use its power.

| Card | Power |
|---|---|
| 7 or 8 | Look at one of someone else's cards |
| 9 or 10 | Look at one of your own cards |
| Jack or queen | Swap one of your cards with someone else's, without looking |
| Black king | Look at someone else's card, then swap it with yours if you like |

### Snapping

When a card is discarded, anyone can throw away a card of the same rank, even out of turn.

- The first correct snap wins, and only one counts for each discard.
- A wrong snap costs you an extra card and a 3-second wait. With eight cards you take no more, but get only one guess per discard.
- Snap someone else's card and you give them one of yours.
- Be quick. Once the next player takes a card, from either pile, it's too late to snap.

### Winning

Call Cambio at the start of your turn, instead of taking a card. Your hand is then locked, so nobody can swap or snap your cards, though they can still look, and you can't snap either. Everyone else gets one more turn and can still snap. After the last discard there are 4 seconds left to snap it, then all cards are turned over. The lowest total wins, but the caller loses ties.

Get rid of your last card and you win at once.

## The stack

It's all TypeScript, in one pnpm workspace.

| Part | Built with | Where |
|---|---|---|
| Rules and bots | Plain TypeScript, Zod | [`packages/engine`](packages/engine) |
| Game server | Cloudflare Workers and Durable Objects, WebSockets | [`apps/realtime`](apps/realtime) |
| Website | Next.js, React, CSS 3D, on Cloudflare Workers through OpenNext | [`apps/web`](apps/web) |
| Accounts | Better Auth, as a guest or with Google | [`apps/web`](apps/web) |
| Database | Neon Postgres, Drizzle | [`apps/web/drizzle`](apps/web/drizzle) |
| Sounds | Web Audio, with [Kenney's](https://kenney.nl) free card recordings | [`apps/web/public/sounds`](apps/web/public/sounds) |
| Tests | Vitest | `test` folder in each part |

### How it fits together

```mermaid
flowchart LR
  B[Browser] -- sign in, get a game token --> W[Website]
  B <-- moves and table views --> R[Game server<br/>one Durable Object per table]
  R -- uses --> E[Rules engine]
  R -- signed final result --> W
  W --> D[(Neon Postgres)]
```

- **The server decides everything.** The browser asks to make a move, and the engine accepts or refuses it.
- **You only receive what you're allowed to see.** Hidden cards are never sent to the browser, so they can't be found by inspecting the page.
- **Each table handles one move at a time**, in the order they arrive. That settles who snapped first.
- **Moves are saved before anyone is told about them**, so a server restart doesn't lose the game.

## Reliability

| Test | Result |
|---|---|
| 100 tables at once, 400 players, on Cloudflare | 0 errors in 19,748 commands. Moves confirmed in 48 ms (median), 65 ms (p95), 88 ms (p99) |
| Server killed 5 times during 40 games | All 40 finished. No move lost or played twice |
| Move saved, but the server died before replying | All 164 got their original reply when sent again |
| 100 players dropping at once | No sockets, saved rooms or timers left after 2 minutes |

Speed was measured from one laptop over the internet. The last three ran on one machine.
[How each was tested](docs/development.md#recovery-test).

## Run it locally

You need Node 22 and pnpm.

```bash
nvm use
pnpm install
pnpm playtest    # then open http://localhost:3000
```

Everything runs on your machine, including the database. No accounts or keys are needed.

```bash
pnpm test
pnpm typecheck
```

The tests include 12,006 random games, about 1.4 million moves, checking after each one that no card is lost or duplicated.

## More

- [Development guide](docs/development.md): Google sign-in, deploying, the server protocol and limits
- [Design notes](docs/superpowers/specs): the full rules and why things work as they do
- The original Go version is kept at the git tag `v1-final`
