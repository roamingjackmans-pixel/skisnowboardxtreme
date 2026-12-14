// The one WebGL renderer: draws a Sim (riders, items, effects) with a chase camera, or the Locker showroom.
import * as THREE from 'three';
import { riderById } from '../data/riders';
import { AVALANCHE_SPRAY, GRAB_START, SHOVE_TIME, uberRate, type RState, type Sim } from '../game/sim';
import { LOCK, uberShow, type UberShow } from './uberPace';
import { sfx } from '../audio';
import { buildWorld, type WorldBits } from './world';
import { CLOTH, mat, RiderModel, setEnvMap } from './riderModel';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { avalancheLook, beastLook, boostColor, cometLook, mineLook, paradeLook, shieldColor, snowballLook, type Beast } from './cosmetics';
import { applyQuality, visuals, type Quality } from '../config/visuals';
import type { PostFX } from './post';
import { CLOUD, cloudify, installCloudShadows, installHeightFog, skyEnvironment, themeAtTime } from './atmosphere';
import type { Theme } from '../data/courses';
import { Puffs, Streaks, Trails } from './fx';
import { SNOW_U } from './world';

// valley haze in every material's fog (before any shader compiles)
installHeightFog();
installCloudShadows();

const tmp = { x: 0, y: 0, z: 0 };
const tmp2 = { x: 0, y: 0, z: 0 };
const VA = new THREE.Vector3();
const V = new THREE.Vector3();
const V2 = new THREE.Vector3();
const Q = new THREE.Quaternion();
const E = new THREE.Euler();
const S = new THREE.Vector3();
const M = new THREE.Matrix4();
const COL = { snow: new THREE.Color(), boost: new THREE.Color(), rocket: new THREE.Color(0xff7a1a), rail: new THREE.Color(0xffd24a), x: new THREE.Color(), white: new THREE.Color(0xffffff), glow: new THREE.Color() };

class Particles {
  pts: THREE.Points;
  pos: Float32Array;
  vel: Float32Array;
  life: Float32Array;
  col: Float32Array;
  n: number;
  next = 0;
  constructor(n: number, size: number, additive: boolean, opacity = 0.9) {
    this.n = n;
    this.pos = new Float32Array(n * 3).fill(-99999);
    this.vel = new Float32Array(n * 3);
    this.life = new Float32Array(n);
    this.col = new Float32Array(n * 3).fill(1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    this.pts = new THREE.Points(g, new THREE.PointsMaterial({ size, vertexColors: true, transparent: true, opacity, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, map: dotTex() }));
    this.pts.frustumCulled = false;
  }
  spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, c: THREE.Color): void {
    const i = this.next;
    this.next = (this.next + 1) % this.n;
    const k = i * 3;
    this.pos[k] = x;
    this.pos[k + 1] = y;
    this.pos[k + 2] = z;
    this.vel[k] = vx;
    this.vel[k + 1] = vy;
    this.vel[k + 2] = vz;
    this.col[k] = c.r;
    this.col[k + 1] = c.g;
    this.col[k + 2] = c.b;
    this.life[i] = life;
  }
  update(dt: number, grav: number): void {
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      const k = i * 3;
      if (this.life[i] <= 0) {
        this.pos[k + 1] = -99999;
        continue;
      }
      this.vel[k + 1] -= grav * dt;
      this.pos[k] += this.vel[k] * dt;
      this.pos[k + 1] += this.vel[k + 1] * dt;
      this.pos[k + 2] += this.vel[k + 2] * dt;
    }
    this.pts.geometry.attributes.position.needsUpdate = true;
    this.pts.geometry.attributes.color.needsUpdate = true;
  }
}
let dot: THREE.Texture | null = null;
function dotTex(): THREE.Texture {
  if (dot) return dot;
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.5, 'rgba(255,255,255,0.6)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 32, 32);
  dot = new THREE.CanvasTexture(c);
  return dot;
}

/** the small unevenness of real snow along the course (-1..1, smooth, a few metres across) */
function snowChatter(s: number): number {
  return Math.sin(s * 0.9) * 0.5 + Math.sin(s * 2.3 + 1.7) * 0.3 + Math.sin(s * 5.1 + 0.4) * 0.2;
}

