import { LOCK, WIND_DOWN } from '../render/uberPace';
// One run down a mountain: the riders, their physics and tricks, item boxes, items in flight, places and the clock.
// The same code runs every rider; `local` riders are simulated here (you, and the bots when you host), the others are
// moved by network snapshots (net/online.ts).
import type { Course, EventKind } from '../data/courses';
import { withGear } from '../data/gear';
import { riderById, UBER_BITS, withUberOrder, type Rider, type Stats, type UberPick } from '../data/riders';
import { GRAB_NAMES, GRAB_POINTS, resolveGrab, spinPoints, XTREME } from '../data/tricks';

/** seconds XTREME lasts after your last trick */
export const XTREME_HOLD = 15;
/**
 * How long the XTREME clock can hold once it has been lit for `age` seconds: 15 at first, down to 8 by half a minute
 * in and 6 by a minute, so keeping it lit gets harder the longer you have had it.
 */
export function xtremeCap(age: number): number {
  return Math.max(6, XTREME_HOLD - 7 * Math.min(1, age / 30) - Math.max(0, age - 30) / 15);
}
/** a trick worth this many points fills the XTREME clock right up; smaller ones fill their share of it */
export const XTREME_FULL = 6000;
import type { Looks } from '../data/cosmetics';
import { SKY_AIR, Track, rng, WALL } from './track';

export interface Input {
  steer: number;
  up: number;
  jump: boolean;
  grabs: number;
  boost: boolean;
  item: boolean;
  shove: boolean;
  /** a quick flick of the stick this step: -1, 0 or 1 (x: spin, y: flip, forward +) */
  flickX?: number;
  flickY?: number;
}
/**
 * Which way a spin turns for the stick: -1 (owner's choice) turns the rider the other way from before for the same
 * left or right. Held spins, chambered spins (off jumps and rails) and flicks all follow it.
 */
export const SPIN_WAY = -1;

export const noInput = (): Input => ({ steer: 0, up: 0, jump: false, grabs: 0, boost: false, item: false, shove: false, flickX: 0, flickY: 0 });

export type ItemKind = 'snowball' | 'mine' | 'avalanche' | 'yeti' | 'rocket' | 'shield' | 'blizzard' | 'rampage' | 'comet' | 'penguins' | 'moon' | 'portal' | 'decoy' | 'magnet';
export const ITEM_INFO: Record<ItemKind, { name: string; icon: string; tip: string }> = {
  snowball: { name: 'Snowball x3', icon: '❄️', tip: 'Fires forward and homes in a little' },
  mine: { name: 'Ice Patch', icon: '🧊', tip: 'Drops behind you' },
  avalanche: { name: 'Avalanche', icon: '⛄', tip: 'A giant snowball rolls down the whole course' },
  yeti: { name: 'Yeti Call', icon: '🦍', tip: 'A yeti jumps the leader' },
  rocket: { name: 'Rocket', icon: '🚀', tip: 'A huge burst of speed' },
  shield: { name: 'Bubble', icon: '🫧', tip: 'Blocks the next hit' },
  blizzard: { name: 'Blizzard', icon: '🌨️', tip: 'Whites out and slows everyone ahead' },
  rampage: { name: 'Yeti Rampage', icon: '🦶', tip: 'Last place only: become a giant yeti and flatten everyone at 150 km/h' },
  comet: { name: 'Frost Comet', icon: '☄️', tip: 'Arcs over everyone and lands on whoever is in 1st' },
  penguins: { name: 'Penguin Parade', icon: '🐧', tip: 'A line of penguins waddles across the trail ahead' },
  moon: { name: 'Moon Boots', icon: '🌙', tip: 'Low gravity: huge air for a while' },
  portal: { name: 'Snow Portal', icon: '🌀', tip: 'Last place only: swap places with a random rider ahead of you' },
  decoy: { name: 'Decoy Gem', icon: '🎁', tip: 'Leaders only: a fake mystery gem dropped behind you' },
  magnet: { name: 'Snow Magnet', icon: '🧲', tip: 'Drags you up to the rider ahead' },
};

export interface RState {
  idx: number;
  riderId: string;
  rider: Rider;
  name: string;
  outfit: number;
  gear: string;
  stats: Stats;
  local: boolean;
  human: boolean;
  bot: boolean;
  /** userId online, '' offline */
  owner: string;
  skill: number;
  s: number;
  x: number;
  y: number;
  vy: number;
  v: number;
  head: number;
  grounded: boolean;
  charge: number;
  airT: number;
  spin: number;
  spinV: number;
  spinHeld: boolean;
  flip: number;
  flipV: number;
  flipHeld: boolean;
  grab: number;
  grabsUsed: number[];
  grabTime: number;
  /** how long the grab held now has been held (it counts once this reaches GRAB_START) */
  grabHold: number;
  /** boost pressed while holding a grab: a tweak */
  tweak: boolean;
  tweakTime: number;
  /** the grab buttons last step (a grab started while boost was held, in XTREME, is an Uber) */
  grabIn: number;
  /** an Uber is being asked for: a moment to let the second button of a pair land (-1 = not waiting) */
  uberWait: number;
  /** every grab button pressed while an Uber is being asked for */
  uberBits: number;
  /** boost / X held last step */
  boostIn: boolean;
  /** crouched for a jump: where the stick is pointing (wind-up) */
  chSpin: number;
  chFlip: number;
  /** this jump was chambered: 0 no, 1 for spins, 2 for flips; and which way */
  chamber: number;
  chDir: number;
  /** a flip-chambered jump: the stick only twists the body a little (presentation) */
  twist: number;
  /** a stick flick still turning: radians of spin / flip left to add */
  flickSpin: number;
  flickFlip: number;
  /** riding switch: a skier going backwards, a snowboarder with the other foot forward. Landing an odd number of half
   * turns (180, 540, 900...) changes it; so does a quick tap back on the snow while switch (a turnaround). Nothing
   * else changes: steering, speeds and tricks all work exactly the same either way. */
  sw: boolean;
  /** presentation: radians of a turnaround on the snow still to show (eases to 0) */
  pivot: number;
  /** how long the stick has been held back on the snow (a short tap while switch turns you around) */
  backT: number;
  /** what this rider wears and their power looks */
  looks?: Looks;
  uber: number;
  uberT: number;
  /** an Uber was started this jump (bots do one a jump; people can go again once one ends) */
  uberUsed: boolean;
  /** seconds left getting the board or skis back on the feet after letting go of an Uber: touch down first, wipe out */
  uberDown: number;
  /** the Ubers finished this jump (let go of), and how far each got (0.75 and up; past 1 if held on) */
  uberRuns: { slot: number; p: number }[];
  crash: number;
  grind: number;
  grindT: number;
  /** balance on a rail: -1..1 (past either end you fall off; + is tipping right), and how fast it is tipping */
  bal: number;
  balV: number;
  /** just slipped off a rail: no catching one again for this long (seconds) */
  noRail: number;
  tally: Tally;
  fromRail: boolean;
  boost: number;
  boosting: boolean;
  letters: number;
  letterPts: number;
  xtreme: boolean;
  /** seconds of XTREME left: every landed trick or grind fills it back up, riding along drains it */
  xtremeT: number;
  /** how long XTREME has been lit (its clock holds less and less) */
  xtremeAge: number;
  item: ItemKind | null;
  ammo: number;
  roll: number;
  shield: number;
  spinout: number;
  rocket: number;
  blizz: number;
  shoveCd: number;
  /** a shove being thrown (seconds of the punch left, for the pose) and which side: -1 left, +1 right */
  shoveT: number;
  shoveDir: number;
  /** shove pressed, waiting for a left or right to say which way */
  shovePending: boolean;
  stumble: number;
  padCd: number;
  /** item effects running: a giant yeti, low gravity, pulled toward the rider ahead (seconds left) */
  rampage: number;
  moon: number;
  magnet: number;
  score: number;
  chain: number;
  lastLand: number;
  finished: boolean;
  finishT: number;
  place: number;
  /** presentation: how far through the current trick pose, wipeout tumble, etc. */
  lean: number;
  tumble: number;
  /** variety: how often each trick name was landed this run */
  seen: Map<string, number>;
  jumpWas: boolean;
  itemWas: boolean;
  shoveWas: boolean;
  /** online, a rider this game does not own (a proxy): the input its owner last reported, held to predict it */
  netIn?: Input;
  /** the input this rider was last stepped with (its owner sends it along with its state) */
  lastIn?: Input;
  /** online: where a proxy is drawn relative to where it is simulated, eased to zero after each correction */
  vis?: { s: number; x: number; y: number };
  /** bot brain memory */
  brain: { plan: number; spinDir: number; flipDir: number; grab: number; uber: number; tweakAt: number; targetX: number; itemWait: number; lane: number; swT: number };
}

export interface Proj {
  id: number;
  kind: 'snowball' | 'mine' | 'avalanche' | 'yeti' | 'comet' | 'penguin' | 'decoy';
  /** a comet's launch point and flight time */
  s0?: number;
  x0?: number;
  y0?: number;
  dur?: number;
  done?: boolean;
  owner: number;
  s: number;
  x: number;
  y: number;
  v: number;
  vx: number;
  ttl: number;
  r: number;
  target: number;
  /** an avalanche at a split: which of the two trails it took (0 left, 1 right) */
  lane?: number;
}

export type SimEvent =
  | { t: 'trick'; r: number; name: string; pts: number; uber: boolean; chain: number; book: string[] }
  | { t: 'crash'; r: number; lost: number }
  | { t: 'land'; r: number; hard: number }
  | { t: 'jump'; r: number }
  | { t: 'rail'; r: number }
  | { t: 'letter'; r: number; n: number }
  | { t: 'xtreme'; r: number }
  | { t: 'xtremeOff'; r: number }
  | { t: 'boxpick'; r: number }
  | { t: 'item'; r: number; item: ItemKind }
  | { t: 'fire'; r: number; item: ItemKind; proj?: Proj[]; target?: number }
  | { t: 'hit'; r: number; by: ItemKind | 'shove' | 'hazard'; blocked: boolean }
  | { t: 'pad'; r: number }
  | { t: 'finish'; r: number; place: number }
  | { t: 'bump'; r: number }
  | { t: 'slip'; r: number }
  | { t: 'uberStart'; r: number; name: string }
  | { t: 'boom'; r: number; s: number; x: number; y: number };

