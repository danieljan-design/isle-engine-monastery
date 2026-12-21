import * as THREE from 'three';
import { LAYER_SHADOW } from '../../engine/core.js';
import { U } from '../../engine/material.js';
import { Rng, clamp } from '../../engine/noise.js';
import { tube } from '../../engine/geo.js';
import { FLAG_COLOURS } from './props-mat.js';

// Prayer-flag lines and hanging cloth (props). A line is a sagging cord between two points with a row of small square
// cloth flags sewn along it in five muted colours (blue, white, red, green, yellow), plain, no marks. The cords are
// static and merged into the props' regions; the flags are three instanced meshes (one per pair of colours), posed
// on the CPU every frame: each flag swings about its cord as the wind across the cord pushes it out (nearly level in
// a blizzard), flaps faster and harder when the wind runs along the cord, and the material's flutter ripples its
// lower edge. The same lines carry the drying rack's cloths (bigger, heavier panels).
//
//   const F = new FlagLines(ctx, M);
//   F.line([x, y, z], [x, y, z], { sag, w, h, gap, colours, stiff, seed })   add a line (returns its index)
//   F.build(scene, builderFor(x, z))   the cords (into the props' regions) and the instanced flags
//   F.update(dt, t, wind)              wind: { x, z (unit), strength(y) } (sky's world.wind, or env's)
//   F.puff(x, z, k, r)                 a breeze answering a bell: flags within r lift and settle over ~3 s
//
// One flag is a 2 x 2 quad (8 triangles); about 500 flags cost three draws and a few hundred matrix writes a frame.

const MAX_PUFFS = 4;

export class FlagLines {
  constructor(ctx, M) {
    this.ctx = ctx;
    this.M = M;
    this.lines = [];
    this.flags = []; // build-time list; typed arrays after build()
    this.puffs = [];
    this.far = false;
    this.meshes = [];
  }

