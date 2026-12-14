// Boards and skis as one shaped piece each, as they are made: a waisted outline (sidecut), rounded nose and tail
// turned up (rocker), a thin core, a printed top sheet, a dark base and a steel edge all round.
import * as THREE from 'three';

export interface DeckShape {
  /** overall length and the widths at the tips and at the waist (m) */
  len: number;
  tipW: number;
  waistW: number;
  /** tail width (defaults to tipW) */
  tailW?: number;
  /** how far from each end the rise starts, and how high the ends turn up (m) */
  kick: number;
  rise: number;
  tailRise?: number;
  thick: number;
}

const BOARD: DeckShape = { len: 1.52, tipW: 0.295, waistW: 0.252, kick: 0.2, rise: 0.065, thick: 0.014 };
const SKI: DeckShape = { len: 1.72, tipW: 0.118, waistW: 0.078, tailW: 0.1, kick: 0.24, rise: 0.075, tailRise: 0.022, thick: 0.016 };

const cache = new Map<string, THREE.BufferGeometry>();
export const boardGeometry = () => deckGeometry(BOARD, 'board');
export const skiGeometry = () => deckGeometry(SKI, 'ski');

/** groups: 0 top sheet, 1 base, 2 edges. Long axis z (nose at +z), top face up (+y), centred. */
function deckGeometry(S: DeckShape, key: string): THREE.BufferGeometry {
  const hit = cache.get(key);
  if (hit) return hit;
  const NL = 48;
  const NW = 6;
  const L = S.len / 2;
  const tailW = S.tailW ?? S.tipW;
  // outline: half-width at z (sidecut arc between the contact points, rounded ends)
  const half = (z: number) => {
    const u = z / L;
    const a = Math.abs(u);
    const tipW = u >= 0 ? S.tipW : tailW;
    const contact = 1 - S.kick / L;
    if (a <= contact) {
      const t = a / contact;
      return (S.waistW + (tipW - S.waistW) * t * t) / 2;
    }
    // past the contact point: round off to the end
    const e = (a - contact) / (1 - contact);
    return (tipW / 2) * Math.sqrt(Math.max(0, 1 - e * e * e * 1.0)) * (1 - e * 0.15);
  };
  const lift = (z: number) => {
    const u = z / L;
    const a = Math.abs(u);
    const contact = 1 - S.kick / L;
    if (a <= contact) return 0;
    const e = (a - contact) / (1 - contact);
    return (u >= 0 ? S.rise : S.tailRise ?? S.rise) * e * e;
  };
  const pos: number[] = [];
  const uv: number[] = [];
  const top: number[] = [];
  const base: number[] = [];
  const edge: number[] = [];
  const row = (y: number) => {
    const start = pos.length / 3;
    for (let i = 0; i <= NL; i++) {
      // (more rows near the ends, where it curves)
      const u = -1 + 2 * (0.5 - 0.5 * Math.cos((i / NL) * Math.PI));
      const z = u * L;
      const h = half(z);
      const yy = lift(z) + y;
      for (let j = 0; j <= NW; j++) {
        const x = -h + (2 * h * j) / NW;
        pos.push(x, yy, z);
        uv.push(j / NW, i / NL);
      }
    }
    return start;
  };
  const t0 = row(S.thick / 2);
  const b0 = row(-S.thick / 2);
  const W = NW + 1;
  for (let i = 0; i < NL; i++)
    for (let j = 0; j < NW; j++) {
      const a = i * W + j;
      top.push(t0 + a, t0 + a + W, t0 + a + 1, t0 + a + 1, t0 + a + W, t0 + a + W + 1);
      base.push(b0 + a, b0 + a + 1, b0 + a + W, b0 + a + 1, b0 + a + W + 1, b0 + a + W);
    }
  // the edge band round the outline (left side, right side, and the two ends)
  const band = (ta: number, tb: number, ba: number, bb: number) => edge.push(ta, ba, tb, tb, ba, bb);
  for (let i = 0; i < NL; i++) {
    band(t0 + i * W, t0 + (i + 1) * W, b0 + i * W, b0 + (i + 1) * W);
    band(t0 + (i + 1) * W + NW, t0 + i * W + NW, b0 + (i + 1) * W + NW, b0 + i * W + NW);
  }
  for (let j = 0; j < NW; j++) {
    band(t0 + j + 1, t0 + j, b0 + j + 1, b0 + j);
    band(t0 + NL * W + j, t0 + NL * W + j + 1, b0 + NL * W + j, b0 + NL * W + j + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex([...top, ...base, ...edge]);
  g.addGroup(0, top.length, 0);
  g.addGroup(top.length, base.length, 1);
  g.addGroup(top.length + base.length, edge.length, 2);
  g.computeVertexNormals();
  cache.set(key, g);
  return g;
}