/** a rider's run in numbers, for the stats at the end (counted by the game that runs the rider) */
export interface Tally {
  /** the biggest single trick: its name and points */
  best: string;
  bestPts: number;
  tricks: number;
  ubers: number;
  /** bad landings and rocks (your own doing) */
  wipeouts: number;
  /** knocked down (or spun out) by someone else */
  downed: number;
  /** who did it: rider index -> times (a rider's knockdowns are everyone else's counts of them) */
  by: Record<number, number>;
  /** fell off a rail */
  slips: number;
  items: number;
  /** longest air and longest grind (seconds), top speed (m/s) */
  air: number;
  grind: number;
  top: number;
}
export const newTally = (): Tally => ({ best: '', bestPts: 0, tricks: 0, ubers: 0, wipeouts: 0, downed: 0, by: {}, slips: 0, items: 0, air: 0, grind: 0, top: 0 });

export interface Entrant {
  riderId: string;
  name: string;
  outfit: number;
  gear: string;
  local: boolean;
  human: boolean;
  bot: boolean;
  owner?: string;
  skill?: number;
  /** the stats the rider's spent upgrade points add (online, every player's own, passed on by the host) */
  up?: Partial<Stats>;
  looks?: Looks;
  /** which of the rider's Ubers each button does (see withUberOrder) */
  uberOrder?: UberPick[];
}

const G_AIR = 15;
/** Carnage: every this many trick points takes a second off your finishing time */
export const CARNAGE_PTS_PER_SEC = 10000;
/** a Carnage finishing time: the time, less a second for every 10,000 points */
export const carnageTime = (finishT: number, score: number): number => finishT - score / CARNAGE_PTS_PER_SEC;
/** how long a shove's punch takes (seconds) */
export const SHOVE_TIME = 0.4;
/** riding switch: a tap back on the snow shorter than this turns you around; tricks landed switch are worth this much more */
export const TURN_TAP = 0.25;
export const SWITCH_BONUS = 1.1;
/** how long reaching a grab takes: a grab only counts (points, a tweak) once it has been held this long */
export const GRAB_START = 0.3;
/** how far (metres) past its sides an avalanche's spray knocks riders down (the view draws the spray this wide) */
export const AVALANCHE_SPRAY = 2.5;

/**
 * Spin and flip speeds (radians a second) for a chambered jump; an unchambered one gets half. A starting rider with
 * the rental board is slow; the best rider with the best gear (Tricks 12) reaches about 80% of the old speeds.
 */
export function airRates(r: { stats: Stats }): { spin: number; flip: number } {
  const tr = r.stats.tricks;
  return { spin: 3.2 + tr * 0.55, flip: 2.6 + tr * 0.36 };
}
/** a jump's pop (m/s up) from how far the crouch was wound: almost nothing for a tap, 9.5 for a full half-second */
export function jumpPop(charge: number): number {
  return 9.5 * Math.pow(Math.max(0, Math.min(1, charge)), 1.4);
}
/** how fast an Uber plays (its listed time is divided by this): quicker for riders with more Tricks */
export function uberRate(st: Stats): number {
  // (Ubers take 15% longer than their listed time; after one the board or skis must be back on before touchdown)
  return (1.15 + st.tricks * 0.035) / UBER_SLOW;
}
/** how much longer an Uber takes than its listed time at the base rate */
export const UBER_SLOW = 1.15;
/** an Uber held on past 100% earns this much of its points again per extra 100% */
export const UBER_EXTRA = 0.6;
/** each Uber after the first in one jump multiplies the jump's Uber points: two short ones beat one long one */
export const UBER_COMBO = 0.5;
/** after letting go of an Uber, the board or skis take this long to fly back onto the feet (render/uberPace.ts shows
 * exactly that): touching down before then is a wipeout */
export const UBER_GEAR_BACK = WIND_DOWN * (1 - LOCK);
/** how much of a jump's lift a rider gets: a little for the low-Air starters, the full jump with Air 12 */
export function airScale(st: Stats): number {
  return 0.55 + st.air * 0.04;
}
const STAT = (s: Stats, k: keyof Stats) => s[k];

export class Sim {
  track: Track;
  course: Course;
  event: EventKind;
  items: boolean;
  riders: RState[] = [];
  projs: Proj[] = [];
  events: SimEvent[] = [];
  boxTaken: Float32Array[] = [];
  t = 0;
  /** seconds of countdown left (3..0); the clock runs once it is 0 */
  countdown = 3.6;
  clock = 0;
  timeLimit = 0;
  over = false;
  nextProj = 1;
  humanS = -1e9;
  rnd: () => number;
  /** called when a local rider fires something, so the network can tell everyone */
  onFire?: (e: SimEvent & { t: 'fire' }) => void;
  onHit?: (e: SimEvent & { t: 'hit' }, projId: number) => void;
  /** a hit on a rider someone else simulates (online): their game applies it */
  onRemoteHit?: (o: RState, by: ItemKind | 'shove' | 'hazard', from: RState | null, to?: { s: number; x: number; y: number }) => void;

  constructor(course: Course, event: EventKind, items: boolean, entrants: Entrant[], seed = 1) {
    this.course = course;
    this.event = event;
    // Carnage always has every item
    this.items = items || event === 'carnage';
    this.track = new Track(course, event, this.items);
    this.rnd = rng(seed);
    this.timeLimit = event === 'showoff' ? course.showoffTime : 0;
    this.boxTaken = this.track.boxes.map((b) => new Float32Array(b.xs.length));
    const n = entrants.length;
    entrants.forEach((e, i) => {
      const rider = withUberOrder(riderById(e.riderId), e.uberOrder);
      const row = Math.floor(i / 4);
      const col = i % 4;
      const x = (col - 1.5) * 3.2 + (row % 2) * 1.6;
      const s0 = 14 - row * 5;
      this.riders.push({
        idx: i,
        riderId: rider.id,
        rider,
        name: e.name,
        outfit: e.outfit,
        gear: e.gear,
        stats: withGear(rider.stats, e.gear, e.up),
        local: e.local,
        human: e.human,
        bot: e.bot,
        owner: e.owner ?? '',
        skill: e.skill ?? 0.6,
        s: s0,
        x,
        y: this.track.groundY(s0, x),
        vy: 0,
        v: 0,
        head: 0,
        grounded: true,
        charge: 0,
        airT: 0,
        spin: 0,
        spinV: 0,
        spinHeld: false,
        flip: 0,
        flipV: 0,
        flipHeld: false,
        grab: 0,
        grabsUsed: [],
        grabTime: 0,
        grabHold: 0,
        tweak: false,
        tweakTime: 0,
        grabIn: 0,
        uberWait: -1,
        uberBits: 0,
        boostIn: false,
        chSpin: 0,
        chFlip: 0,
        chamber: 0,
        chDir: 0,
        twist: 0,
        flickSpin: 0,
        flickFlip: 0,
        sw: false,
        pivot: 0,
        backT: 0,
        looks: e.looks,
        uber: -1,
        uberT: 0,
        uberUsed: false,
        uberDown: 0,
        uberRuns: [],
        crash: 0,
        grind: -1,
        grindT: 0,
        bal: 0,
        balV: 0,
        noRail: 0,
        tally: newTally(),
        fromRail: false,
        boost: 0.25,
        boosting: false,
        letters: 0,
        letterPts: 0,
        xtreme: false,
        xtremeT: 0,
        xtremeAge: 0,
        item: null,
        ammo: 0,
        roll: 0,
        shield: 0,
        spinout: 0,
        rocket: 0,
        blizz: 0,
        shoveCd: 0,
        shoveT: 0,
        shoveDir: 0,
        shovePending: false,
        stumble: 0,
        padCd: 0,
        rampage: 0,
        moon: 0,
        magnet: 0,
        score: 0,
        chain: 0,
        lastLand: -99,
        finished: false,
        finishT: 0,
        place: i + 1,
        lean: 0,
        tumble: 0,
        seen: new Map(),
        jumpWas: false,
        itemWas: false,
        shoveWas: false,
        brain: { plan: 0, spinDir: 1, flipDir: 0, grab: 1, uber: -1, tweakAt: 99, targetX: x, itemWait: 0, lane: 0, swT: 0 },
      });
    });
    void n;
  }

  emit(e: SimEvent): void {
    if (this.proxying) return;
    this.events.push(e);
  }

  // ------------------------------------------------------------------ the step

  step(dt: number, inputs: Map<number, Input>): void {
    this.t += dt;
    if (this.countdown > 0) {
      this.countdown -= dt;
      // hold the line, but let people pre-wind a jump and wiggle
      for (const r of this.riders) {
        const inp = inputs.get(r.idx);
        r.charge = inp?.jump ? Math.min(1, r.charge + dt * 2) : 0;
        r.lean += ((inp?.steer ?? 0) - r.lean) * Math.min(1, dt * 8);
      }
      return;
    }
    if (!this.over) this.clock += dt;
    this.humanS = -1e9;
    for (const r of this.riders) if (r.human && !r.finished && r.s > this.humanS) this.humanS = r.s;
    for (const r of this.riders) {
      if (r.local) this.stepRider(r, inputs.get(r.idx) ?? noInput(), dt);
      else if (r.netIn) this.stepProxy(r, dt);
    }
    this.collideRiders(dt);
    this.stepProjectiles(dt);
    this.places();
    if (this.timeLimit && this.clock >= this.timeLimit) {
      for (const r of this.riders) if (r.local && !r.finished) this.finish(r);
    }
  }

  private stepRider(r: RState, inp: Input, dt: number): void {
    r.lastIn = inp;
    if (!r.finished && r.v > r.tally.top) r.tally.top = r.v;
    if (r.finished) this.coast(r, dt);
    else this.ride(r, inp, dt);
  }
  /** true while stepping a proxy: it moves like any rider, but nothing it does counts (no events, items, gems, finish
   * or hits on anyone but the riders this game owns: those are decided here, as they are seen here) */
  proxying = false;
  /** step a rider owned elsewhere with the input its owner last sent, so it moves smoothly between their updates */
  stepProxy(r: RState, dt: number): void {
    this.proxying = true;
    try {
      const inp = r.netIn!;
      if (r.finished) this.coast(r, dt);
      else this.ride(r, inp, dt);
    } finally {
      this.proxying = false;
    }
  }

