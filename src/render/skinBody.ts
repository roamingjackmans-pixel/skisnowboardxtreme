// A rider's body as one continuous skin, not parts stuck together.
//
// The body and clothes are described as a smooth distance field (rounded limbs, a quilted puffer jacket, baggy
// trousers bunching over the boots, sleeve and knee creases, a neck gaiter over the chin, a hood), turned into one
// mesh (surface nets) and skinned to the rider's existing joints, so every pose, grab and Uber drives it as before.
// Joins melt into each other (shoulders, hips, elbows) the way cloth over a body does. Each vertex knows how loose
// its fabric is (a jacket hem, sleeve cuffs, trouser legs, the hood), and the shader lets loose fabric lag behind the
// body's movement and flap in the wind of riding.
import * as THREE from 'three';
import { J, REGIONS, meshSkin, type Region, type SkinData, type SkinJob } from './skinMesh';
import { cloudify } from './atmosphere';

export { J, REGIONS };

export interface BodyRig {
  k: number;
  ski: boolean;
  noHood: boolean;
  noPack: boolean;
  root: THREE.Object3D;
  /** the joints, in order; parts refer to them by index */
  joints: THREE.Object3D[];
}

// ---- the background workers: one body each, several at once (a race's riders build side by side)
let pool: Worker[] | null = null;
let next = 0;
let seq = 0;
const waiting = new Map<number, (d: SkinData) => void>();
function worker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (!pool) {
    const n = Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 4) - 1));
    pool = [];
    try {
      for (let i = 0; i < n; i++) {
        const w = new Worker(new URL('./skinWorker.ts', import.meta.url), { type: 'module' });
        w.onmessage = (e: MessageEvent<{ id: number; d: SkinData }>) => {
          waiting.get(e.data.id)?.(e.data.d);
          waiting.delete(e.data.id);
        };
        pool.push(w);
      }
    } catch {
      pool = [];
    }
  }
  if (!pool.length) return null;
  return pool[next++ % pool.length];
}
function meshAsync(job: SkinJob): Promise<SkinData> {
  const w = worker();
  if (!w) return Promise.resolve(meshSkin(job));
  return new Promise((res) => {
    const id = ++seq;
    waiting.set(id, res);
    w.postMessage({ id, job });
  });
}

/** finished surfaces, per build and outfit shape (riders of the same build share one) */
const geoCache = new Map<string, Promise<THREE.BufferGeometry>>();

/**
 * Start building the skin for this rig: the joints must be in their rest pose (as just built), and are read at once;
 * the surface is made in the background. When it is ready the skinned mesh is added under the rider's root and
 * returned. `mats` gives a material per region.
 */
export function buildSkin(rig: BodyRig, mats: Record<Region, THREE.Material>, cell: number, headScale: number): Promise<THREE.SkinnedMesh> {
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
  // each joint's rest frame inside the rider (so the rider can stand anywhere while it builds)
  const rootInv = root.matrixWorld.clone().invert();
  const rest = joints.map((j) => rootInv.clone().multiply(j.matrixWorld));
  joints.forEach((j, i) => j.rotation.copy(saved[i]));
  root.updateMatrixWorld(true);
  const inv = rest.map((m) => m.clone().invert());
  const key = `${k.toFixed(3)}:${ski}:${noHood}:${noPack}:${cell}:${headScale}`;
  let geo = geoCache.get(key);
  if (!geo) {
    const v = new THREE.Vector3();
    const job: SkinJob = {
      k,
      ski,
      noHood,
      noPack,
      headScale,
      cell,
      inv: inv.map((m) => Array.from(m.elements)),
      scale: rest.map((m) => v.setFromMatrixColumn(m, 0).length()),
      jointPos: rest.map((m) => [m.elements[12], m.elements[13], m.elements[14]] as [number, number, number]),
    };
    geo = meshAsync(job).then(toGeometry);
    geoCache.set(key, geo);
  }
  return geo.then((g) => {
    // one bone riding on each joint (so the joints' own animation drives the skin)
    const bones = joints.map((j) => {
      const b = new THREE.Bone();
      j.add(b);
      return b;
    });
    const skel = new THREE.Skeleton(bones, inv);
    const sm = new THREE.SkinnedMesh(g, REGIONS.map((r) => mats[r]));
    sm.frustumCulled = false;
    sm.castShadow = true;
    sm.receiveShadow = true;
    root.add(sm);
    // (the surface is in the rider's own frame, so it binds with no extra transform)
    sm.bind(skel, new THREE.Matrix4());
    return sm;
  });
}

function toGeometry(d: SkinData): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  for (const [s, c, m] of d.groups) geo.addGroup(s, c, m);
  geo.setIndex(new THREE.BufferAttribute(d.index, 1));
  geo.setAttribute('position', new THREE.BufferAttribute(d.pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(d.nrm, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(d.uv, 2));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(d.skinIndex, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(d.skinWeight, 4));
  geo.setAttribute('aLoose', new THREE.BufferAttribute(d.loose, 1));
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
  cloudify(m);
  return m;
}
