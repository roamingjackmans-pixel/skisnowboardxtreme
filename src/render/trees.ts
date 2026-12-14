// Spruce and fir trees as they grow on a ski hill: a thin grey-brown trunk, then tier on tier of drooping branches,
// each tier a ragged star of branch tips (no two the same), dark and blue-green inside, lighter at the tips, with snow
// lying on the upper side of the branches. Built once per course in a few variants and drawn instanced; a lighter
// version (fewer tiers) stands in further away.
import * as THREE from 'three';
import { rng } from '../game/track';

const C = new THREE.Color();

/** one tree: `detail` 1 = full, 0.5 = far-away version. Height about 8 m. */
export function spruceGeometry(seed: number, detail = 1, snowy = 1): THREE.BufferGeometry {
  const R = rng(seed);
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const H = 7.4 + R() * 1.6;
  const trunkC = new THREE.Color(0x4a3a30);
  const deep = new THREE.Color(0x0f2219);
  const mid = new THREE.Color(0x1d3a2a);
  const tip = new THREE.Color(0x3c6146);
  const snow = new THREE.Color(0xf2f6fb);
  const v = (x: number, y: number, z: number, c: THREE.Color) => {
    pos.push(x, y, z);
    col.push(c.r, c.g, c.b);
    return pos.length / 3 - 1;
  };
  // trunk: a tapering 6-sided post, mostly hidden
  {
    const n = 6;
    const b0 = pos.length / 3;
    for (let k = 0; k <= 1; k++)
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const r = k ? 0.06 : 0.22;
        v(Math.cos(a) * r, k ? H * 0.9 : -0.3, Math.sin(a) * r, C.copy(trunkC).multiplyScalar(0.8 + (i % 2) * 0.25));
      }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      idx.push(b0 + i, b0 + n + i, b0 + j, b0 + j, b0 + n + i, b0 + n + j);
    }
  }
  // tiers of branches, bottom to top
  const tiers = Math.max(4, Math.round((10 + Math.floor(R() * 3)) * detail));
  const base = 0.9 + R() * 0.5;
  for (let t = 0; t < tiers; t++) {
    const f = t / tiers;
    const y = base + (H - base - 0.8) * Math.pow(f, 0.92);
    const reach = (2.5 + R() * 0.4) * Math.pow(1 - f, 0.85) + 0.32;
    const droop = reach * (0.45 + R() * 0.2);
    const spokes = Math.max(5, Math.round((8 + Math.floor(R() * 4)) * (0.6 + 0.4 * detail)));
    const turn = R() * Math.PI * 2;
    // the tier's centre sits a little above its own branch roots
    const ci = v(0, y + droop * 0.35, 0, C.copy(deep));
    const ring: number[] = [];
    for (let i = 0; i < spokes * 2; i++) {
      const a = turn + (i / (spokes * 2)) * Math.PI * 2 + (R() - 0.5) * 0.25;
      const out = i % 2 === 0;
      // a branch tip reaches out and droops; between two tips the skirt pulls in and up (the ragged edge)
      const r = out ? reach * (0.82 + R() * 0.35) : reach * (0.45 + R() * 0.15);
      const dy = out ? -droop * (0.85 + R() * 0.3) : -droop * 0.45;
      // snow lies on the upper side of the outer tips of the lower, bigger tiers
      const s = snowy * (out ? 0.35 + R() * 0.55 : 0.1) * Math.min(1, (1 - f) * 1.5);
      C.copy(out ? tip : mid).lerp(deep, R() * 0.25);
      if (R() < s) C.lerp(snow, 0.75 + R() * 0.2);
      ring.push(v(Math.cos(a) * r, y + dy, Math.sin(a) * r, C.clone()));
    }
    // underside: a second, smaller, darker ring hanging below, so the tier has thickness from the side
    const under: number[] = [];
    for (let i = 0; i < spokes; i++) {
      const a = turn + ((i + 0.5) / spokes) * Math.PI * 2;
      under.push(v(Math.cos(a) * reach * 0.55, y - droop * 0.95, Math.sin(a) * reach * 0.55, C.copy(deep).multiplyScalar(0.8)));
    }
    const n = ring.length;
    for (let i = 0; i < n; i++) idx.push(ci, ring[(i + 1) % n], ring[i]);
    for (let i = 0; i < spokes; i++) {
      const a0 = ring[(i * 2) % n];
      const a1 = ring[(i * 2 + 1) % n];
      const a2 = ring[(i * 2 + 2) % n];
      const u = under[i];
      idx.push(a0, a1, u, a1, a2, u);
    }
  }
  // the leader at the very top
  const top = v(0, H + 0.6, 0, C.copy(tip));
  const tb = pos.length / 3;
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    v(Math.cos(a) * 0.28, H - 0.35, Math.sin(a) * 0.28, C.copy(mid));
  }
  for (let i = 0; i < 5; i++) idx.push(top, tb + ((i + 1) % 5), tb + i);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  // (flat faces: the branches read as clumps of needles rather than smooth cones)
  const ng = g.toNonIndexed();
  ng.computeVertexNormals();
  return ng;
}

/** the material all the trees share: a little rough sheen, lit from both sides (thin needles let light through) */
export function treeMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0, flatShading: true, side: THREE.DoubleSide });
}