  private coast(r: RState, dt: number): void {
    r.v = Math.max(0, r.v - 14 * dt);
    r.s += r.v * dt;
    r.x *= 1 - dt;
    r.y = this.track.groundY(r.s, r.x);
    r.grounded = true;
    r.crash = 0;
    r.spin = r.flip = 0;
    r.grab = 0;
    r.uber = -1;
    r.uberRuns = [];
    r.uberDown = 0;
  }

  private ride(r: RState, inp: Input, dt: number): void {
    const T = this.track;
    const st = r.stats;
    let vmax = 25 + STAT(st, 'speed') * 1.0;
    if (r.bot) {
      vmax *= 0.9 + 0.1 * r.skill;
      // keep the pack near the people: bots far ahead ease off, bots far behind push
      if (this.humanS > -1e8) {
        const gap = r.s - this.humanS;
        if (gap > 60) vmax *= Math.max(0.86, 1 - (gap - 60) * 0.0012);
        else if (gap < -60) vmax *= Math.min(1.08, 1 + (-gap - 60) * 0.0008);
      }
    }
    const w = T.wAt(r.s);
    for (const k of ['shield', 'spinout', 'rocket', 'blizz', 'shoveCd', 'stumble', 'padCd', 'rampage', 'moon', 'magnet', 'noRail', 'shoveT'] as const) r[k] = Math.max(0, r[k] - dt);
    if (r.pivot) r.pivot -= Math.sign(r.pivot) * Math.min(Math.abs(r.pivot), 12 * dt);
    // XTREME only lasts while you keep tricking. The clock runs everywhere but on a rail, and it only goes out on the
    // snow, so a trick still in the air at zero lands in time to fill it back up
    if (r.xtreme) {
      r.xtremeAge += dt;
      if (r.grind < 0) r.xtremeT = Math.max(0, r.xtremeT - dt);
      r.xtremeT = Math.min(r.xtremeT, xtremeCap(r.xtremeAge));
      if (r.xtremeT <= 0 && r.grounded && r.grind < 0) {
        r.xtreme = false;
        r.letters = 0;
        r.letterPts = 0;
        this.emit({ t: 'xtremeOff', r: r.idx });
      }
    }
    if (r.rampage > 0) {
      this.rampageStep(r, dt);
      return;
    }
    if (r.roll > 0) {
      r.roll -= dt;
      if (r.roll <= 0) this.emit({ t: 'item', r: r.idx, item: r.item! });
    }

    // wiped out: tumble, slide, get back up
    if (r.crash > 0) {
      r.crash -= dt;
      r.tumble += dt;
      r.v = Math.max(4, r.v - 18 * dt);
      r.s += r.v * dt;
      r.y = T.groundY(r.s, r.x);
      r.grounded = true;
      r.vy = 0;
      if (r.crash <= 0) {
        r.tumble = 0;
        r.head = 0;
      }
      return;
    }

    // boost
    // boost works on the snow and on rails; in the air the button tweaks grabs and starts Ubers
    const wantBoost = inp.boost && r.uber < 0 && (r.grounded || r.grind >= 0);
    r.boosting = false;
    let boostAcc = 0;
    if (wantBoost && (r.xtreme || r.boost > 0.01) && r.spinout <= 0) {
      r.boosting = true;
      if (!r.xtreme) r.boost = Math.max(0, r.boost - dt * (0.42 - STAT(st, 'boost') * 0.022));
      boostAcc = 13;
    }
    if (r.rocket > 0) boostAcc = Math.max(boostAcc, 26);
    const cap = vmax + (r.boosting ? 5 + STAT(st, 'boost') * 0.4 : 0) + (r.rocket > 0 ? 12 : 0);

    // shove (a punch at whoever is beside you)
    // shove: press it with a left or right (either first) to punch whoever is beside you on that side; they go down.
    // Only on the snow, and not while crouched.
    if (inp.shove && !r.shoveWas) r.shovePending = true;
    if (!inp.shove) r.shovePending = false;
    const shoveSide = inp.steer > 0.3 ? 1 : inp.steer < -0.3 ? -1 : 0;
    if (r.shovePending && shoveSide && r.shoveCd <= 0 && r.grounded && !inp.jump && r.charge <= 0.05 && !this.proxying) {
      r.shovePending = false;
      r.shoveCd = 1.2;
      r.shoveT = SHOVE_TIME;
      r.shoveDir = shoveSide;
      for (const o of this.riders) {
        if (o === r || o.finished) continue;
        const dx = (o.x - r.x) * shoveSide;
        // (heights above each one's own snow: on a banked slope the snow beside you can be metres higher or lower)
        const up = (q: RState) => q.y - this.track.groundY(q.s, q.x);
        if (Math.abs(o.s - r.s) < 3 && dx > -0.4 && dx < 3.2 && Math.abs(up(o) - up(r)) < 1.6) {
          this.applyHit(o, 'shove', r);
          // landing a punch fills your boost right up
          r.boost = 1;
        }
      }
    }
    r.shoveWas = inp.shove;

    // items
    if (inp.item && !r.itemWas && r.item && r.roll <= 0 && !this.proxying) this.useItem(r);
    r.itemWas = inp.item;

    if (r.grind >= 0) this.rideRail(r, inp, dt, vmax, boostAcc);
    else if (r.grounded) this.rideGround(r, inp, dt, vmax, cap, boostAcc, w);
    else this.rideAir(r, inp, dt, w);

    // the sides of the course
    const lim = w + WALL;
    if (Math.abs(r.x) > lim) {
      r.x = Math.sign(r.x) * lim;
      this.glance(r, -Math.sign(r.x));
    }

    // the ridge between two trails is a wall too: ride up its foot and you're turned back into your trail
    const rg = T.ridge(r.s);
    if (rg.I > 1.5 && r.grind < 0) {
      const d = r.x - rg.c;
      const lim2 = rg.I * 0.72;
      const side = Math.sign(d || 1);
      const above = r.y - T.baseY(r.s, r.x);
      if (!r.grounded && Math.abs(d) < lim2) {
        // coming down over it out of the air: drift over into the nearer trail on the way down (as fast as it takes to
        // be clear by touchdown, up to a quick sidestep), never a snap of metres in one frame
        const fall = Math.max(0, -r.vy);
        const tLand = above > 0 ? (fall + Math.sqrt(fall * fall + 2 * G_AIR * above)) / G_AIR : 0;
        if (r.vy < 0 || above < 3) {
          const need = lim2 - Math.abs(d);
          const speed = Math.min(18, Math.max(4, need / Math.max(0.12, tLand - 0.1)));
          r.x += side * Math.min(need, speed * dt);
        }
      } else if (Math.abs(d) < lim2 && above < 1.5) {
        // riding into its foot you glance off; landed well up it (a short drop), you step off it quickly instead
        const need = lim2 - Math.abs(d);
        r.x += side * Math.min(need, 18 * dt);
        this.glance(r, side);
      }
    }

    // boost pads
    for (const p of T.pads) {
      if (Math.abs(p.s - r.s) < 2.2 && Math.abs(p.x - r.x) < 2.6 && r.grounded && r.padCd <= 0) {
        // a real kick: about 40 km/h more (past your top speed), and a top-up of boost
        r.v = Math.max(r.v, Math.min(cap + 11, r.v + 11));
        r.boost = Math.min(1, r.boost + 0.15);
        r.padCd = 0.5;
        this.emit({ t: 'pad', r: r.idx });
      }
    }
    // item boxes (a proxy's owner picks up its own)
    if (this.items && !this.proxying) {
      T.boxes.forEach((b, bi) => {
        if (Math.abs(b.s - r.s) > 2) return;
        b.xs.forEach((bx, k) => {
          if (this.boxTaken[bi][k] > this.t) return;
          if (Math.abs(bx - r.x) < 1.9 && r.y < T.baseY(b.s, bx) + 3.4) {
            this.boxTaken[bi][k] = this.t + 3;
            if (!r.item) {
              r.item = this.rollItem(r);
              r.ammo = r.item === 'snowball' ? 3 : 1;
              r.roll = 1.1;
            }
            this.emit({ t: 'boxpick', r: r.idx });
          }
        });
      });
    }
    // hazards
    for (const h of T.hazards) {
      if (Math.abs(h.s - r.s) < h.r + 0.6 && Math.abs(h.x - r.x) < h.r + 0.5 && r.y < T.baseY(h.s, h.x) + 2.2) {
        if (r.v > 14) this.applyHit(r, 'hazard', null);
        else {
          r.x += Math.sign(r.x - h.x || 1) * 0.6;
          r.v *= 0.8;
        }
      }
    }
    // finish
    if (r.s >= T.length && !this.proxying) this.reachBottom(r);
  }

