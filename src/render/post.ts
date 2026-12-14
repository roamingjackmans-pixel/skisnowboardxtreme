// The post-processing chain (Medium and High quality): the scene drawn into a floating-point buffer, then
//   ambient occlusion  → speed blur (High) → bloom, tone mapping, colour grade, vignette, impact pulse → SMAA (Medium)
// Every strength comes from config/visuals.ts and is read each frame, so the dev panel changes it live.
// Loaded on demand: Low never downloads it.
import * as THREE from 'three';
import { BlendFunction, BloomEffect, Effect, EffectAttribute, EffectComposer, EffectPass, GodRaysEffect, KernelSize, RenderPass, SMAAEffect, SMAAPreset, ToneMappingEffect, ToneMappingMode, VignetteEffect } from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import { visuals, type QualityPreset } from '../config/visuals';

/** cool shadows, warm highlights, a little more contrast and colour; plus a short desaturated flash on impact */
class GradeEffect extends Effect {
  constructor() {
    super(
      'GradeEffect',
      /* glsl */ `
      uniform float contrast;
      uniform float saturation;
      uniform vec3 shadowTint;
      uniform vec3 highTint;
      uniform float impact;
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        vec3 c = inputColor.rgb;
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c = mix(vec3(l), c, saturation);
        c += shadowTint * (1.0 - smoothstep(0.0, 0.55, l)) + highTint * smoothstep(0.45, 1.0, l);
        c = (c - 0.5) * contrast + 0.5;
        // impact: drained of colour, brighter at the middle
        vec2 d = uv - 0.5;
        float r = dot(d, d);
        c = mix(c, vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))) * 1.06, impact * 0.55);
        c *= 1.0 + impact * 0.12 * (1.0 - r * 3.0);
        outputColor = vec4(clamp(c, 0.0, 1.0), inputColor.a);
      }`,
      {
        uniforms: new Map<string, THREE.Uniform>([
          ['contrast', new THREE.Uniform(1)],
          ['saturation', new THREE.Uniform(1)],
          ['shadowTint', new THREE.Uniform(new THREE.Vector3())],
          ['highTint', new THREE.Uniform(new THREE.Vector3())],
          ['impact', new THREE.Uniform(0)],
        ]),
      },
    );
  }
}

/** a light zoom blur towards the middle of the screen, from the edges in (the middle stays sharp) */
class SpeedBlurEffect extends Effect {
  constructor() {
    super(
      'SpeedBlurEffect',
      /* glsl */ `
      uniform float strength;
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        vec2 c = vec2(0.5, 0.56);
        vec2 d = uv - c;
        float edge = smoothstep(0.08, 0.55, length(d));
        float k = strength * edge * 0.06;
        if (k < 0.0005) { outputColor = inputColor; return; }
        vec4 acc = inputColor;
        for (int i = 1; i < 7; i++) acc += texture2D(inputBuffer, uv - d * k * float(i) / 6.0);
        outputColor = acc / 7.0;
      }`,
      { attributes: EffectAttribute.CONVOLUTION, uniforms: new Map([['strength', new THREE.Uniform(0)]]) },
    );
  }
}

export class PostFX {
  composer: EffectComposer;
  private ao: N8AOPostPass | null = null;
  private bloom: BloomEffect;
  private grade = new GradeEffect();
  private vignette: VignetteEffect;
  private blur: SpeedBlurEffect | null = null;
  private blurPass: EffectPass | null = null;
  private smaaPass: EffectPass | null = null;
  private render: RenderPass;
  private rays: GodRaysEffect | null = null;
  readonly key: string;

