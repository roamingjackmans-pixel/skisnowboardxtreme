# Visual upgrade audit (Phase 1)

Read-only survey of Ski Snowboard Xtreme before the visual upgrade, taken at `fa0a6e0` (v1.1.26).

## Tech stack
- **Build:** Vite 8 + TypeScript 7, no framework. `npm run dev` (port 5192), `npm run build` (to `dist/`),
  `npm run preview` (port 4192). Vite `base` is `/games/SkiSnowboardXtreme/`.
- **Rendering:** Three.js r187, one `WebGLRenderer` (`src/render/view.ts`). Already sRGB output, ACES filmic tone
  mapping (exposure 1.14), PCF soft shadows (2048 map in a 56 m box that follows the camera's rider), MSAA via
  `antialias: true`, pixel ratio capped at 1.5 and scaled down to 0.55 when frames run long (`View.adapt`).
- **No post-processing**, no image-based lighting for the scene (a `RoomEnvironment` PMREM is used only as the env
  map of metal rider parts).
- **Audio:** Web Audio, all generated (oscillators and filtered noise, `src/audio.ts`), incl. a carve hiss and a wind
  loop driven by `rideSound(speed, grounded, lean, grinding)`. Starts on the first pointer/key press. Music and
  effects volumes in Settings; no separate mute key.
- **Accounts/online:** Shoallhell server (game id `sx`) via `src/net/api.ts` (accounts, cloud saves) and
  `src/net/online.ts` + `sync.ts` (rooms over socket.io). Rendering never touches these.
- **Tests:** Vitest, 26 files / 178 tests (sim, bots, net sync under lag, Ubers, items). All green at baseline
  (about 15 s). Typecheck clean.

## Where things are
| Thing | Location |
|---|---|
| Main loop | `src/main.ts` `frame()`: fixed 60 Hz `sim.step` (accumulator, max 6 steps a frame), then `view.render(dt)` |
| Sim / physics | `src/game/sim.ts` (riders, tricks, items), `src/game/track.ts` (ground height formula `groundY`, track space `s`/`x`/`y`), `src/game/bot.ts` |
| Camera | `View.updateCamera` in `view.ts`: chase cam in track space, FOV 66 to 84 with speed (+6 boosting), random shake from `View.kick` |
| Terrain / level | `src/render/world.ts` `buildWorld` (snow mesh in 40-row chunks from the physics formula, ramps, rails, pads, gems, rocks, trees, banners, mountain ring, sky dome, clouds); `src/render/terrain.ts` looks-only relief past the fence; `src/render/themes.ts` themed courses (city, anime, food, desert) |
| Snow material | `snowMaterial()` in `world.ts`: MeshStandard with procedural colour + normal textures, corduroy and crystal sparkle in `onBeforeCompile` |
| Rider drawing | `src/render/riderModel.ts` (procedural low-poly riders, poses for grabs/Ubers/tumbles), `cosmetics.ts` |
| Particles | `Particles` class in `view.ts` (Points, ring buffer): snow spray, sparks, boost trail; falling snow / embers / petals around the camera |
| HUD | `src/ui/hud.ts` (DOM over the canvas), styles in `index.html` (Arial Black italic, CSS speed lines) |
| Dev handle | `window.__sx` = `{ race, view, profile, online, beastLook }` |

## Performance baseline (this machine, Chromium via Playwright on the GPU, 1280x720)
Frames are capped by vsync at 60; every course held 60 fps with p95 frame 16.8 ms, and the adaptive scale settled at
0.85. Phone-sized viewport (390x844 @3x) also held 60. Raw numbers: `docs/before/fps.json`.

## Assets
Everything is generated in code (canvas textures, procedural geometry, synthesised audio). No image, model or sound
files ship apart from `index.html`. No third-party assets to license.

## Risks
1. **Sim must not change.** Slow motion has to be visual only: the race clock, XTREME clock and online sync all run
   from `sim.step` at a fixed 60 Hz. Plan: slow only the drawing-side time (particles, camera easing, animation
   clock), never `acc`/`STEP`.
2. **Post-processing cost on phones.** A full pipeline doubles fill-rate. Needs Low preset with no composer at all.
3. **Library versions.** `postprocessing` 6.39 supports three `< 0.188`; we are on 0.187. Pin it.
4. **Ground formula.** Anything drawn on the snow (tracks, decals) must use `Track.groundY`/`terrainY`, not raycasts.
5. **Themed courses** (city, anime, food, desert) have their own sky/ground looks; new atmosphere must read from
   the course theme rather than one global sky, or they lose their identity.
6. **Bundle size / load.** No asset files today; downloaded HDRIs/textures would add MBs. Prefer procedural.
7. **Parallel work on `main`.** Gameplay sessions push often; keep edits to render/UI files and merge late.
