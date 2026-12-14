// Builds the 3D world for a Track: the snow (in chunks, so the camera only draws what it sees), ramps, rails, boost
// pads, item boxes, rocks, the forest / ice / lava beside the course, mountains, sky, gates and banners.
import * as THREE from 'three';
import type { Theme } from '../data/courses';
import { DS, rng, type Track } from '../game/track';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mat } from './riderModel';
import { fbm, ridged } from './noise';
import { terrainY } from './terrain';
import { OWN_HORIZON, sandTexture, themedScenery } from './themes';
import { skyMaterial } from './atmosphere';
import { rockify, tex } from './textures';
import { spruceGeometry, treeMaterial } from './trees';
import { ROCK_KINDS, rockGeometry } from './rocks';
import { visuals } from '../config/visuals';

const tmp = { x: 0, y: 0, z: 0 };
const C = new THREE.Color();

export function textTexture(lines: string[], bg: string, fg: string, w = 512, h = 128, font = 'italic 900 64px "Arial Black", Impact, sans-serif'): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const g = cv.getContext('2d')!;
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  g.fillStyle = fg;
  g.font = font;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  lines.forEach((l, i) => g.fillText(l, w / 2, (h / (lines.length + 1)) * (i + 1)));
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export interface WorldBits {
  group: THREE.Group;
  boxes: { bi: number; k: number; i: number }[];
  gems: THREE.InstancedMesh | null;
  gemPos: THREE.Vector3[];
  padTex: THREE.Texture;
  animated: ((t: number) => void)[];
  sky: THREE.Mesh;
  skyGroup: THREE.Group;
  /** scenery by 400 m stretch of the course, so far-off stretches can be skipped */
  segments: { s0: number; s1: number; objs: THREE.Object3D[] }[];
}

