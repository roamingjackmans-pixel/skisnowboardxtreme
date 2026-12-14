// Photo-scanned surface detail (CC0, ambientCG; see ASSETS.md), loaded once and shared. Each texture is handed out
// at once and fills in when its file arrives, so nothing waits on them.
import * as THREE from 'three';

const cache = new Map<string, THREE.Texture>();
const loader = new THREE.TextureLoader();

/** a tiling texture from public/assets/textures (colour ones in sRGB, data ones linear) */
export function tex(name: string, color = false): THREE.Texture {
  let t = cache.get(name);
  if (!t) {
    t = loader.load(`${import.meta.env.BASE_URL}assets/textures/${name}.webp`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = 8;
    cache.set(name, t);
  }
  return t;
}

/**
 * Rock that looks like rock: photo colour and bumps projected from all three directions in world space (no UVs
 * needed, no stretching on cliffs), multiplied over the vertex colours so each course keeps its own rock tint.
 * `scale` is metres per repeat; `weight` (GLSL) says how much of the surface is rock (1.0 = all of it).
 */
export function rockify(m: THREE.MeshStandardMaterial | THREE.MeshLambertMaterial, scale: number, weight = '1.0', extraVertex = '', extraFrag = ''): void {
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    prev?.call(m, sh, r);
    sh.uniforms.rockC = { value: tex('rock_color', true) };
    sh.uniforms.rockN = { value: tex('rock_normal') };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vRockP;\nvarying vec3 vRockN;\n${extraVertex}`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          vec4 rp = vec4(transformed, 1.0);
          vec3 rn = objectNormal;
          #ifdef USE_INSTANCING
            rp = instanceMatrix * rp;
            rn = mat3(instanceMatrix) * rn;
          #endif
          vRockP = (modelMatrix * rp).xyz;
          vRockN = normalize(mat3(modelMatrix) * rn);
        }`,
      );
    // (after another shader has already expanded the normal-map chunk, it leaves a marker to add on after)
    const normTok = sh.fragmentShader.includes('#include <normal_fragment_maps>') ? '#include <normal_fragment_maps>' : '// normal maps done';
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform sampler2D rockC;\nuniform sampler2D rockN;\nvarying vec3 vRockP;\nvarying vec3 vRockN;\n${extraFrag}`)
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float rockW = ${weight};
        vec3 rockBl = vec3(0.0);
        vec3 rockUv = vRockP / ${scale.toFixed(3)};
        if (rockW > 0.001) {
          rockBl = pow(abs(normalize(vRockN)), vec3(4.0));
          rockBl /= rockBl.x + rockBl.y + rockBl.z;
          vec3 rc = texture2D(rockC, rockUv.zy).rgb * rockBl.x + texture2D(rockC, rockUv.xz).rgb * rockBl.y + texture2D(rockC, rockUv.xy).rgb * rockBl.z;
          // the photo's light and dark around its own average (its smallest mip), over the course's own rock colour
          vec3 avg = max(textureLod(rockC, vec2(0.5), 12.0).rgb, vec3(0.01));
          vec3 dt = rc / avg;
          dt = mix(vec3(dot(dt, vec3(0.299, 0.587, 0.114))), dt, 0.45);
          diffuseColor.rgb *= mix(vec3(1.0), clamp(dt, 0.0, 2.5), rockW);
        }`,
      )
      .replace(
        normTok,
        `${normTok}
        if (rockW > 0.001) {
          vec3 N = normalize(vRockN);
          vec3 tx = texture2D(rockN, rockUv.zy).xyz * 2.0 - 1.0;
          vec3 ty = texture2D(rockN, rockUv.xz).xyz * 2.0 - 1.0;
          vec3 tz = texture2D(rockN, rockUv.xy).xyz * 2.0 - 1.0;
          // whiteout blend of the three projections into a world normal
          vec3 nx = vec3(tx.xy + N.zy, abs(tx.z) * N.x);
          vec3 ny = vec3(ty.xy + N.xz, abs(ty.z) * N.y);
          vec3 nz = vec3(tz.xy + N.xy, abs(tz.z) * N.z);
          vec3 wn = normalize(nx.zyx * rockBl.x + ny.xzy * rockBl.y + nz * rockBl.z);
          normal = normalize(mix(normal, normalize((viewMatrix * vec4(wn, 0.0)).xyz), rockW));
        }`,
      );
  };
  const key = m.customProgramCacheKey.bind(m);
  m.customProgramCacheKey = () => key() + 'rock' + scale + weight;
  m.needsUpdate = true;
}
