// Everything audible is synthesized: a looping breakbeat soundtrack per mountain, the hiss of the snow, whooshes,
// dings and crunches, and a hype-man announcer through the browser's speech voice.

let ctx: AudioContext | null = null;
let master: GainNode;
let musicGain: GainNode;
let sfxGain: GainNode;
let noiseBuf: AudioBuffer;
let carve: { src: AudioBufferSourceNode; filter: BiquadFilterNode; gain: GainNode } | null = null;
let wind: { gain: GainNode; filter: BiquadFilterNode } | null = null;

export const settings = { music: 0.55, sfx: 0.8, voice: true };

export function audioInit(): void {
  if (ctx) {
    if (ctx.state === 'suspended') void ctx.resume();
    return;
  }
  const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = muted ? 0 : 0.9;
  const comp = ctx.createDynamicsCompressor();
  master.connect(comp).connect(ctx.destination);
  musicGain = ctx.createGain();
  musicGain.gain.value = settings.music * 0.5;
  musicGain.connect(master);
  sfxGain = ctx.createGain();
  sfxGain.gain.value = settings.sfx;
  sfxGain.connect(master);
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  // the snow hiss and the wind are always running, at zero until riding
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  src.loop = true;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = 900;
  filter.Q.value = 0.7;
  const gain = ctx.createGain();
  gain.gain.value = 0;
  src.connect(filter).connect(gain).connect(sfxGain);
  src.start();
  carve = { src, filter, gain };
  const src2 = ctx.createBufferSource();
  src2.buffer = noiseBuf;
  src2.loop = true;
  src2.playbackRate.value = 0.5;
  const wf = ctx.createBiquadFilter();
  wf.type = 'lowpass';
  wf.frequency.value = 400;
  const wg = ctx.createGain();
  wg.gain.value = 0;
  src2.connect(wf).connect(wg).connect(sfxGain);
  src2.start();
  wind = { gain: wg, filter: wf };
}

export function setVolumes(): void {
  if (!ctx) return;
  musicGain.gain.value = settings.music * 0.5;
  sfxGain.gain.value = settings.sfx;
}

/** sound off and on (the M key); remembered on this device */
let muted = (() => {
  try {
    return localStorage.getItem('sx-muted') === '1';
  } catch {
    return false;
  }
})();
export function toggleMute(): boolean {
  muted = !muted;
  try {
    localStorage.setItem('sx-muted', muted ? '1' : '0');
  } catch {
    /* private mode */
  }
  if (ctx) master.gain.setTargetAtTime(muted ? 0 : 0.9, ctx.currentTime, 0.03);
  return muted;
}

/**
 * called every frame while riding. `powder` 0-1: groomed snow hisses and scrapes (and chatters over the corduroy at
 * speed); off the groomed line in deep snow it is a softer, lower rush.
 */
export function rideSound(speed: number, grounded: boolean, lean: number, grinding: boolean, powder = 0): void {
  if (!ctx || !carve || !wind) return;
  if (!grinding && grounded) {
    const v0 = Math.min(1, speed / 35);
    const t0 = ctx.currentTime;
    const f = (600 + v0 * 1400 + Math.abs(lean) * 800) * (1 - powder * 0.55);
    carve.filter.Q.setTargetAtTime(0.7 + (1 - powder) * Math.abs(lean) * 1.6, t0, 0.08);
    carve.gain.gain.setTargetAtTime(v0 * (0.18 + Math.abs(lean) * 0.25) * (1 - powder * 0.35) * (1 + (1 - powder) * 0.18 * Math.sin(t0 * (20 + speed * 2.2))), t0, 0.05);
    carve.filter.frequency.setTargetAtTime(f, t0, 0.05);
    wind.gain.gain.setTargetAtTime(v0 * 0.08, t0, 0.1);
    wind.filter.frequency.setTargetAtTime(250 + v0 * 900, t0, 0.1);
    return;
  }
  const t = ctx.currentTime;
  const v = Math.min(1, speed / 40);
  carve.gain.gain.setTargetAtTime(grounded ? v * (0.18 + Math.abs(lean) * 0.25) : 0, t, 0.05);
  carve.filter.frequency.setTargetAtTime(grinding ? 3200 : 600 + v * 1400 + Math.abs(lean) * 800, t, 0.05);
  wind.gain.gain.setTargetAtTime(v * (grounded ? 0.08 : 0.22), t, 0.1);
  wind.filter.frequency.setTargetAtTime(250 + v * 900, t, 0.1);
}
export function quietRide(): void {
  if (!ctx || !carve || !wind) return;
  carve.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
  wind.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.1);
}

