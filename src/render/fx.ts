// Snow that reacts, and the feel of speed: tracks carved into the snow behind each rider, soft powder thrown up by the
// board or skis, bursts of snow on landings and wipeouts, and wind streaks past the camera at speed. Drawing only.
import * as THREE from 'three';
import { visuals } from '../config/visuals';

const fogUniforms = () => THREE.UniformsUtils.clone(THREE.UniformsLib.fog);

// ------------------------------------------------------------------------------------------------- carved tracks
const TRAIL_N = 520;
const trailVert = /* glsl */ `
  attribute float aBirth;
  attribute float aDepth;
  attribute float aSide;
  uniform float uTime;
  uniform float uFade;
  varying float vA;
  varying float vSide;
  #include <fog_pars_vertex>
  void main() {
    float age = uTime - aBirth;
    vA = aDepth * clamp(1.0 - age / uFade, 0.0, 1.0);
    vSide = aSide;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;
const trailFrag = /* glsl */ `
  uniform vec3 uShade;
  uniform vec3 uLit;
  varying float vA;
  varying float vSide;
  #include <fog_pars_fragment>
  void main() {
    // a groove: its far wall in shade, its near wall catching the light, soft at both edges
    float e = 1.0 - pow(abs(vSide), 4.0);
    vec3 c = mix(uShade, uLit, smoothstep(-0.2, 0.9, vSide));
    gl_FragColor = vec4(c, vA * e);
    #include <fog_fragment>
  }`;

/** one strip of track (a board makes one, skis two), a line of points kept in order and compacted when full */
class Strip {
  mesh: THREE.Mesh;
  private pos = new Float32Array(TRAIL_N * 2 * 3);
  private birth = new Float32Array(TRAIL_N * 2);
  private depth = new Float32Array(TRAIL_N * 2);
  private n = 0;
  private geo = new THREE.BufferGeometry();
  lx = NaN;
  lz = NaN;
  constructor(mat: THREE.ShaderMaterial) {
    const side = new Float32Array(TRAIL_N * 2);
    for (let i = 0; i < TRAIL_N; i++) {
      side[i * 2] = -1;
      side[i * 2 + 1] = 1;
    }
    const idx: number[] = [];
    for (let i = 0; i < TRAIL_N - 1; i++) {
      const a = i * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aBirth', new THREE.BufferAttribute(this.birth, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aDepth', new THREE.BufferAttribute(this.depth, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aSide', new THREE.BufferAttribute(side, 1));
    this.geo.setIndex(idx);
    this.geo.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
  }
  /** add a cross-section: its two edges, when it was made and how deep */
  push(ax: number, ay: number, az: number, bx: number, by: number, bz: number, t: number, d: number): void {
    if (this.n >= TRAIL_N) {
      // full: keep the newer half
      const h = TRAIL_N >> 1;
      this.pos.copyWithin(0, h * 6, TRAIL_N * 6);
      this.birth.copyWithin(0, h * 2, TRAIL_N * 2);
      this.depth.copyWithin(0, h * 2, TRAIL_N * 2);
      this.n = TRAIL_N - h;
      this.dirtyAll = true;
    }
    const i = this.n++;
    this.pos.set([ax, ay, az, bx, by, bz], i * 6);
    this.birth[i * 2] = this.birth[i * 2 + 1] = t;
    this.depth[i * 2] = this.depth[i * 2 + 1] = d;
    this.lx = (ax + bx) / 2;
    this.lz = (az + bz) / 2;
    this.dirtyFrom = Math.min(this.dirtyFrom, i);
  }
  private dirtyFrom = Infinity;
  private dirtyAll = false;
  /** a break in the track (in the air): the last point again, invisible */
  lift(): void {
    if (this.n === 0 || !Number.isFinite(this.lx)) return;
    const i = this.n - 1;
    if (this.depth[i * 2] === 0) return;
    const p = this.pos.slice(i * 6, i * 6 + 6);
    this.push(p[0], p[1], p[2], p[3], p[4], p[5], this.birth[i * 2], 0);
    this.lx = NaN;
  }
  flush(): void {
    const a = this.geo.attributes;
    if (this.dirtyAll) {
      for (const k of ['position', 'aBirth', 'aDepth'] as const) {
        (a[k] as THREE.BufferAttribute).clearUpdateRanges();
        a[k].needsUpdate = true;
      }
    } else if (Number.isFinite(this.dirtyFrom)) {
      const f = this.dirtyFrom;
      const c = this.n - f;
      (a.position as THREE.BufferAttribute).addUpdateRange(f * 6, c * 6);
      (a.aBirth as THREE.BufferAttribute).addUpdateRange(f * 2, c * 2);
      (a.aDepth as THREE.BufferAttribute).addUpdateRange(f * 2, c * 2);
      a.position.needsUpdate = a.aBirth.needsUpdate = a.aDepth.needsUpdate = true;
    }
    this.dirtyAll = false;
    this.dirtyFrom = Infinity;
    this.geo.setDrawRange(0, Math.max(0, this.n - 1) * 6);
  }
  clear(): void {
    this.n = 0;
    this.lx = NaN;
    this.geo.setDrawRange(0, 0);
  }
  dispose(): void {
    this.geo.dispose();
  }
}

export class Trails {
  group = new THREE.Group();
  mat: THREE.ShaderMaterial;
  private strips: Strip[][] = [];
  constructor() {
    this.mat = new THREE.ShaderMaterial({
      vertexShader: trailVert,
      fragmentShader: trailFrag,
      transparent: true,
      depthWrite: false,
      fog: true,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      uniforms: { ...fogUniforms(), uTime: { value: 0 }, uFade: { value: 14 }, uShade: { value: new THREE.Color() }, uLit: { value: new THREE.Color() } },
    });
  }
  /** set up for a course: a strip (or two, for skis) per rider; colours from the snow */
  load(skis: boolean[], snowShade: number, snow: number): void {
    this.dispose();
    this.mat.uniforms.uShade.value.set(snowShade).multiplyScalar(0.72);
    this.mat.uniforms.uLit.value.set(snow).lerp(new THREE.Color(snowShade), 0.15);
    this.strips = skis.map((ski) => (ski ? [new Strip(this.mat), new Strip(this.mat)] : [new Strip(this.mat)]));
    for (const ss of this.strips) for (const s of ss) this.group.add(s.mesh);
  }
  /**
   * A rider's board/skis at world (x, y, z) heading along (fx, fz) (unit, flat); `on` while carving the snow.
   * `ground(dx, dz)` gives the snow's height at an offset from the rider, so the track lies on it.
   */
  add(i: number, t: number, on: boolean, x: number, z: number, fx: number, fz: number, ground: (x: number, z: number) => number, depth: number, width: number): void {
    const ss = this.strips[i];
    if (!ss) return;
    // across the direction of travel
    const rx = fz;
    const rz = -fx;
    for (let k = 0; k < ss.length; k++) {
      const s = ss[k];
      if (!on) {
        s.lift();
        continue;
      }
      const off = ss.length === 2 ? (k ? 0.13 : -0.13) : 0;
      const cx = x + rx * off;
      const cz = z + rz * off;
      if (Number.isFinite(s.lx) && (cx - s.lx) ** 2 + (cz - s.lz) ** 2 < 0.55 * 0.55) continue;
      const w = (ss.length === 2 ? width * 0.36 : width) / 2;
      const ax = cx - rx * w;
      const az = cz - rz * w;
      const bx = cx + rx * w;
      const bz = cz + rz * w;
      s.push(ax, ground(ax, az) + 0.03, az, bx, ground(bx, bz) + 0.03, bz, t, depth);
    }
  }
  update(t: number): void {
    this.mat.uniforms.uTime.value = t;
    this.mat.uniforms.uFade.value = visuals.trail.fade;
    for (const ss of this.strips) for (const s of ss) s.flush();
  }
  dispose(): void {
    for (const ss of this.strips)
      for (const s of ss) {
        s.mesh.removeFromParent();
        s.dispose();
      }
    this.strips = [];
  }
}

// ------------------------------------------------------------------------------------------------- powder puffs
const puffVert = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  uniform float uScale;
  varying float vAlpha;
  varying float vSeed;
  #include <fog_pars_vertex>
  void main() {
    vAlpha = aAlpha;
    vSeed = fract(position.x * 3.17 + position.z * 1.31);
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    // (a puff right at the lens would fill the screen: those close by fade out, and none grows past a size)
    vAlpha *= smoothstep(2.0, 9.0, -mvPosition.z);
    gl_PointSize = min(aSize * uScale / max(0.5, -mvPosition.z), 220.0);
    #include <fog_vertex>
  }`;
