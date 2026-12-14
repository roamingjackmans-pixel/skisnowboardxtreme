// A rider's body as one continuous skin, not parts stuck together.
//
// The body and clothes are described as a smooth distance field (rounded limbs, a quilted puffer jacket, baggy
// trousers bunching over the boots, sleeve and knee creases, a neck gaiter over the chin, a hood), turned into one
// mesh (surface nets) and skinned to the rider's existing joints, so every pose, grab and Uber drives it as before.
// Joins melt into each other (shoulders, hips, elbows) the way cloth over a body does. Each vertex knows how loose
// its fabric is (a jacket hem, sleeve cuffs, trouser legs, the hood), and the shader lets loose fabric lag behind the
// body's movement and flap in the wind of riding.
import * as THREE from 'three';

type Region = 'jacket' | 'upper' | 'fore' | 'pelvis' | 'thigh' | 'shin' | 'glove' | 'skin' | 'gaiter' | 'boot' | 'sole' | 'pack';
export const REGIONS: Region[] = ['jacket', 'upper', 'fore', 'pelvis', 'thigh', 'shin', 'glove', 'skin', 'gaiter', 'boot', 'sole', 'pack'];

/** one smooth piece of the body, in the local frame of the joint that carries it */
interface Part {
  joint: number;
  region: Region;
  /** distance in the joint's frame (metres in that frame) */
  d: (x: number, y: number, z: number) => number;
  /** how far it melts into what is already there (m) */
  blend: number;
  /** how loose the fabric is here (0 tight, 1 free) */
  loose?: (x: number, y: number, z: number) => number;
  /** small shape detail added after blending: quilting, creases (m, + outward) */
  detail?: (x: number, y: number, z: number) => number;
}