function tone(freq: number, dur: number, type: OscillatorType, vol: number, slide = 0, when = 0): void {
  if (!ctx) return;
  const t = ctx.currentTime + when;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq * slide), t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(sfxGain);
  o.start(t);
  o.stop(t + dur + 0.02);
}
function noise(dur: number, freq: number, vol: number, type: BiquadFilterType = 'lowpass', when = 0, dest?: AudioNode): void {
  if (!ctx) return;
  const t = ctx.currentTime + when;
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  s.connect(f).connect(g).connect(dest ?? sfxGain);
  s.start(t, Math.random());
  s.stop(t + dur + 0.02);
}

export const sfx = {
  jump: () => noise(0.25, 1800, 0.25, 'highpass'),
  land: (hard: number) => {
    noise(0.18 + hard * 0.2, 300 + hard * 200, 0.35 + hard * 0.4);
    tone(90, 0.15, 'sine', 0.3 * hard, 0.5);
    // the body's thud into the snow, felt more than heard, on the harder landings
    if (hard > 0.25) {
      tone(70, 0.22, 'sine', 0.45 * hard, 0.45);
      noise(0.1, 140, 0.5 * hard);
    }
  },
  trick: (pts: number) => {
    const n = pts > 3000 ? 4 : pts > 1200 ? 3 : 2;
    for (let i = 0; i < n; i++) tone(660 * Math.pow(1.26, i), 0.18, 'square', 0.07, 1, i * 0.06);
  },
  uber: () => {
    for (let i = 0; i < 6; i++) tone(440 * Math.pow(1.19, i), 0.25, 'sawtooth', 0.06, 1, i * 0.05);
    noise(0.8, 4000, 0.15, 'highpass');
  },
  crash: () => {
    noise(0.6, 500, 0.6);
    tone(140, 0.4, 'sawtooth', 0.15, 0.4);
  },
  rail: () => tone(1800, 0.08, 'square', 0.05),
  box: () => {
    tone(880, 0.07, 'square', 0.08);
    tone(1320, 0.1, 'square', 0.08, 1, 0.07);
  },
  itemGot: () => tone(1046, 0.15, 'triangle', 0.15, 1.5),
  fire: () => noise(0.25, 2500, 0.3, 'bandpass'),
  hit: () => {
    noise(0.35, 800, 0.6);
    tone(220, 0.3, 'square', 0.12, 0.3);
  },
  shield: () => tone(600, 0.4, 'sine', 0.2, 2),
  pad: () => tone(300, 0.35, 'sawtooth', 0.08, 3),
  letter: (n: number) => tone(523 * Math.pow(1.12, n), 0.22, 'triangle', 0.18, 1.02),
  xtreme: () => {
    [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.4, 'sawtooth', 0.09, 1, i * 0.09));
    noise(1, 6000, 0.12, 'highpass');
  },
  count: (go: boolean) => tone(go ? 880 : 440, go ? 0.5 : 0.18, 'square', 0.12),
  bump: () => noise(0.12, 400, 0.25),
  click: () => tone(1200, 0.04, 'square', 0.05),
  /** the board or skis clicking back onto the boots at the end of an Uber */
  clipIn: () => {
    noise(0.06, 2600, 0.35, 'bandpass');
    tone(1500, 0.05, 'square', 0.06);
    noise(0.07, 2200, 0.4, 'bandpass', 0.08);
    tone(1100, 0.06, 'square', 0.07, 1, 0.08);
  },
  finish: () => [523, 659, 784, 1046, 1318].forEach((f, i) => tone(f, 0.5, 'triangle', 0.12, 1, i * 0.1)),
  /** the rampaging yeti's bellow */
  roar: () => {
    tone(95 + Math.random() * 30, 0.9, 'sawtooth', 0.3, 0.55);
    tone(140 + Math.random() * 40, 0.7, 'square', 0.12, 0.6);
    noise(0.9, 500, 0.45);
  },
  /** the comet landing */
  boom: () => {
    noise(1.4, 260, 0.9);
    tone(70, 1.1, 'sine', 0.6, 0.35);
    noise(0.6, 3000, 0.25, 'highpass');
  },
  portal: () => [1200, 900, 600, 400].forEach((f, i) => tone(f, 0.25, 'sine', 0.14, 0.6, i * 0.05)),
  yeti: () => {
    tone(110, 0.9, 'sawtooth', 0.25, 0.6);
    noise(0.9, 300, 0.4);
  },
};

// ------------------------------------------------------------------ the soundtrack

