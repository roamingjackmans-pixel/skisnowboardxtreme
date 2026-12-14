// The height of the ground as drawn. On the course and just beside it this is exactly the ground the riders ride
// (Track.baseY, the physics' formula); further out, past the fence where nobody rides, the mountainside has its own
// lumps and gullies on top. The snow mesh and everything standing on it (trees, rocks, signs) use this, so nothing
// floats or sinks.
import type { Track } from '../game/track';
import { fbm } from './noise';

/** how far past the course's edge the mountainside's own relief starts (metres) */
export const RELIEF_FROM = 4;

/** the mountainside's own relief at (s, x): zero on and near the course, growing further out */
export function relief(T: Track, s: number, x: number): number {
  const out = Math.abs(x) - T.wAt(s);
  if (out <= RELIEF_FROM) return 0;
  const k = Math.min(1, (out - RELIEF_FROM) / 60);
  const near = Math.min(1, (out - RELIEF_FROM) / 12);
  return fbm(s * 0.006, x * 0.006, 4) * 26 * k + fbm(s * 0.03 + 7, x * 0.03, 3) * 4 * near + drift(s, x) * near;
}

/**
 * Wind-blown drifts: the wind crossing the slope piles the snow into long wavy ridges, a gentle slope on the side it
 * comes from and a short steep face on the side it leaves (where a cornice would hang), smaller and patchier in places.
 */
function drift(s: number, x: number): number {
  const u = s * 0.028 + x * 0.019 + fbm(s * 0.004 + 11, x * 0.004, 2) * 3.2;
  const f = u - Math.floor(u);
  const saw = f < 0.8 ? f / 0.8 : (1 - f) / 0.2;
  const prof = saw * saw * (3 - 2 * saw);
  const amp = Math.max(0, 0.45 + 0.75 * fbm(s * 0.009 + 5, x * 0.009, 2)) * 2.6;
  return prof * amp;
}

/** the drawn ground's height at (s, x) */
export function terrainY(T: Track, s: number, x: number): number {
  return T.baseY(s, x) + relief(T, s, x);
}
