import * as THREE from 'three';
import { TAU, PACE, clamp, clamp01, sstep, lerp, keys, wrapAngle, makeHero, Spring, Swing, snapToPixels } from '../crypt/hero-kit.js';
import { buildModel, LAMP_AT, MOUTH, SCALE, PACK, KETTLE, MUG, HANG } from './characters-model.js';
import { makeMaterial } from '../../engine/material.js';
import { defineRamp } from '../../engine/palette.js';

// The mountaineer, the Snow Monastery's one hero (docs/monastery/DESIGN.md section 3), on the crypt hero kit
// (scenes/crypt/hero-kit.js, imported read only: rig, mover, gait, gestures, lights, pools). The body is
// characters-model.js; the controls that drive him are characters-controls.js. Notes: docs/monastery/mountaineer.md.
//
//   WASD   walk (screen relative), Shift a heavy jog with the pack bouncing; slower in deep snow (layout.snowDepthAt),
//          knees high; every footfall stamps a boot print (world.prints) and emits the kit's 'step' event
//   E      use what is in front of him (world.addInteractable), else a reach with the free hand
//   Q      held: the lamp raised overhead (a wider, brighter pool); world event 'lamp' { raised }
//   Space  the toboggan: on a snowy slope over about 14 degrees he sits on his pack and slides downhill, steering a
//          little with the stick (back brakes, Space again stops), kicking up snow and leaving a 'slide' trail; on flat
//          ground he plants the staff and hops
//   idle   stamps his feet, blows into a mitten, checks the lantern, looks out at the view, glances about
//
// For other modules (the lift, the springs, benches, the finale): hero.carry(fn | null), hero.sitAt({ x, y, z, ry } |
// null), hero.pose(name, phase) for stills, hero.release(). The lantern on the staff's crook is a night light
// (radius 4.5 m, a gentle flicker; the glass keeps a small glow by day) that swings as a damped pendulum.

export const KIND = 'mountaineer';
const HEIGHT = 1.62; // shown metres to the top of the hat (the bobble 1.72, the pack's frame 1.94)
const RADIUS = 0.27;
// the design speeds at pace 1; play runs at PACE.k (2): a walk of 2.6 m/s and a jog of 5 m/s
const WALK = 1.3;
const RUN = 2.5;
export const LAMP = { radius: 4.5, intensity: 1.7, color: '#ffb466', raisedRadius: 6.6, raisedK: 1.5 };
// the toboggan: start on snow steeper than minDeg; friction by surface; top speed; how hard the stick steers
export const SLIDE = { minDeg: 14, max: 8.5, steer: 0.6, turn: 2.4, drag: 0.035, brake: 0.4, stop: 0.45, trail: 0.32 };
const MU = { snow: 0.1, packed: 0.07, ice: 0.035, water: 0.9 };
const MU_ELSE = 0.55;
const SLIDE_ON = new Set(['snow', 'packed', 'ice']);
// the toboggan (look round 1: he read as standing on a board): his hips drop onto the pack laid flat, its bag a
// little sunk in the powder (SLED_Y: the pack's drop from its place on his back, bind metres), its nose tipped up
// like a sled's (SLED_NOSE radians)
const SLIDE_DROP = 0.19;
const SLED_Y = -0.86;
const SLED_NOSE = 0.12;
const SLED_TOP = -0.29; // the frame's top telescoped down (bind metres along the pack), so the bedroll is the nose
// a bath: the water line on his body (bind metres: the upper chest, just under the shoulders' baffle)
const BATH_LINE = 0.79;
// how much snow slows him (layout.snowDepthAt, 0 on paths, about 0.28 on open snow, up to 0.5 in hollows): a little
// on ordinary snow (0.88 of his speed at 0.3 m), a lot in the deep drifts (0.55 at 0.5 m)
const deepSpeed = (d) => (d <= 0.3 ? 1 - 0.4 * d : Math.max(0.5, 0.88 - 1.65 * (d - 0.3)));
// how much of the deep-snow look (knees high, boots sunk) a depth gets: none on packed snow, full at 0.5 m
const deepLook = (d) => clamp01((d - 0.12) / 0.38);

// how he walks (kit walkPose options): a sturdy plod, the right arm holds the staff, a heavy forward-leaning jog
const GAIT = {
  stride: 0.95, knee: 1.05, bob: 1.1, twist: 0.7, lean: 1.25, arms: 0.85, armL: 0.95, armR: 'hold', elbows: 1, head: 0.8,
  breath: 1.25, breathPeriod: 4.0, sway: 1, armOut: 0.22, elbow: 0.22,
  cycle: 1.0, runCycle: 1.6,
};
const IDLES = [['look', 2], ['view', 1.4], ['stamp', 1.2], ['blow', 1.2], ['check', 1]];
const IDLE_NAMES = new Set(IDLES.map(([n]) => n));

// the hot-spring rest (look round 3, enrichment 6): a few seconds into a bath he settles (`k` eases up over about two
// seconds): his breath stops puffing, he lets out one long sigh (world 'sigh'), snow settles on his hat (faster while
// it snows), the follow camera eases in a step (characters-controls.js reads hero.restK) and the steam thickens and a
// yak comes over (life-rest.js reads it too). Getting up undoes it: the camera eases back, the hat's snow falls off.
const REST = { after: 3.2, up: 0.85, down: 2.4, hatSnow: 26, hatSnowing: 11, hatOff: 1.6 };
// the hat's snow: a lumpy cap over the dome (bind metres, the head's bone), grown from inside the knit
const HAT_SNOW = [[0.205, 1.388], [0.19, 1.43], [0.166, 1.47], [0.132, 1.505], [0.092, 1.532], [0.052, 1.552], [0.02, 1.562]];

// ---- exact orientation for things that hang or stand (the kit's hang() sums Euler angles, which drifts once an arm
// turns a lot: the raised lamp leaned the staff over). These build the parent chain's rotation from the pose buffer
// and set the bone's own turn so it ends up at the wanted turn in the body's frame. No allocation.
const _qc = new THREE.Quaternion();
const _qw = new THREE.Quaternion();
const _qo = new THREE.Quaternion();
const _eu = new THREE.Euler();

/** the rotation the chain of bones (root first) adds up to, from the pose buffer (every bone 'YXZ') */
function chainQuat(P, chain, out) {
  out.identity();
  for (let i = 0; i < chain.length; i++) {
    const o = chain[i] * 9;
    _eu.set(P.a[o], P.a[o + 1], P.a[o + 2], 'YXZ');
    out.multiply(_qw.setFromEuler(_eu));
  }
  return out;
}
/**
 * Turn `bone` so that, under its parents (chain, root first), it ends up turned (wx, wy, wz) in the body's frame
 * ('YXZ': x tips it forward, z to his left): 0 0 0 stands it up or hangs it straight down. k blends from the turn it
 * has so far (0) to that (1).
 */
function setWorldTurn(P, bone, chain, wx, wy, wz, k = 1) {
  chainQuat(P, chain, _qc).invert();
  _eu.set(wx, wy, wz, 'YXZ');
  _qc.multiply(_qw.setFromEuler(_eu));
  const o = bone * 9;
  if (k < 0.999) {
    _eu.set(P.a[o], P.a[o + 1], P.a[o + 2], 'YXZ');
    _qo.setFromEuler(_eu);
    _qc.copy(_qo.slerp(_qc, k));
  }
  _eu.setFromQuaternion(_qc, 'YXZ');
  P.a[o] = _eu.x;
  P.a[o + 1] = _eu.y;
  P.a[o + 2] = _eu.z;
}

/** the staff's fore and aft tilt with the walk (radians, + leans its top forward): planted ahead, passed, lifted */
function staffTilt(s) {
  const m = s.moveK, rk = s.runK;
  return m * (0.03 + 0.13 * rk + (0.13 - 0.08 * rk) * Math.sin(s.phase * TAU + 0.5));
}

