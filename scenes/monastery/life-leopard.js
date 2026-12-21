import * as THREE from 'three';
import { snapToPixels } from '../crypt/hero-kit.js';
import { Rng, hash2 } from '../../engine/noise.js';
import { RAMP, TAU, clamp, lerp, sstep, angDiff, turnTo, headingTo, stamp, movingPool, inView, Track } from './life-kit.js';
import { felineMaterials, buildFelineModel, felinePose, Pose, CURL } from './life-felines.js';

// The snow leopard (DESIGN.md section 4): smoky pale grey with dark rosettes and a long thick tail. By day she sleeps
// curled on her ledge on the West Spur's south cliff, the tail over her nose. At dusk she wakes and pads along the
// cliff, low and slow, stopping to sit and look out; at night she lies on the ledge watching. She only watches: her
// head follows the mountaineer when he is in sight. In a blizzard she sleeps.

const SCALE = 2.6;
// asleep she lies a quarter turn round from the ledge's way (look round 3, R3-L1): her curl's open side, the head
// tucked in and the ringed tail wrapped over her nose, then faces the default view (az 45), not her back
const SLEEP_TURN = Math.PI / 2;

// rosettes: a jittered grid of cells in bind space; a dark broken ring round a slightly darker middle
function rosettes(x, y, z, cell, part) {
  const gx = x / cell, gy = y / cell, gz = z / cell;
  const ix = Math.floor(gx), iy = Math.floor(gy), iz = Math.floor(gz);
  let best = 9, ang = 0;
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
    const cx = ix + a, cy = iy + b, cz = iz + c;
    const h1 = hash2(cx * 7 + cz, cy, 31), h2 = hash2(cx, cy * 5 + cz, 37), h3 = hash2(cz, cx + cy, 41);
    const px = cx + 0.2 + 0.6 * h1, py = cy + 0.2 + 0.6 * h2, pz = cz + 0.2 + 0.6 * h3;
    const d = Math.hypot(gx - px, gy - py, gz - pz);
    if (d < best) {
      best = d;
      ang = Math.atan2(gz - pz, gx - px);
    }
  }
  if (part === 'head' || part === 'leg') return best < 0.32 ? -0.42 : 0; // small solid spots
  // a ring with a break in it round a darker middle (look round 3: a wider, darker ring and a darker middle, so at play
  // zoom her back reads as a dark-spotted grey coat, not a pale one with faint marks)
  const ring = best > 0.17 && best < 0.47 && Math.sin(ang * 3 + x * 40) > -0.7;
  return ring ? -0.52 : best < 0.17 ? -0.22 : 0;
}

/** the tail: thick dark rings along it, a dark tip (look round 3: the tail over her nose is what reads as a cat) */
function tailBands(z) {
  // z runs down the tail from about -0.24 (its root) towards -0.76 (its tip) in bind units
  const u = Math.max(0, -0.24 - z) / 0.52;
  const ring = Math.sin(u * Math.PI * 2 * 4.5 + 0.6) > 0.25 ? -0.46 : -0.08;
  return u > 0.82 ? -0.6 : ring;
}

