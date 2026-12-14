# Assets

Everything in the game is original. Nothing comes from any other game. Almost all of it is generated in code at
load time; the only files are four textures, all CC0.

| File | What it is | Source | Licence |
|---|---|---|---|
| `public/assets/textures/snow_normal.webp` | snow surface bumps (normal map), 1024 px | ambientCG **Snow010A** (https://ambientcg.com/view?id=Snow010A), resized and re-encoded | CC0 1.0 |
| `public/assets/textures/snow_rough.webp` | snow roughness, 512 px | ambientCG **Snow010A** | CC0 1.0 |
| `public/assets/textures/rock_color.webp` | rock colour (used triplanar on rock faces), 512 px | ambientCG **Rock030** (https://ambientcg.com/view?id=Rock030) | CC0 1.0 |
| `public/assets/textures/rock_normal.webp` | rock bumps (normal map), 512 px | ambientCG **Rock030** | CC0 1.0 |

Made in code (no outside source):
- **Riders**: body and clothes are a smooth distance field turned into one mesh and skinned to the rider's joints
  (`src/render/skinBody.ts`); jacket prints, deck graphics and the faces of cosmetics are canvas-painted.
- **Trees**: the needle-spray texture is painted on a canvas at load (`src/render/trees.ts`).
- **Rocks, mountains, snow relief, drifts**: noise and fracture planes (`src/render/rocks.ts`, `world.ts`, `terrain.ts`).
- **Sky and clouds**: a shader (`src/render/atmosphere.ts`), not an HDRI. The image lighting is made from the
  same sky.
- **Fence net, snow detail, corduroy**: canvas and shader.
- **Sound and music**: synthesised with Web Audio (`src/audio.ts`).
- **Fonts**: system fonts only.

Libraries (npm): three (MIT), postprocessing (Zlib), n8ao (ISC), lil-gui (MIT, dev only).
