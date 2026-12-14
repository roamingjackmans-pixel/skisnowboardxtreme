// Rails catch you when you come back down on them (even mid-turn), and with XTREME lit every one of the six Ubers
// fires with X and its buttons in any order: X first, the grab first, or the grab held and then X.
import { describe, expect, it } from 'vitest';
import { COURSES } from '../src/data/courses';
import { gearFor } from '../src/data/gear';
import { RIDERS, UBER_BITS } from '../src/data/riders';
import { SPIN_WAY, Sim, noInput, type Input, type RState } from '../src/game/sim';

const balanceSteer = (r: RState) => Math.max(-1, Math.min(1, -(r.bal * 2.5 + r.balV * 0.9)));

function one(rider = 'mach') {
  const sim = new Sim(COURSES[0], 'race', false, [{ riderId: rider, name: 'R', outfit: 0, gear: rider === 'mach' ? 's-rent' : 'b-plank', local: true, human: true, bot: false }], 1);
  sim.countdown = 0;
  const r = sim.riders[0];
  // on a rail, unless the test steers, keep your balance (steer against the tip)
  const step = (inp: Partial<Input>, n = 1) => {
    for (let i = 0; i < n; i++) {
      const bal = r.grind >= 0 && inp.steer === undefined ? { steer: balanceSteer(r) } : {};
      sim.step(1 / 60, new Map([[0, { ...noInput(), ...bal, ...inp }]]));
    }
  };
  return { sim, r, step };
}

describe('rails', () => {
  it('hop off a rail early, come back down on it turning: back to grinding, no wipeout', () => {
    const { sim, r, step } = one();
    const T = sim.track;
    const rl = T.rails.find((x) => x.s1 - x.s0 > 70)!;
    r.s = rl.s0 + 1;
    r.x = T.railX(rl, r.s);
    r.y = T.groundY(r.s, r.x);
    r.v = 20;
    step({}, 30);
    expect(r.grind).toBeGreaterThanOrEqual(0);
    step({ jump: true, steer: 1 }, 1);
    let crashed = false;
    let back = false;
    for (let i = 0; i < 120 && !back; i++) {
      // still holding the stick over: a spin is turning as the rail comes back up
      step({ steer: i < 25 ? 1 : 0 }, 1);
      crashed ||= r.crash > 0;
      back = r.grind >= 0 && i > 5;
    }
    expect(crashed).toBe(false);
    expect(back).toBe(true);
  });

  const onRail = () => {
    const o = one();
    const T = o.sim.track;
    const rl = T.rails.find((x) => !x.sky && x.s1 - x.s0 > 70)!;
    o.r.s = rl.s0 + 1;
    o.r.x = T.railX(rl, o.r.s);
    o.r.y = T.groundY(o.r.s, o.r.x);
    o.r.v = 20;
    o.step({}, 30);
    expect(o.r.grind).toBeGreaterThanOrEqual(0);
    return { ...o, rl };
  };
  for (const [name, inp, chamber, dir] of [
    ['spin (stick right)', { steer: 1 }, 1, SPIN_WAY],
    ['spin (stick left)', { steer: -1 }, 1, -SPIN_WAY],
    ['back flip', { up: -1 }, 2, -1],
    ['front flip', { up: 1 }, 2, 1],
  ] as const)
    it(`chamber a ${name} on a rail: crouch while grinding, let go to pop off turning that way`, () => {
      const { r, step } = onRail();
      step({ jump: true, ...inp }, 30);
      // still grinding while wound up
      expect(r.grind).toBeGreaterThanOrEqual(0);
      expect(r.charge).toBeGreaterThan(0.9);
      step({}, 1);
      expect(r.grind).toBe(-1);
      expect(r.chamber).toBe(chamber);
      expect(r.chDir).toBe(dir);
      expect(chamber === 1 ? r.spinV * dir : r.flipV * dir).toBeGreaterThan(0);
      // and higher than a tap off the rail
      expect(r.vy).toBeGreaterThan(8);
    });

  it('a quick press that hops you on, let go at once, leaves you grinding', () => {
    const { sim, r, step } = one();
    const T = sim.track;
    const rl = T.rails.find((x) => !x.sky && x.s1 - x.s0 > 70)!;
    // beside the rail, just past its start, and a tap of jump
    r.s = rl.s0 + 8;
    r.x = T.railX(rl, r.s) + 0.8;
    r.y = T.groundY(r.s, r.x);
    r.v = 20;
    for (let i = 0; i < 6 && r.grind < 0; i++) step({ jump: true });
    expect(r.grind).toBeGreaterThanOrEqual(0);
    step({}, 20);
    expect(r.grind).toBeGreaterThanOrEqual(0);
  });

  it('crouched and wound up riding onto a rail: still crouched on it until you let go, then off flipping', () => {
    const { sim, r, step } = one();
    const T = sim.track;
    const rl = T.rails.find((x) => !x.sky && x.s1 - x.s0 > 70)!;
    r.s = rl.s0 - 14;
    r.x = T.railX(rl, rl.s0);
    r.y = T.groundY(r.s, r.x);
    r.v = 20;
    r.head = 0;
    // crouch and wind a back flip on the way in (a spin wind-up still turns you a little)
    for (let i = 0; i < 90 && r.grind < 0; i++) step({ jump: true, up: -1 });
    expect(r.grind).toBeGreaterThanOrEqual(0);
    expect(r.charge).toBeGreaterThan(0.3);
    // still holding: grinding, crouched
    step({ jump: true, up: -1 }, 20);
    expect(r.grind).toBeGreaterThanOrEqual(0);
    expect(r.charge).toBeGreaterThan(0.9);
    // let go: off the rail, already flipping that way
    step({}, 1);
    expect(r.grind).toBe(-1);
    expect(r.chamber).toBe(2);
    expect(r.chDir).toBe(-1);
  });

  it('riding off the end without jumping drops you to the snow, no launch', () => {
    const { r, step, sim, rl } = onRail();
    for (let i = 0; i < 600 && r.grind >= 0; i++) step({});
    expect(r.grind).toBe(-1);
    expect(r.vy).toBeLessThanOrEqual(0);
    const endY = sim.track.railY(rl, rl.s1);
    let top = r.y;
    let frames = 0;
    for (; frames < 120 && !r.grounded; frames++) {
      step({});
      top = Math.max(top, r.y);
    }
    expect(top).toBeLessThanOrEqual(endY + 0.05);
    // a step down, not a float out over the hill
    expect(frames).toBeLessThan(36);
    expect(r.grounded).toBe(true);
    expect(r.crash).toBe(0);
  });
});