const puffFrag = /* glsl */ `
  uniform vec3 uLit;
  uniform vec3 uShade;
  varying float vAlpha;
  varying float vSeed;
  #include <fog_pars_fragment>
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float r = length(d) * 2.0;
    if (r > 1.0) discard;
    // a soft lumpy puff: lit on top, shaded underneath
    float lump = 0.85 + 0.15 * sin(atan(d.y, d.x) * 5.0 + vSeed * 20.0);
    float a = smoothstep(1.0, 0.25 * lump, r) * vAlpha;
    vec3 c = mix(uShade, uLit, clamp(0.55 - d.y * 1.4, 0.0, 1.0));
    gl_FragColor = vec4(c, a);
    #include <fog_fragment>
  }`;

/** soft snow puffs: each grows and thins as it drifts, slowed by the air */
export class Puffs {
  pts: THREE.Points;
  private pos: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private max: Float32Array;
  private size0: Float32Array;
  private grow: Float32Array;
  private sizeA: Float32Array;
  private alphaA: Float32Array;
  private a0: Float32Array;
  private next = 0;
  n: number;
  mat: THREE.ShaderMaterial;
  constructor(n: number) {
    this.n = n;
    this.pos = new Float32Array(n * 3).fill(-99999);
    this.vel = new Float32Array(n * 3);
    this.life = new Float32Array(n);
    this.max = new Float32Array(n).fill(1);
    this.size0 = new Float32Array(n);
    this.grow = new Float32Array(n);
    this.sizeA = new Float32Array(n);
    this.alphaA = new Float32Array(n);
    this.a0 = new Float32Array(n);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.sizeA, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphaA, 1).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({
      vertexShader: puffVert,
      fragmentShader: puffFrag,
      transparent: true,
      depthWrite: false,
      fog: true,
      uniforms: { ...fogUniforms(), uScale: { value: 600 }, uLit: { value: new THREE.Color(1, 1, 1) }, uShade: { value: new THREE.Color(0.7, 0.78, 0.9) } },
    });
    this.pts = new THREE.Points(g, this.mat);
    this.pts.frustumCulled = false;
  }
  /** colours for this course's snow and light */
  tint(snow: number, shade: number): void {
    this.mat.uniforms.uLit.value.set(snow);
    this.mat.uniforms.uShade.value.set(shade).lerp(new THREE.Color(snow), 0.25);
  }
  /** a puff at (x, y, z) moving (vx, vy, vz), living `life` s, `size` m across at birth growing by `grow` m a second */
  spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, grow: number, alpha = 0.85): void {
    // (within the quality preset's particle budget)
    if (Math.random() > visuals.preset.particles) return;
    const i = this.next;
    this.next = (this.next + 1) % this.n;
    this.pos[i * 3] = x;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx;
    this.vel[i * 3 + 1] = vy;
    this.vel[i * 3 + 2] = vz;
    this.life[i] = this.max[i] = life;
    this.size0[i] = size;
    this.grow[i] = grow;
    this.a0[i] = alpha;
  }
  update(dt: number, grav: number, height: number): void {
    this.mat.uniforms.uScale.value = height * 0.9;
    const drag = Math.exp(-dt * 2.2);
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      const k = i * 3;
      if (this.life[i] <= 0) {
        this.pos[k + 1] = -99999;
        this.alphaA[i] = 0;
        continue;
      }
      this.vel[k] *= drag;
      this.vel[k + 2] *= drag;
      this.vel[k + 1] = this.vel[k + 1] * drag - grav * dt;
      this.pos[k] += this.vel[k] * dt;
      this.pos[k + 1] += this.vel[k + 1] * dt;
      this.pos[k + 2] += this.vel[k + 2] * dt;
      const age = 1 - this.life[i] / this.max[i];
      this.sizeA[i] = this.size0[i] + this.grow[i] * age * this.max[i];
      this.alphaA[i] = this.a0[i] * Math.min(1, age * 8) * (1 - age) * (1 - age * 0.3);
    }
    const a = this.pts.geometry.attributes;
    a.position.needsUpdate = a.aSize.needsUpdate = a.aAlpha.needsUpdate = true;
  }
}