export function buildMountaineer(ctx, fx) {
  const { world, env, engine, rig } = ctx;
  const L = ctx.layout || null;
  const { R, M } = buildModel(KIND);
  const B = R.index;
  const CHAIN_R = ['hips', 'chest', 'armR', 'foreR', 'handR'].map((n) => B[n]);
  const CHAIN_LAMP = [...CHAIN_R, B.staff];
  const CHAIN_PACK = [B.hips, B.pack];
  const CHAIN_SCARF = [B.hips, B.chest];

  // ---- secondary motion ----
  const lampX = new Swing(0.17, 1.6, 0.8); // the lantern, fore and aft (+ swings it back)
  const lampZ = new Swing(0.17, 1.6, 0.8); // and side to side (+ to his left)
  const kettleX = new Swing(HANG.kettle, 2.4, 0.7), kettleZ = new Swing(HANG.kettle, 2.4, 0.6);
  const mugX = new Swing(HANG.mug, 2.2, 0.8), mugZ = new Swing(HANG.mug, 2.2, 0.7);
  const packY = new Spring(320, 16, -0.035, 0.035);
  const scarfP = new Spring(55, 6.5, -1.3, 0.3), scarfR = new Spring(55, 6.5, -1.2, 1.2);
  const bobP = new Spring(240, 8, -0.45, 0.45), bobR = new Spring(240, 8, -0.45, 0.45);
  const dr = { vx: 0, vz: 0, turn: 0, tz: 0, tv: 0, yaw: 0, yv: 0, init: false };

  // ---- the modes other modules drive (carry, sit) and the toboggan ----
  let hero = null, mover = null, lamp = null;
  let carryFn = null;
  const carryOut = { x: 0, y: 0, z: 0, ry: undefined };
  let seat = null; // { x, y, z, ry, mode: 'bench' | 'floor', drop, pack: { tx, ty, tz, yaw }, t, bath }
  const slide = { on: false, n: 0, wake: 0, speed: 0, dir: new THREE.Vector2(0, 1), inX: 0, inZ: 0, t: 0, trail: 0, lx: 0, lz: 0, spray: 0, tilt: 0, lean: 0, slope: 0, brake: 0 };
  const raise = { want: false, k: 0, sent: false };
  const misc = { breathT: 1.5, deep: 0, sink: 0, dip: 0, clinkT: 0, creakT: 0, mouth: new THREE.Vector3(), drawnAt: -1, glass: null };
  // what he carries in his free left mitten (a turnip: life-turnips.js): { draw(handMatrix), put(x, y, z, ry) }
  let held = null;
  const handM = new THREE.Matrix4(), boneM = new THREE.Matrix4();
  // the hot-spring rest (REST above)
  const rest = { k: 0, t: 0, sighed: false, hat: 0 };
  const hatSnow = buildHatSnow();
  const tmp = new THREE.Vector3();
  const tmp2 = new THREE.Vector3();
  const snapV = new THREE.Vector3();
  const glassE = M.glass.uniforms.uEmissive.value;
  const glassBase = glassE.clone();
  const stamp = (x, z, ry, kind, side) => world.prints?.stamp?.({ x, z, ry, kind, side });
  const snowAt = (x, z) => (world.onSurface(x, z) ? 0 : clamp(L?.snowDepthAt?.(x, z) ?? 0, 0, 0.6));
  const emitAt = (type, data) => world.emit(type, { kind: KIND, x: mover.pos.x, z: mover.pos.z, ...data });

  /** the snow that settles on his hat in a long bath: a lumpy cap over the hat's dome, on the head's bone */
  function buildHatSnow() {
    defineRamp('mon.hero.snow', ['#3d4664', '#4d5777', '#646e8f', '#7d87a8', '#8a94b4', '#a3adc8', '#c1c8dc', '#d4d9e4']);
    const g = new THREE.LatheGeometry(HAT_SNOW.map(([r, y]) => new THREE.Vector2(r, y)), 14);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const a = Math.atan2(x, z);
      const k = 1 + 0.06 * Math.sin(a * 5 + 1) + 0.04 * Math.sin(a * 9 + 2);
      p.setXYZ(i, x * k, y + 0.008 * Math.sin(a * 7) * sstep(1.4, 1.5, y), z * k);
    }
    g.computeVertexNormals();
    const mat = makeMaterial({ ramp: 'mon.hero.snow', grain: 0.2, wrap: 0.25, sunK: 0.7, skyK: 0.32, outline: 0.6, snow: 0, wet: 0, lift: 0.05, owner: KIND });
    const mesh = new THREE.Mesh(g, mat);
    mesh.name = 'mountaineer:hatSnow';
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = false;
    mesh.visible = false;
    ctx.scene?.add(mesh);
    return mesh;
  }
  /** bone b's world matrix (bind space in, world out) after the last draw -> out */
  function boneWorld(b, out) {
    boneM.fromArray(R.K, b * 16);
    return out.multiplyMatrices(R.group.matrixWorld, boneM);
  }

  function grad(x, z, out) {
    const e = 0.35, h = world.heightAt;
    out.x = (h(x + e, z) - h(x - e, z)) / (2 * e);
    out.y = (h(x, z + e) - h(x, z - e)) / (2 * e);
    return out;
  }
  const g2 = new THREE.Vector2();

  /** the slope under him in degrees, and its downhill direction in out (Vector2, x and z) */
  function slopeHere(out) {
    grad(mover.pos.x, mover.pos.z, g2);
    const g = Math.hypot(g2.x, g2.y);
    if (out) {
      if (g > 1e-4) out.set(-g2.x / g, -g2.y / g);
      else out.set(Math.sin(mover.facing), Math.cos(mover.facing));
    }
    return (Math.atan(g) * 180) / Math.PI;
  }

  // ---- the toboggan ----
  function startSlide() {
    // (the action first: a slide action still easing out ends here, and its end() would stop this new run)
    hero.play('slide');
    slide.on = true;
    slide.t = 0;
    slideDirInit();
    slide.speed = Math.max(1.4, mover.speed * 0.8);
    slide.lx = mover.pos.x;
    slide.lz = mover.pos.z;
    slide.trail = 0;
    slide.tilt = 0;
    slide.lean = 0;
    fx.snow(mover.pos.x, mover.pos.y, mover.pos.z, 8, { spread: 0.25, up: 1.2, out: 0.8 });
    emitAt('slide', { on: true });
  }
  function slideDirInit() {
    slopeHere(slide.dir);
  }
  function stopSlide() {
    if (!slide.on) return;
    slide.on = false;
    mover.walk = WALK;
    mover.run = RUN;
    mover.accel = 9;
    mover.input.set(0, 0);
    mover.vel.multiplyScalar(0.3);
    fx.snow(mover.pos.x, mover.pos.y, mover.pos.z, 6, { spread: 0.25, up: 0.8, out: 0.6 });
    emitAt('slide', { on: false });
  }
  function slidePre(dt) {
    const x = mover.pos.x, z = mover.pos.z;
    grad(x, z, g2);
    const g = Math.hypot(g2.x, g2.y);
    const surf = world.surfaceAt(x, z);
    let mu = MU[surf] ?? MU_ELSE;
    mu += 0.2 * snowAt(x, z);
    let dx = slide.dir.x, dz = slide.dir.y;
    if (g > 0.03) {
      dx = -g2.x / g;
      dz = -g2.y / g;
    }
    // the stick: across the fall line it steers, against it it brakes
    const ix = slide.inX, iz = slide.inZ;
    const along = ix * dx + iz * dz;
    slide.brake = along < -0.35 ? 1 : 0;
    if (slide.brake) mu += SLIDE.brake;
    let tx = dx + (ix - along * dx) * SLIDE.steer, tz = dz + (iz - along * dz) * SLIDE.steer;
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl;
    tz /= tl;
    // ease the heading round towards it
    const cur = Math.atan2(slide.dir.x, slide.dir.y), goal = Math.atan2(tx, tz);
    const d = wrapAngle(goal - cur);
    const turn = Math.sign(d) * Math.min(Math.abs(d), SLIDE.turn * dt);
    const h = cur + turn;
    slide.dir.set(Math.sin(h), Math.cos(h));
    slide.lean += (clamp(-turn / Math.max(dt, 1e-4) * 0.12, -0.3, 0.3) - slide.lean) * (1 - Math.exp(-dt * 6));
    // gravity's pull along the heading less the friction and the air
    const descent = -(g2.x * slide.dir.x + g2.y * slide.dir.y);
    const ang = Math.atan(descent);
    const acc = 9.8 * (Math.sin(ang) - mu * Math.cos(ang)) - SLIDE.drag * slide.speed * slide.speed;
    slide.speed = clamp(slide.speed + acc * dt, 0, SLIDE.max);
    slide.slope = (Math.atan(g) * 180) / Math.PI;
    slide.tilt += (clamp(ang, -0.5, 0.6) - slide.tilt) * (1 - Math.exp(-dt * 8));
    slide.t += dt;
    mover.input.set(slide.dir.x, slide.dir.y);
    mover.running = false;
    mover.walk = Math.max(0.02, slide.speed) / PACE.k;
    mover.run = mover.walk * 1.5;
    mover.accel = 16;
  }
  function slidePost(dt, moved) {
    // something in the way: he loses the speed he could not use
    if (!mover.air && slide.t > 0.25 && moved < slide.speed * 0.45) slide.speed = Math.max(moved, slide.speed * 0.55);
    // the trail and the spray
    const x = mover.pos.x, z = mover.pos.z;
    slide.trail += Math.hypot(x - slide.lx, z - slide.lz);
    slide.lx = x;
    slide.lz = z;
    if (slide.trail > SLIDE.trail && !mover.air) {
      slide.trail = 0;
      stamp(x, z, Math.atan2(slide.dir.x, slide.dir.y), 'slide', 0);
    }
    const sp = slide.speed;
    // look round 2 (R2-C1): more of it, and a fan: each bit leaves a front corner at an angle between straight out to
    // the side and well forward (spread wider and thrown further the faster he goes)
    slide.spray += dt * (26 + sp * 50 + (slide.brake ? 60 : 0));
    const fx0 = slide.dir.x, fz0 = slide.dir.y, y = mover.pos.y + 0.06;
    while (slide.spray > 1 && !mover.air) {
      slide.spray -= 1;
      const i = ++slide.n, side = i & 1 ? 1 : -1;
      // off the sled's front corners (the pack's bag, ahead of his boots): out to the side, up, and on ahead with him
      const px = x + fx0 * 0.62 + fz0 * side * 0.24, pz = z + fz0 * 0.62 - fx0 * side * 0.24;
      const fan = -0.35 + Math.random() * (0.9 + Math.min(0.5, sp * 0.06)); // radians from straight out, + forward
      const ox = fz0 * side, oz = -fx0 * side; // straight out to this side
      const dx = ox * Math.cos(fan) + fx0 * Math.sin(fan), dz = oz * Math.cos(fan) + fz0 * Math.sin(fan);
      const out = (0.9 + sp * 0.32) * (0.6 + Math.random() * 0.6), on = sp * (0.3 + Math.random() * 0.3);
      // (low: a fan that rises to his knees, more of it further out than up)
      fx.spray(px, y, pz, dx * out + fx0 * on, 0.75 + sp * 0.16 + Math.random() * 0.45, dz * out + fz0 * on, i);
    }
    // a short dense trail of powder kicked up off the tail, riding on after him a moment (1 to 2 m behind)
    slide.puffT = (slide.puffT || 0) + dt * (12 + sp * 16);
    while (slide.puffT > 1 && !mover.air && sp > 0.6) {
      slide.puffT -= 1;
      const i = ++slide.n, w = (Math.random() - 0.5) * (0.25 + sp * 0.05);
      const tx = x - fx0 * 0.55 + fz0 * w, tz = z - fz0 * 0.55 - fx0 * w;
      const keep = 0.45 + Math.random() * 0.25; // of his speed it keeps
      fx.trail(tx, world.heightAt(tx, tz), tz, fx0 * sp * keep + fz0 * w * 0.8, fz0 * sp * keep - fx0 * w * 0.8, i);
    }
    // a wake of powder hanging behind the sled's tail (a short trail)
    slide.wake += dt * (5 + sp * 7);
    while (slide.wake > 1 && !mover.air) {
      slide.wake -= 1;
      const wx = x - fx0 * 0.5, wz = z - fz0 * 0.5;
      fx.wake(wx, world.heightAt(wx, wz), wz, ++slide.n);
    }
    if (slide.t > 0.45 && slide.speed < SLIDE.stop) stopSlide();
  }

  // ---- sitting (a bench, a hot spring) ----
  function sitAt(o) {
    if (!o) return standUp();
    if (carryFn) carry(null);
    if (slide.on) stopSlide();
    const ground = world.heightAt(o.x, o.z);
    const hgt = o.y - ground;
    const mode = o.mode || (hgt > 0.28 ? 'bench' : 'floor');
    const ry = o.ry ?? mover.facing;
    const y = mode === 'bench' ? ground : o.y;
    let drop = mode === 'bench' ? clamp(0.37 - hgt / SCALE, -0.1, 0.3) : 0.35;
    // a bath (look round 1): his depth comes from the water's level, so the water line lies across his upper chest
    // (the shoulders, the scarf and his head out) at whatever depth the seat is; the old fixed drop sank him to the
    // scarf on the top pool's 0.6 m seat
    if (o.bath && mode === 'floor') {
      const lv = ctx.modules?.water?.levelAt?.(o.x, o.z);
      if (Number.isFinite(lv) && lv > o.y) drop = clamp(BATH_LINE - (lv - o.y) / SCALE, 0.12, 0.42);
    }
    mover.pos.set(o.x, y, o.z);
    mover.y = y;
    mover.vel.set(0, 0, 0);
    mover.speed = 0;
    mover.air = null;
    mover.facing = ry;
    mover.faceGoal = null;
    // the pack (and its kettle and mug) set down: given, or behind him in a bath, else by his right side
    const f = ry;
    let gx, gz, gry;
    if (o.gear) {
      gx = o.gear.x;
      gz = o.gear.z;
      gry = o.gear.ry ?? f;
    } else {
      const lx = o.bath ? 0 : -0.62, lz = o.bath ? -0.85 : -0.05;
      gx = o.x + lx * Math.cos(f) + lz * Math.sin(f);
      gz = o.z - lx * Math.sin(f) + lz * Math.cos(f);
      gry = f;
    }
    const gy = o.gear?.y ?? world.standHeight(gx, gz, o.y + 0.5);
    // (the action first: a sit action still easing out ends here, and its end() would stand this new seat up)
    hero.play('sit');
    seat = { x: o.x, y: o.y, z: o.z, ry, mode, drop, bath: !!o.bath, t: 0, pack: packPlace(gx, gy, gz, gry, f, y, drop) };
    emitAt('sit', { on: true, bath: !!o.bath, mode });
    return true;
  }
  /** the pack bone's turn and offset (bind, in the hips' frame) that stand the pack at world (gx, gy, gz) facing gry */
  function packPlace(gx, gy, gz, gry, f, y, drop) {
    const dx = gx - mover.pos.x, dy = gy - y, dz = gz - mover.pos.z;
    const lx = (dx * Math.cos(f) - dz * Math.sin(f)) / SCALE;
    const lz = (dx * Math.sin(f) + dz * Math.cos(f)) / SCALE;
    const ly = dy / SCALE;
    const yaw = wrapAngle(gry - f);
    const d = -PACK.z;
    const jx = lx + d * Math.sin(yaw), jy = ly + (PACK.y - PACK.bottom), jz = lz + d * Math.cos(yaw);
    return { tx: jx, ty: jy - (PACK.y - drop), tz: jz - SIT_Z, yaw };
  }
  function standUp() {
    if (!seat) return false;
    const was = seat;
    seat = null;
    mover.y = world.standHeight(was.x, was.z, was.y + 0.3);
    mover.pos.y = Math.max(mover.pos.y, mover.y);
    emitAt('sit', { on: false, bath: was.bath });
    return true;
  }

  // ---- something carried in the free mitten (a turnip) ----
  /** set down what he carries where his mitten is now (the 'put' action, at its low point) */
  function putDown() {
    if (!held) return;
    const f = mover.facing;
    let x = mover.pos.x + Math.sin(f) * 0.42 + Math.cos(f) * 0.18, z = mover.pos.z + Math.cos(f) * 0.42 - Math.sin(f) * 0.18;
    if (misc.drawnAt >= 0 && world.time - misc.drawnAt < 0.25) {
      R.worldPoint(B.handL, 0.25, 0.43, 0.07, tmp2);
      x = tmp2.x;
      z = tmp2.z;
    }
    const y = world.standHeight(x, z, mover.pos.y + 0.5);
    let ok = true;
    try {
      ok = held.put?.(x, y, z, f) !== false;
    } catch (e) {
      console.error('[monastery] put failed:', e);
    }
    if (ok) {
      held = null;
      emitAt('put', { what: 'turnip', x, y, z });
    }
  }
  /** hold an item in the free mitten ({ draw(handMatrix), put(x, y, z, ry) }), or null */
  function hold(item) {
    held = item || null;
    if (held) emitAt('take', { what: held.kind || 'item' });
    return true;
  }

  // ---- carried (the cable lift's cabin) ----
  function carry(fn) {
    if (fn) {
      if (slide.on) stopSlide();
      if (seat) standUp();
      carryFn = fn;
      mover.vel.set(0, 0, 0);
      mover.input.set(0, 0);
      mover.air = null;
      dr.init = false;
      emitAt('carry', { on: true });
    } else if (carryFn) {
      carryFn = null;
      mover.vel.set(0, 0, 0);
      const h = world.standHeight(mover.pos.x, mover.pos.z, mover.pos.y + 0.3);
      mover.y = h;
      if (h < mover.pos.y - 0.34) {
        mover.air = { fall: true };
        mover.airT = 0;
        mover.vy = 0;
        mover.y = mover.pos.y;
      } else mover.pos.y = h;
      emitAt('carry', { on: false });
    }
    return true;
  }

  // ---- the lamp raised (Q held): a layer over whatever he does ----
  function lampWant(on) {
    on = !!on;
    if (on === raise.want) return;
    raise.want = on;
    if (on) {
      lampX.v -= 2.2;
      if (hero.state.act && IDLE_NAMES.has(hero.state.act.name)) hero.state.act.t = Math.max(hero.state.act.t, hero.state.act.dur - 0.3);
    }
    if (!hero.state.frozen) emitAt('lamp', { raised: on });
  }

  // ---- the mover: snow, the toboggan, being carried, sitting -------------------------------------------------
  function wrapMover() {
    const baseUpdate = mover.update.bind(mover);
    mover.update = function update(dt) {
      if (carryFn) {
        const p = carryFn(carryOut);
        if (p) {
          const px = mover.pos.x, pz = mover.pos.z;
          mover.pos.set(p.x, p.y, p.z);
          mover.y = p.y;
          const jump = Math.hypot(p.x - px, p.z - pz) > 3;
          mover.vel.set(jump ? 0 : (p.x - px) / dt, 0, jump ? 0 : (p.z - pz) / dt);
          if (p.ry !== undefined && p.ry !== null) mover.facing = p.ry;
        }
        mover.speed = 0;
        mover.air = null;
        mover.input.set(0, 0);
        mover.frozen = Math.max(0, mover.frozen - dt);
        return;
      }
      if (seat) {
        seat.t += dt;
        mover.vel.set(0, 0, 0);
        mover.speed = 0;
        mover.pos.y = mover.y;
        return;
      }
      if (slide.on) slidePre(dt);
      else {
        // deep snow: slower, knees high (eased, so a drift doesn't jolt him)
        const d = snowAt(mover.pos.x, mover.pos.z);
        misc.deep += (d - misc.deep) * (1 - Math.exp(-dt * 4));
        const k = deepSpeed(misc.deep);
        mover.walk = WALK * k;
        mover.run = RUN * k;
      }
      const x0 = mover.pos.x, z0 = mover.pos.z;
      baseUpdate(dt);
      if (slide.on) slidePost(dt, Math.hypot(mover.pos.x - x0, mover.pos.z - z0) / Math.max(dt, 1e-4));
    };
  }

  // ---- actions ----------------------------------------------------------------------------------------------
  // def flags (read by spec.pose): ownsArm (the action poses the staff arm itself), packAway (the pack leaves his
  // back: laid under him for the slide, set down when he sits)
  const SIT_Z = 0.05;
  const actions = {
    // E with nothing to use (and the default for interactables): a reach with the free left hand
    interact: {
      dur: 0.8, freeze: 0.45, in: 0.2, out: 0.3,
      pose(P, B, a) {
        const w = a.w;
        P.r(B.armL, -1.3 * w, -0.2 * w, 0.08 * w);
        P.r(B.foreL, -0.35 * w, 0, 0);
        P.r(B.chest, 0.14 * w, 0.12 * w, 0);
        P.r(B.head, 0.12 * w, 0, 0);
      },
    },
    // a wave with the free hand (the kit's wave uses the right arm, which holds the staff)
    wave: {
      dur: 1.6, freeze: 0.9, in: 0.3, out: 0.35,
      pose(P, B, a) {
        const w = a.w;
        const wv = Math.sin(a.t * 11) * sstep(0.25, 0.4, a.t);
        P.r(B.armL, -0.35 * w, -0.2 * w, 2.5 * w);
        P.r(B.foreL, -0.45 * w, 0, -wv * 0.45 * w);
        P.r(B.head, -0.06 * w, 0.15 * w, -0.08 * w);
      },
    },
    // a pat with the free hand (a yak, the cat): low and forward, three little pats
    pat: {
      dur: 1.5, freeze: true, in: 0.3, out: 0.35,
      pose(P, B, a) {
        const w = a.w;
        const p = Math.max(0, Math.sin(a.t * 12)) * sstep(0.35, 0.5, a.t) * (1 - sstep(1.0, 1.15, a.t));
        P.r(B.armL, (-1.0 + 0.12 * p) * w, -0.25 * w, 0.05 * w);
        P.r(B.foreL, -0.45 * w, 0, 0);
        P.r(B.chest, 0.28 * w, 0.1 * w, 0);
        P.r(B.head, 0.2 * w, 0.1 * w, 0);
      },
    },
    // a pull on a bell rope with the free hand: up, then down
    ring: {
      dur: 1.3, freeze: true, in: 0.2, out: 0.35,
      pose(P, B, a) {
        const w = a.w;
        const up = keys(a.t, [0, 0, 0.3, 1, 0.55, 0.45, 0.8, 0.55, 1.3, 0]);
        P.r(B.armL, -(1.4 + 1.2 * up) * w, -0.15 * w, 0.1 * w);
        P.r(B.foreL, -0.3 * w, 0, 0);
        P.r(B.head, -0.3 * w * up, 0, 0);
        P.r(B.chest, (-0.08 * up + 0.1 * (1 - up)) * w, 0, 0);
      },
    },
    // setting down what he carries (a turnip, E with nothing in front): a crouch, the free hand down to the snow, it
    // is left there at PUT_AT (where the mitten is), up again
    put: {
      dur: 1.25, freeze: true, in: 0.3, out: 0.4,
      start(a) {
        a.data.done = false;
      },
      update(dt, a) {
        if (!a.data.done && a.t >= 0.62) {
          a.data.done = true;
          putDown();
        }
      },
      pose(P, B, a) {
        const w = a.w;
        P.t(B.hips, 0, -0.2 * w, -0.04 * w);
        P.r(B.thighL, -0.85 * w, 0, 0.05 * w);
        P.r(B.thighR, -0.55 * w, 0, -0.05 * w);
        P.r(B.shinL, 1.1 * w, 0, 0);
        P.r(B.shinR, 0.8 * w, 0, 0);
        P.r(B.chest, 0.55 * w, 0.1 * w, 0);
        P.r(B.head, 0.25 * w, 0, 0);
        P.r(B.armL, -0.65 * w, -0.1 * w, 0.12 * w);
        P.r(B.foreL, -0.15 * w, 0, 0);
      },
    },

    // ---- idles ----
    stamp: {
      // stamps his feet against the cold: left, right, left, right, a puff of snow at each
      dur: 2.1, freeze: true, cancelOnMove: true, in: 0.2, out: 0.3,
      start(a) {
        a.data.n = 0;
      },
      update(dt, a, s) {
        const hits = [0.42, 0.84, 1.26, 1.68];
        while (a.data.n < hits.length && a.t >= hits[a.data.n]) {
          const side = a.data.n % 2 === 0 ? 1 : -1;
          const f = mover.facing, hx = 0.1 * side;
          const x = mover.pos.x + Math.cos(f) * hx, z = mover.pos.z - Math.sin(f) * hx;
          const surface = world.surfaceAt(x, z);
          fx.step(surface, x, mover.pos.y, z, 1, null);
          fx.step(surface, x, mover.pos.y, z, 1, null);
          if (!s.frozen) world.emit('step', { kind: KIND, surface, x, z, run: false, side, stamp: true });
          a.data.n++;
        }
      },
      pose(P, B, a) {
        const w = a.w, t = a.t;
        const lift = (t0) => Math.max(0, Math.sin(clamp01((t - t0) / 0.38) * Math.PI));
        const l = lift(0.06) + lift(0.9), r = lift(0.48) + lift(1.32);
        P.r(B.thighL, -0.55 * l * w, 0, 0);
        P.r(B.shinL, 0.75 * l * w, 0, 0);
        P.r(B.footL, -0.2 * l * w, 0, 0);
        P.r(B.thighR, -0.55 * r * w, 0, 0);
        P.r(B.shinR, 0.75 * r * w, 0, 0);
        P.r(B.footR, -0.2 * r * w, 0, 0);
        P.t(B.hips, 0, (0.012 * (l + r) - 0.01) * w, 0);
        P.r(B.hips, 0, 0, 0.05 * (r - l) * w);
        P.r(B.chest, 0.06 * w, 0, -0.04 * (r - l) * w);
        P.r(B.head, 0.14 * w, 0, 0);
        P.r(B.armL, 0, 0, 0.12 * w);
      },
    },
    blow: {
      // brings the free mitten up to his mouth and blows into it, three warm puffs
      dur: 2.6, freeze: true, cancelOnMove: true, in: 0.4, out: 0.45,
      start(a) {
        a.data.n = 0;
      },
      update(dt, a) {
        const puffs = [0.85, 1.35, 1.85];
        while (a.data.n < puffs.length && a.t >= puffs[a.data.n]) {
          a.data.n++;
          if (mouthNow()) {
            const f = mover.facing;
            fx.breath(misc.mouth.x, misc.mouth.y - 0.02, misc.mouth.z, Math.sin(f) * 0.6, Math.cos(f) * 0.6, 4, 0.6);
          }
        }
      },
      pose(P, B, a) {
        const w = a.w;
        const rub = Math.sin(a.t * 9) * sstep(0.6, 0.8, a.t) * (1 - sstep(1.9, 2.1, a.t));
        P.r(B.armL, -1.15 * w, -0.5 * w, -0.25 * w);
        P.r(B.foreL, -1.95 * w, 0.2 * w, 0.06 * rub * w);
        P.r(B.chest, 0.06 * w, 0.1 * w, 0);
        P.r(B.head, 0.18 * w, 0.12 * w, 0);
        P.s(B.chest, 1 + 0.02 * w * Math.max(0, Math.sin(a.t * 6.2)), 1, 1);
      },
    },
    check: {
      // lifts the staff a little, looks up at the lantern and taps it: it swings and its flame ducks
      dur: 2.5, freeze: true, cancelOnMove: true, in: 0.4, out: 0.5,
      start(a) {
        a.data.tapped = false;
      },
      update(dt, a) {
        if (!a.data.tapped && a.t > 1.25) {
          a.data.tapped = true;
          lampZ.v += 3.2;
          lampX.v -= 1.5;
          misc.dip = 0.35;
          misc.creakT = 0;
        }
      },
      pose(P, B, a, s) {
        const w = a.w;
        const tap = keys(a.t, [0.7, 0, 1.15, 1, 1.35, 0.6, 1.8, 0]);
        P.r(B.armR, -0.32 * w, 0.1 * w, -0.08 * w);
        P.r(B.head, -0.36 * w, -0.42 * w, -0.06 * w);
        P.r(B.chest, -0.06 * w, -0.16 * w, 0);
        P.r(B.armL, -1.55 * tap * w, -0.75 * tap * w, 0.1 * tap * w);
        P.r(B.foreL, -0.55 * tap * w, 0, 0);
      },
    },
    view: {
      // turns to look out over the view, the free hand shading his eyes, then a contented breath
      dur: 3.6, freeze: true, cancelOnMove: true, keepLook: false, in: 0.6, out: 0.6,
      start(a) {
        a.data.sd = Math.random() < 0.5 ? -1 : 1;
        a.data.sighed = false;
      },
      update(dt, a) {
        if (!a.data.sighed && a.t > 2.7) {
          a.data.sighed = true;
          mouthNow();
          const f = mover.facing;
          fx.breath(misc.mouth.x, misc.mouth.y, misc.mouth.z, Math.sin(f), Math.cos(f), 5, 0.9);
        }
      },
      pose(P, B, a) {
        const w = a.w, sd = a.data.sd ?? 1;
        const shade = sstep(0.4, 1.0, a.t) * (1 - sstep(2.5, 3.0, a.t));
        P.r(B.head, -0.14 * w, 0.62 * sd * w, 0.04 * sd * w);
        P.r(B.chest, -0.04 * w, 0.22 * sd * w, 0);
        P.r(B.armL, -2.2 * shade * w, -0.35 * shade * w, -0.15 * shade * w);
        P.r(B.foreL, -1.85 * shade * w, 0, 0);
        P.t(B.hips, 0, 0.01 * w, 0);
      },
    },

    // ---- the lamp raised, for stills (in play Q drives the same layer, raise.k) ----
    lamp: {
      dur: 1.4, freeze: 0, in: 0.32, out: 0.42,
      update(dt, a) {
        a.t = Math.min(a.t, 0.7);
      },
    },

    // ---- Space: the hop (flat ground) ----
    hop: {
      dur: 1.05, freeze: true, ownsArm: true, in: 0.1, out: 0.25,
      start(a) {
        a.data.landed = false;
        a.data.launched = false;
      },
      update(dt, a, s) {
        if (!a.data.launched && a.t > 0.26) {
          a.data.launched = true;
          fx.snow(mover.pos.x, mover.pos.y, mover.pos.z, 4, { spread: 0.18, up: 0.7, out: 0.5 });
        }
        if (!a.data.landed && a.t > 0.72) {
          a.data.landed = true;
          const x = mover.pos.x, z = mover.pos.z, f = mover.facing;
          fx.snow(x, mover.pos.y, z, 9, { spread: 0.25, up: 1.0, out: 0.8 });
          if (!s.frozen) {
            world.emit('land', { kind: KIND, surface: world.surfaceAt(x, z), x, z, hop: true });
            for (const sd of [1, -1]) stamp(x + Math.cos(f) * 0.1 * sd, z - Math.sin(f) * 0.1 * sd, f, 'boot', sd);
          }
        }
      },
      pose(P, B, a, s) {
        const t = a.t, w = a.w;
        const crouch = keys(t, [0, 0, 0.2, 1, 0.3, -0.2, 0.62, -0.1, 0.74, 0.85, 0.92, 0]);
        const u = clamp01((t - 0.26) / 0.46);
        const air = Math.sin(Math.PI * u) * (t > 0.26 && t < 0.72 ? 1 : 0);
        s.lift = 0.34 * air;
        const c = Math.max(0, crouch);
        P.t(B.hips, 0, -0.08 * c, 0);
        for (const [th, sh, ft] of [[B.thighL, B.shinL, B.footL], [B.thighR, B.shinR, B.footR]]) {
          P.r(th, -0.55 * c - 0.5 * air, 0, 0);
          P.r(sh, 1.0 * c + 0.95 * air, 0, 0);
          P.r(ft, -0.45 * c - 0.3 * air, 0, 0);
        }
        P.r(B.chest, (0.25 * c - 0.08 * air) * w, 0, 0);
        P.r(B.head, -0.12 * air, 0, 0);
        // the staff planted ahead and pushed on, then carried up with him
        const plant = keys(t, [0, 0, 0.18, 1, 0.5, 0.7, 0.8, 0]);
        const raised = 1 - raise.k;
        P.r(B.armR, (-0.55 - 0.35 * plant) * w * raised, 0.1 * w * raised, -0.15 * w * raised);
        P.r(B.foreR, (-0.75 + 0.3 * plant) * w * raised, 0, 0);
        P.r(B.staff, -0.32 * plant * w * raised, 0, 0);
        P.r(B.armL, -0.3 * air, 0, 0.45 * air);
      },
      end(a, s) {
        s.lift = 0;
      },
    },

    // ---- Space on a slope: the toboggan. He sits low on the pack laid flat under him (its frame poles the
    // runners, the bedroll out past his boots as the sled's nose), knees up and boots braced on the frame, leaning
    // back, both mittens on the staff held across his lap with the lantern swinging off its crook. Look round 1:
    // the old pose (legs out, one arm up, the staff up like a mast) read as a snowboarder standing on a board ----
    slide: {
      dur: 1.2, freeze: 0, ownsArm: true, packAway: true, in: 0.28, out: 0.42,
      update(dt, a, s) {
        if (slide.on) a.t = Math.min(a.t, 0.6);
        s.moveK *= 1 - a.w;
      },
      end() {
        if (slide.on) stopSlide();
      },
      pose(P, B, a, s) {
        const w = a.w;
        const sp = slide.on ? slide.speed : 0;
        const fast = clamp01(sp / 4);
        const bump = 0.012 * Math.sin(s.time * 23) * Math.sin(s.time * 7.1) * fast;
        // low on the sled: hips down onto the bag, tipped with the slope, leaning into turns
        P.t(B.hips, 0, (-SLIDE_DROP + bump) * w, -0.04 * w);
        P.r(B.hips, slide.tilt * w, 0, slide.lean * w);
        // knees up and a little apart, boots braced on the frame ahead of him (jiggling with the bumps)
        const kick = 0.05 * Math.sin(s.time * 6.3) * fast;
        // (the puffy coat hides knees drawn straight up: they splay out past its sides instead)
        P.r(B.thighL, (-1.8 - kick) * w, 0, 0.5 * w);
        P.r(B.thighR, (-1.8 + kick) * w, 0, -0.5 * w);
        P.r(B.shinL, (1.25 + kick) * w, 0, -0.3 * w);
        P.r(B.shinR, (1.25 - kick) * w, 0, 0.3 * w);
        P.r(B.footL, 0.5 * w, 0, -0.1 * w);
        P.r(B.footR, 0.5 * w, 0, 0.1 * w);
        // leaning back (harder when he brakes), the head tipped forward to look down the slope
        P.r(B.chest, (-0.36 - 0.12 * slide.brake) * w, 0, -slide.lean * 0.5 * w);
        P.r(B.head, (0.3 + 0.06 * slide.brake) * w, 0, 0.5 * slide.lean * w);
        // both mittens on the staff across his knees (the right one owns it; Q still raises the lamp)
        const r = 1 - raise.k;
        P.r(B.armL, -0.55 * w, 0.1 * w, -0.3 * w);
        P.r(B.foreL, -0.95 * w, 0, 0);
        P.r(B.armR, -0.55 * w * r, -0.1 * w * r, 0.3 * w * r);
        P.r(B.foreR, -0.95 * w * r, 0, 0);
        // (the staff's turn here is its turn in the body's frame: framePose holds it there; the crook to his left)
        P.r(B.staff, 0.06 * w * r, 0, -(Math.PI / 2) * w * r);
        // the pack tipped forward flat onto its front, nose up: its foot under him, the bedroll out past his boots
        P.r(B.pack, (Math.PI / 2 - SLED_NOSE) * w, 0, 0);
        P.t(B.pack, 0, (SLED_Y + SLIDE_DROP) * w, -0.04 * w);
        // the frame's top telescoped down to the bag: one solid sled with a camel nose, not a ladder of rungs
        P.t(B.frameTop, 0, SLED_TOP * w, 0);
      },
    },

    // ---- sitting (sitAt): on a bench, the feet down, or on the floor (a hot spring's ledge), the legs out ----
    sit: {
      dur: 1.5, freeze: 0, ownsArm: true, packAway: true, in: 0.45, out: 0.45,
      update(dt, a, s) {
        if (seat) a.t = Math.min(a.t, 0.75);
        s.moveK *= 1 - a.w;
      },
      end() {
        if (seat) standUp();
      },
      pose(P, B, a, s) {
        const w = a.w;
        const st = seat || DEFAULT_SEAT;
        const bench = st.mode === 'bench';
        P.t(B.hips, 0, -st.drop * w, SIT_Z * w);
        P.r(B.chest, (bench ? 0.1 : -0.05) * w, 0, 0);
        P.r(B.head, (bench ? 0.06 : -0.06) * w, 0, 0);
        if (bench) {
          P.r(B.thighL, -1.5 * w, 0, 0.06 * w);
          P.r(B.thighR, -1.5 * w, 0, -0.06 * w);
          P.r(B.shinL, 1.45 * w, 0, 0);
          P.r(B.shinR, 1.45 * w, 0, 0);
          P.r(B.armL, -0.55 * w, 0, 0.05 * w);
          P.r(B.foreL, -0.7 * w, 0, 0);
        } else {
          P.r(B.thighL, -1.42 * w, 0, 0.14 * w);
          P.r(B.thighR, -1.42 * w, 0, -0.14 * w);
          P.r(B.shinL, 0.18 * w, 0, 0);
          P.r(B.shinR, 0.18 * w, 0, 0);
          P.r(B.footL, 0.35 * w, 0, 0);
          P.r(B.footR, 0.35 * w, 0, 0);
          P.r(B.armL, 0.15 * w, 0, 0.55 * w);
          P.r(B.foreL, -0.3 * w, 0, 0);
        }
        // the staff held up beside him (in the water, the lamp over it)
        const r = 1 - raise.k;
        P.r(B.armR, (bench ? -0.25 : -0.55) * w * r, 0.1 * w * r, -0.3 * w * r);
        P.r(B.foreR, (bench ? -0.95 : -0.85) * w * r, 0, 0);
        // the pack set down where packPlace put it
        const pk = st.pack || DEFAULT_SEAT.pack;
        P.r(B.pack, 0, pk.yaw * w, 0);
        P.t(B.pack, pk.tx * w, pk.ty * w, pk.tz * w);
      },
    },
  };
  actions.reach = actions.interact;
  // a seat for stills (pose('sit')): a bench at knee height, the pack by his right side
  const DEFAULT_SEAT = { mode: 'bench', drop: 0.02, pack: null };

  // ---- the hero (the kit's makeHero) -------------------------------------------------------------------------
  hero = makeHero(ctx, {
    kind: KIND,
    label: 'Mountaineer',
    rig: R,
    scale: SCALE,
    size: { height: HEIGHT, radius: RADIUS },
    focus: 0.95,
    move: { walk: WALK, run: RUN, accel: 9, turnRate: 10, maxStep: 0.5, maxWade: 0.55, wadeSlow: 1.2 },
    gait: GAIT,
    pool: { rx: 0.5, rz: 0.4, strength: 1 },
    idles: IDLES,
    lights: [{ name: 'lamp', bone: 'lantern', at: LAMP_AT, radius: LAMP.radius, color: LAMP.color, intensity: LAMP.intensity, flicker: 'lantern' }],
    actions,
    pick: (s, h) => pickFront(h),
    onKey(name, down, s, h, target) {
      if (name === 'second') {
        lampWant(down);
        return true;
      }
      if (name === 'signature') {
        if (!down || carryFn) return true;
        if (seat) {
          if (seat.t > 0.4) standUp();
          return true;
        }
        if (slide.on) {
          stopSlide();
          return true;
        }
        signature();
        return true;
      }
      if (name === 'interact') {
        if (down && seat && !target && seat.t > 0.4) {
          standUp();
          return true;
        }
        // carrying something (a turnip) and nothing in front: he sets it down on the snow
        if (down && held && !target && !seat && !carryFn && !slide.on && !mover.air && !hero.state.frozen) {
          hero.play('put');
          return true;
        }
      }
      return false;
    },
    update(dt, s, h) {
      frameUpdate(dt, s, h);
    },
    pose(P, B, s, h) {
      framePose(P, B, s, h);
    },
    draw(s, h) {
      frameDraw(s, h);
    },
    onStep(side, ev, s) {
      stamp(ev.x, ev.z, mover.facing, 'boot', side);
      const dl = deepLook(misc.deep);
      if (dl > 0.4) fx.step(ev.surface, ev.x, mover.pos.y, ev.z, s.runK, mover.vel, dl * 0.5);
    },
  });
  mover = hero.mover;
  lamp = hero.light('lamp');
  lamp.night = true; // the engine scales night lights by the hour (none at noon), the glass keeps a glow by day
  wrapMover();
  DEFAULT_SEAT.pack = { tx: -0.62 / SCALE, ty: -(PACK.y - 0.02) + (PACK.y - PACK.bottom), tz: 0.0, yaw: 0 };

  // E: the nearest interactable in front of him (within reach), never one behind his back
  function pickFront(h) {
    const p = h.pos, f = mover.facing, fx0 = Math.sin(f), fz0 = Math.cos(f);
    const reach = 0.95 + RADIUS * 2;
    let best = null, bs = Infinity;
    for (const o of world.interactables) {
      if (o.enabled === false || o.lightable) continue;
      const dx = o.pos.x - p.x, dz = o.pos.z - p.z;
      const dc = Math.hypot(dx, dz);
      const d = dc - (o.r ?? 0);
      if (d > reach) continue;
      if (o.pos.y !== undefined && Math.abs(o.pos.y - p.y) > 3.2) continue;
      const cos = dc > 1e-3 ? (dx * fx0 + dz * fz0) / dc : 1;
      if (cos < -0.25 && d > 0.25) continue; // behind him
      const score = d + (1 - cos) * 0.45;
      if (score < bs) {
        bs = score;
        best = o;
      }
    }
    return best || false;
  }

  /** Space: the toboggan on a snowy slope steep enough, else a hop with the staff */
  function signature() {
    if (mover.air || hero.state.frozen) return 'none';
    const deg = slopeHere(null);
    const surf = world.surfaceAt(mover.pos.x, mover.pos.z);
    if (deg >= SLIDE.minDeg && SLIDE_ON.has(surf) && !world.onSurface(mover.pos.x, mover.pos.z)) {
      startSlide();
      return 'slide';
    }
    hero.play('hop');
    return 'hop';
  }

  // ---- every step: swings, springs, the scarf in the wind, breath, the lamp, a clink or a creak ----
  function frameUpdate(dt, s) {
    const f = mover.facing, sf = Math.sin(f), cf = Math.cos(f);
    // the body's acceleration in his own frame (forward, to his left), from the velocity (the carry sets it too)
    const vx = mover.vel.x, vz = mover.vel.z;
    if (!dr.init) {
      dr.vx = vx;
      dr.vz = vz;
      dr.turn = mover.turnVel || 0;
      dr.init = true;
    }
    const ax = clamp((vx - dr.vx) / dt, -30, 30), az = clamp((vz - dr.vz) / dt, -30, 30);
    dr.vx = vx;
    dr.vz = vz;
    const tv = mover.turnVel || 0;
    const dTurn = clamp((tv - dr.turn) / dt, -60, 60);
    dr.turn = tv;
    let aF = ax * sf + az * cf;
    let aL = ax * cf - az * sf + mover.speed * tv;
    // the lantern sits off his right and ahead: turning on the spot swings it too
    const lF = aF + dTurn * 0.25, lL = aL + dTurn * 0.19;
    // the staff's own swing with the walk (its top fore and aft)
    const tilt = staffTilt(s);
    const tipZ = 1.05 * Math.sin(tilt);
    const tvz = (tipZ - dr.tz) / dt;
    const taz = clamp((tvz - dr.tv) / dt, -40, 40);
    dr.tz = tipZ;
    dr.tv = tvz;
    const posed = !!s.frozen;
    if (!posed) {
      lampX.step(dt, ((lF + taz) / 0.17) * 0.7);
      lampZ.step(dt, (-lL / 0.17) * 0.7);
    } else {
      lampX.step(dt, 0);
      lampZ.step(dt, 0);
    }
    // the pack: a bounce with the steps (a heavy jog shakes it), the kettle and the mug swing with the frame's twist
    packY.step(dt, 0, -s.bobA * 0.45);
    const tw = GAIT.twist, m = s.moveK;
    const yaw = -0.06 * tw * Math.cos(s.phase * TAU) * m;
    const yv = (yaw - dr.yaw) / dt;
    const ya = clamp((yv - dr.yv) / dt, -60, 60);
    dr.yaw = yaw;
    dr.yv = yv;
    const jig = Math.sin(s.phase * TAU * 2) * m * (1.5 + 5 * s.runK);
    // (the frame's yaw moves a hanger at x fore and aft by -x times the yaw)
    const kF = aF * 0.8 + ya * KETTLE[0] * 1.6 + s.bobA * 0.02;
    kettleX.step(dt, posed ? 0 : kF / HANG.kettle);
    kettleZ.step(dt, posed ? 0 : (-aL * 0.8 + jig) / HANG.kettle);
    mugX.step(dt, posed ? 0 : (aF * 0.8 + ya * MUG[0] * 1.6 - s.bobA * 0.02) / HANG.mug);
    mugZ.step(dt, posed ? 0 : (-aL * 0.8 - jig * 0.8) / HANG.mug);
    clink(dt);
    // the scarf's end in the wind (stronger up high), and in the air he walks into
    const w = env.wind, ws = env.windStrength * (1 + 0.6 * clamp01((mover.pos.y - 2) / 30));
    const wF = (w.x * sf + w.y * cf) * ws * 1.6 - mover.speed * 0.28;
    const wL = (w.x * cf - w.y * sf) * ws * 1.6;
    const flut = Math.sin(s.time * 10.5 + Math.sin(s.time * 2.3) * 2) * (0.08 * ws + 0.025 * mover.speed);
    scarfP.step(dt, clamp(-wF * 0.9, -1.2, 0.25) + flut, -s.bobA * 0.02);
    scarfR.step(dt, clamp(wL * 0.9, -1.1, 1.1) + flut * 0.6, -aL * 0.5);
    bobP.step(dt, 0, -aF * 2 + s.bobA * 0.4);
    bobR.step(dt, 0, aL * 2);
    // the lamp raised (Q held, or the still): eased; it brightens and widens, the glass glows harder
    const want = raise.want && !s.frozen ? 1 : 0;
    raise.k += (want - raise.k) * (1 - Math.exp(-dt * (want > raise.k ? 7 : 5)));
    if (s.act?.name === 'lamp') raise.k = Math.max(raise.k, s.act.w);
    if (raise.want) s.idleT = 0;
    misc.dip = Math.max(0, misc.dip - dt);
    const dip = 1 - 0.32 * Math.sin(Math.min(1, misc.dip / 0.35) * Math.PI);
    const rk = raise.k;
    lamp.radius = LAMP.radius + (LAMP.raisedRadius - LAMP.radius) * rk;
    lamp.k = (1 + (LAMP.raisedK - 1) * rk) * dip;
    glassE.copy(glassBase).multiplyScalar((1 + 0.45 * rk) * dip);
    // a creak when the lantern swings hard (sound later)
    misc.creakT -= dt;
    if (misc.creakT <= 0 && Math.abs(lampX.v) + Math.abs(lampZ.v) > 4.5 && !posed) {
      misc.creakT = 0.9;
      emitAt('creak', { k: clamp01((Math.abs(lampX.v) + Math.abs(lampZ.v)) / 9) });
    }
    // the hot-spring rest: a few seconds into a bath he settles (and eases back as he gets up)
    const bath = !!(seat && seat.bath);
    rest.t = bath ? rest.t + dt : 0;
    const restWant = bath && rest.t > REST.after && !s.frozen ? 1 : 0;
    rest.k += (restWant - rest.k) * (1 - Math.exp(-dt * (restWant > rest.k ? REST.up : REST.down)));
    if (rest.k < 1e-3 && !restWant) rest.k = 0;
    if (restWant && !rest.sighed && rest.k > 0.4) {
      // one long contented sigh: a slow pale cloud rolling out over the water, and the event for the sound
      rest.sighed = true;
      mouthNow();
      fx.breath(misc.mouth.x, misc.mouth.y, misc.mouth.z, sf * 0.55, cf * 0.55, 9, 1.6);
      emitAt('sigh', { y: misc.mouth.y, bath: true });
    }
    if (!bath) rest.sighed = false;
    // snow settles on his hat while he rests (faster while it snows), and falls off when he gets up
    const snowing = clamp01((env.weights?.snow ?? 0) + (env.stormy ?? env.weights?.storm ?? 0) + 0.5 * (env.weights?.rain ?? 0));
    if (restWant) rest.hat = Math.min(1, rest.hat + dt / (snowing > 0.3 ? REST.hatSnowing : REST.hatSnow));
    else if (!bath) rest.hat = Math.max(0, rest.hat - dt / REST.hatOff);
    // breath in the cold: a little cloud every few seconds, more often when he hurries (none once he rests in the warm)
    misc.breathT -= dt;
    if (misc.breathT <= 0) {
      const busy = slide.on ? 0.6 : s.runK > 0.5 ? 1 : s.moveK > 0.5 ? 0.5 : 0;
      misc.breathT = busy >= 1 ? 0.75 + Math.random() * 0.2 : busy > 0 ? 1.5 + Math.random() * 0.4 : 2.6 + Math.random() * 1.1;
      if (rest.k < 0.3 && !(bath && rest.t > REST.after)) {
        mouthNow();
        const n = busy >= 1 ? 5 : 4;
        fx.breath(misc.mouth.x, misc.mouth.y, misc.mouth.z, sf, cf, n, 0.7 + busy * 0.6);
      }
    }
    // a fall off something: a puff where he lands and two prints
    for (const e of mover.events) {
      if (e.type !== 'land') continue;
      fx.snow(e.x, mover.pos.y, e.z, 8, { spread: 0.25, up: 0.9, out: 0.7 });
      for (const sd of [1, -1]) stamp(e.x + cf * 0.1 * sd, e.z - sf * 0.1 * sd, f, 'boot', sd);
    }
    // sitting: a stick held for a moment gets him up (after a short grace, so the key that sat him down doesn't)
    if (seat && seat.t > 0.6 && s.active && (Math.abs(seatIn.x) + Math.abs(seatIn.z) > 0.3)) standUp();
    // deep snow: he sinks into it a little
    const sinkGoal = slide.on || seat || carryFn || mover.air ? 0 : deepLook(misc.deep) * 0.11;
    misc.sink += (sinkGoal - misc.sink) * (1 - Math.exp(-dt * 5));
  }
  const seatIn = { x: 0, z: 0 };

  /** where his mouth is (the last drawn frame's, else estimated from his feet and facing) */
  function mouthNow() {
    if (misc.drawnAt >= 0 && world.time - misc.drawnAt < 0.25) return misc.mouth;
    const f = mover.facing, s = hero.state;
    const sitting = seat ? -0.3 : slide.on ? -0.42 : 0;
    return misc.mouth.set(mover.pos.x + Math.sin(f) * 0.24, mover.pos.y + s.lift + 1.16 + sitting - misc.sink, mover.pos.z + Math.cos(f) * 0.24);
  }
  /** the kettle (in front) and the mug hang side by side: when they swing into each other they clink and bounce */
  function clink(dt) {
    misc.clinkT -= dt;
    const LK = HANG.kettle, LM = HANG.mug;
    // + swings send a hanger back (-z): the kettle's back face and the mug's front face, along z
    const kb = KETTLE[2] - HANG.kettleR - LK * Math.sin(kettleX.a);
    const mf = MUG[2] + HANG.mugR - LM * Math.sin(mugX.a);
    const gap = kb - mf;
    if (gap < 0) {
      const rate = -LK * Math.cos(kettleX.a) * kettleX.v + LM * Math.cos(mugX.a) * mugX.v;
      const kv = kettleX.v, mv = mugX.v;
      kettleX.v = mv * (LM / LK) * 0.6;
      mugX.v = kv * (LK / LM) * 0.6;
      kettleX.a += (gap / LK) * 0.5;
      mugX.a -= (gap / LM) * 0.5;
      if (misc.clinkT <= 0 && rate < -0.06 && !hero.state.frozen) {
        misc.clinkT = 0.22;
        emitAt('clink', { k: clamp01(-rate / 0.6) });
      }
    }
  }

  // ---- every drawn frame: the always-there pose (after the base and the action) ----
  function framePose(P, B, s) {
    const a = s.act, def = a?.def;
    const own = def?.ownsArm ? a.w : 0;
    const away = def?.packAway ? a.w : 0;
    const rk = raise.k;
    const hold = (1 - own) * (1 - rk);
    const m = s.moveK, rn = s.runK;
    // the staff arm: forward, the fist at his chest, swinging a touch with the staff
    const sw = Math.sin(s.phase * TAU + 0.5) * m * (1 - 0.6 * rn);
    P.r(B.armR, (-0.4 - 0.12 * rn - 0.1 * sw) * hold, 0.12 * hold, -0.14 * hold);
    P.r(B.foreR, (-0.98 - 0.15 * rn) * hold, 0, 0);
    // the lamp raised overhead (Q): the arm straight up, the fist above the hat, a glance up at it
    if (rk > 0.001) {
      P.r(B.armR, -2.92 * rk, 0.1 * rk, -0.16 * rk);
      P.r(B.foreR, -0.12 * rk, 0, 0);
      P.t(B.staff, 0, 0.26 * rk, 0); // the staff slides up through his fist: the lamp high over his hat
      P.r(B.chest, -0.05 * rk, -0.1 * rk, 0.04 * rk);
      P.r(B.head, -0.3 * rk * (1 - away), -0.22 * rk, 0);
    }
    // deep snow: knees high on the swinging leg
    const dl = deepLook(misc.deep);
    if (dl > 0.01 && m > 0.05 && !slide.on) {
      const sn = Math.sin(s.phase * TAU), k = 0.45 * dl * m * (1 - rn * 0.4);
      P.r(B.thighL, -0.7 * k * Math.max(0, -sn), 0, 0);
      P.r(B.shinL, 1.0 * k * Math.max(0, -sn), 0, 0);
      P.r(B.thighR, -0.7 * k * Math.max(0, sn), 0, 0);
      P.r(B.shinR, 1.0 * k * Math.max(0, sn), 0, 0);
      P.r(B.chest, 0.12 * k, 0, 0);
    }
    // the pack on his back follows the chest (it lives on the hips so it can be set down), bouncing a little
    const back = 1 - away;
    if (back > 0.001) {
      const o = B.chest * 9;
      P.r(B.pack, P.a[o] * back, P.a[o + 1] * back, P.a[o + 2] * back);
      P.t(B.pack, 0, packY.x * back, 0);
      P.r(B.pack, -packY.x * 1.8 * back, 0, 0);
    }
    R.show('straps', away < 0.35);
    // the scarf's end hangs from the knot and flaps (the first piece kept hanging, the others bend after it)
    setWorldTurn(P, B.scarf1, CHAIN_SCARF, scarfP.x * 0.55, 0, scarfR.x * 0.55, 0.85);
    P.r(B.scarf2, scarfP.x * 0.3 + 0.06 * Math.sin(s.time * 9.3) * Math.abs(scarfR.x), 0, scarfR.x * 0.3);
    P.r(B.scarf3, scarfP.x * 0.3 + 0.08 * Math.sin(s.time * 11.1 + 1) * Math.abs(scarfR.x), 0, scarfR.x * 0.35);
    // the bobble wobbles
    P.r(B.bobble, bobP.x, 0, bobR.x);
    // the kettle and the mug hang straight down off the frame and swing (laid out flat with the pack for the slide)
    const hk = 1 - (def === actions.slide ? a.w : 0);
    if (hk > 0.001) {
      setWorldTurn(P, B.kettle, CHAIN_PACK, kettleX.a, 0, kettleZ.a, hk);
      setWorldTurn(P, B.mug, CHAIN_PACK, mugX.a, 0, mugZ.a, hk);
    }
    // the staff: kept upright in the fist, tilting with the walk; the lantern hangs straight down off its hook
    const tilt = staffTilt(s) * (1 - own) * (1 - rk);
    setWorldTurn(P, B.staff, CHAIN_R, tilt + P.a[B.staff * 9], 0, 0.03 * (1 - rk) + P.a[B.staff * 9 + 2]);
    setWorldTurn(P, B.lantern, CHAIN_LAMP, lampX.a, 0, lampZ.a);
  }
  // ---- after the kit placed him: sink into deep snow, remember the mouth (breath) ----
  function frameDraw(s) {
    if (misc.sink > 0.004) {
      snapV.copy(mover.pos);
      snapV.y -= misc.sink;
      snapToPixels(rig, snapV, tmp);
      const dy = R.group.position.y - (tmp.y + s.lift);
      R.group.position.copy(tmp);
      R.group.position.y += s.lift;
      R.group.updateMatrixWorld(true);
      if (lamp.on) lamp.pos.y -= dy;
    }
    R.worldPoint(B.head, MOUTH[0], MOUTH[1], MOUTH[2], misc.mouth);
    misc.drawnAt = world.time;
    // what he carries, in his left mitten
    if (held?.draw) {
      try {
        held.draw(boneWorld(B.handL, handM), hero);
      } catch (e) {
        console.error('[monastery] held item draw failed:', e);
        held = null;
      }
    }
    // the snow on his hat: grown out from inside the knit about the dome's middle
    const hk = rest.hat;
    hatSnow.visible = hk > 0.02 && R.group.visible !== false;
    if (hatSnow.visible) {
      const sc = 0.955 + 0.095 * Math.sqrt(hk);
      boneWorld(B.head, hatSnow.matrix);
      boneM.makeTranslation(0, 1.29, 0).multiply(tmpS.makeScale(sc, 0.94 + 0.12 * hk, sc)).multiply(tmpT.makeTranslation(0, -1.29, 0));
      hatSnow.matrix.multiply(boneM);
      hatSnow.matrixWorldNeedsUpdate = true;
      hatSnow.updateMatrixWorld(true);
    }
  }
  const tmpS = new THREE.Matrix4(), tmpT = new THREE.Matrix4();

  // ---- the wider interface (other modules, the test hooks) -----------------------------------------------------
  const kitInput = hero.input;
  hero.input = function input(x, z, run = false) {
    if (carryFn) return;
    if (seat) {
      seatIn.x = x;
      seatIn.z = z;
      return;
    }
    if (slide.on) {
      slide.inX = x;
      slide.inZ = z;
      return;
    }
    kitInput(x, z, run);
  };
  const kitPose = hero.pose;
  hero.pose = function pose(name, phase = 0, opts = {}) {
    if (slide.on) stopSlide();
    const ok = kitPose(name, phase, opts);
    if (ok) raise.k = name === 'lamp' ? hero.state.act?.w ?? 1 : 0;
    return ok;
  };
  const kitRelease = hero.release;
  hero.release = function release() {
    kitRelease();
    raise.k = raise.want ? raise.k : 0;
  };
  const kitPlace = hero.place;
  hero.place = function place(x, z, yaw) {
    if (slide.on) stopSlide();
    seat = null;
    kitPlace(x, z, yaw);
  };
  Object.assign(hero, {
    /** carried by something (the lift's cabin): fn(out) returns { x, y, z, ry? } each step; null puts him down */
    carry,
    /** sit at a seat { x, y (the seat's top), z, ry, bath?, gear?: { x, y, z, ry } (where the pack goes) }, or null */
    sitAt,
    /** the lamp raised (Q held) or lowered */
    raiseLamp: lampWant,
    /** carry an item in the free left mitten ({ kind, draw(handMatrix), put(x, y, z, ry) }), or null; E with nothing
     * in front sets it down (the 'put' action, item.put at the mitten's low point) */
    hold,
    /** Space as the player presses it: 'slide' | 'hop' | 'none' */
    signature,
    /** for tests: the toboggan's state, the slope under him (degrees) */
    slideState: slide,
    slopeHere: () => slopeHere(null),
  });
  Object.defineProperties(hero, {
    carried: { get: () => !!carryFn, enumerable: true },
    sitting: { get: () => !!seat, enumerable: true },
    holding: { get: () => held, enumerable: true },
    /** the hot-spring rest, 0..1 (a few seconds into a bath it eases up; getting up eases it down) */
    restK: { get: () => rest.k, enumerable: true },
    rest: { get: () => rest, enumerable: true },
    sliding: { get: () => slide.on, enumerable: true },
    raised: { get: () => raise.want, enumerable: true },
    lamp: { get: () => lamp, enumerable: true },
  });
  return hero;
}
