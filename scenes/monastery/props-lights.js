import * as THREE from 'three';
import { U } from '../../engine/material.js';
import { LAYER_SHADOW } from '../../engine/core.js';
import { Particles } from '../../engine/particles.js';
import { Rng, smoothstep } from '../../engine/noise.js';
import { lin } from './props-mat.js';
import { A, at, standLantern, wallLantern, lanternHead, brazier, blob, LANTERN_GLASS } from './props-shapes.js';

// Lanterns and braziers (props). Every lantern's glass is one of three instanced draws by state: dark (unlit),
// night (lit from dusk to dawn: the monastery's kept lamps) and lit (lit at any hour: a bell's lantern after it rang,
// every lantern after the finale). A lantern may carry a point light (a night light: the engine fades it in with the
// hour); most of the small ones only glow, so the whole peak keeps to about ten lights.
//
//   lanterns.add({ kind: 'stand' | 'wall' | 'small' | 'hang', x, y?, z, ry, state: 'auto' | true | false, light, region })
//     -> { kind, x, y, z, glass: [x, y, z], state, light(on), auto(), lit }
//   light(true) lights it (at any hour), light(false) puts it out, auto() gives it back to the night (its default).
//
// Braziers: a fire from dusk to dawn (flame and spark particles, a flickering warm light, glowing coals), smouldering
// by day; light(on) forces one (the finale), auto() gives it back to the hour.

const TAU = Math.PI * 2;
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

// the lamp light: warm, a short broad pool; on snow (everything here) the pool eases down so it never reads as a big
// pale disc (props-fire.js's snowI / snowR on the island)
const LAMP = { radius: 3.5, color: '#ffd38a', intensity: 4.6, flicker: 0.06, boost: 1.25, snowI: 0.22, snowR: 0.16 };

// Beacons (look round 4, the finale's wave): zoomed out past play zoom a lantern's glass is a pixel or two (and under
// ppu 5 it is not drawn at all), so the lantern and brazier wave read as a few points appearing. Every lit lantern and
// brazier gets a beacon there: a hot core of a few art pixels that feeds the glow's rings, a dithered warm halo round
// it and a dithered warm pool on the snow at its foot, all in whole screen pixels (the same size on screen at any
// zoom). They fade in from `near` (none at play zoom, ppu 13 and closer) to full at `far`. When one lights it flares
// (core, halo and pool a few pixels bigger, the glow hotter) and settles over `flare.dur` s. No lights: one particle
// draw. live: window.__monasteryProps.beacon
export const BEACON = {
  on: true, // false: no beacons
  near: 12.5, // ppu: no beacon at or above this
  far: 8.5, // ppu: full beacon at or below this
  core: 3, // the core's size (art px) at full
  glow: 1.6, // the core's glow (the composite's rings)
  halo: 4, // the halo's radius (px) round the core
  pool: 6, // the pool's half width (px; half as tall, a lamp pool seen from 30 degrees)
  dim: 0.55, // a kept lamp by night (state 'auto') draws this much of a lit one's halo and pool
  flare: { dur: 0.6, core: 2, halo: 3, pool: 3, glow: 2.4 },
  colors: { core: '#fff2c8', halo: '#ffc46a', pool: '#e9b47a', poolHot: '#f7d39a', fire: '#ffb04a' },
};

/** the flare's shape: up in 0.06 s, then down in steps (pixel art: no smooth fade) */
function flareAt(age, dur) {
  if (!(age >= 0) || age > dur) return 0;
  if (age < 0.06) return age / 0.06;
  return Math.ceil((1 - (age - 0.06) / (dur - 0.06)) * 4) / 4;
}

export class Lanterns {
  constructor(ctx, M, R) {
    this.ctx = ctx;
    this.M = M;
    this.R = R;
    this.list = [];
    this.lamps = [];
    this.lastSnow = -1;
    this.now = 0; // the beacons' clock (s, summed from update's dt)
    this.fires = []; // the braziers' beacon handles (buildBraziers fills it)
  }

