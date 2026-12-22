# Web-native 3D frameworks for a hyperrealistic multiplayer card table (Cambio), 2025–2026

Scope: Three.js, React Three Fiber (R3F) and its ecosystem, Babylon.js, PlayCanvas, hybrid canvas+DOM designs, and a 2.5D CSS-3D fallback. Context: a Go server owns the rules and pushes JSON state over WebSocket. The client only renders and handles input. Targets are mobile Safari/Chrome/PWA and desktop. Today's client is about 6k lines of vanilla JS with no build step.

Research date: 2026-10-31. **Measured** marks numbers I produced myself in a scratch project (method in Q1). Everything else is cited. Sources older than 2025 are flagged.

---

## Q1. Bundle size, WebGL2 vs WebGPU, and iOS Safari WebGPU

### Takeaway
Plain Three.js is the lightest real 3D option at about 130 KB gzipped for a minimal PBR scene. R3F adds React and brings it to about 309 KB. Babylon (about 433 KB) and PlayCanvas (about 503 KB) are 3–4× heavier. WebGPU now ships by default in every major browser, including iOS/iPadOS Safari 26 (September 2025). Every engine still falls back to WebGL2, so a card table can treat WebGPU as optional.

### Cited Findings
**Measured minimal-scene bundles.** Method: esbuild 0.28.2 with `--bundle --minify --format=esm` and production NODE_ENV, then gzip -9. Each test is one box mesh, a PBR material, a light, a camera and a render call. Versions came from npm on 2026-10-31.
| Stack (version) | min | gzip |
|---|---|---|
| three 0.187.0, `WebGLRenderer` + MeshStandardMaterial + Raycaster | 525 KB | **130 KB** |
| three 0.187.0, `three/webgpu` WebGPURenderer + MeshStandardNodeMaterial | 799 KB | **216 KB** |
| R3F 9.8.2 + React 19.3.1 + react-dom (minimal Canvas + mesh) | 1,130 KB | **309 KB** |
| R3F + drei 10.7.9 (Environment, ContactShadows, Html, RoundedBox, useTexture) + @react-three/postprocessing 3.2.2 (EffectComposer, Bloom, N8AO, SMAA) + @react-spring/three 10.1.2 | 1,556 KB | **505 KB** |
| @react-three/rapier 2.2.0, including R3F/React (Rapier WASM inlined as base64) | 2,663 KB | **939 KB**, so Rapier alone adds about 630 KB gz. The raw `rapier_wasm3d_bg.wasm` is 1.57 MB (583 KB gz). |
| @babylonjs/core 9.33.1, deep ES imports (Engine, Scene, ArcRotateCamera, HemisphericLight, CreateBox, PBRMaterial) | 1,864 KB | **433 KB** |
| @babylonjs/core 9.33.1 full barrel import | 8,201 KB | 1,831 KB |
| playcanvas 2.23.3 (Application + render box) | 1,965 KB | **503 KB** |
| gsap 3.15.0 (tweening) | 69 KB | 26 KB |
— local measurement; packages: [three](https://www.npmjs.com/package/three), [@react-three/fiber](https://www.npmjs.com/package/@react-three/fiber), [@babylonjs/core](https://www.npmjs.com/package/@babylonjs/core), [playcanvas](https://www.npmjs.com/package/playcanvas), [@react-three/rapier](https://www.npmjs.com/package/@react-three/rapier)

- R3F's minimal bundle includes nearly all of three, because R3F's catalogue references the whole THREE namespace. The about 179 KB gap between R3F and raw three is mostly React plus that wider import. (Inference from the measurements above.)
- PlayCanvas markets "tree-shakable ES Modules keep your bundle size minimal" but publishes no KB figure. Measured, the minimal app is still about 0.5 MB gz. — [PlayCanvas Engine](https://playcanvas.com/products/engine)
- Babylon 8.0 (2025-03-27) added WGSL versions of all core shaders. Before that, WebGPU builds had to ship a GLSL→WGSL converter of more than 3 MB, which Microsoft says roughly doubled the download. — [Announcing Babylon.js 8.0 (Microsoft)](https://blogs.windows.com/windowsdeveloper/2025/03/27/announcing-babylon-js-8-0/)
- Babylon 9.0 (2026-03-26) added clustered lighting on both WebGPU and WebGL2, textured area lights, volumetric lighting, Frame Graph, OpenPBR (alpha), SDF text and an outline renderer. — [Announcing Babylon.js 9.0](https://blogs.windows.com/windowsdeveloper/2026/03/26/announcing-babylon-js-9-0)
- Three.js release cadence: r182 (2025-12-10), r183 (2026-02-18), r184 (2026-04-16), r185 (2026-06-25), r186 (2026-09-08). Releases arrive every 8–11 weeks. npm had 0.187.0 on 2026-10-31. WebGPURenderer needs only `import from 'three/webgpu'`, falls back to WebGL2 automatically, and needs `await renderer.init()`. r184 brought TSL and node materials to WebGLRenderer through a compatibility layer, and r186 dropped the minified builds and deprecated the CJS build. — [Utsubo: What's new in Three.js 2026](https://www.utsubo.com/blog/threejs-2026-what-changed) (vendor blog)
- Utsubo reports WebGPU is "not always faster": forum users have seen WebGPURenderer run slower than WebGLRenderer in some scenes, and the main wins are many draw calls and compute. — [Utsubo](https://www.utsubo.com/blog/threejs-2026-what-changed)
- Several secondary blogs call WebGPURenderer "production-ready since r171", but I did not verify that against the official release notes. — [Utsubo migration guide](https://www.utsubo.com/blog/webgpu-threejs-migration-guide)
- WebGPU on by default, per browser: Chrome/Edge desktop since 113. Chrome Android since 121 on Android 12+. Firefox since 141 on Windows and 145 on macOS Apple Silicon, but still behind a flag on Android and Linux. Safari 26 (Sept 2025) on macOS, iOS, iPadOS and visionOS. — [Utsubo](https://www.utsubo.com/blog/threejs-2026-what-changed); [gpuweb Implementation Status](https://github.com/gpuweb/gpuweb/wiki/Implementation-Status)
- WWDC25 announced WebGPU for Safari 26 on every Apple platform. Because all iOS browsers must use WebKit, every iOS browser gets it. — [AppDeveloperMagazine: WebGPU in iOS 26](https://appdevelopermagazine.com/webgpu-in-ios-26/)
- Earlier reports that WKWebView had WebGPU enabled but no GPU access come from the iOS 18 era, before Safari 26. This matters if the PWA is ever wrapped as a native app. — [Apple Dev Forums](https://developer.apple.com/forums/thread/770862) (older, 2024–25)
- PlayCanvas renders with WebGL2 by default and lets you opt into WebGPU via `createGraphicsDevice`, with automatic WebGL2 fallback. Engine v2.15 (Jan 2026) improved both backends. — [PlayCanvas supported browsers](https://developer.playcanvas.com/user-manual/engine/supported-browsers.md); [Radiance Fields: PlayCanvas 2.15](https://radiancefields.com/playcanvas-releases-engine-version-2.15)

### Inferences
- A card table has roughly 30–60 draw calls, no compute work and simple shaders, so WebGPU's CPU savings bring little benefit. Start on WebGL2 (`WebGLRenderer`). Move to `three/webgpu` only if TSL-only features are needed, since it costs about 86 KB gz more and has had some reports of being slower.
- Users on iOS below 26 and on Firefox Android still need WebGL2, so the WebGL2 path must remain first-class whatever renderer is chosen.
- If load time on mobile networks is a priority, raw three plus a small tween library (about 160 KB gz) is roughly 3× smaller than Babylon or PlayCanvas. The real cost will be textures and HDRIs (see Q2), not the JS.

### Gaps
- I found no official, maintained gzip figures for any of these engines. The measurements here are synthetic minimal scenes. Real apps add loaders (GLTF/KTX2/DRACO), which can add tens of KB.
- I found no published statistic for the share of iOS devices on 26+ as of late 2026.

---

## Q2. PBR, HDRI/environment lighting, shadows, postprocessing, and mobile cost

### Takeaway
All four engines offer full metallic-roughness PBR, image-based lighting from HDR or EXR environments, and shadow maps. The R3F/drei layer is the fastest route to a "product-shot" look, through `<Environment>`, `<ContactShadows>`, `<AccumulativeShadows>` and N8AO via @react-three/postprocessing. On phones the main levers are a capped DPR, baked or accumulated shadows on a static table, and half-resolution AO.

### Cited Findings
- `AccumulativeShadows` has "zero performance impact after all frames have accumulated". `frames` trades quality against accumulation time, and `limit` caps re-accumulation in scenes that move. — [drei docs: AccumulativeShadows](https://drei.docs.pmnd.rs/staging/accumulative-shadows)
- `ContactShadows` re-renders every frame by default (`frames = Infinity`). Docs recommend `frames={1}` for static objects. Higher resolution and blur raise the GPU cost. — [angular-three soba ContactShadows (drei port docs)](https://angularthree-docs-next.netlify.app/reference/soba/staging/contact-shadows)
- N8AO (SSAO) settings:
  - Half-resolution mode for performance-critical apps.
  - A "Performance" preset (8 AO samples, 4 denoise samples) aimed at mobile and low-end iGPUs, and a "Low" preset (16 samples) for high-end mobile.
  - Turning off depth-aware upsampling gives a "2x–4x" speed-up.
  - Hardware MSAA does not work with AO, so SMAA is recommended.
  - Transparent objects are rendered twice.
  — [n8ao GitHub](https://github.com/N8python/n8ao); [react-postprocessing N8AO docs](https://react-postprocessing.docs.pmnd.rs/effects/n8ao)
- One forum user reports pmndrs `postprocessing` runs much faster than three's built-in EffectComposer for AO (anecdotal). — [three.js forum: Best SSAO](https://discourse.threejs.org/t/best-ssao-that-is-on-par-with-sketchfab-quality-performance/54284) (older thread, 2023)
- Babylon 8.0 added IBL shadows and area lights. 9.0 added clustered lighting, textured area lights and volumetric lighting. — [Babylon 8.0](https://blogs.windows.com/windowsdeveloper/2025/03/27/announcing-babylon-js-8-0/); [Babylon 9.0](https://blogs.windows.com/windowsdeveloper/2026/03/26/announcing-babylon-js-9-0)
- Three r184 added FSR 1 and TAAU upscaling nodes in TSL, which let you render at low resolution and upscale (WebGPU/node path). — [Utsubo](https://www.utsubo.com/blog/threejs-2026-what-changed)
- iOS memory and context loss:
  - Forum reports of "WebGL: context lost" on iOS 17 with `setPixelRatio(window.devicePixelRatio)`. A pure WebGL test also failed, which points to WebKit rather than three.js.
  - A tab crash on iOS 18.2 was fixed with `antialias:false` and `powerPreference:'default'`.
  - Safari reloads the tab silently when it exceeds the per-tab memory limit.
  — [three.js forum iOS 17 context lost](https://discourse.threejs.org/t/three-js-broken-on-ios-17-with-context-lost/58025) (2023); [three.js forum iOS 18.2](https://discourse.threejs.org/t/ios-18-2-causing-webgl-error/75143) (late 2024); [Unity forum iOS memory](https://discussions.unity.com/t/webgl-memory-increment-issue-and-crash-on-ios/894771) (older)
- Community heuristic for draw-call budgets: under about 100 on mobile and under about 300 on desktop. drei's `PerformanceMonitor`, `AdaptiveDpr` and `AdaptiveEvents` scale quality down at runtime. — [community R3F skill guide](https://playbooks.com/skills/anthemflynn/ccmp/react-three-fiber) (non-authoritative)
- Luddo House, a 3D multiplayer board game built with R3F (Oct 2026), ships "quality presets that step down automatically on slower devices" across five themed room environments, on mobile and desktop. — [three.js forum showcase](https://discourse.threejs.org/t/luddo-house-multiplayer-luddo-at-a-3d-table/95356)

### Inferences
- Recommended "hyperreal" recipe for phones:
  - Felt, wood and card PBR materials with KTX2/Basis-compressed textures of at most 2K.
  - Lighting from one prefiltered HDRI (PMREM).
  - One directional light whose shadow map is updated only while cards move. Alternatively, AccumulativeShadows or baked table shadows plus per-card ContactShadows with `frames` limited.
  - DPR capped at 1.5–2.
  - SMAA instead of MSAA.
- Optional desktop tier: N8AO at half resolution, light bloom on foil or glossy cards, and depth of field focused on the active hand.
- DoF and SSAO are full-screen passes whose cost scales with pixel count. On a 3× DPR iPhone they are the first effects to drop, which the adaptive-quality pattern handles.
- The scene is mostly static between moves, so on-demand rendering (R3F `frameloop="demand"`, or render-on-change in vanilla) should save a lot of battery. This is standard practice, but I found no Cambio-like benchmark.

### Gaps
- I found no measured mobile frame-time numbers for bloom, DoF or SSAO in 2025–26 sources, and no head-to-head PBR quality comparison across engines.
- I found no current authoritative WebKit documentation on per-tab GPU memory limits. The evidence is forum anecdotes.

---

## Q3. Card animation: tweening vs physics

### Takeaway
Use tweens or springs for flip, deal, slide and arc moves. They are deterministic, cheap, easy to interrupt and simple to drive from server state events. Physics (Rapier, Ammo, Havok) costs about 0.6 MB gz of WASM and gives non-deterministic results that fight a server-authoritative layout. It only makes sense as optional decoration, such as a tossed discard settling.

### Cited Findings
- Rapier via @react-three/rapier: 583 KB gz raw WASM, and about 630 KB gz added to the bundle when inlined (measured, see Q1). gsap is 26 KB gz (measured). — [@react-three/rapier](https://www.npmjs.com/package/@react-three/rapier); [gsap](https://www.npmjs.com/package/gsap)
- The `framer-motion-3d` npm package is deprecated ("Package no longer supported"). Motion's own R3F docs pin three 0.137, R3F 8.2.2 and framer-motion-3d 11.2.0, and say it is "currently only compatible with React 18". A three.js forum thread confirms it does not support React 19. — [npm framer-motion-3d](https://npmjs.com/package/framer-motion-3d); [Motion for R3F docs](https://motion.dev/docs/react-three-fiber); [three.js forum](https://discourse.threejs.org/t/r3f-and-animation-replace-motion-3d-and-declarative-approach/80663)
- @react-spring/three 10.1.2 installs alongside R3F 9 / React 19 (measured install). I did not separately verify its official compatibility statement.
- Babylon's Havok has vendor claims of "up to 20x" (Babylon) or "50x" faster than Ammo, but an independent user did not see a 50x gain. Havok needs WASM SIMD and defaults to a 16 MiB heap. — [three.js forum Havok thread](https://discourse.threejs.org/t/anyone-used-the-havok-physics-engine-for-three/53205); [Babylon forum Havok worker](https://forum.babylonjs.com/t/can-we-run-havok-inside-a-web-worker/45037) (2023)
- A tarot-card developer reports a 600 ms flip and a sub-second shuffle feel snappy on phones. — [dev.to tarot component](https://dev.to/jakub_inithouse/building-an-interactive-tarot-card-component-in-react-flip-animations-state-machines-and-78-3a6)

### Inferences
- Suggested model: each card has a target transform computed from server state (slot index, face up or down, owner seat). On every state diff, tween from the current to the target transform along a cubic Bézier arc with a slight lift (y-offset) and a roll of the card's local rotation. Use springs (react-spring, or maath `damp` in `useFrame`) if moves should be retargetable mid-flight. Without React, use GSAP or a hand-rolled `useFrame` damping.
- The game's actions map directly to tweens:
  - "Peek" is a partial lift and tilt toward the owner's camera, not a full flip.
  - "Snap" is a fast slide to the discard pile with a small random yaw, seeded by the server so all clients agree.
  - "Swap" is two crossing arcs at different heights so the cards don't intersect.
- Fake physics gives the realism: slight random rotation on landing, ease-out bounce, and a shadow that softens as the card lifts.

### Gaps
- I found no published benchmark of tween vs physics frame cost for small card counts. At about 54 cards the difference is likely negligible apart from WASM download and init time, but that is unmeasured.

---

## Q4. Picking, raycasting, touch, and drag-to-swap on phones

### Takeaway
R3F has the most ergonomic picking: per-mesh DOM-like pointer events with bubbling and `setPointerCapture`. Vanilla three needs a Raycaster plus your own event routing. Babylon has built-in `scene.pick` and pointer observables. On phones, drag-to-swap works best as a drag onto an invisible table plane with generous slot hit-areas, plus a tap-tap fallback.

### Cited Findings
- R3F events:
  - Supported events: onClick, onDoubleClick, onContextMenu, onWheel, onPointerDown/Up/Move/Over/Out/Enter/Leave, and onPointerMissed on the canvas.
  - Events go to the nearest hit first, then bubble through ancestors, then reach the next object behind. Objects are pointer-transparent by default unless `stopPropagation` is called.
  - Dragging uses `e.target.setPointerCapture(e.pointerId)`. Multiple simultaneous pointers are not yet supported.
  - Fiber raycasts only on user interaction by default.
  - `eventSource` lets the canvas and DOM overlays share one event root.
  — [R3F Events docs](https://r3f.docs.pmnd.rs/api/events)
- Babylon's Inspector selects meshes by picking in the viewport, which shows that picking is built in. Its runtime API is `scene.pick` and pointer observables. — [Babylon Inspector docs](https://doc.babylonjs.com/toolsAndResources/inspectorv2)

### Inferences
- Because R3F doesn't support multiple simultaneous pointers, two-finger gestures such as pinch-zoom need `@use-gesture/react` or custom handling. Single-finger drag-to-swap is fine.
- Mobile UX recommendations:
  - Enlarge hit targets with invisible proxy meshes slightly bigger than each card.
  - Raycast the drag against a horizontal plane at table height, not against cards.
  - Snap to the nearest legal slot.
  - Add haptics (`navigator.vibrate`) on Android only, since iOS Safari lacks it.
  - Set `touch-action: none` on the canvas.
- The server is authoritative, so a drag should send intent ("swap A↔B"). The client shows an optimistic tween and reconciles with the server's next state.

### Gaps
- I found no published measurements of touch latency or raycast cost per framework for small scenes.

---

## Q5. Hybrid canvas + DOM overlay, drei `<Html>`, and accessibility

### Takeaway
Best practice is a WebGL canvas for the table with ordinary DOM or React for menus, HUD, chat, timers and the "Call Cambio" button. drei `<Html>` can pin DOM labels such as names and score bubbles to 3D positions. Accessibility has to live in the DOM layer, because canvas content is invisible to screen readers.

### Cited Findings
- drei `<Html>` behaviour:
  - Projects real HTML (any HTMLDivElement props) onto a 3D position.
  - `transform` mode uses CSS `matrix3d` and "can look blurry on some devices".
  - `occlude` hides the element behind geometry by setting opacity. `occlude="blending"` makes it truly depth-occluded, but it is only correct for rectangles unless a `geometry` prop is given.
  - Also offers `portal`, `zIndexRange` and `distanceFactor`.
  - The docs do not cover accessibility or performance.
  — [drei Html docs](https://drei.docs.pmnd.rs/misc/html)
- R3F `eventSource` lets a shared parent receive events for both the canvas and DOM overlays. — [R3F Events](https://r3f.docs.pmnd.rs/api/events)
- Durak 3D renders the table, cards and trump in three.js instead of flat HTML, as "purely a presentation layer over the same synced-store schema". That is the same split as Cambio's server JSON → renderer. — [Durak 3D](https://poe-tiles.quora-913.workers.dev/tile/poe/durak-3d) (low-authority source)

### Inferences
- Accessibility plan:
  - Keep a visually hidden DOM mirror of the game state, with an ARIA live region announcing turns and actions.
  - Provide keyboard-focusable buttons per card slot ("Your card 2, face down") that trigger the same intents as touch.
  - Honour `prefers-reduced-motion` by shortening tweens and disabling DoF and camera moves.
- Limit the number of `<Html occlude>` instances. Up to 6 player nameplates is fine. Avoid one per card, because each adds per-frame projection and DOM style writes. This is an inference, since the docs give no costs.
- Cambio's existing 6k lines of vanilla JS UI (menus, lobby, chat) could stay as a DOM overlay while only the table moves to WebGL. That is the lowest-risk migration path.

### Gaps
- I found no published accessibility guidance specific to WebGL card games, and no measurements of `<Html>` cost.

---

## Q6. Developer experience (R3F, TypeScript/Vite/HMR, PlayCanvas editor vs engine, Babylon Inspector)

### Takeaway
R3F maps best onto "server JSON → view": cards become a pure function of state, with keyed `<Card>` components animating to their targets. It needs React, a bundler (Vite) and TypeScript, which is a big change from today's no-build vanilla JS. Vanilla three works with import maps and no build step. Babylon has the best built-in debugging tools (Inspector, Playground). PlayCanvas's strength is its hosted visual Editor, and it now has a React wrapper too.

### Cited Findings
- R3F v9 is the React 19 compatibility line. Pair it with drei v9+ (npm now has drei 10.7.9) and rapier v2. R3F v8 is for React 18. — [R3F v9 migration guide](https://r3f.docs.pmnd.rs/tutorials/v9-migration-guide); measured versions on npm.
- Babylon Inspector V2 (`@babylonjs/inspector`, from 8.49.0) offers a scene explorer, property panes, stats, and bone/physics viewers. It can pop out into separate windows, and `scene.debugLayer.show()` still works. — [Babylon Inspector V2 docs](https://doc.babylonjs.com/toolsAndResources/inspectorv2)
- PlayCanvas React (`@playcanvas/react`, npm 0.11.7) is "a thin React wrapper around the PlayCanvas API" that exposes the full engine, including physics and splats. PlayCanvas says choosing between the Editor and engine/React is "a matter of preference": the Editor is a browser-based visual tool, and React suits code-centric apps. Snap's "Snap AI" text-to-3D app is cited as a production user. — [PlayCanvas blog: Declarative 3D with PlayCanvas React](https://blog.playcanvas.com/declarative-3d-with-playcanvas-react); [PlayCanvas React docs](https://developer.playcanvas.com/user-manual/react/)
- Three r186 deprecated the CommonJS build and removed the minified builds, so ESM/bundler-first is the norm. — [Utsubo](https://www.utsubo.com/blog/threejs-2026-what-changed)

### Inferences
- How R3F maps the state: `state.players[i].cards[j]` becomes `<Card key={card.id} target={slotTransform(i,j)} faceUp={...}/>`, and React reconciliation plus springs animate every change. Stable card IDs from the Go server are essential, otherwise React remounts cards instead of moving them.
- Vanilla three with a small hand-written `syncFromState(json)` diff is fewer than about 300 lines and needs no build step. It keeps the current architecture but loses drei's conveniences (Environment, ContactShadows, Html), which would have to be reimplemented or imported from `three/addons`.
- Babylon and PlayCanvas Editor workflows suit scenes with many assets. A single-table card game gains little from a hosted editor and would add vendor-workflow lock-in.

### Gaps
- I did not check hot-module-reload edge cases for R3F (for example, state loss in `useFrame` closures) or PlayCanvas Editor pricing in 2026.

---

## Q7. 2.5D CSS-3D (perspective + rotateX table) as a lightweight alternative or fallback

### Takeaway
A CSS-3D table (`perspective` on the container, `rotateX(~40–55deg)` on the table, `preserve-3d` cards with `backface-visibility:hidden` faces) costs zero KB of engine code. It gives convincing flips and slides and runs on the compositor when only transform and opacity animate. It cannot do real lighting, soft shadows, reflections or depth of field, and Safari has long-standing preserve-3d and backface quirks. It works as a fallback or low-power mode, but not as the hyperreal target.

### Cited Findings
- Apple's own archived CardFlip sample uses `-webkit-transform-style: preserve-3d` on the card and `-webkit-backface-visibility: hidden` on the faces. — [Apple CardFlip.css](https://developer.apple.com/library/archive/samplecode/CardFlip/Listings/CardFlip_css.html) (old sample)
- Safari quirks:
  - A card's back face disappeared in Safari 15.6 but rendered in Chrome 131. The fix was giving the root its own 3D context with `preserve-3d`.
  - Putting `preserve-3d` on the main container, rather than only on the faces, fixed flicker.
  - `overflow:hidden` breaks 3D context.
  — [Notion write-up: Card flip Safari](https://mellow-ethernet-69e.notion.site/Card-flip-Safari-19c8cd3d67e98044bcadd6bca5a9aea5); [GitHub nnattawat/flip #39](https://github.com/nnattawat/flip/issues/39)
- Adding `translateZ(0)` to a parent "for GPU acceleration" can break the 3D flip context in Safari (anecdotal, unverified). — [Volcengine forum](https://www.volcengine.com/article/458177)
- A single-file vanilla Klondike solitaire uses CSS 3D (preserve-3d, rotateY) and scales for mobile. — [jhatzimalis/solitaire](https://github.com/jhatzimalis/solitaire)

### Inferences
- How realistic it can look: layered box-shadows and a CSS-gradient specular sweep during flips can fake lighting, and a felt texture with a vignette on the table plane sets the scene. That reads as "premium 2.5D", like mobile solitaire apps, but not photoreal.
- Performance risks:
  - Many large box-shadows or filters.
  - Animating non-transform properties.
  - Too many composited layers on low-RAM iPhones.
- Practical fallback strategy: keep the same state-to-target-transform logic and emit either a three.js Object3D transform or a CSS `matrix3d`. One layout and tween module then drives both renderers. Choose the CSS path when WebGL2 fails, on context loss, under reduced-motion or low-power preferences, or when the user picks "lite".

### Gaps
- I found no measured mobile FPS benchmarks for CSS-3D card animations, and no WebKit documentation on layer-count limits.

---

## Q8. Notable shipped examples and showcases

### Takeaway
There are few public, well-documented examples of hyperreal 3D web card games. The closest are R3F-built board-game tables. Product configurators are the main proof that browser PBR looks good.

### Cited Findings
- **Luddo House** (Oct 2026): a multiplayer Ludo game at a 3D table built with R3F, drei and three. It has five themed rooms, glass, marble and wood pieces, a physical tumbling die, seated, overhead and table cameras, auto-downgrading quality presets, private room links, and a TV "party mode" with phones as controllers. — [three.js forum showcase](https://discourse.threejs.org/t/luddo-house-multiplayer-luddo-at-a-3d-table/95356)
- **Durak 3D**: a two-player card game whose table and cards are rendered in three.js as a presentation layer over synced state. — [Durak 3D](https://poe-tiles.quora-913.workers.dev/tile/poe/durak-3d) (low-authority host)
- **Snap AI**: a text-to-3D app in production on PlayCanvas React. — [PlayCanvas blog](https://blog.playcanvas.com/declarative-3d-with-playcanvas-react)
- **Erth Poker with Friends**: a browser multiplayer Hold'em game. A Three.js stack is implied but unconfirmed. — [seeles.ai listing](https://www.seeles.ai/games/casual/erth-poker-with-friends) (unverified)

### Inferences
- The Luddo House approach is the most transferable template for Cambio: R3F, themed HDRI rooms, adaptive quality, link-based rooms, and a phone-friendly camera.

### Gaps
- I found no authoritative showcase of a Babylon.js or PlayCanvas card game in 2025–26, and no major commercial 3D web card game with documented tech. The well-known Babylon and PlayCanvas showcases (configurators, games) were not verified in this pass.