export function buildWorld(T: Track, theme: Theme): WorldBits {
  const group = new THREE.Group();
  const animated: ((t: number) => void)[] = [];
  // the course is long: scenery goes in 400 m sections, and only the sections near the rider are drawn
  const SEG = 400;
  const segments: WorldBits['segments'] = [];
  const segOf = (s: number) => {
    const k = Math.max(0, Math.floor(s / SEG));
    while (segments.length <= k) segments.push({ s0: segments.length * SEG, s1: (segments.length + 1) * SEG, objs: [] });
    return segments[k];
  };
  /** one instanced mesh per section for a list of placed copies */
  const instanced = (geo: THREE.BufferGeometry, material: THREE.Material, items: { s: number; m: THREE.Matrix4 }[], receive = false) => {
    const by = new Map<number, THREE.Matrix4[]>();
    for (const it of items) {
      const k = Math.max(0, Math.floor(it.s / SEG));
      if (!by.has(k)) by.set(k, []);
      by.get(k)!.push(it.m);
    }
    for (const [k, list] of by) {
      const im = new THREE.InstancedMesh(geo, material, list.length);
      list.forEach((m, i) => im.setMatrixAt(i, m));
      im.computeBoundingSphere();
      im.receiveShadow = receive;
      group.add(im);
      segOf(k * SEG).objs.push(im);
    }
  };
  /** the same, in a detailed version for the sections near the rider and a light one for those further off (the
   * view swaps them by distance: userData.lod) */
  const instancedLOD = (near: THREE.BufferGeometry, far: THREE.BufferGeometry, material: THREE.Material, items: { s: number; m: THREE.Matrix4 }[], shadows: boolean) => {
    const by = new Map<number, THREE.Matrix4[]>();
    for (const it of items) {
      const k = Math.max(0, Math.floor(it.s / SEG));
      if (!by.has(k)) by.set(k, []);
      by.get(k)!.push(it.m);
    }
    for (const [k, list] of by)
      for (const [geo, lod] of [[near, 'near'], [far, 'far']] as const) {
        const im = new THREE.InstancedMesh(geo, material, list.length);
        list.forEach((m, i) => im.setMatrixAt(i, m));
        im.computeBoundingSphere();
        im.receiveShadow = true;
        im.castShadow = shadows && lod === 'near';
        im.userData.lod = lod;
        group.add(im);
        segOf(k * SEG).objs.push(im);
      }
  };
  const R = rng(T.course.seed + 7);

  // ---------------------------------------------------------------- the snow, in chunks along the course
  // The course itself is exactly the ground the riders ride (the formula in game/track.ts), groomed into corduroy. Off
  // it, the mountainside: real relief that grows the further out you look, rock wherever it is too steep for snow to
  // lie, and the hollows a little bluer, as shaded snow is.
  // (finer out past the fence, so the drifts and gullies there have the shape they should)
  const cols = [-142, -127, -113, -100, -89, -79, -70, -62, -55, -49, -43.5, -38, -33, -28.5, -24, -20, -16, -12.5, -9.5, -7, -5, -3, -1.6, -0.6];
  const inner = 30;
  const snow = new THREE.Color(theme.snow);
  const shade = new THREE.Color(theme.snowShade);
  const ground = new THREE.Color(theme.ground);
  const rock = new THREE.Color(theme.rock ?? (theme.decor === 'lava' ? 0x3a2a2c : theme.decor === 'ice' ? 0x3c4a78 : 0x6b6560));
  const sand = theme.surface === 'sand';
  const snowMat = snowMaterial(sand);
  const CH = 40;
  for (let i0 = 0; i0 < T.n - 1; i0 += CH) {
    const i1 = Math.min(T.n - 1, i0 + CH);
    const pos: number[] = [];
    const uv: number[] = [];
    const trk: number[] = [];
    const idx: number[] = [];
    const ys: number[] = [];
    const xsAll: number[] = [];
    let nc = 0;
    for (let i = i0; i <= i1; i++) {
      const s = i * DS;
      const w = T.w[i];
      const xs: number[] = [];
      for (const c of cols) xs.push(-w + c);
      for (let k = 0; k <= inner; k++) xs.push(-w + (2 * w * k) / inner);
      for (let k = cols.length - 1; k >= 0; k--) xs.push(w - cols[k]);
      nc = xs.length;
      // the texture runs along the course and across the ground by distance over the surface (not straight across),
      // so a steep wall gets as much detail as the flat and nothing is stretched
      const rowStart = pos.length / 3;
      const mid = cols.length + inner / 2;
      let arc = 0;
      xs.forEach((x, k) => {
        // the course is exactly the ground the riders ride; past the fence, the mountainside's own relief (terrain.ts)
        const out = Math.abs(x) - w;
        const y = terrainY(T, s, x);
        T.world(s, x, y, tmp);
        if (k > 0) {
          const q = (rowStart + k - 1) * 3;
          arc += Math.hypot(tmp.x - pos[q], tmp.y - pos[q + 1], tmp.z - pos[q + 2]);
        }
        pos.push(tmp.x, tmp.y, tmp.z);
        ys.push(y);
        xsAll.push(x);
        uv.push(arc / 7, s / 7);
        // groomed: the course itself, not its edges, the ridge between trails or anything outside
        const { c: rc, I } = T.ridge(s);
        const onRidge = I > 1.5 && Math.abs(x - rc) < I * 0.85;
        const groom = sand || out > -1.5 || onRidge ? 0 : Math.min(1, (-out - 1.5) / 3);
        trk.push(x, s, groom);
      });
      // (measured from the middle of the course, so the rows line up)
      const a0 = uv[(rowStart + mid) * 2];
      for (let k = 0; k < nc; k++) uv[(rowStart + k) * 2] -= a0;
    }
    const rows = i1 - i0 + 1;
    for (let r = 0; r < rows - 1; r++)
      for (let k = 0; k < nc - 1; k++) {
        const a0 = r * nc + k;
        const b0 = a0 + 1;
        const c0 = a0 + nc;
        const d0 = c0 + 1;
        idx.push(a0, b0, c0, b0, d0, c0);
      }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setAttribute('aTrack', new THREE.Float32BufferAttribute(trk, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    // colours from the shape: steep faces show rock, hollows are shaded, the course is clean snow
    const nrm = geo.attributes.normal;
    const col: number[] = [];
    const rockW: number[] = [];
    for (let r = 0; r < rows; r++)
      for (let k = 0; k < nc; k++) {
        const v = r * nc + k;
        const s = (i0 + r) * DS;
        const x = xsAll[v];
        const out = Math.abs(x) - T.w[i0 + r];
        const up = nrm.getY(v);
        const n1 = fbm(s * 0.05, x * 0.05, 3);
        // hollow or crest: how far below its neighbours across the slope it sits
        const yl = k > 0 ? ys[v - 1] : ys[v];
        const yr = k < nc - 1 ? ys[v + 1] : ys[v];
        const hollow = Math.max(-1, Math.min(1, ((yl + yr) / 2 - ys[v]) * 0.6));
        if (out > 2.5) {
          C.copy(sand ? ground : snow).lerp(ground, sand ? 0 : 0.15 + 0.1 * n1);
          // snow does not lie on steep rock: from about 40 degrees the mountain shows through
          const steep = Math.max(0, Math.min(1, (0.8 - up) / 0.22 + n1 * 0.35));
          C.lerp(rock, steep * 0.92);
          rockW.push(sand ? 0 : steep * 0.92);
          C.lerp(shade, Math.max(0, hollow) * 0.35);
          C.multiplyScalar(1 + Math.min(0, hollow) * 0.05);
        } else {
          C.copy(snow).lerp(shade, (out > -3 ? 0.12 : 0.04) + 0.05 * n1 + Math.max(0, hollow) * 0.14);
          // the ridge between two trails: its steep sides go rocky the same way (the course's own banks are packed snow)
          const { c: rc, I } = T.ridge(s);
          const ridgeK = I > 1.5 ? Math.max(0, Math.min(1, (I * 0.85 + 1 - Math.abs(x - rc)) / 1.5)) : 0;
          const steep = Math.max(0, Math.min(1, (0.78 - up) / 0.25 + n1 * 0.3)) * ridgeK;
          if (steep > 0) C.lerp(rock, steep * 0.8);
          rockW.push(sand ? 0 : steep * 0.8);
        }
        col.push(C.r, C.g, C.b);
      }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setAttribute('aRock', new THREE.Float32BufferAttribute(rockW, 1));
    const m = new THREE.Mesh(geo, snowMat);
    segOf(i0 * DS).objs.push(m);
    m.receiveShadow = true;
    group.add(m);
  }

  // course edge: a race fence. Thin poles every 8 m, a knotted mesh net hung between them on a top rope, sagging a
  // little between poles and following the snow at its foot, with a solid webbing band along the top
  {
    const posts: THREE.Matrix4[] = [];
    const netPos: number[] = [];
    const netUv: number[] = [];
    const bandPos: number[] = [];
    const SUB = 6;
    const NET_H = 1.15;
    const q = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    for (const side of [-1, 1]) {
      let along = 0;
      let prev: THREE.Vector3 | null = null;
      for (let s = 0; s < T.length + 40; s += 8) {
        const x = side * (T.wAt(s) + 2.4);
        T.world(s, x, terrainY(T, s, x), tmp);
        const p = new THREE.Vector3(tmp.x, tmp.y, tmp.z);
        posts.push(new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.y + 0.62, p.z), q.identity(), one));
        if (prev) {
          const s0 = s - 8;
          for (let k = 0; k < SUB; k++) {
            const pts: number[][] = [];
            for (const t of [k / SUB, (k + 1) / SUB]) {
              const ss = s0 + 8 * t;
              const xx = side * (T.wAt(ss) + 2.4);
              T.world(ss, xx, terrainY(T, ss, xx), tmp);
              // the top rope sags between the poles
              const sag = 4 * t * (1 - t) * 0.14;
              pts.push([tmp.x, tmp.y + 0.05, tmp.z, tmp.y + NET_H - sag, along + 8 * t]);
            }
            const [a, b] = pts;
            const quad = (y0a: number, y1a: number, y0b: number, y1b: number, out: number[], uvOut?: number[]) => {
              out.push(a[0], y0a, a[2], b[0], y0b, b[2], b[0], y1b, b[2], a[0], y0a, a[2], b[0], y1b, b[2], a[0], y1a, a[2]);
              if (uvOut) {
                const U = 0.6;
                uvOut.push(a[4] / U, (y0a - a[1]) / U, b[4] / U, (y0b - b[1]) / U, b[4] / U, (y1b - b[1]) / U, a[4] / U, (y0a - a[1]) / U, b[4] / U, (y1b - b[1]) / U, a[4] / U, (y1a - a[1]) / U);
              }
            };
            quad(a[1], a[3] - 0.07, b[1], b[3] - 0.07, netPos, netUv);
            quad(a[3] - 0.07, a[3], b[3] - 0.07, b[3], bandPos);
          }
        }
        along += 8;
        prev = p;
      }
    }
    const pm = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.022, 0.028, 1.3, 7), new THREE.MeshStandardMaterial({ color: 0x2b2d31, roughness: 0.5, metalness: 0.3 }), posts.length);
    posts.forEach((m, i) => pm.setMatrixAt(i, m));
    group.add(pm);
    const ng = new THREE.BufferGeometry();
    ng.setAttribute('position', new THREE.Float32BufferAttribute(netPos, 3));
    ng.setAttribute('uv', new THREE.Float32BufferAttribute(netUv, 2));
    ng.computeVertexNormals();
    // (see-through mesh: far away it blends into a soft coloured band, as a real net does)
    const net = new THREE.Mesh(ng, new THREE.MeshStandardMaterial({ color: theme.accent, map: netTexture(), transparent: true, depthWrite: false, side: THREE.DoubleSide, roughness: 0.85 }));
    net.renderOrder = 2;
    group.add(net);
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.Float32BufferAttribute(bandPos, 3));
    bg.computeVertexNormals();
    group.add(new THREE.Mesh(bg, new THREE.MeshStandardMaterial({ color: new THREE.Color(theme.accent).multiplyScalar(0.7), side: THREE.DoubleSide, roughness: 0.7 })));
  }

  // ---------------------------------------------------------------- ramps (all in one mesh)
  // Kickers shaped from snow, as a park crew builds them: the riding surface is exactly the physics' ramp, groomed;
  // its sides fall away in rounded snow shoulders and the back drops steeply to the slope behind; a dyed line marks
  // the lip. Drawn with the course's own snow, so they belong to it.
  {
    const pos: number[] = [];
    const col: number[] = [];
    const uv: number[] = [];
    const trk: number[] = [];
    const rk: number[] = [];
    const idx: number[] = [];
    const flags: THREE.Matrix4[] = [];
    const white = new THREE.Color(theme.snow);
    for (const rp of T.ramps) {
      const lip = new THREE.Color(rp.big ? theme.accent : theme.accent2);
      const nx = rp.big ? 12 : 6;
      const sEnd = rp.s0 + rp.len - 0.001;
      const hEnd = T.groundY(sEnd, (rp.x0 + rp.x1) / 2) - T.baseY(sEnd, (rp.x0 + rp.x1) / 2);
      const back = Math.max(1.2, hEnd * 0.9);
      // along: up the ramp (finer near the lip), then down its back
      const ss: number[] = [];
      for (let a = 0; a <= 18; a++) ss.push(rp.s0 + rp.len * Math.sin((a / 18) * Math.PI * 0.5) - (a === 18 ? 0.001 : 0));
      ss.splice(17, 0, sEnd - 0.12);
      for (const d of [0.25, 0.55, 0.85, 1.0]) ss.push(sEnd + back * d);
      const base = pos.length / 3;
      let nc = 0;
      for (const s of ss) {
        const onTop = s <= sEnd;
        const sTop = Math.min(s, sEnd);
        const dBack = onTop ? 0 : (s - sEnd) / back;
        // across: the ground beside it, a rounded shoulder, the riding surface, the other shoulder
        const row: { x: number; y: number; top: boolean }[] = [];
        const shoulder = (xe: number, dir: number) => {
          const he = T.groundY(sTop, xe) - T.baseY(sTop, xe);
          const w = Math.max(0.5, he * 1.3);
          const pts: { x: number; y: number; top: boolean }[] = [];
          for (const [f, k] of [
            [1, 0],
            [0.62, 0.38],
            [0.3, 0.8],
            [0.1, 0.96],
          ]) {
            const x = xe + dir * w * f;
            const g = terrainY(T, s, x) - 0.15;
            pts.push({ x, y: g + (T.baseY(s, x) + he * k - g + 0.15) * (1 - dBack * dBack), top: false });
          }
          return pts;
        };
        row.push(...shoulder(rp.x0, -1));
        for (let b = 0; b <= nx; b++) {
          const x = rp.x0 + ((rp.x1 - rp.x0) * b) / nx;
          const yt = T.groundY(sTop, x) + 0.02;
          const g = terrainY(T, s, x) - 0.15;
          // the back falls away steeply, rounding over at the top
          const y = onTop ? yt : g + (yt - g) * (1 - Math.pow(dBack, 1.6));
          row.push({ x, y, top: onTop });
        }
        row.push(...shoulder(rp.x1, 1).reverse());
        nc = row.length;
        let arc = 0;
        row.forEach((p, k) => {
          T.world(s, p.x, p.y, tmp);
          if (k > 0) {
            const q = pos.length - 3;
            arc += Math.hypot(tmp.x - pos[q], tmp.y - pos[q + 1], tmp.z - pos[q + 2]);
          }
          pos.push(tmp.x, tmp.y, tmp.z);
          uv.push(arc / 7, s / 7);
          trk.push(p.x, s, p.top ? 0.8 : 0);
          rk.push(0);
          C.copy(white);
          // the dyed line along the lip
          if (p.top && s > sEnd - 0.2) C.copy(lip);
          col.push(C.r, C.g, C.b);
        });
      }
      for (let r = 0; r < ss.length - 1; r++)
        for (let k = 0; k < nc - 1; k++) {
          const i = base + r * nc + k;
          idx.push(i, i + 1, i + nc, i + 1, i + nc + 1, i + nc);
        }
      if (rp.big)
        for (const x of [rp.x0, rp.x1]) {
          T.world(sEnd, x, T.groundY(sEnd, x), tmp);
          flags.push(new THREE.Matrix4().makeTranslation(tmp.x, tmp.y + 0.8, tmp.z));
        }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setAttribute('aTrack', new THREE.Float32BufferAttribute(trk, 3));
    geo.setAttribute('aRock', new THREE.Float32BufferAttribute(rk, 1));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const rm = new THREE.Mesh(geo, snowMat);
    rm.receiveShadow = true;
    rm.castShadow = visuals.preset.shadowMap > 0;
    group.add(rm);
    if (flags.length) {
      const fm = new THREE.InstancedMesh(new THREE.ConeGeometry(0.5, 1.6, 4), mat(theme.accent, 0.5), flags.length);
      flags.forEach((m, i) => fm.setMatrixAt(i, m));
      fm.computeBoundingSphere();
      group.add(fm);
    }
  }

  // ---------------------------------------------------------------- rails (one glowing mesh, posts instanced)
  {
    const railMat = new THREE.MeshLambertMaterial({ color: theme.accent2, emissive: theme.accent2, emissiveIntensity: 0.7 });
    const tubes: THREE.BufferGeometry[] = [];
    const posts: THREE.Matrix4[] = [];
    for (const rl of T.rails) {
      const pts: THREE.Vector3[] = [];
      for (let s = rl.s0; s <= rl.s1 + 0.01; s += 2) {
        const x = T.railX(rl, s);
        const by = terrainY(T, s, x);
        const rh = T.railH(rl, s);
        T.world(s, x, by + rh, tmp);
        pts.push(new THREE.Vector3(tmp.x, tmp.y, tmp.z));
        if (Math.round(s - rl.s0) % 6 === 0) {
          T.world(s, x, by, tmp);
          posts.push(new THREE.Matrix4().compose(new THREE.Vector3(tmp.x, tmp.y + rh / 2, tmp.z), new THREE.Quaternion(), new THREE.Vector3(1, rh, 1)));
        }
      }
      const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), pts.length * 2, rl.sky ? 0.16 : 0.08, 6);
      tube.deleteAttribute('uv');
      tubes.push(tube);
    }
    if (tubes.length) group.add(new THREE.Mesh(mergeGeometries(tubes), railMat));
    if (posts.length) {
      const pm = new THREE.InstancedMesh(new THREE.BoxGeometry(0.1, 1, 0.1), mat(0x444455), posts.length);
      posts.forEach((m, i) => pm.setMatrixAt(i, m));
      pm.computeBoundingSphere();
      group.add(pm);
    }
  }

  // ---------------------------------------------------------------- boost pads (one mesh)
  // Each pad is a small grid laid right onto the snow (so it lies flat however the slope banks), with bright chevrons
  // streaming down it toward the way you ride, pulsing.
  const padCv = document.createElement('canvas');
  padCv.width = 64;
  padCv.height = 128;
  {
    const g = padCv.getContext('2d')!;
    g.fillStyle = '#0b0f14';
    g.fillRect(0, 0, 64, 128);
    // side rails
    g.fillStyle = 'rgba(255,255,255,0.18)';
    g.fillRect(0, 0, 4, 128);
    g.fillRect(60, 0, 4, 128);
    const acc = '#' + new THREE.Color(theme.accent2).getHexString();
    for (let k = 0; k < 3; k++) {
      const y0 = k * 42.67;
      // each chevron fades from the accent at its tail to white at its tip (the tip points down the hill)
      const gr = g.createLinearGradient(0, y0 + 34, 0, y0 + 2);
      gr.addColorStop(0, acc);
      gr.addColorStop(1, '#ffffff');
      g.fillStyle = gr;
      g.beginPath();
      g.moveTo(6, y0 + 36);
      g.lineTo(32, y0 + 12);
      g.lineTo(58, y0 + 36);
      g.lineTo(58, y0 + 24);
      g.lineTo(32, y0 + 0);
      g.lineTo(6, y0 + 24);
      g.closePath();
      g.fill();
    }
  }
  const padTex = new THREE.CanvasTexture(padCv);
  padTex.wrapT = THREE.RepeatWrapping;
  padTex.repeat.set(1, 1.6);
  padTex.colorSpace = THREE.SRGBColorSpace;
  const padMat = new THREE.MeshBasicMaterial({ map: padTex, transparent: true, opacity: 0.97 });
  {
    const pads: THREE.BufferGeometry[] = [];
    const NS = 8;
    const NX = 4;
    const LEN = 5.5;
    const W = 3.6;
    for (const p of T.pads) {
      const pos: number[] = [];
      const uv: number[] = [];
      const idx: number[] = [];
      for (let i = 0; i <= NS; i++) {
        // up the hill first: v runs from 0 there to 1 at its downhill end
        const s = p.s - LEN / 2 + (i / NS) * LEN;
        for (let j = 0; j <= NX; j++) {
          const x = p.x - W / 2 + (j / NX) * W;
          T.world(s, x, T.groundY(s, x) + 0.05, tmp);
          pos.push(tmp.x, tmp.y, tmp.z);
          uv.push(1 - j / NX, i / NS);
        }
      }
      for (let i = 0; i < NS; i++)
        for (let j = 0; j < NX; j++) {
          const a0 = i * (NX + 1) + j;
          const b0 = a0 + NX + 1;
          idx.push(a0, b0, a0 + 1, a0 + 1, b0, b0 + 1);
        }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setIndex(idx);
      pads.push(geo);
    }
    if (pads.length) {
      const m = new THREE.Mesh(mergeGeometries(pads), padMat);
      m.material.side = THREE.DoubleSide;
      group.add(m);
    }
  }
  // the chevrons race down the pad, and the whole pad pulses
  animated.push((t) => {
    padTex.offset.y = -t * 3.2;
    padMat.color.setScalar(0.8 + 0.2 * (0.5 + 0.5 * Math.sin(t * 9)));
  });

  // ---------------------------------------------------------------- mystery gems (item boxes), instanced
  const boxes: WorldBits['boxes'] = [];
  const gemPos: THREE.Vector3[] = [];
  T.boxes.forEach((b, bi) =>
    b.xs.forEach((x, k) => {
      T.world(b.s, x, terrainY(T, b.s, x) + 1.5, tmp);
      gemPos.push(new THREE.Vector3(tmp.x, tmp.y, tmp.z));
      boxes.push({ bi, k, i: gemPos.length - 1 });
    }),
  );
  let gems: THREE.InstancedMesh | null = null;
  if (gemPos.length) {
    const gemGeo = new THREE.OctahedronGeometry(0.95, 0);
    gemGeo.scale(1, 1.25, 1);
    gems = new THREE.InstancedMesh(gemGeo, new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0x222222, flatShading: true, transparent: true, opacity: 0.92 }), gemPos.length);
    const c = new THREE.Color();
    gemPos.forEach((p, i) => {
      gems!.setMatrixAt(i, new THREE.Matrix4().makeTranslation(p.x, p.y, p.z));
      gems!.setColorAt(i, c.setHSL((i * 0.13) % 1, 1, 0.55));
    });
    gems.computeBoundingSphere();
    group.add(gems);
  }

  // ---------------------------------------------------------------- rocks, trees, ice in the way (merged)
  {
    const parts: THREE.BufferGeometry[] = [];
    const treeParts: THREE.BufferGeometry[] = [];
    const o = new THREE.Object3D();
    const hazardRocks = [0, 1, 2].map((v) => rockGeometry(T.course.seed * 7 + v * 13, theme, 3));
    for (const h of T.hazards) {
      T.world(h.s, h.x, terrainY(T, h.s, h.x), tmp);
      let g: THREE.BufferGeometry;
      o.rotation.set(0, 0, 0);
      if (theme.decor === 'ice') {
        g = new THREE.OctahedronGeometry(1, 0);
        paint(g, theme.accent2);
        o.scale.set(h.r * 0.8, h.r * 2.2, h.r * 0.8);
        o.position.set(tmp.x, tmp.y + h.r * 1.2, tmp.z);
      } else if (h.kind === 1 && theme.decor === 'pines') {
        // a tree in the way: a full-size spruce
        const tg = spruceGeometry(T.course.seed * 31 + treeParts.length, 1);
        o.scale.setScalar(1.05);
        o.rotation.set(0, R() * 6.28, 0);
        o.position.set(tmp.x, tmp.y - 0.2, tmp.z);
        o.updateMatrix();
        treeParts.push(tg.applyMatrix4(o.matrix));
        continue;
      } else {
        // a boulder in the way: the same broken stone as those beside the course, sat in the snow
        g = hazardRocks[Math.floor(R() * hazardRocks.length)].clone();
        o.scale.set(h.r * 1.15, h.r * 0.95, h.r * 1.05);
        o.position.set(tmp.x, tmp.y + h.r * 0.3, tmp.z);
        o.rotation.set(0, R() * 6.28, 0);
      }
      o.updateMatrix();
      g = (g.index ? g.toNonIndexed() : g).applyMatrix4(o.matrix);
      for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'color' && k !== 'normal') g.deleteAttribute(k);
      parts.push(g);
    }
    if (parts.length) {
      const g = mergeGeometries(parts);
      const hm = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: theme.decor === 'ice', emissive: theme.decor === 'ice' ? theme.accent2 : 0, emissiveIntensity: theme.decor === 'ice' ? 0.35 : 0 });
      if (theme.decor !== 'ice') rockify(hm, 2.2, 'smoothstep(0.85, 0.5, normalize(vRockN).y)');
      group.add(new THREE.Mesh(g, hm));
    }
    if (treeParts.length) {
      const tm = new THREE.Mesh(mergeGeometries(treeParts), treeMaterial());
      tm.castShadow = visuals.preset.shadowMap > 0;
      tm.receiveShadow = true;
      group.add(tm);
    }
  }

  // ---------------------------------------------------------------- beside the course
  const themed = theme.decor === 'city' || theme.decor === 'anime' || theme.decor === 'food' || theme.decor === 'desert';
  if (theme.decor === 'pines') forest(T, R, instancedLOD, theme);
  else if (!themed) {
  const decorGeo = theme.decor === 'ice' ? new THREE.OctahedronGeometry(1, 0) : spireGeometry();
  const decorMat = theme.decor === 'ice' ? new THREE.MeshLambertMaterial({ color: theme.accent2, emissive: theme.accent2, emissiveIntensity: 0.35, flatShading: true }) : new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const mats4: { s: number; m: THREE.Matrix4 }[] = [];
  for (let s = -40; s < T.length + 120; s += 3.2) {
    for (const side of [-1, 1]) {
      if (R() < 0.35) continue;
      const w = T.wAt(s);
      const off = 4 + Math.pow(R(), 1.6) * 52;
      const x = side * (w + off);
      T.world(s, x, terrainY(T, s, x), tmp);
      const sc = theme.decor === 'ice' ? 0.8 + R() * 2.2 : 0.7 + R() * 1.1;
      const m = new THREE.Matrix4().compose(
        new THREE.Vector3(tmp.x, tmp.y - 0.2, tmp.z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(theme.decor === 'ice' ? (R() - 0.5) * 0.5 : 0, R() * 6.28, theme.decor === 'ice' ? (R() - 0.5) * 0.5 : 0)),
        theme.decor === 'ice' ? new THREE.Vector3(sc * 0.6, sc * 2.6, sc * 0.6) : new THREE.Vector3(sc, sc * (0.9 + R() * 0.4), sc),
      );
      mats4.push({ s, m });
    }
  }
  // trees (or crystals, or spires) up on the ridges between trails
  for (let s2 = 0; s2 < T.length; s2 += 4) {
    const { c, I } = T.ridge(s2);
    if (I < 4 || R() < 0.45) continue;
    const x = c + (R() - 0.5) * I * 0.9;
    T.world(s2, x, terrainY(T, s2, x), tmp);
    const sc = 0.8 + R() * 0.9;
    mats4.push({ s: s2, m: new THREE.Matrix4().compose(new THREE.Vector3(tmp.x, tmp.y - 0.3, tmp.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, R() * 6.28, 0)), theme.decor === 'ice' ? new THREE.Vector3(sc * 0.6, sc * 2.6, sc * 0.6) : new THREE.Vector3(sc, sc, sc)) });
  }
  instanced(decorGeo, decorMat, mats4);
  }

  if (theme.decor === 'lava') {
    // glowing lava rivers down both outer slopes
    const lavaMat = new THREE.MeshBasicMaterial({ color: 0xff4d00, fog: true });
    for (const side of [-1, 1]) {
      const pos: number[] = [];
      const idx: number[] = [];
      let n = 0;
      for (let s = -20; s < T.length + 60; s += 6) {
        const w = T.wAt(s);
        const wig = Math.sin(s * 0.02) * 4;
        for (const x of [w + 10 + wig, w + 16 + wig]) {
          T.world(s, side * x, terrainY(T, s, side * x) + 0.15, tmp);
          pos.push(tmp.x, tmp.y, tmp.z);
        }
        if (n > 0) {
          const a = (n - 1) * 2;
          idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
        n++;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      const lm = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0xff4d00, side: THREE.DoubleSide }));
      group.add(lm);
      animated.push((t) => (lm.material as THREE.MeshBasicMaterial).color.setHSL(0.04 + Math.sin(t * 2) * 0.015, 1, 0.5 + Math.sin(t * 3 + side) * 0.06));
    }
    void lavaMat;
  }

  // ---------------------------------------------------------------- mountains far away: craggy peaks with snow caps
  // a ring around the whole course, starting past its farthest point, so no peak ever sits on the course
  const mid = Math.floor(T.n / 2);
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < T.n; i++) {
    cx += T.px[i];
    cz += T.pz[i];
  }
  cx /= T.n;
  cz /= T.n;
  const cy = T.py[mid];
  let reach = 0;
  for (let i = 0; i < T.n; i += 4) reach = Math.max(reach, Math.hypot(T.px[i] - cx, T.pz[i] - cz));
  /** true if a peak of this radius at (x, z) keeps well clear of every part of the course */
  const clear = (x: number, z: number, rad: number) => {
    for (let i = 0; i < T.n; i += 4) if (Math.hypot(T.px[i] - x, T.pz[i] - z) < rad * 1.1 + T.w[i] + 700) return false;
    return true;
  };
  const mtnMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, fog: false });
  if (themed)
    themedScenery({
      T,
      theme,
      R,
      group,
      animated,
      instanced,
      addAt: (s, o) => {
        group.add(o);
        segOf(s).objs.push(o);
      },
      far: { cx, cz, cy, reach, clear },
    });
  if (!OWN_HORIZON.has(theme.decor)) group.add(mountainRange(T, theme, cx, cz, reach));
  if (theme.decor === 'lava') {
    // the volcano: a dark peak far off to one side of the course, its crater glowing
    const side = T.course.seed % 2 ? 1 : -1;
    let vd = reach + 1100;
    let vx = cx + Math.cos(T.yaw[mid]) * vd * side;
    let vz = cz - Math.sin(T.yaw[mid]) * vd * side;
    for (let k = 0; k < 20 && !clear(vx, vz, 430); k++) {
      vd += 200;
      vx = cx + Math.cos(T.yaw[mid]) * vd * side;
      vz = cz - Math.sin(T.yaw[mid]) * vd * side;
    }
    const vol = new THREE.Mesh(peakGeometry(4242, { ...theme, snow: 0x4a2a2a }), mtnMat);
    vol.scale.set(430, 760, 430);
    vol.position.set(vx, cy - 280 + 380, vz);
    group.add(vol);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: cloudTexture(), color: 0xff5a10, transparent: true, opacity: 0.9, fog: false, depthWrite: false, blending: THREE.AdditiveBlending }));
    glow.position.set(vx, cy - 280 + 760, vz);
    glow.scale.set(420, 190, 1);
    group.add(glow);
    animated.push((t) => (glow.material.opacity = 0.75 + Math.sin(t * 1.7) * 0.15));
  }

  // ---------------------------------------------------------------- rock outcrops: along the edges and on the ridges
  {
    // five kinds of broken stone, each in a detailed and a light version, and loose scree round the big ones
    const V = ROCK_KINDS;
    const lists: { s: number; m: THREE.Matrix4 }[][] = Array.from({ length: V }, () => []);
    const scree: { s: number; m: THREE.Matrix4 }[] = [];
    const o = new THREE.Object3D();
    const place = (s: number, x: number, sc: number, sink: number) => {
      T.world(s, x, terrainY(T, s, x) - sc * sink, tmp);
      o.position.set(tmp.x, tmp.y, tmp.z);
      o.rotation.set((R() - 0.5) * 0.3, R() * 6.28, (R() - 0.5) * 0.3);
      o.scale.set(sc * (0.8 + R() * 0.5), sc * (0.7 + R() * 0.5), sc * (0.8 + R() * 0.5));
      o.updateMatrix();
      lists[Math.floor(R() * V)].push({ s, m: o.matrix.clone() });
      // broken pieces lying round it, more round the big ones
      const n = visuals.quality === 'low' ? 0 : Math.floor(sc * 2.2 * visuals.preset.scenery);
      for (let k = 0; k < n; k++) {
        const a = R() * 6.28;
        const d = sc * (1.1 + R() * 1.6);
        const ps = s + Math.sin(a) * d;
        const px = x + Math.cos(a) * d;
        const ss = sc * (0.07 + R() * R() * 0.25);
        T.world(ps, px, terrainY(T, ps, px) - ss * 0.35, tmp);
        o.position.set(tmp.x, tmp.y, tmp.z);
        o.rotation.set(R() * 6.28, R() * 6.28, R() * 6.28);
        o.scale.set(ss, ss * (0.5 + R() * 0.4), ss * (0.7 + R() * 0.5));
        o.updateMatrix();
        scree.push({ s: ps, m: o.matrix.clone() });
      }
    };
    for (let s = 0; s < T.length + 60; s += 9) {
      const w = T.wAt(s);
      for (const side of [-1, 1]) if (R() < 0.45) place(s + R() * 8, side * (w + 3.5 + R() * 26), 1.2 + R() * 3.2, 0.35);
      const { c, I } = T.ridge(s);
      if (I > 3) {
        place(s + R() * 8, c + (R() - 0.5) * I * 1.1, 1.5 + R() * Math.min(4, I * 0.35), 0.3);
        if (R() < 0.5) place(s + R() * 8, c + (R() - 0.5) * I * 0.6, 2 + R() * 3, 0.25);
      }
    }
    const rockMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
    // photo rock on the broken faces; the snow lying on top stays clean
    if (theme.decor !== 'ice') rockify(rockMat, 2.6, 'smoothstep(0.82, 0.55, normalize(vRockN).y)');
    const shadows = visuals.preset.shadowMap > 0 && visuals.quality !== 'low';
    for (let v = 0; v < V; v++) if (lists[v].length) instancedLOD(rockGeometry(T.course.seed + v * 31, theme, visuals.quality === 'low' ? 3 : 4, v), rockGeometry(T.course.seed + v * 31, theme, 2, v), rockMat, lists[v], shadows);
    if (scree.length) instanced(rockGeometry(T.course.seed + 999, theme, 1, 3), rockMat, scree, true);
  }

  // ---------------------------------------------------------------- banner flags on tall poles along the course
  {
    const poleGeo = new THREE.CylinderGeometry(0.06, 0.08, 7, 6);
    const flagGeo = new THREE.PlaneGeometry(1.1, 3.6, 1, 6);
    flagGeo.translate(0.58, -1.8, 0);
    const flagMat = new THREE.MeshStandardMaterial({ color: theme.accent, emissive: theme.accent, emissiveIntensity: 0.15, side: THREE.DoubleSide, roughness: 0.7 });
    const poles: THREE.Matrix4[] = [];
    const flags: { p: THREE.Vector3; yaw: number }[] = [];
    for (let s = 60; s < T.length; s += 55 + R() * 40) {
      for (const side of [-1, 1]) {
        if (R() < 0.35) continue;
        const x = side * (T.wAt(s) + 1.2);
        T.world(s, x, terrainY(T, s, x), tmp);
        poles.push(new THREE.Matrix4().makeTranslation(tmp.x, tmp.y + 3.5, tmp.z));
        flags.push({ p: new THREE.Vector3(tmp.x, tmp.y + 6.8, tmp.z), yaw: T.yawAt(s) + (side > 0 ? Math.PI / 2 : -Math.PI / 2) });
      }
    }
    const pm = new THREE.InstancedMesh(poleGeo, mat(0x3a3a3a), poles.length);
    poles.forEach((m, i) => pm.setMatrixAt(i, m));
    pm.computeBoundingSphere();
    group.add(pm);
    const fm = new THREE.InstancedMesh(flagGeo, flagMat, flags.length);
    const q = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    const e = new THREE.Euler();
    const M = new THREE.Matrix4();
    const sway = (t: number) => {
      flags.forEach((f, i) => fm.setMatrixAt(i, M.compose(f.p, q.setFromEuler(e.set(0, f.yaw + Math.sin(t * 2.2 + i) * 0.25, 0)), one)));
      fm.instanceMatrix.needsUpdate = true;
    };
    sway(0);
    fm.computeBoundingSphere();
    group.add(fm);
    let last = 0;
    animated.push((t) => {
      if (t - last > 1 / 30) {
        last = t;
        sway(t);
      }
    });
  }

  // ---------------------------------------------------------------- gates and banners
  const gate = (s: number, text: string, color: number) => {
    const w = T.wAt(s) + 1.5;
    const g = new THREE.Group();
    for (const side of [-1, 1]) {
      T.world(s, side * w, terrainY(T, s, side * w), tmp);
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.8, 9, 0.8), mat(color, 0.25));
      post.position.set(tmp.x, tmp.y + 4.5, tmp.z);
      g.add(post);
    }
    T.world(s, 0, terrainY(T, s, 0) + 8.5, tmp);
    const tex = textTexture([text], '#' + new THREE.Color(color).getHexString(), '#ffffff', 1024, 128);
    const banner = new THREE.Mesh(new THREE.BoxGeometry(2 * w + 0.8, 2.2, 0.4), [mat(color), mat(color), mat(color), mat(color), new THREE.MeshBasicMaterial({ map: tex }), new THREE.MeshBasicMaterial({ map: tex })]);
    banner.position.set(tmp.x, tmp.y, tmp.z);
    banner.rotation.y = T.yawAt(s) + Math.PI;
    g.add(banner);
    group.add(g);
  };
  gate(18, 'SKI SNOWBOARD XTREME', theme.accent);
  gate(T.length, 'FINISH', 0x111111);
  // and a chequered line across the snow, so it can't be missed (even flying over the banner)
  {
    const cv = document.createElement('canvas');
    cv.width = 128;
    cv.height = 16;
    const g = cv.getContext('2d')!;
    for (let i = 0; i < 16; i++)
      for (let j = 0; j < 2; j++) {
        g.fillStyle = (i + j) % 2 ? '#111111' : '#ffffff';
        g.fillRect(i * 8, j * 8, 8, 8);
      }
    const tex = new THREE.CanvasTexture(cv);
    tex.wrapS = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    const w = T.wAt(T.length) + 1;
    tex.repeat.set(Math.round((2 * w) / 6), 1);
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    const NX = 24;
    for (let j = 0; j <= NX; j++) {
      const x = -w + (j / NX) * 2 * w;
      for (const [k, s] of [T.length - 1.2, T.length + 1.2].entries()) {
        T.world(s, x, T.groundY(s, x) + 0.06, tmp);
        pos.push(tmp.x, tmp.y, tmp.z);
        uv.push(j / NX, k);
      }
    }
    for (let j = 0; j < NX; j++) idx.push(j * 2, j * 2 + 2, j * 2 + 1, j * 2 + 1, j * 2 + 2, j * 2 + 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    group.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide })));
  }
  const sponsors = theme.sponsors ?? ['FROSTBYTE COLA', 'YETI ENERGY', 'POWDER HOUND', 'BIG AIR', 'NO BRAKES', 'SMASH IT', 'GNARCADE', 'XTREME!'];
  for (let s = 160, k = 0; s < T.length - 60; s += 170 + R() * 90, k++) {
    const side = k % 2 ? 1 : -1;
    const x = side * (T.wAt(s) + 5);
    T.world(s, x, terrainY(T, s, x), tmp);
    const tex = textTexture([sponsors[k % sponsors.length]], k % 2 ? '#' + new THREE.Color(theme.accent).getHexString() : '#111', '#fff', 512, 128);
    const b = new THREE.Mesh(new THREE.PlaneGeometry(10, 2.5), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
    b.position.set(tmp.x, tmp.y + 2.4, tmp.z);
    b.rotation.y = T.yawAt(s) + Math.PI - side * 0.5;
    group.add(b);
  }

  // ---------------------------------------------------------------- sky
  const skyGroup = new THREE.Group();
  // the gradient, haze along the horizon and a glow round the sun (render/atmosphere.ts)
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1800, 32, 16), skyMaterial(theme));
  sky.renderOrder = -10;
  skyGroup.add(sky);
  // sun or moon
  const sunDir = new THREE.Vector3(...theme.sunDir).normalize();
  // (brighter than white, as the sun is: after the tone curve it is a white-hot disc inside its glow)
  const sun = new THREE.Mesh(new THREE.CircleGeometry(70, 20), new THREE.MeshBasicMaterial({ color: new THREE.Color(theme.sun).multiplyScalar(theme.stars ? 1 : 5), fog: false, depthWrite: false }));
  sun.position.copy(sunDir).multiplyScalar(1500);
  sun.lookAt(0, 0, 0);
  skyGroup.add(sun);
  if (theme.decor === 'anime') {
    // an anime sunburst: soft rays fanning out behind the sun
    const cv = document.createElement('canvas');
    cv.width = cv.height = 512;
    const g = cv.getContext('2d')!;
    for (let i = 0; i < 24; i++) {
      const a0 = (i / 24) * Math.PI * 2;
      const gr = g.createRadialGradient(256, 256, 20, 256, 256, 256);
      gr.addColorStop(0, i % 2 ? 'rgba(255,255,255,0.55)' : 'rgba(255,214,236,0.45)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr;
      g.beginPath();
      g.moveTo(256, 256);
      g.arc(256, 256, 256, a0, a0 + Math.PI / 24);
      g.fill();
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const burst = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), new THREE.MeshBasicMaterial({ map: tex, transparent: true, fog: false, depthWrite: false }));
    burst.position.copy(sunDir).multiplyScalar(1550);
    burst.lookAt(0, 0, 0);
    burst.renderOrder = -9;
    skyGroup.add(burst);
    animated.push((t) => (burst.rotation.z = t * 0.05));
  }
  // the clouds are drawn by the sky itself (atmosphere.ts) and drift with time
  animated.push((t) => ((sky.material as THREE.ShaderMaterial).uniforms.uT.value = t));
  if (theme.stars) {
    const sp: number[] = [];
    for (let i = 0; i < 900; i++) {
      const v = new THREE.Vector3(R() - 0.5, R() * 0.9 + 0.05, R() - 0.5).normalize().multiplyScalar(1700);
      sp.push(v.x, v.y, v.z);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
    skyGroup.add(new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 2.2, sizeAttenuation: false, fog: false, depthWrite: false })));
  }
  if (theme.aurora) {
    const auroraMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      fog: false,
      uniforms: { t: { value: 0 }, c1: { value: new THREE.Color(theme.accent) }, c2: { value: new THREE.Color(theme.accent2) } },
      vertexShader: 'uniform float t; varying vec2 vU; void main(){ vU = uv; vec3 p = position; p.z += sin(p.x*0.004 + t*0.4)*120.0 + sin(p.x*0.011 - t*0.7)*40.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.0); }',
      fragmentShader: 'uniform float t; uniform vec3 c1; uniform vec3 c2; varying vec2 vU; void main(){ float band = pow(1.0-vU.y,2.0)*smoothstep(0.0,0.15,vU.y); float rip = 0.6+0.4*sin(vU.x*60.0+t*2.0); vec3 c = mix(c1,c2,vU.y+0.3*sin(vU.x*8.0+t*0.3)); gl_FragColor = vec4(c*band*rip*0.9, band*rip); }',
    });
    for (let i = 0; i < 3; i++) {
      const a = new THREE.Mesh(new THREE.PlaneGeometry(2600, 320, 80, 1), auroraMat);
      a.position.set((i - 1) * 300, 560 + i * 90, -700 + i * 400);
      a.rotation.y = i * 0.8;
      skyGroup.add(a);
    }
    animated.push((t) => (auroraMat.uniforms.t.value = t));
  }
  return { group, boxes, gems, gemPos, padTex, animated, sky, skyGroup, segments };
}