  add(o) {
    const { engine, layout: L } = this.ctx;
    const M = this.M;
    const y = o.y ?? L.height(o.x, o.z);
    const b = this.R.get(o.region || this.R.at(o.x, o.z));
    const P = at(o.x, y, o.z, o.ry || 0);
    let g;
    if (o.kind === 'stand') g = standLantern(b, M, P, o.h ?? 1.35);
    else if (o.kind === 'wall') g = wallLantern(b, M, P, o.reach ?? 0.4);
    else if (o.kind === 'small') {
      // a short stake lantern (a bell's): a post to 0.75 m and a smaller head
      const h = o.h ?? 0.75;
      b.add(new THREE.BoxGeometry(0.09, h + 0.2, 0.09).translate(0, (h + 0.2) / 2 - 0.2, 0), M.timber, P);
      lanternHead(b, M, A(P, 0, h, 0, 0, 0.78), 0.78);
      g = [0, h + 0.21 * 0.78, 0];
      o.scale = 0.78;
    } else {
      // hanging from a hook point (x, y, z is the hook): a short chain and the head under it
      const s = o.scale ?? 0.82;
      b.add(new THREE.BoxGeometry(0.025, 0.16, 0.025).translate(0, -0.08, 0), M.iron, P);
      lanternHead(b, M, A(P, 0, -0.16 - 0.55 * s, 0, 0, s), s);
      g = [0, -0.16 - 0.55 * s + 0.21 * s, 0];
      o.scale = s;
    }
    const c = Math.cos(o.ry || 0), sn = Math.sin(o.ry || 0);
    const glass = [o.x + g[0] * c + g[2] * sn, y + g[1], o.z - g[0] * sn + g[2] * c];
    const lan = {
      kind: o.kind, x: o.x, y, z: o.z, ry: o.ry || 0, glass, scale: o.scale ?? (o.kind === 'wall' ? 0.9 : 1),
      state: o.state ?? 'auto', lamp: null, index: this.list.length, name: o.name || null,
    };
    if (o.light !== null && o.light !== false) {
      const lo = { ...LAMP, ...(o.light || {}) };
      const l = engine.addLight({ pos: glass, radius: lo.radius, color: lo.color, intensity: lo.intensity, flicker: lo.flicker, seed: 11 + this.list.length * 7.3 });
      const base = l.color.slice();
      l.color = l.color.map((v) => v * lo.boost);
      lan.lamp = { l, base, boost: lo.boost, I: lo.intensity, R: lo.radius, sI: lo.snowI, sR: lo.snowR };
      this.lamps.push(lan.lamp);
    }
    const self = this;
    // light(on, ago): ago (s) says it lit that long ago (a scrubbed finale), so its flare is where it should be
    lan.litAt = -1e9;
    lan.light = (on = true, ago = 0) => {
      if (on && lan.state !== true) lan.litAt = self.now - (ago || 0);
      lan.state = on ? true : false;
      self.dirty = true;
      return lan.state;
    };
    lan.auto = () => {
      lan.state = 'auto';
      self.dirty = true;
      return lan.state;
    };
    Object.defineProperty(lan, 'lit', { get: () => lan.state !== false });
    this.list.push(lan);
    return lan;
  }

  build(scene) {
    const n = Math.max(1, this.list.length);
    const geo = new THREE.BoxGeometry(...LANTERN_GLASS);
    this.meshes = ['glassDark', 'glassNight', 'glassLit'].map((k) => {
      const m = new THREE.InstancedMesh(geo, this.M[k], n);
      m.name = `mprops:lanterns:${k}`;
      m.layers.enable(LAYER_SHADOW);
      scene.add(m);
      return m;
    });
    this.beacons = new Particles({ capacity: 6000, lit: 0, name: 'mprops:lanterns:beacons' });
    scene.add(this.beacons.points);
    this.bc = Object.fromEntries(Object.entries(BEACON.colors).map(([k, v]) => [k, lin(v)]));
    this.mats = this.list.map((l) => at(l.glass[0], l.glass[1], l.glass[2], l.ry, l.scale));
    this.dirty = true;
    this.sync();
    for (const m of this.meshes) {
      // bound every slot (hidden ones are scaled to nothing)
      const save = [];
      for (let i = 0; i < this.list.length; i++) {
        save.push(new THREE.Matrix4());
        m.getMatrixAt(i, save[i]);
        m.setMatrixAt(i, this.mats[i]);
      }
      m.computeBoundingSphere();
      if (m.boundingSphere) m.boundingSphere.radius += 1;
      for (let i = 0; i < this.list.length; i++) m.setMatrixAt(i, save[i]);
      m.instanceMatrix.needsUpdate = true;
    }
    return this.meshes;
  }

