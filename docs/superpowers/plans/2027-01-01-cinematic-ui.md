# Cinematic UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** A live 3D menu and a 3D table under the existing cards, with silver cards and quiet type.

**Architecture:** One fixed canvas (`Backdrop`) lives in `Game` for the whole visit, so the camera can fly from menu to seat.
It works in the table's own units: x right, y away from the viewer, z up, one unit per CSS pixel. `seatCamera` reproduces
the CSS perspective, so the DOM cards sit on the 3D felt.

**Tech Stack:** Three.js 0.188, Next.js, CSS 3D, Vitest.

**Spec:** `docs/superpowers/specs/2027-01-01-cinematic-ui-design.md`

## Global Constraints

- `scene.ts` behaviour, `rules.ts` and the engine are untouched. Only the look of `scene.ts` changes.
- Three.js is loaded through `next/dynamic` with `ssr: false`.
- Work is on branch `cinematic-ui`. Nothing is pushed: a push to `main` deploys.

## Review Focus

- Window resized or phone turned mid-game: cards stay on the felt (camera test for every layout and zoom).
- WebGL missing or lost: the CSS felt returns and play goes on (browser check).
- Refresh mid-game: straight to the seat, no flight (browser check).
- Reduced motion: no drift, cuts instead of flights (browser check).
- Small screens: every menu choice reachable, no overlap (screenshots at 1440×900, 844×390 and 390×844).

### Task 1: Camera

**Files:** create `apps/web/src/room/camera.ts`, `apps/web/test/camera.test.ts`

**Produces:** `interface Frame { layout: Layout; width: number; height: number; x: number; y: number; zoom: number }`
(screen size, where the table's centre appears, stage zoom); `interface Pose { position: Vector3; quaternion: Quaternion;
edges: [left, right, top, bottom] }` with edges at distance 1; `seatPose(frame): Pose`; `shotPose(from, to, fov, aspect): Pose`;
`mixPose(a, b, t): Pose`; `applyPose(camera, pose): void`.

- [x] Test: for WIDE, TALL and SHORT at two zooms, points on and above the table land within 0.01 px of `project(layout, point)`.
- [x] Run it and see it fail, implement, see it pass.

### Task 2: Room

**Files:** create `apps/web/src/room/{textures,furniture,figures,room}.ts`, `Backdrop.tsx`

**Produces:** `type Shot = 'home' | 'bots' | 'friends' | 'join' | 'lobby' | 'seat'`; `class Room { constructor(canvas); setLook(felt, back);
setFrame(frame); go(shot, isCut?); destroy() }`; `<Backdrop shot frame felt back onState />`.

- [x] Build table, lamp, figures, silver cards, smoke and lights. Check by screenshot.
- [x] Stop the loop when seated, when hidden, when motion is reduced, and when frames average over 45 ms.

### Task 3: Menu, type and pages

**Files:** modify `Game.tsx`, `Table.tsx` (reports its `Frame`), `layout.tsx`, `globals.css`, `accounts.css`, `SignIn.tsx`, `PickName.tsx`; add `public/room.webp`

- [x] Menu steps `home`, `bots`, `friends`, `join` with Back. Escape also goes back.
- [x] Every page checked by screenshot.

### Task 4: Silver cards and sleeves

**Files:** modify `scene.ts` (`rest`, `armPicture`), `globals.css`

- [x] `rest` sets `--shine` from the card's place. Backs use the card-back drawing as a mask over silver.

### Task 5: Prove it

- [x] `pnpm test`, `pnpm typecheck`, `next build`, and the site Worker's size before and after.
- [x] Play a full game against bots in a browser. Run the Review Focus checks.
