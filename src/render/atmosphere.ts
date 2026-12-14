// The air: haze that thickens in the valleys below you, the time of day on the snow courses, and the sky's own light
// (an environment map made from each course's sky, so the snow picks up its blues, pinks or purples).
import * as THREE from 'three';
import type { Theme } from '../data/courses';
import { visuals } from '../config/visuals';

let fogPatched = false;
/**
 * Height haze, in three's fog chunks (so every material gets it): the fog thickens for what lies below the camera and
 * thins for what is above it, so the valley ahead sinks into haze while the peaks overhead stay crisp. The strength is
 * baked in when shaders compile (visuals.heightFog at start-up).
 */
export function installHeightFog(): void {
  if (fogPatched) return;
  fogPatched = true;
  const C = THREE.ShaderChunk;
  const a = (visuals.heightFog * 0.0024).toFixed(5);
  if (!C.fog_vertex.includes('vFogDepth = - mvPosition.z;') || !C.fog_fragment.includes('smoothstep( fogNear, fogFar, vFogDepth )')) return;
  C.fog_pars_vertex = C.fog_pars_vertex.replace('varying float vFogDepth;', 'varying float vFogDepth;\n\tvarying float vFogRise;');
  // height above the camera: the view-space offset turned back into the world (the view matrix is a rotation)
  C.fog_vertex = C.fog_vertex.replace('vFogDepth = - mvPosition.z;', 'vFogDepth = - mvPosition.z;\n\tvFogRise = ( transpose( mat3( viewMatrix ) ) * mvPosition.xyz ).y;');
  C.fog_pars_fragment = C.fog_pars_fragment.replace('varying float vFogDepth;', 'varying float vFogDepth;\n\tvarying float vFogRise;');
  C.fog_fragment = C.fog_fragment.replace(
    'smoothstep( fogNear, fogFar, vFogDepth )',
    `smoothstep( fogNear, fogFar, vFogDepth * clamp( exp( - vFogRise * ${a} ), 0.45, 1.9 ) )`,
  );
}

/**
 * Cloud shadows: soft patches of shade drifting across the snow, the trees and the riders as clouds pass in front of
 * the sun. Patched into three's sun-light code for every lit material; a material takes part once it has CLOUD's
 * uniform (cloudify), and without it the sun is unchanged. xy: how far the clouds have drifted (m), z: 1 / their size,
 * w: how dark their shade is (0 = none).
 */
export const CLOUD = { uCloud: { value: new THREE.Vector4(0, 0, 1 / 90, 0) } };
let cloudPatched = false;
export function installCloudShadows(): void {
  if (cloudPatched) return;
  cloudPatched = true;
  const C = THREE.ShaderChunk;
  const lightInfo = 'light.color = directionalLight.color;\n\t\tlight.direction = directionalLight.direction;';
  if (!C.lights_pars_begin.includes(lightInfo) || !C.project_vertex.includes('gl_Position = projectionMatrix * mvPosition;')) return;
  C.common += '\nvarying vec2 vCloudW;\n';
  // where on the ground this point is (the view-space offset turned back into the world)
  C.project_vertex = C.project_vertex.replace('gl_Position = projectionMatrix * mvPosition;', 'gl_Position = projectionMatrix * mvPosition;\nvCloudW = cameraPosition.xz + ( transpose( mat3( viewMatrix ) ) * mvPosition.xyz ).xz;');
  C.lights_pars_begin =
    `uniform vec4 uCloud;
    float cloudHash( vec2 p ) { p = fract( p * vec2( 123.34, 456.21 ) ); p += dot( p, p + 45.32 ); return fract( p.x * p.y ); }
    float cloudNoise( vec2 p ) {
      vec2 i = floor( p ); vec2 f = fract( p ); vec2 u = f * f * ( 3.0 - 2.0 * f );
      return mix( mix( cloudHash( i ), cloudHash( i + vec2( 1.0, 0.0 ) ), u.x ), mix( cloudHash( i + vec2( 0.0, 1.0 ) ), cloudHash( i + vec2( 1.0, 1.0 ) ), u.x ), u.y );
    }
    float cloudShade() {
      if ( uCloud.w <= 0.0 ) return 1.0;
      vec2 p = ( vCloudW + uCloud.xy ) * uCloud.z;
      float n = cloudNoise( p ) * 0.55 + cloudNoise( p * 2.07 + 3.1 ) * 0.3 + cloudNoise( p * 4.3 + 7.7 ) * 0.15;
      return 1.0 - smoothstep( 0.46, 0.58, n ) * uCloud.w;
    }
    ` + C.lights_pars_begin.replace(lightInfo, 'light.color = directionalLight.color * cloudShade();\n\t\tlight.direction = directionalLight.direction;');
}
/** let a material take part in the cloud shadows (safe to call more than once) */
export function cloudify(m: THREE.Material): void {
  if (m.userData.cloud) return;
  m.userData.cloud = true;
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = function (sh, r) {
    prev.call(this, sh, r);
    sh.uniforms.uCloud = CLOUD.uCloud;
  };
}