  /** put each glass in the draw for its state, switch the lights */
  sync() {
    if (!this.dirty || !this.meshes) return;
    this.dirty = false;
    const [dark, night, lit] = this.meshes;
    this.list.forEach((l, i) => {
      const s = l.state;
      dark.setMatrixAt(i, s === false ? this.mats[i] : ZERO);
      night.setMatrixAt(i, s === 'auto' ? this.mats[i] : ZERO);
      lit.setMatrixAt(i, s === true ? this.mats[i] : ZERO);
      if (l.lamp) l.lamp.l.on = s !== false;
    });
    for (const m of this.meshes) m.instanceMatrix.needsUpdate = true;
  }

  update(dt, env) {
    this.sync();
    this.now += dt;
    this.drawBeacons();
    const snow = Math.min(1, env.snowCover || 0);
    if (Math.abs(snow - this.lastSnow) < 0.01) return;
    this.lastSnow = snow;
    for (const m of this.lamps) {
      const k = 1 + (m.boost - 1) * (1 - snow);
      m.l.intensity = m.I * (1 - m.sI * snow);
      m.l.radius = m.R * (1 - m.sR * snow);
      for (let j = 0; j < 3; j++) m.l.color[j] = m.base[j] * k;
    }
  }

  /** the beacons (BEACON above): immediate mode, redrawn every frame; nothing at play zoom */
  drawBeacons() {
    const P = this.beacons, rig = this.ctx.rig;
    if (!P) return;
    const ppu = U.uPPU.value;
    const zk = rig && BEACON.on ? smoothstep(BEACON.near, BEACON.far, ppu) : 0;
    if (zk <= 0.001) {
      if (P.count) P.setCount(0);
      return;
    }
    const R = rig.right, V = rig.up, D = U.uCamDir.value;
    const C = this.bc, Bk = BEACON, F = Bk.flare;
    // the ground's away direction (screen up one pixel = 1 / (ppu sin elevation) m along it)
    let fx = D.x, fz = D.z;
    const fl = Math.hypot(fx, fz) || 1;
    fx /= fl;
    fz /= fl;
    const sinE = Math.max(0.2, Math.sin(((rig.elevation ?? 30) * Math.PI) / 180));
    const ref = rig._snapped || rig.target;
    const px = 1 / ppu;
    let n = 0;
    const put = (x, y, z, size, shape, c, glow) => {
      if (n < P.capacity) P.write(n++, x, y, z, size, shape, c[0], c[1], c[2], glow);
    };
    // snap a world point onto a pixel centre of the screen (so every offset from it lands on whole pixels)
    const snap = (x, y, z, o) => {
      const dx = x - ref.x, dy = y - ref.y, dz = z - ref.z;
      const sx = (dx * R.x + dy * R.y + dz * R.z) * ppu, sy = (dx * V.x + dy * V.y + dz * V.z) * ppu;
      const ax = (Math.round(sx - 0.5) + 0.5 - sx) * px, ay = (Math.round(sy - 0.5) + 0.5 - sy) * px;
      o[0] = x + R.x * ax + V.x * ay;
      o[1] = y + R.y * ax + V.y * ay;
      o[2] = z + R.z * ax + V.z * ay;
      return o;
    };
    const g = [0, 0, 0], b0 = [0, 0, 0];
    const one = (gx, gy, gz, bx, by, bz, lit, age, fire) => {
      const f = flareAt(age, F.dur) * Math.max(0.5, zk);
      const k = zk * lit;
      if (k < 0.02 && f <= 0) return;
      const pull = 0.45; // toward the camera, so the lantern's own head and roof never hide its core
      snap(gx - D.x * pull, gy - D.y * pull, gz - D.z * pull, g);
      // the core: a hot block of pixels that feeds the glow
      const cs = Math.max(1, Math.round(1 + (Bk.core - 1) * k + F.core * f));
      put(g[0], g[1], g[2], cs, cs >= 3 ? 3 : 0, fire ? C.fire : C.core, Bk.glow * k + F.glow * f);
      // the halo: a dithered warm ring round the core (a checker inside, a sparse grid at its rim)
      const r0 = cs / 2 + 0.5, hr = (Bk.halo * k + F.halo * f) + r0;
      const hR = Math.ceil(hr);
      for (let j = -hR; j <= hR; j++) {
        for (let i = -hR; i <= hR; i++) {
          const d = Math.hypot(i, j);
          if (d < r0 || d > hr) continue;
          const u = (d - r0) / Math.max(0.5, hr - r0);
          const on = u < 0.45 ? ((i + j) & 1) === 0 : (i & 1) === 0 && (j & 1) === 0;
          if (!on) continue;
          put(g[0] + (R.x * i + V.x * j) * px, g[1] + (R.y * i + V.y * j) * px, g[2] + (R.z * i + V.z * j) * px, 1, 0, C.halo, 0.15 * k);
        }
      }
      // the pool on the snow at its foot: a flat 2:1 ellipse of whole screen pixels laid on the ground, solid in the
      // middle, a checker, then a sparse grid to its rim
      if (bx === null) return;
      snap(bx, by, bz, b0);
      const rx = Bk.pool * k + F.pool * f;
      if (rx < 1.5) return;
      const ry = rx / 2;
      const RX = Math.ceil(rx), RY = Math.ceil(ry);
      for (let j = -RY; j <= RY; j++) {
        for (let i = -RX; i <= RX; i++) {
          const d = Math.hypot(i / rx, j / ry);
          if (d > 1) continue;
          const on = d < 0.3 ? true : d < 0.65 ? ((i + j) & 1) === 0 : (i & 1) === 0 && (j & 1) === 0 && ((i + j) & 3) === 0;
          if (!on) continue;
          // screen right i px = i / ppu m along R (level); screen up j px = j / (ppu sin e) m away along the ground
          const s = (j * px) / sinE;
          put(b0[0] + R.x * i * px + fx * s, b0[1] + 0.06, b0[2] + R.z * i * px + fz * s, 1, 0, d < 0.3 ? C.poolHot : C.pool, 0.1 * k);
        }
      }
    };
    const lamps = U.uLamps.value;
    for (const l of this.list) {
      const lit = l.state === true ? 1 : l.state === 'auto' ? lamps * Bk.dim : 0;
      if (lit <= 0 && !(this.now - l.litAt < F.dur)) continue;
      const wall = l.kind === 'wall';
      // a wall lantern's pool sits under its glass, out from the wall; a hanging one's on the ground under it
      const by = l.kind === 'hang' || wall ? this.ctx.layout.height(l.glass[0], l.glass[2]) : l.y;
      one(l.glass[0], l.glass[1], l.glass[2], l.glass[0], by, l.glass[2], lit, this.now - l.litAt, false);
    }
    for (const B of this.fires) {
      const lit = B.lit();
      one(B.x, B.top + 0.35, B.z, B.x, B.y, B.z, lit, this.now - B.litAt, true);
    }
    P.setCount(n);
  }
}

