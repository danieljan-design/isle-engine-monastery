import * as THREE from 'three';
import { U, makeVaryingMaterial } from '../../engine/material.js';
import { defineRamp, hasRamp } from '../../engine/palette.js';
import { vary } from '../../engine/geo.js';

// Wind chimes (look round 3, enrichment 5): small brass chimes under a few eaves, a disc on a red cord with four or
// five brass tubes in a ring under it, a striker on the middle cord and a little red wind sail below. They hang from
// the main hall's front eave (where its flag festoons meet), the bell tower's belfry (its two south corners) and the
// summit pavilion (all four corners). No script on anything.
//
// Each chime is two pendulums and its tubes: the disc with the ring of tubes swings from the hook, the striker and the
// sail swing from the disc's middle. Both feel world.wind (its direction, strength at their height, its gusts) and a
// turbulence of their own; the sail catches more, so the striker lags and swings across the ring. When it reaches the
// ring moving outwards fast enough it strikes a tube: the striker bounces back, the tube jumps on its cord, and the
// module emits world.emit('chime', { x, y, z, k, i, n, c, at }) (k strength 0..1, i the tube 0..n-1 (short to long:
// high to low), n the chime's tube count, c the chime's index, at its building), at most one per chime every 0.09 s
// and about 10 a second in all, only within 42 m of the view. Calm air (Cloud, a clear day) leaves them nearly still
// with a rare touch in a gust; the Blizzard rings them often; the Heavy blizzard throws them about.
//
// buildChimes(ctx, M, kit) -> { list, meshes, update(dt, wind), strikes, stats(), state() }

const TAU = Math.PI * 2;
const G = 9.8;
const sstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function ramps() {
  if (hasRamp('mprops.brass')) return;
  // brass: a warm yellow a little brighter than the bells' bronze (a small thing should glint), muted
  defineRamp('mprops.brass', ['#2a1f0e', '#45341a', '#685025', '#8e7034', '#b09046', '#c9aa5c', '#dcc27e']);
  // the cords and the sails: a deep red silk
  defineRamp('mprops.cord', ['#2a1013', '#43171b', '#5f2023', '#7b2b2b', '#963b35', '#a94c40']);
}

// a chime's parts (metres): the cord from the hook, the disc, the tubes, the striker and the sail
// (the island's chunky toy scale: a chime is about 1.1 m from its hook to the sail's tip)
const CORD = 0.12, DISC_R = 0.13, DISC_H = 0.042, RING = 0.1, TUBE_R = 0.022, GAP_TOP = 0.026;
const STRIKE_L = 0.27, STRIKER_R = 0.05, STRIKER_H = 0.03, SAIL_L0 = 0.56, SAIL_L = 0.2, SAIL_W = 0.065;
// the striker's free play inside the ring before it touches a tube
const PLAY = RING - TUBE_R - STRIKER_R;

