# Cambio accounts: sign-in and profile

Status: approved 2026-12-22. Implements section 6 of the source spec, minus what needs online play.

## Why

People should have a name, a look and a history that lasts between games, and be able to start without signing up.

## What it does

- **Sign in** (`/sign-in`): Continue with Google, or Play as guest. Everything else needs one or the other.
- **Guest upgrade:** signing in with Google moves the guest's games to the Google account. A new account also takes the guest's name and look. An existing one keeps its own.
- **Profile** (`/profile`): avatar, name, join date; games, wins, best score, day streak; the last 10 games with every player's score; sign out.
- **Edit profile** (`/profile/edit`): name, avatar, card back, table colour.
- **Bot games** count in all of these.

Not included: email and password, rating and its graph, leaderboard, friends, awards, activity feed, deleting an account, Turnstile on guest entry. Turnstile and account deletion should come before a public launch.

## Approaches

- **Better Auth, Drizzle and Postgres (chosen, from the source spec).** Neon in production. On a developer's machine, PGlite: real Postgres inside the Node process, stored in `apps/web/.data`.
- **Local Postgres server or Docker.** Closer to production, but one more thing to install and start.
- **A hosted sign-in service.** Less code, but guest upgrade and the $0 limit would depend on a vendor.

## Decisions

- Stats are counted from saved games, not kept as running totals, so they cannot drift and an upgrade only has to move rows. The source spec's `elo`, `games_played`, `wins` and `best_score` columns are left out. A rating can be worked out from saved games later.
- Every seat of a match is saved, bots included, because the profile shows everyone's scores. `user_id` is null for bots and deleted accounts.
- A result can arrive after its guest has upgraded, so `linked_guests` remembers where each guest went.
- Names are unique ignoring case, 2 to 20 characters. A Google user starts with their first name only, because other players see it.
- Google profile photos are not used or shown. The avatar is drawn from the saved choices.
- Card back and table colour change only the player's own screen. Avatars are seen by everyone.
- A day streak is the run of days with a finished game, in the viewer's time zone. It survives until a full day is missed.
- `POST /api/game-token` replaces the development token route. Tokens last 5 minutes.
- `POST /api/matches/complete` checks the signature over the raw body before reading it, and is safe to repeat.

## Build order

1. Database schema, migrations and connection.
2. Sign-in and guest upgrade.
3. Profile data, results webhook, game token.
4. Pages, then the game using the signed-in player.
5. Local wiring, README, live check.
