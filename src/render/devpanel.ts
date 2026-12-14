// The look-tuning panel (dev builds only: `npm run dev`, then press `). Every slider writes straight into
// config/visuals.ts's live values; copy the numbers you like back into that file to keep them.
import GUI from 'lil-gui';
import { visuals, type Quality } from '../config/visuals';

export function devPanel(setQuality: (q: Quality) => void, refreshLights: () => void): void {
  const V = visuals;
  const gui = new GUI({ title: 'Visuals (` to hide)', width: 300 });
  gui.domElement.style.zIndex = '50';
  gui.hide();
  addEventListener('keydown', (e) => {
    if (e.code === 'Backquote') gui._hidden ? gui.show() : gui.hide();
  });
  gui.add(V, 'quality', ['low', 'medium', 'high']).name('quality preset').onChange((q: Quality) => setQuality(q));
  gui.add(V, 'stats').name('frame time');
  const l = gui.addFolder('Light');
  l.add(V, 'exposure', 0.4, 2, 0.01);
  l.add(V, 'sun', 0, 6, 0.05).onChange(refreshLights);
  l.add(V, 'hemi', 0, 3, 0.05).onChange(refreshLights);
  l.add(V, 'skyLight', 0, 2, 0.05).name('sky light (IBL)').onChange(refreshLights);
  l.add(V, 'timeOfDay', ['course', 'morning', 'noon', 'sunset']).name('time of day (next run)');
  const a = gui.addFolder('Atmosphere');
  a.add(V, 'fog', 0.3, 3, 0.05).name('fog thickness').onChange(refreshLights);
  a.add(V, 'heightFog', 0, 2, 0.05).name('valley haze');
  a.add(V, 'sunGlow', 0, 3, 0.05).name('sun glow');
  a.add(V, 'cloudShadow', 0, 1, 0.01).name('cloud shadows');
  a.add(V, 'cloudDrift', 0, 40, 0.5).name('cloud drift m/s');
  const sh = a.addFolder('Light shafts');
  sh.add(V.shafts, 'on');
  sh.add(V.shafts, 'density', 0.5, 1, 0.01);
  sh.add(V.shafts, 'decay', 0.7, 1, 0.01);
  sh.add(V.shafts, 'weight', 0, 1, 0.01);
  sh.add(V.shafts, 'exposure', 0, 1.5, 0.01);
  const p = gui.addFolder('Post-processing');
  p.add(V.bloom, 'on').name('bloom');
  p.add(V.bloom, 'strength', 0, 3, 0.01).name('bloom strength');
  p.add(V.bloom, 'threshold', 0, 1.5, 0.01).name('bloom threshold');
  p.add(V.bloom, 'radius', 0, 1, 0.01).name('bloom radius');
  p.add(V.ao, 'radius', 0.2, 8, 0.1).name('AO radius');
  p.add(V.ao, 'intensity', 0, 8, 0.1).name('AO strength');
  p.add(V.grade, 'on').name('colour grade');
  p.add(V.grade, 'contrast', 0.7, 1.5, 0.01);
  p.add(V.grade, 'saturation', 0, 2, 0.01);
  p.add(V.vignette, 'on').name('vignette');
  p.add(V.vignette, 'darkness', 0, 1, 0.01).name('vignette dark');
  p.add(V.speedBlur, 'strength', 0, 2, 0.05).name('speed blur');
  const s = gui.addFolder('Snow');
  s.add(V, 'sparkle', 0, 4, 0.05);
  s.add(V.trail, 'fade', 1, 40, 0.5).name('tracks fade (s)');
  s.add(V.trail, 'depth', 0, 1, 0.01).name('tracks depth');
  s.add(V, 'spray', 0, 3, 0.05).name('powder spray');
  s.add(V, 'landPuff', 0, 3, 0.05).name('landing puff');
  s.add(V, 'snowfall').name('falling snow');
  const c = gui.addFolder('Speed and impact');
  c.add(V.camera, 'baseFov', 40, 90, 1).name('base FOV');
  c.add(V.camera, 'maxFov', 50, 110, 1).name('max FOV');
  c.add(V.camera, 'fovSmooth', 0.5, 10, 0.1).name('FOV smoothing');
  c.add(V.shake, 'amount', 0, 3, 0.05).name('shake');
  c.add(V.shake, 'speed', 0, 0.2, 0.005).name('speed rumble');
  c.add(V.streaks, 'opacity', 0, 1, 0.01).name('wind streaks');
  c.add(V.slowmo, 'on').name('slow motion');
  c.add(V.slowmo, 'scale', 0.05, 1, 0.01).name('slow-mo speed');
  c.add(V.slowmo, 'time', 0.1, 1, 0.01).name('slow-mo time (s)');
  for (const f of [l, a, p, s, c]) f.close();
}
