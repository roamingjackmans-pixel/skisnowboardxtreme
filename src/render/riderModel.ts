// A low-poly rider built from boxes and spheres, posed every frame in code.
//
// Every joint eases toward a target pose (crouch is a spring, so landings compress and bounce back). On the snow the
// hips sit at the height the bent legs reach, so the feet stay planted; in the air the board (or each ski) follows the
// feet, so tucking and grabbing pull the board up for real. Carving rolls the rider onto an edge with the upper body
// countering and the head level; crouching for a jump shows the wind-up; rails are boardslides; each of the eight
// grabs has its own pose and a tweak on top (X); every Uber takes the board or skis off.
import * as THREE from 'three';
import { gearById } from '../data/gear';
import type { Rider, Uber } from '../data/riders';
import type { Looks } from '../data/cosmetics';
import { ACC_BUILD, BOARD_BUILD, CLOTHES_DEF, HEAD_BUILD, SKI_BUILD, type Rig } from './cosmetics';

import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { LOCK } from './uberPace';
import { bodyMaterial, buildSkin, type ClothU } from './skinBody';
import { boardGeometry, skiGeometry } from './gear';
import { visuals } from '../config/visuals';

const box = new THREE.BoxGeometry(1, 1, 1);
const mats = new Map<string, THREE.Material>();
/** a flat-shaded colour (used by the world's props) */
export function mat(color: number, emissive = 0): THREE.MeshLambertMaterial {
  const k = `${color}:${emissive}`;
  let m = mats.get(k) as THREE.MeshLambertMaterial | undefined;
  if (!m) {
    m = new THREE.MeshLambertMaterial({ color, flatShading: true, emissive: emissive ? color : 0, emissiveIntensity: emissive });
    mats.set(k, m);
  }
  return m;
}

// ------------------------------------------------------------------ smooth parts for the riders
const geos = new Map<string, THREE.BufferGeometry>();
function cached(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
  let g = geos.get(key);
  if (!g) {
    g = make();
    geos.set(key, g);
  }
  return g;
}
export const capsule = (r: number, len: number) => cached(`c${r.toFixed(3)}:${len.toFixed(3)}`, () => new THREE.CapsuleGeometry(r, Math.max(0.01, len), 5, 12));
export const rbox = (w: number, h: number, d: number, rad: number) => cached(`b${w.toFixed(3)}:${h.toFixed(3)}:${d.toFixed(3)}:${rad}`, () => new RoundedBoxGeometry(w, h, d, 3, Math.min(rad, w / 2.01, h / 2.01, d / 2.01)));
export const sphere = (r: number) => cached(`s${r.toFixed(3)}`, () => new THREE.SphereGeometry(r, 22, 16));
export const cylinder = (r0: number, r1: number, h: number, open = false) => cached(`y${r0}:${r1}:${h}:${open}`, () => new THREE.CylinderGeometry(r0, r1, h, 18, 1, open));

const smats = new Map<string, THREE.Material>();
/** something for metal (gold, chrome, disco mirrors) to reflect; set once the renderer exists */
let envTex: THREE.Texture | null = null;
export function setEnvMap(t: THREE.Texture): void {
  envTex = t;
  for (const m of smats.values()) {
    const sm = m as THREE.MeshStandardMaterial;
    if (sm.metalness > 0.3) {
      sm.envMap = t;
      sm.needsUpdate = true;
    }
  }
}
export function smat(color: number, o: { map?: THREE.Texture; rough?: number; metal?: number; glow?: number; key?: string } = {}): THREE.MeshStandardMaterial {
  const k = `${color}:${o.key ?? ''}:${o.rough ?? 0.75}:${o.metal ?? 0}:${o.glow ?? 0}`;
  let m = smats.get(k) as THREE.MeshStandardMaterial | undefined;
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color: o.map ? 0xffffff : color, map: o.map ?? null, roughness: o.rough ?? 0.75, metalness: o.metal ?? 0, emissive: o.glow ? color : 0, emissiveIntensity: o.glow ?? 0, envMap: (o.metal ?? 0) > 0.3 ? envTex : null });
    smats.set(k, m);
  }
  return m;
}
export function mesh(geo: THREE.BufferGeometry, material: THREE.Material | THREE.Material[], x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}
/** shared by every rider's clothes: the time, and how hard the wind blows on them (0-1, the camera rider's speed) */
export const CLOTH = { uClothT: { value: 0 }, uWind: { value: 0 } };
/**
 * Fabric that moves: the clothes' surface ripples in the wind of riding, faster and harder the faster you go, the
 * waves running down the cloth (a vertex shader, so it costs nothing on the CPU).
 */