  private rideGround(r: RState, inp: Input, dt: number, vmax: number, cap: number, boostAcc: number, w: number): void {
    const T = this.track;
    const st = r.stats;
    const grade = T.gradeAt(r.s);
    const charging = inp.jump && r.charge > 0.05;
    const tuck = !charging && inp.up > 0.3 && Math.abs(inp.steer) < 0.5;
    const brake = !charging && inp.up < -0.3;
    // the pull of the slope against drag that tops out near vmax on an average slope
    const pull = 9.8 * grade * 1.7;
    const drag = (9.8 * 0.21 * 1.7 + 2) / (vmax * vmax);
    // crouched low (a tuck, or winding up for a jump) cuts the wind: a little faster than standing up
    let acc = pull + 2 - drag * r.v * r.v * (tuck ? 0.85 : charging ? 0.9 : 1) - (brake ? 14 : 0) + boostAcc;
    if (r.spinout > 0) acc -= 16;
    if (r.magnet > 0) {
      let ahead: RState | null = null;
      for (const o of this.riders) if (o !== r && !o.finished && o.s > r.s && o.s - r.s < 160 && (!ahead || o.s < ahead.s)) ahead = o;
      if (ahead) {
        acc += 9;
        r.x += Math.max(-4 * dt, Math.min(4 * dt, ahead.x - r.x));
      }
    }
    if (r.blizz > 0) acc -= 5;
    if (r.stumble > 0) acc -= 8;
    // carving scrubs speed: less for a good edger
    const turnRate = 1.25 + STAT(st, 'edge') * 0.2 + (r.rider.discipline === 'ski' ? 0.25 : 0);
    // crouched for a jump you barely turn: the stick winds you up instead
    const steer = r.spinout > 0 ? Math.sin(this.t * 20) : charging ? inp.steer * 0.18 : inp.steer;
    if (charging) {
      r.chSpin += (inp.steer - r.chSpin) * Math.min(1, dt * 7);
      r.chFlip += (inp.up - r.chFlip) * Math.min(1, dt * 7);
    } else if (!inp.jump) {
      r.chSpin *= Math.max(0, 1 - dt * 6);
      r.chFlip *= Math.max(0, 1 - dt * 6);
    }
    // riding switch, a quick tap back (under a quarter second) turns you around to face forward again: a short brake,
    // nothing more. Held longer it is just braking; riding forward, a tap back is only a tap of the brake.
    // (a press that began in the air, or with jump held to wind up a back flip, never counts)
    if (inp.jump) r.backT = TURN_TAP;
    else if (inp.up < -0.3) r.backT += dt;
    else {
      if (r.sw && r.backT > 0 && r.backT < TURN_TAP && r.spinout <= 0) this.turnAround(r);
      r.backT = 0;
    }
    r.head += steer * turnRate * dt;
    // the board settles back toward the fall line
    r.head -= r.head * (inp.steer === 0 ? 2.2 : 0.6) * dt;
    r.head = Math.max(-1.25, Math.min(1.25, r.head));
    // turning across the hill scrubs speed, less as you slow down, so you can never grind to a halt sideways
    acc -= Math.abs(r.head) * Math.abs(r.head) * (9 - STAT(st, 'edge') * 0.55) * Math.min(1, r.v / 10);
    r.v = Math.max(0, r.v + acc * dt);
    if (r.v > cap) r.v += (cap - r.v) * Math.min(1, dt * 2.5);
    r.lean += (steer - r.lean) * Math.min(1, dt * 7);

    // a pre-wound jump: crouch while holding, pop on release
    let pop = 0;
    const airK = airScale(st) * (r.moon > 0 ? 1.3 : 1);
    let charged = 0;
    // the crouch winds up over half a second: a tap barely leaves the snow, a full crouch is a full jump
    if (inp.jump) r.charge = Math.min(1, r.charge + dt * 2);
    else if (r.jumpWas && r.charge > 0) {
      pop = jumpPop(r.charge) * airK;
      charged = r.charge;
      r.charge = 0;
    }
    r.jumpWas = inp.jump;

    const prevY = r.y;
    const rampBefore = T.rampH(r.s, r.x);
    const sPrev = r.s;
    r.s += r.v * Math.cos(r.head) * dt;
    r.x += r.v * Math.sin(r.head) * dt;
    const gy = T.groundY(r.s, r.x);
    // how fast the ground under us rises or falls as we go down the course, measured where we are across it now: a
    // step up onto a ramp's side (clipping it at the last moment) is not climbing its face, so it can never launch
    // you higher than riding it dead on
    const gvy = Math.max(-40, Math.min(r.v * 0.75, (gy - T.groundY(sPrev, r.x)) / dt));
    // the ground falls away faster than gravity can follow (a ramp lip, a crest): we fly
    const follow = prevY + r.vy * dt - 0.5 * G_AIR * dt * dt;
    // only a ramp's lip (or the jump button) puts you in the air; anywhere else you stay on the snow, over crests too
    const offLip = rampBefore > 0.25 && gy < follow - 0.12;
    if (pop > 0 || offLip) {
      // still crouched at the lip: it counts as letting go right there
      if (pop === 0 && inp.jump && r.charge > 0.2) {
        pop = jumpPop(r.charge) * airK;
        charged = r.charge;
        r.charge = 0;
      }
      r.grounded = false;
      const lift = pop > 0 ? Math.max(r.vy, gvy * 0.6) + pop : r.vy;
      r.vy = lift > 0 ? lift * airK : lift;
      r.y = Math.max(prevY, gy);
      this.takeOff(r);
      this.chamberJump(r, charged);
      this.emit({ t: 'jump', r: r.idx });
      return;
    }
    r.y = gy;
    r.vy = gvy;
    // rails: ride onto one's low start, or hop on if you jump next to one
    if (T.rails.length) this.tryRail(r, true, inp.jump);
    void w;
  }

  /** riding switch, turn back round to face forward (on the snow) */
  turnAround(r: RState): void {
    r.sw = false;
    // the turn is shown over a moment, toward the way you are leaning
    r.pivot = (r.lean < 0 ? -1 : 1) * Math.PI;
  }

  /** let go of an Uber (75% or more done): it counts when you land, and you can start another */
  private endUber(r: RState): void {
    if (r.uber < 0) return;
    r.uberRuns.push({ slot: r.uber, p: r.uberT / r.rider.ubers[r.uber].time });
    r.uber = -1;
    r.uberT = 0;
    r.uberDown = UBER_GEAR_BACK;
  }

  /** a chambered jump (off the snow or a rail): wound up with the stick while crouched, it leaves already turning */
  private chamberJump(r: RState, charged: number): void {
    if (charged > 0.25 && Math.max(Math.abs(r.chFlip), Math.abs(r.chSpin)) > 0.5) {
      const rates = airRates(r);
      if (Math.abs(r.chFlip) >= Math.abs(r.chSpin)) {
        r.chamber = 2;
        r.chDir = Math.sign(r.chFlip);
        r.flipV = r.chDir * rates.flip;
      } else {
        r.chamber = 1;
        r.chDir = SPIN_WAY * Math.sign(r.chSpin);
        r.spinV = r.chDir * rates.spin;
      }
    }
    r.chSpin = r.chFlip = 0;
  }

  private takeOff(r: RState): void {
    r.airT = 0;
    r.backT = TURN_TAP;
    r.spin = 0;
    r.flip = 0;
    r.spinV = 0;
    r.flipV = 0;
    r.grab = 0;
    r.grabHold = 0;
    r.grabsUsed = [];
    r.grabTime = 0;
    r.uber = -1;
    r.uberT = 0;
    r.uberUsed = false;
    r.uberRuns = [];
    r.uberDown = 0;
    r.tweak = false;
    r.tweakTime = 0;
    r.chamber = 0;
    r.chDir = 0;
    r.twist = 0;
    r.uberWait = -1;
    r.flickSpin = r.flickFlip = 0;
  }