const SNOWY = new Set(['pines', 'ice']);

/** the course's look at the chosen time of day (only the snow courses change; the themed ones keep their own sky) */
export function themeAtTime(th: Theme): Theme {
  const t = visuals.timeOfDay;
  if (t === 'course' || !SNOWY.has(th.decor) || th.stars) return th;
  const mix = (a: number, b: number, k: number) => new THREE.Color(a).lerp(new THREE.Color(b), k).getHex();
  if (t === 'morning')
    return { ...th, sunDir: [0.75, 0.38, -0.45], sun: 0xffe2bd, skyTop: mix(th.skyTop, 0x3f7fd6, 0.5), skyBottom: mix(th.skyBottom, 0xffe8d0, 0.55), fog: mix(th.fog, 0xf3e6dc, 0.5), ambient: mix(th.ambient, 0xb8c8ff, 0.3) };
  if (t === 'noon') return { ...th, sunDir: [0.2, 0.92, -0.25], sun: 0xffffff, skyTop: mix(th.skyTop, 0x1666e0, 0.4) };
  return { ...th, sunDir: [-0.55, 0.2, -0.8], sun: 0xffa060, skyTop: mix(th.skyTop, 0x2a2a6e, 0.6), skyBottom: mix(th.skyBottom, 0xff9a5c, 0.7), fog: mix(th.fog, 0xe9a88c, 0.6), ambient: mix(th.ambient, 0xc08aa0, 0.5), snowShade: mix(th.snowShade, 0xb49ac8, 0.4), cloud: 0xffc0a0 };
}

// --------------------------------------------------------------------------------------------------- sky colours
// The sky shader's colours were always shown as they come (no tone mapping). It now goes through the same filmic
// curve as everything else (so it matches through the post-processing chain too), so its colours are run backwards
// through that curve first: the sky looks as it did.
const IN = [0.59719, 0.35458, 0.04823, 0.076, 0.90834, 0.01566, 0.0284, 0.13383, 0.83777];
const OUT = [1.60475, -0.53108, -0.07367, -0.10208, 1.10813, -0.00605, -0.00327, -0.07276, 1.07602];
const mul = (m: number[], v: number[]) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
const rrt = (v: number) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);
/** three's ACES filmic curve, as the shaders apply it (linear in, linear out) */
export function aces(c: number[], exposure: number): number[] {
  const x = mul(IN, c.map((v) => (v * exposure) / 0.6));
  return mul(OUT, x.map(rrt)).map((v) => Math.min(1, Math.max(0, v)));
}
/** the linear colour that comes out of the filmic curve as `want` (linear) */
export function unAces(want: number[], exposure: number): number[] {
  const t = want.map((v) => Math.min(0.97, Math.max(0, v)));
  const x = [...t];
  for (let it = 0; it < 40; it++) {
    const f = aces(x, exposure);
    for (let k = 0; k < 3; k++) {
      const h = Math.max(1e-4, x[k] * 0.01);
      const x2 = [...x];
      x2[k] += h;
      const d = (aces(x2, exposure)[k] - f[k]) / h;
      x[k] = Math.max(0, x[k] + (t[k] - f[k]) / Math.max(0.05, d));
    }
  }
  return x;
}
/** a theme colour as the old sky showed it, ready for the tone-mapped sky */
export function skyColour(hex: number, out = new THREE.Color()): THREE.Color {
  const c = new THREE.Color(hex);
  // shown raw before: its linear values went to the screen as they were
  const shown = new THREE.Color(c.r, c.g, c.b).convertSRGBToLinear();
  const x = unAces([shown.r, shown.g, shown.b], visuals.exposure);
  return out.setRGB(x[0], x[1], x[2]);
}