let glowT: THREE.Texture | null = null;
/** a soft round glow, bright in the middle */
function glowTex(): THREE.Texture {
  if (glowT) return glowT;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,0.9)');
  gr.addColorStop(0.35, 'rgba(255,255,255,0.45)');
  gr.addColorStop(0.7, 'rgba(255,255,255,0.12)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  glowT = new THREE.CanvasTexture(c);
  return glowT;
}
let ringT: THREE.Texture | null = null;
/** a glowing ring, for the snow under a powered-up rider */
function ringTex(): THREE.Texture {
  if (ringT) return ringT;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(64, 64, 20, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,0)');
  gr.addColorStop(0.55, 'rgba(255,255,255,0.25)');
  gr.addColorStop(0.8, 'rgba(255,255,255,1)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  ringT = new THREE.CanvasTexture(c);
  return ringT;
}
/** the colour each running power glows (several at once take turns) */
const POWER_GLOW: [keyof RState, number][] = [
  ['moon', 0x8f5cff],
  ['magnet', 0xff3355],
  ['rocket', 0xff8a1a],
];

interface RiderView {
  model: RiderModel;
  shadow: THREE.Mesh;
  bubble: THREE.Mesh;
  /** a powered-up rider's aura, and the ring on the snow under them */
  aura: THREE.Sprite;
  ring: THREE.Mesh;
  /** how far through an Uber's animation the rider is drawn */
  uberShown: UberShow | null;
  tag: THREE.Sprite | null;
  key: string;
  /** how the board lies on the snow (eased): pitch and bank */
  ride: { pitch: number; bank: number; first: boolean; wasOn: boolean; wasCrash: boolean; lastVy: number };
}

export class View {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(70, 1, 0.3, 9000);
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  world: WorldBits | null = null;
  sim: Sim | null = null;
  /** the course's look as drawn (its theme at the chosen time of day) */
  theme: Theme | null = null;
  riders: RiderView[] = [];
  projMeshes = new Map<number, THREE.Object3D>();
  bigYetis = new Map<number, Beast>();
  spray = new Particles(700, 0.32, false);
  /** soft powder: carving spray, landing and wipeout bursts */
  puffs = new Puffs(1600);
  /** the tracks carved behind riders */
  trails = new Trails();
  /** wind streaks past the camera at speed */
  streaks = new Streaks(120);
  /** slow motion left (s) and how slow (drawing only: particles and animation; the race runs on) */
  private slowT = 0;
  private slowK = 1;
  sparks = new Particles(400, 0.45, true);
  /** the boost trail: faint, so the rider's legs still show through it */
  boostFx = new Particles(300, 0.36, true, 0.28);
  fall: THREE.Points | null = null;
  camS = 0;
  camX = 0;
  camY = 0;
  shake = 0;
  follow = 0;
  /** 0 = chase, 1 = wide attract-mode orbit */
  attract = false;
  showroom: THREE.Group | null = null;
  showModel: RiderModel | null = null;
  private showRiderDef: import('../data/riders').Rider | null = null;
  /** the Store: the rider on the turntable doing this Uber on repeat */
  showUber: { uber: import('../data/riders').Uber } | null = null;
  private su: { i: number; p: number; rest: number; lift: number; show: UberShow | null } = { i: 0, p: 0, rest: 0.4, lift: 0, show: null };
  /** dev: hold a grab / tweak / Uber on the Locker turntable (window.__sx.view.showPose = { grab: 3, tweak: true }) */
  showPose: { angle?: number; grab?: number; tweak?: boolean; uber?: import('../data/riders').Uber; uberT?: number; sw?: boolean; ground?: boolean; lean?: number; grind?: boolean; shove?: number; shoveDir?: number; env?: number; out?: number; grabIn?: number } | null = null;
  scale = 1;
  private frameTimes: number[] = [];
  private t = 0;
  /** the quality preset in use (config/visuals.ts) */
  get quality(): Quality {
    return visuals.quality;
  }
  /** the post-processing chain (Medium and High), loaded on demand */
  post: PostFX | null = null;
  /** how long the last frame took to draw (ms, CPU side), for the stats corner */
  drawMs = 0;
  private statsEl: HTMLDivElement | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', stencil: false });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // filmic light: soft highlights on the snow, rich colours in the shade
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = visuals.exposure;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // a soft studio to reflect, for metal only
    const pm = new THREE.PMREMGenerator(this.renderer);
    setEnvMap(pm.fromScene(new RoomEnvironment(), 0.04).texture);
    pm.dispose();
    this.sun = new THREE.DirectionalLight(0xffffff, 2.6);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x445566, 1.1);
    // real shadows, in a box that follows the camera's rider
    this.sun.castShadow = true;
    const sc = this.sun.shadow.camera;
    sc.near = 1;
    sc.far = 200;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    this.sun.shadow.radius = 2.5;
    this.scene.add(this.sun, this.hemi, this.sun.target);
    this.scene.add(this.spray.pts, this.sparks.pts, this.boostFx.pts, this.puffs.pts, this.trails.group, this.streaks.lines);
    this.setQuality(visuals.quality);
    window.addEventListener('resize', () => this.resize());
    // phones: the new size only settles a moment after turning
    window.addEventListener('orientationchange', () => setTimeout(() => this.resize(), 250));
    window.visualViewport?.addEventListener('resize', () => this.resize());
  }

  /** switch the quality preset: resolution, shadows, post-processing, particles (scenery density from the next course) */
  setQuality(q: Quality): void {
    applyQuality(q);
    const p = visuals.preset;
    const sh = this.sun.shadow;
    const shadows = p.shadowMap > 0;
    const changed = this.renderer.shadowMap.enabled !== shadows;
    this.renderer.shadowMap.enabled = shadows;
    this.sun.castShadow = shadows;
    if (shadows && sh.mapSize.x !== p.shadowMap) {
      sh.mapSize.set(p.shadowMap, p.shadowMap);
      sh.map?.dispose();
      sh.map = null;
    }
    const sc = sh.camera;
    sc.left = sc.bottom = -p.shadowBox;
    sc.right = sc.top = p.shadowBox;
    sc.updateProjectionMatrix();
    this.scale = 1;
    this.frameTimes.length = 0;
    this.resize();
    // every material's shaders know whether shadows are on
    if (changed)
      this.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(m)) m.forEach((x) => (x.needsUpdate = true));
        else if (m) m.needsUpdate = true;
      });
    this.syncPost();
  }

  /** load, rebuild or drop the post-processing chain to match the preset */
  private postWant = '';
  /** the sun's disc, far off along the sun's direction: what the light shafts stream from */
  private sunDisc = new THREE.Mesh(new THREE.SphereGeometry(55, 16, 8), new THREE.MeshBasicMaterial({ color: 0xfff2d8, transparent: true, depthWrite: false, fog: false, toneMapped: false }));
  private syncPost(): void {
    const p = visuals.preset;
    if (!p.post) {
      this.post?.dispose();
      this.post = null;
      this.postWant = '';
      return;
    }
    void import('./post').then(({ PostFX }) => {
      const key = PostFX.keyOf(visuals.preset);
      if (!visuals.preset.post || key === this.postWant) return;
      this.postWant = key;
      this.post?.dispose();
      // (the disc is not in the scene: the shafts' own pass draws it, and the sky already shows the sun)
      this.post = new PostFX(this.renderer, this.scene, this.camera, visuals.preset, this.sunDisc);
      this.post.setSize(window.innerWidth, window.innerHeight);
    });
  }

  resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setPixelRatio(Math.min(visuals.preset.maxPixelRatio, window.devicePixelRatio || 1) * this.scale);
    this.renderer.setSize(w, h, false);
    this.post?.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** the corner readout of frame time (visuals.stats) */
  private drawStats(frameMs: number): void {
    if (!visuals.stats) {
      if (this.statsEl) this.statsEl.style.display = 'none';
      return;
    }
    if (!this.statsEl) {
      const d = document.createElement('div');
      d.style.cssText = 'position:fixed;left:6px;bottom:6px;z-index:60;font:12px monospace;color:#fff;background:rgba(0,0,0,0.55);padding:3px 6px;border-radius:4px;pointer-events:none';
      document.body.appendChild(d);
      this.statsEl = d;
    }
    this.statsEl.style.display = '';
    const info = this.renderer.info.render;
    this.statsEl.textContent = `${visuals.quality} · frame ${frameMs.toFixed(1)} ms · draw ${this.drawMs.toFixed(1)} ms · x${this.scale.toFixed(2)} · ${info.calls} calls · ${Math.round(info.triangles / 1000)}k tris`;
  }

  /** drop the pixel ratio when frames run long; raise it again when there is room */
  adapt(frameMs: number): void {
    this.drawStats(frameMs);
    // (a one-off hitch, building a course or compiling shaders, says nothing about the steady frame rate)
    if (frameMs > 90) return;
    this.frameTimes.push(frameMs);
    if (this.frameTimes.length < 90) return;
    const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
    this.frameTimes.length = 0;
    const old = this.scale;
    if (avg > 21 && this.scale > 0.55) this.scale = Math.max(0.55, this.scale - 0.15);
    else if (avg < 14 && this.scale < 1) this.scale = Math.min(1, this.scale + 0.1);
    if (old !== this.scale) this.resize();
  }

  /** leave the Locker turntable (it must come out of the scene before a course goes in) */
  exitShowroom(): void {
    if (this.showroom) this.scene.remove(this.showroom);
    this.showroom = null;
    this.showModel?.dispose();
    this.showModel = null;
  }

  clear(): void {
    this.exitShowroom();
    this.trails.dispose();
    this.theme = null;
    if (this.world) {
      this.scene.remove(this.world.group, this.world.skyGroup);
      this.world.group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry && !(m.geometry as unknown as { shared?: boolean }).shared) m.geometry.dispose?.();
      });
    }
    for (const r of this.riders) {
      r.model.dispose();
      r.shadow.removeFromParent();
      r.bubble.removeFromParent();
      r.aura.removeFromParent();
      r.ring.removeFromParent();
      r.tag?.removeFromParent();
    }
    this.riders = [];
    for (const m of this.projMeshes.values()) m.removeFromParent();
    this.projMeshes.clear();
    for (const y of this.bigYetis.values()) y.g.removeFromParent();
    this.bigYetis.clear();
    if (this.fall) this.scene.remove(this.fall);
    this.fall = null;
    this.world = null;
    this.sim = null;
  }

  /** how long building the last course took (ms): the world, and the riders */
  loadMs = { world: 0, riders: 0 };
  private cloudsOn = false;
  load(sim: Sim, followIdx: number, names: boolean): void {
    const tl0 = performance.now();
    this.clear();
    this.sim = sim;
    this.follow = followIdx;
    // the course's look, at the time of day chosen in config/visuals.ts
    const th = (this.theme = themeAtTime(sim.course.theme));
    this.world = buildWorld(sim.track, th);
    this.scene.add(this.world.group, this.world.skyGroup);
    this.scene.fog = new THREE.Fog(th.fog, th.fogNear, th.fogFar);
    this.scene.background = new THREE.Color(th.fog);
    this.sun.color.set(th.sun);
    this.sun.position.set(...th.sunDir).multiplyScalar(100);
    this.hemi.color.set(th.ambient);
    // light bounced up off the snow: bright, a little blue (shaded snow stays luminous, not grey)
    this.hemi.groundColor.set(th.snowShade).lerp(COL.white, th.surface === 'sand' ? 0.2 : 0.45);
    // the sky's own light on everything (image-based lighting from this course's sky)
    this.scene.environment?.dispose();
    this.scene.environment = skyEnvironment(this.renderer, th);
    this.refreshLights();
    const tl1 = performance.now();
    this.loadMs.world = tl1 - tl0;
    for (const r of sim.riders) {
      const model = new RiderModel(r.rider, r.outfit, r.gear, r.looks);
      this.scene.add(model.root);
      const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.9, 12), new THREE.MeshBasicMaterial({ color: 0x000022, transparent: true, opacity: 0.25, depthWrite: false }));
      shadow.rotation.x = -Math.PI / 2;
      this.scene.add(shadow);
      const bubble = new THREE.Mesh(new THREE.SphereGeometry(1.3, 12, 8), new THREE.MeshBasicMaterial({ color: 0x7fe9ff, transparent: true, opacity: 0.28, depthWrite: false }));
      bubble.visible = false;
      this.scene.add(bubble);
      // plain (not additive) blending: an additive glow washes out to nothing against white snow
      const aura = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex(), transparent: true, depthWrite: false }));
      aura.visible = false;
      this.scene.add(aura);
      const ring = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: ringTex(), transparent: true, depthWrite: false }));
      ring.rotation.x = -Math.PI / 2;
      ring.visible = false;
      this.scene.add(ring);
      let tag: THREE.Sprite | null = null;
      if (names && r.idx !== followIdx) {
        tag = nameTag(r.name, r.human ? '#ffe14d' : '#ffffff');
        this.scene.add(tag);
      }
      this.riders.push({ model, shadow, bubble, aura, ring, uberShown: null, tag, key: `${r.riderId}:${r.outfit}:${r.gear}`, ride: { pitch: 0, bank: 0, first: true, wasOn: true, wasCrash: false, lastVy: 0 } });
    }
    this.loadMs.riders = performance.now() - tl1;
    // cloud shadows on everything lit by the sun (not at night, not where the sky has no clouds)
    this.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      if (!m) return;
      for (const x of Array.isArray(m) ? m : [m]) if ((x as THREE.MeshStandardMaterial).isMeshStandardMaterial || (x as THREE.MeshLambertMaterial).isMeshLambertMaterial) cloudify(x);
    });
    this.cloudsOn = !this.theme.stars;
    // falling snow (or embers) around the camera
    this.trails.load(sim.riders.map((r) => r.rider.discipline === 'ski'), th.snowShade, th.snow);
    this.puffs.tint(th.snow, th.snowShade);
    const n = Math.round((th.embers ? 500 : 1400 * th.snowfall) * Math.max(0.4, visuals.preset.particles));
    if (n > 0) {
      const p = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) p.set([(Math.random() - 0.5) * 80, Math.random() * 40, (Math.random() - 0.5) * 80], i * 3);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(p, 3));
      // snow, embers, blossom petals, blowing sand, or sprinkles
      const sprinkles = th.fall === 'sprinkles';
      if (sprinkles) {
        const pal = [0xff4f9a, 0x3ad1ff, 0xffe14d, 0x7a5cff, 0x5bd96b, 0xffffff].map((c) => new THREE.Color(c));
        const cols = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) pal[i % pal.length].toArray(cols, i * 3);
        g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
      }
      const fallC = th.embers ? 0xff7a1a : typeof th.fall === 'number' ? th.fall : 0xffffff;
      this.fall = new THREE.Points(g, new THREE.PointsMaterial({ color: sprinkles ? 0xffffff : fallC, vertexColors: sprinkles, size: th.embers ? 0.35 : th.fall !== undefined ? 0.32 : 0.25, transparent: true, opacity: 0.85, map: dotTex(), depthWrite: false, blending: th.embers ? THREE.AdditiveBlending : THREE.NormalBlending }));
      this.fall.frustumCulled = false;
      this.scene.add(this.fall);
    }
    const f = sim.riders[followIdx];
    if (f) {
      this.camS = f.s - 8;
      this.camX = f.x;
      this.camY = sim.track.groundY(this.camS, this.camX) + 3;
    }
  }

  /** light strengths and fog from config/visuals.ts (on loading a course, and live from the dev panel) */
  refreshLights(): void {
    this.sun.intensity = visuals.sun;
    this.hemi.intensity = visuals.hemi;
    this.scene.environmentIntensity = visuals.skyLight;
    const th = this.theme;
    const f = this.scene.fog;
    if (th && f instanceof THREE.Fog) {
      f.near = th.fogNear / visuals.fog;
      f.far = th.fogFar / visuals.fog;
    }
  }

  /**
   * A big moment (a huge landing, an Uber, a wipeout): a beat of slow motion in what is drawn, a punch of the lens and
   * a flash of the colour grade. The race itself never slows.
   */
  moment(big = 1): void {
    if (!visuals.slowmo.on) return;
    this.slowT = visuals.slowmo.time * big;
    this.impact = Math.min(1, 0.6 + 0.4 * big);
  }

  kick(amount: number): void {
    this.shake = Math.max(this.shake, amount);
  }

  /** the Frost Comet landing */
  boom(sim: Sim, s: number, x: number, y: number): void {
    sim.track.world(s, x, y, tmp);
    const c = new THREE.Color();
    for (let i = 0; i < 90; i++) this.sparks.spawn(tmp.x, tmp.y, tmp.z, (Math.random() - 0.5) * 30, Math.random() * 18, (Math.random() - 0.5) * 30, 0.9 + Math.random() * 0.6, c.setHSL(0.5 + Math.random() * 0.12, 1, 0.75));
    for (let i = 0; i < 60; i++) this.spray.spawn(tmp.x, tmp.y, tmp.z, (Math.random() - 0.5) * 20, 4 + Math.random() * 10, (Math.random() - 0.5) * 20, 1.2, COL.snow.set(sim.course.theme.snow));
    const me = sim.riders[this.follow];
    if (me && Math.abs(me.s - s) < 40) this.kick(1.2);
  }

  burst(r: RState, color: number, n: number): void {
    if (!this.sim) return;
    this.sim.track.world(r.s, r.x, r.y + 1, tmp);
    const c = new THREE.Color(color);
    for (let i = 0; i < n; i++) this.sparks.spawn(tmp.x, tmp.y, tmp.z, (Math.random() - 0.5) * 7, 2 + Math.random() * 5, (Math.random() - 0.5) * 7, 0.35 + Math.random() * 0.3, c);
  }

  render(dt: number): void {
    // slow motion slows only what is drawn: particles, swaying, the animation clock (never the race)
    if (this.slowT > 0) this.slowT -= dt;
    const want = this.slowT > 0 && visuals.slowmo.on ? visuals.slowmo.scale : 1;
    this.slowK += (want - this.slowK) * Math.min(1, dt * (want < this.slowK ? 30 : 8));
    this.impact = Math.max(0, this.impact - dt * 2.6);
    dt *= this.slowK;
    this.t += dt;
    SNOW_U.uSparkleK.value = visuals.sparkle;
    // the clouds' shadows drift downwind
    {
      const c = CLOUD.uCloud.value;
      c.x += dt * visuals.cloudDrift;
      c.y += dt * visuals.cloudDrift * 0.4;
      c.w = this.cloudsOn && this.sim && !this.showroom ? visuals.cloudShadow : 0;
    }
    // the wind on everyone's clothes: the speed of the rider the camera is on (a breeze in the Locker)
    CLOTH.uClothT.value = this.t;
    const fr0 = this.sim && !this.showroom ? this.sim.riders[this.follow] : null;
    CLOTH.uWind.value += ((fr0 ? Math.min(1, fr0.v / 38) : 0.15) - CLOTH.uWind.value) * Math.min(1, dt * 3);
    const sim = this.sim;
    if (this.showroom) {
      this.renderShowroom(dt);
      return;
    }
    if (!sim || !this.world) {
      this.draw(dt);
      return;
    }
    const T = sim.track;
    const th = this.theme ?? sim.course.theme;
    for (const f of this.world.animated) f(this.t);
    const snowC = COL.snow.set(th.snow);
    const boostC = COL.boost.set(th.accent2);
    const camP = this.camera.position;
    // who is nearest the camera's rider (the tracks go to the nearest few)
    {
      const me = sim.riders[this.follow];
      const d = sim.riders.map((o, i) => ({ i, d: me ? Math.abs(o.s - me.s) + Math.abs(o.x - me.x) : 0 }));
      d.sort((a, b) => a.d - b.d);
      this.ranks.length = 0;
      d.forEach((e, k) => (this.ranks[e.i] = k));
    }
    // riders
    sim.riders.forEach((r, i) => {
      const rv = this.riders[i];
      if (!rv) return;
      const m = rv.model;
      // online, a proxy is drawn where it was on this screen, easing over to where its owner says it is
      const S = r.s + (r.vis?.s ?? 0);
      const X = r.x + (r.vis?.x ?? 0);
      const Y = r.y + (r.vis?.y ?? 0);
      T.world(S, X, Y, tmp);
      m.root.position.set(tmp.x, tmp.y, tmp.z);
      // riders far away are lost in the fog anyway; one right in front of the lens hides the player
      const d2 = camP.distanceToSquared(m.root.position);
      const show = i === this.follow || this.attract || (d2 > 16 && d2 < 260 * 260);
      m.root.visible = show;
      rv.shadow.visible = show && d2 > 26 * 26;
      m.castShadows(d2 < 30 * 30);
      rv.aura.visible = rv.ring.visible = false;
      if (!show) return;
      // a rider on a Yeti Rampage is drawn as a giant running yeti
      if (r.rampage > 0) {
        m.root.visible = false;
        rv.shadow.visible = false;
        let y = this.bigYetis.get(i);
        if (!y) {
          y = beastLook(r.looks?.powers?.rampage);
          this.scene.add(y.g);
          this.bigYetis.set(i, y);
        }
        y.g.visible = true;
        y.g.position.copy(m.root.position);
        y.g.rotation.set(0, T.yawAt(S) + Math.sin(this.t * 10) * 0.08, 0);
        const run = this.t * 11;
        y.armL.rotation.x = Math.sin(run) * 1.1 - 0.4;
        y.armR.rotation.x = -Math.sin(run) * 1.1 - 0.4;
        y.legL.rotation.x = -Math.sin(run) * 0.8;
        y.legR.rotation.x = Math.sin(run) * 0.8;
        y.body.position.y = 3.2 + Math.abs(Math.sin(run)) * 0.35;
        for (let j = 0; j < 4; j++) {
          T.world(S - 1.5, X + (Math.random() - 0.5) * 4, Y + 0.2, tmp);
          this.spray.spawn(tmp.x, tmp.y, tmp.z, (Math.random() - 0.5) * 9, 3 + Math.random() * 5, (Math.random() - 0.5) * 9, 0.7, snowC);
        }
        return;
      }
      const by = this.bigYetis.get(i);
      if (by) by.g.visible = false;
      const yaw = T.yawAt(S) - r.head;
      // On the snow the board lies on the snow as it is right there: pitched to its slope (up a ramp, over a roller)
      // and tilted to its slope across (a berm, the bank of a turn), easing so it rolls rather than snaps. The rider's
      // legs and upper body take the rest (RiderModel.dynamics).
      const onSnow = r.grounded && r.grind < 0 && r.crash <= 0;
      const rd = rv.ride;
      let vAcc = 0;
      let pitchT: number;
      let bankT = 0;
      if (onSnow) {
        const g0 = T.groundY(S, X);
        const ga = T.groundY(S + 1.1, X);
        const gb = T.groundY(S - 1.1, X);
        const grade = Math.atan(T.gradeAt(S));
        pitchT = grade + Math.max(-0.5, Math.min(0.5, Math.atan((gb - ga) / 2.2) - grade));
        bankT = -Math.atan((T.groundY(S, X + 0.6) - T.groundY(S, X - 0.6)) / 1.2);
        // how hard the snow pushes up into the legs here: speed squared over the curve of the ground, plus the small
        // unevenness of real snow at speed
        vAcc = r.v * r.v * ((ga - 2 * g0 + gb) / (1.1 * 1.1)) + snowChatter(S) * Math.min(1, r.v / 25) * 9;
      } else pitchT = r.grind >= 0 ? Math.atan(T.gradeAt(S)) : Math.atan(T.gradeAt(S)) * 0.5 - Math.max(-0.4, Math.min(0.4, r.vy * 0.02));
      if (rd.first) {
        rd.pitch = pitchT;
        rd.first = false;
      }
      rd.pitch += (pitchT - rd.pitch) * Math.min(1, dt * (onSnow ? 14 : 8));
      rd.bank += (bankT - rd.bank) * Math.min(1, dt * 9);
      m.root.rotation.set(rd.pitch, yaw, rd.bank, 'YXZ');
      // how hard they are turning: the carve's lean at this speed, in g (drawing only)
      const latG = Math.max(-1.3, Math.min(1.3, (onSnow ? r.lean * r.v * r.v : 0) / 260));
      // the Uber as it is done: held for as long as it is held, winding down a moment after it is let go
      const cur = r.uber >= 0 ? r.rider.ubers[r.uber] : null;
      const last = rv.uberShown ? r.rider.ubers[rv.uberShown.slot] : null;
      const ut = cur ?? last;
      const was = rv.uberShown;
      rv.uberShown = uberShow(was, r.uber, cur ? r.uberT / cur.time : 0, ut ? uberRate(r.stats) / ut.time : 0, !r.grounded && r.grind < 0, dt, r.crash > 0);
      const shown = rv.uberShown;
      // the board or skis click back onto the feet: a flash of sparkle there (and a clack for your own rider)
      if (was && shown && r.uber < 0 && was.out >= LOCK && shown.out < LOCK) {
        T.world(S, X, Y + 0.1, tmp);
        for (let j = 0; j < 22; j++) {
          const a = (j / 22) * Math.PI * 2;
          this.sparks.spawn(tmp.x, tmp.y, tmp.z, Math.cos(a) * 4, 1 + Math.random() * 2, Math.sin(a) * 4, 0.35, COL.white);
        }
        if (i === this.follow) sfx.clipIn();
      }
      const uber = shown ? r.rider.ubers[shown.slot] : null;
      m.pose(
        {
          grounded: r.grounded,
          crouch: r.charge,
          chSpin: r.chSpin,
          chFlip: r.chFlip,
          lean: r.lean,
          speed: r.v,
          tuck: r.grounded && r.v > 20 && Math.abs(r.lean) < 0.2 && !r.boosting && r.charge < 0.05,
          spin: r.spin,
          flip: r.flip,
          twist: r.twist,
          spinning: r.spinV !== 0,
          flipping: r.flipV !== 0,
          grab: r.grab,
          grabIn: r.grabHold / GRAB_START,
          tweak: r.tweak,
          uber,
          uberT: uber && shown ? shown.t * uber.time : 0,
          uberEnv: shown?.env,
          uberOut: shown?.out,
          tumble: r.tumble,
          crashing: r.crash > 0,
          grinding: r.grind >= 0,
          shove: r.shoveT > 0 ? 1 - r.shoveT / SHOVE_TIME : 0,
          shoveDir: r.shoveDir,
          boosting: r.boosting || r.rocket > 0,
          t: this.t,
          swYaw: (r.sw ? Math.PI : 0) + r.pivot,
          bank: rd.bank,
          vAcc,
          latG,
        },
        dt,
      );
      // spinout: the whole rider whirls
      if (r.spinout > 0) m.root.rotation.y += r.spinout * 9;
      const gy = T.groundY(S, X);
      T.world(S, X, gy + 0.05, tmp);
      rv.shadow.position.set(tmp.x, tmp.y, tmp.z);
      const hgt = Math.max(0, Y - gy);
      rv.shadow.scale.setScalar(Math.max(0.3, 1 - hgt * 0.06));
      (rv.shadow.material as THREE.MeshBasicMaterial).opacity = Math.max(0.05, 0.3 - hgt * 0.02);
      rv.bubble.visible = r.shield > 0;
      if (rv.bubble.visible) (rv.bubble.material as THREE.MeshBasicMaterial).color.setHex(shieldColor(r.looks?.powers?.shield));
      if (rv.bubble.visible) rv.bubble.position.set(m.root.position.x, m.root.position.y + 0.9, m.root.position.z);
      // a power running (Moon Boots, a magnet, a rocket): the rider glows its colour, with a ring on the snow below,
      // fading out over its last second
      let glowLeft = 0;
      let glowC = -1;
      // (counted without building a list: this runs for every rider every frame)
      let nOn = 0;
      for (const [k] of POWER_GLOW) if ((r[k] as number) > 0) nOn++;
      if (nOn && r.crash <= 0) {
        let pick = Math.floor(this.t * 1.5) % nOn;
        for (const [k, c] of POWER_GLOW)
          if ((r[k] as number) > 0 && pick-- === 0) {
            glowLeft = Math.min(1, r[k] as number);
            glowC = c;
            break;
          }
      }
      if (glowC >= 0) {
        const pulse = 0.8 + Math.sin(this.t * 7 + i) * 0.2;
        // in the air it stays soft, so the trick still shows through it
        const a = glowLeft * (r.grounded || r.grind >= 0 ? 0.85 : 0.55) * pulse;
        const am = rv.aura.material as THREE.SpriteMaterial;
        am.color.setHex(glowC);
        am.opacity = a;
        // just behind the rider as the camera sees them: a halo around them, never a tint over them
        rv.aura.position.set(m.root.position.x, m.root.position.y + 0.95, m.root.position.z);
        VA.subVectors(rv.aura.position, camP).setY(0).normalize();
        rv.aura.position.addScaledVector(VA, 0.7);
        rv.aura.scale.setScalar(3.4 + pulse * 0.6);
        rv.aura.visible = true;
        const rm = rv.ring.material as THREE.MeshBasicMaterial;
        rm.color.setHex(glowC);
        rm.opacity = glowLeft * Math.max(0.25, 1 - hgt * 0.12);
        rv.ring.position.set(rv.shadow.position.x, rv.shadow.position.y + 0.03, rv.shadow.position.z);
        rv.ring.rotation.set(-Math.PI / 2, 0, this.t * 1.5);
        rv.ring.scale.setScalar(2.6 + Math.sin(this.t * 5 + i) * 0.25);
        rv.ring.visible = true;
        // and a few sparkles of it
        if (Math.random() < 0.35) {
          T.world(S, X + (Math.random() - 0.5) * 1.2, Y + 0.3 + Math.random() * 1.4, tmp);
          this.sparks.spawn(tmp.x, tmp.y, tmp.z, (Math.random() - 0.5) * 1.5, 0.5 + Math.random() * 1.5, (Math.random() - 0.5) * 1.5, 0.5, COL.glow.setHex(glowC));
        }
      }
      if (rv.tag) {
        rv.tag.position.set(m.root.position.x, m.root.position.y + 2.4, m.root.position.z);
        rv.tag.visible = this.camera.position.distanceToSquared(m.root.position) > 64;
      }
      this.snowFx(i, r, rv, S, X, gy, yaw, onSnow, dt, d2);
      // (nothing trails behind a rider in the air: it would hide the trick from the camera)
      if (r.grind >= 0 && Math.random() < 0.8) {
        T.world(S, X, Y, tmp);
        this.sparks.spawn(tmp.x, tmp.y, tmp.z, (Math.random() - 0.5) * 6, Math.random() * 4, (Math.random() - 0.5) * 6, 0.35, COL.rail);
      }
      if ((r.boosting || r.rocket > 0 || r.xtreme) && (r.grounded || r.grind >= 0)) {
        const c = boostColor(r.looks?.powers?.boost, this.t + i, COL.x) ?? (r.rocket > 0 ? COL.rocket : r.xtreme ? COL.x.setHSL((this.t * 0.6 + i * 0.1) % 1, 1, 0.6) : boostC);
        for (let j = 0; j < (r.boosting || r.rocket > 0 ? 2 : 1); j++) {
          // (low and a little behind: it trails off the board or skis rather than covering the rider)
          T.world(S - 1.1, X + (Math.random() - 0.5) * 0.5, Y + 0.15 + Math.random() * 0.45, tmp);
          this.boostFx.spawn(tmp.x, tmp.y, tmp.z, (Math.random() - 0.5) * 2, Math.random() * 1.5, (Math.random() - 0.5) * 2, 0.45, c);
        }
      }
    });
    // only draw the scenery near the rider (the fog hides the rest anyway)
    const fs0 = sim.riders[this.follow]?.s ?? this.camS;
    for (const sg of this.world.segments) {
      const on = sg.s1 > fs0 - 350 && sg.s0 < fs0 + 1150;
      // trees: the detailed ones close by, the light ones further off
      const near = sg.s1 > fs0 - 120 && sg.s0 < fs0 + 420;
      for (const o of sg.objs) o.visible = on && (o.userData.lod === undefined || (o.userData.lod === 'near') === near);
    }
    // item boxes spin and vanish while taken
    const gems = this.world.gems;
    if (gems) {
      for (const b of this.world.boxes) {
        const p = this.world.gemPos[b.i];
        const up = sim.boxTaken[b.bi][b.k] <= sim.t;
        // a taken gem shrinks away and grows back
        const left = sim.boxTaken[b.bi][b.k] - sim.t;
        const sc = up ? 1 : Math.max(0, 1 - left / 0.3) * 0;
        Q.setFromEuler(E.set(0, this.t * 1.6 + b.k, 0.3));
        S.setScalar(sc + Math.sin(this.t * 4 + b.i) * 0.06 * (up ? 1 : 0));
        V.set(p.x, p.y + Math.sin(this.t * 2.5 + b.i) * 0.25, p.z);
        M.compose(V, Q, S);
        gems.setMatrixAt(b.i, M);
      }
      gems.instanceMatrix.needsUpdate = true;
    }
    this.drawProjectiles(sim);
    this.spray.update(dt, 9);
    this.puffs.update(dt, 3.2, this.renderer.domElement.height);
    this.trails.update(this.t);
    this.boostFx.update(dt, 4);
    this.sparks.update(dt, 4);
    this.updateCamera(dt / this.slowK);
    const fr1 = sim.riders[this.follow];
    this.streaks.update(dt / this.slowK, this.camera, fr1 && !this.attract ? fr1.v : 0);
    if (this.fall) this.fall.visible = visuals.snowfall;
    if (this.fall && this.fall.visible) {
      const p = this.fall.geometry.attributes.position as THREE.BufferAttribute;
      const a = p.array as Float32Array;
      const cp = this.camera.position;
      const emb = th.embers ? -1 : 1;
      for (let i = 0; i < p.count; i++) {
        const k = i * 3;
        a[k + 1] -= dt * (emb > 0 ? 3 : -2.5);
        a[k] += Math.sin(this.t + i) * dt * 0.8;
        if (a[k + 1] < cp.y - 15 || a[k + 1] > cp.y + 30) {
          a[k] = cp.x + (Math.random() - 0.5) * 80;
          a[k + 1] = emb > 0 ? cp.y + 25 : cp.y - 12;
          a[k + 2] = cp.z + (Math.random() - 0.5) * 80;
        }
        if (Math.abs(a[k] - cp.x) > 45) a[k] = cp.x + (Math.random() - 0.5) * 80;
        if (Math.abs(a[k + 2] - cp.z) > 45) a[k + 2] = cp.z + (Math.random() - 0.5) * 80;
      }
      p.needsUpdate = true;
    }
    this.world.skyGroup.position.copy(this.camera.position);
    // the sun (and its shadow box) follows the rider the camera is on
    const fr = sim.riders[this.follow];
    if (fr) T.world(fr.s + 6, fr.x, fr.y, tmp);
    else T.world(this.camS, this.camX, this.camY, tmp);
    this.placeSun(tmp.x, tmp.y, tmp.z, th.sunDir);
    this.draw(dt);
  }

  /**
   * The sun and its shadow box over a point. The box moves in whole shadow-map texels (in the light's own frame), so
   * the shadow edges stay still as the rider moves instead of crawling.
   */
  private placeSun(x: number, y: number, z: number, dir: [number, number, number]): void {
    const p = visuals.preset;
    const d = V.set(...dir).normalize();
    if (p.shadowMap > 0) {
      const texel = (2 * p.shadowBox) / p.shadowMap;
      // the light's frame, as its shadow camera sees it (looking from d towards the target, y up)
      Q.setFromRotationMatrix(M.lookAt(d, V2.set(0, 0, 0), this.sun.shadow.camera.up));
      S.set(x, y, z).applyQuaternion(Q.invert());
      Q.invert();
      S.x = Math.round(S.x / texel) * texel;
      S.y = Math.round(S.y / texel) * texel;
      S.applyQuaternion(Q);
      x = S.x;
      y = S.y;
      z = S.z;
      d.set(...dir).normalize();
    }
    this.sun.target.position.set(x, y, z);
    this.sun.position.set(x, y, z).addScaledVector(d, 90);
  }

  /** the frame itself: through the post-processing chain when it is on, else straight to the screen */
  private draw(dt: number): void {
    const t0 = performance.now();
    this.renderer.toneMappingExposure = visuals.exposure;
    if (this.post) {
      const r = this.sim && !this.showroom ? this.sim.riders[this.follow] : null;
      // the shafts come from the sun's place in the sky (none at night, none in the Locker)
      const th = this.theme;
      const shafts = !!th && !!this.sim && !this.showroom && !th.stars;
      this.sunDisc.visible = shafts;
      if (shafts) {
        this.sunDisc.position.copy(this.camera.position).addScaledVector(V.set(...th.sunDir).normalize(), 1400);
        (this.sunDisc.material as THREE.MeshBasicMaterial).color.set(th.sun).multiplyScalar(6);
      }
      this.post.setShafts(shafts);
      this.post.draw(dt, r && !this.attract ? r.v : 0, this.impact);
    } else this.renderer.render(this.scene, this.camera);
    this.drawMs = performance.now() - t0;
  }

  /** 0-1: the flash of a big landing or a wipeout (drawn by the post-processing chain) */
  impact = 0;

  /**
   * What a rider does to the snow: carves a track into it, throws powder off the edges (more the faster and the harder
   * the turn), and bursts it up on landing and in a wipeout.
   */
  private snowFx(i: number, r: RState, rv: RiderView, S: number, X: number, gy: number, yaw: number, onSnow: boolean, dt: number, d2: number): void {
    const T = this.sim!.track;
    const rd = rv.ride;
    const yc = T.yawAt(S);
    const fs = Math.sin(yc);
    const fc = Math.cos(yc);
    // the snow's height at a world point near the rider (from the ground formula, through the course's own frame)
    const ground = (wx: number, wz: number) => {
      const dx = wx - tmp2.x;
      const dz = wz - tmp2.z;
      return T.groundY(S + dx * fs + dz * fc, X - dx * fc + dz * fs);
    };
    T.world(S, X, gy, tmp2);
    const near = d2 < 140 * 140;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    if (visuals.preset.trails && i < 64) {
      // the nearest riders only (by the preset's count), always the camera's own
      const keep = i === this.follow || (near && this.trailRank(i) < visuals.preset.trailRiders);
      const depth = Math.min(1, visuals.trail.depth * (0.55 + Math.abs(r.lean) * 0.7 + Math.min(1, r.v / 30) * 0.2));
      this.trails.add(i, this.t, onSnow && keep, tmp2.x, tmp2.z, fx, fz, ground, depth, visuals.trail.width);
    }
    if (!near) {
      rd.wasOn = onSnow || r.grind >= 0 || r.crash > 0;
      rd.wasCrash = r.crash > 0;
      return;
    }
    const k60 = Math.min(3, dt * 60);
    const out = -Math.sign(r.lean || 1);
    // across the course, to the outside of the turn
    const ox = -fc * out;
    const oz = fs * out;
    if (onSnow && r.v > 7) {
      const rate = (r.v / 30) * (0.35 + Math.abs(r.lean) * 2.4) * visuals.spray * k60;
      let n = Math.floor(rate) + (Math.random() < rate % 1 ? 1 : 0);
      while (n-- > 0) {
        const back = 0.2 + Math.random() * 0.5;
        const ex = tmp2.x - fx * back + ox * 0.25;
        const ez = tmp2.z - fz * back + oz * 0.25;
        const kick = 1.5 + Math.abs(r.lean) * 6 + Math.random() * 2;
        // (thrown out sideways off the edge and soon falling, not carried along round the rider)
        this.puffs.spawn(ex, gy + 0.12, ez, fx * r.v * 0.22 + ox * kick + (Math.random() - 0.5) * 1.5, 1 + Math.random() * 2.5 + Math.abs(r.lean) * 2, fz * r.v * 0.22 + oz * kick + (Math.random() - 0.5) * 1.5, 0.35 + Math.random() * 0.35, 0.2, 0.8 + Math.random() * 0.6, 0.45);
      }
    }
    // landing: a ring of snow thrown out, bigger the harder they came down
    if (onSnow && !rd.wasOn && r.grind < 0) {
      const hard = Math.min(1, Math.abs(rd.lastVy) / 18);
      const n = Math.round((10 + hard * 34) * visuals.landPuff);
      for (let j = 0; j < n; j++) {
        const a = Math.random() * Math.PI * 2;
        const sp = 2 + Math.random() * (3 + hard * 6);
        this.puffs.spawn(tmp2.x + Math.cos(a) * 0.4, gy + 0.15, tmp2.z + Math.sin(a) * 0.4, fx * r.v * 0.6 + Math.cos(a) * sp, 1 + Math.random() * (2 + hard * 3), fz * r.v * 0.6 + Math.sin(a) * sp, 0.6 + Math.random() * 0.6, 0.35, 1.8 + hard * 1.6, 0.8);
      }
    }
    // a wipeout: a cloud of snow, and more as they tumble
    if (r.crash > 0) {
      const first = !rd.wasCrash;
      const n = first ? Math.round(55 * visuals.landPuff) : Math.random() < 0.6 * k60 ? 2 : 0;
      for (let j = 0; j < n; j++) {
        const a = Math.random() * Math.PI * 2;
        const sp = first ? 2 + Math.random() * 7 : 1 + Math.random() * 2;
        this.puffs.spawn(tmp2.x + (Math.random() - 0.5), gy + 0.2 + Math.random() * 0.6, tmp2.z + (Math.random() - 0.5), fx * r.v * 0.4 + Math.cos(a) * sp, 1 + Math.random() * 4, fz * r.v * 0.4 + Math.sin(a) * sp, 0.8 + Math.random() * 0.8, 0.45, 2.2, 0.85);
      }
    }
    if (!onSnow && r.grind < 0) rd.lastVy = r.vy;
    rd.wasOn = onSnow || r.grind >= 0 || r.crash > 0;
    rd.wasCrash = r.crash > 0;
  }

  /** how many riders are closer to the camera's rider than this one (for the tracks budget), refreshed each frame */
  private ranks: number[] = [];
  private trailRank(i: number): number {
    return this.ranks[i] ?? 99;
  }

  private drawProjectiles(sim: Sim): void {
    const T = sim.track;
    const live = new Set<number>();
    for (const p of sim.projs) {
      live.add(p.id);
      let m = this.projMeshes.get(p.id);
      if (!m) {
        // the shooter's power looks decide what it looks like
        const pw = sim.riders[p.owner]?.looks?.powers ?? {};
        if (p.kind === 'snowball') m = snowballLook(pw.snowball);
        else if (p.kind === 'mine') m = mineLook(pw.mine);
        else if (p.kind === 'avalanche') m = avalancheLook(pw.avalanche);
        else if (p.kind === 'comet') m = cometLook(pw.comet);
        else if (p.kind === 'penguin') m = paradeLook(pw.penguins) ?? penguinModel();
        else if (p.kind === 'decoy') {
          const g = new THREE.OctahedronGeometry(0.95, 0);
          g.scale(1, 1.25, 1);
          m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: 0xff3fa0, flatShading: true, transparent: true, opacity: 0.92 }));
        } else {
          // the yeti that jumps the leader: the same rounded yeti as the rampage, life-size
          const b = beastLook();
          b.g.scale.setScalar(0.55);
          m = b.g;
        }
        this.scene.add(m);
        this.projMeshes.set(p.id, m);
      }
      T.world(p.s, p.x, p.y, tmp);
      m.position.set(tmp.x, tmp.y, tmp.z);
      if (p.kind === 'avalanche') {
        m.scale.setScalar(p.r);
        m.rotation.x += 0.15;
        if (Math.random() < 0.7) this.spray.spawn(tmp.x, tmp.y - p.r, tmp.z, (Math.random() - 0.5) * 8, 4 + Math.random() * 4, (Math.random() - 0.5) * 8, 0.8, COL.white);
        // a wave of snow thrown out to both sides, as wide as it knocks riders down
        for (let j = 0; j < 4; j++) {
          const side = j % 2 ? 1 : -1;
          const out = p.r * 0.7 + Math.random() * (p.r * 0.3 + AVALANCHE_SPRAY);
          const sx = p.x + side * out;
          T.world(p.s + (Math.random() - 0.4) * p.r, sx, T.groundY(p.s, sx) + 0.2 + Math.random() * 1.2, tmp);
          // fly outward across the hill (the course's sideways direction at this point)
          const yaw = T.yawAt(p.s);
          const k = side * (3 + Math.random() * 5);
          this.spray.spawn(tmp.x, tmp.y, tmp.z, -Math.cos(yaw) * k + (Math.random() - 0.5) * 2, 3 + Math.random() * 6, Math.sin(yaw) * k + (Math.random() - 0.5) * 2, 0.6 + Math.random() * 0.4, COL.white);
        }
      } else if (p.kind === 'yeti') {
        // leaps in from the side
        const k = Math.max(0, Math.min(1, 1 - p.ttl / 1.6));
        const side = T.wAt(p.s) + 6;
        T.world(p.s + 3, p.x + (1 - k) * side * (p.x > 0 ? -1 : 1), p.y + Math.sin(k * Math.PI) * 6, tmp);
        m.position.set(tmp.x, tmp.y, tmp.z);
        m.rotation.y = T.yawAt(p.s) + Math.PI;
      } else if (p.kind === 'comet') {
        for (let j = 0; j < 4; j++) this.sparks.spawn(tmp.x + (Math.random() - 0.5) * 2, tmp.y + (Math.random() - 0.5) * 2, tmp.z + (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 3, 0.7, COL.x.setHSL(0.52 + Math.random() * 0.1, 1, 0.7));
      } else if (p.kind === 'penguin') {
        m.rotation.y = T.yawAt(p.s) + (p.vx > 0 ? -Math.PI / 2 : Math.PI / 2);
        m.rotation.z = Math.sin(this.t * 9 + p.id) * 0.18;
      } else if (p.kind === 'decoy') {
        m.rotation.y = this.t * 1.6;
        (m as THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>).material.color.setHSL((this.t * 0.4) % 1, 1, 0.55);
      } else if (p.kind === 'snowball') m.rotation.x += 0.3;
      else m.rotation.y = T.yawAt(p.s);
    }
    for (const [id, m] of this.projMeshes) {
      if (!live.has(id)) {
        m.removeFromParent();
        this.projMeshes.delete(id);
      }
    }
  }

  private updateCamera(dt: number): void {
    const sim = this.sim!;
    const T = sim.track;
    const r = sim.riders[this.follow];
    if (!r) return;
    const cam = this.camera;
    if (this.attract) {
      // orbit slowly around the lead rider
      const a = this.t * 0.25;
      T.world(r.s, r.x, r.y, tmp);
      V.set(tmp.x, tmp.y + 1, tmp.z);
      cam.position.set(V.x + Math.sin(a) * 11, V.y + 4 + Math.sin(this.t * 0.4) * 2, V.z + Math.cos(a) * 11);
      cam.lookAt(V);
      cam.fov = 60;
      cam.updateProjectionMatrix();
      return;
    }
    const k = Math.min(1, dt * 6);
    const back = 5.6 + Math.min(3, r.v * 0.06);
    const targetS = r.s - back;
    // a jump of the rider far along the course (back to the top in a showoff): cut, don't sweep
    if (Math.abs(targetS - this.camS) > 60) {
      this.camS = targetS;
      this.camX = r.x;
      this.camY = T.groundY(targetS, r.x) + 2.5;
    }
    this.camS += (targetS - this.camS) * Math.min(1, dt * 10);
    // straight behind the rider (so the camera never ends up inside a ridge between two trails)
    this.camX += (r.x - this.camX) * Math.min(1, dt * 8);
    const gy = T.groundY(this.camS, this.camX);
    const wantY = Math.max(gy + 2.3, r.y + 2.1 - (r.grounded ? 0 : Math.min(2, (r.y - T.groundY(r.s, r.x)) * 0.3)));
    this.camY += (wantY - this.camY) * Math.min(1, dt * (r.grounded ? 8 : 4));
    T.world(this.camS, this.camX, this.camY, tmp);
    cam.position.set(tmp.x, tmp.y, tmp.z);
    // shake: smooth (layered waves, not random jumps), a knock that settles, plus a faint rumble at speed on the snow
    {
      const SH = visuals.shake;
      const rumble = r.grounded && r.grind < 0 ? SH.speed * Math.max(0, Math.min(1, (r.v - 15) / 30)) : 0;
      const a = (this.shake * 0.55 + rumble) * SH.amount;
      if (a > 0) {
        const t = this.t / Math.max(0.05, this.slowK);
        cam.position.x += (Math.sin(t * 37.1) * 0.5 + Math.sin(t * 23.3 + 1.3) * 0.35 + Math.sin(t * 61.7) * 0.15) * a;
        cam.position.y += (Math.sin(t * 41.9 + 0.7) * 0.5 + Math.sin(t * 19.1 + 2.1) * 0.35 + Math.sin(t * 57.3) * 0.15) * a;
      }
      this.shake = Math.max(0, this.shake - dt * SH.decay);
    }
    T.world(r.s + 7, r.x, r.y + 0.6, tmp);
    V2.set(tmp.x, tmp.y, tmp.z);
    cam.lookAt(V2);
    // the lens widens with speed (and a little more boosting); a big moment punches in
    const CF = visuals.camera;
    const sp = Math.max(0, Math.min(1, (r.v - CF.fovFrom) / Math.max(1, CF.fovFull - CF.fovFrom)));
    const fov = CF.baseFov + (CF.maxFov - CF.baseFov) * sp + (r.boosting || r.rocket > 0 ? CF.boostFov : 0) - this.impact * 7;
    cam.fov += (fov - cam.fov) * Math.min(1, dt * (this.impact > 0.05 ? 9 : CF.fovSmooth));
    cam.updateProjectionMatrix();
  }

  // ------------------------------------------------------------------ the Locker / rider select turntable


  showObject(obj: THREE.Object3D | null, scale = 1): void {
    if (this.showExtra) this.showExtra.removeFromParent();
    this.showExtra = obj;
    if (!obj || !this.showroom) return;
    obj.scale.multiplyScalar(scale);
    this.showroom.add(obj);
    if (this.showModel) this.showModel.root.visible = false;
  }
  showExtra: THREE.Object3D | null = null;

  showRider(riderId: string, outfit: number, gear: string, looks?: import('../data/cosmetics').Looks, accent = 0xff3b6b): void {
    if (!this.showroom) {
      this.clear();
      this.attract = false;
      const g = new THREE.Group();
      const floor = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.4, 0.3, 24), mat(0xf2f6ff));
      floor.position.y = -0.15;
      g.add(floor);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(2.3, 0.06, 6, 40), mat(accent, 0.8));
      ring.rotation.x = Math.PI / 2;
      g.add(ring);
      for (let i = 0; i < 16; i++) {
        const b = new THREE.Mesh(new THREE.BoxGeometry(0.6, 8 + Math.random() * 14, 0.6), mat(i % 2 ? 0x1a2a5a : 0x2a1a5a));
        const a = (i / 16) * Math.PI * 2;
        b.position.set(Math.sin(a) * 14, 0, Math.cos(a) * 14);
        g.add(b);
      }
      this.scene.add(g);
      this.scene.fog = new THREE.Fog(0x0b1030, 10, 40);
      this.scene.background = new THREE.Color(0x0b1030);
      this.hemi.color.set(0xbfd4ff);
      this.hemi.groundColor.set(0x334);
      this.sun.color.set(0xffffff);
      this.sun.position.set(3, 6, 5);
      this.sun.target.position.set(0, 0, 0);
      this.showroom = g;
    }
    if (this.showModel) this.showModel.dispose();
    if (this.showExtra) this.showExtra.removeFromParent();
    this.showExtra = null;
    const r = riderById(riderId);
    this.showModel = new RiderModel(r, outfit, gear, looks);
    this.showroom.add(this.showModel.root);
    this.showRiderDef = r;
    this.showUber = null;
    this.su = { i: 0, p: 0, rest: 0.4, lift: 0, show: null };
  }

  /** the Store's Uber trick preview: hop up off the stand, do the Uber, wind down, land, rest, again */
  private showUberStep(m: RiderModel, dt: number): void {
    const u = this.showUber!.uber;
    const rider = this.showRiderDef!;
    const st = this.su;
    let air = true;
    const rate = uberRate(rider.stats) / u.time;
    if (st.rest > 0) {
      // standing on the stand between goes (the hop up takes the last moment of it)
      st.rest -= dt;
      air = st.rest < 0.25;
      if (st.rest <= 0) st.p = 0;
    } else {
      const doing = st.p < 1;
      if (doing) st.p += rate * dt;
      const was = st.show;
      st.show = uberShow(was, doing ? 0 : -1, st.p, rate, true, dt);
      if (was && !st.show) {
        st.rest = 0.9;
        air = false;
      }
    }
    st.lift += ((air ? 1.1 : 0) - st.lift) * Math.min(1, dt * 7);
    const sh = st.show;
    m.pose({ grounded: !air, crouch: 0, lean: 0, speed: 12, tuck: false, spin: 0, flip: 0, grab: 0, uber: sh ? u : null, uberT: sh ? sh.t * u.time : 0, uberEnv: sh?.env, uberOut: sh?.out, tumble: 0, crashing: false, grinding: false, boosting: false, t: this.t }, dt);
    m.root.position.y = 0.14 + st.lift;
  }

  private renderShowroom(dt: number): void {
    const m = this.showModel;
    const cam = this.camera;
    const wide = innerWidth / innerHeight > 1.2;
    cam.position.set(wide ? -1.5 : 0, 1.3, 5.6);
    cam.lookAt(wide ? -1.5 : 0, wide ? 0.35 : 0.1, 0);
    cam.fov = 50;
    cam.updateProjectionMatrix();
    if (this.showExtra) this.showExtra.rotation.y = this.t * 0.6;
    if (m && this.showUber) {
      // (the camera stands back and looks up a little, to fit the rider in the air and the gear flying round them)
      cam.position.set(wide ? -1.8 : 0, 1.9, 7.2);
      cam.lookAt(wide ? -1.8 : 0, 1.2, 0);
      m.root.rotation.y = this.t * 0.6;
      this.showUberStep(m, dt);
      } else if (m) {
      m.root.rotation.y = this.showPose?.angle ?? this.t * 0.6;
      const tr = Math.sin(this.t * 0.8);
      const P = this.showPose;
      m.pose({ grounded: !P || !!P.ground || !!P.grind, crouch: 0, lean: P?.lean ?? (P ? 0 : Math.sin(this.t * 1.3) * 0.4), swYaw: P?.sw ? Math.PI : 0, shove: P?.shove, shoveDir: P?.shoveDir, speed: 12, tuck: false, spin: 0, flip: 0, grab: P?.grab ?? 0, tweak: P?.tweak ?? false, uber: P?.uber ?? null, uberT: P?.uberT ?? 0, uberEnv: P?.env, uberOut: P?.out, grabIn: P?.grabIn, tumble: 0, crashing: false, grinding: !!P?.grind, boosting: false, t: this.t }, dt);
      void tr;
      // boots on the stand, so the board or skis sit on top of it rather than inside it
      m.root.position.y = 0.14;
    }
    this.draw(dt);
  }
}