let pineGeo: THREE.BufferGeometry | null = null;
function spireGeometry(): THREE.BufferGeometry {
  const a = new THREE.ConeGeometry(1.6, 6, 5).translate(0, 3, 0);
  paint(a, 0x2a1a1c);
  const b = new THREE.ConeGeometry(0.9, 2.4, 5).translate(1.2, 1.2, 0.5);
  paint(b, 0x3a2224);
  const c = new THREE.ConeGeometry(0.5, 0.6, 5).translate(0, 6.1, 0);
  paint(c, 0xff5a1a);
  return merge([a, b, c]);
}
/** a knotted net: square-ish mesh of thin cord, a few cells per tile */
let netTex: THREE.CanvasTexture | null = null;
function netTexture(): THREE.CanvasTexture {
  if (netTex) return netTex;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const g = cv.getContext('2d')!;
  g.clearRect(0, 0, 128, 128);
  g.strokeStyle = '#ffffff';
  g.lineWidth = 3;
  const N = 6;
  // diagonal cords, as a net hangs
  for (let i = -N; i <= N * 2; i++) {
    const o = (i * 128) / N;
    g.beginPath();
    g.moveTo(o, 0);
    g.lineTo(o + 128, 128);
    g.moveTo(o, 128);
    g.lineTo(o + 128, 0);
    g.stroke();
  }
  // knots
  g.fillStyle = '#ffffff';
  for (let i = 0; i <= N * 2; i++) for (let j = 0; j <= N * 2; j++) if ((i + j) % 2 === 0) g.fillRect((i * 64) / N - 2.5, (j * 64) / N - 2.5, 5, 5);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.colorSpace = THREE.SRGBColorSpace;
  // (white cord, coloured by the material; the canvas is transparent between cords)
  netTex = t;
  return t;
}

