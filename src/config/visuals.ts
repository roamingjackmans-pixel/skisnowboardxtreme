// Every knob of the look in one place: tune the game's visuals here without reading the renderer.
//
// `visuals` holds the live values. Most of them are read every frame, so changing one (here, or in the dev panel:
// press ` in `npm run dev`) shows at once. The quality presets below set the costly ones (resolution, shadows,
// post-processing, particles, tree density) for Low / Medium / High; the game picks one for the device and the
// player can change it in Settings → Graphics.
//
// Nothing here touches the game itself: physics, scoring, the race clock and online play run the same at every
// setting. Slow motion in particular only slows what is drawn (particles, the camera, the swaying flags), never the
// race.

export type Quality = 'low' | 'medium' | 'high';
export type TimeOfDay = 'course' | 'morning' | 'noon' | 'sunset';

export interface QualityPreset {
  /** highest pixel ratio drawn (screens sharper than this are scaled up) */
  maxPixelRatio: number;
  /** shadow map size (px); 0 turns shadows off */
  shadowMap: number;
  /** half-width of the shadow box round the rider (m) */
  shadowBox: number;
  /** the post-processing chain at all (off: drawn straight to the screen, with the GPU's own anti-aliasing) */
  post: boolean;
  /** 0 = SMAA in the chain, 2/4 = MSAA samples in the chain */
  msaa: number;
  /** screen-space ambient occlusion (the soft dark where things meet the snow) */
  ao: boolean;
  /** AO at half resolution (cheaper, a little softer) */
  aoHalf: boolean;
  /** radial speed blur at high speed */
  speedBlur: boolean;
  /** particle budget (1 = full) */
  particles: number;
  /** trees and rocks beside the course (1 = full) */
  scenery: number;
  /** carved tracks in the snow behind riders */
  trails: boolean;
  /** how many riders leave tracks (nearest first) */
  trailRiders: number;
  /** wind streaks past the camera at speed */
  streaks: boolean;
}

export const PRESETS: Record<Quality, QualityPreset> = {
  low: { maxPixelRatio: 1.25, shadowMap: 1024, shadowBox: 22, post: false, msaa: 0, ao: false, aoHalf: true, speedBlur: false, particles: 0.45, scenery: 0.55, trails: true, trailRiders: 2, streaks: false },
  medium: { maxPixelRatio: 1.5, shadowMap: 2048, shadowBox: 28, post: true, msaa: 0, ao: true, aoHalf: true, speedBlur: false, particles: 0.75, scenery: 0.8, trails: true, trailRiders: 4, streaks: true },
  high: { maxPixelRatio: 2, shadowMap: 4096, shadowBox: 32, post: true, msaa: 4, ao: true, aoHalf: false, speedBlur: true, particles: 1, scenery: 1, trails: true, trailRiders: 8, streaks: true },
};

