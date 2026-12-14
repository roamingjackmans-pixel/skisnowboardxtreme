# Visual upgrade: what changed and why

Before and after: `docs/before-after.jpg` (left before, right after), shots in `docs/before/` and `docs/after/`,
measurements in `docs/PERF.md`. Physics, scoring, controls, bots, saves, accounts and online play are untouched: no
file in `src/game`, `src/net` or `src/data` changed, and the 178 tests pass.

## Phases
1. **Audit**: what draws what, the baseline numbers and shots (`docs/AUDIT.md`, `docs/before/`).
2. **One settings file**: every visual knob in `src/config/visuals.ts`, plus a live dev panel (backquote key in
   `npm run dev`).
3. **Quality presets**: Low / Medium / High, picked by device (phones Low), changeable in Settings → Graphics
   (`?gfx=` forces one). Shadows follow the rider in a box snapped to whole texels, so they no longer shimmer.
4. **Light and air**: image lighting made from each course's own sky, valley haze (height fog), horizon haze, a sun
   glow, and time of day for the snowy courses.
5. **Post-processing** (Medium and High, loaded only there): ambient occlusion, bloom, ACES tone mapping, a colour
   grade, vignette, speed blur at high speed (High), SMAA or MSAA.
6. **Snow and effects**: photo-scanned snow and rock (CC0), sparkle, carved tracks that fade, carve spray, landing
   and wipeout bursts, wind streaks, camera FOV with speed, smooth shake, visual-only slow motion on big moments.
7. **Rebuilt from scratch** (after the owner asked for real photo-realism, not new textures):
   - **Riders**: each one is now a single continuous skinned body, not shapes stuck together. It is a smooth
     distance field meshed once per build and outfit, with a quilted puffer, sleeve and knee creases, baggy trousers
     bunching over the boots, gloves, a gaiter over the chin, a hood and a pack. It is skinned to the existing
     joints, so every pose, grab, Uber and cosmetic still works. Loose fabric (hems, cuffs, trouser legs, the hood)
     lags the body and flutters faster with speed. The body rolls with the snow, the legs soak up the ground and the
     arms balance. The heads are now life-size.
   - **Boards and skis**: each is one shaped piece with sidecut, rocker, a printed top sheet, a dark base and steel
     edges.
   - **Trees**: spruces built from hundreds of painted needle sprays on whorled branches, with snow pillows on top.
     They are lit as a soft volume and stay full in the distance, with a detailed and a light build.
   - **Rocks**: fractured stone (flat broken faces, crisp edges) in five kinds, half-buried, with snow cushions and
     scree.
   - **Mountains**: warped ridged ranges with gullies, finer meshes and a soft snow line.
   - **Sky**: drifting clouds lit from the sun's side, grey beneath and silver near the sun.
   - **Snow**: wind drifts, a finer mesh past the fence, textures no longer stretched on steep banks, the course's own
     banks stay snow (not rock), and slightly less than white so the shading shows.
   - **Kickers**: shaped from the course's own snow, with rounded shoulders, a steep back and a dyed lip. The riding
     surface is exactly the physics ramp.
   - **Fence**: a see-through knotted race net that sags between thin poles.
8. **Sound**: groomed snow hisses and chatters at speed, powder is a softer rush, harder landings thud, and **M**
   mutes.
9. **Light**: soft cloud shadows drift across the snow, trees, rocks and riders (every preset, not at night), and
   light shafts stream from the sun past trees and ridges, with a white-hot sun disc (Medium and High). Knobs:
   `cloudShadow`, `cloudDrift`, `shafts` in `visuals.ts`; `?tod=morning|noon|sunset` tries a time of day.
10. **No start-of-race pause**: rider bodies are meshed in background workers, several at once, while the course
   loads; the simple body stands in for the moment it takes.
11. **Performance**: lighter trees, rocks and riders on Low; no per-frame list for power glows; adaptive resolution
   that ignores load stalls. Numbers are in `docs/PERF.md`.

## Decisions
- **Procedural sky instead of an HDRI**: each course has its own sky colours, so a fixed photo sky would clash. The
  image lighting is made from that same sky, so the light always matches it.
- **Few downloaded textures**: only snow and rock (ambientCG, CC0), about 420 kB in total. Everything else is
  generated at load, so nothing needs a licence check and the download stays small.
- **Riders are meshed at load, not stored**: they are built from the existing proportions and build factor, so every
  rider, outfit and Store item works without new art files. The meshes are cached per build and outfit.
- **Slow motion and camera effects are drawn only**: the simulation, race clock, XTREME clock and online sync always
  run at the fixed 60 Hz step.
- **n8ao 1.10.3 instead of 2.x**: 2.x adds about 300 kB of neural-network data that we do not need.
- **PCF shadows with a radius** (three r187 removed PCFSoft).
- **The course surface is still the physics formula**: drifts and relief are added only past the fence, where nobody
  rides, and everything off the course stands on that drawn ground.