// ------------------------------------------------------------------------------------------------- wind streaks
/** thin bright lines rushing past the camera at speed, mostly round the edges of the view */
export class Streaks {
  lines: THREE.LineSegments;
  private p: Float32Array;
  private seeds: Float32Array;
  private n: number;
  private mat: THREE.LineBasicMaterial;
  constructor(n = 120) {
    this.n = n;
    this.p = new Float32Array(n * 6);
    this.seeds = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) this.reseed(i, Math.random() * 60);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.p, 3).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, fog: false });
    this.lines = new THREE.LineSegments(g, this.mat);
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 5;
  }
  private reseed(i: number, z: number): void {
    // a ring round the view axis, kept off the middle of the screen
    const a = Math.random() * Math.PI * 2;
    const r = 2.2 + Math.random() * 4.5;
    this.seeds[i * 3] = Math.cos(a) * r * 1.4;
    this.seeds[i * 3 + 1] = Math.sin(a) * r * 0.8;
    this.seeds[i * 3 + 2] = z;
  }
  /** in camera space: lines from far ahead flying back past the lens at `speed` */
  update(dt: number, camera: THREE.Camera, speed: number): void {
    const S = visuals.streaks;
    const k = Math.max(0, Math.min(1, (speed - S.from) / 14));
    this.mat.opacity = k * S.opacity;
    this.lines.visible = k > 0.01 && visuals.preset.streaks;
    if (!this.lines.visible) return;
    const count = Math.min(this.n, S.count);
    const len = 1.5 + speed * 0.12;
    for (let i = 0; i < this.n; i++) {
      const j = i * 6;
      if (i >= count) {
        this.p.fill(0, j, j + 6);
        continue;
      }
      let z = this.seeds[i * 3 + 2] - speed * 1.4 * dt;
      if (z < -2) {
        this.reseed(i, 40 + Math.random() * 20);
        z = this.seeds[i * 3 + 2];
      }
      this.seeds[i * 3 + 2] = z;
      const x = this.seeds[i * 3];
      const y = this.seeds[i * 3 + 1];
      // (camera space: -z is ahead)
      this.p[j] = x;
      this.p[j + 1] = y;
      this.p[j + 2] = -z;
      this.p[j + 3] = x;
      this.p[j + 4] = y;
      this.p[j + 5] = -(z + len);
    }
    this.lines.position.copy(camera.position);
    this.lines.quaternion.copy(camera.quaternion);
    this.lines.geometry.attributes.position.needsUpdate = true;
  }
}
