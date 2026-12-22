# Hyperrealism vs. Mobile Performance for a 3D Browser Card Game (Cambio), 2025–2026

Scope: what "hyperrealistic" can realistically mean for a WebGL/WebGPU (Three.js / R3F) card game on phones and desktop, which techniques are worth their cost, the mobile budgets that limit them, where to get assets and under what licenses, reference games, and where realism starts to hurt UX. Research date: 2026-10-31. Source quality is mixed. Official docs (WebKit, pmndrs, Khronos, Poly Haven, ambientCG) are reliable. Many numeric "budgets" come from blogs and are flagged as such.

## Realism techniques and their mobile cost

### Takeaway
On mobile, the realism a card table needs (believable felt, wood, card stock, soft grounded shadows, filmic but colour-true tone mapping) comes mostly from precomputed work: an HDRI environment map, baked or once-accumulated shadows and AO, and well-authored PBR textures. Per-frame effects (real-time soft shadow maps, DOF, heavy post-processing, many dynamic lights) are where phones lose frames.

### Cited Findings
- **Lights are expensive. Bake them.** Use as few direct lights as possible. Hide lights with `visible=false` / `intensity=0` rather than adding or removing them, which forces shader recompiles. "Bake lighting and shadow maps" to cut live lights. — [Discover three.js Tips & Tricks](https://discoverthreejs.com/tips-and-tricks/) (undated, older guide, but still accurate)
- **Shadow maps:** keep the shadow frustum and texture as small as possible, update the shadow map only when the scene changes, and avoid point-light shadows (they render 6 times). — [Discover three.js](https://discoverthreejs.com/tips-and-tricks/)
- **Soft shadows on mobile:** academic work found that even small-kernel PCF soft shadows gave "unacceptable framerates on mobile GPUs" (2014, old but directionally relevant). — [Variable penumbra soft shadows for mobile devices (SciTePress 2014)](https://www.scitepress.org/Papers/2014/46669)
- **Drei AccumulativeShadows:** a planar shadow catcher that accumulates soft shadows and has "zero performance impact after all frames have accumulated". It can run temporally (cheaper, over time) or instantly (more expensive). — [drei docs: AccumulativeShadows](https://drei.docs.pmnd.rs/staging/accumulative-shadows)
- **Drei ContactShadows:** "a rather expensive effect". For static objects, limit it, e.g. `frames={1}` to render once. It only produces a flat ground shadow of convex meshes. Forum advice prefers AccumulativeShadows for realism. — [drei ContactShadows docs (mirror)](https://cdn.jsdelivr.net/npm/glodrei@0.0.2/docs/staging/contact-shadows.mdx); [three.js forum: ContactShadows rotation](https://discourse.threejs.org/t/contactshadows-rotation/59417)
- **Tone mapping:** three.js has AgX tone mapping (added to WebGLRenderer via PR #27366, with gamut mapping added in #27413). AgX Base is "less saturated than ACES Filmic by design" and is close to Blender's implementation. Blender's "Looks" were not available in three.js at the time. — [three.js PR #27366](https://github.com/mrdoob/three.js/pull/27366); [three.js forum: Is AgX implemented correctly?](https://discourse.threejs.org/t/is-agx-tonemapping-implemented-correctly/60609)
- **Khronos PBR Neutral** (released May 16, 2024): designed so the base colour of a shiny dielectric facing the camera under white light is "exactly reproduced in the output render" for base-colour channels between 0.08 and 0.8, with no hue shifts. Adopted at launch by Filament, Babylon.js, model-viewer and Three.js, where it is called "Khronos Neutral" (`NeutralToneMapping`). — [Khronos press release](https://khronos.org/news/press/khronos-pbr-neutral-tone-mapper-released-for-true-to-life-color-rendering-of-3d-products); [KhronosGroup/ToneMapping README](https://github.com/KhronosGroup/ToneMapping/blob/main/PBR_Neutral/README.md); Blender also added it: [Blender PR #118936](https://projects.blender.org/blender/blender/pulls/118936)
- **Antialiasing:** keep the built-in MSAA. It is "extremely cheap even on low-power mobile devices", while post-process FXAA/SMAA passes cost frame rate. — [Discover three.js](https://discoverthreejs.com/tips-and-tricks/)
- **Post-processing:** keep it minimal on mobile. One guide suggests running bloom at half resolution (blog-grade source). — [digitalstrategyforce: optimizing three.js for mobile](https://digitalstrategyforce.com/journal/how-do-you-optimize-threejs-performance-for-mobile-devices/)
- **HDR in Safari 26:** HDR images are supported, "including images in WebGPU Canvas". The `dynamic-range-limit` CSS property (`standard` / `no-limit`) controls HDR brightness next to SDR content. — [WebKit: Safari 26.0 features](https://webkit.org/blog/17333/webkit-features-in-safari-26-0/)
- **Haptics:** iOS Safari does not support `navigator.vibrate()`. The common workaround toggles a hidden `<input type="checkbox" switch>` (Safari 17.4+), which fires the Taptic Engine. It is an unofficial hack that Apple could stop supporting. Android Chrome supports `navigator.vibrate()`. — [azukiazusa: iOS Safari WebHaptics](https://azukiazusa.dev/en/blog/ios-safari-web-haptics); [web_haptics package docs](https://pub.dev/documentation/web_haptics/latest/)

### Inferences
- The best quality-per-cost setup for Cambio: an HDRI (PMREM-filtered, low-res, e.g. 1k) for IBL and reflections on card sheen and the wood rail. One directional key light at most, or none with all lighting baked into the table. Table AO and lighting baked into the felt/wood textures. Card shadows from AccumulativeShadows that re-accumulate only after a card move ends, or cheap per-card blob or shadow-decal quads under each card.
- Card shadows are the main grounding cue. A blurred, offset dark quad per card that fades and grows as the card lifts is the near-free "contact shadow" that sells physicality, and it is easy to instance.
- Choose Neutral if accurate card-face colour matters (red suits, brand colours). AgX gives a more cinematic, desaturated highlight roll-off. ACES tends to oversaturate and hue-shift reds, which matters for hearts and diamonds. This is from the design intent described in the sources, not a measured comparison.
- DOF is the riskiest effect: it costs a full-screen pass and blurs cards players need to read. A static, baked-in vignette or a shallow fake blur on the far table edge only is safer.
- Card bend: a vertex-shader bend on a subdivided plane (e.g. 8–16 segments along the long axis) is cheap. Bevelled edges can come from a thin box or rounded-rect extrusion. With 52 cards, the triangle count stays trivial (an inference: no source benchmarked it).
- Sound (card slide, flick, snap, felt thuds) and haptics are realism multipliers that cost nearly no GPU. On iOS, haptics need the fragile switch hack, so treat them as progressive enhancement.

### Gaps
- No source gave a mobile benchmark comparing ContactShadows and AccumulativeShadows, or measuring PMREM/HDRI cost on phones.
- I did not verify the exact three.js release in which `NeutralToneMapping` landed (often cited as r162).
- No primary sources on subtle camera motion (idle sway or breathing camera) as a realism technique in card games.

## Faking realism cheaply (compression, baking, instancing, card faces)

### Takeaway
GPU texture compression (KTX2/Basis) and geometry compression (meshopt/Draco), plus a single card-face atlas and instancing or batching, are the standard ways to fit a realistic table into mobile memory and draw-call budgets.

### Cited Findings
- **Texture memory:** JPG/PNG compress on disk, not in VRAM. A JPG uses the same GPU memory as a PNG of the same dimensions. Use the smallest textures you can, in power-of-two sizes for mipmaps and repeat wrapping. — [Discover three.js](https://discoverthreejs.com/tips-and-tricks/)
- **Uncompressed baseline:** a 2048×2048 RGBA texture takes 16 MB of GPU memory however small the PNG is. Vendor sources claim KTX2/Basis cuts texture memory about 4–8× because data stays compressed on the GPU (transcoded to ASTC/ETC2/BC). These are vendor marketing pages, so treat the figures as indicative. UASTC is recommended for hero textures and normal maps (larger, use Zstd supercompression) and ETC1S for most other textures (smaller, lower quality). — [Cinevva KTX2 compressor](https://app.cinevva.com/tools/ktx2-compressor); [web-engine-dev texture compression docs](https://web-engine-dev-docs.pages.dev/packages/infrastructure/texture-compression)
- **Tooling:** the glTF-Transform CLI provides `optimize`, `etc1s`, `uastc` (KTX2 + Basis), `meshopt` (geometry and animation) and `draco` (geometry only) commands, plus texture resize. Its docs warn that "Defaults in the optimize command may not be ideal for all scenes" and recommend running `inspect` first. — [glTF-Transform CLI](https://gltf-transform.dev/cli)
- **Card-face atlas:** a shipped three.js multiplayer card game (Slap) found that one image holding all card faces cut texture requests from 52 to 1. — [CodaBool: Multiplayer browser card game](https://codabool.vercel.app/blog/28)
- **Procedural atlas:** VelvetShuffle (three.js showcase, Apr 20, 2026) generates card graphics as a procedural atlas with "no external texture files" and lists on-demand rendering as a highlight. — [three.js forum: VelvetShuffle](https://discourse.threejs.org/t/velvetshuffle-a-clean-solid-starter-for-card-games-including-original-mini-games/91127)
- **Instancing:** `InstancedMesh` renders many copies in a single draw call, and resources should be shared, since each mesh is a draw call. — [R3F: Scaling performance](https://r3f.docs.pmnd.rs/advanced/scaling-performance). Newer three.js also has `BatchedMesh`, which is useful when objects need different geometry but share a material (blog-grade source). — [metadesignsolutions: three.js performance](https://metadesignsolutions.com/blog/threejs-performance-optimization-best-practices)
- **On-demand rendering:** R3F `frameloop="demand"` renders only when something changes. Call `invalidate()` after manual mutations. — [R3F: Scaling performance](https://r3f.docs.pmnd.rs/advanced/scaling-performance)

### Inferences
- **Cards:** use one `InstancedMesh` (or `BatchedMesh`) for all 52 cards, with a per-instance attribute holding the atlas UV offset for the face and a shared back texture. That gives 1–2 draw calls for the whole deck. Instancing makes per-card bend harder: drive the bend with a per-instance uniform or attribute in a custom shader (`onBeforeCompile`).
- **Card faces:** generate the atlas at load time from SVG (Canvas2D → `CanvasTexture`). It stays sharp at any DPR and has a tiny download, but it uses uncompressed VRAM (a 4096² RGBA atlas is 64 MB, too large for older iPhones). A 2048² atlas (256×356 per card, 8×7 grid) costs 16 MB uncompressed. Alternatively, pre-bake a UASTC KTX2 atlas offline. Set `anisotropy` high, because cards viewed at grazing angles blur badly without it.
- **Legibility:** use large indices (rank and suit), oversized compared with real cards, in high-contrast sans or slab fonts. Real-card small serif typography does not survive a 40-px-tall card on a phone.
- **Felt and wood:** use tileable CC0 PBR sets (albedo, normal and roughness; skip displacement) compressed to KTX2 at 1k on mobile and 2k on desktop. Pack roughness, metalness and AO into one ORM texture.
- **Matcaps** are an option for a stylized fallback tier, but they break under an environment map and look fake on glossy card stock. Use them only for a "low" quality tier.
- Because Cambio is turn-based, `frameloop="demand"` (render only during animations or interaction) is probably the biggest win for battery and thermals.

### Gaps
- No measured numbers for KTX2 transcode time on mid-range Android, or for Basis transcoder WASM download size.
- No authoritative source compared SVG→canvas atlases against pre-baked KTX2 atlases on mobile.

## Mobile budgets (draw calls, memory, DPR, frame rate, thermals, iOS context loss)

### Takeaway
There is no official budget. Practitioner guidance clusters around tens to low hundreds of draw calls on mobile, DPR capped around 1.5–2, aggressive texture compression, and stable frame pacing with idle headroom (render on demand, 60fps during animation, and a 30fps or adaptive floor). iOS Safari can drop the WebGL context under memory pressure, so the app must handle context loss.

### Cited Findings
- **Draw calls (sources disagree):** pmndrs says "no more than 1000 as the very maximum, and optimally a few hundred or less". — [R3F: Scaling performance](https://r3f.docs.pmnd.rs/advanced/scaling-performance). Blog-grade sources suggest 100–200 on low-end mobile, or under 50 on mobile versus under 200 on desktop. — [digitalstrategyforce](https://digitalstrategyforce.com/journal/how-do-you-optimize-threejs-performance-for-mobile-devices/); [smithery skill page](https://smithery.ai/skills/feliperyba/dev-performance-performance-basics) (low reliability)
- **Pixel ratio:** limit max pixel ratio to 2 or 3 on high-density screens, at the cost of slight blur. — [Discover three.js](https://discoverthreejs.com/tips-and-tricks/). Mobile checklists suggest capping at 1–1.5 and disabling shadows and antialiasing on phones (blog-grade). — [digitalstrategyforce](https://digitalstrategyforce.com/journal/how-do-you-optimize-threejs-performance-for-mobile-devices/)
- **Adaptive quality:** Drei's `PerformanceMonitor` tracks average FPS and fires `onIncline`/`onDecline`/`onChange`, with `flipflops` to stop oscillation and `onFallback` when the limit is hit. Adaptive DPR switches DPR, e.g. between 1 and 2 starting at 1.5. `regress()` lowers quality during interaction. — [R3F: Scaling performance](https://r3f.docs.pmnd.rs/advanced/scaling-performance)
- **Thermals:** higher frame rates and more code execution increase battery drain and heat, which leads to thermal throttling. Unity's guidance is to leave about 35% of the frame budget idle. — [Unity: best practices for profiling game performance](https://unity.com/how-to/best-practices-for-profiling-game-performance)
- **Frame-rate stability:** Android Game Mode FPS throttling (Android 13+) aims to cut battery use through a more stable frame rate. — [Android Developers: FPS throttling](https://developer.android.com/games/optimize/adpf/gamemode/fps-throttling?authuser=2). For low-motion games, locking to 30fps is "a perfectly legitimate design decision". Test for 15–30 minutes of continuous play, because sustained performance after heating is what counts. Throttling losses of 35–45% are cited but unverified. — [abratabia: battery and thermal](https://abratabia.com/mobile-browser-performance/battery-and-thermal.php) (lower reliability)
- **iOS context loss:** a 2025 WebKit bug against iOS 18 reports the WebGL context lost during buffer uploads from running out of memory on iPad, when the same page works on desktop. — [WebKit Bug 289601](https://bugs.webkit.org/show_bug.cgi?id=289601). An older canvas-resize memory leak was fixed around iOS 14.3. — [WebKit Bug 219780](https://bugs.webkit.org/show_bug.cgi?id=219780). Guidance: listen for `webglcontextlost` (call `preventDefault`) and `webglcontextrestored`, then rebuild GPU resources. A claimed 300–400 MB threshold on older iPhones is unverified. — [abratabia: iOS Safari gotchas](https://abratabia.com/mobile-web-games/ios-safari-gotchas.php)
- **WebGPU on iOS:** Safari 26.0 (fall 2025) ships WebGPU on macOS, iOS, iPadOS and visionOS. WebKit says it "supersedes WebGL" and is preferred for new apps, maps to Metal, and avoids WebGL's "significant translation overhead". Three.js, Babylon.js and PlayCanvas work with it. It requires iOS 26 / macOS Tahoe or later, so older iPhones still need WebGL2. — [WebKit: Safari 26.0 features](https://webkit.org/blog/17333/webkit-features-in-safari-26-0/); [WebKit Bug 299237](https://bugs.webkit.org/show_bug.cgi?id=299237)

### Inferences
- **Suggested Cambio budget for a mid-range phone** (author's synthesis, not from a source):
  - Under 30 draw calls: table, rail, instanced cards, shadow quads, UI.
  - Under 100k triangles.
  - Texture VRAM under about 64 MB, with KTX2 everywhere except the card atlas.
  - DPR capped at about 1.5–2, adaptive down to 1.
  - 60fps while animating; render nothing when idle (`frameloop="demand"`).
  - Shadows baked or accumulated, not real-time.
- Use three.js `WebGPURenderer` (auto-falls back to WebGL2) for forward compatibility. A simple card scene gains little from WebGPU, so WebGL2 stays the safe baseline for iOS < 26 devices.
- A turn-based card game naturally sits idle most of the time. On-demand rendering largely removes the thermal problem that continuous-render games face.

### Gaps
- No official Apple-published per-tab WebGL memory limit exists that I could find. The thresholds circulating online are anecdotal.
- No web.dev or Chrome-team article specific to WebGL power or thermal budgets was found.
- No authoritative per-device triangle or texture budget for WebGL on mobile.

## Asset sources and licenses

### Takeaway
Poly Haven and ambientCG are CC0 (no attribution, commercial use fine) and cover HDRIs, felt, fabric, wood and paper PBR materials. Megascans via Fab uses Fab's Standard license, and its free period ended after 2024. Sketchfab licenses vary per model and must be checked one by one.

### Cited Findings
- **Poly Haven:** all HDRIs, textures and models are CC0 ("effectively Public Domain"). Commercial use and redistribution are allowed, with no attribution required. Logos, site renders and copy are not CC0. Scraping or the API need permission or separate API Terms. — [Poly Haven License](https://polyhaven.com/license)
- **ambientCG:** all assets are CC0 1.0, including preview renders. Credit is optional. — [ambientCG license docs](https://docs.ambientcg.com/license). It has more than 2,000 PBR materials (secondary source). — [Cinevva free textures guide](https://app.cinevva.com/guides/free-textures-hdris-materials)
- **Megascans/Fab:** Megascans were free under Fab's Standard license only until the end of 2024. Content acquired is usable forever, but it must be added to your Fab library for the license to apply. — [CG Channel (Oct 2024)](https://www.cgchannel.com/2024/10/epic-games-has-made-megascans-free-to-all-but-only-until-the-end-of-2024/); [80.lv: Megascans no longer free after 2024](https://80.lv/articles/megascans-no-longer-free-after-2024/). Fab Standard licenses (Personal and Professional) both reportedly allow commercial use (forum answer, not Fab's EULA). — [Unreal forums: Fab license](https://forums.unrealengine.com/t/fab-license/2693908)
- **Sketchfab:** licenses differ per model. A comparison site contrasts ambientCG's uniform CC0 with Sketchfab's mixed licensing. — [licenseorg: ambientCG vs Sketchfab](https://www.licenseorg.com/compare/ambientcg-vs-sketchfab)

### Inferences
- For Cambio, take the felt/baize, wood and paper/cardboard materials and a soft interior HDRI from Poly Haven or ambientCG to avoid license risk. Build the table model in Blender (a simple rounded-rect or oval with a rail) and bake AO and lighting there.
- Card faces should be original SVG designs. Avoid copying commercial deck art; standard pip layouts are generic.

### Gaps
- I did not fetch Fab's actual EULA text. Confirm its web-distribution terms (raw textures shipped in a browser bundle can be extracted) before using Fab assets.

## Shipped and showcase reference points

### Takeaway
I found few high-fidelity, shipped 3D browser card games with documented technique. The visible three.js examples (VelvetShuffle, Slap) are stylized and lean on atlases and on-demand rendering. Native references show that "feels real" usually comes from motion and feedback (Balatro), not photorealism.

### Cited Findings
- **VelvetShuffle** (three.js forum showcase, Apr 2026): a card-game starter with a procedural atlas, on-demand rendering, an elliptical fan layout that adapts to hand size, and a mobile and desktop target. It gives no detail on materials or shadows. — [three.js forum](https://discourse.threejs.org/t/velvetshuffle-a-clean-solid-starter-for-card-games-including-original-mini-games/91127)
- **Slap** (three.js + React + websockets multiplayer card game): uses a single texture atlas for card faces. — [CodaBool blog](https://codabool.vercel.app/blog/28)
- **Balatro:** third-party analysis says the visual language is built on a CRT-monitor fiction and credits feedback loops, card physics and score animation for its feel. Cards float and tilt toward the cursor with parallax on foil layers. These claims are not confirmed by LocalThunk. — [blakecrosley.com design guide](https://blakecrosley.com/guides/design/balatro). Its shader system is praised for low hardware overhead. — [Notebookcheck](https://notebookcheck.net/balatro-dev-teases-new-joker-for-upcoming-1-1-update-based-on-gros-michel-cavendish.1206514.0.html). A Reddit IndieDev thread shows the "3D look on entirely 2D cards" approach. — [r/IndieDev mirror](https://nyc1.lr.ggtyler.dev/r/IndieDev/comments/1gdgg3w/achieved_a_3d_look_on_entirely_2d_cards_using)
- **Tabletop Simulator** (native, physics-realistic): realism forces an inspection affordance. Alt-hover gives a temporary enlarged view of a card, and community answers say F toggles a persistent zoom. Users report Alt-zoom only works when the camera is tilted, and on a stack it shows only the top card. Readability is a known problem in VR. — [TTS 105 guide](https://entrogames.substack.com/p/tabletop-simulator-105-navigating-keyboard-shortcuts-and-saving-time); [Steam discussions](https://steamcommunity.com/app/286160/discussions/0/1629664606988558038)

### Inferences
- Treat Balatro as the reference for game feel (squash and stretch, tilt toward the pointer, juicy feedback) and a real-felt table as the reference for materials. Combine "real materials" with "slightly exaggerated motion".
- Every realistic tabletop game needs a "lift and enlarge" interaction on phones (tap and hold to raise a card to the camera), because a physically correct view of the table makes cards too small.

### Gaps
- I found no documented, shipped photoreal browser poker or card game with a postmortem. Awwwards/three.js showcase sites and GDC talks were not reached within budget.
- No data on PokerStars/GGPoker-type native apps' rendering choices.

## When hyperrealism hurts UX, and how games balance it

### Takeaway
Physical accuracy fights legibility on phones: real card proportions, perspective foreshortening, DOF and slow, physically accurate motion all make cards harder to read and the game slower. Successful games keep realistic materials and lighting but cheat on scale, camera angle, typography and timing.

### Cited Findings
- On small screens, layouts that try to show the whole table fail. A Board Game Arena mobile bug reports not being able to see all 6 central-board cards, with no way to scroll. — [BGA bug #79978](https://it.boardgamearena.com/bug?id=79978)
- Browser zoom can make a digital card game's view worse than the default zoom. — [World of Card Games: Too much zoom?](https://worldofcardgames.com/blog/p/too-much-zoom)
- TTS's realistic camera means players depend on zoom-to-inspect, and VR players struggle to read card images. — [Steam TTS discussions](https://steamcommunity.com/app/286160/discussions/0/1629664606988558038)
- A capstone mobile card-game interface arranges cards "to resemble a physical hand" so users can browse, select and interact. — [NAU Decked Out capstone](https://ceias.nau.edu/capstone/projects/CS/2026/DeckedOut_F25/code.html)

### Inferences
- **Cambio-specific:** players' own 4 cards and peeked cards must be readable without zoom. Use a near-top-down camera tilted about 30–50° on phones, with the player's own cards larger and closer to the camera than physical scale implies, and opponents' cards smaller.
- Avoid DOF on gameplay cards. If used, apply it only to the background or environment.
- Keep animation durations snappy (roughly 150–350 ms per deal or flip) with easing and a small overshoot, rather than slow real-world physics. Let users skip or accelerate animations in multiplayer.
- Keep realistic lighting from washing out card faces: card faces should be close to unlit (or an emissive boost) so specular sheen never hides indices, with sheen and roughness showing only at grazing angles or during flips.
- Offer quality tiers (Low: no env-map reflections, blob shadows, DPR 1; High: HDRI IBL, accumulated shadows, DPR 2), driven by `PerformanceMonitor`.

### Gaps
- No user-research data found on realism versus readability preferences in digital card games.
- No primary design statements from Balatro's developer or from top poker apps on this trade-off.