/** the sky dome's shader: the gradient, haze along the horizon in the fog's colour, and a glow round the sun */
export function skyMaterial(th: Theme): THREE.ShaderMaterial {
  const oct = visuals.quality === 'low' ? 4 : 6;
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    defines: { OCT: oct },
    uniforms: {
      uT: { value: 0 },
      // how much of the sky is cloud (more on a snowy day, few at night), and their colour in the sun
      cover: { value: th.stars ? 0.62 : th.snowfall > 0 ? 0.42 : 0.5 },
      cloudCol: { value: skyColour(th.cloud ?? (th.decor === 'lava' ? 0xffb08a : th.decor === 'ice' ? 0x56679e : 0xffffff)) },
      top: { value: skyColour(th.skyTop) },
      bottom: { value: skyColour(th.skyBottom) },
      haze: { value: skyColour(th.fog) },
      sunDir: { value: new THREE.Vector3(...th.sunDir).normalize() },
      sunCol: { value: skyColour(th.sun) },
      glow: { value: visuals.sunGlow },
    },
    vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `
      uniform vec3 top; uniform vec3 bottom; uniform vec3 haze; uniform vec3 sunDir; uniform vec3 sunCol; uniform float glow;
      uniform float uT; uniform float cover; uniform vec3 cloudCol;
      varying vec3 vP;
      float hash2(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float vnoise(vec2 p) {
        vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), u.x), mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), u.x), u.y);
      }
      float cfbm(vec2 p) {
        float a = 0.5; float s = 0.0; mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
        for (int i = 0; i < OCT; i++) { s += a * vnoise(p); p = m * p; a *= 0.5; }
        return s;
      }
      void main(){
        vec3 d = normalize(vP);
        // the sky's own colour: deep overhead, paling towards the horizon (more air to look through)
        float h = clamp(d.y, 0.0, 1.0);
        // (overhead a touch less saturated than the theme's colour, as a real zenith is)
        vec3 topC = mix(top, vec3(dot(top, vec3(0.3, 0.55, 0.15))), 0.22);
        vec3 c = mix(bottom, topC, 1.0 - pow(1.0 - h, 3.2));
        float s = max(dot(d, sunDir), 0.0);
        // clouds: a layer of cumulus and wisps high up, drifting; each lit from the sun's side, grey beneath,
        // silver at the edges near the sun, thinning into the haze towards the horizon
        if (d.y > 0.0) {
          vec2 uv = d.xz / (d.y + 0.1) * 1.1 + vec2(uT * 0.006, uT * 0.0025);
          float n = cfbm(uv);
          float wisp = cfbm(uv * 3.1 + 7.0) * 0.35;
          float dens = smoothstep(cover, cover + 0.22, n + wisp * 0.4 - 0.12);
          // light reaching in from the sun's side: less cloud above that way means brighter
          float n2 = cfbm(uv + sunDir.xz * 0.18 / (sunDir.y + 0.3));
          float lit = clamp(1.0 - (n2 - n) * 3.5 - dens * 0.25, 0.2, 1.0);
          vec3 shadowC = mix(bottom, top, 0.35) * 0.62 + cloudCol * 0.18;
          vec3 cc = mix(shadowC, cloudCol * 1.04, lit) + sunCol * pow(s, 10.0) * (1.0 - dens) * 0.9;
          float fade = smoothstep(0.0, 0.18, d.y);
          c = mix(c, cc, dens * fade);
        }
        // haze: the band just over the horizon fades into the fog's colour, so the far snow meets the sky softly
        c = mix(c, haze, pow(1.0 - clamp(d.y * 3.0 + 0.12, 0.0, 1.0), 2.2) * 0.8);
        // round the sun the sky pales towards white (light scattered by haze), with a bright core; mixing the sun's
        // warm colour straight into the blue would turn it violet
        vec3 white = mix(haze, sunCol, 0.35) * 1.25;
        c = mix(c, white, clamp(pow(s, 8.0) * 0.55 * glow + pow(s, 64.0) * 0.5 * glow, 0.0, 1.0));
        c += sunCol * pow(s, 600.0) * 2.5 * glow;
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/**
 * The light of the sky all round, as an environment map: the course's sky dome with its sun, over snow. Everything
 * shiny or rough picks up its colours (blue in the shade on a clear day, pink at sunset).
 */
export function skyEnvironment(renderer: THREE.WebGLRenderer, th: Theme): THREE.Texture {
  const scene = new THREE.Scene();
  const mat = skyMaterial(th);
  // (the env map wants the light itself, before any tone curve: the shader's curve is skipped when drawing to a
  // render target)
  mat.uniforms.top.value = new THREE.Color(th.skyTop);
  mat.uniforms.bottom.value = new THREE.Color(th.skyBottom);
  mat.uniforms.haze.value = new THREE.Color(th.fog);
  mat.uniforms.sunCol.value = new THREE.Color(th.sun).multiplyScalar(4);
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), mat));
  // the snow below, lit by the sun
  const ground = new THREE.Mesh(new THREE.CircleGeometry(400, 24), new THREE.MeshBasicMaterial({ color: new THREE.Color(th.snowShade).lerp(new THREE.Color(th.snow), 0.5).multiplyScalar(0.85) }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -8;
  scene.add(ground);
  const pm = new THREE.PMREMGenerator(renderer);
  const env = pm.fromScene(scene, 0.02, 0.1, 1000).texture;
  pm.dispose();
  mat.dispose();
  ground.geometry.dispose();
  (ground.material as THREE.Material).dispose();
  return env;
}