let musicTimer: number | null = null;
let nextBeat = 0;
let step = 0;
let song = 0;
const SONGS = [
  // root note, scale degrees for the bass, arpeggio pattern, tempo
  { root: 45, bass: [0, 0, 7, 0, 5, 5, 3, 5], arp: [0, 7, 12, 15, 12, 7, 3, 7], bpm: 132 },
  { root: 41, bass: [0, 0, 3, 3, 8, 8, 7, 5], arp: [0, 12, 7, 15, 19, 15, 12, 7], bpm: 126 },
  { root: 43, bass: [0, 0, 0, 10, 8, 8, 7, 7], arp: [0, 3, 7, 10, 12, 10, 7, 3], bpm: 140 },
  { root: 48, bass: [0, 5, 7, 5, 0, 5, 10, 7], arp: [12, 7, 4, 7, 12, 16, 19, 16], bpm: 118 },
  // Neon Metroplex: minor, driving house
  { root: 40, bass: [0, 0, 8, 8, 3, 3, 10, 7], arp: [0, 7, 15, 12, 19, 15, 12, 7], bpm: 128 },
  // Sunscorch Dunes: a hot, snaky scale
  { root: 50, bass: [0, 0, 1, 1, 5, 5, 4, 1], arp: [0, 1, 4, 7, 8, 7, 4, 1], bpm: 120 },
  // Drive-Thru Drop: bouncy major
  { root: 52, bass: [0, 0, 5, 5, 7, 7, 5, 4], arp: [0, 4, 7, 12, 16, 12, 7, 4], bpm: 150 },
  // Sakura Starfall: sparkly, fast pop
  { root: 49, bass: [5, 5, 7, 7, 4, 4, 9, 9], arp: [12, 16, 19, 24, 19, 16, 12, 7], bpm: 168 },
  // Megaramp Mayhem: big power riffs
  { root: 38, bass: [0, 0, 0, 3, 5, 5, 7, 10], arp: [0, 7, 12, 7, 0, 7, 10, 12], bpm: 145 },
];
const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

function mTone(freq: number, t: number, dur: number, type: OscillatorType, vol: number, cutoff = 0): void {
  if (!ctx) return;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  if (cutoff) {
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(cutoff * 3, t);
    f.frequency.exponentialRampToValueAtTime(cutoff, t + dur);
    o.connect(f).connect(g).connect(musicGain);
  } else o.connect(g).connect(musicGain);
  o.start(t);
  o.stop(t + dur + 0.02);
}
function mNoise(t: number, dur: number, freq: number, vol: number, type: BiquadFilterType): void {
  if (!ctx) return;
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  s.connect(f).connect(g).connect(musicGain);
  s.start(t, Math.random());
  s.stop(t + dur + 0.02);
}

function schedule(): void {
  if (!ctx) return;
  const S = SONGS[song % SONGS.length];
  const sixteenth = 60 / S.bpm / 4;
  while (nextBeat < ctx.currentTime + 0.2) {
    const t = nextBeat;
    const s16 = step % 16;
    const bar = Math.floor(step / 16) % 8;
    // breakbeat drums
    if (s16 === 0 || s16 === 10 || (s16 === 7 && bar % 2)) {
      mTone(150, t, 0.25, 'sine', 0.9);
      mTone(60, t, 0.3, 'sine', 0.7);
    }
    if (s16 === 4 || s16 === 12) mNoise(t, 0.18, 1800, 0.5, 'bandpass');
    if (s16 % 2 === 0) mNoise(t, 0.04, 8000, s16 % 4 === 2 ? 0.22 : 0.12, 'highpass');
    if (s16 === 14 && bar % 4 === 3) mNoise(t, 0.3, 6000, 0.2, 'highpass');
    // bass
    if (s16 % 2 === 0) {
      const deg = S.bass[(bar % 8)] ?? 0;
      mTone(mtof(S.root - 12 + deg + (s16 === 6 || s16 === 14 ? 12 : 0)), t, sixteenth * 1.8, 'sawtooth', 0.22, 300);
    }
    // arpeggio from bar 2 on
    if (bar >= 2) {
      const deg = S.bass[bar % 8] ?? 0;
      mTone(mtof(S.root + 12 + deg + S.arp[s16 % 8]), t, sixteenth * 0.9, 'square', 0.05, 2200);
    }
    // pad chord on the bar
    if (s16 === 0 && bar >= 4) for (const k of [0, 3, 7]) mTone(mtof(S.root + (S.bass[bar % 8] ?? 0) + k), t, sixteenth * 15, 'triangle', 0.05);
    nextBeat += sixteenth;
    step++;
  }
}

export function playMusic(n: number): void {
  audioInit();
  if (!ctx) return;
  song = n;
  step = 0;
  nextBeat = ctx.currentTime + 0.1;
  if (musicTimer === null) musicTimer = window.setInterval(schedule, 50);
}
export function stopMusic(): void {
  if (musicTimer !== null) clearInterval(musicTimer);
  musicTimer = null;
}

// ------------------------------------------------------------------ announcer

let lastSay = 0;
export function say(text: string, force = false): void {
  if (!settings.voice || typeof speechSynthesis === 'undefined') return;
  const now = performance.now();
  if (!force && now - lastSay < 2500) return;
  lastSay = now;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 1.15;
    u.pitch = 0.8;
    u.volume = 0.9;
    speechSynthesis.speak(u);
  } catch {
    /* no voice */
  }
}
