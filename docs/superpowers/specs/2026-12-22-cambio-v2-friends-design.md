# Tables with friends

Approved 2026-12-22. Two to six people play together, each on their own device, by sharing a link or a 6-character code.

## What people see

- The front page offers **Play with friends** and **Join** with a code, next to playing against bots. Pasting the whole link works too.
- A link is `/t/CODE`. Someone signed out is asked to sign in or play as a guest first, then lands at the table.
- The waiting room shows the code, **Share link**, and who is here. The host picks bots for the empty seats and starts.
- **Play again** brings the same people to one new table.
- A wrong code, a full table and a game already under way each say so.

## Names

On first signing in, as a guest or with Google, everyone picks a name. The database refuses one that is taken, whatever the capitals.

## Rules

- The host is the first seated player who is connected. If the host is away, the next player can start, and the host is host again on return.
- In a waiting room, a seat is held for 10 minutes after its player disconnects, so people can switch apps to send the link. Leaving on purpose frees it at once.
- A waiting room nobody is connected to closes after 10 minutes. Matches under way keep the 2 minutes.
- Leaving a match under way keeps the seat, as before.

## Protocol

- `LEAVE_SEAT` and `REMATCH` are handled by the room and never reach the engine. The engine is told who hosts.
- `STATE_SNAPSHOT` and `STATE_PATCH` carry `away`, the disconnected seats, while in the lobby only.
- `REMATCH` is accepted once the match is over. The room opens one new room with the same options, saves its code, and tells everyone `REMATCH { roomCode, seatId }`. Asking again gives the same code.

## Approaches considered

- **A new room for each rematch (chosen).** A result still being delivered stays with its own room.
- Resetting the finished room: keeps the code, but a second match could overwrite an undelivered result.

## Not included

Friends lists, public matchmaking, removing a player from the table, chat.
