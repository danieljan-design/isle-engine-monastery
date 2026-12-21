import * as THREE from 'three';
import { RigDef, PartPose, TAU, clamp, lerp, smooth, angDiff, turnTo, headingTo, RAMP, stamp, snowAt, inView } from './life-kit.js';

// Snow hares (DESIGN.md section 4): five, white with black ear tips, on the West Spur round the frozen tarn (and across
// it: their tracks). They hop in short bursts, freeze sitting up with their ears high, nibble and wash; they bolt from
// the mountaineer's raised lamp (and from him close by) in long fast bounds, then freeze again further off. In a
// blizzard they crouch low in their forms. Each landing stamps a 'hare' print.

const SCALE = 1.65; // the size family: about 0.65 m nose to tail, so a hare is a few art pixels at the play zoom

function hareRig(bank) {
  const def = new RigDef();
  const fur = bank.ref('hares', RAMP('hare'), 'ell');
  const ink = bank.ref('hares', RAMP('ink'), 'ell');
  def.bone('body', null, [0, 0.12, 0]);
  def.bone('head', 'body', [0, 0.2, 0.12]);
  def.bone('earL', 'head', [0.03, 0.3, 0.13]);
  def.bone('earR', 'head', [-0.03, 0.3, 0.13]);
  // the black ear tips on bones of their own, so they can keep about two art pixels at play zoom (draw: TIP)
  def.bone('tipL', 'earL', [0.037, 0.39, 0.122]);
  def.bone('tipR', 'earR', [-0.037, 0.39, 0.122]);
  def.bone('hind', 'body', [0, 0.1, -0.08]);
  def.bone('fore', 'body', [0, 0.1, 0.1]);
  def.part('body', fur, [0, 0.13, -0.02], [0.105, 0.1, 0.15]);
  def.part('hind', fur, [0.06, 0.08, -0.09], [0.045, 0.07, 0.09], [0.3, 0, 0], null, -0.04);
  def.part('hind', fur, [-0.06, 0.08, -0.09], [0.045, 0.07, 0.09], [0.3, 0, 0], null, -0.04);
  def.part('hind', fur, [0.05, 0.02, -0.02], [0.03, 0.02, 0.07], [0, 0, 0], null, -0.08); // big hind feet
  def.part('hind', fur, [-0.05, 0.02, -0.02], [0.03, 0.02, 0.07], [0, 0, 0], null, -0.08);
  def.part('fore', fur, [0.035, 0.05, 0.12], [0.022, 0.055, 0.025], [0, 0, 0], null, -0.06);
  def.part('fore', fur, [-0.035, 0.05, 0.12], [0.022, 0.055, 0.025], [0, 0, 0], null, -0.06);
  def.part('body', fur, [0, 0.16, -0.17], [0.03, 0.03, 0.025], [0, 0, 0], null, 0.08); // tail
  def.part('head', fur, [0, 0.22, 0.16], [0.06, 0.06, 0.07]);
  def.part('head', ink, [0.04, 0.235, 0.19], [0.012, 0.014, 0.01]);
  def.part('head', ink, [-0.04, 0.235, 0.19], [0.012, 0.014, 0.01]);
  def.part('earL', fur, [0.03, 0.34, 0.13], [0.018, 0.075, 0.03], [-0.15, 0, -0.12]);
  def.part('earR', fur, [-0.03, 0.34, 0.13], [0.018, 0.075, 0.03], [-0.15, 0, 0.12]);
  def.part('tipL', ink, [0.038, 0.405, 0.12], [0.015, 0.024, 0.022], [-0.15, 0, -0.12]);
  def.part('tipR', ink, [-0.038, 0.405, 0.12], [0.015, 0.024, 0.022], [-0.15, 0, 0.12]);
  return def;
}

// Look round 3 (R3-L1): at play zoom (ppu 13) a hare is about five art pixels across, white on white. What makes it
// read there, without making it bigger than a hare: a blue-grey shaded side (the ramp and its material), a firm
// contact shadow under it (K.firm: a small solid pool), black ear tips that keep about two art pixels however far out
// you are (TIP: the tips and the ears' thickness grow as the zoom drops, back to true size from about ppu 26), and the
// alert pose: within ALERT metres of the mountaineer a hare sits up on its haunches with its ears high and watches him
const TIP = { full: 26, max: 2.3 }; // ear tips at true size from ppu `full`, up to `max` times it further out
const EAR = { full: 20, max: 1.6 }; // the ears' thickness the same way
const ALERT = 15;

