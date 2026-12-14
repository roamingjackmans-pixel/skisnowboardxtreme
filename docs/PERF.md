# Performance

Measured on the development PC (desktop GPU, Chromium with GPU on, 1280×720), Sunpeak race mid-run with six riders
and the autopilot, using `?gfx=` to force each preset. "Uncapped" runs turn off vsync and the frame-rate limit to show
the headroom; normal play is capped at the display's 60 Hz.

| Preset | Uncapped fps | p95 frame (ms) | Renderer draw (ms) | Capped (vsync) |
|---|---|---|---|---|
| Low (phones) | 483 | 2.7 | 1.8 | 60 fps, p95 16.8 ms |
| Medium | 241 | 5.3 | 2.7 | 60 fps |
| High | 285 | 4.3 | 2.9 | 60 fps, p95 16.7 ms |
| High, Aurora (night) | 235 | 5.3 | 3.9 | 60 fps |
| High, Sakura | 253 | 4.9 | 2.9 | 60 fps |

Baseline before the upgrade (`docs/before/fps.json`): 60 fps vsync-capped, p95 16.8 ms. An uncapped baseline was
not taken. Every capped run in `docs/after/fps.json` holds 60 fps, the phone-sized Low run included.

(Medium is slower than High here because Medium draws AO at half resolution with SMAA as an extra pass, while High
uses the GPU's MSAA. On a weaker GPU the full-resolution AO on High costs more.)

## Building a course
| | High | Low |
|---|---|---|
| World (snow, trees, rocks, mountains, sky) | 150–225 ms | 135 ms |
| Six rider bodies, on the main thread (meshed in background workers since; cached per build and outfit) | 12 ms | 17 ms |

## What it draws (Low, Sunpeak, scene before culling)
About 0.8 M triangles: snow 0.2 M, near trees 0.18 M, far trees 0.06 M, riders 0.08 M, rocks 0.06 M, the rest props.
On Low: no shadows, no post-processing, pixel ratio up to 1.25, a lighter build of the near trees, a lighter rock build,
no scree, a coarser rider body, 55% scenery and 45% particles.

## Download size (production build)
- `index` 961 kB (279 kB gzip): the game, three.js and every generator.
- `post` 307 kB (153 kB gzip): post-processing and AO, **loaded only on Medium and High**.
- Textures: about 420 kB in four WebP files.

## Per-frame care
- Particles, tracks and streaks write into fixed buffers (no allocation per frame).
- Shadows follow the rider in a box snapped to whole shadow texels (no shimmer), only near trees and rocks cast them.
- Trees and rocks are instanced, with a detailed and a light build swapped by distance.
- The power-glow check no longer builds a list every frame.
- The adaptive resolution ignores long hitches (over 90 ms) so a load stall does not drop the resolution.