export function buildChimes(ctx, M, kit) {
  ramps();
  const { scene, world, env, rig } = ctx;
  const BA = ctx.modules?.buildings?.anchors || null;
  const mat = makeVaryingMaterial({ ramp: 'mprops.brass', ramp2: 'mprops.cord', grain: 0.22, sunK: 0.64, skyK: 0.22, lift: 0.05, outline: 0.65, snow: 0.3 });

  // ---- where they hang ----
  const eaves = Array.isArray(BA?.eaves) ? BA.eaves : [];
  const corner = (key, cx, cz) => {
    // the eave corner of building `key` nearest (cx, cz), pulled 0.14 m in under the fascia towards the middle
    let best = null, bd = Infinity;
    for (const e of eaves) {
      if (e.building !== key) continue;
      for (const p of [e.a, e.b]) {
        const d = Math.hypot(p[0] - cx, p[2] - cz);
        if (d < bd) {
          bd = d;
          best = p;
        }
      }
    }
    if (!best) return null;
    const fp = BA?.footprints?.[key.split(':')[0]];
    const mx = fp ? fp.x : cx, mz = fp ? fp.z : cz;
    const sx = Math.sign(mx - best[0]) || 0, sz = Math.sign(mz - best[2]) || 0;
    return [best[0] + sx * 0.14, best[1] - 0.04, best[2] + sz * 0.14];
  };
  const along = (key, side, t) => {
    // a point t of the way along a building's eave line, pulled 0.1 m in under the fascia
    const e = eaves.find((v) => v.building === key && v.side === side);
    if (!e) return null;
    const fp = BA?.footprints?.[key];
    const x = e.a[0] + (e.b[0] - e.a[0]) * t, z = e.a[2] + (e.b[2] - e.a[2]) * t;
    const dx = fp ? fp.x - x : 0, dz = fp ? fp.z - z : 0, dl = Math.hypot(dx, dz) || 1;
    return [x + (dx / dl) * 0.1, e.a[1] + (e.b[1] - e.a[1]) * t - 0.04, z + (dz / dl) * 0.1];
  };
  const spots = [
    // the main hall's front eave where its flag festoons meet (a metre's gap between their flags), over the balcony
    { at: 'mainHall', p: along('mainHall', 'front', 1 / 3), n: 4 },
    { at: 'mainHall', p: along('mainHall', 'front', 2 / 3), n: 4 },
    // the bell tower's belfry, its south corners (both seen from the default view and from az 315)
    { at: 'bellTower', p: corner('bellTower', 9.6, -12.6), n: 5 },
    { at: 'bellTower', p: corner('bellTower', 14.4, -12.6), n: 5 },
    // the summit pavilion's four corners
    { at: 'pavilion', p: corner('pavilion', -7.2, -36.8), n: 5 },
    { at: 'pavilion', p: corner('pavilion', -0.8, -36.8), n: 5 },
    { at: 'pavilion', p: corner('pavilion', -0.8, -43.2), n: 5 },
    { at: 'pavilion', p: corner('pavilion', -7.2, -43.2), n: 5 },
  ].filter((s) => s.p);

  const list = spots.map((s, c) => {
    const n = s.n;
    // tube lengths graded short to long round the ring (i 0 the shortest, the highest note)
    const lens = Array.from({ length: n }, (_, i) => 0.32 + (0.22 * i) / Math.max(1, n - 1));
    const ph = Array.from({ length: 8 }, (_, k) => (c * 1.731 + k * 2.39) % TAU);
    return {
      c, at: s.at, n, lens, ph, hook: s.p,
      a: [0, 0], va: [0, 0], // the disc's swing (bottom displacement per metre, x and z)
      b: [0, 0], vb: [0, 0], // the striker's
      t: lens.map(() => [0, 0]), vt: lens.map(() => [0, 0]), // each tube's own swing on its cord
      ring0: (c * 0.9) % TAU, // the ring's turn (world angle of tube 0)
      last: -1, strikes: 0, rest: 0,
      group: s.at === 'pavilion' ? 1 : 0,
    };
  });

  // ---- the instanced segments: per chime a cord, the disc, n tubes, the middle cord, the striker, the sail ----
  const geo = vary(new THREE.CylinderGeometry(1, 1, 1, 6, 1, false).translate(0, 0.5, 0), 0);
  const groups = [0, 1].map((g) => {
    const mine = list.filter((h) => h.group === g);
    const count = mine.reduce((k, h) => k + h.n + 5, 0);
    if (!count) return null;
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    mesh.name = g ? 'mprops:chimes:summit' : 'mprops:chimes:court';
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    let k = 0;
    for (const h of mine) {
      h.mesh = mesh;
      h.i0 = k;
      // blend 0 brass, 1 red cord; a little light variety
      const parts = [1, 0, ...h.lens.map(() => 0), 1, 0, 1];
      parts.forEach((blend, j) => mesh.setColorAt(k + j, new THREE.Color(0.5 + (blend ? 0 : (j % 2 ? 0.03 : -0.02)), blend, 0)));
      k += parts.length;
    }
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    // a bounding sphere round the hooks (the chimes never swing out of it)
    const box = new THREE.Box3();
    for (const h of mine) box.expandByPoint(new THREE.Vector3(...h.hook));
    mesh.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    mesh.boundingSphere.radius += 1.5;
    scene.add(mesh);
    return mesh;
  }).filter(Boolean);

  // ---- posing ----
  const _d = new Float64Array(3), _e1 = new Float64Array(3), _e2 = new Float64Array(3), _q = new Float64Array(3), _ang = [0, 0];
  const dirOf = (ang, out) => {
    // a pendulum's direction from its pivot (down, displaced by its swing)
    const x = Math.sin(ang[0]), z = Math.sin(ang[1]);
    const y = -Math.sqrt(Math.max(0.05, 1 - x * x - z * z));
    const l = Math.hypot(x, y, z);
    out[0] = x / l;
    out[1] = y / l;
    out[2] = z / l;
    return out;
  };
  let ppuNow = 13;
  const seg = (e, i, ax, ay, az, bx, by, bz, r, flat = 0, fx = 1, fz = 0) => {
    let dx = bx - ax, dy = by - ay, dz = bz - az;
    const l = Math.hypot(dx, dy, dz) || 1e-4;
    dx /= l; dy /= l; dz /= l;
    // x across: horizontal where it can be (or the given flat direction for the sail)
    let qx = flat ? fx : dz, qz = flat ? fz : -dx;
    let ql = Math.hypot(qx, qz);
    if (ql < 1e-4) {
      qx = 1;
      qz = 0;
      ql = 1;
    }
    qx /= ql; qz /= ql;
    const zx = -qz * dy, zy = qz * dx - qx * dz, zz = qx * dy;
    const rz = flat ? Math.max(0.006, 0.35 / ppuNow) : r;
    const o = i * 16;
    e[o] = qx * r; e[o + 1] = 0; e[o + 2] = qz * r; e[o + 3] = 0;
    e[o + 4] = dx * l; e[o + 5] = dy * l; e[o + 6] = dz * l; e[o + 7] = 0;
    e[o + 8] = zx * rz; e[o + 9] = zy * rz; e[o + 10] = zz * rz; e[o + 11] = 0;
    e[o + 12] = ax; e[o + 13] = ay; e[o + 14] = az; e[o + 15] = 1;
  };
  const pose = (h, wx, wz) => {
    const e = h.mesh.instanceMatrix.array;
    let i = h.i0;
    const [hx, hy, hz] = h.hook;
    // thin parts never under about one art pixel across
    const rT = Math.max(TUBE_R, 0.5 / ppuNow), rC = Math.max(0.008, 0.45 / ppuNow);
    const d = dirOf(h.a, _d);
    // the cord to the disc
    const tx = hx + d[0] * CORD, ty = hy + d[1] * CORD, tz = hz + d[2] * CORD;
    seg(e, i++, hx, hy, hz, tx, ty, tz, rC);
    const bx = tx + d[0] * DISC_H, by = ty + d[1] * DISC_H, bz = tz + d[2] * DISC_H;
    seg(e, i++, tx, ty, tz, bx, by, bz, Math.max(DISC_R, 1.5 / ppuNow));
    // the ring's frame, square to the disc's axis
    let ex = 1 - d[0] * d[0], ey = -d[0] * d[1], ez = -d[0] * d[2];
    const el = Math.hypot(ex, ey, ez) || 1;
    _e1[0] = ex / el; _e1[1] = ey / el; _e1[2] = ez / el;
    _e2[0] = d[1] * _e1[2] - d[2] * _e1[1];
    _e2[1] = d[2] * _e1[0] - d[0] * _e1[2];
    _e2[2] = d[0] * _e1[1] - d[1] * _e1[0];
    // the ring spreads with the zoom a little, so the tubes stay apart at play zoom
    const ring = Math.max(RING, 1.3 / ppuNow);
    for (let k = 0; k < h.n; k++) {
      const a = h.ring0 + (k / h.n) * TAU;
      const ca = Math.cos(a), sa = Math.sin(a);
      const px = bx + (_e1[0] * ca + _e2[0] * sa) * ring - d[0] * GAP_TOP, py = by + (_e1[1] * ca + _e2[1] * sa) * ring - d[1] * GAP_TOP, pz = bz + (_e1[2] * ca + _e2[2] * sa) * ring - d[2] * GAP_TOP;
      _ang[0] = h.a[0] + h.t[k][0];
      _ang[1] = h.a[1] + h.t[k][1];
      dirOf(_ang, _q);
      const L = h.lens[k];
      seg(e, i++, px, py + 0.0, pz, px + _q[0] * L, py + _q[1] * L, pz + _q[2] * L, rT);
    }
    // the middle cord, the striker on it and the sail at its end
    const s = dirOf(h.b, _q);
    const sl0 = SAIL_L0;
    seg(e, i++, bx, by, bz, bx + s[0] * sl0, by + s[1] * sl0, bz + s[2] * sl0, rC);
    const sc = STRIKE_L;
    seg(e, i++, bx + s[0] * (sc - STRIKER_H / 2), by + s[1] * (sc - STRIKER_H / 2), bz + s[2] * (sc - STRIKER_H / 2), bx + s[0] * (sc + STRIKER_H / 2), by + s[1] * (sc + STRIKER_H / 2), bz + s[2] * (sc + STRIKER_H / 2), Math.max(STRIKER_R, 1.1 / ppuNow));
    // the sail: a flat leaf, its face square to the wind (it turns edge on when the air is still)
    const wl = Math.hypot(wx, wz);
    const fx = wl > 1e-3 ? -wz / wl : 1, fz = wl > 1e-3 ? wx / wl : 0;
    seg(e, i++, bx + s[0] * sl0, by + s[1] * sl0, bz + s[2] * sl0, bx + s[0] * (sl0 + SAIL_L), by + s[1] * (sl0 + SAIL_L), bz + s[2] * (sl0 + SAIL_L), Math.max(SAIL_W, 0.9 / ppuNow), 1, fx, fz);
  };

  // ---- the swing ----
  const W_A = Math.sqrt(G / 0.4), W_B = Math.sqrt(G / 0.6), W_T = 5.6;
  const strikes = []; // the last few strikes (for tests): { t, c, i, k }
  let tokens = 6;
  let time = 0;
  const target = rig?.target || { x: 0, z: 0 };
  const _w = new THREE.Vector3();
  const sim = (h, dt, W) => {
    const y = h.hook[1];
    // the wind here: world.wind's direction and strength at this height (with its gusts), else env's
    let wx, wz, s, gust;
    if (W && typeof W.at === 'function') {
      W.at(h.hook[0], y, h.hook[2], _w);
      s = Math.hypot(_w.x, _w.z);
      wx = s > 1e-4 ? _w.x / s : 1;
      wz = s > 1e-4 ? _w.z / s : 0;
      gust = W.gust || 0;
    } else {
      wx = env.wind.x;
      wz = env.wind.y;
      s = env.windStrength * (0.6 + 0.7 * Math.min(1, Math.max(0, (y + 4) / 40)));
      gust = 0;
    }
    // the drive: nothing in still air (Cloud, a clear day's breeze), then growing with the wind (a Blizzard's 1.5, the
    // Heavy blizzard's 2 and more throw them about)
    const drive = sstep(0.42, 0.9, s) * s;
    h.drive = drive;
    const p = h.ph, t = time;
    // the steady push leans the disc and the striker downwind by nearly the same angle (so a steady wind alone rings
    // nothing); the gusts' slow wander moves both the same way; the sail's flutter moves the striker alone, and that is
    // what swings it across the ring
    const wander = drive * (0.25 + 0.9 * gust);
    const flutter = drive * (0.3 + 0.85 * gust);
    const n1x = Math.sin(1.31 * t + p[0]) + 0.6 * Math.sin(2.93 * t + p[1]) + 0.35 * Math.sin(6.1 * t + p[2]);
    const n1z = Math.sin(1.17 * t + p[3]) + 0.6 * Math.sin(3.31 * t + p[4]) + 0.35 * Math.sin(5.7 * t + p[5]);
    const n2x = Math.sin(4.7 * t + p[6]) + 0.6 * Math.sin(8.9 * t + p[2] * 1.7) + 0.3 * Math.sin(13.3 * t + p[4]);
    const n2z = Math.sin(4.3 * t + p[7]) + 0.6 * Math.sin(9.7 * t + p[5] * 1.3) + 0.3 * Math.sin(12.1 * t + p[1]);
    const FA = 6.7, FB = 5.6;
    const ax = FA * (drive * wx + 0.5 * wander * n1x), az = FA * (drive * wz + 0.5 * wander * n1z);
    const bxF = FB * (drive * wx + 0.5 * wander * n1x + 0.5 * flutter * n2x), bzF = FB * (drive * wz + 0.5 * wander * n1z + 0.5 * flutter * n2z);
    const amp = flutter;
    // integrate (semi-implicit Euler, damped)
    const cA = 1.7, cB = 1.05, cT = 2.6;
    h.va[0] += (-W_A * W_A * h.a[0] - cA * h.va[0] + ax) * dt;
    h.va[1] += (-W_A * W_A * h.a[1] - cA * h.va[1] + az) * dt;
    const accA0 = (-W_A * W_A * h.a[0] - cA * h.va[0] + ax);
    const accA1 = (-W_A * W_A * h.a[1] - cA * h.va[1] + az);
    h.a[0] += h.va[0] * dt;
    h.a[1] += h.va[1] * dt;
    // the striker hangs from the disc: the disc's own swing tugs it the other way a little
    h.vb[0] += (-W_B * W_B * h.b[0] - cB * h.vb[0] + bxF - 0.3 * accA0) * dt;
    h.vb[1] += (-W_B * W_B * h.b[1] - cB * h.vb[1] + bzF - 0.3 * accA1) * dt;
    h.b[0] += h.vb[0] * dt;
    h.b[1] += h.vb[1] * dt;
    for (let k = 0; k < h.n; k++) {
      const tt = h.t[k], vt = h.vt[k];
      vt[0] += (-W_T * W_T * tt[0] - cT * vt[0] - 0.25 * accA0 + 0.4 * amp * n2z) * dt;
      vt[1] += (-W_T * W_T * tt[1] - cT * vt[1] - 0.25 * accA1 + 0.4 * amp * n2x) * dt;
      tt[0] = Math.max(-0.6, Math.min(0.6, tt[0] + vt[0] * dt));
      tt[1] = Math.max(-0.6, Math.min(0.6, tt[1] + vt[1] * dt));
    }
    for (const v of [h.a, h.b]) {
      const m = Math.hypot(v[0], v[1]);
      if (m > 1.0) {
        v[0] /= m;
        v[1] /= m;
      }
    }
    // the striker against the ring (at the striker's height, in metres)
    const dx = STRIKE_L * (h.b[0] - h.a[0]), dz = STRIKE_L * (h.b[1] - h.a[1]);
    const dl = Math.hypot(dx, dz);
    if (dl > PLAY) {
      const nx = dx / dl, nz = dz / dl;
      const vx = STRIKE_L * (h.vb[0] - h.va[0]), vz = STRIKE_L * (h.vb[1] - h.va[1]);
      const vn = vx * nx + vz * nz;
      // back inside the ring
      h.b[0] = h.a[0] + (nx * PLAY) / STRIKE_L;
      h.b[1] = h.a[1] + (nz * PLAY) / STRIKE_L;
      if (vn > 0) {
        // bounce (a striker off a brass tube), a little of it handed to the disc
        const e = 0.55;
        h.vb[0] -= ((1 + e) * vn * nx) / STRIKE_L;
        h.vb[1] -= ((1 + e) * vn * nz) / STRIKE_L;
        h.va[0] += (0.18 * vn * nx) / STRIKE_L;
        h.va[1] += (0.18 * vn * nz) / STRIKE_L;
        // which tube: the one nearest the striker's way out
        const ang = Math.atan2(nz, nx) - h.ring0;
        const i = ((Math.round(ang / (TAU / h.n)) % h.n) + h.n) % h.n;
        h.vt[i][0] += nx * vn * 9;
        h.vt[i][1] += nz * vn * 9;
        if (vn > 0.04) strike(h, i, Math.min(1, (vn - 0.04) / 0.36 + 0.06), nx, nz);
      }
    }
  };
  const strike = (h, i, k, nx, nz) => {
    h.strikes++;
    if (time - h.last < 0.09) return;
    const dx = h.hook[0] - target.x, dz = h.hook[2] - target.z;
    if (dx * dx + dz * dz > 42 * 42) return;
    if (tokens < 1) return;
    tokens -= 1;
    h.last = time;
    const d = dirOf(h.a, _d);
    const r = CORD + DISC_H + STRIKE_L;
    const x = h.hook[0] + d[0] * r + nx * RING, y = h.hook[1] + d[1] * r, z = h.hook[2] + d[2] * r + nz * RING;
    const ev = { x: +x.toFixed(3), y: +y.toFixed(3), z: +z.toFixed(3), k: +k.toFixed(3), i, n: h.n, c: h.c, at: h.at };
    strikes.push({ t: +time.toFixed(2), c: h.c, i, k: ev.k });
    if (strikes.length > 64) strikes.shift();
    world.emit?.('chime', ev);
  };

  let far = false;
  const api = {
    list: list.map((h) => ({ c: h.c, at: h.at, n: h.n, hook: h.hook.slice(), lens: h.lens.slice() })),
    meshes: groups,
    strikes,
    get far() {
      return far;
    },
    set far(v) {
      far = !!v;
      for (const m of groups) m.visible = !far;
    },
    update(dt, W) {
      if (!list.length || dt <= 0) return;
      dt = Math.min(dt, 0.1);
      time += dt;
      tokens = Math.min(5, tokens + dt * 10);
      ppuNow = U.uPPU.value || 13;
      const n = Math.max(1, Math.ceil(dt / (1 / 120)));
      const h1 = dt / n;
      let wx = env.wind.x, wz = env.wind.y;
      if (W && W.dir) {
        wx = W.dir.x;
        wz = W.dir.z;
      }
      const posed = new Set();
      for (const h of list) {
        // only the chimes near the view swing (the others hang still until it comes back)
        const dx = h.hook[0] - target.x, dz = h.hook[2] - target.z;
        if (dx * dx + dz * dz > 70 * 70) continue;
        for (let k = 0; k < n; k++) sim(h, h1, W);
        if (!far) {
          pose(h, wx, wz);
          posed.add(h.mesh);
        }
      }
      for (const m of posed) m.instanceMatrix.needsUpdate = true;
    },
    /** each chime's swing now (for tests) */
    state: () => list.map((h) => ({ c: h.c, at: h.at, drive: +(h.drive || 0).toFixed(3), a: Math.hypot(...h.a).toFixed(3), b: Math.hypot(...h.b).toFixed(3), strikes: h.strikes })),
    stats: () => ({ chimes: list.length, instances: groups.reduce((k, m) => k + m.count, 0), draws: groups.length, triangles: groups.reduce((k, m) => k + m.count * (geo.attributes.position.count / 3), 0) }),
  };
  // the first pose (so a still before any update shows them hanging)
  ppuNow = U.uPPU.value || 13;
  for (const h of list) pose(h, env.wind.x, env.wind.y);
  for (const m of groups) m.instanceMatrix.needsUpdate = true;
  return api;
}
