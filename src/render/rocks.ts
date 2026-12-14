// Stone as it breaks, from scratch: each boulder starts as a lumpy mass and is then split along a handful of random
// fracture planes, leaving flat broken faces with crisp, slightly chipped edges, the way granite and gneiss blocks
// look on a mountainside. Some are rounded boulders, some flat slabs, some tall blocks; the base is cut flat where it
// sits in the snow. Colour: the stone's layers, lichen-dark patches, lighter freshly broken faces, and a cushion of
// snow lying on whatever faces the sky.
import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { rng } from '../game/track';
import { fbm } from './noise';
import type { Theme } from '../data/courses';

const C = new THREE.Color();

/** the kinds of stone: radii (x, y, z), how many fracture planes, how deep they cut */
const KINDS = [
  { r: [1.05, 0.78, 0.95], cuts: 9, deep: 0.62 },
  { r: [1.45, 0.5, 1.05], cuts: 7, deep: 0.66 },
  { r: [0.8, 1.15, 0.78], cuts: 10, deep: 0.6 },
  { r: [1.2, 0.68, 1.2], cuts: 13, deep: 0.7 },
  { r: [1.0, 0.9, 0.7], cuts: 6, deep: 0.55 },
];
export const ROCK_KINDS = KINDS.length;

/** a boulder about 2 m across (scale it). `detail` 4 near, 2 far. */
export function rockGeometry(seed: number, theme: Theme, detail = 4, kind = seed % KINDS.length): THREE.BufferGeometry {
  const R = rng(seed * 7 + 3);
  const K = KINDS[((kind % KINDS.length) + KINDS.length) % KINDS.length];
  const base = new THREE.IcosahedronGeometry(1, detail);
  base.deleteAttribute('normal');
  base.deleteAttribute('uv');
  const g = mergeVertices(base);
  const p = g.attributes.position;
  const o = [R() * 50, R() * 50, R() * 50];
  // the fracture planes: random directions (more of them round the sides), and the flat base it sits on
  const planes: [number, number, number, number][] = [];
  for (let k = 0; k < K.cuts; k++) {
    const a = R() * Math.PI * 2;
    const el = (R() - 0.35) * 1.4;
    planes.push([Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el), K.deep + R() * 0.3]);
  }
  planes.push([0, -1, 0, 0.45 + R() * 0.2]);
  const q = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    // a lumpy mass first
    const lump = 1 + fbm(x * 1.3 + o[0], y * 1.3 + z * 0.9 + o[1], 4) * 0.28 + fbm(z * 1.9 + o[2], x * 1.7 - y, 3) * 0.12;
    q.set(x * K.r[0] * lump, y * K.r[1] * lump, z * K.r[2] * lump);
    // then broken along the planes: what sticks out past one is sheared flat onto it
    for (const [nx, ny, nz, d] of planes) {
      const s = q.x * nx + q.y * ny + q.z * nz - d;
      if (s > 0) q.set(q.x - nx * s, q.y - ny * s, q.z - nz * s);
    }
    // the broken faces are not glass: a little roughness and the odd chip
    const rough = fbm(q.x * 6 + o[1], q.z * 6 + q.y * 4, 3) * 0.025 + fbm(q.y * 14 + o[2], q.x * 14 - q.z * 3, 2) * 0.01;
    const l = q.length() || 1;
    q.multiplyScalar(1 + rough / l);
    p.setXYZ(i, q.x, q.y, q.z);
  }
  g.computeVertexNormals();
  // a cushion of snow on what faces the sky: lifted a touch, rounded over
  const nrm = g.attributes.normal;
  const snowy = theme.decor !== 'lava' && theme.decor !== 'desert';
  const capOf = new Float32Array(p.count);
  if (snowy)
    for (let i = 0; i < p.count; i++) {
      const up = nrm.getY(i);
      const cap = Math.max(0, Math.min(1, (up - 0.68) / 0.18 + fbm(p.getX(i) * 3 + o[0], p.getZ(i) * 3, 2) * 0.6));
      capOf[i] = cap;
      p.setY(i, p.getY(i) + cap * 0.07);
    }
  g.computeVertexNormals();
  const rockC = new THREE.Color(theme.rock ?? (theme.decor === 'lava' ? 0x2e2022 : theme.decor === 'ice' ? 0x37476e : 0x6d6760));
  const darkC = rockC.clone().multiplyScalar(0.5);
  const lichen = rockC.clone().lerp(new THREE.Color(0x3c4030), 0.5).multiplyScalar(0.7);
  const lightC = rockC.clone().lerp(new THREE.Color(0xd9d4cb), 0.4);
  const snowC = new THREE.Color(theme.snow);
  const cols: number[] = [];
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    // the stone's layers, tilted and broken up
    const band = Math.sin((y + x * 0.25) * 8 + fbm(x * 2 + o[0], z * 2, 2) * 3);
    C.copy(rockC).lerp(band > 0 ? lightC : darkC, Math.abs(band) * 0.3);
    const patch = fbm(x * 2.5 + o[1], z * 2.5 + y * 2, 3);
    if (patch > 0.2) C.lerp(lichen, Math.min(1, (patch - 0.2) * 2.2) * 0.55);
    // darker low down, where it is wet from the snow
    if (y < -0.1) C.multiplyScalar(0.8 + Math.max(0, y + 0.45) * 0.5);
    C.lerp(snowC, capOf[i]);
    cols.push(C.r, C.g, C.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  return g;
}