describe('Ubers with XTREME lit', () => {
  const orders = {
    'X first': (step: (i: Partial<Input>, n?: number) => void, bits: number) => {
      step({ boost: true }, 3);
      step({ boost: true, grabs: bits }, 12);
    },
    'grab first': (step: (i: Partial<Input>, n?: number) => void, bits: number) => {
      step({ grabs: bits }, 1);
      step({ grabs: bits, boost: true }, 12);
    },
    'grab held, then X': (step: (i: Partial<Input>, n?: number) => void, bits: number) => {
      step({ grabs: bits }, 15);
      step({ grabs: bits, boost: true }, 12);
    },
  };
  for (const [name, press] of Object.entries(orders))
    for (const rider of ['mach', 'roxy'])
      it(`all seven fire, ${name} (${rider})`, () => {
        UBER_BITS.forEach((bits, slot) => {
          const { r, step } = one(rider);
          step({}, 10);
          r.grounded = false;
          r.y += 60;
          r.vy = 0;
          r.xtreme = true;
          r.xtremeT = 15;
          press(step, bits);
          expect(r.uber, 'slot ' + slot).toBe(slot);
        });
      });
});

describe('Ubers land', () => {
  // Ubers take a while and only land once done: off the biggest jump, a built-up rider (best gear, Air and Tricks
  // upgraded) lands every one of the six, and even a starter lands every single-button one
  const offRamp = (riderId: string, slot: number, built: boolean) => {
    const rd = RIDERS.find((x) => x.id === riderId)!;
    const gear = gearFor(rd.discipline)[built ? 5 : 0].id;
    const sim = new Sim(COURSES[0], 'race', false, [{ riderId, name: 'R', outfit: 0, gear, local: true, human: true, bot: false, up: built ? { air: 3, tricks: 3 } : undefined }], 1);
    sim.countdown = 0;
    const r = sim.riders[0];
    const T = sim.track;
    const step = (inp: Partial<Input>, n = 1) => {
      for (let i = 0; i < n; i++) sim.step(1 / 60, new Map([[0, { ...noInput(), ...inp }]]));
    };
    const rp = [...T.ramps].filter((x) => x.s0 > 200 && T.lanes(x.s0).length === 1).sort((a, b) => b.h - a.h)[0];
    r.s = rp.s0 - 25;
    r.x = (rp.x0 + rp.x1) / 2;
    r.y = T.groundY(r.s, r.x);
    r.v = 26;
    r.xtreme = true;
    r.xtremeT = 15;
    for (let n = 0; r.grounded && n < 300; n++) step({ jump: r.s > rp.s0 - 12 });
    step({}, 2);
    step({ boost: true, grabs: UBER_BITS[slot] }, 8);
    const fired = r.uber === slot;
    let crashed = false;
    for (let i = 0; i < 900 && !r.grounded && r.grind < 0; i++) {
      step({}, 1);
      crashed ||= r.crash > 0;
    }
    return { fired, crashed: crashed || r.crash > 0 };
  };
  for (const rd of RIDERS)
    it(rd.name, () => {
      for (let slot = 0; slot < UBER_BITS.length; slot++) {
        const built = offRamp(rd.id, slot, true);
        expect(built.fired, 'slot ' + slot).toBe(true);
        expect(built.crashed, 'built-up, slot ' + slot).toBe(false);
        if (slot < 4) expect(offRamp(rd.id, slot, false).crashed, 'starter, slot ' + slot).toBe(false);
      }
    });
});