  /** `sun`: a disc where the sun is, which the light shafts stream from (past trees, riders and ridges) */
  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, p: QualityPreset, sun?: THREE.Mesh) {
    this.key = PostFX.keyOf(p);
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    this.composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: p.msaa });
    this.render = new RenderPass(scene, camera);
    this.composer.addPass(this.render);
    if (p.ao) {
      const ao = new N8AOPostPass(scene, camera, size.x, size.y);
      ao.configuration.gammaCorrection = false;
      ao.configuration.halfRes = p.aoHalf;
      ao.configuration.aoSamples = p.aoHalf ? 8 : 12;
      ao.configuration.denoiseSamples = p.aoHalf ? 4 : 8;
      ao.configuration.denoiseRadius = 8;
      ao.configuration.color = new THREE.Color(0x101830);
      this.ao = ao;
      this.composer.addPass(ao);
    }
    if (p.speedBlur) {
      this.blur = new SpeedBlurEffect();
      this.blurPass = new EffectPass(camera, this.blur);
      this.composer.addPass(this.blurPass);
    }
    // light shafts: the sun's light streaking out past whatever stands in front of it (half resolution, blurred)
    if (sun) {
      const s = visuals.shafts;
      this.rays = new GodRaysEffect(camera, sun, { samples: 48, density: s.density, decay: s.decay, weight: s.weight, exposure: s.exposure, clampMax: 1, resolutionScale: 0.5, kernelSize: KernelSize.SMALL, blur: true, blendFunction: BlendFunction.ADD });
      this.composer.addPass(new EffectPass(camera, this.rays));
    }
    this.bloom = new BloomEffect({ mipmapBlur: true, intensity: visuals.bloom.strength, luminanceThreshold: visuals.bloom.threshold, luminanceSmoothing: visuals.bloom.smoothing, radius: visuals.bloom.radius });
    const tone = new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC });
    this.vignette = new VignetteEffect({ offset: visuals.vignette.offset, darkness: visuals.vignette.darkness, blendFunction: BlendFunction.NORMAL });
    this.composer.addPass(new EffectPass(camera, this.bloom, tone, this.grade, this.vignette));
    if (!p.msaa) {
      this.smaaPass = new EffectPass(camera, new SMAAEffect({ preset: SMAAPreset.HIGH }));
      this.composer.addPass(this.smaaPass);
    }
  }

  /** light shafts on or off (no sun to stream from at night), and their strength from the settings */
  setShafts(on: boolean): void {
    if (!this.rays) return;
    const s = visuals.shafts;
    const m = this.rays.godRaysMaterial;
    m.density = s.density;
    m.decay = s.decay;
    m.weight = s.weight;
    m.exposure = s.exposure;
    this.rays.blendMode.opacity.value = on && s.on ? 1 : 0;
  }

  static keyOf(p: QualityPreset): string {
    return `${p.msaa}:${p.ao}:${p.aoHalf}:${p.speedBlur}`;
  }

  setSize(w: number, h: number): void {
    this.composer.setSize(w, h, false);
  }

  /** draw a frame; speed in m/s, impact 0-1 */
  draw(dt: number, speed: number, impact: number): void {
    const V = visuals;
    this.bloom.intensity = V.bloom.on ? V.bloom.strength : 0;
    this.bloom.luminanceMaterial.threshold = V.bloom.threshold;
    this.bloom.luminanceMaterial.smoothing = V.bloom.smoothing;
    this.bloom.mipmapBlurPass.radius = V.bloom.radius;
    const g = this.grade.uniforms;
    const on = V.grade.on;
    g.get('contrast')!.value = on ? V.grade.contrast : 1;
    g.get('saturation')!.value = on ? V.grade.saturation : 1;
    (g.get('shadowTint')!.value as THREE.Vector3).set(...V.grade.shadowTint).multiplyScalar(on ? 1 : 0);
    (g.get('highTint')!.value as THREE.Vector3).set(...V.grade.highTint).multiplyScalar(on ? 1 : 0);
    g.get('impact')!.value = impact;
    this.vignette.offset = V.vignette.offset;
    this.vignette.darkness = V.vignette.on ? V.vignette.darkness + impact * 0.25 : 0;
    if (this.ao) {
      this.ao.configuration.aoRadius = V.ao.radius;
      this.ao.configuration.intensity = V.ao.intensity;
      this.ao.configuration.distanceFalloff = V.ao.falloff;
    }
    if (this.blur && this.blurPass) {
      const s = V.speedBlur;
      const k = Math.max(0, Math.min(1, (speed - s.from) / Math.max(1, s.full - s.from))) * s.strength + impact * 0.5;
      this.blur.uniforms.get('strength')!.value = k;
      this.blurPass.enabled = k > 0.01;
    }
    this.composer.render(dt);
  }

  dispose(): void {
    this.composer.dispose();
  }
}