  /**
   * a: start, b: end ([x, y, z] cord ends). opts: sag (metres at the middle; default 0.035 x length + 0.12), w, h
   * (flag size), gap (between flags), colours ([[material key, blend], ...] cycled; default the five), stiff (1 flags,
   * about 2 for heavy cloth), inset (metres kept bare at each end), seed, cord (false: no cord drawn, e.g. a rail).
   */
  line(a, b, opts = {}) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const o = { sag: 0.035 * len + 0.12, w: 0.36, h: 0.4, gap: 0.09, colours: FLAG_COLOURS, stiff: 1, inset: 0.32, seed: this.lines.length + 1, cord: true, sizes: null, shift: null, ...opts };
    // shift(t, out): a cord that moves (the bridge's swaying hand rope): out = [dx, dy, dz] at t (0..1 along the line)
    const L = { a, b, len, sag: o.sag, cord: o.cord, midY: (a[1] + b[1]) / 2 - o.sag, n0: 0, n1: 0, shift: o.shift };
    L.n0 = this.flags.length;
    const rng = new Rng(o.seed * 31 + 7);
    const pt = (t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - o.sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t];
    const tan = (t) => {
      const dx = b[0] - a[0], dy = b[1] - a[1] - o.sag * 4 * (1 - 2 * t), dz = b[2] - a[2];
      const l = Math.hypot(dx, dy, dz) || 1;
      return [dx / l, dy / l, dz / l];
    };
    // walk along the cord, a flag every w + gap
    let s = o.inset;
    let k = rng.int(0, 4);
    while (s < len - o.inset - 0.05) {
      const sz = o.sizes ? o.sizes(rng, k) : null;
      const w = (sz ? sz[0] : o.w) * rng.float(0.94, 1.06);
      const h = (sz ? sz[1] : o.h) * rng.float(0.94, 1.08);
      if (s + w > len - o.inset + 0.02) break;
      const t = (s + w / 2) / len;
      const p = pt(t);
      const u = tan(t);
      // the hanging direction: straight down, square to the cord
      let dx = u[1] * u[0], dy = -1 + u[1] * u[1], dz = u[1] * u[2];
      const dl = Math.hypot(dx, dy, dz) || 1;
      dx /= dl; dy /= dl; dz /= dl;
      // n0 = u x d (the side the flag swings out to, about level)
      const nx = u[1] * dz - u[2] * dy, ny = u[2] * dx - u[0] * dz, nz = u[0] * dy - u[1] * dx;
      const nl = Math.hypot(nx, ny, nz) || 1;
      const [mat, blend] = o.colours[k % o.colours.length];
      const faded = rng.chance(0.12) ? 0.1 : 0;
      this.flags.push({
        p, u, d: [dx, dy, dz], n: [nx / nl, ny / nl, nz / nl], w, h, s: s + w / 2, line: this.lines.length,
        mat, blend, light: rng.float(-0.05, 0.05) + faded, ph: rng.float(0, Math.PI * 2), f: rng.float(0.85, 1.2), stiff: o.stiff * rng.float(0.9, 1.1),
      });
      s += w + o.gap * rng.float(0.8, 1.2);
      k++;
    }
    L.n1 = this.flags.length;
    L.pt = pt;
    this.lines.push(L);
    return this.lines.length - 1;
  }

  /** the cords into the props' regions (builderFor(x, z) -> a builder), the flags as instanced meshes */
  build(scene, builderFor) {
    const M = this.M;
    for (const L of this.lines) {
      if (!L.cord) continue;
      const pts = [];
      const n = Math.max(4, Math.round(L.len / 1.2));
      for (let i = 0; i <= n; i++) pts.push(new THREE.Vector3(...L.pt(i / n)));
      const mid = L.pt(0.5);
      builderFor(mid[0], mid[2]).add(tube(pts, 0.026, 4), M.rope);
    }
    // instanced flags: one mesh per flag material
    const N = this.flags.length;
    const geo = new THREE.PlaneGeometry(1, 1, 2, 2).translate(0, -0.5, 0);
    const keys = [...new Set(this.flags.map((f) => f.mat))];
    this.meshes = keys.map((key) => {
      const list = this.flags.filter((f) => f.mat === key);
      const mesh = new THREE.InstancedMesh(geo, M[key], list.length);
      mesh.name = `mprops:flags:${key}`;
      mesh.layers.enable(LAYER_SHADOW);
      list.forEach((f, i) => {
        f.mesh = mesh;
        f.index = i;
        mesh.setColorAt(i, new THREE.Color(0.5 + f.light, f.blend, 0));
      });
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      scene.add(mesh);
      return mesh;
    });
    // flatten into typed arrays for the per-frame pose (no allocation)
    const F = (this.F = {
      n: N, p: new Float32Array(N * 3), u: new Float32Array(N * 3), d: new Float32Array(N * 3), nn: new Float32Array(N * 3),
      w: new Float32Array(N), h: new Float32Array(N), s: new Float32Array(N), ph: new Float32Array(N), f: new Float32Array(N), stiff: new Float32Array(N),
      line: new Int16Array(N), lift: new Float32Array(N), arr: [], idx: new Int32Array(N), b: new Float32Array(N), tl: new Float32Array(N),
    });
    this.shiftOut = new Float32Array(3);
    this.flags.forEach((f, i) => {
      F.tl[i] = f.s / this.lines[f.line].len;
      F.p.set(f.p, i * 3); F.u.set(f.u, i * 3); F.d.set(f.d, i * 3); F.nn.set(f.n, i * 3);
      F.b[i] = Math.sqrt(Math.max(0, 1 - f.u[1] * f.u[1])); F.w[i] = f.w; F.h[i] = f.h; F.s[i] = f.s; F.ph[i] = f.ph; F.f[i] = f.f; F.stiff[i] = f.stiff; F.line[i] = f.line;
      F.arr[i] = f.mesh.instanceMatrix.array;
      F.idx[i] = f.index * 16;
    });
    this.lineS = new Float32Array(this.lines.length);
    this.pose(0, { x: 0.8, z: -0.58, strength: () => 0.3 });
    for (const m of this.meshes) {
      m.computeBoundingSphere();
      if (m.boundingSphere) m.boundingSphere.radius += 2;
    }
    return this.meshes;
  }

  /** a breeze answering a bell: the flags within r (metres) of (x, z) lift by k (about 1) and settle over ~3 s */
  puff(x, z, k = 1, r = 7) {
    if (this.puffs.length >= MAX_PUFFS) this.puffs.shift();
    this.puffs.push({ x, z, k, r, age: 0 });
  }

  update(dt, t, wind) {
    for (let i = this.puffs.length - 1; i >= 0; i--) {
      this.puffs[i].age += dt;
      if (this.puffs[i].age > 4.5) this.puffs.splice(i, 1);
    }
    const far = U.uPPU.value < 5.5;
    if (far !== this.far) {
      this.far = far;
      for (const m of this.meshes) m.visible = !far;
    }
    if (far || !this.F) return;
    this.pose(t, wind);
  }

  pose(t, wind) {
    const F = this.F;
    if (!F) return;
    const wx = wind.x, wz = wind.z;
    for (let l = 0; l < this.lines.length; l++) this.lineS[l] = wind.strength(this.lines[l].midY);
    // puff lift per flag (only while one is alive)
    const lift = F.lift;
    if (this.puffs.length) {
      lift.fill(0);
      for (const q of this.puffs) {
        const a = q.age;
        const env = (a < 0.35 ? a / 0.35 : Math.exp(-(a - 0.35) * 1.15)) * q.k;
        for (let i = 0; i < F.n; i++) {
          const dx = F.p[i * 3] - q.x, dz = F.p[i * 3 + 2] - q.z;
          const d2 = dx * dx + dz * dz;
          if (d2 > q.r * q.r) continue;
          lift[i] += env * (1 - Math.sqrt(d2) / q.r) * (1.05 + 0.25 * Math.sin(a * 9 + F.ph[i]));
        }
      }
    } else if (this._lifted) lift.fill(0);
    this._lifted = this.puffs.length > 0;

    for (let i = 0; i < F.n; i++) {
      const i3 = i * 3;
      const s = this.lineS[F.line[i]];
      const nx = F.nn[i3], ny = F.nn[i3 + 1], nz = F.nn[i3 + 2];
      const ux = F.u[i3], uy = F.u[i3 + 1], uz = F.u[i3 + 2];
      const perp = (wx * nx + wz * nz) * s;
      const along = Math.abs(wx * ux + wz * uz) * s;
      const st = F.stiff[i];
      const ph = F.ph[i], fr = F.f[i], pos = F.s[i];
      // blown out across the cord, with a gust wave running along the line
      const wave = 1 + 0.28 * Math.sin(t * 1.15 * fr - pos * 0.55 + ph * 0.15) + 0.12 * Math.sin(t * 2.7 - pos * 1.3);
      let th = Math.atan(perp * 2.3 / st) * wave;
      // flapping: harder in a strong wind and when it runs along the cord
      const amp = (0.07 + 0.3 * s + 0.35 * along) / st;
      th += amp * (0.68 * Math.sin(t * 5.2 * fr + ph + pos * 0.8) + 0.32 * Math.sin(t * 8.9 * fr + ph * 1.7));
      const lf = lift[i];
      if (lf > 0) th += (perp >= 0 ? 1 : -1) * lf * 1.1;
      if (th > 1.48) th = 1.48;
      else if (th < -1.48) th = -1.48;
      const c = Math.cos(th), sn = Math.sin(th);
      // hanging direction: straight down turned about the cord by th (Rodrigues: down = a u + b d, a = -uy), so on a
      // sloping cord the flag hangs as a sheared square, its sides plumb, its top edge along the cord
      const a = -uy, bb = F.b[i];
      const hx = a * ux + bb * (F.d[i3] * c + nx * sn), hy = a * uy + bb * (F.d[i3 + 1] * c + ny * sn), hz = a * uz + bb * (F.d[i3 + 2] * c + nz * sn);
      const yx = -hx, yy = -hy, yz = -hz;
      let zx = uy * yz - uz * yy, zy = uz * yx - ux * yz, zz = ux * yy - uy * yx;
      const zl = 1 / (Math.sqrt(zx * zx + zy * zy + zz * zz) || 1);
      zx *= zl; zy *= zl; zz *= zl;
      const w = F.w[i], h = F.h[i];
      const e = F.arr[i], o = F.idx[i];
      e[o] = ux * w; e[o + 1] = uy * w; e[o + 2] = uz * w; e[o + 3] = 0;
      e[o + 4] = yx * h; e[o + 5] = yy * h; e[o + 6] = yz * h; e[o + 7] = 0;
      e[o + 8] = zx; e[o + 9] = zy; e[o + 10] = zz; e[o + 11] = 0;
      const shift = this.lines[F.line[i]].shift;
      if (shift) {
        const so = this.shiftOut;
        shift(F.tl[i], so);
        e[o + 12] = F.p[i3] + so[0]; e[o + 13] = F.p[i3 + 1] + so[1]; e[o + 14] = F.p[i3 + 2] + so[2];
      } else {
        e[o + 12] = F.p[i3]; e[o + 13] = F.p[i3 + 1]; e[o + 14] = F.p[i3 + 2];
      }
      e[o + 15] = 1;
    }
    for (const m of this.meshes) m.instanceMatrix.needsUpdate = true;
  }

  /** flags near (x, z) within r: their count (for checks) */
  near(x, z, r = 6) {
    let n = 0;
    for (const f of this.flags) if (Math.hypot(f.p[0] - x, f.p[2] - z) < r) n++;
    return n;
  }

  stats() {
    return { lines: this.lines.length, flags: this.flags.length, triangles: this.flags.length * 8, draws: this.meshes.length };
  }
}

export const clampAngle = (a) => clamp(a, -1.48, 1.48);