// ---- braziers ---------------------------------------------------------------------------------------------

/** the courtyard's braziers: list of { x, z, y? } -> { braziers: [{ x, y, z, light(on), auto(), strength }], update } */
export function buildBraziers(ctx, M, R, list, kit, lanterns = null) {
  const { scene, engine, layout: L, env } = ctx;
  const rng = new Rng(61);
  const flames = new Particles({ capacity: 420, lit: 0, name: 'mprops:brazier:flames' });
  const smoke = new Particles({ capacity: 140, lit: 1, name: 'mprops:brazier:smoke' });
  scene.add(flames.points, smoke.points);
  const C = {
    core: lin('#fff0b0'), yellow: lin('#ffc64e'), orange: lin('#f7862c'), deep: lin('#d6501c'), red: lin('#8c2a14'),
    spark: lin('#ffd27a'), spark2: lin('#ff8a34'), smoke0: lin('#6a6a72'), smoke1: lin('#9a9ca6'), wisp0: lin('#9fa1aa'), wisp1: lin('#c3c6ce'),
  };
  const rnd = () => rng.next();
  const out = list.map((o) => {
    const y = o.y ?? L.height(o.x, o.z);
    const b = R.get(R.at(o.x, o.z));
    const top = brazier(b, M, at(o.x, y, o.z, o.ry || 0));
    // coals in their own glowing material
    for (let i = 0; i < 9; i++) {
      const a = rng.float(0, TAU), r = rng.float(0.0, 0.26);
      b.add(blob(rng.float(0.05, 0.08), { detail: 0, seed: 400 + i }), M.ember, at(o.x + Math.cos(a) * r, y + top + 0.02, o.z + Math.sin(a) * r, 0, [1, 0.6, 1]));
    }
    kit?.collide({ x: o.x, z: o.z, r: 0.42 });
    kit?.pool({ x: o.x, z: o.z, rx: 0.5, rz: 0.46, lean: 0.15, strength: 0.75 });
    kit?.drift(o.x, o.z, 0.5);
    const light = engine.addLight({ pos: [o.x, y + top + 0.45, o.z], radius: 5.2, color: '#ff9f55', intensity: 0, flicker: 0.3, night: false, seed: 3.7 + o.x });
    return { x: o.x, y, z: o.z, top: y + top, light, strength: -1, manual: null, acc: { f: 0, e: 0, s: 0 } };
  });
  const pxSize = (m) => Math.max(1, Math.round(m * U.uPPU.value));
  const emit = (B, dt) => {
    const s = B.strength;
    B.acc.f += dt * 70 * s;
    B.acc.e += dt * 3 * s;
    B.acc.s += dt * (s > 0.05 ? 3.2 * s : 1.6);
    while (B.acc.f >= 1) {
      B.acc.f -= 1;
      const a = rnd() * TAU, r = Math.sqrt(rnd()) * 0.2 * (0.6 + 0.4 * s);
      flames.emit({
        x: B.x + Math.cos(a) * r, y: B.top + 0.06 + rnd() * 0.05, z: B.z + Math.sin(a) * r,
        vx: (rnd() - 0.5) * 0.12, vy: 0.5 + rnd() * 0.5 * s, vz: (rnd() - 0.5) * 0.12,
        life: 0.35 + rnd() * 0.45 * (0.5 + s), size: pxSize(0.08 + rnd() * 0.07), color: C.core, glow: 2.2, gravity: -0.5, drag: 1.2, data: B,
      });
    }
    while (B.acc.e >= 1) {
      B.acc.e -= 1;
      flames.emit({
        x: B.x + (rnd() - 0.5) * 0.2, y: B.top + 0.25, z: B.z + (rnd() - 0.5) * 0.2,
        vx: (rnd() - 0.5) * 0.4, vy: 0.8 + rnd() * 0.9, vz: (rnd() - 0.5) * 0.4,
        life: 0.8 + rnd() * 1.0, size: 1, color: C.spark, glow: 2.6, gravity: -0.15, drag: 0.7, data: 1,
      });
    }
    while (B.acc.s >= 1) {
      B.acc.s -= 1;
      const thin = s < 0.05;
      smoke.emit({
        x: B.x + (rnd() - 0.5) * 0.18, y: B.top + (thin ? 0.08 : 0.6), z: B.z + (rnd() - 0.5) * 0.18,
        vx: 0, vy: 0.3 + rnd() * 0.16, vz: 0,
        life: thin ? 3.2 + rnd() * 1.2 : 2.2 + rnd() * 1.4, size: pxSize(thin ? 0.07 + rnd() * 0.03 : 0.1 + rnd() * 0.05),
        color: thin ? C.wisp0 : C.smoke0, glow: 0, gravity: -0.03, drag: thin ? 0.12 : 0.25, data: thin ? 1 : 0,
      });
    }
  };
  const flameStep = (p) => {
    const a = p.age / p.life;
    if (p.data === 1) {
      p.vx += Math.sin(p.age * 7 + p.y * 3) * 0.02;
      if (a > 0.5) p.color(C.spark2);
      return;
    }
    const B = p.data;
    if (B && B.x !== undefined) {
      p.vx += (B.x - p.x) * 0.06;
      p.vz += (B.z - p.z) * 0.06;
    }
    p.color(a < 0.14 ? C.core : a < 0.38 ? C.yellow : a < 0.62 ? C.orange : a < 0.84 ? C.deep : C.red);
    p.glow = 2.4 - a * 1.6;
    if (a > 0.6 && p.size > 1) p.size = Math.max(1, p.size - 1);
  };
  let wind = null;
  const smokeStep = (p) => {
    const a = p.age / p.life;
    const wx = wind ? wind.x : env.wind.x, wz = wind ? wind.z : env.wind.y, ws = env.windStrength;
    p.vx += wx * ws * 0.012 + Math.sin(p.age * 2.1 + p.y * 1.7) * 0.004;
    p.vz += wz * ws * 0.012 + Math.cos(p.age * 1.7 + p.y * 1.3) * 0.004;
    if (a > 0.4) p.color(p.data === 1 ? C.wisp1 : C.smoke1);
    if (a > 0.78 && p.size > 1) p.size = p.size - 1;
  };
  const goalOf = (B, e) => {
    if (B.manual !== null) return B.manual ? 1 : 0;
    const h = e.hour;
    let k = h >= 12 ? smoothstep(17.0, 18.0, h) : 1 - smoothstep(5.6, 6.6, h);
    k *= 1 - 0.35 * (e.stormy ?? e.weights.storm ?? 0) - 0.15 * (e.weights.rain || 0);
    return Math.max(0, k);
  };
  let lastHour = null;
  for (const B of out) {
    B.litAt = -1e9;
    B.on = (on = true, ago = 0) => {
      if (on && B.manual !== true && lanterns) B.litAt = lanterns.now - (ago || 0);
      B.manual = !!on;
      return B.manual;
    };
    // its beacon (Lanterns.drawBeacons): lit at once when forced on (the finale's wave), else as its fire
    lanterns?.fires.push({ x: B.x, y: B.y, z: B.z, top: B.top, get litAt() { return B.litAt; }, lit: () => (B.manual === true ? 1 : B.manual === false ? 0 : Math.max(0, B.strength) * BEACON.dim) });
    B.auto = () => {
      B.manual = null;
      return null;
    };
  }
  const api = {
    braziers: out.map((B) => ({
      x: B.x, y: B.top, z: B.z, lamp: B.light,
      light: (on = true, ago = 0) => B.on(on, ago),
      auto: () => B.auto(),
      get strength() {
        return Math.max(0, B.strength);
      },
    })),
    meshes: [flames.points, smoke.points],
    update(dt, e, w) {
      wind = w && w.dir ? w.dir : null;
      const dh = lastHour === null ? 0 : ((e.hour - lastHour + 36) % 24) - 12;
      const jump = lastHour === null || Math.abs(dh) > 0.25;
      lastHour = e.hour;
      const k = (s) => s * (0.85 + 0.15 * Math.sin(e.time * 9.3) * Math.sin(e.time * 5.1 + 1));
      let glow = 0;
      for (const B of out) {
        const goal = goalOf(B, e);
        if (B.strength < 0 || jump) B.strength = goal;
        else B.strength += (goal - B.strength) * (1 - Math.exp(-dt / 2.0));
        B.light.intensity = 1.6 * k(B.strength);
        B.light.on = B.strength > 0.02;
        glow = Math.max(glow, B.strength);
      }
      if (jump) {
        flames.clear();
        smoke.clear();
        for (let i = 0; i < 40; i++) {
          for (const B of out) emit(B, 1 / 30);
          flames.update(1 / 30, flameStep);
          smoke.update(1 / 30, smokeStep);
        }
      } else {
        for (const B of out) emit(B, dt);
        flames.update(dt, flameStep);
        smoke.update(dt, smokeStep);
      }
      M.ember.uniforms.uEmissiveDay.value = 0.05 + 1.1 * k(glow);
    },
  };
  return api;
}