function paint(g: THREE.BufferGeometry, color: number): void {
  C.set(color);
  const n = g.attributes.position.count;
  const cols = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const k = 0.9 + ((i * 7) % 5) * 0.04;
    cols[i * 3] = C.r * k;
    cols[i * 3 + 1] = C.g * k;
    cols[i * 3 + 2] = C.b * k;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
}
function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  for (const p0 of parts) {
    const p = p0.index ? p0.toNonIndexed() : p0;
    pos.push(...(p.attributes.position.array as Float32Array));
    col.push(...(p.attributes.color.array as Float32Array));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/** a soft cloud: a cluster of fuzzy blobs */
let cloudTex: THREE.Texture | null = null;
function cloudTexture(): THREE.Texture {
  if (cloudTex) return cloudTex;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const g = c.getContext('2d')!;
  const R = rng(5);
  for (let i = 0; i < 46; i++) {
    const x = 70 + R() * 372;
    const y = 90 + R() * 90 - Math.abs(x - 256) * 0.15;
    const r = 30 + R() * 70;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    const shade = 235 + Math.floor(R() * 20);
    gr.addColorStop(0, 'rgba(' + shade + ',' + shade + ',' + (shade + 5) + ',0.55)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 512, 256);
  }
  cloudTex = new THREE.CanvasTexture(c);
  cloudTex.colorSpace = THREE.SRGBColorSpace;
  return cloudTex;
}

/** a value that tiles seamlessly over an N x N texture: four shifted copies of the noise, blended across the tile */
function tiling(N: number, f: (x: number, y: number) => number): (x: number, y: number) => number {
  return (x, y) => {
    const u = x / N;
    const v = y / N;
    return f(x, y) * (1 - u) * (1 - v) + f(x - N, y) * u * (1 - v) + f(x, y - N) * (1 - u) * v + f(x - N, y - N) * u * v;
  };
}

/** the snow's own colour up close: fine grain, soft blotches, faint wind streaks (tiling, 512 px for about 7 m) */
let snowTex: THREE.Texture | null = null;
function snowTexture(): THREE.Texture {
  if (snowTex) return snowTex;
  const N = 512;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d')!;
  const img = g.createImageData(N, N);
  const grain = tiling(N, (x, y) => fbm(x * 0.09, y * 0.09, 3));
  const blot = tiling(N, (x, y) => fbm(x * 0.012 + 3, y * 0.012, 3));
  const streak = tiling(N, (x, y) => fbm(x * 0.06 + 9, y * 0.008, 3));
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const v = 0.94 + grain(x, y) * 0.035 + blot(x, y) * 0.04 + streak(x, y) * 0.03;
      const i = (y * N + x) * 4;
      // a touch bluer where it is darker, like real snow
      img.data[i] = Math.round(255 * Math.min(1, v - 0.015));
      img.data[i + 1] = Math.round(255 * Math.min(1, v - 0.004));
      img.data[i + 2] = Math.round(255 * Math.min(1, v + 0.02));
      img.data[i + 3] = 255;
    }
  g.putImageData(img, 0, 0);
  snowTex = new THREE.CanvasTexture(c);
  snowTex.wrapS = snowTex.wrapT = THREE.RepeatWrapping;
  snowTex.colorSpace = THREE.SRGBColorSpace;
  snowTex.anisotropy = 8;
  return snowTex;
}
/** the snow's bumps for the light: fine crystals, small wind ripples, soft lumps (tiling normal map) */
let snowNorm: THREE.Texture | null = null;
function snowNormal(): THREE.Texture {
  if (snowNorm) return snowNorm;
  const N = 512;
  const fine = tiling(N, (x, y) => fbm(x * 0.12, y * 0.12, 3));
  const ripple = tiling(N, (x, y) => fbm(x * 0.05 + 4, y * 0.011, 3));
  const lump = tiling(N, (x, y) => fbm(x * 0.015 - 2, y * 0.015 + 8, 3));
  const h = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) h[y * N + x] = fine(x, y) * 0.35 + ripple(x, y) * 0.9 + lump(x, y) * 2.2;
  const data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const dx = h[y * N + ((x + 1) % N)] - h[y * N + ((x + N - 1) % N)];
      const dy = h[((y + 1) % N) * N + x] - h[((y + N - 1) % N) * N + x];
      const nx = -dx * 2.2;
      const ny = -dy * 2.2;
      const l = Math.hypot(nx, ny, 1);
      const i = (y * N + x) * 4;
      data[i] = Math.round((nx / l * 0.5 + 0.5) * 255);
      data[i + 1] = Math.round((ny / l * 0.5 + 0.5) * 255);
      data[i + 2] = Math.round((1 / l * 0.5 + 0.5) * 255);
      data[i + 3] = 255;
    }
  snowNorm = new THREE.DataTexture(data, N, N);
  snowNorm.wrapS = snowNorm.wrapT = THREE.RepeatWrapping;
  snowNorm.generateMipmaps = true;
  snowNorm.minFilter = THREE.LinearMipmapLinearFilter;
  snowNorm.anisotropy = 8;
  snowNorm.needsUpdate = true;
  return snowNorm;
}