function nameTag(text: string, color: string): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const g = c.getContext('2d')!;
  g.font = 'italic 900 34px "Arial Black", Impact, sans-serif';
  g.textAlign = 'center';
  g.lineWidth = 6;
  g.strokeStyle = 'rgba(0,0,0,0.75)';
  g.strokeText(text.slice(0, 14), 128, 44);
  g.fillStyle = color;
  g.fillText(text.slice(0, 14), 128, 44);
  const t = new THREE.CanvasTexture(c);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true }));
  s.scale.set(1.5, 0.375, 1);
  return s;
}

function yetiModel(): THREE.Group {
  const g = new THREE.Group();
  const fur = 0xeef4ff;
  const body = new THREE.Mesh(new THREE.IcosahedronGeometry(1.4, 0), mat(fur));
  body.scale.set(1, 1.3, 0.9);
  body.position.y = 1.8;
  const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.7, 0), mat(fur));
  head.position.y = 3.5;
  const face = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.5, 0.2), mat(0x6a8fb5));
  face.position.set(0, 3.4, 0.6);
  const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.05), mat(0xff2020, 1));
  eyeL.position.set(-0.2, 3.5, 0.72);
  const eyeR = eyeL.clone();
  eyeR.position.x = 0.2;
  const armL = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.8, 0.5), mat(fur));
  armL.position.set(-1.5, 2.6, 0.3);
  armL.rotation.z = -2.4;
  const armR = armL.clone();
  armR.position.x = 1.5;
  armR.rotation.z = 2.4;
  g.add(body, head, face, eyeL, eyeR, armL, armR);
  return g;
}