  private rideAir(r: RState, inp: Input, dt: number, w: number): void {
    const T = this.track;
    const st = r.stats;
    r.airT += dt;
    const floaty = (1.12 - STAT(st, 'air') * 0.02) * (r.moon > 0 ? 0.45 : 1);
    r.vy -= G_AIR * floaty * dt;
    r.s += r.v * Math.cos(r.head) * dt;
    r.x += (r.v * Math.sin(r.head) + inp.steer * (r.uber >= 0 ? 0 : 1.5)) * dt;
    r.v -= r.v * 0.02 * dt;
    r.y += r.vy * dt;
    if (!r.fromRail) r.head -= r.head * 1.2 * dt;
    // coming down after a mega jump with Air enough for the sky rails, you drift over onto the nearest one
    if (r.vy < 0 && r.stats.air >= SKY_AIR && T.skyRails.length) {
      for (const rl of T.skyRails) {
        if (r.s < rl.s0 - 40 || r.s > rl.s1 - 6) continue;
        const dx = T.railX(rl, Math.max(r.s, rl.s0)) - r.x;
        if (Math.abs(dx) < 7) {
          r.x += Math.max(-3.5 * dt, Math.min(3.5 * dt, dx));
          break;
        }
      }
    }

    // uber: XTREME lit, boost held, then a grab button
    const tr = STAT(st, 'tricks');
    const g = resolveGrab(inp.grabs);
    const grabStarted = g !== 0 && r.grabIn === 0;
    r.grabIn = g;
    // XTREME lit: X and a grab together call an Uber, whichever was pressed first (after it, X + a grab is a tweak again)
    const boostStarted = inp.boost && !r.boostIn;
    r.boostIn = inp.boost;
    // after an Uber nothing new starts until the board or skis are back on the feet; buttons held through that start
    // the next move the moment they are
    const gearBack = r.uberDown > 0 && r.uberDown <= dt;
    if (r.xtreme && r.uber < 0 && r.uberWait < 0 && (r.uberDown <= 0 || gearBack) && inp.boost && (inp.grabs & 15) && (grabStarted || boostStarted || gearBack)) {
      r.uberWait = 0.1;
      r.uberBits = 0;
    }
    if (r.uberWait >= 0) {
      r.uberBits |= inp.grabs & 15;
      r.uberWait -= dt;
      if (r.uberWait < 0) {
        // X + L1, R1, L2, R2, L1+L2, R1+R2 or L2+R2 (L1+R1 stays a grab); every button pressed in that moment counts
        const b = r.uberBits;
        const slot = (b & 5) === 5 && !(b & 10) ? 4 : (b & 10) === 10 && !(b & 5) ? 5 : UBER_BITS.indexOf(b);
        if (slot >= 0 && slot < UBER_BITS.length && r.rider.ubers[slot]) {
          r.uber = slot;
          r.uberT = 0;
          r.uberUsed = true;
          r.uberDown = 0;
          r.grab = 0;
          r.grabsUsed = [];
          this.emit({ t: 'uberStart', r: r.idx, name: r.rider.ubers[slot].name });
        }
      }
    }
    if (r.uberDown > 0) r.uberDown = Math.max(0, r.uberDown - dt);
    if (r.uber >= 0) {
      // it always plays to 100% (let go before then and it finishes itself); hold its buttons past 100% for more points,
      // and let go to end it. Still in it when you touch down is a wipeout: an Uber only lands once it is done.
      r.uberT += dt * uberRate(st);
      const bits = UBER_BITS[r.uber];
      const held = (inp.grabs & bits) === bits;
      if (!held && r.uberT >= r.rider.ubers[r.uber].time) this.endUber(r);
    }
    // spins and flips work the same with or without an Uber going: hold to keep turning, let go and it finishes to the
    // next clean landing (an Uber never stops a spin or flip you are in)
    {
      // how fast: the rider's tricks stat, and whether the jump was chambered
      const rates = airRates(r);
      let spinRate = rates.spin;
      let flipRate = rates.flip;
      if (r.chamber === 2) spinRate = 0;
      else if (r.chamber === 1) flipRate *= 0.35;
      else {
        spinRate *= 0.5;
        flipRate *= 0.5;
      }
      // after a flip wind-up the stick only twists the body a little
      r.twist += ((r.chamber === 2 ? inp.steer * 0.55 : 0) - r.twist) * Math.min(1, dt * 6);
      // spins: hold left/right; let go and it finishes to the next half turn
      if (spinRate > 0 && Math.abs(inp.steer) > 0.3 && !r.flickSpin && !inp.flickX) {
        r.spinV = SPIN_WAY * Math.sign(inp.steer) * spinRate;
        r.spinHeld = true;
      } else if (r.spinHeld) {
        r.spinHeld = false;
      }
      if (r.spinV !== 0) {
        const next = r.spin + r.spinV * dt;
        if (!r.spinHeld) {
          const target = r.spinV > 0 ? Math.ceil(r.spin / Math.PI - 0.02) * Math.PI : Math.floor(r.spin / Math.PI + 0.02) * Math.PI;
          if ((r.spinV > 0 && next >= target) || (r.spinV < 0 && next <= target)) {
            r.spin = target;
            r.spinV = 0;
          } else r.spin = next;
        } else r.spin = next;
      }
      if (r.spinV !== 0 && !r.spinHeld) r.spinV = Math.sign(r.spinV) * Math.max(spinRate, rates.spin * 0.5);
      // flips: hold up (front) or down (back); let go and it finishes the turn
      if (Math.abs(inp.up) > 0.5 && !r.flickFlip && !inp.flickY) {
        r.flipV = Math.sign(inp.up) * flipRate;
        r.flipHeld = true;
      } else if (r.flipHeld) r.flipHeld = false;
      if (r.flipV !== 0) {
        const next = r.flip + r.flipV * dt;
        if (!r.flipHeld) {
          const target = r.flipV > 0 ? Math.ceil(r.flip / (2 * Math.PI) - 0.02) * 2 * Math.PI : Math.floor(r.flip / (2 * Math.PI) + 0.02) * 2 * Math.PI;
          if ((r.flipV > 0 && next >= target) || (r.flipV < 0 && next <= target)) {
            r.flip = target;
            r.flipV = 0;
          } else r.flip = next;
        } else r.flip = next;
      }
      // a flick of the stick: a quick quarter turn, or straight onto the next clean landing when that is closer
      if (inp.flickX) this.flick(r, 'spin', SPIN_WAY * inp.flickX);
      if (inp.flickY) this.flick(r, 'flip', inp.flickY);
      const fr = 11 * dt;
      if (r.flickSpin) {
        const d = Math.sign(r.flickSpin) * Math.min(Math.abs(r.flickSpin), fr);
        r.spin += d;
        r.flickSpin -= d;
      }
      if (r.flickFlip) {
        const d = Math.sign(r.flickFlip) * Math.min(Math.abs(r.flickFlip), fr);
        r.flip += d;
        r.flickFlip -= d;
      }
      // grabs, and X / boost while holding one tweaks it (not while an Uber is being called or done: its buttons are the Uber)
      // A grab takes a moment to reach (GRAB_START): only once it is in does it count, so a tap of a grab button
      // scores nothing, and only then can it be tweaked. Changing grabs starts the reach again.
      if (r.uber < 0) {
        const ng = r.uberWait >= 0 || r.uberDown > 0 ? 0 : g;
        if (ng !== r.grab) r.grabHold = 0;
        r.grab = ng;
        if (r.grab) r.grabHold += dt;
        const inGrab = r.grab !== 0 && r.grabHold >= GRAB_START;
        r.tweak = inGrab && inp.boost;
        if (inGrab) {
          if (!r.grabsUsed.includes(r.grab)) r.grabsUsed.push(r.grab);
          r.grabTime += dt;
          if (r.tweak) r.tweakTime += dt;
        }
      }
    }
    // rails catch you on the way down
    if (r.vy < 0) this.tryRail(r, false);
    if (r.grind >= 0) return;

    const gy = T.groundY(r.s, r.x);
    if (r.y <= gy) this.land(r, gy);
    void w;
  }

  /** brushing a wall or the ridge between trails: you glance off it. Only the part of your speed going into the wall
   * is lost (a head-on hit costs at most a fifth), and sliding along it costs nothing, so a wall never stops you. */
  private glance(r: RState, away: number): void {
    if (Math.sign(r.head) !== -away) return;
    const into = Math.abs(r.head);
    r.v *= Math.max(0.8, Math.cos(into));
    r.head = away * into * 0.3;
    if (r.grounded && into > 0.12) this.emit({ t: 'bump', r: r.idx });
  }

  /** onto a rail: ride onto its low start, jump next to it, or come down on it. A rail never knocks you over: if you
   * would not land cleanly (mid-spin, mid-Uber) you just pass by it. */
  /** a stick flick: finish the rotation if a clean landing is within a quarter turn that way, else add a quarter turn */
  private flick(r: RState, axis: 'spin' | 'flip', dir: number): void {
    const unit = axis === 'spin' ? Math.PI : Math.PI * 2;
    const cur = axis === 'spin' ? r.spin + r.flickSpin : r.flip + r.flickFlip;
    const next = dir > 0 ? Math.ceil(cur / unit + 1e-6) * unit : Math.floor(cur / unit - 1e-6) * unit;
    const gap = next - cur;
    const add = Math.abs(gap) <= Math.PI / 2 + 0.35 ? gap : (dir * Math.PI) / 2;
    if (axis === 'spin') {
      r.flickSpin += add;
      if (Math.abs(gap) <= Math.PI / 2 + 0.35) {
        r.spinV = 0;
        r.spinHeld = false;
      }
    } else {
      r.flickFlip += add;
      if (Math.abs(gap) <= Math.PI / 2 + 0.35) {
        r.flipV = 0;
        r.flipHeld = false;
      }
    }
  }

  private tryRail(r: RState, fromGround: boolean, jumping = false): void {
    if (r.noRail > 0) return;
    const T = this.track;
    for (let i = 0; i < T.rails.length; i++) {
      const rl = T.rails[i];
      if (r.s < rl.s0 || r.s > rl.s1 - 4) continue;
      // sky rails: only from the air, and only for a rider who flies high enough
      if (rl.sky && (fromGround || r.stats.air < SKY_AIR)) continue;
      const rx = T.railX(rl, r.s);
      if (Math.abs(rx - r.x) > (fromGround ? 1.0 : 1.6)) continue;
      const ry = T.railY(rl, r.s);
      const onStart = r.s - rl.s0 < 6;
      if (fromGround ? onStart || jumping : r.y < ry + 1.4 && r.y > ry - 1.0) {
        if (!fromGround) {
          // coming down on a rail catches you: a spin or flip still turning is squared up onto it (SSX-style
          // forgiving). Only an unfinished Uber, or arriving upside down, falls past it.
          const flipErr = Math.abs(r.flip + r.flickFlip - Math.round((r.flip + r.flickFlip) / (2 * Math.PI)) * 2 * Math.PI);
          // still in an Uber (not let go of): you fall past it
          if (r.uber >= 0 || flipErr > 1.25) continue;
          r.spin = Math.round((r.spin + r.flickSpin) / Math.PI) * Math.PI;
          r.flip = Math.round((r.flip + r.flickFlip) / (2 * Math.PI)) * 2 * Math.PI;
          r.spinV = r.flipV = 0;
          r.spinHeld = r.flipHeld = false;
          r.flickSpin = r.flickFlip = 0;
          this.land(r, ry, true);
        }
        if (r.crash > 0) return;
        r.grind = i;
        r.grindT = 0;
        r.grounded = false;
        // you come onto it a little off balance (the way the rail's wobble first pushes you, or the side you came from)
        r.bal = Math.max(-0.4, Math.min(0.4, (r.x - rx) * 0.25 + (Math.sin(i * 1.3 + r.idx * 1.9) >= 0 ? 0.15 : -0.15)));
        r.balV = 0;
        // still crouched (wound up) from the snow: you stay crouched on the rail until you let go, and pop off with it.
        // Coming down on a rail from the air there is no crouch (landing took it).
        r.jumpWas = true;
        if (!fromGround) r.charge = r.chSpin = r.chFlip = 0;
        r.x = rx;
        r.y = ry;
        r.head = T.railHead(rl, r.s);
        this.emit({ t: 'rail', r: r.idx });
        return;
      }
    }
  }

