// Jumping is a wind-up: a tap barely leaves the snow, about half a second of crouch is a full jump, and landing
// takes the crouch away (no hopping again until you wind up again).
import { describe, expect, it } from 'vitest';
import { COURSES } from '../src/data/courses';
import { SPIN_WAY, Sim, noInput, type Input } from '../src/game/sim';

const DT = 1 / 60;

function rider() {
  const sim = new Sim(COURSES[0], 'race', false, [{ riderId: 'fern', name: 'Fern', outfit: 0, gear: 'b-x', local: true, human: true, bot: false }], 1);
  sim.countdown = 0;
  return sim;
}
function step(sim: Sim, inp: Partial<Input>, frames: number): void {
  for (let i = 0; i < frames; i++) sim.step(DT, new Map([[0, { ...noInput(), ...inp }]]));
}
/** hold jump for `hold` seconds, let go, and return the most height above the snow */
function jumpHeight(hold: number): number {
  const sim = rider();
  step(sim, {}, 30);
  const r = sim.riders[0];
  step(sim, { jump: true }, Math.round(hold / DT));
  let top = 0;
  for (let i = 0; i < 180; i++) {
    step(sim, {}, 1);
    top = Math.max(top, r.y - sim.track.groundY(r.s, r.x));
    if (r.grounded && i > 5) break;
  }
  return top;
}

describe('jumping', () => {
  it('a tap barely leaves the snow; half a second is a full jump', () => {
    const tap = jumpHeight(0.05);
    const half = jumpHeight(0.5);
    const long = jumpHeight(1.0);
    expect(tap).toBeLessThan(0.15);
    expect(half).toBeGreaterThan(1.2);
    // past half a second there is nothing more to wind up
    expect(Math.abs(long - half)).toBeLessThan(half * 0.1);
  });

  it('landing takes the crouch away', () => {
    const sim = rider();
    step(sim, {}, 30);
    const r = sim.riders[0];
    // a full jump, then keep holding jump all the way through the landing
    step(sim, { jump: true }, 30);
    step(sim, {}, 1);
    let landed = false;
    for (let i = 0; i < 240 && !landed; i++) {
      step(sim, { jump: true }, 1);
      landed = r.grounded;
    }
    expect(landed).toBe(true);
    expect(r.charge).toBeLessThan(0.05);
    // letting go right after landing is only a tiny hop
    step(sim, { jump: true }, 2);
    const y0 = r.y;
    let top = 0;
    for (let i = 0; i < 60; i++) {
      step(sim, {}, 1);
      top = Math.max(top, r.y - sim.track.groundY(r.s, r.x));
    }
    expect(top).toBeLessThan(0.15);
    void y0;
  });
});

describe('crouching for a jump', () => {
  it('is a little faster than standing up, but not as fast as a tuck', () => {
    // the same stretch, the same 32 m/s start: what is left after one second
    const speedAfter = (inp: Partial<Input>) => {
      const sim = rider();
      const r = sim.riders[0];
      r.x = 0;
      r.v = 32;
      r.charge = inp.jump ? 0.5 : 0;
      r.jumpWas = !!inp.jump;
      step(sim, inp, 60);
      return r.v;
    };
    const stand = speedAfter({});
    const crouch = speedAfter({ jump: true });
    const tuck = speedAfter({ up: 1 });
    expect(crouch).toBeGreaterThan(stand + 0.1);
    expect(crouch).toBeLessThan(tuck);
  });
});

describe('stick flicks in the air', () => {
  const airborne = () => {
    const sim = rider();
    step(sim, {}, 20);
    const r = sim.riders[0];
    r.grounded = false;
    r.y += 30;
    r.vy = 0;
    return { sim, r };
  };
  it('snaps a flip that is nearly round onto a clean finish', () => {
    const { sim, r } = airborne();
    r.flip = Math.PI * 2 - 1.0;
    r.flipV = 1;
    step(sim, { flickY: 1 }, 1);
    step(sim, {}, 20);
    expect(r.flip).toBeCloseTo(Math.PI * 2, 1);
    expect(r.flipV).toBe(0);
  });
  it('adds a quick quarter turn when no clean finish is close', () => {
    const { sim, r } = airborne();
    r.spin = 0.2;
    // (the stick's way round is SPIN_WAY: this flick turns the spin forward)
    step(sim, { flickX: SPIN_WAY }, 1);
    step(sim, {}, 20);
    expect(r.spin).toBeGreaterThan(0.2 + Math.PI / 2 - 0.05);
  });
});