/**
 * The snow (or sand) surface: the textures above, plus, in the shader, the groomer's corduroy down the course (fine
 * ribs that fade out with distance before they can shimmer, and the seams between passes) and, on snow, the odd
 * crystal catching the light as you move.
 */
/** shared by every snow material: the sun's direction in view space (for the glints) and the sparkle setting */
export const SNOW_U = { uSunView: { value: new THREE.Vector3(0, 1, 0) }, uSparkleK: { value: 1 } };

function snowMaterial(sand: boolean): THREE.MeshStandardMaterial {
  // snow: photo-scanned bumps (CC0, ambientCG Snow010A) and roughness; sand keeps its own procedural grain
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: sand ? 0.97 : 1,
    roughnessMap: sand ? null : tex('snow_rough'),
    metalness: 0,
    map: sand ? sandTexture() : snowTexture(),
    normalMap: sand ? snowNormal() : tex('snow_normal'),
    normalScale: new THREE.Vector2(sand ? 0.45 : 0.75, sand ? 0.45 : 0.75),
  });
  // (fresh snow reflects about nine tenths of the light: kept just under white so its shading never burns out)
  if (!sand) m.color.setRGB(0.88, 0.9, 0.93);
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uSparkle = { value: sand ? 0 : 1 };
    sh.uniforms.uSunView = SNOW_U.uSunView;
    sh.uniforms.uSparkleK = SNOW_U.uSparkleK;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aTrack;\nattribute float aRock;\nvarying vec3 vTrack;\nvarying vec3 vWorldPos;\nvarying float vRockW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTrack = aTrack;\nvRockW = aRock;\nvWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    if (!sand)
      // the photo's bumps at two scales (so they never visibly repeat), softer on the groomed course
      sh.fragmentShader = sh.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        THREE.ShaderChunk.normal_fragment_maps.replace(
          'vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;',
          `vec3 mapN = texture2D( normalMap, vNormalMapUv * 2.6 ).xyz * 2.0 - 1.0;
          vec3 mapN2 = texture2D( normalMap, vNormalMapUv * 0.55 + vec2( 0.37, 0.71 ) ).xyz * 2.0 - 1.0;
          mapN = vec3( ( mapN.xy * 0.65 + mapN2.xy ) * mix( 1.0, 0.45, vTrack.z ), mapN.z );`,
        ) + '\n// normal maps done',
      );
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTrack;\nvarying vec3 vWorldPos;\nvarying float vRockW;\nuniform float uSparkle;\nuniform float uSparkleK;\nuniform vec3 uSunView;\nfloat snowHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          // corduroy: ribs every 9 cm along the course, faded out where they would be finer than a pixel
          float rib = vTrack.x / 0.09;
          float fw = fwidth(rib);
          float ribs = (0.5 + 0.5 * sin(rib * 6.2832)) * clamp(1.0 - fw * 1.6, 0.0, 1.0);
          // the seams between the groomer's passes (about 5 m wide)
          float sx = vTrack.x / 5.2;
          float seam = (1.0 - smoothstep(0.0, 0.06, abs(fract(sx + 0.5) - 0.5))) * clamp(1.0 - fwidth(sx) * 12.0, 0.0, 1.0);
          float g = vTrack.z;
          diffuseColor.rgb *= 1.0 - g * (0.11 * ribs + 0.06 * seam);
        }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        if (uSparkle * uSparkleK > 0.0) {
          // crystals glinting: a few tiny cells light up, and which ones changes with where you look from; they are
          // brightest where the snow tips the sun's light towards you
          vec3 vd = normalize(vViewPosition);
          vec2 cell = floor(vWorldPos.xz * 22.0);
          float h = snowHash(cell + floor(vd.xy * 14.0));
          float sunH = pow(max(dot(normal, normalize(uSunView - vd)), 0.0), 6.0);
          float glint = step(0.9955, h) * clamp(normal.z, 0.0, 1.0) * (0.25 + sunH * 2.6) * (1.0 - vRockW);
          float near = clamp(1.0 - length(vViewPosition) / 55.0, 0.0, 1.0);
          totalEmissiveRadiance += vec3(0.9, 0.95, 1.0) * glint * near * 1.8 * uSparkleK;
        }`,
      );
  };
  // cliffs and steep faces off the course: photo rock, projected from all sides
  if (!sand) rockify(m, 7, 'vRockW');
  return m;
}

/** a craggy mountain: a cone pushed about by ridged noise, snow on the top and on the gentler faces */
function peakGeometry(seed: number, theme: Theme): THREE.BufferGeometry {
  const R = rng(seed);
  const g = new THREE.ConeGeometry(1, 1, 28, 16);
  const p = g.attributes.position;
  const ph = [R() * 6, R() * 6, R() * 6];
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    if (y > 0.499) continue;
    const a = Math.atan2(z, x);
    const ridge = Math.abs(Math.sin(a * 3 + ph[0])) * 0.22 + Math.abs(Math.sin(a * 7 + ph[1] + y * 4)) * 0.1 + Math.sin(a * 13 + ph[2] + y * 9) * 0.04;
    const k = 0.78 + ridge;
    p.setXYZ(i, x * k, y + Math.sin(a * 5 + ph[1]) * 0.03 * (0.5 - y), z * k);
  }
  g.computeVertexNormals();
  const nrm = g.attributes.normal;
  const snowC = new THREE.Color(theme.snow);
  const rockC = new THREE.Color(theme.rock ?? (theme.decor === 'lava' ? 0x3a2228 : theme.decor === 'ice' ? 0x24315e : 0x4d5868));
  const air = new THREE.Color(theme.fog);
  const cols: number[] = [];
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    const flat = nrm.getY(i);
    const snowy = y > 0.15 || flat > 0.62 ? 1 : y > -0.15 && flat > 0.45 ? 0.6 : 0.08;
    C.copy(rockC).lerp(snowC, snowy).lerp(air, 0.45);
    cols.push(C.r, C.g, C.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  return g;
}

/**
 * The mountains all round: one continuous range in a ring well clear of the course, shaped by ridged noise (sharp
 * crests, deep gullies), rising higher than the top of the course and with its foot lower than the bottom, so there
 * is never a gap under it. Snow lies up high and on the gentler faces, rock shows on the steep ones, a dark band of
 * forest wraps the lower slopes on the snow courses, and it all fades into the haze with distance.
 */
function mountainRange(T: Track, theme: Theme, cx: number, cz: number, reach: number): THREE.Mesh {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < T.n; i += 2) {
    lo = Math.min(lo, T.py[i]);
    hi = Math.max(hi, T.py[i]);
  }
  const floor = lo - 400;
  const tall = hi - floor + 900;
  const r0 = reach + 950;
  const r1 = r0 + 3600;
  const lowQ = visuals.quality === 'low';
  const A = lowQ ? 480 : 960;
  const RN = lowQ ? 48 : 96;
  const seed = (T.course.seed % 97) * 3.1;
  const pos: number[] = [];
  const hgt: number[] = [];
  const far: number[] = [];
  for (let j = 0; j <= RN; j++) {
    // rings closer together near the front, where they are seen up close
    const f = j / RN;
    const r = r0 + (r1 - r0) * f * f;
    for (let i = 0; i <= A; i++) {
      const a = (i / A) * Math.PI * 2;
      const x = cx + Math.sin(a) * r;
      const z = cz + Math.cos(a) * r;
      // rising out of the valley, full height a little way in, settling lower at the very back
      const env = Math.min(1, f * 5) * (1 - Math.max(0, f - 0.75) * 1.6);
      // the ranges' bones (ridged: sharp crests, deep gullies), warped so they wander, then smaller ridges, buttresses
      // and gullies down their faces, as water and ice carve real mountains
      const wx = x + fbm(x * 0.0007 + 3, z * 0.0007, 3) * 500;
      const wz = z + fbm(x * 0.0007, z * 0.0007 - 5, 3) * 500;
      const crest = Math.pow(ridged(wx * 0.00034 + seed, wz * 0.00034 - seed, 7), 1.35);
      const bulk = 0.5 + 0.5 * fbm(x * 0.00016 - seed, z * 0.00016 + seed, 3);
      const gullies = Math.pow(ridged(wx * 0.0016 - seed, wz * 0.0016 + seed, 4), 2) * crest;
      const h = (crest * 0.6 + bulk * 0.42 + gullies * 0.07) * tall * 0.85 * env + fbm(x * 0.006, z * 0.006, 4) * 22 * env;
      pos.push(x, floor + h, z);
      hgt.push(h / tall);
      far.push(f);
    }
  }
  const idx: number[] = [];
  for (let j = 0; j < RN; j++)
    for (let i = 0; i < A; i++) {
      const a0 = j * (A + 1) + i;
      const b0 = a0 + 1;
      const c0 = a0 + A + 1;
      const d0 = c0 + 1;
      idx.push(a0, c0, b0, b0, c0, d0);
    }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const nrm = geo.attributes.normal;
  const snowC = new THREE.Color(theme.snow);
  const rockC = new THREE.Color(theme.rock ?? (theme.decor === 'lava' ? 0x3a2228 : theme.decor === 'ice' ? 0x2a3866 : 0x55504c));
  const forestC = new THREE.Color(theme.decor === 'pines' || theme.decor === 'anime' || theme.decor === 'food' ? 0x22352d : theme.decor === 'lava' ? 0x2b1d1d : 0x31405e);
  const air = new THREE.Color(theme.fog);
  const cols: number[] = [];
  for (let v = 0; v < hgt.length; v++) {
    const up = Math.abs(nrm.getY(v));
    const h = hgt[v];
    const n = fbm(pos[v * 3] * 0.003, pos[v * 3 + 2] * 0.003, 3);
    // snow: everywhere above the snow line that is not too steep; below it, only on the flattest ground
    const line = 0.32 + n * 0.08;
    const lie = Math.max(0, Math.min(1, (up - (0.7 - Math.min(0.25, (h - line) * 0.8))) / 0.08 + n * 0.5));
    const snowy = h > line ? lie : Math.max(0, lie * (h - 0.12) / 0.2);
    C.copy(rockC).multiplyScalar(0.85 + n * 0.25);
    // the forest band on the lower slopes
    if (h < 0.22) C.lerp(forestC, Math.min(1, (0.22 - h) / 0.12) * 0.85);
    C.lerp(snowC, Math.max(0, Math.min(1, snowy)));
    // further away, more of the haze between you and it
    C.lerp(air, 0.22 + far[v] * 0.5);
    cols.push(C.r, C.g, C.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  const mm = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, fog: false });
  // rock strata on the steep faces, seen from far away (big repeats)
  rockify(mm, 320, 'smoothstep(0.8, 0.45, normalize(vRockN).y) * 0.55');
  const m = new THREE.Mesh(geo, mm);
  m.frustumCulled = false;
  return m;
}

/**
 * The forest beside a pines course: spruces along the edges and up on the ridges between trails as before, and now a
 * real forest further out, thickening with distance from the course (fewer on Low). Three tree variants, each with a
 * light far-away version, and the near ones cast shadows.
 */
function forest(
  T: Track,
  R: () => number,
  instancedLOD: (near: THREE.BufferGeometry, far: THREE.BufferGeometry, m: THREE.Material, items: { s: number; m: THREE.Matrix4 }[], shadows: boolean) => void,
  theme: Theme,
): void {
  const dens = visuals.preset.scenery;
  // (its own random numbers for thinning, so the trees that stay are in the same places at every quality)
  const D = rng(T.course.seed * 3 + 11);
  const V = 3;
  const lists: { s: number; m: THREE.Matrix4 }[][] = [[], [], []];
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const put = (s: number, x: number, sc: number) => {
    T.world(s, x, terrainY(T, s, x), tmp);
    q.setFromEuler(e.set((R() - 0.5) * 0.06, R() * 6.28, (R() - 0.5) * 0.06));
    lists[Math.floor(R() * V)].push({ s, m: new THREE.Matrix4().compose(new THREE.Vector3(tmp.x, tmp.y - 0.25, tmp.z), q, new THREE.Vector3(sc, sc * (0.9 + R() * 0.25), sc)) });
  };
  // along the edges, as before
  for (let s = -40; s < T.length + 120; s += 3.2)
    for (const side of [-1, 1]) {
      if (R() < 0.35) continue;
      const off = 4 + Math.pow(R(), 1.6) * 52;
      const sc = 0.55 + R() * 0.9;
      if (D() > dens) continue;
      put(s, side * (T.wAt(s) + off), sc);
    }
  // up on the ridges between trails
  for (let s2 = 0; s2 < T.length; s2 += 4) {
    const { c, I } = T.ridge(s2);
    if (I < 4 || R() < 0.45) continue;
    const x = c + (R() - 0.5) * I * 0.9;
    const sc = 0.6 + R() * 0.7;
    if (D() > dens) continue;
    put(s2, x, sc);
  }
  // the forest proper, out past the edge trees, in loose clumps
  for (let s = -60; s < T.length + 160; s += 5.5)
    for (const side of [-1, 1]) {
      const clump = 0.5 + 0.5 * Math.sin(s * 0.021 + side * 1.7) * Math.sin(s * 0.0073 + 2.1);
      const n = Math.round(1 + clump * 3);
      for (let k = 0; k < n; k++) {
        if (D() > dens * 0.9) continue;
        const off = 30 + Math.pow(R(), 0.8) * 110;
        put(s + R() * 5.5, side * (T.wAt(s) + off), 0.7 + R() * 0.9);
      }
    }
  const snowy = theme.snowfall > 0 ? 1 : 0.5;
  const mat = treeMaterial();
  const shadows = visuals.preset.shadowMap > 0 && visuals.quality !== 'low';
  // (on Low, for phones, the near trees are a lighter build too)
  const nearD = visuals.quality === 'low' ? 0.55 : 1;
  for (let v = 0; v < V; v++) if (lists[v].length) instancedLOD(spruceGeometry(T.course.seed * 17 + v * 101, nearD, snowy), spruceGeometry(T.course.seed * 17 + v * 101, 0.35, snowy), mat, lists[v], shadows);
}