export function buildHares(K, places) {
  const { world, rng, cond, bank, player } = K;
  const R = places.hareRange;
  const def = hareRig(bank);
  const height = (x, z) => world.standHeight(x, z);
  const ok = (x, z) => Math.hypot(x - R.x, z - R.z) < R.r && (!world.walkable || world.walkable(x, z)) && (!K.L.waterDepthAt || K.L.waterDepthAt(x, z) < 0.02);
  const randSpot = () => {
    for (let i = 0; i < 40; i++) {
      const a = rng.next() * TAU, r = Math.sqrt(rng.next()) * R.r;
      const x = R.x + Math.cos(a) * r, z = R.z + Math.sin(a) * r;
      // a spot you can see from the default camera (not behind a pine), unless nothing else turns up
      if (ok(x, z) && (i > 30 || !K.view.hidden(x, height(x, z), z, 0.3))) return { x, z };
    }
    return { x: R.x, z: R.z };
  };
  const hares = [0, 1, 2, 3, 4].map((i) => {
    const s = randSpot();
    return {
      i, x: s.x, z: s.z, y: height(s.x, s.z), h: rng.float(0, TAU),
      form: { ...s }, pose: new PartPose(def), pos: new THREE.Vector3(),
      state: 'sit', t: rng.float(0, 3), dur: rng.float(1, 4),
      hops: 0, hop: null, upright: 0, crouch: 0, wash: 0, nibble: 0, ear: 0, bolt: false,
      seed: rng.float(0, 40), light: rng.float(-0.03, 0.03),
    };
  });
  const hunker = () => cond.blizzard > 0.5;

  function snap() {
    for (const q of hares) {
      q.hop = null;
      q.state = 'sit';
      q.t = 0;
      q.dur = rng.float(1, 4);
      q.y = height(q.x, q.z);
    }
  }

  function startHop(q, dir, len, T) {
    let tx = q.x + Math.sin(dir) * len, tz = q.z + Math.cos(dir) * len;
    if (!ok(tx, tz)) {
      // turn back towards the middle of their range
      dir = headingTo(R.x - q.x, R.z - q.z) + rng.float(-0.6, 0.6);
      tx = q.x + Math.sin(dir) * len;
      tz = q.z + Math.cos(dir) * len;
      if (!ok(tx, tz)) return false;
    }
    q.h = dir;
    q.hop = { ax: q.x, az: q.z, bx: tx, bz: tz, t: 0, T, k: len };
    return true;
  }

  function update(dt) {
    if (cond.jump) snap();
    for (const q of hares) {
      q.t += dt;
      // bolting: the raised lamp within 12 m, or you within 4.5 m
      const d = player.has ? player.dist(q.x, q.z) : Infinity;
      if (!q.bolt && !hunker() && ((player.raised && d < 12) || d < 4.5)) {
        q.bolt = true;
        q.hops = rng.int(6, 9);
        q.state = 'hop';
        q.hop = null;
        q.upright = 0;
        K.emit('hare', q.pos, { what: 'bolt' });
      }
      if (q.hop) {
        const H = q.hop;
        H.t += dt;
        const u = clamp(H.t / H.T);
        q.x = lerp(H.ax, H.bx, u);
        q.z = lerp(H.az, H.bz, u);
        q.y = lerp(height(H.ax, H.az), height(H.bx, H.bz), u) + Math.sin(u * Math.PI) * (0.1 + H.k * 0.14);
        if (u >= 1) {
          q.hop = null;
          q.y = height(q.x, q.z);
          stamp(K, q.x, q.z, q.h, 'hare', 0);
          if (q.bolt && snowAt(K, q.x, q.z) && inView(K.rig, q.x, q.z)) K.puffs.snow(q.x, q.y, q.z, 1, 0.06, 0.5);
        }
        continue;
      }
      if (q.state === 'hop') {
        if (q.hops > 0) {
          q.hops--;
          const away = player.has ? headingTo(q.x - player.pos.x, q.z - player.pos.z) : q.h;
          const dir = q.bolt ? away + rng.float(-0.5, 0.5) : q.h + rng.float(-0.5, 0.5);
          if (!startHop(q, dir, q.bolt ? rng.float(1.1, 1.6) : rng.float(0.35, 0.7), q.bolt ? 0.2 : 0.24)) q.hops = 0;
        } else {
          q.state = 'sit';
          q.bolt = false;
          q.t = 0;
          q.dur = rng.float(2, 6);
          // freeze, sit up, ears high, looking
          q.upright = 1;
        }
        continue;
      }
      // sitting: freeze upright a while, then settle; nibble, wash, an ear twitch; then another burst. With the
      // mountaineer about (ALERT m) a hare sits up and watches him (look round 3: the pose that reads at play zoom)
      q.crouch += ((hunker() ? 1 : 0) - q.crouch) * Math.min(1, dt * 1.5);
      if (hunker()) continue;
      const alert = d < ALERT;
      q.upright = alert ? Math.min(1, q.upright + dt * 2.5) : Math.max(0, q.upright - dt * 0.35);
      if (alert) q.nibble = q.wash = 0;
      if (q.t > q.dur) {
        q.t = 0;
        const r = rng.next() + (alert ? 0.35 : 0);
        if (r < 0.5) {
          q.state = 'hop';
          q.hops = rng.int(3, 6);
          q.h += rng.float(-1.2, 1.2);
        } else if (r < 0.7) {
          q.nibble = 2.2;
          q.dur = 2.5;
        } else if (r < 0.85) {
          q.wash = 2.4;
          q.dur = 2.6;
        } else {
          q.upright = 1;
          q.dur = rng.float(1.5, 3.5);
        }
      }
      if (q.nibble > 0) q.nibble -= dt;
      if (q.wash > 0) q.wash -= dt;
      if (rng.next() < dt / 2.5) q.ear = 0.4;
      q.ear = Math.max(0, q.ear - dt);
      if (player.has && d < 9) q.h = turnTo(q.h, headingTo(player.pos.x - q.x, player.pos.z - q.z) + Math.PI * 0.5, dt * 0.6);
      q.pos.set(q.x, q.y, q.z);
    }
    for (const q of hares) q.pos.set(q.x, q.y, q.z);
  }

  function draw(time) {
    const ppu = Math.max(1, K.rig.ppu);
    const tipK = clamp(TIP.full / ppu, 1, TIP.max), earK = clamp(EAR.full / ppu, 1, EAR.max);
    for (const q of hares) {
      if (!inView(K.rig, q.x, q.z, 4)) continue;
      const P = q.pose;
      P.reset();
      const B = (n) => P.b(n);
      for (const s of ['L', 'R']) {
        P.sx[B('ear' + s)] = P.sz[B('ear' + s)] = earK;
        // (the ear's own scale carries down to its tip: x and z already earK)
        P.sx[B('tip' + s)] = P.sz[B('tip' + s)] = tipK / earK;
        P.sy[B('tip' + s)] = tipK;
      }
      if (q.hop) {
        const u = clamp(q.hop.t / q.hop.T);
        const s = Math.sin(u * Math.PI);
        // stretched out at the top of the bound
        P.rx[B('body')] = (u - 0.5) * 0.5;
        P.rx[B('hind')] = 0.7 * s;
        P.rx[B('fore')] = -0.6 * s;
        P.rx[B('earL')] = -0.5 * s;
        P.rx[B('earR')] = -0.5 * s;
      } else {
        const up = smooth(q.upright);
        // sitting up: the body tips up on its haunches, ears high
        P.rx[B('body')] = -0.55 * up;
        P.oy[B('body')] = 0.035 * up;
        P.rx[B('head')] = 0.45 * up;
        P.rx[B('hind')] = 0.5 * up;
        const cr = smooth(q.crouch);
        P.sy[B('body')] = 1 - 0.18 * cr;
        P.rx[B('earL')] = 1.1 * cr - 0.4 * q.ear;
        P.rx[B('earR')] = 1.1 * cr;
        if (q.nibble > 0) {
          P.rx[B('head')] += 0.5;
          P.oy[B('head')] = -0.02 + Math.sin(time * 18) * 0.004;
        }
        if (q.wash > 0) {
          P.rx[B('body')] -= 0.5;
          P.rx[B('fore')] = -1.4;
          P.rx[B('head')] += 0.4 + Math.sin(time * 12) * 0.1;
        }
      }
      P.setRoot(q.x, q.y, q.z, q.h, 0, 0, SCALE);
      P.emit(q.light, 0);
      const gy = height(q.x, q.z);
      // a firm contact shadow (a small solid pool: look round 3), lighter in mid-bound
      (K.firm || K.shadows).add(q.x, gy, q.z, 0.14 * SCALE, 0.2 * SCALE, q.h, clamp(1 - (q.y - gy) / 1.2), 0.05);
    }
  }

  return {
    update,
    draw,
    snap,
    list: hares,
    /** make them all bolt (a test) */
    bolt() {
      for (const q of hares) {
        q.bolt = true;
        q.hops = rng.int(6, 9);
        q.state = 'hop';
        q.hop = null;
      }
    },
    creatures: () => hares.map((q) => ({ id: `hare${q.i}`, kind: 'hare', pos: q.pos, state: q.bolt ? 'bolt' : q.hop ? 'hop' : q.state })),
  };
}