export const visuals = {
  /** the preset in use (set by applyQuality) */
  quality: 'high' as Quality,
  preset: { ...PRESETS.high } as QualityPreset,

  // ---------------------------------------------------------------- light
  /** overall brightness (tone-mapping exposure) */
  exposure: 1.0,
  /** the sun's strength */
  sun: 3.0,
  /** sky light from above / snow light from below */
  hemi: 0.5,
  /** how much the sky itself lights and reflects in everything (image-based light) */
  skyLight: 0.45,
  /** sun direction and tint: the course's own, or a time of day (snow courses only) */
  // (?tod=morning|noon|sunset picks one for a test run)
  timeOfDay: ((typeof location !== 'undefined' && new URLSearchParams(location.search).get('tod')) || 'course') as TimeOfDay,

  // ---------------------------------------------------------------- atmosphere
  /** distance fog: 1 = the course's own; higher = thicker haze */
  fog: 1,
  /** extra haze in the valleys below the camera, thinner above it (0 = none) */
  heightFog: 0.6,
  /** the glow round the sun in the sky */
  sunGlow: 1,
  /** how dark the shade of a passing cloud is on the snow (0 = no cloud shadows), and how fast they drift (m/s) */
  cloudShadow: 0.62,
  cloudDrift: 7,
  /** light shafts from the sun through trees and over ridges (Medium and High) */
  shafts: { on: true, density: 0.96, decay: 0.92, weight: 0.4, exposure: 0.55 },

  // ---------------------------------------------------------------- post-processing (Medium and High)
  bloom: { on: true, strength: 0.38, threshold: 1.05, smoothing: 0.3, radius: 0.65 },
  ao: { radius: 2.2, intensity: 2.2, falloff: 1.2 },
  grade: {
    on: true,
    /** contrast lift (1 = none) */
    contrast: 1.12,
    /** colour saturation (1 = none) */
    saturation: 1.1,
    /** added to the shadows (cool) and the highlights (warm) */
    shadowTint: [-0.012, 0.0, 0.03] as [number, number, number],
    highTint: [0.03, 0.012, -0.02] as [number, number, number],
  },
  vignette: { on: true, offset: 0.32, darkness: 0.42 },
  /** radial blur from the centre at speed (High only): 0 = off */
  speedBlur: { strength: 0.6, from: 28, full: 42 },

  // ---------------------------------------------------------------- snow
  /** crystal glints on the snow, brightest towards the sun */
  sparkle: 1.0,
  /** carved tracks: how long they take to fade (s) and how dark they start */
  trail: { fade: 14, depth: 0.42, width: 0.32 },
  /** powder thrown up by the board or skis */
  spray: 1,
  /** the burst of snow on a landing / a crash */
  landPuff: 1,
  /** falling snow (or the course's own petals, embers...) */
  snowfall: true,

  // ---------------------------------------------------------------- speed and impact
  camera: {
    /** field of view standing still / at full speed (degrees) and how fast it follows */
    baseFov: 64,
    maxFov: 86,
    /** speed (m/s) at which the FOV starts widening, and reaches the max */
    fovFrom: 16,
    fovFull: 44,
    /** extra degrees while boosting */
    boostFov: 6,
    fovSmooth: 3,
  },
  shake: {
    /** 0 turns every shake off */
    amount: 1,
    /** a faint rumble at speed on the snow (m) */
    speed: 0.035,
    /** how fast a knock settles */
    decay: 2.6,
  },
  streaks: { from: 30, count: 90, opacity: 0.5 },
  /** slow motion on big landings and wipeouts: drawing only (the race runs on at full speed) */
  slowmo: { on: true, scale: 0.3, time: 0.32, minTrick: 3500 },

  // ---------------------------------------------------------------- dev
  /** show the frame time in the corner */
  stats: false,
};

export type Visuals = typeof visuals;

const KEY = 'sx-graphics';

/** what this device should start on: phones Low, tablets and small laptops Medium, desktops High */
export function autoQuality(): Quality {
  if (typeof window === 'undefined') return 'high';
  const touch = 'ontouchstart' in window && navigator.maxTouchPoints > 0;
  const small = Math.min(screen.width, screen.height) < 600;
  const cores = navigator.hardwareConcurrency || 4;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
  if (touch && small) return 'low';
  if (touch || cores <= 4 || mem <= 4) return 'medium';
  return 'high';
}

/** the player's choice ('auto' = pick for the device) */
export function savedQuality(): Quality | 'auto' {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'low' || v === 'medium' || v === 'high') return v;
  } catch {
    /* private mode */
  }
  return 'auto';
}

export function saveQuality(q: Quality | 'auto'): void {
  try {
    if (q === 'auto') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, q);
  } catch {
    /* private mode */
  }
}

/** a ?gfx=low|medium|high in the address overrides everything (for testing) */
export function startQuality(): Quality {
  const q = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('gfx') : null;
  if (q === 'low' || q === 'medium' || q === 'high') return q;
  const s = savedQuality();
  return s === 'auto' ? autoQuality() : s;
}

/** switch preset (the renderer picks the change up through View.setQuality) */
export function applyQuality(q: Quality): void {
  visuals.quality = q;
  Object.assign(visuals.preset, PRESETS[q]);
}