export function buildLeopard(K, places) {
  const { ctx, world, rig, cond, player } = K;
  const L = places.leopard;
  if (!L?.ledge) return null;
  // (look round 3: less wrap and a little less sky, so the curl has a lit back and a shaded flank at play zoom)
  const M = felineMaterials({ fur: RAMP('leopard'), fur2: RAMP('leopardBelly'), pink: RAMP('leopardBelly'), eye: RAMP('leopardEye'), eyeGlow: [0.5, 0.7, 0.5], furOpts: { grain: 0.16, wrap: 0.1, skyK: 0.24, outline: 1 } });
  const R = buildFelineModel(M, {
    name: 'leopard',
    fat: 1.12,
    long: 1.18,
    head: 0.9,
    ear: 0.72,
    earTall: 0.62,
    earSpread: 1.4,
    earTip: -0.25,
    legR: 1.3,
    tailN: 7,
    tailSeg: 0.074,
    tailR0: 0.046,
    tailR1: 0.042,
    tailTip: 0,
    socks: false,
    pattern: (x, y, z, part) => (part === 'tail' ? tailBands(z) : rosettes(x, y, z, part === 'head' ? 0.03 : 0.084, part) + (part === 'body' ? -0.06 * sstep(0.2, 0.25, y) : 0)),
    belly: (x, y, z) => sstep(0.13, 0.1, y),
  });
  R.group.scale.setScalar(SCALE);
  K.scene.add(R.group);
  const pose = new Pose(R.bones.length);
  // (look round 3: a firmer pool under her, a solid core, so the curl sits on the ledge's snow at play zoom)
  const pool = movingPool(ctx, 0.46, 0.85, { lean: 0.12, solid: 0.6, depth: 1.1 });
  const rng = new Rng(7373);
  const snapped = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const path = new Track(L.path && L.path.length > 1 ? L.path : [[L.ledge.x - 1.2, L.ledge.z], [L.ledge.x + 1.2, L.ledge.z]], false);
  const st = {
    x: L.ledge.x, z: L.ledge.z, y: L.ledge.y, h: (L.ledge.ry ?? 0) + SLEEP_TURN,
    speed: 0, phase: 0, phaseAcc: 0, moveK: 0, time: 0,
    w: { stand: 0, sit: 0, loaf: 0, sleep: 1 }, posture: 'sleep',
    state: 'sleep', t: 0, s: path.len / 2, dir: 1,
    look: { yaw: 0, pitch: 0 }, ear: 0, earSide: 1, earT: 3, flick: 0, flickT: 4,
    tailLow: true, prowl: true, tailK: 0.6, act: null,
    // her curl: the island cat's, the head a little less tucked and the ears up, so the face shows at the curl's end
    curl: { ...CURL, headR: [0.45, 1.0, 0.3], headT: [0, -0.05, 0], ear: [0.05, 0.25] },
  };
  const sleepRy = (L.ledge.ry ?? 0) + SLEEP_TURN;
  const mode = () => (cond.blizzard > 0.5 ? 'sleep' : cond.dusk ? 'prowl' : cond.night ? 'watch' : 'sleep');
  let m = mode();
  const setPosture = (p, instant = false) => {
    st.posture = p;
    if (instant) for (const k of Object.keys(st.w)) st.w[k] = k === p ? 1 : 0;
  };
  function snap() {
    m = mode();
    st.x = L.ledge.x;
    st.z = L.ledge.z;
    st.h = m === 'sleep' ? sleepRy : L.ledge.ry ?? 0;
    st.s = path.nearest(st.x, st.z);
    setPosture(m === 'sleep' ? 'sleep' : m === 'watch' ? 'loaf' : 'stand', true);
    st.state = m;
    st.t = 0;
  }
  snap();

  function update(dt) {
    st.time += dt;
    st.t += dt;
    if (cond.jump) snap();
    if (st.hold) {
      for (const k of Object.keys(st.w)) st.w[k] = k === st.hold ? 1 : 0;
      st.posture = st.hold;
      st.moveK = st.hold === 'walk' ? 1 : 0;
      if (st.hold === 'sleep') st.h = sleepRy;
      if (st.hold === 'walk') {
        st.w.stand = 1;
        st.phase = (st.time * 0.4) % 1;
      }
      st.y = world.standHeight(st.x, st.z);
      return;
    }
    const md = mode();
    if (md !== m) {
      m = md;
      st.state = m;
      st.t = 0;
      if (m === 'prowl') st.act = { name: 'stretch', t: 0, dur: 1.8 };
    }
    if (st.act) {
      st.act.t += dt;
      if (st.act.t >= st.act.dur) st.act = null;
    }
    let moving = false;
    if (m === 'prowl') {
      // pad along the cliff and back, now and then sit and look out
      if (st.sub === 'sit') {
        setPosture('sit');
        if (st.t > st.dur) {
          st.sub = null;
          st.t = 0;
        }
      } else {
        setPosture('stand');
        if (st.w.stand > 0.6 && !st.act) {
          st.s += st.dir * 0.5 * dt;
          if (st.s > path.len - 0.1 || st.s < 0.1) {
            st.dir = -st.dir;
            st.s = clamp(st.s, 0.1, path.len - 0.1);
          }
          const o = path.at(st.s + st.dir * 0.3, {});
          st.h = turnTo(st.h, headingTo(o.x - st.x, o.z - st.z), dt * 3);
          const p = path.at(st.s, {});
          st.speed = Math.hypot(p.x - st.x, p.z - st.z) / Math.max(dt, 1e-4);
          st.x = p.x;
          st.z = p.z;
          moving = true;
          if (st.t > 6 && rng.next() < dt / 7) {
            st.sub = 'sit';
            st.t = 0;
            st.dur = rng.float(4, 9);
          }
        }
      }
    } else if (m === 'watch') {
      setPosture('loaf');
      st.h = turnTo(st.h, L.ledge.ry ?? 0, dt * 0.5);
    } else {
      // she turns as she settles (her curl's open side to the default view)
      setPosture('sleep');
      st.h = turnTo(st.h, sleepRy, dt * 1.2);
    }
    if (!moving) st.speed = 0;
    const mg = clamp((st.speed - 0.05) / 0.3);
    st.moveK += (mg - st.moveK) * (1 - Math.exp(-dt * 6));
    const before = st.phaseAcc;
    if (st.moveK > 0.02) st.phaseAcc += (st.speed * dt) / (0.5 * SCALE);
    st.phase = st.phaseAcc % 1;
    if (st.moveK > 0.35 && Math.floor(st.phaseAcc * 2) > Math.floor(before * 2)) {
      const side = Math.floor(st.phaseAcc * 2) % 2 ? 1 : -1;
      const c = Math.cos(st.h), s = Math.sin(st.h);
      stamp(K, st.x + side * 0.12 * c + 0.4 * s, st.z - side * 0.12 * s + 0.4 * c, st.h, 'cat', side, 1.7);
    }
    const rate = st.posture === 'stand' ? 4 : st.posture === 'sleep' ? 0.8 : 2.4;
    for (const k of Object.keys(st.w)) st.w[k] += ((st.posture === k ? 1 : 0) - st.w[k]) * (1 - Math.exp(-dt * rate));
    // she watches you: the head follows the mountaineer in sight (awake)
    let gy = 0, gp = 0;
    const dp = player.has ? player.dist(st.x, st.z) : Infinity;
    if (dp < 26 && st.w.sleep < 0.4) {
      const yaw = angDiff(st.h, headingTo(player.pos.x - st.x, player.pos.z - st.z));
      gy = clamp(yaw, -1.3, 1.3);
      gp = clamp(-Math.atan2(player.pos.y - st.y, Math.max(1, dp)) * 0.8, -0.5, 0.6);
    } else if (st.w.sleep < 0.4) gy = Math.sin(st.time * 0.15) * 0.6;
    const kl = 1 - Math.exp(-dt * 2.5);
    st.look.yaw += (gy - st.look.yaw) * kl;
    st.look.pitch += (gp - st.look.pitch) * kl;
    st.earT -= dt;
    if (st.earT < 0) {
      st.ear = 1;
      st.earSide = rng.next() < 0.5 ? 1 : -1;
      st.earT = rng.float(2, 6);
    }
    st.ear = Math.max(0, st.ear - dt * 4);
    st.flickT -= dt;
    if (st.flickT < 0) {
      st.flick = 1;
      st.flickT = rng.float(3, 7);
    }
    st.flick = Math.max(0, st.flick - dt * 2);
    st.y = world.standHeight(st.x, st.z);
  }

  function draw() {
    const vis = inView(rig, st.x, st.z, 6);
    R.group.visible = vis;
    if (!vis) {
      pool.move(st.x, st.z, st.h, undefined, 0);
      return;
    }
    R.show('eyes', st.w.sleep < 0.5);
    R.show('mouth', false);
    pose.clear();
    felinePose(R, pose, st);
    R.apply(pose);
    tmp.set(st.x, st.y, st.z);
    snapToPixels(rig, tmp, snapped);
    R.group.position.copy(snapped);
    R.group.rotation.y = st.h;
    R.group.updateMatrixWorld(true);
    pool.move(st.x, st.z, st.h, st.y + 0.02, 1);
  }

  return {
    update,
    draw,
    snap,
    st,
    rig: R,
    get state() {
      return m;
    },
    get pos() {
      return new THREE.Vector3(st.x, st.y, st.z);
    },
    setPosture: (p) => setPosture(p, true),
    /** hold a posture for a still (null lets her go): 'stand' | 'walk' | 'sit' | 'loaf' | 'sleep' */
    hold(p) {
      st.hold = p || null;
    },
    creatures: () => [{ id: 'leopard', kind: 'leopard', pos: new THREE.Vector3(st.x, st.y, st.z), state: m }],
  };
}
