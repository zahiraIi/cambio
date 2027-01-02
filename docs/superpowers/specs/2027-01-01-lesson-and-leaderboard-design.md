# Learn to play, and the leaderboard

**Why:** new players meet a wall of rules, and regular players have nothing to show for their wins. Tournaments may follow.

## Learn to play

- A fourth choice on the menu, pointed out to anyone who has never finished a game or the lesson.
- One arranged hand against one bot, on the real table, with the real engine running in the browser. Nothing is sent or saved.
- It teaches, by doing: looking at two cards, drawing and swapping, snapping, a power, taking a discard, calling Cambio, scoring.
- One line says what to do and why. Only the right card or button works, and it glows. The bot waits, and no clock runs.
- It can be left at any moment. It ends by offering a real game against bots.
- The snap is taught as “before anyone draws”, which holds both before and after the change that makes a draw end snapping.

## Leaderboard

- A public page, `/leaderboard`, with this month (UTC) and all time. Top 50 by wins, then by fewer games. Equal records share a rank.
- **Only games between people count. A game with any bot at the table does not.**
- Lists signed-in players who have picked a name. Guests are told to sign in, and their past wins come with them.
- Your own row is shown even when you are further down.
- The privacy page says what is public.

## Approaches

1. **Lesson through the same interface as the server connection (chosen).** The table, cards and sounds are the real ones.
2. A separate tutorial screen. Simpler to write, but it teaches a different game and has to be kept in step.
3. **Leaderboard counted from saved games (chosen).** Past wins count, and a tournament is the same query over other games.
4. A running total for each player. Faster with very many games, but it has to be filled in and kept right.

## Left for later

Tournaments, and a defence against someone beating their own second account, which matters once something is at stake.
