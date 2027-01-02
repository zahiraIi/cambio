# Cinematic look

Status: approved in conversation on 2027-01-01. Items marked **(call)** are the builder's choices.

## Intent

A first impression that makes friends want to sit down and play. The room should feel like a film still: dark, one hard
lamp, grain, and quiet type pinned to the edges. Typography is inspired by Quartr's posters. Play stays 2.5D.

## What changes

- **Menu:** a live 3D room with one lamp over the table. Gold cards rise from the deck in a slow spiral. Each choice is a card trick
  and a new camera angle: bots get real hands, friends get a ribbon spread, and a table code turns over one card per letter.
  “Cambio” is top left, rules and profile top right, and the choices run along the bottom in small white type. Starting a game
  gathers the cards into the deck and drops the camera into your seat.
- **Table:** 3D felt, leather rim and lamplight, drawn under the existing cards from exactly the same angle. The camera is
  still during play.
- **Cards:** gold and shiny, with readable ranks. Backs carry the player's chosen colour
  **(call)**. The shine moves across a card as the card moves **(call)**.
- **Type:** Inter, regular and medium weights, slashed zeros. Brushed silver and dark buttons that press down. Red is kept for
  mistakes **(call)**.
- **Everywhere else:** sign-in, name, waiting room, rules, profile and privacy use the same type and colours. Sign-in shows
  a still of the room, so it loads without the 3D code **(call)**.
- Snapping arms become dark sleeves with a cufflink in the player's colour **(call)**.

## Cards

Gold since 2027-01-01, in the manner of an illuminated Persian page, after the Rubáiyát deck by Lotrek for Oath. The drawing is our own.

- A card is a sheet of gold with enamel over it. A stencil leaves the gold lines bare, so they shine as the card moves.
- Backs: a strapwork medallion in an ogee, set in a field of the player's own colour, inside a vine border, panels and cartouches.
- Fronts: the same frame, red or navy to go with the suit, on parchment. The rank and suit sit on a large plate at the top left, because
  the game depends on reading them at a glance. Number cards have one big filigree suit rather than counted pips.
- Kings, queens and jacks: the letter and suit on gold instead of parchment. No people.
- Ranks are set in Cinzel, cut down to the characters used. Suits are drawn rather than typed, so they are the same on every device.
- `node art/cards.ts`, run in `apps/web`, draws all of it.

## Feel

Added after the first playtest, which also dropped the seated figures and the glass. All of these are **(call)**.

- Cards leave fast, lean into their flight, touch down and settle. A swapped-out card goes high and the new one follows it in.
- A blind swap dims the room, lifts both cards, carries them round each other and slams them down.
- A snap throws sparks. Lamplight moves to whoever has to act. Cards under the mouse lean towards it.
- Nothing is announced across the table. When Cambio is called the room dims for the last round and a ring of light leaves the caller's
  nameplate. At the end cards turn over one by one, then the lamp finds the winner, the other hands fall into shade, and one line
  under the table says who won.
- Bots have rendered portraits, one per seat, made by `apps/web/art/bots.ts`.
- None of this delays a move: new state applies at once, as before. Reduced motion turns it off.

## Constraints

- Rules, moves, taps, keyboard play and screen-reader labels do not change. Felt and card back choices are kept.
- No bought models: all geometry is made in code.
- During play the 3D picture is redrawn only when the window, felt or camera changes, to save battery.
- Without WebGL the old CSS table and the still are shown. Reduced motion, or a device that cannot keep up, gets a still
  picture of the 3D room, and camera moves become cuts.
- 3D code loads in the browser only, never in the site's Worker.

## Approaches

1. **Three.js room under the existing CSS cards (chosen).** Nothing about play has to be rebuilt.
2. **Everything in Three.js.** One lighting model, but text, taps and accessibility would all be rebuilt.
3. **Pre-rendered pictures.** Lightest, but the menu could not move and each felt colour and screen shape needs its own.

## Non-goals

A movable camera in play, rule changes.
