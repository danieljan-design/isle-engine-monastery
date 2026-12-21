import * as THREE from 'three';
import { RigDef, PartPose, TAU, clamp, lerp, smooth, angDiff, turnTo, headingTo, wob, RAMP, stamp, snowAt, inView } from './life-kit.js';

// The ibex (DESIGN.md section 4): four on the East Shoulder's crags. Three leap between ledges (a crouch, an arc, a
// landing with a little snow), stand and look out, nibble at the rock; the big male with sweeping horns stands on his
// boulder against the sky and poses, turning his head now and then. At night and in a blizzard they lie down on their
// ledges. Instanced parts on a small rig, like the island's sheep.

function ibexRig(bank, male) {
  const def = new RigDef();
  const coat = bank.ref('crags', RAMP('ibex'), 'ell');
  const pale = bank.ref('crags', RAMP('ibexPale'), 'ell');
  const leg = bank.ref('crags', RAMP('ibex'), 'box');
  const horn = bank.ref('crags', RAMP('ibexHorn'), male ? 'ibexHorn' : 'ibexHornF');
  const hornR = bank.ref('crags', RAMP('ibexHorn'), male ? 'ibexHornR' : 'ibexHornFR');
  const ink = bank.ref('crags', RAMP('ink'), 'ell');
  const lock = bank.ref('crags', RAMP('ibexHorn'), 'lock');
  const lx = 0.12, fz = 0.36, bz = -0.34, top = 0.42;
  for (const [n, x, z] of [['legFL', lx, fz], ['legFR', -lx, fz], ['legBL', lx, bz], ['legBR', -lx, bz]]) {
    def.bone(n, null, [x, top, z]);
    def.part(n, leg, [x, top / 2, z], [0.085, top + 0.02, 0.095], [0, 0, 0], 'legs', -0.18);
    def.part(n, pale, [x, top * 0.62, z + 0.03], [0.045, 0.1, 0.035], [0, 0, 0], 'legs', 0.05); // pale knee fronts
  }
  def.bone('body', null, [0, 0.58, 0]);
  def.bone('head', 'body', [0, 0.78, 0.42]);
  def.bone('tail', 'body', [0, 0.7, -0.48]);
  def.part('body', coat, [0, 0.6, -0.02], [0.2, 0.22, 0.48]);
  def.part('body', coat, [0, 0.66, 0.3], [0.21, 0.25, 0.22], [0.15, 0, 0], null, 0.04); // shoulders
  def.part('body', pale, [0, 0.48, 0.0], [0.16, 0.1, 0.38], [0, 0, 0], null, 0.0); // belly
  def.part('body', coat, [0, 0.82, 0.46], [0.11, 0.18, 0.12], [-0.5, 0, 0]); // neck
  def.part('tail', coat, [0, 0.72, -0.52], [0.05, 0.07, 0.05], [0.5, 0, 0], null, -0.1);
  // the head: a long face, a pale muzzle, a dark beard on the male
  def.part('head', coat, [0, 0.92, 0.6], [0.09, 0.1, 0.17], [0.55, 0, 0]);
  def.part('head', pale, [0, 0.82, 0.72], [0.06, 0.06, 0.08], [0.55, 0, 0], null, 0.0);
  def.part('head', ink, [0.075, 0.96, 0.6], [0.022, 0.025, 0.02], [0, 0, 0]);
  def.part('head', ink, [-0.075, 0.96, 0.6], [0.022, 0.025, 0.02], [0, 0, 0]);
  def.part('head', coat, [0.1, 1.01, 0.52], [0.06, 0.025, 0.035], [0, 0.4, -0.4]);
  def.part('head', coat, [-0.1, 1.01, 0.52], [0.06, 0.025, 0.035], [0, -0.4, 0.4]);
  if (male) def.part('head', lock, [0, 0.72, 0.66], [0.05, 0.11, 0.04], [0.3, 0, 0], null, -0.1);
  // horns: the male's sweep up and back in a long arc, the females' are short
  const hs = male ? 0.7 : 0.32;
  def.part('head', horn, [0.05, 1.02, 0.56], [hs, hs, hs], [0, 0.12, 0]);
  def.part('head', hornR, [-0.05, 1.02, 0.56], [hs, hs, hs], [0, -0.12, 0]);
  return def;
}

const _o = new THREE.Vector3();

