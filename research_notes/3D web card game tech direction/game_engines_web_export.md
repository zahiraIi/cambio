# Game Engines' Web Export Viability (Unity 6 Web / WebGPU, Godot 4 Web) for Cambio

Researched 2026-10-31. Many numbers come from community forum posts and one secondary aggregator (cinevva.com guides). These are flagged where they appear. Older than 2025 info is marked [OLDER].

## 1. Unity 6 Web: build size, load time, iOS Safari memory and crashes, official mobile stance

### Takeaway
Unity 6 officially supports mobile browsers (iOS Safari 15+, Android Chrome 58+). An empty 3D URP build is about 10.7 MB (Brotli). Aggressive stripping can get it down to about 2–5 MB. The bigger problem is runtime memory. An empty URP build uses about 200 MB of RAM, and iOS Safari silently kills or reloads pages somewhere around 300–500 MB. A Unity client would be roughly 10–100x heavier than the current vanilla-JS frontend, and would carry a real risk of iOS crashes.

### Cited Findings
- **Official support matrix (Unity 6.x / 6.3 LTS manual):** mobile browsers are "iOS Safari 15 and newer" and "Chrome 58 and newer" on Android. The three mobile delivery options are the mobile browser, a WebView inside a native app, or a Progressive Web App (PWA) template. The docs say to use the latest browser versions because "Older versions might have issues that affect performance or prevent Unity content from running." Safari doesn't support IndexedDB for content running in an iframe. The page has no memory guidance and no mobile performance numbers. — [Unity Manual: Web browser compatibility](https://docs.unity.com/en-us/engine/current/manual/platform-specific/webgl/intro/browsercompatibility)
- **Unity's announcement of mobile web support** [OLDER, Nov 30 2023]: iOS/Android browser support was promised for Unity 6 and was enabled by Safari's WebGL2 support. The demo was the 2D *Happy Harvest* sample on an iPhone 15 Pro. Unity said high-end devices from the last 2–3 years worked well. It had not yet published minimum hardware requirements, and I found no published minimum spec in 2025–2026 sources. Unity 6 added a 4 GB Wasm heap, Wasm SIMD and native Wasm exceptions. — [Unity blog: Web runtime updates](https://unity.com/blog/engine-platform/web-runtime-updates-enhance-browser-experience)
- **Load time, only official datapoint** [OLDER, 2023]: the *Ready, Set, Cook!* test on a Pixel 5 at 48 Mbps (global median mobile speed) loaded in 12 s before optimization and 5.5 s after. At 86 Mbps it was 8.2 s → 3.7 s, and at 176 Mbps 6.1 s → 3.6 s. A Coatsink case study reported 25% faster load, click-to-play up from 35% to 58%, and +50% active sessions. — [Unity blog](https://unity.com/blog/engine-platform/web-runtime-updates-enhance-browser-experience)
- **Build sizes, Aras Pranckevičius's gist (Unity 6.0.23, Oct 2024; ex-Unity engineer):**

  | Configuration | Total size | Build time |
  |---|---|---|
  | Default 3D URP template | 10.7 MB (3.7 MB data, 6.9 MB code) | about 6 min |
  | 2D Built-in RP | 7.7 MB | about 4 min |
  | Stripping "High", IL2CPP "Faster (smaller) builds", exceptions off | 4.8 MB | about 2 min |
  | Also removing Input System and Unity UI | 2.3 MB | about 1 min |
  | "Disk size with LTO" | 2.0 MB (0.4 MB data, 1.5 MB code) | 60 s |

  The URP baseline includes unused post-processing assets (blue noise, film grain, SMAA textures). A comment notes that the Unity UI package alone may add about 6 MB to a 2022.3 build. — [aras-p gist](https://gist.github.com/aras-p/740c2d4f9977ce92b7de72b1394dd365)
- **Download size vs. runtime memory (Unity 6000.0.40f1, Mar 2025 forum test):** Built-in RP was a 3.38 MB download using about 109 MB of memory. URP was 7.91 MB using about 219 MB. Several users report an empty Unity 6 build using about 200 MB of RAM. One poster cites an unsourced "recommended iOS limit of 500 MB", so an empty URP build already uses about 40% of that budget. There were no Unity staff replies. — [Unity Discussions: Web build memory consumption on Unity 6](https://discussions.unity.com/t/web-build-memory-consumption-on-unity-6/1613334)
- **CrazyGames optimization guide:** "Disk Size with LTO" plus "Faster (smaller) builds" cut a sample game from 14.7 MB to 12.5 MB (Brotli). It also recommends unticking URP post-processing. — [CrazyGames docs: optimization tips](https://docs.crazygames.com/resources/optimization-tips/)
- **iOS Safari silent reload/crash:**
  - Developers describe an undocumented Safari memory "watchdog" that reloads the page with no error. One reports tabs crashing when memory grows from 256 MB to 300–500 MB.
  - Safari reportedly retains compiled Wasm, so repeated reloads can themselves cause crashes.
  - Device logs show "highwater" kills from memory pressure.
  - Anecdotal trigger: a few small meshes with GPU instancing caused crashes.
  - [Unity Discussions: iOS sometimes reloads after startup](https://discussions.unity.com/t/webgl-ios-unity-sometimes-reloads-after-startup/1541942); [WebKit bug 291677](https://bugs.webkit.org/show_bug.cgi?id=291677)
- **iOS 18.4 regression (Apr–May 2025 thread, Unity 6):**
  - Unity 6 builds crashed randomly and silently on iOS 18 (Safari and Chrome) while working on iOS ≤17. Even an empty scene crashed or loaded randomly, and development builds never loaded.
  - A reply blamed iOS 18.4 memory-management changes. It said an iPad 9th gen (3 GB RAM) needed the compressed build to be ≤12 MB.
  - One user reported the problem fixed in iOS 18.5. Neither Unity nor Apple confirmed this.
  - [Unity Discussions: Random crashes on iOS 18](https://discussions.unity.com/t/webgl-random-crashes-on-ios-18-works-fine-on-ios-18/1627624)
- **Older thresholds** [OLDER, 2021–2024 forum]: pages above about 384 MB crashed on iOS. Another project was stable up to about 880 MB after tuning heap settings. Switching textures to ASTC fixed one iPhone build but raised memory use on Android and desktop, so separate builds may be needed per platform. — [Unity Discussions: WebGL game crashing on iOS device](https://discussions.unity.com/t/webgl-game-crashing-on-ios-device/913493); [Unity Discussions: Unity 6 WebGL build setting](https://discussions.unity.com/t/webgl-build-setting-unity-6/1541471)
- **Secondary aggregator (Cinevva, Jun–Sep 2026):**
  - Unity 6 Brotli sizes: about 7.7 MB for 2D Built-in RP, 10.7 MB for 3D URP, and about 2 MB stripped. These match Aras's numbers.
  - Unity 6.6 raises the Wasm heap to 16 GB with Wasm64. That helps desktop, not iOS.
  - Versions: Unity 6.5 released Jun 2026, and 6.6 in Aug 2026. The Built-in Render Pipeline is deprecated as of 6.5 and supported through 6.7 LTS.
  - [Cinevva: Godot vs Unity for Web Games (2026)](https://app.cinevva.com/guides/godot-vs-unity-web-games)

### Inferences
- **Payload comparison:** a realistic "hyperrealistic" 3D Cambio scene in Unity (URP, PBR table, card meshes, HDRI, UI) would plausibly be about 15–40 MB compressed. The current vanilla-JS client is likely well under 1 MB. This is an estimate, not measured.
- **Cold-load estimate:** scaling Unity's 2023 Pixel 5 data, a cold load at median mobile speed would be roughly 5–15 s, plus Wasm compile time. Repeat visits benefit from the IndexedDB/service-worker cache.
- **iOS is the binding constraint.** The roughly 200 MB baseline for empty URP plus 4K PBR textures leaves little headroom under the undocumented 300–500 MB Safari kill threshold. Silent reloads also mean dropped WebSocket sessions mid-game. Keeping Cambio stable would require Built-in RP or heavily stripped URP, ASTC textures, and small texture budgets. Those constraints work against "hyperrealistic".
- **Unity's commitment is shallow:** official support amounts to a browser-version list, with no minimum-device guidance and no staff responses in the crash threads I found.

### Gaps
- I found no 2025–2026 measured load times on specific mid-range phones (e.g. Galaxy A54, iPhone SE/11) for Unity 6 3D builds.
- I found no official Apple or Unity documentation of the iOS Safari per-tab memory limit. All thresholds are anecdotal.
- I could not confirm the claimed iOS 18.5 fix.

## 2. Unity networking (WebSocket) and JS↔Unity interop

### Takeaway
System.Net sockets don't work in Unity Web builds, so WebSocket access goes through a .jslib bridge to the browser WebSocket API. NativeWebSocket (endel, Apache-2.0, used by the Colyseus SDK) and mikerochip/unity-websocket are the standard options. Interop is clunky. JS→C# goes through `unityInstance.SendMessage(objectName, methodName, value)` with only zero or one string/number parameter. C#→JS needs .jslib plugins. JSON from the Go server would cross that bridge as strings.

### Cited Findings
- **NativeWebSocket:**
  - A WebSocket client for Unity with "WebGL/HTML5 support". It uses System.Net.WebSockets on native platforms and a JS bridge on WebGL.
  - Requires Unity 2019.1+ with the .NET 4.x runtime. Apache 2.0 license, used by the Colyseus Unity SDK.
  - Its example only pumps `DispatchMessageQueue()` on non-WebGL builds (`#if !UNITY_WEBGL || UNITY_EDITOR`).
  - [endel/NativeWebSocket](https://github.com/endel/NativeWebSocket)
- **mikerochip/unity-websocket:** an alternative that ships its own `WebSocket.jslib` for Web. It notes that custom headers aren't supported on WebGL because the browser WebSocket API doesn't support them, so auth must use query params, cookies or a first message. — [mikerochip/unity-websocket](https://github.com/mikerochip/unity-websocket)
- **Forks:** the magicblock-labs fork combines NativeWebSocket with websocket-sharp for WebGL, iOS, Android and desktop (last push Mar 2025). — [ecosyste.ms: magicblock-labs/nativewebsocket](https://awesome.ecosyste.ms/projects/github.com%2Fmagicblock-labs%2Fnativewebsocket)
- **Calling C# from JavaScript (Unity 6 manual):** `MyGameInstance.SendMessage(objectName, methodName, value)` is the recommended way for browser JS to call C#. Methods with more than one parameter, or with parameters of other types, can't be called using SendMessage. A separate manual page covers calling JS from C# via .jslib plugins (placed in `Plugins/WebGL` per older docs). — [Unity Manual: Call Unity C# from JavaScript](https://docs.unity3d.com/Manual/web-interacting-browser-unity-to-js.html)

### Inferences
- **WebSocket integration is solved:** the Go JSON-over-WebSocket protocol can be consumed via NativeWebSocket plus a C# JSON library (Newtonsoft or JsonUtility).
- **HTML overlays are doable but costly:** keeping existing HTML/CSS overlays (lobby, chat, buttons) over the Unity canvas means a two-way bridge with stringly-typed messages. In practice teams either rewrite UI inside Unity (uGUI or UI Toolkit, which adds MB and memory) or maintain a JS layer plus a bridge.
- **Reuse of existing code:** the ~6k lines of JS game-client logic (state handling, animations) would mostly be rewritten in C#.

### Gaps
- I did not verify NativeWebSocket's 2025–2026 commit activity or Unity 6.x compatibility issues.

## 3. Unity WebGPU status 2025–2026

### Takeaway
WebGPU was experimental in Unity 6.1–6.5 (from 2025). A secondary source reports it left experimental in Unity 6.6 (Aug/Sep 2026), still off by default, with a WebGL2 fallback. Safari 26 (Sept 2025) ships WebGPU on iOS, but there are reported iOS bugs. For a card game, WebGPU mainly enables compute-based features you don't need.

### Cited Findings
- **Early state** [OLDER, Nov 2023]: the WebGPU backend was early access, "not recommended for production", and Chrome/Edge desktop only. Its main draw is compute shaders, e.g. GPU skinning and a 500k-particle VFX Graph demo. — [Unity blog](https://unity.com/blog/engine-platform/web-runtime-updates-enhance-browser-experience)
- **Unity 6.6 (secondary source, not confirmed against Unity release notes):**
  - WebGPU is out of experimental but off by default. WebGL2 remains the default.
  - Developers add WebGPU manually to the Graphics API list, and the runtime falls back in order.
  - A new "compatibility mode" covers devices reporting partial WebGPU support.
  - WebGPU had been experimental since 6.1 (early 2025).
  - It enables the GPU Resident Drawer and other GPU-driven features.
  - [Cinevva news: Unity 6.6 WebGPU production](https://app.cinevva.com/news/2026-09-01-unity-6-6-webgpu-production); [Cinevva: Godot vs Unity for Web Games (2026)](https://app.cinevva.com/guides/godot-vs-unity-web-games)
- **Advice for indies:** treat WebGPU as an experiment and test it before committing a port. — [GamineAI: Unity WebGPU Experimental in 2026](https://gamineai.com/blog/unity-webgpu-experimental-in-2026-what-indies-should-test-before-betting-a-port)
- **Browser side:**
  - WebGPU shipped in Safari 26 on macOS, iOS, iPadOS and visionOS. WWDC25 announced it, and it reached GA in Sept 2025.
  - A WebKit bug still reproduced in Safari 26.2. One developer said it made WebGPU "completely unusable" for them on iOS, and they fell back to WebGL.
  - [Privacy Guides: WebKit in Safari 26 beta](https://discuss.privacyguides.net/t/news-from-wwdc25-webkit-in-safari-26-beta/28226); [WebKit bug 301627](https://bugs.webkit.org/show_bug.cgi?id=301627)

### Inferences
- **WebGPU doesn't fix the binding constraints:** it doesn't fix payload size or iOS memory limits. A card table (a few dozen meshes, PBR materials, soft shadows) renders fine on WebGL2. WebGPU adds risk without clear benefit for Cambio before about 2027.

### Gaps
- I couldn't access Unity's official 6.6 release notes to confirm WebGPU's production status. I also found no mobile WebGPU performance benchmarks for Unity.

## 4. Godot 4 web export: size, threads, cross-origin isolation, iOS Safari, C#

### Takeaway
- **Size:** Godot 4's web export is about 5 MB (Brotli) or 9 MB (gzip) for an empty project.
- **No special headers needed:** since 4.3 the default single-threaded export removes the SharedArrayBuffer / COOP/COEP requirement and improved iOS/macOS compatibility.
- **Renderer:** the web uses only the Compatibility renderer (WebGL2). There is no Forward+ and no WebGPU, which caps visual fidelity.
- **No C#:** C# projects can't be exported to the web as of late 2026, so the client would be GDScript.
- **iOS stability:** iOS stability is still a recurring forum complaint.

### Cited Findings
- **Official docs (4.5):**
  - **Threads:** Thread Support needs the headers `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`. The PWA option's service worker can inject them if the server can't. Single-threaded has been the default since 4.3. It needs no headers and suits itch.io, Poki and CrazyGames better, but is "less performant". Single-threaded export "works very well on macOS and iOS".
  - **Renderer and Safari:** the web export uses only the Compatibility renderer on WebGL 2.0. Forward+ and Mobile are unsupported, and WebGPU isn't supported yet. Safari "has several issues with WebGL 2.0 support that other browsers don't have", so the docs recommend Chromium or Firefox.
  - **C#:** "Godot 4 C# projects currently cannot be exported to the web".
  - **Networking:** low-level networking isn't available. WebSocket (client only), WebRTC and HTTP are.
  - **Background tabs:** browsers pause background tabs, which stops `_process()` and "can disconnect networked games".
  - **Persistence and autoplay:** `user://` persistence relies on IndexedDB and fails in private browsing. Audio autoplay is restricted.
  - **PWA option:** adds icons, display mode and orientation, offline loading via a service worker, and optional COOP/COEP injection.
  - **Size:** gzip shrinks the `.wasm` to about a quarter, and Brotli saves more. Custom templates with unused features disabled shrink it further.
  - **JS interop:** goes through JavaScriptBridge.
  - [Godot 4.5 docs: Exporting for the Web](https://docs.godotengine.org/en/4.5/tutorials/export/exporting_for_web.html)
- **Size and versions (secondary, Jun–Sep 2026):**
  - An empty Godot web build is about 5 MB with Brotli and 9 MB with gzip, because the prebuilt template contains the full engine.
  - Godot 4.7 shipped Jun 2026 (4.7.2 in Aug 2026), with 4.8 dev snapshots after that.
  - Godot's broader WebGPU work is not production-ready for web export.
  - The claim that 4.7 added Wasm SIMD and wasm64 is unverified.
  - [Cinevva: Godot vs Unity for Web Games (2026)](https://app.cinevva.com/guides/godot-vs-unity-web-games)
- **C# on web:**
  - At GodotCon Boston (May 2025) the .NET lead (Raul Santos) showed a prototype running C# on the web by statically linking Mono, after dotnet.js and NativeAOT-LLVM failed. The team "cannot commit to a specific timeline". — [Godot blog: Live from GodotCon Boston: Web .NET prototype](https://godotengine.org/article/live-from-godotcon-boston-web-dotnet-prototype/)
  - In 2026, forum users say it's not coming in 4.6. The PR is #106125. — [Godot Forum: Is there an update on exporting C# projects to Web](https://forum.godotengine.org/t/is-there-an-update-on-exporting-c-projects-to-web/128821)
- **iOS issues (forum, 2024–2025):**
  - **Godot 4.4.1:** exports randomly crash and refresh the page on mobile browsers. One user says streaming in more than about 100 MB times out on iOS only, and they rolled back to 4.3. A webkit memory-leak fix was mentioned for the 4.5 betas, but a 4.5 beta still crashed after a while. — [Godot Forum: 4.4.1 HTML exports reset/crash on mobile](https://forum.godotengine.org/t/godot-4-4-1-html-exports-resets-crashes-when-playing-on-mobile-browsers/114247)
  - **Godot 4.3:** WebGL context loss crashed on iOS. One user said the same build worked on iOS 17 and failed on iOS 18. — [Godot Forum: WebGL context loss on iOS](https://forum.godotengine.org/t/webgl-context-loss-and-app-crash-in-godot-4-3-exported-web-on-ios-browsers/81024)
  - **Random crashes:** another thread reports random crashes on iOS devices. — [Godot Forum: Game crashes randomly on iOS](https://forum.godotengine.org/t/game-crashes-randomly-on-ios-devices-html-export/114043)
  - **Infinite loading:** an older 4.2.2 thread reports an infinite loading spinner on iPhone Safari (GitHub #83548). — [Godot Forum: Problems with iPhone when exporting to HTML5](https://forum.godotengine.org/t/problems-with-iphone-when-exporting-to-html5/67937)
  - **2026 status:** a German dev.to article says iOS Safari now runs, but bug reports come more often than on desktop. — [dev.to: Godot 4 für Web-Spiele](https://dev.to/ziva/godot-4-fur-web-spiele-export-wasm-und-browser-performance-4315)

### Inferences
- **Payload fit:** Godot's base payload of about 5 MB Brotli is smaller than Unity's default URP. Its memory baseline is likely lower too, though I found no measured figure.
- **Fidelity ceiling:** the Compatibility renderer gives basic PBR and lighting, but lacks the advanced GI, SSAO, SSR and volumetrics of Forward+. "Hyperrealistic" would rely on baked lighting and good textures, which three.js/Babylon.js can match on WebGL2 at a fraction of the payload.
- **Background tabs:** the pause in background tabs matters for Cambio. Phones backgrounding the PWA will drop the socket, so reconnect and resync logic is needed regardless of engine.

### Gaps
- I found no first-party measured Godot 4.5–4.7 runtime memory or mobile load-time numbers.
- I did not verify the Godot 4.7 release details against godotengine.org.

## 5. PWA viability, iteration speed, licensing/cost, touch input and resolution scaling

### Takeaway
- **PWA:** both engines ship PWA templates or options, so an installable PWA is viable.
- **Licensing:** Godot is MIT and free. Unity Personal is free under $200K revenue or funding, Pro is $2,310 per seat per year, and the Runtime Fee was cancelled.
- **Iteration speed:** this is the biggest hidden cost. Unity web builds take 1–6+ minutes each, and every UI or logic change needs an engine rebuild instead of a browser refresh.

### Cited Findings
- **Unity PWA:** Unity documents a Progressive Web App template as one of three mobile delivery paths, alongside the browser and WebView. — [Unity Manual: Web browser compatibility](https://docs.unity.com/en-us/engine/current/manual/platform-specific/webgl/intro/browsercompatibility); [Unity blog](https://unity.com/blog/engine-platform/web-runtime-updates-enhance-browser-experience)
- **Godot PWA:** the PWA export option provides icons, display mode, orientation, offline caching and an optional offline page, and can inject COOP/COEP. — [Godot 4.5 docs: Exporting for the Web](https://docs.godotengine.org/en/4.5/tutorials/export/exporting_for_web.html)
- **Unity build times (Unity 6.0.23, Oct 2024):** about 6 min for the default URP web build, about 2–3 min after stripping, and 60–70 s at the smallest config. "Disk size" code optimization before stripping took more than 10 min. — [aras-p gist](https://gist.github.com/aras-p/740c2d4f9977ce92b7de72b1394dd365)
- **Licensing (Cinevva, 2026):**
  - Godot is MIT, with no seats, royalties or revenue cap.
  - Unity Personal is free under $200K revenue or funding, and the "Made with Unity" splash became optional in Unity 6.
  - Unity Pro costs $2,310 per seat per year or $210 per month, after a 5% increase on Jan 12, 2026.
  - The Runtime Fee was cancelled in Sept 2024.
  - [Cinevva: Godot vs Unity for Web Games (2026)](https://app.cinevva.com/guides/godot-vs-unity-web-games)
- **Godot browser input limits:** fullscreen and cursor capture must be triggered from an input event handler. Audio needs a user gesture first. — [Godot 4.5 docs: Exporting for the Web](https://docs.godotengine.org/en/4.5/tutorials/export/exporting_for_web.html)
- **Texture compression:** Unity forum guidance suggests different texture compression for mobile vs desktop browsers (ASTC vs DXT/BC), which may mean separate builds. Godot says that enabling both Desktop and Mobile VRAM compression gives a "bigger, but more compatible export". — [Unity Discussions: WebGL game crashing on iOS device](https://discussions.unity.com/t/webgl-game-crashing-on-ios-device/913493); [Godot 4.5 docs: Exporting for the Web](https://docs.godotengine.org/en/4.5/tutorials/export/exporting_for_web.html)

### Inferences
- **Iteration loop:** the current workflow (edit JS, refresh, about 1 s) would become edit, rebuild (1–6 min Unity; Godot export is faster but still a step), then reload a multi-MB Wasm. The editor play mode helps, but mobile-browser-specific bugs only show up in real builds on devices.
- **Touch and resolution:** both engines handle touch, but neither fixes high-DPI canvas cost on phones. A rendering resolution capped below devicePixelRatio (common practice) would be needed to hold frame rate and memory on 3x iPhones. Unity's web template exposes a devicePixelRatio config and Godot has a stretch/scale mode, but I did not verify their current docs.
- **Cost isn't the deciding factor:** licensing isn't a barrier for a small project in either engine. Unity only costs money above $200K revenue.

### Gaps
- I did not fetch current official docs for Unity's devicePixelRatio / `matchWebGLToCanvasSize` or Godot's stretch settings, and found no touch-input bug reports specific to 2025–2026.
- I found no measured iteration-time comparisons between Godot export and Unity web builds.

## 6. Real examples of card or tabletop games shipped on web with these engines

### Takeaway
I found no documented, well-known 3D card or tabletop game shipped to mobile web with Unity 6 or Godot 4 that includes performance data or a postmortem. The evidence is limited to small itch.io projects and forum anecdotes, which itself signals that this is not a well-trodden path.

### Cited Findings
- **Unity's own showcases are not card games:** *Happy Harvest* (2D farming sample on iPhone 15 Pro), *Ready, Set, Cook!* (load-time tests), and NASA's AROW Artemis tracker. — [Unity blog](https://unity.com/blog/engine-platform/web-runtime-updates-enhance-browser-experience)
- **Unity load-time anecdotes:**
  - An itch.io dev (dice game) acknowledged that "WebGL Unity games can take a little while to load sometimes". Some players failed in Brave but succeeded in Edge. — [itch.io: Bunny's Dice Hop comments](https://jchrisobeso.itch.io/bunnys-dice-hop/comments)
  - [OLDER, 2016] r/gamedev reported a Unity match-3 game taking about 3 min to load on a tablet. — [r/gamedev thread](https://redlib.hbubli.cc/r/gamedev/comments/5fps8w/unity_55_released)
- **Godot tabletop examples:**
  - A Godot "virtual 3D dice" project drew requests for a web export for D&D players. — [Godot Forum: Virtual 3D dice](https://forum.godotengine.org/t/virtual-3d-dice/127481)
  - *RPG Card Crafter* is a Godot card-creation tool, not a multiplayer game. — [RPG Card Crafter on itch.io](https://inflatablestudios.itch.io/rpg-card-crafter)
  - One forum user's Godot HTML export "would never load in a mobile browser". — [Godot Forums: HTML5 export won't run in mobile browsers](https://godotforums.org/d/36339-html5-export-wont-run-in-mobile-browsers)
- **Aggregator:** the Cinevva 2026 comparison names no shipped games. — [Cinevva: Godot vs Unity for Web Games (2026)](https://app.cinevva.com/guides/godot-vs-unity-web-games)

### Inferences
- **Most web card games skip game engines:** commercial web card games (e.g. on Poki or CrazyGames) are mostly 2D, or built with JS frameworks or Unity 2D. A photoreal 3D multiplayer card game targeting iOS Safari PWA with a full engine has little precedent.
- **Overall assessment:**
  - **Unity:** viable on desktop and Android, risky on iOS (memory-kill reloads), heavy (10+ MB, about 200 MB RAM baseline), slow iteration, and poor reuse of the existing JS.
  - **Godot:** lighter, but the Compatibility renderer caps fidelity, C# is unavailable, and iOS stability is mixed.
  - **Recommendation:** for a server-authoritative card game with a static JS frontend, a JS-native 3D library (three.js / Babylon.js / PlayCanvas, covered by other researchers) likely dominates both engines on payload, iOS stability, PWA integration and reuse of existing code and HTML overlays.

### Gaps
- I found no named commercial card or tabletop title with published mobile-web performance metrics for Unity 6 or Godot 4.
