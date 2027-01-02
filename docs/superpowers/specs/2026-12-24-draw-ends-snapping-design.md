# Drawing ends snapping

**Why:** a player who takes a card first should not lose out to a snap that comes second. Taking the discard already ended
snapping on it, but drawing from the deck did not, and a draw that lost the race was refused.

## Rules

- Drawing from either pile ends snapping on the current discard, for everyone.
- The first move to reach the server wins. Phone and computer clocks are not used, because they can be faked.
- A snap that comes too late costs nothing, and the player is told who drew first.
- A deck draw still counts if a snap lands just before it. If the snap took someone else's card, play pauses while a card is
  given, so the draw must be tapped again.
- Taking the discard fails if a snap has covered it, and the player is told who snapped first. A wrong snap covers nothing,
  so it does not get in the way.
- A bot waits at least 1.5 seconds before drawing while a snap is possible. Bots also snap after 1.5 seconds, and go first.
- The time to snap the last discard is not affected. It has since gone from 6 seconds to 4.

## Approaches

1. **A pure race (chosen).** Simple, and a quick player can shut the others out.
2. **A head start of about 1.5 seconds, when nobody may draw.** Fairer on slow connections, but it slows every turn.