export function buildIbex(K, places) {
  const { world, rng, cond, bank, player } = K;
  const crags = places.crags || [];
  const boulder = places.boulder;
  const defs = { male: ibexRig(bank, true), female: ibexRig(bank, false) };
  const ledgeY = (c) => (c.y !== undefined ? c.y : world.standHeight(c.x, c.z));
  const herd = [0, 1, 2, 3].map((i) => {
    const male = i === 0;
    const c = male ? boulder : crags[(i * 2) % Math.max(1, crags.length)] || boulder;
    return {
      i, male,
      x: c.x, y: ledgeY(c), z: c.z, h: c.ry ?? rng.float(0, TAU),
      ledge: male ? -1 : (i * 2) % Math.max(1, crags.length),
      pose: new PartPose(male ? defs.male : defs.female),
      pos: new THREE.Vector3(),
      state: 'stand', t: rng.float(0, 4), dur: rng.float(3, 8),
      jump: null, crouch: 0, graze: 0, lie: 0, look: 0, lookGoal: 0, lookUp: 0,
      scale: male ? 1.32 : rng.float(1.0, 1.1),
      light: rng.float(-0.04, 0.04),
      seed: rng.float(0, 50),
    };
  });
  const resting = () => cond.night || cond.blizzard > 0.5;
  const taken = (j, me) => herd.some((o) => o !== me && (o.ledge === j || (o.jump && o.jump.to === j)));

  function snap() {
    for (const b of herd) {
      b.jump = null;
      b.crouch = 0;
      if (!b.male) {
        b.ledge = (b.i * 2) % Math.max(1, crags.length);
        const c = crags[b.ledge] || boulder;
        b.x = c.x;
        b.z = c.z;
        b.y = ledgeY(c);
      }
      b.lie = resting() ? 1 : 0;
      b.state = resting() ? 'rest' : 'stand';
      b.t = 0;
    }
  }

  function leap(b) {
    // to a free ledge 1.8 to 6 m off, preferring ones level or up
    const opts = [];
    for (let j = 0; j < crags.length; j++) {
      if (j === b.ledge || taken(j, b)) continue;
      const c = crags[j];
      const d = Math.hypot(c.x - b.x, c.z - b.z);
      const dy = ledgeY(c) - b.y;
      if (d > 1.6 && d < 6.5 && Math.abs(dy) < 3.2) opts.push({ j, w: 1 / (1 + Math.abs(d - 3.5)) + (dy > 0 ? 0.3 : 0) });
    }
    if (!opts.length) return false;
    let r = rng.next() * opts.reduce((a, o) => a + o.w, 0), pick = opts[0];
    for (const o of opts) if ((r -= o.w) <= 0) {
      pick = o;
      break;
    }
    const c = crags[pick.j];
    b.jump = { to: pick.j, ax: b.x, ay: b.y, az: b.z, bx: c.x, by: ledgeY(c), bz: c.z, t: -0.35, T: 0.55 + Math.hypot(c.x - b.x, c.z - b.z) * 0.06 };
    b.ledge = -1;
    b.state = 'jump';
    return true;
  }

  function update(dt, time) {
    if (cond.jump) snap();
    for (const b of herd) {
      b.t += dt;
      b.lookGoal = 0;
      if (b.male) {
        // posing on the boulder: still, head high, looking out; now and then a slow turn of the head or a shift
        b.x = boulder.x;
        b.z = boulder.z;
        b.y = ledgeY(boulder);
        b.h = turnTo(b.h, boulder.ry ?? 0.8, dt * 0.5);
        b.lookUp = 1;
        b.lookGoal = Math.sin(time * 0.11 + b.seed) * 0.9 * smooth(Math.abs(Math.sin(time * 0.05)) * 1.6);
        if (player.has && player.dist(b.x, b.z) < 12) b.lookGoal = clamp(angDiff(b.h, headingTo(player.pos.x - b.x, player.pos.z - b.z)), -1.1, 1.1);
        b.lie += ((cond.blizzard > 0.5 ? 1 : 0) - b.lie) * Math.min(1, dt * 0.6);
        b.lookGoal *= 0.6; // a profile against the sky: only small turns of the head
      } else if (b.state === 'jump') {
        const j = b.jump;
        j.t += dt;
        if (j.t < 0) {
          b.crouch = Math.min(1, b.crouch + dt * 5);
          b.h = turnTo(b.h, headingTo(j.bx - b.x, j.bz - b.z), dt * 6);
        } else {
          b.crouch = Math.max(0, b.crouch - dt * 8);
          const u = clamp(j.t / j.T);
          b.x = lerp(j.ax, j.bx, u);
          b.z = lerp(j.az, j.bz, u);
          b.y = lerp(j.ay, j.by, u) + Math.sin(u * Math.PI) * (0.6 + Math.hypot(j.bx - j.ax, j.bz - j.az) * 0.12);
          if (u >= 1) {
            b.ledge = j.to;
            b.jump = null;
            b.state = 'land';
            b.t = 0;
            b.crouch = 0.7;
            // two hoof prints and a puff of snow
            const c = Math.cos(b.h), s = Math.sin(b.h);
            for (const side of [1, -1]) stamp(K, b.x + side * 0.12 * c + 0.3 * s, b.z - side * 0.12 * s + 0.3 * c, b.h, 'ibex', side);
            if (snowAt(K, b.x, b.z) && inView(K.rig, b.x, b.z)) K.puffs.snow(b.x, b.y, b.z, 4, 0.25, 1);
            K.emit('step', b.pos, { kind: 'ibex' });
          }
        }
      } else {
        const c = crags[b.ledge] || boulder;
        b.x += (c.x - b.x) * Math.min(1, dt * 4);
        b.z += (c.z - b.z) * Math.min(1, dt * 4);
        b.y = ledgeY(c);
        b.crouch = Math.max(0, b.crouch - dt * 2);
        if (resting()) {
          b.lie += (1 - b.lie) * Math.min(1, dt * 0.7);
          b.graze += (0 - b.graze) * Math.min(1, dt);
        } else {
          b.lie += (0 - b.lie) * Math.min(1, dt * 1.2);
          if (b.state === 'land' && b.t > 0.4) {
            b.state = 'stand';
            b.t = 0;
            b.dur = rng.float(3, 9);
          }
          if (b.state === 'stand' || b.state === 'graze') {
            b.graze += ((b.state === 'graze' ? 1 : 0) - b.graze) * Math.min(1, dt * 2);
            if (b.state === 'stand') b.lookGoal = Math.sin(time * 0.3 + b.seed) * 0.7;
            if (b.t > b.dur) {
              b.t = 0;
              const r = rng.next();
              if (r < 0.45 && b.graze < 0.2 && leap(b)) {
                /* leaping */
              } else if (r < 0.75) {
                b.state = b.state === 'graze' ? 'stand' : 'graze';
                b.dur = rng.float(3, 8);
              } else {
                b.h += rng.float(-1.2, 1.2);
                b.dur = rng.float(2, 5);
              }
            }
            // you come up the crag: they watch you, then bound off to a further ledge
            if (player.has) {
              const d = player.dist(b.x, b.z);
              if (d < 9) b.lookGoal = clamp(angDiff(b.h, headingTo(player.pos.x - b.x, player.pos.z - b.z)), -1.1, 1.1);
              if (d < 4 && b.state !== 'jump') leap(b);
            }
          }
        }
      }
      b.look += (b.lookGoal - b.look) * Math.min(1, dt * 2);
      b.pos.set(b.x, b.y, b.z);
    }
  }

  function draw(time) {
    for (const b of herd) {
      if (!inView(K.rig, b.x, b.z, 6)) continue;
      const P = b.pose;
      P.reset();
      const B = (n) => P.b(n);
      const cr = smooth(b.crouch);
      const air = b.jump && b.jump.t >= 0 ? clamp(b.jump.t / b.jump.T) : -1;
      if (air >= 0) {
        // stretched out in the air: forelegs tucked, hind legs trailing
        const s = Math.sin(air * Math.PI);
        P.rx[B('legFL')] = -1.1 * s;
        P.rx[B('legFR')] = -1.0 * s;
        P.rx[B('legBL')] = 0.9 * s;
        P.rx[B('legBR')] = 0.85 * s;
        P.rx[B('body')] = (air - 0.5) * 0.5;
        P.rx[B('head')] = -0.3 * s;
      } else {
        for (const n of ['legFL', 'legFR', 'legBL', 'legBR']) P.sy[B(n)] = 1 - 0.3 * cr;
        P.oy[B('body')] = -0.14 * cr;
        P.rx[B('body')] = 0.05 * cr;
      }
      const g = smooth(b.graze);
      P.rx[B('head')] += g * 0.9 - (b.lookUp ? 0.25 : 0.05) * (1 - g) + Math.sin(time * 0.6 + b.seed) * 0.03;
      P.oy[B('head')] = -g * 0.12;
      P.ry[B('head')] = b.look * (1 - g * 0.6);
      P.rx[B('tail')] = Math.sin(time * 4 + b.seed) * 0.2;
      const lie = smooth(b.lie);
      if (lie > 0.01) {
        P.oy[B('body')] -= 0.27 * lie;
        P.show('legs', lie < 0.5);
        for (const n of ['legFL', 'legFR', 'legBL', 'legBR']) P.sy[B(n)] = 1 - lie * 0.75;
        P.rx[B('head')] = lerp(P.rx[B('head')], -0.1, lie);
      } else P.show('legs', true);
      P.setRoot(b.x, b.y, b.z, b.h, 0, 0, b.scale);
      P.emit(b.light, 0);
      if (air < 0) K.shadows.add(b.x, b.y, b.z, 0.26 * b.scale, 0.55 * b.scale, b.h, 1, 0.15);
      else {
        const gy = world.standHeight(b.x, b.z);
        K.shadows.add(b.x, gy, b.z, 0.26 * b.scale, 0.5 * b.scale, b.h, clamp(1 - (b.y - gy) / 3), 0.15);
      }
    }
  }

  return {
    update,
    draw,
    snap,
    list: herd,
    male: herd[0],
    creatures: () => herd.map((b) => ({ id: b.male ? 'ibexMale' : `ibex${b.i}`, kind: 'ibex', pos: b.pos, state: b.jump ? 'leap' : b.lie > 0.5 ? 'lying' : b.state })),
  };
}