  private rideRail(r: RState, inp: Input, dt: number, vmax: number, boostAcc: number): void {
    const T = this.track;
    const rl = T.rails[r.grind];
    r.grindT += dt;
    const grade = T.gradeAt(r.s);
    r.v = Math.min(vmax + 4, r.v + (9.8 * grade * 1.4 + boostAcc * 0.5 - 1) * dt);
    r.s += r.v * dt;
    r.x = T.railX(rl, r.s);
    r.y = T.railY(rl, r.s);
    // facing along the rail, so hopping off a slanted rail carries on its line (and comes back down on it)
    r.head = T.railHead(rl, r.s);
    // grinding builds boost and points
    r.boost = Math.min(1, r.boost + dt * 0.18);
    this.addLetterPts(r, dt * 400);
    // jump off the way you jump off the snow: press to crouch (still grinding), wind up a spin or flip with the stick,
    // let go to pop off already turning. The end of the rail counts as letting go.
    const crouching = inp.jump && (r.charge > 0 || !r.jumpWas);
    if (crouching) {
      r.charge = Math.min(1, r.charge + dt * 2);
      r.chSpin += (inp.steer - r.chSpin) * Math.min(1, dt * 7);
      r.chFlip += (inp.up - r.chFlip) * Math.min(1, dt * 7);
    }
    // balance: you keep tipping one way or the other (a wobble, and the further over the faster you go), more so the
    // longer you grind; steer against it to stay up. Stability makes it easier; crouched to jump off you are steadier
    // (the stick still balances you, and winds your trick too).
    const g = r.grindT;
    const steady = crouching ? 0.4 : 1;
    const tip = (7.0 - STAT(r.stats, 'stability') * 0.45) * (1 + Math.min(1, g / 6) * 0.5) * steady;
    // the wobble starts out pushing the way you came on tipping, and changes its mind every second or so
    const ph = r.grind * 1.3 + r.idx * 1.9;
    const wobble = (Math.cos(g * 2.3) * Math.sign(Math.sin(ph) || 1) * 1.1 + Math.sin(g * 5.3 + ph) * 0.55) * steady;
    // the stick balances you crouched too, 30% more gently (it is also winding your trick)
    r.balV += (r.bal * tip + wobble + inp.steer * 6.5 * (crouching ? 0.7 : 1)) * dt;
    r.balV *= Math.exp(-0.9 * dt);
    r.bal += r.balV * dt;
    r.lean = r.bal * 0.9 + Math.sin(this.t * 9) * 0.06;
    if (Math.abs(r.bal) >= 1) {
      this.slipOff(r);
      return;
    }
    let released = !inp.jump && r.jumpWas && r.charge > 0;
    // a quick press that hopped you onto the rail, let go straight away and not wound: you stay on and grind
    if (released && r.grindT < 0.25 && Math.max(Math.abs(r.chSpin), Math.abs(r.chFlip)) < 0.5) {
      released = false;
      r.charge = 0;
      r.chSpin = r.chFlip = 0;
    }
    const off = r.s >= rl.s1 || released;
    r.jumpWas = inp.jump;
    if (off) {
      const pts = Math.round(200 + r.grindT * 350);
      const book = ['r-grind'];
      if (r.grindT >= 3) book.push('r-long');
      const charged = r.charge;
      if (!this.proxying) r.tally.grind = Math.max(r.tally.grind, r.grindT);
      r.charge = 0;
      r.grind = -1;
      r.grounded = false;
      // a wound-up pop goes higher than a tap, so a chambered spin has the air to come round; riding off the end
      // without jumping just drops you down onto the snow
      r.vy = charged > 0 ? 6.5 + jumpPop(charged) * 0.5 * airScale(r.stats) : 0;
      this.takeOff(r);
      this.chamberJump(r, charged);
      r.fromRail = true;
      this.bank(r, `${r.sw ? 'Switch ' : ''}${r.grindT >= 3 ? 'Long ' : ''}Rail Grind`, r.sw ? Math.round(pts * SWITCH_BONUS) : pts, book, false);
      if (charged > 0) this.emit({ t: 'jump', r: r.idx });
      else {
        // a rail that ends at the snow: step straight down onto it and ride on
        const gy = T.groundY(r.s, r.x);
        // leave going down the slope with it (not level, which floats you out over the falling hill)
        r.vy = Math.min(0, (T.groundY(r.s + r.v * 0.1, r.x) - gy) / 0.1);
        if (r.y - gy < 0.7) {
          r.y = gy;
          r.grounded = true;
          r.fromRail = false;
        }
      }
    }
  }

  /** lost your balance on a rail: you slip off its side, lose that grind and your trick chain, and stumble */
  private slipOff(r: RState): void {
    const side = Math.sign(r.bal) || 1;
    r.grind = -1;
    r.grounded = false;
    r.charge = 0;
    r.chSpin = r.chFlip = 0;
    this.takeOff(r);
    r.fromRail = false;
    r.x += side * 0.9;
    // falling away from it, and not caught by it again on the way down
    r.head += side * 0.3;
    r.noRail = 0.8;
    r.vy = 1.5;
    r.v *= 0.85;
    r.chain = 0;
    r.stumble = 0.9;
    r.bal = r.balV = 0;
    if (!this.proxying) r.tally.slips++;
    this.emit({ t: 'slip', r: r.idx });
  }

  private land(r: RState, gy: number, onRail = false): void {
    const st = r.stats;
    const tol = 0.5 + STAT(st, 'stability') * 0.045;
    r.flickSpin = r.flickFlip = 0;
    const spinErr = Math.abs(r.spin - Math.round(r.spin / Math.PI) * Math.PI);
    const flipErr = Math.abs(r.flip - Math.round(r.flip / (2 * Math.PI)) * 2 * Math.PI);
    // still in an Uber at touchdown, or the board or skis not yet back on the feet after one: a wipeout
    const inUber = r.uber >= 0 || r.uberDown > 0;
    const grabbing = !onRail && r.grab !== 0 && STAT(st, 'stability') < 7;
    const bad = spinErr > tol || flipErr > tol * 1.1 || inUber || grabbing;
    r.y = gy;
    r.grounded = !onRail;
    // landing takes the crouch away: to jump again you wind up again from nothing
    r.charge = 0;
    // (the stick still held back from a back flip is not a tap back on the snow)
    r.backT = TURN_TAP;
    r.chSpin = r.chFlip = 0;
    const hard = Math.min(1, Math.max(0, -r.vy / 22));
    r.vy = 0;
    if (bad && r.airT > 0.15) {
      if (!this.proxying) r.tally.wipeouts++;
      this.wipeout(r);
      return;
    }
    if (!this.proxying && !onRail) r.tally.air = Math.max(r.tally.air, r.airT);
    // took off riding switch: these are switch tricks
    const wasSw = r.sw;
    // an odd number of half turns lands you facing the other way: ride on switch (or back out of it)
    if (Math.abs(Math.round(r.spin / Math.PI)) % 2 === 1) r.sw = !r.sw;
    // the tricks of this jump
    const parts: string[] = [];
    const book: string[] = [];
    let pts = 0;
    const spinDeg = Math.round(Math.abs(r.spin) / Math.PI) * 180;
    const flips = Math.round(Math.abs(r.flip) / (2 * Math.PI));
    // every Uber of this jump: held past 100% earns more, and more than one in a jump multiplies them all (two at 125%
    // are worth more than one held to 250%)
    const ubers = r.uberRuns.length > 0;
    let uberPts = 0;
    const uberNames: string[] = [];
    for (const run of r.uberRuns) {
      const u = r.rider.ubers[run.slot];
      uberPts += u.points * (1 + Math.max(0, run.p - 1) * UBER_EXTRA);
      uberNames.push(u.name);
      book.push(u.id ?? `u${u.ix ?? run.slot}`);
    }
    if (uberNames.length > 1) parts.push(`${['', '', 'Double', 'Triple', 'Quadruple'][uberNames.length] ?? 'Mega'} Uber (${uberNames.join(' + ')})`);
    else if (uberNames.length) parts.push(uberNames[0]);
    pts += Math.round(uberPts * (1 + (r.uberRuns.length - 1) * UBER_COMBO));
    if (flips > 0) {
      const dir = r.flip > 0 ? 'Front' : 'Back';
      const cork = spinDeg >= 540;
      parts.push(cork ? `${flips > 1 ? 'Double ' : ''}Cork` : `${flips === 1 ? '' : flips === 2 ? 'Double ' : 'Triple '}${dir} Flip`);
      pts += 500 * flips * flips + (cork ? 600 : 0);
      book.push(flips >= 3 ? 'f-triple' : flips === 2 ? (dir === 'Front' ? 'f-dfront' : 'f-dback') : dir === 'Front' ? 'f-front' : 'f-back');
      if (flips >= 2) book.push(dir === 'Front' ? 'f-front' : 'f-back');
      if (cork) book.push('f-cork');
    }
    if (spinDeg >= 180) {
      const side = r.rider.discipline === 'board' ? (r.spin > 0 ? 'Backside ' : 'Frontside ') : '';
      parts.push(`${side}${spinDeg}`);
      pts += spinPoints(Math.min(spinDeg, 1440)) + Math.max(0, spinDeg - 1440) * 2;
      book.push(`s${Math.min(1440, spinDeg)}`);
      if (r.fromRail) book.push('r-spin');
    }
    const tweaked = r.tweakTime > 0.15;
    r.grabsUsed.forEach((g, i) => {
      parts.push(`${tweaked && i === r.grabsUsed.length - 1 ? 'Tweaked ' : ''}${GRAB_NAMES[r.rider.discipline][g] ?? 'Grab'}`);
      pts += GRAB_POINTS[g] ?? 150;
      book.push(`g${g}`);
    });
    pts += Math.round(r.grabTime * 260);
    if (tweaked) {
      pts += 250 + Math.round(r.tweakTime * 500);
      book.push('g-tweak');
    }
    r.fromRail = false;
    if (pts > 0 && r.airT > 0.25) {
      pts = Math.round(pts * (1 + r.stats.tricks * 0.03) * (wasSw ? SWITCH_BONUS : 1));
      this.bank(r, (wasSw ? 'Switch ' : '') + parts.join(' + '), pts, book, ubers);
    }
    r.spin = r.flip = 0;
    r.spinV = r.flipV = 0;
    r.grab = 0;
    r.uber = -1;
    r.uberRuns = [];
    r.uberDown = 0;
    r.tweak = false;
    r.twist = 0;
    r.chamber = 0;
    this.emit({ t: 'land', r: r.idx, hard });
  }

  /** points are banked: variety, chains, boost, the XTREME letters */
  private bank(r: RState, name: string, base: number, book: string[], uber: boolean): void {
    const seen = r.seen.get(name) ?? 0;
    r.seen.set(name, seen + 1);
    const variety = Math.max(0.3, 1 - seen * 0.2);
    const chain = this.t - r.lastLand < 2.6 ? r.chain + 1 : 0;
    r.chain = chain;
    r.lastLand = this.t;
    const mult = 1 + Math.min(chain, 8) * 0.25;
    const pts = Math.round(base * variety * mult);
    r.score += pts;
    // a trick refills the XTREME clock by how big it was: a quick rail tap barely moves it, an Uber with a double flip
    // fills it right up
    if (r.xtreme) {
      const cap = xtremeCap(r.xtremeAge);
      r.xtremeT = Math.min(cap, r.xtremeT + cap * Math.min(1, pts / XTREME_FULL));
    }
    r.boost = Math.min(1, r.boost + pts * 0.00011 * (0.6 + r.stats.boost * 0.07));
    this.addLetterPts(r, pts);
    if (!this.proxying) {
      const T = r.tally;
      T.tricks++;
      if (uber) T.ubers++;
      if (pts > T.bestPts) {
        T.bestPts = pts;
        T.best = name;
      }
    }
    this.emit({ t: 'trick', r: r.idx, name, pts, uber, chain, book });
  }