// ---- distance functions (Inigo Quilez's forms)
const len3 = (x: number, y: number, z: number) => Math.sqrt(x * x + y * y + z * z);
/** a round cone along y from (0,y0,0) radius r0 to (0,y1,0) radius r1, offset by (cx, cz) */
function roundCone(y0: number, r0: number, y1: number, r1: number, cx = 0, cz = 0) {
  // as a capsule-like solid: interpolate the radius along the segment
  return (x: number, y: number, z: number) => {
    const lo = Math.min(y0, y1);
    const hi = Math.max(y0, y1);
    const t = Math.max(0, Math.min(1, (y - y0) / (y1 - y0)));
    const r = r0 + (r1 - r0) * t;
    const cy = Math.max(lo, Math.min(hi, y));
    return len3(x - cx, y - cy, z - cz) - r;
  };
}
/** a segment from a to b with radius r */
function capsule(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const L = dx * dx + dy * dy + dz * dz;
  return (x: number, y: number, z: number) => {
    const px = x - ax;
    const py = y - ay;
    const pz = z - az;
    const t = Math.max(0, Math.min(1, (px * dx + py * dy + pz * dz) / L));
    return len3(px - dx * t, py - dy * t, pz - dz * t) - r;
  };
}
/** a box with rounded edges, half-sizes h, edge radius r */
function roundBox(cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, r: number) {
  return (x: number, y: number, z: number) => {
    const qx = Math.abs(x - cx) - hx + r;
    const qy = Math.abs(y - cy) - hy + r;
    const qz = Math.abs(z - cz) - hz + r;
    return len3(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - r;
  };
}
/** an ellipsoid (a good approximation of its distance) */
function ellipsoid(cx: number, cy: number, cz: number, rx: number, ry: number, rz: number) {
  return (x: number, y: number, z: number) => {
    const px = (x - cx) / rx;
    const py = (y - cy) / ry;
    const pz = (z - cz) / rz;
    const k0 = len3(px, py, pz);
    const k1 = len3(px / rx, py / ry, pz / rz);
    return k1 > 1e-9 ? (k0 * (k0 - 1)) / k1 : -Math.min(rx, ry, rz);
  };
}
const smin = (a: number, b: number, k: number) => {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
const sstep = (e0: number, e1: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

export interface BodyRig {
  k: number;
  ski: boolean;
  noHood: boolean;
  noPack: boolean;
  root: THREE.Object3D;
  /** the joints, in order; parts refer to them by index */
  joints: THREE.Object3D[];
}
/** indices into BodyRig.joints */
export const J = { hips: 0, thighL: 1, shinL: 2, thighR: 3, shinR: 4, torso: 5, armL: 6, foreL: 7, armR: 8, foreR: 9, head: 10, hood: 11, footL: 12, footR: 13 } as const;

/** the parts, in their joints' frames, for a rider of build k */
function parts(k: number, noHood: boolean, noPack: boolean, ski: boolean, headScale: number): Part[] {
  const P: Part[] = [];
  // ---- boots: a hard shell (ski) or a laced soft boot (board), on a grippy sole; the trousers bunch over the top
  for (const f of [J.footL, J.footR]) {
    P.push({ joint: f, region: 'boot', d: ellipsoid(0, -0.02, 0.035, 0.07 * k, 0.055, 0.155), blend: 0.03 });
    P.push({ joint: f, region: 'boot', d: roundCone(-0.03, 0.074 * k, 0.12, 0.068 * k, 0, -0.025), blend: 0.05, detail: ski ? (x, y) => 0.004 * (Math.abs(Math.sin(y * 38)) > 0.93 ? 1 : 0) : (x, y, z) => (z > 0.04 ? 0.003 * Math.sin(y * 120) : 0) });
    P.push({ joint: f, region: 'sole', d: roundBox(0, -0.066, 0.025, 0.078 * k, 0.017, 0.168, 0.015), blend: 0.004 });
  }
  // ---- a technical pack on the back, its straps over the shoulders
  if (!noPack) {
    P.push({ joint: J.torso, region: 'pack', d: roundBox(0, 0.37 * k, -0.205 * k, 0.135 * k, 0.17 * k, 0.05 * k, 0.04 * k), blend: 0.006, detail: (x, y) => 0.002 * Math.sin(y * 60) });
    for (const sx of [-1, 1]) P.push({ joint: J.torso, region: 'pack', d: capsule(sx * 0.105 * k, 0.57 * k, -0.06 * k, sx * 0.115 * k, 0.6 * k, 0.07 * k, 0.018 * k), blend: 0.004 });
  }
  const hs = 1 / headScale;
  // ---- legs: baggy trousers, a crease band behind the knee, bunching and flaring at the boot
  for (const [th, sh] of [
    [J.thighL, J.shinL],
    [J.thighR, J.shinR],
  ]) {
    P.push({
      joint: th,
      region: 'thigh',
      d: roundCone(-0.01, 0.1 * k, -0.45 * k, 0.083 * k),
      blend: 0.05,
      loose: (x, y) => 0.15 + 0.1 * sstep(-0.2 * k, -0.44 * k, y),
      // long drape folds down the leg, and creases round the knee
      detail: (x, y, z) => {
        const a = Math.atan2(x, z);
        const knee = 1 - sstep(0.02, 0.1, Math.abs(y + 0.44 * k));
        return 0.0035 * Math.sin(a * 5 + y * 6) + knee * 0.005 * Math.sin(y * 140);
      },
    });
    P.push({
      joint: sh,
      region: 'shin',
      d: roundCone(0, 0.083 * k, -0.395 * k, 0.098 * k),
      blend: 0.04,
      loose: (x, y) => 0.25 + 0.65 * sstep(-0.15 * k, -0.39 * k, y),
      detail: (x, y, z) => {
        const a = Math.atan2(x, z);
        // the cuff bunches in rings where it piles onto the boot
        const bunch = sstep(-0.25 * k, -0.37 * k, y);
        return 0.003 * Math.sin(a * 4 - y * 5) + bunch * 0.007 * Math.sin(y * 95 + a * 1.5);
      },
    });
  }
  // ---- pelvis: the seat of the trousers
  P.push({ joint: J.hips, region: 'pelvis', d: ellipsoid(0, 0.0, -0.01, 0.2 * k, 0.15 * k, 0.15 * k), blend: 0.05 });
  // ---- the jacket: waist, chest, shoulders, a hem that hangs over the trousers, a high collar
  const quilt = (x: number, y: number) => {
    // puffer baffles: rounded tubes every 9 cm, stitched lines between
    const b = Math.abs(Math.sin((y / (0.09 * k)) * Math.PI));
    return 0.0075 * Math.sqrt(b) - 0.004;
  };
  P.push({ joint: J.torso, region: 'jacket', d: ellipsoid(0, 0.16 * k, 0, 0.205 * k, 0.17 * k, 0.155 * k), blend: 0.08, detail: quilt });
  P.push({ joint: J.torso, region: 'jacket', d: ellipsoid(0, 0.41 * k, 0.005, 0.24 * k, 0.2 * k, 0.165 * k), blend: 0.1, detail: quilt });
  P.push({ joint: J.torso, region: 'jacket', d: capsule(-0.2 * k, 0.535 * k, -0.01, 0.2 * k, 0.535 * k, -0.01, 0.085 * k), blend: 0.08, detail: quilt });
  P.push({
    joint: J.torso,
    region: 'jacket',
    d: ellipsoid(0, 0.035 * k, 0, 0.215 * k, 0.06 * k, 0.168 * k),
    blend: 0.006,
    loose: (x, y) => 0.5 + 0.5 * sstep(0.08 * k, 0.0, y),
  });
  P.push({ joint: J.torso, region: 'jacket', d: roundCone(0.58 * k, 0.088 * k, 0.69 * k, 0.078 * k, 0, -0.005), blend: 0.04 });
  if (!noHood) P.push({ joint: J.hood, region: 'jacket', d: ellipsoid(0, -0.05 * k, -0.04 * k, 0.13 * k, 0.1 * k, 0.07 * k), blend: 0.05, loose: () => 0.4 });
  // ---- sleeves: puffy, creased at the elbow, a looser cuff over the glove
  for (const [up, fo] of [
    [J.armL, J.foreL],
    [J.armR, J.foreR],
  ]) {
    P.push({
      joint: up,
      region: 'upper',
      d: roundCone(0, 0.082 * k, -0.32 * k, 0.066 * k),
      blend: 0.07,
      detail: (x, y) => {
        const elbow = 1 - sstep(0.02, 0.09, Math.abs(y + 0.32 * k));
        return 0.005 * Math.sqrt(Math.abs(Math.sin((y / (0.075 * k)) * Math.PI))) + elbow * 0.006 * Math.sin(y * 150);
      },
    });
    P.push({
      joint: fo,
      region: 'fore',
      d: roundCone(0, 0.066 * k, -0.255 * k, 0.064 * k),
      blend: 0.035,
      loose: (x, y) => 0.1 + 0.5 * sstep(-0.15 * k, -0.255 * k, y),
      detail: (x, y) => 0.004 * Math.sqrt(Math.abs(Math.sin((y / (0.07 * k)) * Math.PI))),
    });
    // a glove: palm, fingers curled round, a thumb
    P.push({ joint: fo, region: 'glove', d: ellipsoid(0, -0.325 * k, 0.005, 0.04 * k, 0.075 * k, 0.052 * k), blend: 0.007 });
    P.push({ joint: fo, region: 'glove', d: capsule(0, -0.36 * k, 0.03 * k, 0, -0.395 * k, 0.012 * k, 0.03 * k), blend: 0.02 });
    P.push({ joint: fo, region: 'glove', d: capsule(0, -0.3 * k, 0.045 * k, 0, -0.335 * k, 0.07 * k, 0.017 * k), blend: 0.015 });
  }
  // ---- head (the head joint is scaled down: its frame is bigger than metres by 1/headScale)
  const S = (f: (x: number, y: number, z: number) => number) => (x: number, y: number, z: number) => f(x, y, z);
  P.push({ joint: J.head, region: 'skin', d: S(ellipsoid(0, 0.02, -0.005, 0.15, 0.17, 0.16)), blend: 0.04 * hs });
  P.push({ joint: J.head, region: 'skin', d: S(ellipsoid(0, -0.075, 0.045, 0.115, 0.1, 0.115)), blend: 0.06 * hs });
  P.push({ joint: J.head, region: 'skin', d: S(capsule(0, 0.01, 0.16, 0, -0.035, 0.185, 0.026)), blend: 0.03 * hs });
  for (const s of [-1, 1]) P.push({ joint: J.head, region: 'skin', d: S(ellipsoid(s * 0.152, -0.005, -0.01, 0.022, 0.05, 0.035)), blend: 0.015 * hs });
  // a neck gaiter, pulled up over the chin and mouth, folds round the neck
  P.push({
    joint: J.head,
    region: 'gaiter',
    d: S(roundCone(-0.28, 0.13, -0.055, 0.142, 0, 0.022)),
    blend: 0.008 * hs,
    loose: () => 0.12,
    detail: (x, y) => 0.006 * Math.sin(y * 70),
  });
  return P;
}

const geoCache = new Map<string, { geo: THREE.BufferGeometry; inv: THREE.Matrix4[] }>();

/**
 * Build (or reuse) the skin for this rig, skin it to the joints and add it under the rider's root. The joints must be
 * in their rest pose (as just built). `mats` gives a material per region.
 */
export function buildSkin(rig: BodyRig, mats: Record<Region, THREE.Material>, cell: number, headScale: number): THREE.SkinnedMesh {
  const { k, ski, noHood, noPack, root, joints } = rig;
  // bind in an A-pose: arms out from the sides and legs a little apart, so nothing melts into anything else
  const saved = joints.map((j) => j.rotation.clone());
  joints[J.armL].rotation.set(0, 0, -0.62);
  joints[J.armR].rotation.set(0, 0, 0.62);
  joints[J.thighL].rotation.set(0, 0, -0.06);
  joints[J.thighR].rotation.set(0, 0, 0.06);
  joints[J.foreL].rotation.set(0, 0, 0);
  joints[J.foreR].rotation.set(0, 0, 0);
  root.updateMatrixWorld(true);
  const key = `${k.toFixed(3)}:${ski}:${noHood}:${noPack}:${cell}:${headScale}`;
  let entry = geoCache.get(key);
  if (!entry) {
    const inv = joints.map((j) => j.matrixWorld.clone().invert());
    entry = { geo: mesh(parts(k, noHood, noPack, ski, headScale), joints, inv, cell), inv };
    geoCache.set(key, entry);
  }
  // one bone riding on each joint (so the joints' own animation drives the skin)
  const bones = joints.map((j) => {
    const b = new THREE.Bone();
    j.add(b);
    return b;
  });
  root.updateMatrixWorld(true);
  const skel = new THREE.Skeleton(bones, entry.inv.map((m) => m.clone()));
  const sm = new THREE.SkinnedMesh(entry.geo, REGIONS.map((r) => mats[r]));
  sm.frustumCulled = false;
  sm.castShadow = true;
  sm.receiveShadow = true;
  root.add(sm);
  sm.updateMatrixWorld(true);
  sm.bind(skel, sm.matrixWorld.clone());
  joints.forEach((j, i) => j.rotation.copy(saved[i]));
  return sm;
}

/** the field, the surface, the skin weights */
function mesh(P: Part[], joints: THREE.Object3D[], inv: THREE.Matrix4[], h: number): THREE.BufferGeometry {
  // each part's world -> joint transform, and the joint's scale (to turn its distances back into metres)
  const M = P.map((p) => inv[p.joint].elements);
  const SC = P.map((p) => joints[p.joint].getWorldScale(new THREE.Vector3()).x);
  const np = P.length;
  const local = new Float64Array(3);
  const toLocal = (i: number, x: number, y: number, z: number) => {
    const e = M[i];
    local[0] = e[0] * x + e[4] * y + e[8] * z + e[12];
    local[1] = e[1] * x + e[5] * y + e[9] * z + e[13];
    local[2] = e[2] * x + e[6] * y + e[10] * z + e[14];
  };
  const raw = new Float64Array(np);
  // each part's box (found in the coarse pass): a part is only worked out near its own box
  const box = new Float64Array(np * 6);
  for (let i = 0; i < np; i++) box.set([Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], i * 6);
  let boxes = false;
  /** the field at a world point (fills raw[] with each part's own distance, m) */
  const field = (x: number, y: number, z: number): number => {
    let d = 1e9;
    let best = 0;
    for (let i = 0; i < np; i++) {
      if (boxes) {
        const b = i * 6;
        if (x < box[b] || y < box[b + 1] || z < box[b + 2] || x > box[b + 3] || y > box[b + 4] || z > box[b + 5]) {
          raw[i] = 1;
          continue;
        }
      }
      toLocal(i, x, y, z);
      const di = P[i].d(local[0], local[1], local[2]) * SC[i];
      raw[i] = di;
      d = smin(d, di, P[i].blend * SC[i]);
      if (di < raw[best]) best = i;
    }
    const p = P[best];
    if (p.detail && raw[best] < 0.03) {
      toLocal(best, x, y, z);
      d -= p.detail(local[0], local[1], local[2]) * SC[best];
    }
    return d;
  };
  // the box round the body
  const bb = new THREE.Box3();
  for (const j of joints) bb.expandByPoint(j.getWorldPosition(new THREE.Vector3()));
  bb.expandByScalar(0.32);
  bb.min.y -= 0.1;
  const nx = Math.ceil((bb.max.x - bb.min.x) / h) + 1;
  const ny = Math.ceil((bb.max.y - bb.min.y) / h) + 1;
  const nz = Math.ceil((bb.max.z - bb.min.z) / h) + 1;
  const F = new Float32Array(nx * ny * nz).fill(1);
  // coarse pass first: only the cells near the surface get the full field
  const C = 4;
  for (let z = 0; z < nz; z += C)
    for (let y = 0; y < ny; y += C)
      for (let x = 0; x < nx; x += C) {
        const px = bb.min.x + x * h;
        const py = bb.min.y + y * h;
        const pz = bb.min.z + z * h;
        const d = field(px, py, pz);
        const near = Math.abs(d) < C * h * 1.9;
        for (let i = 0; i < np; i++)
          if (raw[i] < C * h * 2.5) {
            const b = i * 6;
            box[b] = Math.min(box[b], px);
            box[b + 1] = Math.min(box[b + 1], py);
            box[b + 2] = Math.min(box[b + 2], pz);
            box[b + 3] = Math.max(box[b + 3], px);
            box[b + 4] = Math.max(box[b + 4], py);
            box[b + 5] = Math.max(box[b + 5], pz);
          }
        for (let dz = 0; dz < C && z + dz < nz; dz++)
          for (let dy = 0; dy < C && y + dy < ny; dy++)
            for (let dx = 0; dx < C && x + dx < nx; dx++) {
              const i = x + dx + nx * (y + dy + ny * (z + dz));
              F[i] = near ? NaN : d;
            }
      }
  // (grown by a coarse cell and the widest blend, so nothing near a part's surface is missed)
  const m = C * h + 0.1;
  for (let i = 0; i < np; i++) {
    for (let a = 0; a < 3; a++) box[i * 6 + a] -= m;
    for (let a = 3; a < 6; a++) box[i * 6 + a] += m;
  }
  boxes = true;
  for (let z = 0; z < nz; z++)
    for (let y = 0; y < ny; y++)
      for (let x = 0; x < nx; x++) {
        const i = x + nx * (y + ny * z);
        if (Number.isNaN(F[i])) F[i] = field(bb.min.x + x * h, bb.min.y + y * h, bb.min.z + z * h);
      }
  // ---- surface nets: a vertex in every cell the surface crosses, a quad across every crossed edge
  const cellV = new Int32Array(nx * ny * nz).fill(-1);
  const pos: number[] = [];
  const corner = new Float32Array(8);
  const EDGES = [
    [0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7],
  ];
  for (let z = 0; z < nz - 1; z++)
    for (let y = 0; y < ny - 1; y++)
      for (let x = 0; x < nx - 1; x++) {
        let neg = 0;
        for (let c = 0; c < 8; c++) {
          const v = F[x + (c & 1) + nx * (y + ((c >> 1) & 1) + ny * (z + ((c >> 2) & 1)))];
          corner[c] = v;
          if (v < 0) neg++;
        }
        if (neg === 0 || neg === 8) continue;
        let sx = 0;
        let sy = 0;
        let sz = 0;
        let n = 0;
        for (const [a, b] of EDGES) {
          const va = corner[a];
          const vb = corner[b];
          if (va < 0 === vb < 0) continue;
          const t = va / (va - vb);
          sx += (a & 1) + ((b & 1) - (a & 1)) * t;
          sy += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t;
          sz += ((a >> 2) & 1) + (((b >> 2) & 1) - ((a >> 2) & 1)) * t;
          n++;
        }
        cellV[x + nx * (y + ny * z)] = pos.length / 3;
        pos.push(bb.min.x + (x + sx / n) * h, bb.min.y + (y + sy / n) * h, bb.min.z + (z + sz / n) * h);
      }
  const idx: number[] = [];
  const cid = (x: number, y: number, z: number) => cellV[x + nx * (y + ny * z)];
  for (let z = 1; z < nz - 1; z++)
    for (let y = 1; y < ny - 1; y++)
      for (let x = 1; x < nx - 1; x++) {
        const f0 = F[x + nx * (y + ny * z)];
        // edges along x, y, z from this grid point
        const ax = [
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
        ];
        for (let a = 0; a < 3; a++) {
          const [ex, ey, ez] = ax[a];
          const f1 = F[x + ex + nx * (y + ey + ny * (z + ez))];
          if (f0 < 0 === f1 < 0) continue;
          // the four cells round this edge
          const [bx, by, bz] = ax[(a + 1) % 3];
          const [cx, cy, cz] = ax[(a + 2) % 3];
          const v0 = cid(x, y, z);
          const v1 = cid(x - bx, y - by, z - bz);
          const v2 = cid(x - bx - cx, y - by - cy, z - bz - cz);
          const v3 = cid(x - cx, y - cy, z - cz);
          if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) continue;
          if (f0 < 0) idx.push(v0, v1, v2, v0, v2, v3);
          else idx.push(v0, v2, v1, v0, v3, v2);
        }
      }
  // ---- onto the surface exactly, normals from the field, skin weights, looseness, regions and UVs
  const nv = pos.length / 3;
  const nrm = new Float32Array(nv * 3);
  const skinI = new Uint16Array(nv * 4);
  const skinW = new Float32Array(nv * 4);
  const loose = new Float32Array(nv);
  const uv = new Float32Array(nv * 2);
  const region = new Uint8Array(nv);
  // each vertex's distance to each region (for cutting the seams cleanly between materials)
  const RN = REGIONS.length;
  const regD = new Float32Array(nv * RN).fill(1e9);
  const partR = P.map((pp) => REGIONS.indexOf(pp.region));
  const e = h * 0.25;
  const jw = new Float64Array(joints.length);
  for (let v = 0; v < nv; v++) {
    let x = pos[v * 3];
    let y = pos[v * 3 + 1];
    let z = pos[v * 3 + 2];
    let gx = 0;
    let gy = 0;
    let gz = 0;
    for (let it = 0; it < 1; it++) {
      const d = field(x, y, z);
      gx = field(x + e, y, z) - field(x - e, y, z);
      gy = field(x, y + e, z) - field(x, y - e, z);
      gz = field(x, y, z + e) - field(x, y, z - e);
      const g2 = gx * gx + gy * gy + gz * gz;
      if (g2 < 1e-12) break;
      const s = (d * 2 * e) / g2;
      x -= gx * s;
      y -= gy * s;
      z -= gz * s;
    }
    pos[v * 3] = x;
    pos[v * 3 + 1] = y;
    pos[v * 3 + 2] = z;
    const gl = Math.hypot(gx, gy, gz) || 1;
    nrm[v * 3] = gx / gl;
    nrm[v * 3 + 1] = gy / gl;
    nrm[v * 3 + 2] = gz / gl;
    field(x, y, z);
    // weights: every part close to this point pulls on its joint, the closest hardest
    let dmin = Infinity;
    let best = 0;
    for (let i = 0; i < np; i++)
      if (raw[i] < dmin) {
        dmin = raw[i];
        best = i;
      }
    jw.fill(0);
    let lo = 0;
    let lw = 0;
    for (let i = 0; i < np; i++) {
      const w = Math.exp(-(raw[i] - dmin) / 0.022);
      if (w < 0.01) continue;
      jw[P[i].joint] += w;
      if (P[i].loose) {
        toLocal(i, x, y, z);
        lo += w * P[i].loose!(local[0], local[1], local[2]);
      }
      lw += w;
    }
    loose[v] = lw > 0 ? lo / lw : 0;
    const order = [...jw.keys()].sort((a, b) => jw[b] - jw[a]).slice(0, 4);
    const tot = order.reduce((s, j) => s + jw[j], 0) || 1;
    order.forEach((j, n) => {
      skinI[v * 4 + n] = j;
      skinW[v * 4 + n] = jw[j] / tot;
    });
    region[v] = partR[best];
    for (let i = 0; i < np; i++) if (raw[i] < regD[v * RN + partR[i]]) regD[v * RN + partR[i]] = raw[i];
    toLocal(best, x, y, z);
    uv[v * 2] = Math.atan2(local[0], local[2]) / (Math.PI * 2) + 0.5;
    uv[v * 2 + 1] = local[1] * 1.6 + 0.5;
  }
  // ---- the seams: a triangle that spans two materials is cut exactly where it is equally near both, so every seam
  // is a clean line instead of a row of teeth
  const P3: number[] = Array.from(pos);
  const N3: number[] = Array.from(nrm);
  const U2: number[] = Array.from(uv);
  const SI: number[] = Array.from(skinI);
  const SW: number[] = Array.from(skinW);
  const LO: number[] = Array.from(loose);
  const acc = new Map<number, number>();
  /** a new vertex t of the way from a to b */
  const mid = (a: number, b: number, t: number): number => {
    for (let c = 0; c < 3; c++) {
      P3.push(P3[a * 3 + c] + (P3[b * 3 + c] - P3[a * 3 + c]) * t);
      N3.push(N3[a * 3 + c] + (N3[b * 3 + c] - N3[a * 3 + c]) * t);
    }
    U2.push(U2[a * 2] + (U2[b * 2] - U2[a * 2]) * t, U2[a * 2 + 1] + (U2[b * 2 + 1] - U2[a * 2 + 1]) * t);
    LO.push(LO[a] + (LO[b] - LO[a]) * t);
    acc.clear();
    for (let n = 0; n < 4; n++) {
      acc.set(SI[a * 4 + n], (acc.get(SI[a * 4 + n]) ?? 0) + SW[a * 4 + n] * (1 - t));
      acc.set(SI[b * 4 + n], (acc.get(SI[b * 4 + n]) ?? 0) + SW[b * 4 + n] * t);
    }
    const top = [...acc.entries()].sort((x, y) => y[1] - x[1]).slice(0, 4);
    const tot = top.reduce((q, e) => q + e[1], 0) || 1;
    for (let n = 0; n < 4; n++) {
      SI.push(top[n]?.[0] ?? 0);
      SW.push(top[n] ? top[n][1] / tot : 0);
    }
    return P3.length / 3 - 1;
  };
  const byR: number[][] = REGIONS.map(() => []);
  const edgeMid = new Map<string, number>();
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t];
    const b = idx[t + 1];
    const c = idx[t + 2];
    const ra = region[a];
    const rb = region[b];
    const rc = region[c];
    if (ra === rb && rb === rc) {
      byR[ra].push(a, b, c);
      continue;
    }
    // two materials: the odd corner out, and the two that share
    let o: number;
    let p1: number;
    let p2: number;
    if (rb === rc) [o, p1, p2] = [a, b, c];
    else if (ra === rc) [o, p1, p2] = [b, c, a];
    else if (ra === rb) [o, p1, p2] = [c, a, b];
    else {
      byR[ra].push(a, b, c);
      continue;
    }
    const ro = region[o];
    const rp = region[p1];
    // signed: + nearer the odd one's material
    const f = (v: number) => regD[v * RN + rp] - regD[v * RN + ro];
    const cut = (x: number, y: number) => {
      const key = x < y ? x + ':' + y : y + ':' + x;
      let m = edgeMid.get(key);
      if (m === undefined) {
        const fx = f(x);
        const fy = f(y);
        const tt = Math.max(0.02, Math.min(0.98, fx / (fx - fy || 1e-9)));
        m = mid(x, y, tt);
        edgeMid.set(key, m);
      }
      return m;
    };
    const m1 = cut(o, p1);
    const m2 = cut(o, p2);
    byR[ro].push(o, m1, m2);
    byR[rp].push(m1, p1, p2, m1, p2, m2);
  }
  const geo = new THREE.BufferGeometry();
  const all: number[] = [];
  byR.forEach((list, r) => {
    if (list.length) geo.addGroup(all.length, list.length, r);
    for (const i of list) all.push(i);
  });
  geo.setIndex(all);
  geo.setAttribute('position', new THREE.Float32BufferAttribute(P3, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(N3, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(U2, 2));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(SI, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(SW, 4));
  geo.setAttribute('aLoose', new THREE.Float32BufferAttribute(LO, 1));
  geo.computeBoundingSphere();
  return geo;
}

/** per-rider uniforms for the cloth: where loose fabric is pushed (rider's frame, m), wind 0-1, time */
export interface ClothU {
  uFlow: { value: THREE.Vector3 };
  uWindK: { value: number };
  uT: { value: number };
}

/** a body material: a copy of the outfit's material with fabric that lags and flutters */
export function bodyMaterial(src: THREE.Material, u: ClothU, flutter: number): THREE.MeshStandardMaterial {
  const s = src as THREE.MeshStandardMaterial;
  const m = new THREE.MeshStandardMaterial({
    color: s.color?.clone() ?? new THREE.Color(1, 1, 1),
    map: s.map ?? null,
    roughness: s.roughness ?? 0.8,
    metalness: s.metalness ?? 0,
    emissive: s.emissive?.clone() ?? new THREE.Color(0),
    emissiveIntensity: s.emissiveIntensity ?? 0,
    envMap: s.envMap ?? null,
  });
  // (fabric has a soft sheen at grazing angles)
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uFlow = u.uFlow;
    sh.uniforms.uWindK = u.uWindK;
    sh.uniforms.uT = u.uT;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aLoose;\nuniform vec3 uFlow;\nuniform float uWindK;\nuniform float uT;')
      .replace(
        '#include <skinning_vertex>',
        `#include <skinning_vertex>
        {
          // loose fabric lags the body and is pushed back by the wind; it ripples, faster at speed
          float L = aLoose * ${flutter.toFixed(3)};
          float ph = uT * (6.0 + uWindK * 18.0);
          float rip = sin(ph - position.y * 30.0 + position.x * 17.0) * 0.6 + sin(ph * 1.6 + position.z * 39.0) * 0.4;
          transformed += uFlow * L + objectNormal * rip * (0.002 + 0.012 * uWindK) * (0.3 + L);
        }`,
      );
  };
  m.customProgramCacheKey = () => 'skinbody' + flutter;
  return m;
}
