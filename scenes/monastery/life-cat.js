import * as THREE from 'three';
import { snapToPixels } from '../crypt/hero-kit.js';
import { Rng } from '../../engine/noise.js';
import { RAMP, TAU, clamp, lerp, sstep, angDiff, turnTo, headingTo, stamp, movingPool, inView } from './life-kit.js';
import { felineMaterials, buildFelineModel, felinePose, Pose } from './life-felines.js';

// The monastery cat (DESIGN.md section 4): a fat ginger tabby who keeps the kitchen warm. By day she loafs on the deep
// sill high on the kitchen's east wall (look round 2: the wall the default view sees, over the courtyard wall's
// coping; or by the south wall when the buildings module gives no sill), at night she curls up on the kitchen's warm
// doorstep. Her way up is the sill's `way` (life-places): round the kitchen's south end and into the narrow lane behind
// it, then a hop. When the mountaineer comes by she gets up and follows him a few steps, sits and watches him go, then
// pads back home. E pets her: a head rub and a purr (world 'cat' { what: 'purr' }).

const SCALE = 1.9;

export function buildCat(K, places) {
  const { ctx, world, rig, cond, player } = K;
  // (look round 3, R3-L1: a brighter coat that keeps more of its light in the eave's shade, and a full outline, so the
  // ginger loaf stands off the dark timber and stone of her sill at play zoom)
  const M = felineMaterials({ fur: RAMP('catFur'), fur2: RAMP('catCream'), pink: RAMP('catPink'), eye: RAMP('catEye'), furOpts: { lift: 0.12, skyK: 0.32, shadowRecv: 0.55, outline: 1 } });
  const stripes = (period, amt) => (v) => -amt * sstep(0.25, 0.75, Math.sin((v * TAU) / period));
  const R = buildFelineModel(M, {
    name: 'lifecat',
    fat: 1.62,
    long: 0.96,
    head: 1.04,
    tailN: 5,
    tailR0: 0.036,
    tailR1: 0.028,
    pattern: (x, y, z, part) => {
      if (part === 'body') return stripes(0.074, 0.26)(z) * sstep(0.17, 0.215, y) * (Math.abs(x) < 0.08 ? 1 : 0.6);
      if (part === 'tail') return -0.28 * sstep(0.2, 0.7, Math.sin(((0.2 - z) * TAU) / 0.07 + 0.8));
      if (part === 'leg') return stripes(0.05, 0.18)(y);
      if (part === 'head') return y > 0.31 && Math.abs(x) < 0.04 ? -0.24 * sstep(0.2, 0.8, Math.sin((x * TAU) / 0.03 + 1.6)) : 0;
      return 0;
    },
    // a cream bib and belly
    belly: (x, y, z) => Math.max(sstep(0.125, 0.105, y), z > 0.1 && y < 0.21 ? sstep(0.1, 0.16, z) : 0),
  });
  R.group.scale.setScalar(SCALE);
  K.scene.add(R.group);
  const pose = new Pose(R.bones.length);
  const pool = movingPool(ctx, 0.3, 0.42, { lean: 0.08 });
  const rng = new Rng(5150);
  const snapped = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const _mv = { x: 0, z: 0 };
  const night = places.cat; // the doorstep (buildings.anchors.kitchenStep)
  const day = places.catSun || places.cat; // the sunny sill (buildings.anchors.catSill) or a spot by the wall
  const homeNow = () => (cond.night || cond.snowy > 0.5 ? night : day);
  // the way to the sill: [{ x, z, lane }] from the courtyard to the foot she hops up from (its last point); the `lane`
  // points are in the lane behind the kitchen, narrower than her walking circle, so she follows them as a path there
  const way = day.raised && Array.isArray(day.way) && day.way.length ? day.way : null;
  // a raised home (the sill) is reached with a hop from its foot: the way's end, else the snow in front of it ("out"
  // is the way down)
  const footOf = (hm) => (hm.raised && hm === day && way ? way[way.length - 1] : hm.raised && hm.out ? { x: hm.x + hm.out.x * 0.8, z: hm.z + hm.out.z * 0.8 } : hm);
  const JUMP_UP = 0.5, JUMP_DOWN = 0.42;

  const st = {
    x: day.x, z: day.z, y: day.y ?? world.standHeight(day.x, day.z), h: day.ry ?? 0,
    speed: 0, phase: 0, phaseAcc: 0, moveK: 0, time: 0,
    w: { stand: 0, sit: 0, loaf: 1, sleep: 0 }, posture: 'loaf',
    state: 'home', t: 0, act: null, nextAct: 6,
    look: { yaw: 0, pitch: 0 }, ear: 0, earSide: 1, earT: 2, flick: 0, flickT: 3, blink: 0, blinkT: 3,
    purr: 0,
    on: null, // the raised home she sits on (the sill), or null on the ground
    jump: null, // a hop up onto the sill or down off it: { x0, z0, y0, x1, z1, y1, t, dur, onto, lane }
    lane: false, // in the lane behind the kitchen (on the way's lane points)
    path: null, // the points she is walking through: { pts, i, to }
  };
  const it = world.addInteractable({
    id: 'cat',
    pos: new THREE.Vector3(st.x, st.y + 0.4, st.z),
    r: 1.0,
    label: 'Pet the cat',
    icon: 'hand',
    gesture: 'pat',
    kind: 'cat',
    onInteract(actor) {
      st.act = { name: 'headbutt', t: 0, dur: 2.2 };
      st.purr = 3;
      if (actor?.pos) st.h = headingTo(actor.pos.x - st.x, actor.pos.z - st.z);
      K.emit('cat', { x: st.x, y: st.y, z: st.z }, { what: 'purr' });
      return true;
    },
  });

  function snap() {
    const hm = homeNow();
    st.x = hm.x;
    st.z = hm.z;
    st.y = hm.y ?? world.standHeight(hm.x, hm.z);
    st.h = hm.ry ?? st.h;
    st.on = hm.raised ? hm : null;
    st.jump = null;
    st.lane = false;
    st.path = null;
    st.state = 'home';
    st.posture = cond.night ? 'sleep' : 'loaf';
    for (const k of Object.keys(st.w)) st.w[k] = k === st.posture ? 1 : 0;
  }
  snap();

  /** a hop from where she is to (x1, z1) at height y1: up onto a raised home (onto) or down off it (onto null) */
  function hop(x1, z1, y1, onto) {
    st.jump = { x0: st.x, z0: st.z, y0: st.y, x1, z1, y1, t: 0, dur: onto ? JUMP_UP : JUMP_DOWN, onto };
    st.h = headingTo(x1 - st.x, z1 - st.z);
    st.posture = 'stand';
  }
  /** off the sill first (to its foot), when she has somewhere else to go */
  function hopDown() {
    const f = footOf(st.on);
    const lane = st.on === day && !!way;
    hop(f.x, f.z, world.standHeight(f.x, f.z), null);
    st.jump.lane = lane;
    st.path = null;
  }

  // ---- the way round the kitchen and through the lane ----
  /** can she walk straight from a to b (nothing in her way: the kitchen, the barrels, the gate's leaf...) */
  function clear(ax, az, bx, bz) {
    const d = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.ceil(d / 0.25));
    for (let i = 1; i < n; i++) {
      const t = i / n, px = ax + (bx - ax) * t, pz = az + (bz - az) * t;
      const m = world.move(px, pz, px, pz, 0.26, _mv);
      if (Math.abs(m.x - px) + Math.abs(m.z - pz) > 0.03) return false;
    }
    return true;
  }
  /** the nearest of the way's points (lane points or the others) to (x, z) */
  function nearestOn(x, z, lane) {
    let k = -1, bd = Infinity;
    way.forEach((p, i) => {
      if (!!p.lane !== lane) return;
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < bd) { bd = d; k = i; }
    });
    return k;
  }
  /** the points to walk through to reach home hm (its foot last) */
  function plan(hm) {
    if (!way) return [footOf(hm)];
    // (followed in along the lane: she is in it)
    if (!st.lane) {
      const lp = way.filter((p) => p.lane).map((p) => [p.x, p.z]);
      if (lp.length > 1) {
        let best = Infinity;
        for (let i = 0; i + 1 < lp.length; i++) {
          const [ax, az] = lp[i], [bx, bz] = lp[i + 1];
          const vx = bx - ax, vz = bz - az, l2 = vx * vx + vz * vz || 1;
          const t = clamp(((st.x - ax) * vx + (st.z - az) * vz) / l2);
          best = Math.min(best, Math.hypot(st.x - ax - vx * t, st.z - az - vz * t));
        }
        if (best < 0.35) st.lane = true;
      }
    }
    if (hm === day && hm.raised) {
      // in: from the lane point she is at, or from the furthest point of the way she can walk straight to
      if (st.lane) return way.slice(nearestOn(st.x, st.z, true));
      let k = -1;
      for (let i = way.length - 1; i >= 0 && k < 0; i--) if (!way[i].lane && clear(st.x, st.z, way[i].x, way[i].z)) k = i;
      return way.slice(k < 0 ? nearestOn(st.x, st.z, false) : k);
    }
    // out: back down the lane to its mouth, then round the kitchen when the straight line home is blocked
    const pts = st.lane ? laneOut() : [];
    const from = pts.length ? pts[pts.length - 1] : st;
    const f = footOf(hm);
    if (!clear(from.x, from.z, f.x, f.z)) {
      let k = -1;
      for (let i = 0; i < way.length && k < 0; i++) if (!way[i].lane && clear(from.x, from.z, way[i].x, way[i].z)) k = i;
      if (k < 0) k = nearestOn(from.x, from.z, false);
      for (let i = k; i >= 0; i--) if (!way[i].lane && way[i] !== from) pts.push(way[i]);
    }
    pts.push({ x: f.x, z: f.z });
    return pts;
  }
  /** back along the lane from where she is to its mouth's outside point */
  function laneOut() {
    const pts = [];
    for (let i = nearestOn(st.x, st.z, true); i >= 0; i--) {
      pts.push(way[i]);
      if (!way[i].lane) break;
    }
    return pts;
  }
  /** a leg in or along the lane: straight to the point, past the colliders (the lane is narrower than her circle) */
  function glideTo(tx, tz, v, dt) {
    const dx = tx - st.x, dz = tz - st.z, d = Math.hypot(dx, dz);
    if (d < 0.04) {
      st.speed = 0;
      return d;
    }
    st.h = turnTo(st.h, headingTo(dx, dz), dt * 6);
    const sp = Math.min(d, v * dt * clamp(d / 0.4, 0.35, 1));
    st.x += (dx / d) * sp;
    st.z += (dz / d) * sp;
    st.speed = sp / Math.max(dt, 1e-4);
    return d;
  }
  /** walk st.path (for `to`, planned when it changes); true once at its end */
  function walkPath(to, pts, v, dt) {
    if (!st.path || st.path.to !== to) st.path = { pts: pts(), i: 0, to };
    const P = st.path;
    const p = P.pts[P.i];
    const d = p.lane || st.lane ? glideTo(p.x, p.z, v, dt) : walkTo(p.x, p.z, v, dt);
    if (d < 0.14) {
      st.lane = !!p.lane;
      P.i++;
      if (P.i >= P.pts.length) {
        st.path = null;
        return true;
      }
    }
    return false;
  }

  function walkTo(tx, tz, v, dt) {
    const dx = tx - st.x, dz = tz - st.z, d = Math.hypot(dx, dz);
    if (d < 0.04) {
      st.speed = 0;
      return d;
    }
    st.h = turnTo(st.h, headingTo(dx, dz), dt * 5);
    const face = Math.cos(angDiff(st.h, headingTo(dx, dz)));
    const sp = v * clamp(face * 1.5 - 0.3) * clamp(d / 0.4, 0.3, 1);
    const m = world.move(st.x, st.z, st.x + Math.sin(st.h) * sp * dt, st.z + Math.cos(st.h) * sp * dt, 0.28, _mv);
    st.speed = Math.hypot(m.x - st.x, m.z - st.z) / Math.max(dt, 1e-4);
    st.x = m.x;
    st.z = m.z;
    return d;
  }

  function update(dt) {
    st.time += dt;
    st.t += dt;
    if (cond.jump) snap();
    if (st.hold) {
      st.posture = st.hold;
      for (const k of Object.keys(st.w)) st.w[k] = k === st.hold ? 1 : 0;
      st.moveK = 0;
      st.y = st.on ? st.on.y : world.standHeight(st.x, st.z);
      return;
    }
    const hm = homeNow();
    const dHome = Math.hypot(st.x - hm.x, st.z - hm.z);
    const dp = player.has ? player.dist(st.x, st.z) : Infinity;
    let moving = false;
    if (st.act) {
      st.act.t += dt;
      if (st.act.t >= st.act.dur) st.act = null;
    }
    if (st.purr > 0) st.purr -= dt;
    // a hop in the air: an arc from the snow to the sill or back down, nothing else meanwhile
    if (st.jump) {
      const j = st.jump;
      j.t += dt;
      const u = clamp(j.t / j.dur);
      st.x = lerp(j.x0, j.x1, u);
      st.z = lerp(j.z0, j.z1, u);
      st.y = lerp(j.y0, j.y1, u) + Math.sin(u * Math.PI) * (0.22 + 0.25 * Math.abs(j.y1 - j.y0));
      st.posture = 'stand';
      for (const k of Object.keys(st.w)) st.w[k] = k === 'stand' ? 1 : 0;
      st.moveK = 0;
      if (u >= 1) {
        st.jump = null;
        st.on = j.onto;
        st.lane = !j.onto && !!j.lane;
        st.t = 0;
        if (j.onto) st.posture = 'sit';
      }
      it.pos.set(st.x, st.y + 0.3, st.z);
      return;
    }
    // the home moved (dusk, snowfall) while she sits on the sill: down she comes first
    if (st.on && st.on !== hm && st.state === 'home') {
      hopDown();
      return;
    }
    switch (st.state) {
      case 'home': {
        if (st.on !== hm && dHome > 0.25) {
          st.posture = 'stand';
          if (way) {
            // by the way (round the kitchen, through the lane), then a hop up onto the sill
            const there = walkPath(hm, () => plan(hm), 1.1, dt);
            moving = true;
            if (there && hm.raised) hop(hm.x, hm.z, hm.y, hm);
            break;
          }
          // to the foot of a raised home, then a hop up onto it
          const f = footOf(hm);
          const dF = Math.hypot(st.x - f.x, st.z - f.z);
          if (hm.raised && dF < 0.25) {
            hop(hm.x, hm.z, hm.y, hm);
            break;
          }
          walkTo(f.x, f.z, 1.1, dt);
          moving = true;
          break;
        }
        st.path = null;
        st.h = turnTo(st.h, hm.ry ?? st.h, dt * 2);
        // settle: loaf by day, curled asleep at night; a groom or a yawn now and then
        if (st.posture === 'stand') st.posture = 'sit';
        if (st.t > 4 && st.posture === 'sit') st.posture = cond.night ? 'sleep' : 'loaf';
        st.nextAct -= dt;
        if (st.nextAct < 0 && !st.act && st.posture !== 'sleep') {
          st.nextAct = rng.float(6, 14);
          const r = rng.next();
          st.act = { name: r < 0.45 ? 'groom' : r < 0.75 ? 'yawn' : 'stretch', t: 0, dur: r < 0.45 ? 3.2 : r < 0.75 ? 1.6 : 1.8 };
        }
        // you come by: up she gets (and down off the sill)
        if (dp < 3.2 && st.purr <= 0 && cond.snowy < 0.5) {
          st.state = 'follow';
          st.t = 0;
          st.posture = 'stand';
          if (rng.next() < 0.5) {
            st.act = { name: 'meow', t: 0, dur: 0.8 };
            K.emit('cat', { x: st.x, y: st.y, z: st.z }, { what: 'meow' });
          }
          if (st.on) hopDown();
        }
        break;
      }
      case 'follow': {
        st.posture = 'stand';
        const tx = player.pos.x, tz = player.pos.z;
        const d = Math.hypot(tx - st.x, tz - st.z);
        if (st.lane && way) {
          // out of the lane first, to its mouth
          walkPath('out', laneOut, 1.5, dt);
          moving = true;
        } else if (d > 1.25) {
          walkTo(tx, tz, 1.5, dt);
          moving = true;
        } else st.h = turnTo(st.h, headingTo(tx - st.x, tz - st.z), dt * 3);
        // a few steps only: then she sits and watches you go
        if (dHome > 5.5 || st.t > 12 || dp > 9) {
          st.state = 'watch';
          st.t = 0;
          st.posture = 'sit';
        }
        break;
      }
      case 'watch': {
        st.posture = 'sit';
        if (player.has) st.h = turnTo(st.h, headingTo(player.pos.x - st.x, player.pos.z - st.z), dt * 1.5);
        if (st.t > 4 && (dp > 4 || st.t > 9)) {
          st.state = 'home';
          st.t = 0;
          st.posture = 'stand';
        }
        break;
      }
      default:
        st.state = 'home';
    }
    // the gait
    if (!moving) st.speed = 0;
    const mg = clamp((st.speed - 0.05) / 0.3);
    st.moveK += (mg - st.moveK) * (1 - Math.exp(-dt * (mg > st.moveK ? 10 : 7)));
    const before = st.phaseAcc;
    if (st.moveK > 0.02) st.phaseAcc += (st.speed * dt) / (0.44 * SCALE);
    st.phase = st.phaseAcc % 1;
    if (st.moveK > 0.35 && Math.floor(st.phaseAcc * 2) > Math.floor(before * 2)) {
      const side = Math.floor(st.phaseAcc * 2) % 2 ? 1 : -1;
      const c = Math.cos(st.h), s = Math.sin(st.h);
      stamp(K, st.x + side * 0.08 * c + 0.2 * s, st.z - side * 0.08 * s + 0.2 * c, st.h, 'cat', side);
    }
    const rate = st.posture === 'stand' ? 7 : st.posture === 'sleep' ? 1.2 : 3.2;
    for (const k of Object.keys(st.w)) st.w[k] += ((st.posture === k ? 1 : 0) - st.w[k]) * (1 - Math.exp(-dt * rate));
    // the look: at you when you are near and she is awake
    let gy = 0, gp = 0;
    if (player.has && dp < 5 && st.w.sleep < 0.3 && st.moveK < 0.5) {
      const yaw = angDiff(st.h, headingTo(player.pos.x - st.x, player.pos.z - st.z));
      if (Math.abs(yaw) < 2.2) {
        gy = clamp(yaw, -1.2, 1.2);
        gp = -Math.min(0.5, Math.atan2(1.2, dp) * 0.6);
      }
    }
    const kl = 1 - Math.exp(-dt * 4);
    st.look.yaw += (gy - st.look.yaw) * kl;
    st.look.pitch += (gp - st.look.pitch) * kl;
    st.earT -= dt;
    if (st.earT < 0) {
      st.ear = 1;
      st.earSide = rng.next() < 0.5 ? 1 : -1;
      st.earT = rng.float(1.5, 5);
    }
    st.ear = Math.max(0, st.ear - dt * 5);
    st.flickT -= dt;
    if (st.flickT < 0) {
      st.flick = 1;
      st.flickT = rng.float(2, 6);
    }
    st.flick = Math.max(0, st.flick - dt * 3);
    st.blinkT -= dt;
    if (st.blinkT < 0) {
      st.blink = 0.14;
      st.blinkT = rng.float(2.5, 6);
    }
    st.blink = Math.max(0, st.blink - dt);
    // at home she sits on the doorstep or up on the sill (its own height), else on the ground
    const atHome = st.state === 'home' && dHome < 0.3;
    st.y = st.on ? st.on.y : atHome && hm.y !== undefined && !hm.raised ? hm.y : world.standHeight(st.x, st.z);
    it.pos.set(st.x, st.y + 0.3, st.z);
    // breath in the cold
    if (cond.cold && st.w.sleep < 0.5 && Math.floor(st.time / 3) !== Math.floor((st.time - dt) / 3) && inView(rig, st.x, st.z)) {
      const f = st.h;
      K.puffs.breath(st.x + Math.sin(f) * 0.32 * SCALE, st.y + 0.26 * SCALE, st.z + Math.cos(f) * 0.32 * SCALE, Math.sin(f) * 0.12, Math.cos(f) * 0.12, 0.6);
    }
  }

  function draw() {
    const vis = inView(rig, st.x, st.z, 6);
    R.group.visible = vis;
    if (!vis) {
      pool.move(st.x, st.z, st.h, undefined, 0);
      return;
    }
    const a = st.act;
    const shut = st.w.sleep > 0.5 || st.blink > 0 || st.purr > 0 || (a && a.name === 'yawn' && a.t > 0.3 && a.t < a.dur - 0.3);
    R.show('eyes', !shut);
    R.show('mouth', !!(a && ((a.name === 'yawn' && a.t > 0.35 && a.t < a.dur - 0.35) || (a.name === 'meow' && a.t > 0.1 && a.t < 0.5))));
    pose.clear();
    felinePose(R, pose, st);
    R.apply(pose);
    tmp.set(st.x, st.y, st.z);
    snapToPixels(rig, tmp, snapped);
    R.group.position.copy(snapped);
    R.group.rotation.y = st.h;
    R.group.updateMatrixWorld(true);
    // (on the narrow sill a slimmer pool that stays on it; none in mid-hop)
    pool.rx = st.on ? 0.2 : 0.3;
    pool.lean = st.on ? 0.02 : 0.08;
    pool.move(st.x, st.z, st.h, st.y + 0.02, st.jump ? 0 : 0.9);
  }

  return {
    update,
    draw,
    snap,
    st,
    rig: R,
    get state() {
      return st.state;
    },
    get pos() {
      return new THREE.Vector3(st.x, st.y, st.z);
    },
    /** pet her (as E does) */
    pet() {
      return it.onInteract(world.actor || null);
    },
    /** a posture for stills: 'stand' | 'sit' | 'loaf' | 'sleep' */
    setPosture(p) {
      st.posture = p;
      for (const k of Object.keys(st.w)) st.w[k] = k === p ? 1 : 0;
    },
    /** hold a posture for a still (null lets her go): 'stand' | 'sit' | 'loaf' | 'sleep' */
    hold(p) {
      st.hold = p || null;
      if (p) for (const k of Object.keys(st.w)) st.w[k] = k === p ? 1 : 0;
    },
    place(x, z, ry = st.h) {
      st.x = x;
      st.z = z;
      st.h = ry;
      st.on = null;
      st.jump = null;
      st.lane = false;
      st.path = null;
      st.y = world.standHeight(x, z);
    },
    /** her two homes: by day (the sill) and at night (the doorstep) */
    homes: { day, night },
    creatures: () => [{ id: 'cat', kind: 'cat', pos: new THREE.Vector3(st.x, st.y, st.z), state: st.state }],
  };
}