describe('balance on rails', () => {
  const longRail = () => {
    const o = one();
    const T = o.sim.track;
    const rl = T.rails.filter((x) => !x.sky).sort((a, b) => b.s1 - b.s0 - (a.s1 - a.s0))[0];
    o.r.s = rl.s0 + 1;
    o.r.x = T.railX(rl, o.r.s);
    o.r.y = T.groundY(o.r.s, o.r.x);
    o.r.v = 14;
    o.step({}, 2);
    expect(o.r.grind).toBeGreaterThanOrEqual(0);
    return o;
  };
  it('let go of the stick and you tip over and slip off, without a wipeout', () => {
    const { r, step, sim } = longRail();
    let slipped = false;
    for (let i = 0; i < 60 * 8 && r.grind >= 0; i++) {
      step({ steer: 0 });
      slipped ||= sim.events.some((e) => e.t === 'slip');
      sim.events.length = 0;
    }
    expect(slipped).toBe(true);
    expect(r.grind).toBe(-1);
    for (let i = 0; i < 120 && !r.grounded; i++) step({ steer: 0 });
    expect(r.crash).toBe(0);
    // one fall, not caught by the same rail again on the way down
    expect(r.tally.slips).toBe(1);
    expect(r.grounded).toBe(true);
  });
  it('crouched on a rail, the stick still balances you: push left and the balance goes left', () => {
    for (const dir of [-1, 1]) {
      const { r, step } = longRail();
      r.bal = 0;
      r.balV = 0;
      step({ jump: true, steer: 0 }, 2);
      const b0 = r.bal;
      step({ jump: true, steer: dir }, 12);
      expect(r.grind).toBeGreaterThanOrEqual(0);
      expect(r.charge).toBeGreaterThan(0.2);
      expect((r.bal - b0) * dir).toBeGreaterThan(0.04);
    }
  });
  it('steer against the tip and you ride the whole rail', () => {
    const { r, step, sim } = longRail();
    let slipped = false;
    for (let i = 0; i < 60 * 12 && r.grind >= 0; i++) {
      step({});
      slipped ||= sim.events.some((e) => e.t === 'slip');
      sim.events.length = 0;
    }
    expect(slipped).toBe(false);
  });
});

describe('spins and flips carry on through an Uber', () => {
  it('a double back flip with an Uber in the middle of it lands as a double back flip', () => {
    const { r, step } = one('roxy');
    step({}, 10);
    r.grounded = false;
    // big air (an unwound double flip takes a while)
    r.y += 60;
    r.vy = 14;
    r.airT = 0.3;
    r.xtreme = true;
    r.xtremeT = 15;
    step({ up: -1 }, 15);
    step({ up: -1, boost: true, grabs: UBER_BITS[3] }, 10);
    expect(r.uber).toBe(3);
    // keep flipping until most of the way round twice, then let go
    for (let i = 0; i < 600 && Math.abs(r.flip) < 3.6 * Math.PI; i++) step({ up: -1 });
    let crashed = false;
    let flipAtLanding = 0;
    for (let i = 0; i < 900 && !r.grounded; i++) {
      flipAtLanding = r.flip;
      step({});
      crashed ||= r.crash > 0;
    }
    expect(crashed || r.crash > 0).toBe(false);
    expect(Math.round(Math.abs(flipAtLanding) / (2 * Math.PI))).toBe(2);
  });
  for (const [name, hold] of [
    ['a spin', { steer: 1 }],
    ['a back flip', { up: -1 }],
    ['a spin and a flip', { steer: -1, up: 1 }],
  ] as const)
    it(`${name} held into an Uber keeps turning, and let go early it lands clean`, () => {
      const { r, step } = one('roxy');
      step({}, 10);
      r.grounded = false;
      r.y += 40;
      r.vy = 0;
      r.airT = 0.3;
      r.xtreme = true;
      r.xtremeT = 15;
      // turning, then the Uber called while still holding the turn
      step(hold, 12);
      const before = { spin: r.spin, flip: r.flip };
      step({ ...hold, boost: true, grabs: UBER_BITS[3] }, 10);
      expect(r.uber).toBe(3);
      step(hold, 30);
      // it kept turning through the Uber
      const turned = Math.max(Math.abs(r.spin - before.spin), Math.abs(r.flip - before.flip));
      expect(turned).toBeGreaterThan(1.5);
      // let go well before landing: it finishes the turn and lands
      let crashed = false;
      for (let i = 0; i < 900 && !r.grounded; i++) {
        step({});
        crashed ||= r.crash > 0;
      }
      expect(crashed || r.crash > 0).toBe(false);
      expect(r.grounded).toBe(true);
    });
});