/** a penguin: black back, white front, orange beak and feet */
function penguinModel(): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.32, 0.45, 4, 10), new THREE.MeshStandardMaterial({ color: 0x1b1d26, roughness: 0.6 }));
  body.position.y = 0.6;
  const belly = new THREE.Mesh(new THREE.SphereGeometry(0.27, 14, 10), new THREE.MeshStandardMaterial({ color: 0xf6f8ff, roughness: 0.7 }));
  belly.scale.set(1, 1.45, 0.6);
  belly.position.set(0, 0.55, 0.15);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 14, 10), new THREE.MeshStandardMaterial({ color: 0x1b1d26, roughness: 0.6 }));
  head.position.y = 1.12;
  const beak = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.2, 8), new THREE.MeshStandardMaterial({ color: 0xff9a1f }));
  beak.rotation.x = Math.PI / 2;
  beak.position.set(0, 1.1, 0.27);
  const eyeL = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  eyeL.position.set(-0.09, 1.18, 0.2);
  const eyeR = eyeL.clone();
  eyeR.position.x = 0.09;
  const feet = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.06, 0.22), new THREE.MeshStandardMaterial({ color: 0xff9a1f }));
  feet.position.set(0, 0.03, 0.08);
  for (const x of [-0.33, 0.33]) {
    const fl = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.4, 0.18), new THREE.MeshStandardMaterial({ color: 0x1b1d26 }));
    fl.position.set(x, 0.65, 0);
    fl.rotation.z = x > 0 ? -0.4 : 0.4;
    g.add(fl);
  }
  g.add(body, belly, head, beak, eyeL, eyeR, feet);
  g.scale.setScalar(1.3);
  return g;
}