function cloth(m: THREE.MeshStandardMaterial, amount: number): THREE.MeshStandardMaterial {
  if (m.userData.cloth) return m;
  m.userData.cloth = true;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uClothT = CLOTH.uClothT;
    sh.uniforms.uWind = CLOTH.uWind;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uClothT;\nuniform float uWind;').replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      {
        float w = uWind * ${amount.toFixed(4)};
        float ph = uClothT * (7.0 + uWind * 16.0);
        float ripple = sin(ph - position.y * 36.0 + position.x * 19.0) * 0.6 + sin(ph * 1.7 + position.z * 43.0 - position.y * 15.0) * 0.4;
        transformed += objectNormal * ripple * w;
      }`,
    );
  };
  m.customProgramCacheKey = () => 'cloth' + amount;
  m.needsUpdate = true;
  return m;
}

/** a pivot group with a rounded limb hanging below it */
function limb(material: THREE.Material, len: number, r: number): THREE.Group {
  const g = new THREE.Group();
  g.add(body(mesh(capsule(r, len - r * 0.9), material, 0, -len / 2, 0)));
  return g;
}
/** marks a part the continuous skin replaces (it stays in the tree, empty, for anything attached to it) */
function body<T extends THREE.Object3D>(o: T): T {
  o.userData.bodyPart = true;
  return o;
}
const EMPTY = new THREE.BufferGeometry();
/** the head is drawn at life size (the old one was cartoon-big); hats and goggles shrink with it */
const HEAD_SCALE = 0.74;

const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');
const texs = new Map<string, THREE.Texture>();
export function canvasTex(key: string, w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.Texture {
  let t = texs.get(key);
  if (!t) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    draw(c.getContext('2d')!);
    t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    texs.set(key, t);
  }
  return t;
}
function shadeHex(c: number, k: number): string {
  const col = new THREE.Color(c).multiplyScalar(k);
  return '#' + col.getHexString();
}
/** a printed jacket: each rider has their own kind of print, in their outfit's colours */
function jacketTex(id: string, jacket: number, accent: number): THREE.Texture {
  const style = [...id].reduce((a, ch) => a + ch.charCodeAt(0), 0) % 5;
  return canvasTex(`j:${id}:${jacket}:${accent}`, 128, 128, (g) => {
    let seed = jacket % 9973;
    const R = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    g.fillStyle = hex(jacket);
    g.fillRect(0, 0, 128, 128);
    const light = shadeHex(jacket, 1.25);
    const dark = shadeHex(jacket, 0.72);
    if (style === 0) {
      // shards
      for (let i = 0; i < 26; i++) {
        g.fillStyle = [light, dark, hex(accent)][i % 3];
        g.globalAlpha = i % 3 === 2 ? 0.8 : 0.6;
        g.beginPath();
        const x = R() * 128;
        const y = R() * 128;
        g.moveTo(x, y);
        g.lineTo(x + (R() - 0.5) * 50, y + R() * 30);
        g.lineTo(x + (R() - 0.5) * 50, y - R() * 30);
        g.fill();
      }
    } else if (style === 1) {
      // diagonal stripes
      g.globalAlpha = 0.75;
      for (let i = -128; i < 256; i += 22) {
        g.fillStyle = i % 44 === 0 ? hex(accent) : light;
        g.beginPath();
        g.moveTo(i, 0);
        g.lineTo(i + 9, 0);
        g.lineTo(i + 9 - 128, 128);
        g.lineTo(i - 128, 128);
        g.fill();
      }
    } else if (style === 2) {
      // chevrons across the chest
      g.globalAlpha = 0.85;
      for (let k = 0; k < 3; k++) {
        g.fillStyle = k === 1 ? hex(accent) : light;
        g.beginPath();
        const y = 30 + k * 22;
        g.moveTo(0, y);
        g.lineTo(64, y + 22);
        g.lineTo(128, y);
        g.lineTo(128, y + 10);
        g.lineTo(64, y + 32);
        g.lineTo(0, y + 10);
        g.fill();
      }
    } else if (style === 3) {
      // camo blobs
      for (let i = 0; i < 40; i++) {
        g.fillStyle = [light, dark, hex(accent)][i % 3];
        g.globalAlpha = i % 3 === 2 ? 0.55 : 0.7;
        g.beginPath();
        g.ellipse(R() * 128, R() * 128, 6 + R() * 16, 4 + R() * 10, R() * 3, 0, 6.3);
        g.fill();
      }
    } else {
      // colour-block panels
      g.globalAlpha = 0.9;
      g.fillStyle = hex(accent);
      g.fillRect(0, 44, 128, 16);
      g.fillStyle = dark;
      g.fillRect(0, 96, 128, 32);
      g.fillStyle = light;
      g.fillRect(0, 0, 128, 12);
    }
    // seams and a zip
    g.globalAlpha = 0.35;
    g.strokeStyle = shadeHex(jacket, 0.5);
    g.lineWidth = 2;
    for (const x of [32, 96]) {
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, 128);
      g.stroke();
    }
    g.globalAlpha = 1;
  });
}
function pantsTex(pants: number): THREE.Texture {
  return canvasTex(`p:${pants}`, 64, 64, (g) => {
    g.fillStyle = hex(pants);
    g.fillRect(0, 0, 64, 64);
    g.globalAlpha = 0.25;
    g.strokeStyle = shadeHex(pants, 0.55);
    for (let y = 6; y < 64; y += 9) {
      g.beginPath();
      g.moveTo(0, y);
      g.quadraticCurveTo(32, y + 4, 64, y);
      g.stroke();
    }
    g.fillStyle = shadeHex(pants, 1.3);
    g.fillRect(28, 0, 3, 64);
    g.globalAlpha = 1;
  });
}
function deckTex(color: number, stripe: number, ski: boolean): THREE.Texture {
  return canvasTex(`d:${color}:${stripe}:${ski}`, ski ? 32 : 64, 256, (g) => {
    const W = ski ? 32 : 64;
    const gr = g.createLinearGradient(0, 0, W, 256);
    gr.addColorStop(0, hex(color));
    gr.addColorStop(0.55, shadeHex(color, 1.35));
    gr.addColorStop(1, hex(stripe));
    g.fillStyle = gr;
    g.fillRect(0, 0, W, 256);
    g.globalAlpha = 0.7;
    for (let i = 0; i < 7; i++) {
      g.fillStyle = i % 2 ? hex(stripe) : shadeHex(color, 0.7);
      g.beginPath();
      const y = 30 + i * 30;
      g.moveTo(0, y);
      g.lineTo(W, y - 18);
      g.lineTo(W, y - 8);
      g.lineTo(0, y + 10);
      g.fill();
    }
    g.globalAlpha = 1;
  });
}

export interface PoseIn {
  grounded: boolean;
  /** crouching for a jump, 0-1 */
  crouch: number;
  /** where the stick winds the crouch: spin -1..1 (right +), flip -1..1 (forward +) */
  chSpin?: number;
  chFlip?: number;
  lean: number;
  speed?: number;
  tuck: boolean;
  spin: number;
  flip: number;
  /** a small body twist (stick during a flip-chambered jump) */
  twist?: number;
  spinning?: boolean;
  flipping?: boolean;
  grab: number;
  /** how far into reaching the grab, 0..1 (omitted: all the way) */
  grabIn?: number;
  tweak?: boolean;
  uber: Uber | null;
  uberT: number;
  /** how far into an Uber's pose (0..1; omitted: from uberT, played once) and, while winding down, how far left */
  uberEnv?: number;
  uberOut?: number;
  tumble: number;
  crashing: boolean;
  grinding: boolean;
  /** a shove being thrown: how far through the punch (0..1, 0 none) and which side of the course (-1 left, +1 right) */
  shove?: number;
  shoveDir?: number;
  boosting: boolean;
  t: number;
  /** riding switch: PI turned round (a skier backwards, a snowboarder the other foot forward); between 0 and PI while
   * turning round on the snow. Steering, leans and flips still read in the course's frame. */
  swYaw?: number;
  // ---- what the snow does to the body (drawing only; from the ground's shape under the rider)
  /** the slope across under the board (radians; the whole rider is tilted by it, the upper body stays upright) */
  bank?: number;
  /** the ground pushing up into the legs (m/s²: + in a dip or at the foot of a roller, - over a crest) */
  vAcc?: number;
  /** how hard the rider is turning, in g (+ toward the course's right) */
  latG?: number;
}

/** the joints that are eased toward a target each frame */
const JOINTS = ['aLx', 'aLy', 'aLz', 'aRx', 'aRy', 'aRz', 'fL', 'fR', 'tLx', 'tLz', 'tRx', 'tRz', 'sL', 'sR', 'toX', 'toY', 'toZ', 'hX', 'hY', 'hZ', 'roll', 'pitch', 'yaw', 'bRoll', 'bPitch', 'skL', 'skR', 'hipY'] as const;
type J = Record<(typeof JOINTS)[number], number>;
const zeroJ = (): J => Object.fromEntries(JOINTS.map((k) => [k, 0])) as J;

/** a pose as its mirror image (riding switch): left and right swap, and every twist (y) and sideways roll (z) of a
 * joint goes the other way. Bends (x) stay. The board's pitch (about an axis across it) turns over too; its roll
 * about its own length does not. The whole-body roll/pitch/yaw are the course's and are left alone. */
function mirrorPose(T: J): void {
  const sw = (a: keyof J, b: keyof J, neg: boolean) => {
    const k = neg ? -1 : 1;
    const t = T[a];
    T[a] = T[b] * k;
    T[b] = t * k;
  };
  sw('aLx', 'aRx', false);
  sw('aLy', 'aRy', true);
  sw('aLz', 'aRz', true);
  sw('fL', 'fR', false);
  sw('tLx', 'tRx', false);
  sw('tLz', 'tRz', true);
  sw('sL', 'sR', false);
  sw('skL', 'skR', true);
  T.toY = -T.toY;
  T.toZ = -T.toZ;
  T.hY = -T.hY;
  T.hZ = -T.hZ;
  T.bPitch = -T.bPitch;
}

/**
 * The eight grabs, as joint targets (absolute angles, radians), and what the tweak (X) adds on top. Body frame: the
 * rider faces +z; a snowboarder's left side is the board's nose, so L = front arm/leg, R = rear. Arm x: negative swings
 * the arm forward/up, positive back; arm z: away from the body is -z for the left arm, +z for the right. Thigh x
 * negative lifts the knee; shin x bends the knee.
 */
type Pose = Partial<J>;
const BOARD_GRABS: Record<number, { g: Pose; tw: Pose }> = {
  // L1 Melon: front hand to the heel edge between the feet, knees up, rear arm high
  1: { g: { aLx: 0.7, aLz: -0.25, fL: -0.2, aRx: -1.6, aRz: 0.9, tLx: -1.5, sL: 2.1, tRx: -1.3, sR: 1.9, toX: 0.55, toY: 0.25, hX: -0.2 }, tw: { tRx: 1.1, sR: -1.6, toY: 0.5, aRx: -0.6, bRoll: -0.4 } },
  // R1 Indy: rear hand to the toe edge between the feet
  2: { g: { aRx: -0.95, aRz: -0.15, fR: -0.25, aLx: -1.2, aLz: -1.2, tLx: -1.45, sL: 2.0, tRx: -1.45, sR: 2.0, toX: 0.7, toY: -0.2 }, tw: { tLx: 1.0, sL: -1.5, toY: -0.55, aLx: -0.8, bRoll: 0.45 } },
  // L2 Nose grab: front hand to the nose, front knee up high, rear leg long
  4: { g: { aLx: -0.5, aLz: -1.15, fL: -0.3, aRx: -0.4, aRz: 1.3, tLx: -1.6, sL: 2.1, tRx: -1.0, sR: 1.4, toZ: 0.45, toX: 0.45, hZ: 0.2 }, tw: { tRx: 0.5, sR: -0.7, toZ: 0.3, bPitch: 0.3 } },
  // R2 Tail grab: rear hand to the tail, rear knee up, front leg long
  8: { g: { aRx: 0.2, aRz: 1.15, fR: -0.3, aLx: -0.5, aLz: -1.3, tRx: -1.6, sR: 2.1, tLx: -1.0, sL: 1.4, toZ: -0.45, toX: 0.45, hZ: -0.2 }, tw: { tLx: 0.5, sL: -0.7, toZ: -0.3, bPitch: -0.3 } },
  // L1+L2 Japan: front hand on the toe edge, knees tucked tight and twisted, board pulled up behind, rear arm up
  5: { g: { aLx: -1.1, aLz: 0.35, fL: -0.4, aRx: -2.7, aRz: 0.4, tLx: -2.0, tLz: 0.45, sL: 2.5, tRx: -1.6, sR: 2.4, toX: 0.85, toY: 0.35, hX: -0.3 }, tw: { toX: 0.25, tLz: 0.35, tRx: 0.5, bPitch: 0.5, toY: 0.35 } },
  // L1+R1 Method: front hand on the heel edge, legs bent back so the board comes up behind, back arched, free arm out
  3: { g: { aLx: 0.95, aLz: -0.4, fL: -0.1, aRx: -2.2, aRz: 1.1, tLx: 0.25, sL: 2.3, tRx: 0.35, sR: 2.3, toX: -0.35, toY: 0.3, hX: 0.25 }, tw: { toX: -0.35, tLx: 0.4, tRx: 0.4, aRx: -0.5, bRoll: -0.6, hX: 0.15 } },
  // R1+R2 Stalefish: rear hand behind the rear leg to the heel edge, rear knee up, body twisted
  10: { g: { aRx: 1.05, aRz: 0.25, fR: 0.15, aLx: -1.4, aLz: -0.6, tRx: -1.7, sR: 2.2, tLx: -1.1, sL: 1.7, toX: 0.4, toY: -0.5 }, tw: { tLx: 0.9, sL: -1.3, toY: -0.5, bRoll: 0.5 } },
  // L2+R2 Rocket Air: both hands on the nose, rear leg straight, body stretched toward the nose
  12: { g: { aLx: -0.45, aLz: -1.3, fL: -0.2, aRx: -0.55, aRz: -1.45, fR: -0.2, tLx: -1.5, sL: 2.0, tRx: -0.6, sR: 0.8, toZ: 0.6, toX: 0.7, toY: 0.4 }, tw: { tLx: 0.7, sL: -1.0, tRx: 0.4, sR: -0.6, toZ: 0.25, bRoll: 0.5 } },
};
const SKI_GRABS: Record<number, { g: Pose; tw: Pose }> = {
  // L1 Safety: left hand to the left ski under the foot
  1: { g: { aLx: -0.35, aLz: -0.15, fL: -0.3, aRx: -1.0, aRz: 1.2, tLx: -1.6, sL: 2.2, tRx: -1.4, sR: 2.0, toX: 0.75 }, tw: { tRx: 1.0, sR: -1.4, toY: 0.4, skR: 0.3 } },
  // R1 Mute: right hand across to the left ski
  2: { g: { aRx: -0.8, aRz: -0.55, fR: -0.3, aLx: -1.4, aLz: -1.1, tLx: -1.7, sL: 2.2, tRx: -1.4, sR: 2.0, toX: 0.8, toY: 0.3 }, tw: { tRx: 0.8, sR: -1.2, toY: 0.35, skL: -0.35 } },
  // L2 Tip grab: knees up, left hand to the left tip
  4: { g: { aLx: -1.25, aLz: -0.2, fL: -0.1, aRx: -0.6, aRz: 1.3, tLx: -2.1, sL: 1.6, tRx: -1.6, sR: 1.9, toX: 0.9 }, tw: { tRx: 1.1, sR: -1.5, toZ: 0.3 } },
  // R2 Tail grab: right hand back to the right tail, right leg bent back
  8: { g: { aRx: 1.0, aRz: 0.35, fR: 0.1, aLx: -1.3, aLz: -0.9, tRx: 0.3, sR: 2.2, tLx: -1.3, sL: 1.8, toX: 0.2, toY: -0.35 }, tw: { tLx: 1.0, sL: -1.5, toY: -0.4, hY: -0.3 } },
  // L1+L2 Japan Air: both skis pulled up behind and together, left hand on the right ski, back bowed
  5: { g: { aLx: -0.2, aLz: 0.5, fL: -0.6, aRx: -2.5, aRz: 0.6, tLx: 0.2, tLz: 0.25, sL: 2.4, tRx: 0.2, tRz: -0.25, sR: 2.4, toX: 0.5, hX: -0.35, skL: 0.4, skR: -0.4 }, tw: { toX: 0.3, tLx: 0.35, tRx: 0.35, aRx: -0.4 } },
  // L1+R1 Iron Cross: skis crossed in an X behind, hands to the tips
  3: { g: { aLx: 0.6, aLz: -0.5, aRx: 0.6, aRz: 0.5, tLx: 0.25, tLz: 0.35, sL: 2.0, tRx: 0.25, tRz: -0.35, sR: 2.0, toX: -0.2, skL: 0.75, skR: -0.75 }, tw: { skL: 0.35, skR: -0.35, toX: -0.3, hX: 0.2 } },
  // R1+R2 Critical: right hand grabs the left ski behind, right leg long
  10: { g: { aRx: 0.9, aRz: -0.2, fR: 0.2, aLx: -1.5, aLz: -1.0, tLx: 0.2, sL: 2.2, tRx: -0.6, sR: 0.3, toX: 0.15, toY: -0.5 }, tw: { tRx: -0.6, toY: -0.4, skR: 0.4 } },
  // L2+R2 Daffy: one leg straight forward, one straight back, arms wide
  12: { g: { aLx: -0.3, aLz: -1.45, aRx: -0.3, aRz: 1.45, tLx: -1.35, sL: 0.1, tRx: 0.95, sR: 0.25, toX: 0.15 }, tw: { tLx: -0.4, tRx: 0.45, aLz: -0.3, aRz: 0.3, toX: 0.25 } },
};

/** how much bigger a tweak's own moves are than the table says */
const TWEAK_GAIN = 1.9;
/** for each grab, how the whole body lays over when it is tweaked: [roll, pitch] (radians) */
const BOARD_LAY: Record<number, [number, number]> = { 1: [0.55, 0.1], 2: [-0.55, 0.1], 4: [0.35, -0.45], 8: [-0.35, 0.45], 5: [0.5, 0.35], 3: [-0.6, -0.35], 10: [-0.55, 0.3], 12: [0.45, -0.5] };
const SKI_LAY: Record<number, [number, number]> = { 1: [0.5, 0.15], 2: [-0.5, 0.15], 4: [0.2, -0.5], 8: [-0.25, 0.45], 5: [0.45, 0.4], 3: [-0.5, -0.4], 10: [-0.6, 0.25], 12: [0.35, -0.3] };

const V1 = new THREE.Vector3();
const V2 = new THREE.Vector3();
const V3 = new THREE.Vector3();
const Q1 = new THREE.Quaternion();
const Q2 = new THREE.Quaternion();
const M1 = new THREE.Matrix4();
const M2 = new THREE.Matrix4();
const M3 = new THREE.Matrix4();
const E1 = new THREE.Euler();
const E2 = new THREE.Euler();
const V4 = new THREE.Vector3();
const ZAX = new THREE.Vector3(0, 0, 1);
const XAX = new THREE.Vector3(1, 0, 0);
const smooth = (x: number) => x * x * (3 - 2 * x);
const TAU = Math.PI * 2;

export class RiderModel {
  root = new THREE.Group();
  spinner = new THREE.Group();
  body = new THREE.Group();
  boardG = new THREE.Group();
  hips = new THREE.Group();
  torso = new THREE.Group();
  head = new THREE.Group();
  armL: THREE.Group;
  armR: THREE.Group;
  foreL: THREE.Group;
  foreR: THREE.Group;
  thighL: THREE.Group;
  thighR: THREE.Group;
  shinL: THREE.Group;
  shinR: THREE.Group;
  footL!: THREE.Mesh;
  footR!: THREE.Mesh;
  skiL = new THREE.Group();
  skiR = new THREE.Group();
  poles: THREE.Group[] = [];
  ski: boolean;
  k: number;
  private splay: number;
  private cur: J = zeroJ();
  private crouchV = 0;
  private crouchX = 0.2;
  private wasGrounded = true;
  private grindK = 0;
  /** how far into a tweak (0-1, with a little overshoot as it snaps in) */
  private tweakK = 0;
  private tweakV = 0;
  private first = true;

  /** the continuous skin, and its cloth's uniforms (this rider's own) */
  skin: THREE.SkinnedMesh | null = null;
  clothU: ClothU = { uFlow: { value: new THREE.Vector3() }, uWindK: { value: 0 }, uT: { value: 0 } };
  // ---- the body's own motion on top of the pose (see dynamics()): each a spring, so it overshoots and settles
  private hood: THREE.Group | null = null;
  /** how much the riding motion is on (eases in on the snow, out in the air and in tricks) */
  private dynK = 0;
  /** the upper body thrown about by turns (sideways) and by speeding up / slowing down (fore and aft) */
  private latX = 0;
  private latV = 0;
  private fwdX = 0;
  private fwdV = 0;
  /** the arms flung up by a bump, and the hood bouncing */
  private armX = 0;
  private armV = 0;
  private hoodX = 0;
  private hoodV = 0;
  private lastSpeed = -1;
  private accF = 0;

  /** parts of the cosmetics that move (a propeller, a cape, a balloon, jetpack flames, wings) */
  private movers: THREE.Object3D[] = [];

  constructor(rider: Rider, outfitIdx: number, gearId: string, looks?: Looks) {
    const base = rider.outfits[outfitIdx] ?? rider.outfits[0];
    // clothes from the Store replace the rider's signature outfit
    const cd = looks?.clothes ? CLOTHES_DEF[looks.clothes] : undefined;
    const of = cd ? { ...base, jacket: cd.jacket, pants: cd.pants, accent: cd.accent } : base;
    const gear = gearById(gearId);
    this.ski = rider.discipline === 'ski';
    const k = rider.build;
    this.k = k;
    this.root.add(this.spinner);
    this.spinner.position.y = 0.9;
    this.spinner.add(this.body, this.boardG);
    this.body.position.y = -0.9;

    const cid = looks?.clothes ?? '';
    const fab = { rough: cd?.metal ? 0.3 : 0.82, metal: cd?.metal ?? 0 };
    const jacketM = cd
      ? cd.print
        ? smat(0xffffff, { map: canvasTex('cl:' + cid, 128, 128, cd.print), key: 'clj' + cid, ...fab })
        : smat(cd.jacket, fab)
      : smat(of.jacket, { map: jacketTex(rider.id + outfitIdx, of.jacket, of.accent), key: `j${rider.id}${outfitIdx}`, rough: 0.82 });
    const sleeveM = cd?.print ? jacketM : smat(of.jacket, fab);
    const pantsM = cd
      ? cd.pantsPrint
        ? smat(0xffffff, { map: canvasTex('clp:' + cid, 128, 128, cd.pantsPrint), key: 'clp' + cid, ...fab })
        : smat(cd.pants, fab)
      : smat(of.pants, { map: pantsTex(of.pants), key: `p${of.pants}`, rough: 0.85 });
    const accentM = smat(of.accent, { rough: 0.6 });
    const darkM = smat(0x1e1f26, { rough: 0.55 });
    const skinM = smat(rider.skin, { rough: 0.55 });
    // (the jacket and sleeves flap more than the trousers; metal suits and bare skin do not ripple)
    if (!cd?.metal) {
      cloth(jacketM, 0.011);
      if (sleeveM !== jacketM) cloth(sleeveM, 0.009);
      cloth(pantsM, 0.006);
    }
    const upM = cd?.bare?.upper ? skinM : sleeveM;
    const foreM = cd?.bare?.fore ? skinM : sleeveM;
    const thighM = cd?.bare?.thigh ? skinM : pantsM;
    const shinM = cd?.bare?.shin ? skinM : pantsM;
    const rideBuild = looks?.ride ? (this.ski ? SKI_BUILD[looks.ride] : BOARD_BUILD[looks.ride]) : undefined;

    // the board or the skis
    const baseM = smat(0x15161b, { rough: 0.25, key: 'base' });
    const edgeM = smat(0x9aa0a8, { rough: 0.25, metal: 0.9, key: 'edge' });
    const gc = gear?.color ?? 0x666666;
    const gs = gear?.stripe ?? 0xffffff;
    if (this.ski) {
      const skiM = smat(gc, { map: deckTex(gc, gs, true), key: `s${gc}${gs}`, rough: 0.35 });
      for (const g of [this.skiL, this.skiR]) {
        if (rideBuild) (rideBuild as (G: THREE.Group) => void)(g);
        // one shaped ski: sidecut, a turned-up tip and tail, printed top, dark base, steel edges
        else g.add(mesh(skiGeometry(), [skiM, baseM, edgeM], 0, -0.1, 0.08));
        g.add(mesh(rbox(0.12, 0.06, 0.32, 0.02), darkM, 0, -0.06, 0));
        this.boardG.add(g);
      }
    } else {
      const deckM = smat(gc, { map: deckTex(gc, gs, false), key: `d${gc}${gs}`, rough: 0.35 });
      if (rideBuild) (rideBuild as (B: THREE.Group) => void)(this.boardG);
      // one shaped board: sidecut, rockered nose and tail, printed top sheet, dark base, steel edges
      else this.boardG.add(mesh(boardGeometry(), [deckM, baseM, edgeM], 0, -0.1, 0));
      for (const end of [1, -1]) {
        // bindings: base plate and a high-back
        this.boardG.add(mesh(rbox(0.26, 0.05, 0.16, 0.02), darkM, 0, -0.07, end * 0.26));
        const hb = mesh(rbox(0.04, 0.16, 0.14, 0.015), accentM, 0.13, -0.0, end * 0.26);
        this.boardG.add(hb);
      }
    }

    if (!this.ski) this.body.rotation.y = Math.PI / 2;
    this.body.add(this.hips);
    this.hips.position.y = 0.95 * k;
    const hipW = 0.12 * k;
    const legX = this.ski ? 0.15 : 0.26;
    this.splay = Math.atan2(legX - hipW, 0.9 * k);
    const mk = (side: number): [THREE.Group, THREE.Group, THREE.Mesh] => {
      const th = limb(thighM, 0.46 * k, 0.088 * k);
      th.position.set(side * hipW, 0, 0);
      const sh = limb(shinM, 0.46 * k, 0.08 * k);
      sh.position.y = -0.46 * k;
      sh.name = 'shin';
      // a chunky boot with a coloured sole
      const boot = body(mesh(rbox(0.16 * k, 0.15, 0.3, 0.05), darkM, 0, -0.46 * k, 0.04));
      boot.add(body(mesh(rbox(0.17 * k, 0.04, 0.32, 0.015), accentM, 0, -0.07, 0)));
      boot.name = side < 0 ? 'footL' : 'footR';
      sh.add(boot);
      th.add(sh);
      this.hips.add(th);
      return [th, sh, boot];
    };
    [this.thighL, this.shinL, this.footL] = mk(-1);
    [this.thighR, this.shinR, this.footR] = mk(1);
    this.hips.add(body(mesh(rbox(0.36 * k, 0.22, 0.25 * k, 0.08), pantsM, 0, 0.02, 0)));

    // the jacket: puffy, printed, with a hem, a collar, a hood hanging down the back, straps and a small pack
    this.hips.add(this.torso);
    this.torso.add(body(mesh(rbox(0.46 * k, 0.62 * k, 0.31 * k, 0.13), jacketM, 0, 0.32 * k, 0)));
    this.torso.add(body(mesh(rbox(0.48 * k, 0.08, 0.33 * k, 0.035), accentM, 0, 0.05 * k, 0)));
    const collar = body(mesh(new THREE.TorusGeometry(0.1 * k, 0.045 * k, 8, 18), sleeveM, 0, 0.63 * k, 0));
    collar.rotation.x = Math.PI / 2;
    this.torso.add(collar);
    if (!cd?.noHood) {
      // the hood hangs from a pivot at the collar, so it can bounce and blow back
      const hp = new THREE.Group();
      hp.position.set(0, 0.66 * k, -0.1 * k);
      const hood = body(mesh(sphere(0.15 * k), sleeveM, 0, -0.06 * k, -0.05 * k));
      hood.scale.set(1.05, 0.75, 0.6);
      hp.add(hood);
      this.torso.add(hp);
      this.hood = hp;
    }
    if (!cd?.noPack) {
      this.torso.add(body(mesh(rbox(0.3 * k, 0.34 * k, 0.12 * k, 0.05), darkM, 0, 0.36 * k, -0.2 * k)));
      for (const sx of [-0.11, 0.11]) this.torso.add(body(mesh(rbox(0.045 * k, 0.44 * k, 0.03, 0.012), darkM, sx * k, 0.38 * k, 0.155 * k)));
    }
    const mkArm = (side: number): [THREE.Group, THREE.Group] => {
      const up = limb(upM, 0.32 * k, 0.066 * k);
      up.position.set(side * 0.28 * k, 0.55 * k, 0);
      const fo = limb(foreM, 0.3 * k, 0.059 * k);
      fo.position.y = -0.32 * k;
      fo.add(body(mesh(cylinder(0.064 * k, 0.064 * k, 0.05), accentM, 0, -0.27 * k, 0)));
      const glove = body(mesh(sphere(0.07 * k), darkM, 0, -0.34 * k, 0));
      glove.scale.set(1, 1.2, 0.85);
      fo.add(glove);
      up.add(fo);
      this.torso.add(up);
      if (this.ski) {
        const pole = new THREE.Group();
        pole.add(mesh(cylinder(0.013, 0.01, 1.15), smat(0x2a2d33, { rough: 0.3, metal: 0.6 }), 0, -0.45, 0.05));
        pole.add(mesh(cylinder(0.055, 0.055, 0.015), accentM, 0, -0.95, 0.05));
        pole.position.y = -0.34 * k;
        fo.add(pole);
        this.poles.push(pole);
      }
      return [up, fo];
    };
    [this.armL, this.foreL] = mkArm(-1);
    [this.armR, this.foreR] = mkArm(1);

    // head: face, nose, goggles with a glossy lens on a strap
    this.torso.add(this.head);
    this.head.position.y = 0.74 * k;
    this.head.add(body(mesh(capsule(0.05, 0.08), skinM, 0, -0.15, 0)));
    const skull = body(mesh(sphere(0.155), skinM, 0, 0, 0));
    skull.scale.set(1, 1.12, 1.02);
    this.head.add(skull);
    this.head.add(body(mesh(sphere(0.028), skinM, 0, -0.02, 0.155)));
    this.head.add(mesh(cylinder(0.162, 0.162, 0.05, true), darkM, 0, 0.04, 0));
    const lens = mesh(rbox(0.25, 0.085, 0.07, 0.03), smat(of.accent, { rough: 0.12, metal: 0.65, glow: 0.18 }), 0, 0.04, 0.135);
    this.head.add(lens);
    // the Store's headwear, accessory and costume parts
    const rig: Rig = { k, ski: this.ski, torso: this.torso, hips: this.hips, head: this.head, armL: this.armL, armR: this.armR, boardG: this.boardG, skin: rider.skin, hair: rider.hair };
    const hb = looks?.head ? HEAD_BUILD[looks.head] : undefined;
    if (hb) hb(this.head, rig);
    else this.addHat(of.hat, of.hatColor, rider.hair);
    cd?.extra?.(rig);
    if (looks?.acc) ACC_BUILD[looks.acc]?.(rig);
    // ---- one continuous skin for the body and clothes (render/skinBody.ts), replacing the parts above
    this.head.scale.setScalar(HEAD_SCALE);
    try {
      const u = this.clothU;
      const bm = (m: THREE.Material, f: number) => bodyMaterial(m, u, f);
      const packM = smat(0x24262e, { rough: 0.7, key: 'pack' });
      const mats = { jacket: bm(jacketM, 1), upper: bm(upM, 0.8), fore: bm(foreM, 0.8), pelvis: bm(pantsM, 0.5), thigh: bm(thighM, 0.7), shin: bm(shinM, 1), glove: bm(darkM, 0.2), skin: bm(skinM, 0), gaiter: bm(accentM, 0.4), boot: bm(smat(0x1b1c22, { rough: 0.35, key: 'boot' }), 0), sole: bm(accentM, 0), pack: bm(packM, 0.15) };
      const joints = [this.hips, this.thighL, this.shinL, this.thighR, this.shinR, this.torso, this.armL, this.foreL, this.armR, this.foreR, this.head, this.hood ?? this.torso, this.footL, this.footR];
      // (made in the background: the simple body stands in for the moment it takes, then the skin takes its place)
      buildSkin({ k, ski: this.ski, noHood: !!cd?.noHood, noPack: !!cd?.noPack, root: this.root, joints }, mats, visuals.quality === 'low' ? 0.025 : visuals.quality === 'medium' ? 0.016 : 0.0135, HEAD_SCALE)
        .then((sm) => {
          if (this.gone) {
            sm.removeFromParent();
            return;
          }
          this.skin = sm;
          sm.castShadow = this.shadowOn;
          this.root.traverse((o) => {
            if (o.userData.bodyPart) (o as THREE.Mesh).geometry = EMPTY;
          });
        })
        .catch((e) => console.warn('rider skin', e));
    } catch (e) {
      console.warn('rider skin', e);
    }
    this.root.traverse((o) => {
      if (/^(spinner|flap|bob|flame|wing-1|wing1)$/.test(o.name)) {
        o.userData.base = { x: o.position.x, y: o.position.y, z: o.position.z, rx: o.rotation.x, rz: o.rotation.z };
        this.movers.push(o);
      }
    });
  }

  /** the moving bits of cosmetics */
  private animateMovers(t: number, speed: number): void {
    for (const o of this.movers) {
      const b = o.userData.base as { x: number; y: number; z: number; rx: number; rz: number };
      if (o.name === 'spinner') o.rotation.y = t * (8 + speed * 0.6);
      else if (o.name === 'flap') o.rotation.x = b.rx + Math.sin(t * 9) * 0.12 + Math.min(0.9, speed * 0.02);
      else if (o.name === 'bob') o.position.y = b.y + Math.sin(t * 2.2) * 0.06;
      else if (o.name === 'flame') o.scale.set(1, 0.8 + Math.random() * 0.6, 1);
      else o.rotation.z = b.rz + Math.sin(t * 6) * 0.2 * (o.name === 'wing1' ? 1 : -1);
    }
  }

  private addHat(h: string, c: number, hair: number): void {
    const H = this.head;
    const cm = smat(c, { rough: 0.8 });
    const hm = smat(hair, { rough: 0.9 });
    const put = (geo: THREE.BufferGeometry, m: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number) => {
      const p = mesh(geo, m, x, y, z);
      p.scale.set(sx, sy, sz);
      H.add(p);
      return p;
    };
    if (h === 'beanie') {
      put(sphere(1), cm, 0.172, 0.15, 0.175, 0, 0.075, -0.005);
      put(new THREE.TorusGeometry(0.155, 0.03, 8, 20), cm, 1, 1, 1, 0, 0.07, 0).rotation.x = Math.PI / 2;
      put(sphere(1), smat(0xffffff, { rough: 1 }), 0.055, 0.055, 0.055, 0, 0.235, 0);
    } else if (h === 'helmet') {
      put(sphere(1), smat(c, { rough: 0.3, metal: 0.2 }), 0.185, 0.17, 0.2, 0, 0.065, -0.01);
      put(rbox(0.2, 0.025, 0.08, 0.01), smat(c, { rough: 0.3 }), 1, 1, 1, 0, 0.12, 0.17);
    } else if (h === 'mohawk') {
      put(sphere(1), hm, 0.162, 0.12, 0.165, 0, 0.05, 0);
      put(rbox(0.05, 0.16, 0.3, 0.02), smat(c, { glow: 0.35 }), 1, 1, 1, 0, 0.18, -0.02);
    } else if (h === 'afro') {
      put(sphere(1), hm, 0.25, 0.22, 0.24, 0, 0.1, -0.03);
    } else if (h === 'pony') {
      put(sphere(1), hm, 0.168, 0.125, 0.17, 0, 0.065, -0.01);
      put(capsule(0.04, 0.22), hm, 1, 1, 1, 0, -0.03, -0.2).rotation.x = 0.5;
    } else if (h === 'bun') {
      put(sphere(1), hm, 0.166, 0.125, 0.168, 0, 0.065, 0);
      put(sphere(1), cm, 0.08, 0.08, 0.08, 0, 0.21, -0.06);
    } else if (h === 'cap') {
      put(sphere(1), cm, 0.168, 0.11, 0.17, 0, 0.085, 0);
      put(rbox(0.2, 0.02, 0.16, 0.008), cm, 1, 1, 1, 0, 0.09, 0.17);
    } else {
      put(sphere(1), hm, 0.162, 0.1, 0.165, 0, 0.07, 0);
    }
  }

  /** how far below the hips the foot is (vertically, in the body frame) for these leg angles */
  private legDrop(a: number, c: number, b: number): number {
    const L = 0.46 * this.k;
    return L * Math.cos(a) * Math.cos(c) + L * (Math.cos(a) * Math.cos(b) * Math.cos(c) - Math.sin(a) * Math.sin(b));
  }

  pose(p: PoseIn, dt: number): void {
    const t = p.t;
    const ski = this.ski;
    const air = !p.grounded && !p.grinding;
    const speed = p.speed ?? 15;
    // Riding switch the rider is turned round and posed as their own mirror image (L and R swapped), which is a
    // snowboarder's other stance and a skier facing back up the hill. Whatever the course drives (the lean of a carve,
    // which way a shove or a wind-up goes) is turned into the rider's own frame first, so it still comes out the
    // same way on the snow.
    const swY = p.swYaw ?? 0;
    const cs = Math.cos(swY);
    const sw = cs < 0;
    const lean = p.lean;
    /** the lean as the body feels it: a snowboarder turned round carves the same way on their other edge */
    const bl = sw && !ski ? -lean : lean;
    /** a turn of the body (yaw) comes out the other way in the mirror image */
    const yw = sw ? -1 : 1;
    const chS = yw * (p.chSpin ?? 0);
    const chF = (sw && ski ? -1 : 1) * (p.chFlip ?? 0);
    // landing: the legs take the hit and spring back
    if (p.grounded && !this.wasGrounded) this.crouchV -= 4.5;
    this.wasGrounded = p.grounded || p.grinding;

    // ------------------------------------------------ the target pose
    const T = zeroJ();
    let crouch = 0.22 + Math.min(0.15, speed * 0.004);
    if (p.tuck) crouch += 0.5;
    if (p.crouch > 0.02) crouch = 0.45 + p.crouch * 0.75;
    if (air) crouch = p.flipping ? 0.95 : 0.5;
    // on a rail: a steady boardslide crouch, or wound right down like on the snow when chambering a jump off it
    if (p.grinding) crouch = p.crouch > 0.02 ? 0.45 + p.crouch * 0.75 : 0.45;
    // the end of an Uber: the board or skis are back under the feet, and the rider crouches right down, slaps them on
    // with both hands and stands back up (the last LOCK of winding down)
    const uOut = p.uberOut ?? 1;
    const su = p.uber && p.uberEnv !== undefined && uOut < LOCK ? 1 - uOut / LOCK : -1;
    const stomp = su < 0 ? 0 : smooth(Math.min(1, su / 0.25)) * (1 - smooth(Math.max(0, (su - 0.6) / 0.4)));
    if (stomp > 0) crouch = Math.max(crouch, 0.5 + 0.75 * stomp);
    // the legs soak up the snow: bent deeper where it pushes up (a dip, the foot of a roller), longer over a crest,
    // with a kick to the spring so it gives and comes back
    const vAcc = !air && !p.crashing ? Math.max(-25, Math.min(40, p.vAcc ?? 0)) : 0;
    crouch += Math.max(-0.12, Math.min(0.32, vAcc * 0.008));
    this.crouchV += vAcc * 0.09 * Math.min(dt, 0.05);
    // crouch is a spring (so it overshoots a little after a landing)
    this.crouchV += ((crouch - this.crouchX) * 160 - this.crouchV * 15) * Math.min(dt, 0.05);
    this.crouchX = Math.max(0, Math.min(1.35, this.crouchX + this.crouchV * Math.min(dt, 0.05)));
    const c = this.crouchX;
    const knee = c * 1.45;
    T.tLx = T.tRx = -knee * 0.58;
    T.sL = T.sR = knee;
    T.tLz = -this.splay;
    T.tRz = this.splay;
    T.toX = c * 0.42;

    if (!air) {
      // carving: roll onto the edge, the upper body and head counter it
      T.roll = -lean * (ski ? 0.42 : 0.55);
      T.toZ = bl * 0.22;
      T.hZ = bl * 0.18;
      if (ski) {
        T.aLx = -0.55;
        T.aLz = -0.32;
        T.aRx = -0.55;
        T.aRz = 0.32;
        T.fL = T.fR = -0.75;
        // knees into the hill, and a pole plant on the inside of the turn
        T.tLz += bl * 0.16;
        T.tRz += bl * 0.16;
        const plant = Math.max(0, Math.sin(t * 3.6)) * Math.min(1, Math.abs(bl) * 1.6);
        if (bl > 0) T.aRx -= plant * 0.55;
        else T.aLx -= plant * 0.55;
        T.toY = -yw * lean * 0.12;
      } else {
        // a snowboarder looks down the hill over the front shoulder; heel-side turns sit back, toe-side drive the knees
        T.hY = -1.15 + bl * 0.15;
        T.toY = -0.32 + bl * 0.28;
        const heel = Math.max(0, bl);
        const toe = Math.max(0, -bl);
        T.toX += toe * 0.35 - heel * 0.3;
        T.tLx -= toe * 0.25;
        T.tRx -= toe * 0.25;
        T.aLx = -0.35 - heel * 0.4;
        T.aLz = -0.85 + toe * 0.2;
        T.aRx = -0.1 + toe * 0.3;
        T.aRz = 0.55 + heel * 0.25;
        T.fL = -0.45;
        T.fR = -0.35;
      }
      // terrain chatter and a little sway with speed
      const sp = Math.min(1, speed / 30);
      T.hipY = Math.sin(t * 13.1) * 0.012 * sp + Math.sin(t * 7.3) * 0.008 * sp;
      T.toZ += Math.sin(t * 2.1) * 0.03;
      if (p.tuck) {
        T.toX += 0.45;
        T.aLx = T.aRx = -1.0;
        T.aLz = -0.15;
        T.aRz = 0.15;
        T.fL = T.fR = -1.3;
        if (!ski) T.hY = -1.3;
      }
      if (p.boosting) {
        T.toX += 0.3;
        T.aLx += 0.9;
        T.aRx += 0.9;
      }
      // winding up for a jump: deep crouch, shoulders turned against the spin, or loaded fore/aft for a flip
      if (p.crouch > 0.02) {
        const w = Math.min(1, p.crouch * 1.5);
        T.toY += -chS * 0.95 * w;
        T.hY += chS * 0.4 * w;
        T.aLz -= 0.4 * w;
        T.aRz += 0.4 * w;
        if (chF < -0.2) {
          // back flip: sit back, arms swung down and back ready to throw up
          T.toX += chF * 0.45 * w;
          T.aLx = T.aRx = 0.9 * w;
        } else if (chF > 0.2) {
          // front flip: fold forward, arms back
          T.toX += chF * 0.55 * w;
          T.aLx = T.aRx = 1.1 * w;
        }
        T.aLx += chS * 0.5 * w;
        T.aRx -= chS * 0.5 * w;
      }
      // a shove: out fast, back slower. On skis the arm on that side punches straight out; a snowboarder (facing the
      // course's left) shoves with both hands out in front, or swings the front hand back to hit behind their back
      if (p.shove && p.shove > 0) {
        const k = p.shove < 0.3 ? smooth(p.shove / 0.3) : smooth(Math.max(0, 1 - (p.shove - 0.3) / 0.7));
        // (a snowboarder turned round faces the other side of the course)
        const d = (sw && !ski ? -1 : 1) * (p.shoveDir ?? 1);
        const mix = (cur: number, to: number) => cur + (to - cur) * k;
        if (ski) {
          // (seen from behind, the model's L arm is on the course's right)
          if (d > 0) {
            T.aLx = mix(T.aLx, -0.2);
            T.aLz = mix(T.aLz, -1.55);
            T.fL = mix(T.fL, 0);
          } else {
            T.aRx = mix(T.aRx, -0.2);
            T.aRz = mix(T.aRz, 1.55);
            T.fR = mix(T.fR, 0);
          }
          T.toZ += d * 0.22 * k;
          T.toY += -d * 0.35 * k;
        } else if (d < 0) {
          T.aLx = mix(T.aLx, -1.55);
          T.aRx = mix(T.aRx, -1.55);
          T.aLz = mix(T.aLz, -0.1);
          T.aRz = mix(T.aRz, 0.1);
          T.fL = mix(T.fL, 0);
          T.fR = mix(T.fR, 0);
          T.toX += 0.3 * k;
          T.toY += 0.35 * k;
        } else {
          T.aLx = mix(T.aLx, 1.9);
          T.aLz = mix(T.aLz, -0.35);
          T.fL = mix(T.fL, 0);
          T.toY += -0.6 * k;
          T.hY += 0.5 * k;
        }
      }
      if (p.grinding) {
        // arms out for balance, unless winding up a jump off the rail (then the wind-up pose above shows)
        if (p.crouch <= 0.02) {
          T.aLx = T.aRx = -0.2;
          T.aLz = -1.35 + Math.sin(t * 6) * 0.25;
          T.aRz = 1.35 + Math.sin(t * 6 + 2) * 0.25;
          T.fL = T.fR = -0.2;
        }
        T.roll = Math.sin(t * 4.3) * 0.08 - lean * 0.1;
        T.hY = (ski ? -1.1 : -1.2) + (p.crouch > 0.02 ? chS * 0.4 : 0);
      }
    } else {
      // in the air: arms out for balance, pulled in tight to spin, hugging the knees to flip
      T.aLz = -1.0 + Math.sin(t * 3) * 0.15;
      T.aRz = 1.0 - Math.sin(t * 3 + 1) * 0.15;
      T.aLx = T.aRx = -0.25;
      T.fL = T.fR = -0.4;
      if (!ski) T.hY = -1.1;
      if (p.spinning) {
        T.aLz = -0.35;
        T.aRz = 0.35;
        T.aLx = T.aRx = -0.8;
        T.fL = T.fR = -1.6;
      }
      if (p.flipping) {
        T.aLx = T.aRx = -1.1;
        T.aLz = -0.25;
        T.aRz = 0.25;
        T.fL = T.fR = -0.6;
        T.toX += 0.3;
      }
      T.yaw = (p.twist ?? 0) * 0.8;
      T.toY += -yw * (p.twist ?? 0) * 0.5;
      T.hipY = 0;
    }
    // a skier riding backwards looks down the hill over a shoulder (less so in the air)
    if (sw && ski && !p.grinding) {
      const k = air ? 0.5 : 1;
      T.hY += 1.25 * k;
      T.toY += 0.45 * k;
    }
    if (stomp > 0) {
      const mix = (cur: number, to: number) => cur + (to - cur) * stomp;
      T.toX = mix(T.toX, 0.95);
      T.aLx = mix(T.aLx, -0.55);
      T.aRx = mix(T.aRx, -0.55);
      T.aLz = mix(T.aLz, -0.2);
      T.aRz = mix(T.aRz, 0.2);
      T.fL = mix(T.fL, -0.15);
      T.fR = mix(T.fR, -0.15);
      T.hX = mix(T.hX, 0.35);
    }
    // the whole-body lean of a grab is the rider's own, so it is mirrored with them (below)
    const roll0 = T.roll;
    const pitch0 = T.pitch;
    const yaw0 = T.yaw;

    // the eight grabs, and the tweak on top
    const table = ski ? SKI_GRABS : BOARD_GRABS;
    const gp = p.grab ? table[p.grab] : null;
    if (gp && !p.uber) {
      // reaching for it takes a moment (the grab only counts once it is in): the body moves into it over that time
      const gk = smooth(Math.max(0, Math.min(1, p.grabIn ?? 1)));
      for (const [k, v] of Object.entries(gp.g)) T[k as keyof J] += ((v as number) - T[k as keyof J]) * gk;
      // the tweak: its own moves, made big, and the whole body laid over (a different way for every grab)
      const tw = this.tweakK;
      if (tw > 0.01) {
        for (const [k, v] of Object.entries(gp.tw)) T[k as keyof J] += (v as number) * TWEAK_GAIN * tw;
        const lay = (ski ? SKI_LAY : BOARD_LAY)[p.grab] ?? [0, 0];
        T.roll += lay[0] * tw;
        T.pitch += lay[1] * tw;
        T.toY += lay[0] * 0.5 * tw;
        // the free arm flings out for balance
        T.aLz -= 0.35 * tw;
        T.aRz += 0.35 * tw;
      }
      // keep every joint inside what a body can do
      T.tLx = Math.max(-2.5, Math.min(1.0, T.tLx));
      T.tRx = Math.max(-2.5, Math.min(1.0, T.tRx));
      T.sL = Math.max(0, Math.min(2.7, T.sL));
      T.sR = Math.max(0, Math.min(2.7, T.sR));
      T.toX = Math.max(-0.9, Math.min(1.3, T.toX));
    }
    if (sw) {
      // a grab's own lay, mirrored: across the course for a snowboarder (keeps its pitch), front to back for a skier
      // (keeps its roll); a turn of the whole body comes out the other way for both
      const dR = T.roll - roll0;
      const dP = T.pitch - pitch0;
      T.yaw = yaw0 - (T.yaw - yaw0);
      if (ski) T.pitch = pitch0 - dP;
      else T.roll = roll0 - dR;
      mirrorPose(T);
    }

    // ------------------------------------------------ ease every joint toward its target
    const C = this.cur;
    // the tweak snaps in on a spring (a little overshoot), and lets go just as fast
    const want = gp && p.tweak && !p.uber ? 1 : 0;
    this.tweakV += ((want - this.tweakK) * 420 - this.tweakV * 26) * Math.min(dt, 0.05);
    this.tweakK = Math.max(0, Math.min(1.25, this.tweakK + this.tweakV * Math.min(dt, 0.05)));
    const fast = Math.min(1, dt * (gp ? (p.tweak ? 24 : 12) : p.shove ? 30 : 11));
    for (const k of JOINTS) C[k] = this.first ? T[k] : C[k] + (T[k] - C[k]) * fast;
    this.first = false;
    this.grindK += ((p.grinding ? 1 : 0) - this.grindK) * Math.min(1, dt * 10);

    // ------------------------------------------------ apply
    const sp = this.spinner;
    sp.position.set(0, 0.9, 0);
    // turned round (switch): the course's lean, pitch and flips are put through the turn, so they still go the same
    // way on the snow (a front flip still goes over forward down the hill)
    sp.rotation.set(C.pitch * cs, C.yaw + p.spin + swY + this.grindK * (Math.PI / 2), C.roll * cs, 'YXZ');
    sp.rotation.x += p.flip * yw;
    this.body.position.set(0, -0.9, 0);
    this.body.rotation.set(0, ski ? 0 : Math.PI / 2, 0, 'XYZ');
    this.armL.rotation.set(C.aLx, C.aLy, C.aLz);
    this.armR.rotation.set(C.aRx, C.aRy, C.aRz);
    this.foreL.rotation.set(C.fL, 0, 0);
    this.foreR.rotation.set(C.fR, 0, 0);
    // a skier crosses or splays the skis by turning the whole leg, so boot and ski always turn together
    this.thighL.rotation.set(C.tLx, ski ? C.skL : 0, C.tLz);
    this.thighR.rotation.set(C.tRx, ski ? C.skR : 0, C.tRz);
    this.shinL.rotation.set(C.sL, 0, 0);
    this.shinR.rotation.set(C.sR, 0, 0);
    // the ankle: on the snow it keeps the boots flat however bent the knees are; in the air it relaxes, so the boots
    // (and a skier's skis, which never leave the soles) follow the legs into the grab
    const ank = (a: number) => Math.max(-1.6, Math.min(1.6, -a * (air ? 0.78 : 1)));
    this.footL.rotation.set(ank(C.tLx + C.sL), 0, 0);
    this.footR.rotation.set(ank(C.tRx + C.sR), 0, 0);
    this.torso.rotation.set(C.toX, C.toY, C.toZ, 'YXZ');
    this.head.rotation.set(C.hX - C.toX * 0.6, C.hY - C.toY * 0.5, C.hZ - C.toZ * 0.7, 'YXZ');
    for (const pl of this.poles) pl.rotation.set(0.9 + c * 0.4, 0, 0);
    // on the snow the hips sit where the legs reach the board; in the air they stay put and the board comes up
    const drop = (this.legDrop(C.tLx, C.tLz, C.sL) + this.legDrop(C.tRx, C.tRz, C.sR)) / 2;
    const hipTarget = air ? 0.95 * this.k - 0.1 : drop + (ski ? 0.12 : 0.135) + C.hipY;
    this.hips.position.y += (hipTarget - this.hips.position.y) * Math.min(1, dt * (air ? 6 : 18));

    if (this.movers.length) this.animateMovers(t, speed);
    this.dynamics(p, dt, air, vAcc, speed);
    let gearOff = false;
    const env = p.uberEnv;
    if (p.uber && (env === undefined || env > 0.002)) {
      // easing in or winding down, the Uber's moves are blended with the rider's own pose (no snap at either end),
      // and the board or skis fly between the trick and the feet
      if (env !== undefined) this.saveLimbs();
      gearOff = this.uberPose(p.uber, p.uberT / p.uber.time, t, env, uOut);
      if (env !== undefined && env < 1) {
        const s = smooth(env);
        this.blendLimbs(s);
        if (gearOff) this.gearBackToFeet(C, c, 1 - s);
      }
    }
    if (p.crashing) {
      const tt = p.tumble;
      const k = Math.max(0, 1 - tt * 0.9);
      sp.rotation.set(tt * 9 * k + (1 - k) * 1.4, p.spin + swY, Math.sin(tt * 7) * 0.8 * k);
      sp.position.y = 0.9 - (1 - k) * 0.6;
      this.armL.rotation.set(-2.6, 0, -1);
      this.armR.rotation.set(-2.6, 0, 1);
      this.thighL.rotation.x = 0.4;
      this.thighR.rotation.x = -0.6;
      // the board (or skis) stays on the feet through a wipeout: the rider tumbles with it
      this.gearToFeet(C, c);
      return;
    }
    if (!gearOff) this.gearToFeet(C, c);
  }

  /** turn a part about an axis given in the rider's own (root) frame, on top of its pose */
  private tiltInRoot(o: THREE.Object3D, axis: THREE.Vector3, angle: number): void {
    if (Math.abs(angle) < 1e-4) return;
    // the part's parent's turn relative to the root
    Q1.identity();
    const chain: THREE.Object3D[] = [];
    for (let p = o.parent; p && p !== this.root; p = p.parent) chain.push(p);
    for (let i = chain.length - 1; i >= 0; i--) Q1.multiply(chain[i].quaternion);
    V3.copy(axis).applyQuaternion(Q1.invert());
    o.quaternion.premultiply(Q2.setFromAxisAngle(V3, angle));
  }

  /**
   * The body riding for real, on top of the pose: the upper body stays upright when the snow slopes across under the
   * board, sways with the weight of a turn and lags a change of speed (springs, so it overshoots and settles), the
   * head keeps the eyes level, the arms are flung up by a bump, and the hood bounces and blows back in the wind.
   */
  private dynamics(p: PoseIn, dt: number, air: boolean, vAcc: number, speed: number): void {
    const h = Math.min(dt, 0.05);
    const riding = !air && !p.crashing && !p.uber && !p.grinding;
    this.dynK += ((riding ? 1 : 0) - this.dynK) * Math.min(1, dt * (riding ? 4 : 10));
    // springs: x'' = k (target - x) - c x'
    const spring = (x: number, v: number, target: number, k: number, c: number): [number, number] => {
      v += (k * (target - x) - c * v) * h;
      return [x + v * h, v];
    };
    const latG = Math.max(-1.3, Math.min(1.3, p.latG ?? 0));
    [this.latX, this.latV] = spring(this.latX, this.latV, latG, 55, 7);
    // speeding up and slowing down (filtered, from the speed itself)
    if (this.lastSpeed < 0) this.lastSpeed = speed;
    const acc = (speed - this.lastSpeed) / Math.max(1e-3, dt);
    this.lastSpeed = speed;
    this.accF += (Math.max(-30, Math.min(30, acc)) - this.accF) * Math.min(1, dt * 5);
    [this.fwdX, this.fwdV] = spring(this.fwdX, this.fwdV, Math.max(-1, Math.min(1, -this.accF / 9.8)), 40, 6);
    // the arms: kicked up by the snow pushing in, back down on a soft spring
    this.armV += -vAcc * 0.06 * h;
    [this.armX, this.armV] = spring(this.armX, this.armV, 0, 70, 6);
    // the hood: blown back by speed, bounced by the legs' spring
    this.hoodV += (-this.crouchV * 2.2 - vAcc * 0.05) * h;
    [this.hoodX, this.hoodV] = spring(this.hoodX, this.hoodV, -Math.min(0.9, speed * 0.018), 90, 5);
    // the skin's loose fabric: pushed back by the wind of riding, flung by the turn, the legs' spring and speed changes
    {
      const wind = Math.min(1, speed / 32);
      this.clothU.uWindK.value = wind;
      this.clothU.uT.value = p.t;
      this.clothU.uFlow.value.set(-this.latX * 0.05, -this.crouchV * 0.012 + this.armX * 0.02, -0.035 * wind - this.fwdX * 0.04);
    }
    if (this.hood) this.hood.rotation.set(Math.max(-1.2, Math.min(0.5, this.hoodX)) * (0.4 + 0.6 * this.dynK), 0, Math.sin(p.t * (6 + speed * 0.3)) * 0.05 * Math.min(1, speed / 25));

    const k = this.dynK;
    if (k < 0.01) return;
    const bank = Math.max(-0.6, Math.min(0.6, p.bank ?? 0));
    // upper body: upright on a side slope (most of the bank taken out at the hips), leaning a little deeper into a
    // turn as its weight builds (and swinging past on a quick change of edge), and thrown forward braking / back
    // speeding up
    this.tiltInRoot(this.torso, ZAX, (-bank * 0.7 - this.latX * 0.16) * k);
    this.tiltInRoot(this.torso, XAX, this.fwdX * 0.14 * k);
    // the head keeps the horizon level: it takes out most of what is left of the bank and the carve's roll
    // (the carve's roll of the whole body, in the course's frame)
    const roll = this.cur.roll;
    this.tiltInRoot(this.head, ZAX, (-(bank * 0.3) - roll * 0.45 + this.latX * 0.08) * k);
    // arms out with a bump, swinging outward on the turn's weight
    const a = Math.max(-0.6, Math.min(0.6, this.armX)) * k;
    this.armL.rotation.z += -a - this.latX * 0.12 * k;
    this.armR.rotation.z += a - this.latX * 0.12 * k;
  }

  /** the parts an Uber moves, as the rider's own pose left them */
  private limbSave = new Float32Array(14 * 3);
  private limbs(): THREE.Object3D[] {
    return [this.armL, this.armR, this.foreL, this.foreR, this.thighL, this.thighR, this.shinL, this.shinR, this.head, this.body, this.torso];
  }
  private saveLimbs(): void {
    const L = this.limbs();
    L.forEach((o, i) => {
      this.limbSave[i * 3] = o.rotation.x;
      this.limbSave[i * 3 + 1] = o.rotation.y;
      this.limbSave[i * 3 + 2] = o.rotation.z;
    });
    this.limbSave[L.length * 3] = this.body.position.x;
    this.limbSave[L.length * 3 + 1] = this.body.position.y;
    this.limbSave[L.length * 3 + 2] = this.body.position.z;
  }
  /** s of the Uber's moves, the rest the rider's own pose */
  private blendLimbs(s: number): void {
    const L = this.limbs();
    const S = this.limbSave;
    L.forEach((o, i) => {
      const r = o.rotation;
      r.set(S[i * 3] + (r.x - S[i * 3]) * s, S[i * 3 + 1] + (r.y - S[i * 3 + 1]) * s, S[i * 3 + 2] + (r.z - S[i * 3 + 2]) * s);
    });
    const P = this.body.position;
    const n = L.length * 3;
    P.set(S[n] + (P.x - S[n]) * s, S[n + 1] + (P.y - S[n + 1]) * s, S[n + 2] + (P.z - S[n + 2]) * s);
  }

  /** the board or skis on their way back from an Uber: k of the way from where the trick has them to under the feet,
   * swinging up in an arc on the way so it reads as them coming back */
  private gearBackToFeet(C: J, c: number, k: number): void {
    const B = this.boardG;
    const parts = this.ski ? [this.skiL, this.skiR] : [B];
    B.updateMatrix();
    for (const o of parts) o.updateMatrix();
    const from = parts.map((o) => (o === B ? B.matrix.clone() : new THREE.Matrix4().multiplyMatrices(B.matrix, o.matrix)));
    this.gearToFeet(C, c);
    B.updateMatrix();
    for (const o of parts) o.updateMatrix();
    const kk = smooth(Math.max(0, Math.min(1, k)));
    parts.forEach((o, i) => {
      const to = o === B ? B.matrix : M1.multiplyMatrices(B.matrix, o.matrix);
      to.decompose(V1, Q1, V3);
      from[i].decompose(V2, Q2, V3);
      V2.lerp(V1, kk);
      V2.y += Math.sin(kk * Math.PI) * 0.35;
      Q2.slerp(Q1, kk);
      if (o !== B) {
        o.position.copy(V2);
        o.quaternion.copy(Q2);
      } else {
        B.position.copy(V2);
        B.quaternion.copy(Q2);
      }
    });
    if (this.ski) {
      B.position.set(0, 0, 0);
      B.quaternion.identity();
    }
  }

  /** put the board (or each ski) under the boots */
  private gearToFeet(C: J, c: number): void {
    this.root.updateMatrixWorld(true);
    this.footL.getWorldPosition(V1);
    this.footR.getWorldPosition(V2);
    this.spinner.worldToLocal(V1);
    this.spinner.worldToLocal(V2);
    const B = this.boardG;
    if (this.ski) {
      // each ski is locked to its boot: under the sole, parallel to it, pointing the way the boot points
      B.position.set(0, 0, 0);
      B.rotation.set(0, 0, 0);
      this.spinner.getWorldQuaternion(Q2).invert();
      this.skiL.position.copy(V1);
      this.skiR.position.copy(V2);
      this.footL.getWorldQuaternion(Q1);
      this.skiL.quaternion.copy(Q2).multiply(Q1);
      this.footR.getWorldQuaternion(Q1);
      this.skiR.quaternion.copy(Q2).multiply(Q1);
      void C;
      void c;
      return;
    }
    // the board runs from the rear boot to the front boot
    V3.subVectors(V1, V2);
    if (V3.lengthSq() < 1e-6) V3.set(0, 0, 1);
    V3.normalize();
    // a board never tips past ~35 degrees from the feet alone (tweaks add their own twist)
    const lim = 0.6;
    if (Math.abs(V3.y) > Math.sin(lim)) {
      const h = Math.hypot(V3.x, V3.z) || 1;
      const k = Math.cos(lim) / h;
      V3.set(V3.x * k, Math.sign(V3.y) * Math.sin(lim), V3.z * k);
    }
    Q1.setFromUnitVectors(ZAX, V3);
    Q2.setFromAxisAngle(ZAX, C.bRoll);
    Q1.multiply(Q2);
    Q2.setFromAxisAngle(XAX, C.bPitch);
    Q1.multiply(Q2);
    B.quaternion.copy(Q1);
    B.position.addVectors(V1, V2).multiplyScalar(0.5);
  }

  /**
   * The Ubers: the board or skis come off. `t` is how far into it (1 = its full length; past 1 while held on), `env`
   * how far into the pose (0 off .. 1 fully in), `out` < 1 while it winds down after being let go (whole-body turns
   * unwind back to upright). Without `env` it plays once over t 0..1 (the Trick Book). Returns true while the gear
   * is placed here rather than under the feet.
   */
  private uberPose(u: Uber, t: number, now: number, env?: number, out = 1): boolean {
    const s = smooth(env ?? Math.min(1, Math.sin(Math.min(1, t) * Math.PI) * 1.6));
    // the body as the trick's own spins and flips have turned it (before the Uber adds its moves): the gear is posed
    // relative to that, so it goes round with the rider through a flip or spin
    this.spinner.updateMatrix();
    M3.copy(this.spinner.matrix);
    // a whole-body turn: as it is, or (winding down) back round to upright the short way
    const wk = Math.max(0, (out - LOCK) / (1 - LOCK));
    const turn = (a: number) => (out < 1 ? (((a % TAU) + TAU + Math.PI) % TAU - Math.PI) * wk : a);
    const sp = this.spinner;
    const B = this.boardG;
    const ski = this.ski;
    if (ski) {
      // the skis travel together, side by side
      this.skiL.position.set(-0.15, 0, 0.1);
      this.skiR.position.set(0.15, 0, 0.1);
      this.skiL.rotation.set(0, 0, 0);
      this.skiR.rotation.set(0, 0, 0);
    }
    // gear pose in the rider's own space (so it can stay put while the rider tumbles), then into the spinner's
    const gp = V1.set(0, 0, 0);
    E1.set(0, 0, 0, 'XYZ');
    const legs = (a: number, b: number) => {
      this.thighL.rotation.x = a;
      this.thighR.rotation.x = b;
    };
    // where the gear pose is given: 'own' the rider's space before the Uber turned them (it stays put while they
    // tumble), 'body' the body's own space (held: it goes wherever the body goes; z is the way they face), 'base' the
    // body's space without the Uber's moves of the body (it turns with the rider's spins but not their own flips)
    let gf: 'own' | 'body' | 'base' = 'own';
    const yaw0 = ski ? 0 : Math.PI / 2;
    // turn the body about a point h up from its feet (its own pitch px and roll pz), and lift it by up
    const bodyTurn = (px: number, pz: number, h: number, up = 0) => {
      this.body.rotation.set(px, yaw0, pz, 'YXZ');
      V4.set(0, h, 0).applyEuler(E2.set(px, yaw0, pz, 'YXZ'));
      this.body.position.set(-V4.x, -0.9 + h - V4.y + up, -V4.z);
      // shoulders and head square to the hips (a boarder's riding twist taken out)
      this.torso.rotation.set(0, 0, 0, 'YXZ');
      this.head.rotation.set(0, 0, 0, 'YXZ');
    };
    switch (u.anim) {
      case 'boardSpin':
        // the board orbits the rider's waist while they tuck
        gp.set(Math.cos(t * 16) * 1.0 * s, 0.9 * s, Math.sin(t * 16) * 1.0 * s);
        E1.set(t * 3, t * 16, 0);
        this.armL.rotation.set(-0.3, 0, -1.5 * s);
        this.armR.rotation.set(-0.3, 0, 1.5 * s);
        legs(-1.6 * s, -1.6 * s);
        this.shinL.rotation.x = this.shinR.rotation.x = 2.2 * s;
        break;
      case 'helicopter':
        // the board spins overhead like a rotor, legs pedalling
        gp.set(0, 2.55 * s, 0);
        E1.set(0, now * 22, 0);
        this.armL.rotation.set(-3.0 * s, 0, -0.15);
        this.armR.rotation.set(-3.0 * s, 0, 0.15);
        legs(-0.4 + Math.sin(now * 14) * 0.7 * s, -0.4 - Math.sin(now * 14) * 0.7 * s);
        break;
      case 'superman':
        // flying flat out behind the board, holding it out in front
        this.body.rotation.x = -1.35 * s;
        this.body.position.z = -0.5 * s;
        gp.set(0, 1.05 * s, 1.25 * s);
        E1.set(-0.3 * s, 0, 0);
        this.armL.rotation.set(-2.9 * s, 0, -0.15);
        this.armR.rotation.set(-2.9 * s, 0, 0.15);
        legs(0.15 * s, 0.25 * s);
        this.shinL.rotation.x = this.shinR.rotation.x = 0.1;
        break;
      case 'guitar':
        // the board becomes a guitar; strum, headbang, one knee up
        gp.set(0.35 * s, 1.0 * s, 0.35 * s);
        E1.set(0, 0.3, 1.25 * s);
        this.armR.rotation.set(-0.7 + Math.sin(now * 28) * 0.35 * s, 0, 0.2);
        this.foreR.rotation.x = -1.2;
        this.armL.rotation.set(-0.5 * s, 0, -1.35 * s);
        this.head.rotation.x = Math.sin(now * 14) * 0.45 * s;
        legs(-1.5 * s, -0.2);
        this.shinL.rotation.x = 2.0 * s;
        break;
      case 'splits':
        // full splits; the board drops away beneath, spinning
        this.thighL.rotation.set(0, 0, -1.45 * s);
        this.thighR.rotation.set(0, 0, 1.45 * s);
        this.shinL.rotation.x = this.shinR.rotation.x = 0;
        this.armL.rotation.set(0, 0, -1.6 * s);
        this.armR.rotation.set(0, 0, 1.6 * s);
        gp.set(0, -0.9 * s, 0);
        E1.set(0, t * 9, 0);
        break;
      case 'moonwalk':
        // running on air while the board kickflips underneath
        legs(Math.sin(now * 15) * 1.0 * s - 0.3, -Math.sin(now * 15) * 1.0 * s - 0.3);
        this.shinL.rotation.x = 0.6 + Math.max(0, Math.sin(now * 15)) * 1.4 * s;
        this.shinR.rotation.x = 0.6 + Math.max(0, -Math.sin(now * 15)) * 1.4 * s;
        this.armL.rotation.set(Math.sin(now * 15) * 1.1 * s, 0, -0.3);
        this.armR.rotation.set(-Math.sin(now * 15) * 1.1 * s, 0, 0.3);
        gp.set(0, -0.7 * s, 0.4 * s);
        E1.set(0, 0, t * 14);
        break;
      case 'handstand':
        // upside down, doing a handstand on the board held up in the air
        sp.rotation.x += Math.PI * s;
        this.armL.rotation.set(-3.05 * s, 0, -0.1);
        this.armR.rotation.set(-3.05 * s, 0, 0.1);
        this.foreL.rotation.x = this.foreR.rotation.x = 0;
        legs(0.25 * Math.sin(now * 6) * s, -0.25 * Math.sin(now * 6) * s);
        this.shinL.rotation.x = this.shinR.rotation.x = 0.1;
        // upside down the hands are near the feet's old height: the board goes there
        gp.set(0, -0.45 * s, 0);
        E1.set(0, 0, 0);
        break;
      case 'cannonball':
        // balled up and tumbling, the board orbiting the other way
        sp.rotation.x += turn(t * Math.PI * 4);
        legs(-2.2 * s, -2.2 * s);
        this.shinL.rotation.x = this.shinR.rotation.x = 2.5 * s;
        this.armL.rotation.set(-0.9 * s, 0, 0.5);
        this.armR.rotation.set(-0.9 * s, 0, -0.5);
        gp.set(0, 0.9 + Math.cos(t * 12) * 1.3 * s - 0.9, Math.sin(t * 12) * 1.3 * s);
        E1.set(-t * 12, 0, 0);
        break;
      case 'tornado':
        // spinning like a top, the board flung out at arm's length
        sp.rotation.y += turn(t * Math.PI * 6);
        sp.rotation.z = s * 0.7;
        this.armL.rotation.set(0, 0, -1.6 * s);
        this.armR.rotation.set(-0.2, 0, 1.6 * s);
        gp.set(Math.cos(t * Math.PI * 6) * 1.4 * s, 0.9 * s, -Math.sin(t * Math.PI * 6) * 1.4 * s);
        E1.set(0, t * Math.PI * 6, 1.4 * s);
        break;
      case 'surfer':
        // the board is kicked out ahead; the rider layout-flips over it and lands back on
        sp.rotation.x += turn(t * Math.PI * 2);
        this.armL.rotation.set(0, 0, -1.5 * s);
        this.armR.rotation.set(0, 0, 1.5 * s);
        legs(0.1, 0.1);
        this.shinL.rotation.x = this.shinR.rotation.x = 0.15;
        gp.set(0, -0.3 * s, 0.6 * s);
        E1.set(0, 0, 0);
        break;
      case 'pogo': {
        // the gear stood on end between the legs, hands on top, feet either side of its tail: boing, boing, boing,
        // the stick hitting the bottom of each bounce as the knees take it, turning round as they go
        gf = 'body';
        const b = Math.abs(Math.sin(now * 8));
        bodyTurn(0.18 * s, 0, 0.9, b * 0.45 * s);
        sp.rotation.y += turn(t * TAU);
        sp.rotation.z += Math.sin(now * 4) * 0.12 * s;
        gp.set(0, 0.32 + (1 - b) * 0.3 * s, 0.14);
        E1.set(-Math.PI / 2, 0, 0);
        const knee = (1 - b) * s;
        legs(-0.3 - knee * 0.7, -0.3 - knee * 0.7);
        this.thighL.rotation.z = -0.28 * s;
        this.thighR.rotation.z = 0.28 * s;
        this.shinL.rotation.x = this.shinR.rotation.x = 0.4 + knee * 1.2;
        this.armL.rotation.set((-0.55 - knee * 0.2) * s, 0, 0.3 * s);
        this.armR.rotation.set((-0.55 - knee * 0.2) * s, 0, -0.3 * s);
        this.foreL.rotation.x = this.foreR.rotation.x = -0.6 * s;
        this.head.rotation.x = (0.25 - b * 0.35) * s;
        break;
      }
      case 'carpet': {
        // sat on the gear with the legs out along it, floating round in a lazy circle, arms folded; halfway, a wave
        gf = 'body';
        sp.rotation.y += turn(t * TAU);
        sp.rotation.z += Math.sin(now * 3) * 0.16 * s;
        sp.rotation.x += Math.sin(now * 2.2) * 0.1 * s;
        bodyTurn(0, 0, 0.9, Math.sin(now * 2.6) * 0.06 * s);
        gp.set(0, 0.84, 0.32);
        E1.set(Math.sin(now * 5) * 0.06, 0, Math.sin(now * 3.4) * 0.05);
        legs(-1.5 * s, -1.5 * s);
        this.thighL.rotation.z = -0.1 * s;
        this.thighR.rotation.z = 0.1 * s;
        this.shinL.rotation.x = this.shinR.rotation.x = 0.12 * s;
        this.armL.rotation.set(-0.45 * s, 0, 0.5 * s);
        this.armR.rotation.set(-0.45 * s, 0, -0.5 * s);
        this.foreL.rotation.x = this.foreR.rotation.x = -1.5 * s;
        const q = t % 1;
        const wave = q > 0.3 && q < 0.8 ? Math.sin(((q - 0.3) / 0.5) * Math.PI) * s : 0;
        if (wave > 0) {
          this.armR.rotation.set(-0.45 * s + (-2.7 + 0.45 * s) * wave, 0, -0.5 * s + (0.5 * s + 0.3 + Math.sin(now * 13) * 0.35) * wave);
          this.foreR.rotation.x = -1.5 * s * (1 - wave) - 0.3 * wave;
        }
        this.head.rotation.z = Math.sin(now * 4) * 0.2 * s;
        this.head.rotation.x = -0.1 * s;
        break;
      }
      case 'bronco': {
        // riding the gear like a wild horse: it bucks nose up, tail up, the rider rocking along, one hand on, the other
        // whirling overhead, spinning round twice; then it throws them clean over it and they land back on
        gf = 'base';
        const bk = Math.sin(now * 10);
        sp.rotation.y += turn(t * TAU * 2);
        gp.set(0, 0.8 + Math.abs(bk) * 0.12 * s, 0.05);
        E1.set(bk * 0.55 * s, 0, Math.sin(now * 7) * 0.25 * s);
        const q = t % 1;
        const u = q > 0.42 && q < 0.78 ? (q - 0.42) / 0.36 : -1;
        const thrown = u >= 0 ? Math.sin(u * Math.PI) : 0;
        bodyTurn(-bk * 0.35 * s + (u >= 0 ? smooth(u) * TAU : 0), Math.sin(now * 7) * 0.15 * s, 0.95, thrown * 1.1 * s + Math.abs(bk) * 0.1 * s);
        legs((-0.55 - thrown * 0.9) * s, (-0.55 - thrown * 0.9) * s);
        this.thighL.rotation.z = (-0.6 + thrown * 0.3) * s;
        this.thighR.rotation.z = (0.6 - thrown * 0.3) * s;
        this.shinL.rotation.x = this.shinR.rotation.x = (0.8 + thrown * 1.0) * s;
        this.armL.rotation.set((-0.95 - thrown * 1.8) * s, 0, (0.25 - thrown * 1.0) * s);
        this.foreL.rotation.x = -0.6 * s;
        this.armR.rotation.set((-2.65 + Math.sin(now * 14) * 0.3) * s, 0, (0.35 + Math.cos(now * 14) * 0.35) * s);
        this.foreR.rotation.x = -0.3 * s;
        this.head.rotation.x = bk * 0.35 * s;
        break;
      }
      case 'jumprope': {
        // the gear swung round in a big vertical loop like a skipping rope, the rider hopping over it as it passes under
        gf = 'body';
        const a = t * TAU * 2.5;
        const tuck = Math.max(0, -Math.cos(a)) * s;
        bodyTurn(0, 0, 0.9, tuck * 0.35);
        gp.set(0, 0.8 + Math.cos(a) * 1.15 * s, Math.sin(a) * 1.15 * s);
        E1.set(a, Math.PI / 2, 0);
        const arm = (((a - Math.PI) % TAU) - TAU) % TAU;
        this.armL.rotation.set(arm * s, 0, -0.45 * s);
        this.armR.rotation.set(arm * s, 0, 0.45 * s);
        this.foreL.rotation.x = this.foreR.rotation.x = -0.2 * s;
        legs(-1.3 * tuck, -1.3 * tuck);
        this.shinL.rotation.x = this.shinR.rotation.x = 0.2 + 1.9 * tuck;
        this.head.rotation.x = 0.25 * s;
        break;
      }
      case 'lasso': {
        // one hand overhead whirling the gear round by its end in a wide circle, the other on the hip, bow-legged
        gf = 'body';
        const a = now * 13;
        bodyTurn(0, Math.sin(a) * 0.08 * s, 0.9, Math.abs(Math.sin(now * 7)) * 0.12 * s);
        gp.set(0.3 + Math.cos(a) * 1.05 * s, 1.5 + 0.55 * s, Math.sin(a) * 1.05 * s);
        E1.set(0.35 * s, -a + Math.PI / 2, 0);
        this.armR.rotation.set((-2.75 + Math.sin(a) * 0.25) * s, 0, (0.3 + Math.cos(a) * 0.25) * s);
        this.foreR.rotation.x = -0.25 * s;
        this.armL.rotation.set(0.25 * s, 0, -0.75 * s);
        this.foreL.rotation.x = -1.9 * s;
        legs(-0.35 * s, -0.35 * s);
        this.thighL.rotation.z = -0.4 * s;
        this.thighR.rotation.z = 0.4 * s;
        this.shinL.rotation.x = this.shinR.rotation.x = 0.7 * s;
        this.head.rotation.x = -0.35 * s;
        break;
      }
      case 'angel': {
        // lying back flat on the air, arms and legs sweeping open and shut, the gear whirling flat above like a fan
        gf = 'body';
        sp.rotation.y += turn(t * Math.PI);
        bodyTurn(-1.4 * s, 0, 0.9);
        const w = (1 - Math.cos(now * 8)) / 2;
        gp.set(0, 1.0, 0.85 * s);
        E1.set(-Math.PI / 2, 0, now * 7, 'ZYX');
        this.armL.rotation.set(0, 0, -(0.3 + w * 2.5) * s);
        this.armR.rotation.set(0, 0, (0.3 + w * 2.5) * s);
        this.foreL.rotation.x = this.foreR.rotation.x = 0;
        legs(0, 0);
        this.thighL.rotation.z = -(0.08 + w * 0.6) * s;
        this.thighR.rotation.z = (0.08 + w * 0.6) * s;
        this.shinL.rotation.x = this.shinR.rotation.x = 0.05;
        this.head.rotation.x = 0.4 * s;
        break;
      }
      case 'paddle': {
        // belly down on the gear like a surfboard, arms windmilling through the water, feet flicking, head up
        gf = 'body';
        sp.rotation.z += Math.sin(now * 3.5) * 0.12 * s;
        bodyTurn(1.45 * s, 0, 0.9, Math.sin(now * 3.5) * 0.08 * s);
        gp.set(0, 0.75, 0.24);
        E1.set(-Math.PI / 2, 0, 0);
        const a = now * 9;
        this.armL.rotation.set(-((a % TAU) + TAU) % TAU * s, 0, -0.3 * s);
        this.armR.rotation.set(-(((a + Math.PI) % TAU) + TAU) % TAU * s, 0, 0.3 * s);
        this.foreL.rotation.x = this.foreR.rotation.x = -0.15 * s;
        legs(Math.sin(now * 14) * 0.2 * s, -Math.sin(now * 14) * 0.2 * s);
        this.thighL.rotation.z = -0.05;
        this.thighR.rotation.z = 0.05;
        this.shinL.rotation.x = this.shinR.rotation.x = 0.35 * s;
        this.head.rotation.x = -0.9 * s;
        break;
      }
      case 'drummer': {
        // sat on thin air with the gear held flat in front like a drum, sticks (fists) flying, head banging, kick foot
        gf = 'body';
        bodyTurn(0.1 * s, 0, 0.9, Math.abs(Math.sin(now * 11)) * 0.05 * s);
        gp.set(0, 1.0, 0.55);
        E1.set(0.15 * s, Math.PI / 2, 0);
        const hL = Math.max(0, Math.sin(now * 24));
        const hR = Math.max(0, Math.sin(now * 24 + Math.PI));
        this.armL.rotation.set((-0.55 - hL * 0.4) * s, 0, 0.2 * s);
        this.armR.rotation.set((-0.55 - hR * 0.4) * s, 0, -0.2 * s);
        this.foreL.rotation.x = (-1.0 - hL * 0.7) * s;
        this.foreR.rotation.x = (-1.0 - hR * 0.7) * s;
        legs(-1.4 * s, (-1.4 + Math.max(0, Math.sin(now * 12)) * 0.35) * s);
        this.shinL.rotation.x = 1.5 * s;
        this.shinR.rotation.x = (1.5 - Math.max(0, Math.sin(now * 12)) * 0.5) * s;
        this.head.rotation.x = Math.sin(now * 12) * 0.4 * s;
        break;
      }
      case 'headspin': {
        // flipped upside down onto the head, legs in a wide V, spinning like a top; the gear spins flat on the soles
        gf = 'body';
        sp.rotation.y += turn(t * TAU * 4);
        bodyTurn(Math.PI * s, 0, 0.85);
        gp.set(0, 0.12, 0);
        E1.set(0, now * 17, 0);
        this.armL.rotation.set(-2.85 * s, 0, -0.35 * s);
        this.armR.rotation.set(-2.85 * s, 0, 0.35 * s);
        this.foreL.rotation.x = this.foreR.rotation.x = -0.5 * s;
        legs(0, 0);
        this.thighL.rotation.z = -0.65 * s;
        this.thighR.rotation.z = 0.65 * s;
        this.shinL.rotation.x = this.shinR.rotation.x = 0.05;
        break;
      }
      case 'baton': {
        // high-stepping like a majorette, the gear twirled in one hand like a baton; flung sky high, a pirouette, caught
        gf = 'body';
        const q = t % 1;
        const u = q > 0.35 && q < 0.8 ? (q - 0.35) / 0.45 : -1;
        const up = u >= 0 ? Math.sin(u * Math.PI) : 0;
        sp.rotation.y += turn(u >= 0 ? smooth(u) * TAU : q > 0.5 ? TAU : 0);
        bodyTurn(0, 0, 0.9);
        const spin = now * (u >= 0 ? 26 : 18);
        gp.set(0.3, 1.3 + up * 2.6 * s, 0.6 * (1 - up));
        E1.set(0, Math.PI / 2, spin, 'ZYX');
        this.armR.rotation.set(-1.45 * s - up * 1.5 * s, 0, 0.15 * s);
        this.foreR.rotation.x = -0.3 * s;
        this.armL.rotation.set(-up * 2.9 * s, 0, -1.3 * s * (1 - up));
        this.foreL.rotation.x = -0.2 * s;
        const st = Math.sin(now * 8);
        legs((-0.2 - Math.max(0, st) * 1.4) * s, (-0.2 - Math.max(0, -st) * 1.4) * s);
        this.shinL.rotation.x = (0.15 + Math.max(0, st) * 1.6) * s;
        this.shinR.rotation.x = (0.15 + Math.max(0, -st) * 1.6) * s;
        this.head.rotation.x = -up * 0.8 * s;
        break;
      }
      case 'rowboat': {
        // sat back, knees up, paddling the gear like a canoe oar: a stroke on one side, then the other
        gf = 'body';
        const f = now * 2.4;
        const p = f % 1;
        const side = Math.floor(f) % 2 ? 1 : -1;
        sp.rotation.z += Math.sin(f * Math.PI) * 0.1 * s;
        bodyTurn(0.15 * s, 0, 0.9);
        this.torso.rotation.y = side * 0.45 * s;
        gp.set(side * 0.55 * s, 0.75, (0.55 - p * 1.1) * s);
        E1.set(-1.25 + p * 0.5, 0, side * 0.2);
        this.armL.rotation.set((-1.1 + p * 0.9) * s, 0, side * 0.45 * s);
        this.armR.rotation.set((-0.9 + p * 0.9) * s, 0, side * 0.45 * s);
        this.foreL.rotation.x = this.foreR.rotation.x = -0.5 * s;
        legs(-1.35 * s, -1.35 * s);
        this.shinL.rotation.x = this.shinR.rotation.x = 1.0 * s;
        this.head.rotation.y = side * 0.3 * s;
        break;
      }
      case 'rocket': {
        // astride the gear like a rocket, leant right down over it, fist punched out ahead: two loop-the-loops and a
        // barrel roll, rider and gear together
        gf = 'body';
        sp.rotation.x += turn(t * TAU * 2);
        sp.rotation.z += turn(t * TAU);
        bodyTurn(0.6 * s, 0, 0.9);
        gp.set(0, 0.8, 0.25);
        E1.set(-0.55 * s, 0, 0);
        this.armL.rotation.set(-1.0 * s, 0, 0.25 * s);
        this.foreL.rotation.x = -0.4 * s;
        this.armR.rotation.set(-2.5 * s, 0, 0.1 * s);
        this.foreR.rotation.x = 0;
        legs(0.35 * s, 0.35 * s);
        this.thighL.rotation.z = -0.4 * s;
        this.thighR.rotation.z = 0.4 * s;
        this.shinL.rotation.x = this.shinR.rotation.x = 1.3 * s;
        this.head.rotation.x = -0.7 * s;
        break;
      }
      case 'mayhem': {
        // everything at once: tumbling end over end while spinning like a top, the gear whirling round in a figure of
        // eight, arms windmilling, legs scissoring, head banging
        sp.rotation.x += turn(t * Math.PI * 4);
        sp.rotation.y += turn(t * Math.PI * 6);
        sp.rotation.z += Math.sin(t * 9) * 0.6 * s;
        const w = now * 16;
        this.armL.rotation.set(Math.sin(w) * 2.6 * s, 0, -0.6 - Math.cos(w) * 0.6 * s);
        this.armR.rotation.set(-Math.sin(w) * 2.6 * s, 0, 0.6 + Math.cos(w) * 0.6 * s);
        legs(Math.sin(now * 12) * 1.3 * s - 0.2, -Math.sin(now * 12) * 1.3 * s - 0.2);
        this.shinL.rotation.x = this.shinR.rotation.x = 0.4 + Math.abs(Math.sin(now * 12)) * 1.2 * s;
        this.head.rotation.x = Math.sin(now * 10) * 0.45 * s;
        const a = t * Math.PI * 5;
        gp.set(Math.sin(a) * 1.7 * s, (0.9 + Math.sin(a * 2) * 0.9) * s, Math.cos(a) * 0.6 * s);
        E1.set(a * 2, a * 3, a);
        break;
      }
    }
    // gear transform in the spinning/flipping rider's space -> the spinner as the Uber has moved it
    sp.updateMatrix();
    M1.compose(gp, Q1.setFromEuler(E1), V2.set(1, 1, 1));
    if (gf === 'body') {
      this.body.updateMatrix();
      M2.multiplyMatrices(this.body.matrix, M1);
    } else if (gf === 'base') {
      M2.makeRotationY(yaw0).setPosition(0, -0.9, 0).multiply(M1);
    } else M2.copy(sp.matrix).invert().multiply(M3).multiply(M1);
    M2.decompose(B.position, B.quaternion, V3);
    // finished (or wound down): the board (or skis) go back on the feet
    return env !== undefined ? s > 0.01 : t < 1;
  }

  private shadowOn = true;
  /** riders far from the camera skip the shadow pass */
  castShadows(on: boolean): void {
    if (on === this.shadowOn) return;
    this.shadowOn = on;
    this.root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = on;
    });
  }

  /** removed (a skin still building is then dropped when it arrives) */
  private gone = false;
  dispose(): void {
    this.gone = true;
    this.root.removeFromParent();
  }
}
