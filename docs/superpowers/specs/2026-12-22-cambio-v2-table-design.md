# Cambio v2: game table and pick-two rule

Status: approved in conversation on 2026-12-22 (2.5D). Items marked **(call)** are the builder's choices.

## Intent

Every move should be readable at a glance: who acted, on which card, and where it went. The playtest page showed state
correctly but nothing visibly moved, so swaps were easy to miss.

## Approaches

- **2.5D with CSS transforms (chosen).** Real perspective, flips and depth. Sharp text, normal clicks, light on phones. The camera is fixed.
- **Three.js.** Free camera and lighting, but a larger download, and more work for hands, text and accessibility.
- **PixiJS.** Good particles, but depth is faked and buttons need rebuilding.

## Rule: pick two

- All four cards are dealt face down. Each player picks any two of their own to look at, within 15 seconds. They stay up until play begins.
- New command `PEEK_INITIAL { slotIndex }`. It ignores `expectedSeq`, because everyone picks at once and no card can move **(call)**.
- A repeated or third pick is `INVALID_TARGET`.
- Each pick leaves at least 4 seconds to look. Once everyone has picked, play begins 4 seconds later **(call)**.
- Anyone who does not pick does not look.
- Picks are logged as `PEEKED`: others see which card, never what it is.
- Bots pick too, a fraction of a second apart.

## Table

- `apps/web`, Next.js (as in the source spec). Accounts will be added to this app later.
- Look: near-black room, spotlit table, players around it, own hand largest, coloured last-move tags, fixed bottom buttons. Inspired by gambit.com's layout; all artwork is our own.
- A card is one element for its whole life, keyed by `cardId`, so it always travels from where it was. The new state applies at once, and motion never blocks a click.
- Draws and discards arc and flip. Snaps are carried by a visible hand. Swapped cards cross on lit paths, and both places stay marked. Peeked cards lift towards whoever is looking.
- Bots wait longer after a swap, snap or peek, so it can be followed.
- Phones held upright are asked to turn sideways, where cards are bigger. They may decline. Sideways, the table fills the screen and names, prompts and buttons sit in its corners.
- A wrong snap covers the table with “Wrong card” for 3 seconds, so further taps cannot land on a card.
- Motion is part of the game, so there is no switch for it. It is calmed only for people whose device asks for reduced motion.

## Non-goals

Accounts, friends' lobbies, sound, final card art, a movable camera.
