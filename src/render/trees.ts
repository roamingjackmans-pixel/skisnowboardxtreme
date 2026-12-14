// Spruces built the way they grow, from scratch: a thin trunk, then whorl on whorl of branches round it, each branch a
// drooping spray of needles (a painted needle frond with real cut-out edges, hundreds per tree) with side sprays off it,
// shorter towards the top to a spire. Snow lies in clumps along the upper side of the branches. The light treats the
// tree as a soft volume (normals bent outward from the trunk), darker deep inside and low down, as real conifers are.
// Built once per course in a few variants and drawn instanced; a lighter version (fewer, bigger sprays) stands further off.
import * as THREE from 'three';
import { rng } from '../game/track';

// ---------------------------------------------------------------- the painted needle sprays
/** the atlas: left half a needle frond, right half the same frond carrying snow; a white patch top-left for the trunk */
let atlas: THREE.CanvasTexture | null = null;
const AW = 1024;
const AH = 512;

function paintAtlas(): THREE.CanvasTexture {
  if (atlas) return atlas;
  const cv = document.createElement('canvas');
  cv.width = AW;
  cv.height = AH;
  const g = cv.getContext('2d')!;
  const R = rng(4242);
  const F = 512;
  // a frond drawn pointing right, from its base at the left edge to its tip at the right, in its own 512 square
  const strokes: { x0: number; y0: number; x1: number; y1: number; w: number; c: number }[] = [];
  const blobs: { x: number; y: number; r: number }[] = [];
  const greens = ['#132219', '#18291e', '#1d3324', '#223b2a', '#2a4631', '#33513a', '#3f5f45', '#4b6b54'];
  const hw = (t: number) => 205 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.05 + 0.03)), 0.75) * (1 - t * 0.3);
  const stemY = (t: number) => 256 + Math.sin(t * 3.1) * 6;
  const needles = (ax: number, ay: number, bx: number, by: number, tipT: number, dens: number) => {
    const L = Math.hypot(bx - ax, by - ay);
    const ux = (bx - ax) / L;
    const uy = (by - ay) / L;
    for (let d = 0; d < L; d += 2.6 / dens) {
      const px = ax + ux * d;
      const py = ay + uy * d;
      const along = d / L;
      for (const side of [-1, 1]) {
        const ang = side * (0.75 + R() * 0.5);
        const nl = (8 + R() * 9) * (1 - 0.35 * along * tipT);
        const cx = ux * Math.cos(ang) - uy * Math.sin(ang);
        const cy = ux * Math.sin(ang) + uy * Math.cos(ang);
        // darker at the base of each twig, lighter and bluer at its new growth
        const shade = Math.min(greens.length - 1, Math.floor(R() * 4 + along * 4 * tipT + R() * 1.5));
        strokes.push({ x0: px, y0: py, x1: px + cx * nl, y1: py + cy * nl, w: 1.6 + R() * 1.4, c: shade });
      }
    }
  };
  // the stem and its twigs
  {
    const pts: [number, number][] = [];
    for (let t = 0; t <= 1; t += 0.02) pts.push([8 + t * 496, stemY(t)]);
    for (let i = 0; i < pts.length - 1; i++) needles(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], 0.3, 1);
    let side = 1;
    for (let t = 0.04; t < 0.93; t += 0.036 + R() * 0.012) {
      side = -side;
      const bx = 8 + t * 496;
      const by = stemY(t);
      const w = hw(t) * (0.82 + R() * 0.2);
      // twigs sweep forward and out
      const ex = bx + w * (0.55 + R() * 0.25);
      const ey = by + side * w;
      const mx = bx + (ex - bx) * 0.4;
      const my = by + (ey - by) * 0.55;
      needles(bx, by, mx, my, 0.2, 1);
      needles(mx, my, ex, ey, 1, 1);
      for (let b = 0.1; b < 0.75; b += 0.13) blobs.push({ x: bx + (ex - bx) * b, y: by + (ey - by) * b, r: (12 + R() * 12) * (1 - t * 0.45) * (1 - b * 0.4) });
      if (w > 60) {
        const sx = bx + (ex - bx) * 0.45;
        const sy = by + (ey - by) * 0.45;
        needles(sx, sy, sx + w * 0.35, sy + side * w * 0.12 - side * 6, 1, 0.9);
      }
    }
    for (let t = 0.04; t < 0.9; t += 0.03) blobs.push({ x: 8 + t * 496, y: stemY(t), r: (20 + R() * 14) * (1 - t * 0.5) });
  }
  // darkest drawn first, loosely, so the shades interleave
  const order = strokes.map((s) => ({ s, k: s.c + (R() - 0.5) * 3 })).sort((a, b) => a.k - b.k);
  const frond = (ox: number) => {
    g.lineCap = 'round';
    for (const { s } of order) {
      g.strokeStyle = greens[s.c];
      g.lineWidth = s.w;
      g.beginPath();
      g.moveTo(ox + s.x0, s.y0);
      g.lineTo(ox + s.x1, s.y1);
      g.stroke();
    }
  };
  frond(0);
  frond(F);
  // snow lying along the stem and twigs of the second frond: soft lumps, white on top, blue-grey at the edges
  for (const b of blobs) {
    if (R() < 0.12) continue;
    for (let k = 0; k < 3; k++) {
      const x = F + b.x + (R() - 0.5) * b.r;
      const y = b.y + (R() - 0.5) * b.r * 0.8;
      const r = b.r * (0.6 + R() * 0.5);
      const gr = g.createRadialGradient(x - r * 0.25, y - r * 0.25, r * 0.1, x, y, r);
      gr.addColorStop(0, '#fbfdff');
      gr.addColorStop(0.65, '#e9eff6');
      gr.addColorStop(1, '#b9c7d6');
      g.fillStyle = gr;
      g.beginPath();
      g.ellipse(x, y, r, r * (0.7 + R() * 0.3), R() * 3, 0, Math.PI * 2);
      g.fill();
    }
  }
  // the trunk's patch (vertex colour does the rest)
  g.fillStyle = '#808080';
  g.fillRect(0, 0, 40, 40);
  const tx = new THREE.CanvasTexture(cv);
  tx.colorSpace = THREE.SRGBColorSpace;
  tx.anisotropy = 4;
  atlas = tx;
  return tx;
}
const TRUNK_UV: [number, number] = [12 / AW, 1 - 12 / AH];