/** the Yeti Rampage: a giant shaggy yeti, about 7 m tall, built to run */
function bigYeti(): { g: THREE.Group; body: THREE.Group; armL: THREE.Group; armR: THREE.Group; legL: THREE.Group; legR: THREE.Group } {
  const fur = new THREE.MeshStandardMaterial({ color: 0xeef3fb, roughness: 0.95, flatShading: true });
  const skin = new THREE.MeshStandardMaterial({ color: 0x5d7a99, roughness: 0.7 });
  const g = new THREE.Group();
  const body = new THREE.Group();
  body.position.y = 3.2;
  g.add(body);
  const torso = new THREE.Mesh(new THREE.IcosahedronGeometry(1.7, 1), fur);
  torso.scale.set(1.15, 1.25, 0.95);
  body.add(torso);
  const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.95, 1), fur);
  head.position.set(0, 2.2, 0.35);
  body.add(head);
  const face = new THREE.Mesh(new THREE.SphereGeometry(0.62, 16, 12), skin);
  face.scale.set(1, 0.85, 0.55);
  face.position.set(0, 2.1, 1.0);
  body.add(face);
  const mouth = new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 8), new THREE.MeshBasicMaterial({ color: 0x2a0d14 }));
  mouth.scale.set(1.1, 0.75, 0.4);
  mouth.position.set(0, 1.85, 1.28);
  body.add(mouth);
  for (const x of [-0.24, 0.24]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffe24a }));
    eye.position.set(x, 2.35, 1.2);
    body.add(eye);
  }
  const limb = (x: number, y: number, len: number, r: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, y, 0);
    const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 4, 10), fur);
    m.position.y = -len / 2 - r * 0.4;
    pivot.add(m);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(r * 1.15, 10, 8), skin);
    hand.position.y = -len - r;
    pivot.add(hand);
    return pivot;
  };
  const armL = limb(-1.85, 1.1, 2.3, 0.45);
  const armR = limb(1.85, 1.1, 2.3, 0.45);
  body.add(armL, armR);
  const legL = limb(-0.8, 1.6, 1.4, 0.55);
  const legR = limb(0.8, 1.6, 1.4, 0.55);
  g.add(legL, legR);
  g.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) o.castShadow = true;
  });
  return { g, body, armL, armR, legL, legR };
}