  private addLetterPts(r: RState, pts: number): void {
    if (r.xtreme) return;
    r.letterPts += pts * (0.7 + r.stats.boost * 0.05);
    while (r.letterPts >= 3800 && r.letters < XTREME.length) {
      r.letterPts -= 3800;
      r.letters++;
      this.emit({ t: 'letter', r: r.idx, n: r.letters });
      if (r.letters >= XTREME.length) {
        r.xtreme = true;
        r.xtremeT = XTREME_HOLD;
        r.xtremeAge = 0;
        r.boost = 1;
        this.emit({ t: 'xtreme', r: r.idx });
      }
    }
  }

  private wipeout(r: RState): void {
    const lost = 0;
    // you get back up facing forward
    r.sw = false;
    r.pivot = 0;
    r.crash = 1.6 - r.stats.stability * 0.06;
    r.tumble = 0;
    r.grounded = true;
    r.grind = -1;
    r.spin = r.flip = 0;
    r.spinV = r.flipV = 0;
    r.grab = 0;
    r.uber = -1;
    r.uberRuns = [];
    r.uberDown = 0;
    r.chain = 0;
    r.v *= 0.45;
    if (r.xtreme) {
      r.xtreme = false;
      r.letters = 0;
      r.letterPts = 0;
      r.boost = Math.min(r.boost, 0.3);
    } else {
      r.letters = Math.max(0, r.letters - 1);
    }
    this.emit({ t: 'crash', r: r.idx, lost });
  }

  // ------------------------------------------------------------------ items

  /**
   * What a mystery gem gives: the further back you are, the stronger. p runs from 0 (1st) to 1 (last). Leaders only
   * ever get the weak stuff (and the Decoy Gem is theirs alone); the very back gets the Yeti Rampage and the Snow
   * Portal, which nobody else can roll.
   */
  private rollItem(r: RState): ItemKind {
    const n = this.riders.length;
    const p = n > 1 ? (r.place - 1) / (n - 1) : 0.5;
    const front = p <= 0.2;
    const back = n >= 3 && p >= 0.8;
    const table: [ItemKind, number][] = [
      ['snowball', 1.6 - 1.5 * p],
      ['mine', 1.3 - 1.25 * p],
      ['decoy', front ? 1.1 : 0],
      ['shield', 1.0 - 0.7 * p],
      ['magnet', 0.2 + 0.7 * (1 - Math.abs(p - 0.5) * 2)],
      ['moon', 0.4 + 0.3 * p],
      ['rocket', 0.15 + 1.2 * p],
      ['penguins', 0.1 + 0.8 * p],
      ['avalanche', p > 0.25 ? 0.9 * p : 0],
      ['yeti', p > 0.35 ? 0.8 * p : 0],
      ['blizzard', p > 0.35 ? 0.7 * p : 0],
      ['comet', p > 0.5 ? 1.3 * p : 0],
      ['rampage', back ? 1.0 : 0],
      ['portal', back ? 0.7 : 0],
    ];
    if (this.event === 'showoff') table.push(['moon', 1.2], ['rocket', 0.5]);
    const tot = table.reduce((a, b) => a + Math.max(0, b[1]), 0);
    let k = this.rnd() * tot;
    for (const [it, w] of table) {
      k -= Math.max(0, w);
      if (k <= 0) return it;
    }
    return 'snowball';
  }

  /** whoever is in 1st (or 2nd, if that is you) */
  private leaderFor(r: RState): RState | null {
    const sorted = [...this.riders].filter((o) => !o.finished).sort((a, b) => a.place - b.place);
    return (sorted[0] === r ? sorted[1] : sorted[0]) ?? null;
  }

  useItem(r: RState): void {
    const it = r.item!;
    const T = this.track;
    const fire: SimEvent & { t: 'fire' } = { t: 'fire', r: r.idx, item: it };
    if (it === 'rocket') r.rocket = 2.6;
    else if (it === 'shield') r.shield = 10;
    else if (it === 'moon') r.moon = 9;
    else if (it === 'magnet') r.magnet = 5;
    else if (it === 'rampage') {
      r.rampage = 7;
      r.crash = 0;
      r.grind = -1;
    } else if (it === 'snowball') fire.proj = [this.newProj('snowball', r, r.s + 2.5, r.x, r.y + 1.2, r.v + 24, 0, 3, 0.9)];
    else if (it === 'mine') fire.proj = [this.newProj('mine', r, r.s - 3, r.x, T.groundY(r.s - 3, r.x), 0, 0, 45, 1.5)];
    else if (it === 'decoy') fire.proj = [this.newProj('decoy', r, r.s - 4, r.x, T.baseY(r.s - 4, r.x) + 1.5, 0, 0, 60, 1.2)];
    else if (it === 'avalanche') fire.proj = [this.newProj('avalanche', r, r.s + 5, r.x, r.y + 2.5, Math.max(r.v + 16, 42), (this.rnd() - 0.5) * 8, 9, 3.2)];
    else if (it === 'penguins') {
      // a line of penguins across the trail ahead, each waddling its own way
      const s0 = r.s + 70;
      const ls = T.lanes(s0);
      fire.proj = [];
      for (const [lo, hi] of ls)
        for (let k = 0; k < (ls.length === 1 ? 6 : 3); k++) {
          const x = lo + ((hi - lo) * (k + 0.5)) / (ls.length === 1 ? 6 : 3);
          const pr = this.newProj('penguin', r, s0 + this.rnd() * 6, x, T.groundY(s0, x), 0, (this.rnd() < 0.5 ? -1 : 1) * (1 + this.rnd()), 25, 0.8);
          fire.proj.push(pr);
        }
    } else if (it === 'yeti' || it === 'comet') {
      const target = this.leaderFor(r);
      if (target) {
        fire.target = target.idx;
        if (it === 'yeti') fire.proj = [this.newProj('yeti', r, target.s, target.x, target.y, 0, 0, 1.6, 2)];
        else {
          // the comet arcs up over everyone and comes down on the leader wherever they are by then
          const c = this.newProj('comet', r, r.s, r.x, r.y + 3, 0, 0, 3.2, 9);
          c.s0 = r.s;
          c.x0 = r.x;
          c.y0 = r.y + 3;
          c.dur = 3.2;
          fire.proj = [c];
        }
        fire.proj[0].target = target.idx;
      }
    } else if (it === 'portal') {
      // swap places with any one of the riders still racing ahead of you, picked at random
      const ahead = this.riders.filter((o) => o !== r && !o.finished && o.s > r.s);
      const target = ahead.length ? ahead[Math.floor(this.rnd() * ahead.length)] : null;
      if (target) {
        const mine = { s: r.s, x: r.x, y: r.y };
        r.s = target.s;
        r.x = target.x;
        r.y = T.groundY(r.s, r.x);
        r.grounded = true;
        r.vy = 0;
        r.grind = -1;
        fire.target = target.idx;
        this.portalTo(target, mine, r);
      }
    } else if (it === 'blizzard') {
      for (const o of this.riders) if (o !== r && o.s > r.s) this.blizzard(o);
    }
    r.ammo--;
    r.tally.items++;
    if (r.ammo <= 0) r.item = null;
    if (fire.proj) for (const p of fire.proj) this.projs.push(p);
    this.emit(fire);
    this.onFire?.(fire);
  }

  /** the Snow Portal: the rider it picked is sent back to where the caster was */
  portalTo(o: RState, to: { s: number; x: number; y: number }, from: RState | null): void {
    if (!o.local) {
      this.onRemoteHit?.(o, 'portal', from, to);
      return;
    }
    if (o.shield > 0) {
      o.shield = 0;
      this.emit({ t: 'hit', r: o.idx, by: 'portal', blocked: true });
      return;
    }
    o.s = to.s;
    o.x = to.x;
    o.y = this.track.groundY(o.s, o.x);
    o.grounded = true;
    o.vy = 0;
    o.grind = -1;
    o.spin = o.flip = 0;
    o.spinV = o.flipV = 0;
    o.uber = -1;
    this.emit({ t: 'hit', r: o.idx, by: 'portal', blocked: false });
  }

  /** a giant yeti: straight down the middle of its trail at 150 km/h, flattening anyone in the way */
  private rampageStep(r: RState, dt: number): void {
    const T = this.track;
    r.crash = r.spinout = r.stumble = 0;
    r.sw = false;
    r.grind = -1;
    r.spin = r.flip = 0;
    r.spinV = r.flipV = 0;
    r.grab = 0;
    r.uber = -1;
    r.uberRuns = [];
    r.uberDown = 0;
    r.v += (41.7 - r.v) * Math.min(1, dt * 2.5);
    const ls = T.lanes(r.s + 25);
    let lane = ls[0];
    for (const l of ls) if (r.x >= l[0] && r.x <= l[1]) lane = l;
    if (ls.length === 2 && !(r.x >= lane[0] && r.x <= lane[1])) lane = Math.abs(r.x - (ls[0][0] + ls[0][1]) / 2) < Math.abs(r.x - (ls[1][0] + ls[1][1]) / 2) ? ls[0] : ls[1];
    const mid = (lane[0] + lane[1]) / 2;
    r.x += (mid - r.x) * Math.min(1, dt * 1.6);
    r.head = 0;
    r.lean = Math.sin(this.t * 10) * 0.3;
    r.s += r.v * dt;
    r.y = T.groundY(r.s, r.x);
    r.vy = 0;
    r.grounded = true;
    // whoever simulates the victim decides (online, each game flattens its own riders as it sees the yeti)
    for (const o of this.riders) if (o !== r && o.local && !o.finished && o.crash <= 0 && Math.abs(o.s - r.s) < 4 && Math.abs(o.x - r.x) < 3.5) this.applyHit(o, 'rampage', r);
    if (r.s >= T.length && !this.proxying) this.reachBottom(r);
  }

  blizzard(o: RState): void {
    if (o.shield > 0) {
      o.shield = 0;
      return;
    }
    o.blizz = 3.5;
  }

  private newProj(kind: Proj['kind'], r: RState, s: number, x: number, y: number, v: number, vx: number, ttl: number, rad: number): Proj {
    return { id: r.idx * 100000 + this.nextProj++, kind, owner: r.idx, s, x, y, v, vx, ttl, r: rad, target: -1 };
  }

