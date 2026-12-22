# UI Component Sources and Responsive Card-Table Layout Patterns (Cambio rebuild)

Research date: 2026-10-31. Budget-limited pass (~16 tool calls). Several primary sources (Apple HIG pages, a poker-UX blog) could not be fetched (JS-rendered or HTTP 403); this is noted where it applies.

## Part A1 — What are 21st.dev, Framer, Motion, shadcn/ui, Aceternity UI, Magic UI, React Bits? (licensing, tech requirements, non-React use)

### Takeaway
Everything named except Motion is a React and Tailwind "copy the source into your repo" ecosystem built around the shadcn CLI and registry format. Motion (formerly Framer Motion) is the only one that is framework-agnostic: it is MIT-licensed and has a vanilla JS API and a Three.js integration (`motion/three`). Framer, the site builder, is a separate commercial no-code product, and it is not suited to building a game client.

### Cited Findings
- **Motion**: "Framer Motion is now Motion. Import from `motion/react` instead of `framer-motion`." It is MIT-licensed, and the repo had about 34.7k GitHub stars when fetched. — [GitHub motiondivision/motion](https://github.com/motiondivision/motion)
- Motion ships three flavors. React and vanilla JS share one package (`npm install motion`); the JS version is described as able to "Animate HTML, SVG and WebGL in any framework, or none". Vue uses `motion-v`. The docs also have guides for Svelte, Three.js and WebGPU. — [motion.dev/docs](https://motion.dev/docs)
- **Motion for Three.js** (`motion/three`, bundled in the `motion` package):
  - Setup is `npm install motion three` followed by a one-time `animate.addEffect(threeEffect)`.
  - It animates `x/y/z`, `rotateX/Y/Z` (in degrees) and `scale` on any `Object3D`. It also animates material color and opacity, single axes of Vector2/3/4, and `ShaderMaterial` uniforms and TSL `uniform()` nodes.
  - Three.js objects can join the same sequences and staggers as DOM and SVG elements, and the page shows a throw-style example using OrbitControls.
  - It writes values during `preRender`, so the scene should render in the `render` step. — [motion.dev/docs/three](https://motion.dev/docs/three)
  - That page does not mention the old `framer-motion-3d` R3F package, and I could not confirm whether it is deprecated (see Gaps).
- **shadcn/ui** describes itself as "a set of beautifully-designed, accessible components and a code distribution platform". You receive the component source and edit it yourself. Distribution runs on a flat-file schema plus a CLI, and the CLI supports multiple frameworks. The fetched docs page did not state the license or the dependency stack. — [ui.shadcn.com/docs](https://ui.shadcn.com/docs)
- **21st.dev**:
  - It describes itself as an open-source community registry of React UI components. Components install through the shadcn CLI, e.g. `npx shadcn@latest add "https://21st.dev/r/shadcn/accordion"`.
  - Licenses vary by component. Some component pages list "unknown" and others "mit", so check each page before reusing a component.
  - The platform repo (serafimcloud/21st) and the `@21st-dev/registry` CLI are MIT.
  - Sources: [awesome.ecosyste.ms entry](https://awesome.ecosyste.ms/projects/github.com%2Fserafimcloud%2F21st), [@21st-dev/registry on pkgstats](https://www.pkgstats.com/pkg:@21st-dev/registry), [21st.dev component example](https://21st.dev/@shadcnspace/components/default.md). 21st.dev also hosts Aceternity components ([21st.dev/aceternity](https://21st.dev/aceternity)).
  - A third-party page claims every 21st.dev file is MIT ([shadcn.io](https://shadcn.io/template/serafimcloud-21st)). That claim conflicts with the per-component "unknown" listings.
- **Aceternity UI, Magic UI and React Bits** (from a secondary source, PkgPulse, dated 2026-03-25):
  - All three are described as MIT and free. They are delivered as copied source through the shadcn CLI, not as runtime npm packages.
  - Aceternity requires Framer Motion (Motion) and Tailwind, and has about 50 components.
  - Magic UI requires Motion as a peer dependency, with Tailwind optional, and has 150+ components.
  - React Bits has 110+ components and does not require Motion. Tailwind is optional, and each component comes in JS-CSS, JS-Tailwind, TS-CSS and TS-Tailwind variants. It also installs through the jsrepo CLI.
  - All three are React-only.
  - Source: [PkgPulse comparison](https://pkgpulse.com/guides/react-bits-vs-aceternity-magic-ui-2026)
- Another secondary source says React Bits mostly uses CSS animations, with optional peers such as Three.js, GSAP and Matter.js, and that Motion is the engine under both Aceternity and Magic UI. — [PkgPulse React Bits guide](https://www.pkgpulse.com/guides/react-bits-animated-components-2026)
- Secondary sources also describe Magic UI as MIT ([designrevision](https://designrevision.com/alternatives/magic-ui.md)) and Aceternity as free with no premium tier ([mintlify resource list](https://www.mintlify.com/azlan18/Hackathon-Resources/resources/frontend)). I found no explicit license file for Aceternity, so treat that point as unverified.
- **Framer (site builder)** has no official code export. Third-party tools exist (the Unframer CLI and the "React Export" plugin).
  - Unframer's own documentation lists these limitations:
    - Page transitions are not preserved.
    - Code components may need changes for SSR.
    - React Strict Mode can break Framer animations.
    - Color tokens can drift out of sync.
    - Every update requires clicking Publish in Framer.
    - Responsive overrides often need `!important`.
  - The export plugin reportedly costs $50 a month (hobby) or $250 a month (commercial), and listings are inconsistent about this.
  - Sources: [Unframer troubleshooting](https://unframer.co/troubleshooting), [Unframer pricing](https://unframer.co/pricing), [Framer marketplace React Export](https://www.framer.com/marketplace/plugins/175/)

### Inferences
- If the game client is not React (vanilla TS with Three.js, Svelte, etc.), none of shadcn/21st/Aceternity/Magic/React Bits can be used directly. They could still serve as visual references or be ported by hand. Motion is the one library that works with any stack and can also animate the 3D table (`motion/three`).
- If the client is React with React Three Fiber, a workable split is shadcn/ui primitives for accessible modals, dialogs, sheets, toasts and settings, and 21st.dev or Magic UI for decorative lobby pieces. Motion would drive both DOM transitions and 3D card tweens.
- Framer, the site builder, is a reasonable choice for a marketing or landing page. As a game client it adds cost and lock-in, and the export is lossy, machine-generated code that the user would not control. "Framer" in the user's request most likely should be read as Motion.

### Gaps
- I could not confirm the shadcn/ui license or the current primitive layer (Radix vs Base UI) from a primary page; widely known to be MIT but unverified this session.
- I could not verify the status of `framer-motion-3d` or a Motion package for React Three Fiber.
- I did not fetch Aceternity's own license page, and the Magic UI and React Bits license facts above come from secondary sources.
- I did not fetch Motion+ (paid tier) details or bundle sizes.

## Part A2 — What role can these libraries play in a game, and are there game-oriented web UI kits?

### Takeaway
These libraries suit the DOM layers around the game: lobby, room creation, modals, settings, toasts, end-of-round scoreboards, and the HUD overlay (turn banner, timer, action buttons). The card table itself should be drawn by the game renderer (Three.js/R3F or Canvas/CSS-3D), and Motion can animate it. No mature, widely adopted web game UI kit turned up.

### Cited Findings
- Game-focused web kits that turned up are all small or niche:
  - **game-hud** is vanilla HTML/CSS/JS, has 60+ components (health bars, hotbar, dialogue, inventory), and had about 9 stars. — [threejsassets/game-hud](https://github.com/threejsassets/game-hud)
  - **@zvk/game-ui** is an engine-neutral React HUD and mobile-controls set at v0.2.1. — [libraries.io](https://libraries.io/npm/@zvk%2Fgame-ui)
  - **crystal-menu-ui** is an MIT, React + TypeScript JRPG-style glass HUD kit with about 30 components. — [pkgstats](https://www.pkgstats.com/pkg:crystal-menu-ui)
  - Commercial packs (e.g., a $29 "Dark Game UI Kit") are art assets, not code. — [GameDev Market](https://gamedevmarket.net/asset/dark-game-ui-kit-2)
- Board Game Arena, the largest web board-game platform, keeps its UI in DOM/CSS. Its guidance:
  - Prefer Pointer Events.
  - Put hover-only rules under `.notouch-device`.
  - Never make required information hover-only.
  - Apply `touch-action: none` only where the game handles gestures itself.
  - Source: [BGA "Your game mobile version"](https://en.doc.boardgamearena.com/Your_game_mobile_version)

### Inferences
- Recommended layering:
  1. A WebGL canvas for the table, cards and deck/discard.
  2. An absolutely positioned DOM HUD on top of it: turn banner, timer ring, and action bar (Draw / Swap / Snap / Call Cambio).
  3. A DOM overlay for modals and sheets (shadcn Dialog/Drawer, Sonner-style toasts).
- Keeping text and buttons in the DOM gives crisp text, OS text scaling, screen-reader support and real `<button>` focus, none of which WebGL text provides.
- Animated "wow" components (Aceternity/Magic UI) should be used sparingly, mainly in the lobby or on the win screen. They are heavy and are designed for landing pages.

### Gaps
- No reputable source rated a production-grade web game UI kit. GitHub-star counts for the niche kits come from listings only.

## Part B1 — How do well-regarded digital card games lay out 2–6 opponents on portrait phones vs landscape desktop?

### Takeaway
Primary documentation is thin. The consistent pattern across sources is to anchor the local player at the bottom, put opponents in a compressed arc or row at the top (or top plus sides), keep the shared deck and discard in the center, and keep actions in the bottom thumb zone. Marvel Snap shows a commercial card game can be designed portrait-first. BGA's own documentation warns that shrinking a fixed desktop layout to fit a phone is the wrong approach.

### Cited Findings
- **Marvel Snap** was built as a "mobile-first game", and a GDC 2023 talk summary says vertical (portrait) orientation was chosen to make it easy to play on the go. Matches are about 5 minutes long.
  - Sources: [GDC Vault "Designing MARVEL SNAP"](https://gdcvault.com/play/1029024/Designing-MARVEL-SNAP), [TouchArcade GDC coverage, 2023](https://toucharcade.com/2023/05/05/marvel-snap-gdc-2023-talk-ben-brode-inspiration-design-complexity-iphone-android-youtube/), [Guardian via PressReader, 2022](https://www.pressreader.com/usa/the-guardian-usa/20221112/282024741243323)
  - These sources are older (2022–2023).
- **Board Game Arena**:
  - The default minimum interface width is 740 px. Games declare `game_interface_width.min` (the example uses 540), and the whole interface must be usable at that width.
  - Autoscale applies CSS `zoom`, so a 740 px layout in 390 px of space ends up at about 53%. The docs warn this makes text and controls too small and adds rendering cost, and that heavily scaled UIs can contribute to WebKit crashes on iOS. They recommend responsive CSS or narrower layout variants instead.
  - Below 490 px, player panels may lose the two-column layout. On mobile, panels move above the game area and `mobile_version` is added to the body.
  - Example breakpoints: Can't Stop moves its dice below the board at `max-width: 990px`; Seasons un-floats its panels at 970px.
  - Source: [BGA docs](https://en.doc.boardgamearena.com/Your_game_mobile_version)
- BGA's bug tracker records the cost of getting this wrong:
  - "lots of empty space below the main board, as players panels are all pushed to the right" — [BGA bug #57160](https://da.boardgamearena.com/bug?id=57160)
  - "in portrait mode only half of board is displayed" — [BGA bug #32403](https://sl.boardgamearena.com/bug?id=32403)
  - Deck and discard not visible on iPad/Android — [BGA bug #53094](https://gl.boardgamearena.com/bug?id=53094)
- **Mobile poker**: a gaming blog argues portrait poker puts touch targets in the lower part of the screen because the thumb comfortably covers roughly the lower two-thirds. The page returned 403, so only the search snippet was seen and this is low confidence. — [egamersworld blog](https://egamersworld.com/blog/how-portrait-mode-perfected-mobile-poker-ux-OcGeOdGTei)
- **Open-source examples** (anecdotal, not authoritative):
  - A banded portrait layout, top to bottom: actions, opponent hand, board, status row with End Turn, player hand, log. Touched cards are enlarged and lifted above the action row. — [pa-research/Souls PR #26](https://github.com/pa-research/Souls/pull/26)
  - A 6-player poker portrait layout with opponents in an upper row and the hero's cards at the bottom. — [Texas-Hold-em PR #21](https://github.com/tengyanhaiin-star/Texas-Hold-em/pull/21)
  - An opponent panel pinned at the top with the hand scrolling below it. — [isekaid PR #106](https://github.com/loyeleye/isekaid-into-the-cloud/pull/106)
- **UNO! mobile** added shapes to its card colors in the "Beyond Colors" update; see Part B4. — [Pocket Tactics](https://www.pockettactics.com/uno-mobile/beyond-colors)

### Inferences (proposed for Cambio, 4-card grid per player)
- **Portrait phone**:
  - Own 2×2 card grid at the bottom, large, inside the thumb zone.
  - Deck and discard side by side in the center.
  - Opponents in a compressed arc across the top: 1 opponent at top center; 2–3 in a top row; 4–5 as a top row of 3 plus 1 at each side edge, or a two-row top.
  - Opponent cards drawn as small 2×2 mini-grids (about 35–50% of own card size), with an avatar/name chip and a turn ring.
  - Action bar pinned above the home indicator.
- **Landscape desktop**: an oval or rounded-rectangle table with seats spread around it, own seat at bottom center, deck and discard in the middle. Opponent cards can be larger (60–80% of own size) because there is horizontal room.
- **Dynamic sizing**: compute card size from the available rectangle per zone. For example, opponent card width = min(zoneWidth / (cols × 2 + gaps), zoneHeight / (rows × 2 + gaps)) for each player count, and own-card width ≥ 22–25% of viewport width on phones.
- **Avoid uniform CSS zoom scaling** of a desktop layout, per BGA's experience.

### Gaps
- No primary sources were retrieved for PokerStars, GGPoker, Hearthstone, Balatro, UNO! mobile layout specifics, Cabo/Cambio/Golf apps, or Tabletop Simulator camera conventions. Store screenshots could not be inspected in this pass.
- The Hearthstone search returned nothing.

## Part B2 — Camera and perspective patterns for 3D card tables, seat arrangement, dynamic card scaling

### Takeaway
I found little authoritative published material. The one relevant recent example (Luddo House, React Three Fiber) offers seated, overhead and table camera presets with orbit, pan and zoom. Seat arrangement is generally done with simple ellipse math, which is my inference rather than a cited method.

### Cited Findings
- **Luddo House** (three.js forum showcase, React Three Fiber + Drei) is a multiplayer game at a 3D table. It has "seated, overhead and table" camera views, orbit/pan/zoom, and an optional action camera, and its author explicitly asked for feedback on how the camera feels on mobile. — [three.js forum](https://discourse.threejs.org/t/luddo-house-multiplayer-luddo-at-a-3d-table/95356)
- In React Three Fiber, `<mesh/>` maps to `new THREE.Mesh()`, so seat positions are plain props. Helpers include drei, rapier (physics) and xr. — [R3F introduction](https://github.com/pmndrs/react-three-fiber/blob/87644eb461f2a43f9e2bdc764a1a50172e34c1c9/docs/getting-started/introduction.mdx)
- Motion can tween Three.js object position, rotation and material uniforms in the same timelines as DOM, which suits card flips, deals and swaps. — [motion.dev/docs/three](https://motion.dev/docs/three)

### Inferences (not sourced; design reasoning)
- **Camera by orientation**:
  - Portrait phone: a fairly steep tilt (about 50–65° from horizontal) keeps the far seats readable and limits foreshortening. Use a narrower field of view (about 35–45°) to reduce distortion, and offset the camera so the own seat sits in the bottom third.
  - Desktop landscape: a lower tilt (about 35–50°) gives the "hyperrealistic" look.
  - Provide a "flat/top-down" toggle for clarity and accessibility.
- **Seat placement**:
  - Place the local player at θ = 270° (bottom) and spread the others evenly over the remaining arc, e.g. θ_i = 270° + i·360°/N.
  - On portrait screens, squash the ellipse (a large x-radius relative to depth, or swap the axes) and pull the side seats inward toward the top.
  - Rotate each seat's cards to face the center, and keep name labels as screen-space DOM elements anchored with `project()`.
- **Fitting the frame**: compute the camera distance so the bounding box of all seats fits the safe-area viewport, and recompute on resize, orientation change and player-count change.

### Gaps
- I found no published camera conventions from Tabletop Simulator, PokerStars 3D or other commercial 3D card tables, and no 2025–2026 game-UX article on 3D card-table cameras.

## Part B3 — Touch ergonomics: tap targets, thumb zones, drag vs tap, haptics, safe areas

### Takeaway
Use at least 44 pt (iOS) or 48 dp (Android) targets. WCAG 2.2's AA floor is 24×24 CSS px, and its AAA level is 44×44. Put actions in the lower part of the screen, support tap-to-select-then-tap-target alongside drag, use Pointer Events, and do not depend on hover.

### Cited Findings
- Apple HIG recommends 44×44 pt and Material recommends 48×48 dp. WCAG 2.5.8 (AA) requires 24×24 CSS px or sufficient spacing; WCAG 2.5.5 (AAA) is 44×44 CSS px. Many pages wrongly attribute 44 px to 2.5.8. All of these are secondary sources; the primary Apple page would not render in fetch.
  - Sources: [frontendchecklist](https://frontendchecklist.io/rules/accessibility/touch-targets), [testparty WCAG guide](https://testparty.ai/blog/wcag-target-size-guide), [evinced](https://knowledge.evinced.com/mobile-validations/tappable-area)
- BGA's input guidance:
  - Prefer Pointer Events over mouse events.
  - Prefix hover rules with `.notouch-device`, because emulated hover on touch can block taps.
  - Required information must have a touch-accessible alternative to tooltips.
  - Use `touch-action: none` only where gestures are handled.
  - Source: [BGA docs](https://en.doc.boardgamearena.com/Your_game_mobile_version)
- The thumb comfortably covers roughly the lower two-thirds of a portrait screen, per a low-confidence blog snippet (see B1). — [egamersworld](https://egamersworld.com/blog/how-portrait-mode-perfected-mobile-poker-ux-OcGeOdGTei)
- An open-source portrait card client enlarges and lifts the touched card above the action row so the finger does not hide it. — [Souls PR #26](https://github.com/pa-research/Souls/pull/26)

### Inferences
- **Swaps**: use tap-to-select then tap-target as the primary interaction (select the drawn card, then tap one of your 4 cards, or tap an opponent card for a special-power swap). Drag can be an optional shortcut. Tapping works one-handed, is accessible, and avoids a finger hiding the target. Show the pending action as a banner, e.g. "Choose a card to replace".
- **Snap**: a race action. Give it a large, fixed-position button or a long-press on the discard pile, not a small target.
- **Safe areas**: use CSS `env(safe-area-inset-*)` with `viewport-fit=cover` for a PWA, and keep the HUD inside the insets.
- **Haptics**: `navigator.vibrate` is supported on Android Chrome but not on iOS Safari (from general knowledge; not verified this session).

### Gaps
- I did not retrieve NN/g or Steven Hoober thumb-zone data or primary Apple/Material pages.
- The web Vibration API support status was not verified this session.

## Part B4 — Communicating turn state, timers and pending actions; accessibility

### Takeaway
I found little on turn-state UX in this pass. For accessibility, the established pattern is double-coding: never rely on color alone. UNO's ColorADD deck and UNO! mobile's "Beyond Colors" shapes are the standard examples.

### Cited Findings
- Mattel's UNO ColorADD deck keeps the colors but adds ColorADD symbols, so players with any type of color-vision deficiency can tell cards apart. Red and green are the most commonly confused pair, among about 350M people with color blindness worldwide.
  - Sources: [The Dieline](https://thedieline.com/blog/2017/9/26/the-first-card-game-for-the-colorblind-is-here-meet-uno-coloradd/) (2017, older), [Sustainable Brands](https://sustainablebrands.com/read/marketing-and-comms/mattel-coloradd-launch-first-ever-inclusive-uno-deck-for-the-colorblind)
- UNO! mobile's "Beyond Colors" update added uniform shapes (squares, triangles) to the card colors. — [Pocket Tactics](https://www.pockettactics.com/uno-mobile/beyond-colors)
- Four-color poker decks divide players. One forum user notes orange and green can disappear at small sizes, which matters for small UI icons. — [Poker Chip Forum](https://www.pokerchipforum.com/goto/post?id=2263717) (anecdotal)
- BGA: never make required information hover-only. — [BGA docs](https://en.doc.boardgamearena.com/Your_game_mobile_version)

### Inferences
- **Turn state** should be signaled through several channels at once: a glowing or animated ring around the active seat, an avatar progress ring for the timer, a top banner ("Your turn — draw a card"), an optional haptic, a sound, and an `aria-live="polite"` announcement.
- **Pending actions** (e.g., "Peek at an opponent card", "Choose a card to swap") should appear as a persistent instruction chip with a Cancel option, and only valid targets should be highlighted.
- **Suits**: offer an optional four-color deck and keep the suit glyphs large. Card values matter in Cambio (e.g., red kings), so color must never be the only cue.
- **Motion and text**: honor `prefers-reduced-motion` by turning flips and deals into cross-fades. Size HUD text in rem so it follows OS text scaling, and keep a 2D/flat fallback view.

### Gaps
- No sources were retrieved on `prefers-reduced-motion` handling in games, turn-timer UX studies, or Game UI Database examples. A follow-up pass is needed for these, and for primary Apple HIG/Material pages and NN/g.