// ---------------------------------------------------------------- the tree
const C = new THREE.Color();

/** one tree: `detail` 1 = full, about 0.35 = far-away version. Height about 8 m. `snowy` 0-1. */
export function spruceGeometry(seed: number, detail = 1, snowy = 1): THREE.BufferGeometry {
  const R = rng(seed);
  const pos: number[] = [];
  const nrm: number[] = [];
  const col: number[] = [];
  const aos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  let AO = 1;
  const H = 7.2 + R() * 2;
  const maxR = 1.75 + R() * 0.55;
  const tint = new THREE.Color().setHSL(0.3 + (R() - 0.5) * 0.05, 0.3 + R() * 0.12, 0.55);
  const v = (x: number, y: number, z: number, nx: number, ny: number, nz: number, c: THREE.Color, u: number, w: number) => {
    pos.push(x, y, z);
    const l = Math.hypot(nx, ny, nz) || 1;
    nrm.push(nx / l, ny / l, nz / l);
    col.push(c.r, c.g, c.b);
    aos.push(AO);
    uv.push(u, w);
    return pos.length / 3 - 1;
  };
  // ---- trunk: a tapering post with bark, mostly hidden by the branches
  {
    const n = 7;
    const bark = new THREE.Color(0x3a2e27).multiplyScalar(4.5);
    const b0 = pos.length / 3;
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      const cx = Math.cos(a);
      const cz = Math.sin(a);
      v(cx * 0.17, -0.4, cz * 0.17, cx, 0, cz, bark, TRUNK_UV[0], TRUNK_UV[1]);
      v(cx * 0.025, H * 0.8, cz * 0.025, cx, 0.1, cz, bark, TRUNK_UV[0], TRUNK_UV[1]);
    }
    for (let i = 0; i < n; i++) {
      const a = b0 + i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  /**
   * one needle spray: from base (bx,by,bz) along azimuth az and elevation el for length L, sagging by sag at its end,
   * rolled about its own axis by roll, w wide. `snowK` 0-1 is the chance it carries snow.
   */
  const spray = (bx: number, by: number, bz: number, az: number, el: number, L: number, sag: number, roll: number, w: number, snowK: number, rows: number) => {
    const dx = Math.cos(az) * Math.cos(el);
    const dy = Math.sin(el);
    const dz = Math.sin(az) * Math.cos(el);
    let sx = -Math.sin(az);
    let sy = 0;
    let sz = Math.cos(az);
    let ux = dy * sz - dz * sy;
    let uy = dz * sx - dx * sz;
    let uz = dx * sy - dy * sx;
    const cr = Math.cos(roll);
    const sr = Math.sin(roll);
    [sx, sy, sz, ux, uy, uz] = [sx * cr + ux * sr, sy * cr + uy * sr, sz * cr + uz * sr, ux * cr - sx * sr, uy * cr - sy * sr, uz * cr - sz * sr];
    if (uy < 0) [ux, uy, uz] = [-ux, -uy, -uz];
    const snowF = R() < snowK;
    const u0 = snowF ? 0.5 : 0;
    const b0 = pos.length / 3;
    for (let r = 0; r <= rows; r++) {
      const t = r / rows;
      const cx = bx + dx * L * t;
      const cy = by + dy * L * t - sag * t * t;
      const cz = bz + dz * L * t;
      const rad = Math.hypot(cx, cz) || 1;
      const hgt = cy / H;
      // light: as if the crown were a soft cone (outward and up), mixed with the spray's own face
      const onx = (cx / rad) * 0.85 + ux * 0.35;
      const ony = 0.45 + hgt * 0.35 + uy * 0.35;
      const onz = (cz / rad) * 0.85 + uz * 0.35;
      // darker deep in the crown and lower down (shaded by the branches above)
      const ao = (0.38 + 0.62 * Math.min(1, (rad / maxR) * 1.25)) * (0.68 + 0.32 * Math.min(1, hgt * 1.3));
      C.copy(tint).multiplyScalar(ao * 2.8);
      AO = ao;
      const tu = u0 + 0.015 + t * 0.47;
      for (const s of [-1, 1]) v(cx + sx * s * w * 0.5, cy + sy * s * w * 0.5, cz + sz * s * w * 0.5, onx, ony, onz, C, tu, 0.5 + s * 0.5);
    }
    for (let r = 0; r < rows; r++) {
      const a = b0 + r * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  };
  // ---- whorls of branches from low on the trunk to the spire
  const low = 0.55 + R() * 0.5;
  const step = 0.3 / Math.max(0.3, detail) ** 0.8;
  const rows = detail > 0.6 ? 3 : 2;
  let az0 = R() * 6.28;
  for (let y = low; y < H - 0.5; y += step * (0.85 + R() * 0.3)) {
    const h = (y - low) / (H - low);
    // the crown's outline: widest low down, a straight-ish cone, a little ragged
    const reach = maxR * Math.pow(1 - h, 0.92) * (0.8 + R() * 0.35) + 0.2;
    const nb = Math.max(3, Math.round((4 + R() * 3) * Math.min(1, 0.45 + detail * 0.7)));
    az0 += 0.9 + R() * 0.6;
    for (let b = 0; b < nb; b++) {
      const az = az0 + (b / nb) * Math.PI * 2 + (R() - 0.5) * 0.7;
      const L = reach * (0.8 + R() * 0.3);
      // young branches near the top rise; old low ones sweep down and droop further (and more under snow)
      const el = 0.3 - (1 - h) * 0.42 + (R() - 0.5) * 0.15;
      const sag = L * (0.22 + (1 - h) * 0.22 + snowy * 0.08);
      const w = Math.min(1.2, 0.55 + L * 0.38) * (detail < 0.6 ? 1.35 : 1);
      const snowK = snowy * (0.4 + h * 0.2);
      const bx = Math.cos(az) * 0.06;
      const bz = Math.sin(az) * 0.06;
      spray(bx, y, bz, az, el, L, sag, (R() - 0.5) * 0.35, w, snowK * 1.5, rows);
      if (detail > 0.6) {
        // a crossed spray along it for fullness, and side sprays off it
        spray(bx, y + 0.03, bz, az + (R() - 0.5) * 0.2, el - 0.05, L * 0.85, sag * 0.9, (R() < 0.5 ? -1 : 1) * (0.7 + R() * 0.4), w * 0.85, snowK * 0.25, rows);
        if (L > 0.7) {
          const k = 0.3 + R() * 0.2;
          const ox = Math.cos(az) * Math.cos(el) * L * k;
          const oz = Math.sin(az) * Math.cos(el) * L * k;
          const oy = y + Math.sin(el) * L * k - sag * k * k;
          for (const s of [-1, 1])
            if (R() < 0.8) spray(bx + ox, oy, bz + oz, az + s * (0.55 + R() * 0.35), el - 0.1, L * (0.45 + R() * 0.15), sag * 0.4, (R() - 0.5) * 0.4, w * 0.75, snowK * 0.8, 2);
        }
      }
    }
  }
  // ---- the spire: two upright sprays crossed at the top
  AO = 1;
  const top = new THREE.Color().copy(tint).multiplyScalar(1.7);
  for (const a of [0, Math.PI / 2]) {
    const tx = Math.cos(az0 + a);
    const tz = Math.sin(az0 + a);
    const b0 = pos.length / 3;
    for (let r = 0; r <= 2; r++) {
      const t = r / 2;
      const y = H - 1.1 + t * 1.25;
      // (the frond's length runs up the spire: across the card is the frond's width)
      for (const s of [-1, 1]) v(tx * s * 0.32 * (1 - t * 0.6), y, tz * s * 0.32 * (1 - t * 0.6), tx * s, 0.6, tz * s, top, 0.015 + t * 0.47, 0.5 + s * 0.5);
    }
    for (let r = 0; r < 2; r++) {
      const q = b0 + r * 2;
      idx.push(q, q + 2, q + 1, q + 1, q + 2, q + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('aAO', new THREE.Float32BufferAttribute(aos, 1));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  return geo;
}

let mat: THREE.MeshStandardMaterial | null = null;
/** the needles' material: cut-out sprays that stay full in the distance, lit as a soft volume from both sides */
export function treeMaterial(): THREE.MeshStandardMaterial {
  if (mat) return mat;
  const m = new THREE.MeshStandardMaterial({ map: paintAtlas(), vertexColors: true, roughness: 0.92, metalness: 0, alphaTest: 0.5, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aAO;\nvarying float vAO;')
      .replace('#include <color_vertex>', '#include <color_vertex>\nvAO = aAO;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vAO;')
      // snow lying on the branches keeps its white (only shaded deep in the crown); the needles take the tree's colour
      .replace(
        '#include <color_fragment>',
        `float snowT = smoothstep(0.35, 0.65, min(diffuseColor.r, diffuseColor.b));
        diffuseColor.rgb = mix(diffuseColor.rgb * vColor.rgb, diffuseColor.rgb * mix(0.55, 1.0, vAO), snowT);`,
      )
      // far away the cut-outs would thin to nothing as the texture shrinks: thicken them by how far it has shrunk
      .replace(
        '#include <alphatest_fragment>',
        `{ vec2 gd = max(abs(dFdx(vMapUv)), abs(dFdy(vMapUv))) * ${AW.toFixed(1)}; float lodT = max(0.0, log2(max(gd.x, gd.y)));
          diffuseColor.a = min(1.0, diffuseColor.a * (1.0 + lodT * 0.4)); }
        #include <alphatest_fragment>`,
      )
      // the crown is lit as a volume: the back of a spray takes the same light as its front
      .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', ''));
  };
  m.customProgramCacheKey = () => 'spruce3';
  mat = m;
  return m;
}