  /** a projectile someone else fired (online) */
  addRemoteFire(e: SimEvent & { t: 'fire' }): void {
    if (e.proj) for (const p of e.proj) if (!this.projs.some((q) => q.id === p.id)) this.projs.push({ ...p });
    if (e.item === 'blizzard') for (const o of this.riders) if (o.local && o.idx !== e.r && o.s > (this.riders[e.r]?.s ?? 0)) this.blizzard(o);
    this.emit({ ...e });
  }
  removeProj(id: number): void {
    this.projs = this.projs.filter((p) => p.id !== id);
  }

  private stepProjectiles(dt: number): void {
    const T = this.track;
    for (const p of this.projs) {
      p.ttl -= dt;
      if (p.kind === 'snowball') {
        // home a little on the nearest rider ahead
        let best: RState | null = null;
        for (const o of this.riders) if (o.idx !== p.owner && o.s > p.s && o.s - p.s < 70 && (!best || o.s < best.s)) best = o;
        if (best) p.x += Math.max(-6 * dt, Math.min(6 * dt, best.x - p.x));
        p.s += p.v * dt;
        const gy = T.groundY(p.s, p.x) + 1;
        p.y += (gy - p.y) * Math.min(1, dt * 5);
      } else if (p.kind === 'avalanche') {
        // it gathers speed as it rolls, so even a boosting rider can't ride alongside it for long
        p.v = Math.min(60, p.v + 2.5 * dt);
        p.s += p.v * dt;
        // where the trail splits it picks one side (the one it is nearer as the split comes up) and rolls down that
        // trail, never up the ridge between them
        const here = T.lanes(p.s);
        const ls = here.length === 2 ? here : T.lanes(p.s + 60);
        let lo: number;
        let hi: number;
        if (ls.length === 2) {
          p.lane ??= Math.abs(p.x - (ls[0][0] + ls[0][1]) / 2) <= Math.abs(p.x - (ls[1][0] + ls[1][1]) / 2) ? 0 : 1;
          [lo, hi] = ls[p.lane];
        } else {
          p.lane = undefined;
          const w = T.wAt(p.s);
          [lo, hi] = [-w, w];
        }
        const m = Math.min(p.r, (hi - lo) / 2);
        // outside its stretch (a split opening up ahead): roll over into it; inside, bounce between its edges
        if (p.x < lo + m) {
          p.x = Math.min(lo + m, p.x + 30 * dt);
          p.vx = Math.abs(p.vx);
        } else if (p.x > hi - m) {
          p.x = Math.max(hi - m, p.x - 30 * dt);
          p.vx = -Math.abs(p.vx);
        } else p.x = Math.max(lo + m, Math.min(hi - m, p.x + p.vx * dt));
        p.r = Math.min(4.5, p.r + dt * 0.25);
        p.y = T.groundY(p.s, p.x) + p.r;
      } else if (p.kind === 'comet') {
        const t = this.riders[p.target];
        const k = Math.min(1, 1 - Math.max(0, p.ttl) / (p.dur ?? 3));
        if (t) {
          p.s = (p.s0 ?? p.s) + (t.s - (p.s0 ?? p.s)) * k;
          p.x = (p.x0 ?? p.x) + (t.x - (p.x0 ?? p.x)) * k;
          p.y = (p.y0 ?? p.y) + (t.y + 1 - (p.y0 ?? p.y)) * k + Math.sin(k * Math.PI) * 70;
        }
        if (p.ttl <= 0 && !p.done) {
          p.done = true;
          this.emit({ t: 'boom', r: p.owner, s: p.s, x: p.x, y: p.y });
          // everyone this game simulates near the blast goes down (each player's game decides for their own rider)
          for (const o of this.riders) {
            if (!o.local || o.finished || o.idx === p.owner) continue;
            if (Math.abs(o.s - p.s) < p.r && Math.abs(o.x - p.x) < p.r) {
              const blocked = o.shield > 0;
              this.applyHit(o, 'comet', this.riders[p.owner] ?? null);
              this.onHit?.({ t: 'hit', r: o.idx, by: 'comet', blocked }, -1);
            }
          }
        }
      } else if (p.kind === 'penguin') {
        p.x += p.vx * dt;
        const ls = T.lanes(p.s);
        let lane = ls[0];
        for (const l of ls) if (p.x >= l[0] - 2 && p.x <= l[1] + 2) lane = l;
        if (p.x < lane[0] + 1 || p.x > lane[1] - 1) p.vx = -p.vx;
        p.y = T.groundY(p.s, p.x);
      } else if (p.kind === 'yeti') {
        const t = this.riders[p.target];
        if (t) {
          p.s = t.s;
          p.x = t.x;
          p.y = t.y;
        }
      }
    }
    // hits are decided by whoever simulates the victim
    for (const p of this.projs) {
      if (p.ttl <= 0) continue;
      if (p.kind === 'comet') continue;
      for (const o of this.riders) {
        if (!o.local || o.finished) continue;
        if (p.kind === 'yeti') {
          if (o.idx === p.target && p.ttl <= 0.05) {
          if (o.rampage > 0) continue;
            this.applyHit(o, 'yeti', this.riders[p.owner] ?? null);
            p.ttl = 0;
            this.onHit?.({ t: 'hit', r: o.idx, by: 'yeti', blocked: false }, p.id);
          }
          continue;
        }
        if (o.rampage > 0) continue;
        if (o.idx === p.owner && p.kind !== 'mine') continue;
        if (o.idx === p.owner && p.kind === 'mine' && p.ttl > 43) continue;
        const ds = Math.abs(o.s - p.s);
        const dx = Math.abs(o.x - p.x);
        const reach = p.r + 0.7;
        // an avalanche's spray reaches well out to its sides
        const side = p.kind === 'avalanche' ? reach + AVALANCHE_SPRAY : reach;
        if (ds < reach && dx < side && Math.abs(o.y + 1 - p.y) < p.r + 1.6) {
          const blocked = o.shield > 0;
          const by: ItemKind = p.kind === 'penguin' ? 'penguins' : (p.kind as ItemKind);
          this.applyHit(o, by, this.riders[p.owner] ?? null);
          if (p.kind !== 'avalanche') p.ttl = 0;
          this.onHit?.({ t: 'hit', r: o.idx, by, blocked }, p.kind !== 'avalanche' ? p.id : -1);
        }
      }
    }
    this.projs = this.projs.filter((p) => (p.ttl > 0 || (p.kind === 'comet' && !p.done)) && p.s < T.length + 50);
  }

  applyHit(o: RState, by: ItemKind | 'shove' | 'hazard', from: RState | null): void {
    if (o.crash > 0 || o.finished || o.rampage > 0) return;
    // a proxy's moves only ever hit riders this game owns
    if (this.proxying && !o.local) return;
    if (!o.local) {
      this.onRemoteHit?.(o, by, from);
      return;
    }
    if (o.shield > 0 && by !== 'hazard') {
      o.shield = 0;
      this.emit({ t: 'hit', r: o.idx, by, blocked: true });
      return;
    }
    const stab = o.stats.stability;
    if (by === 'hazard') o.tally.wipeouts++;
    else {
      o.tally.downed++;
      if (from && from !== o) o.tally.by[from.idx] = (o.tally.by[from.idx] ?? 0) + 1;
    }
    if (by === 'shove') {
      // knocked flying the way the punch went
      this.wipeout(o);
      o.v *= 0.75;
      o.x += from ? Math.sign(o.x - from.x || 1) * 0.8 : 0;
    } else if (by === 'snowball' || by === 'mine' || by === 'penguins' || by === 'decoy') {
      o.spinout = 1.3 - stab * 0.05;
      o.v *= 0.55;
      if (!o.grounded) this.wipeout(o);
    } else {
      this.wipeout(o);
      o.crash += by === 'yeti' || by === 'comet' ? 0.6 : by === 'rampage' ? 0.9 : 0.2;
      o.v *= by === 'rampage' ? 0.3 : 0.6;
    }
    this.emit({ t: 'hit', r: o.idx, by, blocked: false });
  }

  // ------------------------------------------------------------------ riders bumping, places, finishing

  private collideRiders(dt: number): void {
    const rs = this.riders;
    for (let i = 0; i < rs.length; i++)
      for (let j = i + 1; j < rs.length; j++) {
        const a = rs[i];
        const b = rs[j];
        if (a.finished || b.finished) continue;
        const ds = a.s - b.s;
        const dx = a.x - b.x;
        if (Math.abs(ds) < 1.4 && Math.abs(dx) < 1.1 && Math.abs(a.y - b.y) < 1.5) {
          const push = (1.1 - Math.abs(dx)) * 0.5 + 0.05;
          const wa = b.stats.stability / (a.stats.stability + b.stats.stability);
          if (a.local) a.x += Math.sign(dx || 1) * push * wa * 2 * dt * 10;
          if (b.local) b.x -= Math.sign(dx || 1) * push * (1 - wa) * 2 * dt * 10;
        }
      }
  }

  places(): void {
    const order = [...this.riders].sort((a, b) => {
      // (in Carnage, those who have finished go by their time less their points)
      if (a.finished && b.finished) return this.event === 'carnage' ? carnageTime(a.finishT, a.score) - carnageTime(b.finishT, b.score) : a.finishT - b.finishT;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.s - a.s;
    });
    if (this.event === 'showoff') order.sort((a, b) => b.score - a.score);
    order.forEach((r, i) => (r.place = i + 1));
  }

  /**
   * Over the line at the bottom. A race or Carnage finishes there and then. A showoff ends there too, but not in the
   * middle of a trick: in the air (or on a rail) you come down first, the trick counts, and then you are finished.
   */
  reachBottom(r: RState): void {
    if (this.event === 'showoff' && (!r.grounded || r.grind >= 0)) return;
    this.finish(r);
  }

  finish(r: RState): void {
    if (r.finished) return;
    r.finished = true;
    r.finishT = this.clock;
    r.grind = -1;
    if (!r.grounded) {
      r.y = this.track.groundY(r.s, r.x);
      r.grounded = true;
    }
    this.places();
    this.emit({ t: 'finish', r: r.idx, place: r.place });
  }

  /** when the player is done, estimate where everyone else would have come in */
  settle(): void {
    for (const r of this.riders) {
      if (r.finished) continue;
      const left = Math.max(0, this.track.length - r.s);
      r.finishT = this.clock + left / Math.max(18, r.v * 0.9);
      r.finished = true;
    }
    this.places();
  }
}
