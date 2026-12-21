import * as THREE from 'three';
import { U, MAX_LIGHTS, makeVaryingMaterial } from '../../engine/material.js';
import { ramp } from '../../engine/palette.js';
import { LAYER_SHADOW } from '../../engine/core.js';
import { vnoise, hash2, smoothstep, clamp, lerp } from '../../engine/noise.js';
import { SHARED_UNIFORMS, SHADER_COMMON } from '../homestead/water-surface.js';
import { MOUNTAIN_U } from '../../engine/shaders.js';
import './water-ramps.js';

// The hot springs: three milky turquoise pools stepping down the Springs' shelf, the little steaming stream from the
// low pool to the south rim, and the overflow trickles from pool to pool.
//
//   planPools(L, H)     where the water is: each pool's shore (the radius the plan's basin holds, per angle), the
//                       crust's ragged width, the overflow notches, the stream and the trickles as ribbons
//   buildSurface(plan)  one mesh, one material: the pool discs, the stream and the trickles (the dithered surface)
//   buildLips(plan)     the ice and slush crust round each pool where it meets the snow, standing up as a sinter lip
//                       where the shelf falls away (and as the wall between the middle and the low pool)
//
// Water is never a floating sheet: a pool's disc reaches just under its crust, whose inner edge is the waterline, so
// the shore is always the crust's ragged rim; the stream's ribbon tucks its outer edge under the bank.

const TAU = Math.PI * 2;
export const MAX_RIPS = 12;
export const MAX_VENTS = 10;

// ---------------------------------------------------------------------------------------------
// the plan

/**
 * H(x, z): the drawn ground's height (the terrain mesh's when there is one).
 * Returns { pools: [{ name, i, x, z, r, y, depth, heat, N, rs, rin, rOther, other, notch }], stream, trickles,
 * vents, rim (the stream's lip on the rim) }.
 */
export function planPools(L, H) {
  const N = 96;
  const pools = L.POOLS.map((src, i) => ({ src, i, name: src.name, x: src.x, z: src.z, r: src.r, y: src.y, depth: src.depth, heat: [1, 0.82, 0.66][i] ?? 0.6 }));
  const owner = (x, z) => {
    const q = L.poolAt(x, z);
    return q.d < 1 ? pools.find((p) => p.src === q.pool) : null;
  };
  for (const p of pools) {
    p.N = N;
    p.rs = new Float32Array(N);
    p.rOther = new Float32Array(N).fill(Infinity);
    p.other = new Array(N).fill(null);
    for (let k = 0; k < N; k++) {
      const a = (k / N) * TAU, ca = Math.cos(a), sa = Math.sin(a);
      let r = p.r * 0.5;
      while (r < p.r * 1.6 && owner(p.x + ca * r, p.z + sa * r) === p) r += 0.02;
      let lo = r - 0.02, hi = r;
      for (let it = 0; it < 7; it++) {
        const m = (lo + hi) / 2;
        if (owner(p.x + ca * m, p.z + sa * m) === p) lo = m;
        else hi = m;
      }
      p.rs[k] = lo;
      for (let rr = lo + 0.015; rr < lo + 0.9; rr += 0.015) {
        const o = owner(p.x + ca * rr, p.z + sa * rr);
        if (o && o !== p) {
          p.rOther[k] = rr;
          p.other[k] = o;
          break;
        }
      }
    }
  }
  const [top, mid, low] = pools;
  // the overflow notches: where each pool spills (towards the next one down, the low one into the stream)
  const S0 = L.STREAM[0];
  const notchTo = (p, tx, tz, half) => ({ a: Math.atan2(tz - p.z, tx - p.x), half });
  if (top && mid) top.notch = notchTo(top, mid.x, mid.z, 0.17);
  if (mid && low) mid.notch = notchTo(mid, low.x, low.z, 0.2);
  if (low) low.notch = notchTo(low, S0[0], S0[1], 0.32);

  // ---- the crust: its ragged inner edge (the waterline), width and heights, per angle ----
  // (look round 1) The waterline is scalloped like a travertine terrace's rim: rounded lobes bulging out between
  // pinched cusps, deep where the lip stands over a drop (the downhill side, the walls between the pools), shallow
  // where it meets the slope above; each pool its own count and phase, so no two read as the same oval
  for (const p of pools) {
    const rin = new Float32Array(p.N), w = new Float32Array(p.N), notchK = new Float32Array(p.N), collapsed = new Uint8Array(p.N);
    const lobes = [9, 7, 11][p.i] ?? 8, ph = hash2(p.i, 3, 651) * TAU;
    p.drop = new Float32Array(p.N);
    for (let k = 0; k < p.N; k++) {
      const a = (k / p.N) * TAU, ca = Math.cos(a), sa = Math.sin(a);
      const n1 = vnoise(ca * 3.1 + p.i * 7, sa * 3.1, 611), n2 = hash2(k, p.i, 613);
      // how far the ground falls away outside the lip here (0 on the uphill side)
      const ox = p.x + ca * (p.rs[k] + 0.7), oz = p.z + sa * (p.rs[k] + 0.7);
      const drop = p.other[k] && p.other[k].y < p.y ? p.y - p.other[k].y : clamp(p.y - H(ox, oz));
      p.drop[k] = drop;
      const aw = a * (lobes / 2) + ph + 0.55 * Math.sin(a * 3 + p.i * 1.7);
      const cusp = 1 - Math.pow(Math.abs(Math.sin(aw)), 0.55);
      const D = p.other[k] && p.other[k].y > p.y ? 0 : 0.05 + 0.2 * smoothstep(0.04, 0.45, drop);
      rin[k] = p.rs[k] - 0.035 - n1 * 0.06 - (n2 > 0.85 ? 0.035 : 0) - D * cusp;
      let ww = 0.15 + vnoise(ca * 5.3 + 2, sa * 5.3 + p.i, 617) * 0.24 + (hash2(k, p.i + 9, 619) > 0.85 ? 0.12 : 0);
      if (p.other[k]) {
        if (p.other[k].y > p.y) collapsed[k] = 1; // outside is a higher pool: its wall is there, not our crust
        else ww = Math.max(0.2, Math.min(ww, p.rOther[k] - p.rs[k] + 0.12)); // a dam wall with a top, its foot in the lower pool
      }
      w[k] = Math.max(0.05, ww);
      if (p.notch) {
        let da = Math.abs(a - p.notch.a) % TAU;
        if (da > Math.PI) da = TAU - da;
        const arc = da * p.rs[k];
        notchK[k] = 1 - smoothstep(p.notch.half * 0.55, p.notch.half, arc);
      }
    }
    // smooth the width round the ring (no jags where a neighbouring pool starts or ends)
    const w2 = w.slice();
    for (let k = 0; k < p.N; k++) {
      let sum = 0;
      for (let j = -2; j <= 2; j++) sum += w2[(k + j + p.N) % p.N];
      w[k] = Math.min(w2[k] + 0.06, sum / 5);
    }
    Object.assign(p, { rin, w, notchK, collapsed });
    // the point on the shore where the overflow leaves, and its direction
    if (p.notch) {
      const ca = Math.cos(p.notch.a), sa = Math.sin(p.notch.a);
      const k = Math.round((((p.notch.a / TAU) % 1) + 1) % 1 * p.N) % p.N;
      p.notch.k = k;
      p.notch.dx = ca;
      p.notch.dz = sa;
      p.notch.rs = p.rs[k];
      p.notch.w = w[k];
      p.notch.x = p.x + ca * p.rs[k];
      p.notch.z = p.z + sa * p.rs[k];
    }
  }

  // ---- the stream: from inside the low pool's notch down to the rim ----
  const stream = planStream(L, H, low);
  // ---- the trickles: top into mid, mid into low (ribbons that run over the notch and down into the next pool) ----
  const trickles = [];
  if (top && mid) trickles.push(planTrickle(L, H, top, mid));
  if (mid && low) trickles.push(planTrickle(L, H, mid, low));

  // ---- the vents (bubbles welling up near the middle) and the trickles' landing rings ----
  const vents = [];
  for (const p of pools) {
    const n = p.i === 0 ? 3 : 2;
    for (let j = 0; j < n; j++) {
      const a = hash2(p.i, j, 631) * TAU, d = p.r * (0.12 + 0.3 * hash2(j, p.i, 633));
      vents.push({ x: p.x + Math.cos(a) * d, z: p.z + Math.sin(a) * d, r: 0.32 + 0.12 * p.heat, kind: 0 });
    }
  }
  for (const tr of trickles) vents.push({ x: tr.land.x, z: tr.land.z, r: 0.5, kind: 1 });
  return { pools, stream, trickles, vents };
}

/** a ribbon station list along a polyline: [{ x, z, s, dx, dz }] every `step` metres */
function stations(pts, step) {
  const out = [];
  let acc = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 1e-4) continue;
    const dx = (bx - ax) / len, dz = (bz - az) / len;
    const n = Math.max(1, Math.ceil(len / step));
    for (let j = 0; j < n; j++) {
      const t = j / n;
      out.push({ x: ax + (bx - ax) * t, z: az + (bz - az) * t, s: acc + len * t, dx, dz, seg: i, t });
    }
    acc += len;
  }
  const [lx, lz] = pts[pts.length - 1];
  const p = out[out.length - 1];
  out.push({ x: lx, z: lz, s: acc, dx: p.dx, dz: p.dz, seg: pts.length - 2, t: 1 });
  return out;
}

function planStream(L, H, low) {
  const S = L.STREAM;
  // start inside the low pool (the notch), end where the water reaches the rim (the cornice's front)
  const pts = [];
  const levels = [];
  if (low?.notch) {
    pts.push([low.x + low.notch.dx * (low.notch.rs - 0.35), low.z + low.notch.dz * (low.notch.rs - 0.35)]);
    levels.push(low.y);
    pts.push([low.notch.x + low.notch.dx * 0.05, low.notch.z + low.notch.dz * 0.05]);
    levels.push(low.y - 0.012);
  }
  for (const [x, z, y] of S) {
    pts.push([x, z]);
    levels.push(y);
  }
  // past the plan's last point the rim is near: carry on straight until the rim
  const a = S[S.length - 2], b = S[S.length - 1];
  const ext = [b[0] + (b[0] - a[0]) * 0.6, b[1] + (b[1] - a[1]) * 0.6];
  pts.push(ext);
  levels.push(b[2] - 0.4);
  const st = stations(pts, 0.2);
  // the plan's level along it, then never more than a shallow film over the bed (where the rim's last metres fall
  // away under the plan's level, the water follows the ground down)
  const out = [];
  let lastLevel = Infinity;
  for (const q of st) {
    const ed = L.edgeDist(q.x, q.z);
    if (ed < 0.12) break;
    const plan = lerp(levels[q.seg], levels[q.seg + 1], q.t);
    const nx = -q.dz, nz = q.dx;
    const gC = H(q.x, q.z);
    const sLip = low?.notch ? 0.35 + low.w[low.notch.k] + 0.6 : 0;
    let level = q.s < sLip ? plan : Math.min(plan, gC + 0.17);
    level = Math.min(level, lastLevel + 0.002); // never runs uphill
    lastLevel = level;
    // the wet half width each side (the bank rises over the level), at most 0.46 m
    const half = [0, 0];
    for (const [i, sg] of [[0, -1], [1, 1]]) {
      let hw = 0.18;
      for (let o = 0.18; o <= 0.46; o += 0.04) {
        if (H(q.x + nx * o * sg, q.z + nz * o * sg) > level - 0.012) break;
        hw = o;
      }
      half[i] = hw;
    }
    out.push({ ...q, level, hwL: half[0], hwR: half[1], edge: ed, inPool: q.s < (low?.notch ? 0.4 : -1) });
  }
  const end = out[out.length - 1];
  // the lip on the rim, its outward normal (the gradient of edgeDist)
  const e = 0.2;
  let nx = -(L.edgeDist(end.x + e, end.z) - L.edgeDist(end.x - e, end.z));
  let nz = -(L.edgeDist(end.x, end.z + e) - L.edgeDist(end.x, end.z - e));
  const nl = Math.hypot(nx, nz) || 1;
  nx /= nl;
  nz /= nl;
  return { st: out, len: end.s, lip: { x: end.x, z: end.z, y: end.level, nx, nz, dx: end.dx, dz: end.dz, w: Math.min(end.hwL, end.hwR) + 0.08, a: Math.atan2(end.z - L.CENTRE.z, end.x - L.CENTRE.x) } };
}

function planTrickle(L, H, up, dn) {
  const n = up.notch;
  // over the notch, down the lip's outer face, across to the next pool and a little way onto it
  const ax = up.x + n.dx * (n.rs - 0.3), az = up.z + n.dz * (n.rs - 0.3);
  const k = n.k;
  const outR = n.rs + up.w[k] + 0.05;
  const bx = up.x + n.dx * outR, bz = up.z + n.dz * outR;
  // the target: the point on the lower pool's shore nearest the notch, then 0.3 m into it
  let best = null;
  for (let kk = 0; kk < dn.N; kk++) {
    const a = (kk / dn.N) * TAU;
    const x = dn.x + Math.cos(a) * dn.rs[kk], z = dn.z + Math.sin(a) * dn.rs[kk];
    const d = Math.hypot(x - bx, z - bz);
    if (!best || d < best.d) best = { d, x, z, a, kk };
  }
  const ex = dn.x + Math.cos(best.a) * (dn.rin[best.kk] - 0.25), ez = dn.z + Math.sin(best.a) * (dn.rin[best.kk] - 0.25);
  const pts = [[ax, az], [up.notch.x, up.notch.z], [bx, bz]];
  if (best.d > 0.15) pts.push([best.x, best.z]);
  pts.push([ex, ez]);
  const st = stations(pts, 0.06);
  const out = [];
  const rsN = n.rs, lipR = n.rs + up.w[k];
  for (const q of st) {
    const ru = Math.hypot(q.x - up.x, q.z - up.z);
    let y;
    if (ru <= lipR) y = up.y - (ru > rsN ? 0.006 : 0);
    else {
      const ownDn = L.poolAt(q.x, q.z);
      const onDn = ownDn.pool === dn.src && ownDn.d < 0.985;
      y = onDn ? dn.y + 0.004 : Math.max(H(q.x, q.z) + 0.035, dn.y + 0.004);
      // the drop off the lip: straight down its outer face
      if (ru < lipR + 0.06) y = lerp(up.y - 0.006, y, (ru - lipR) / 0.06);
    }
    out.push({ ...q, y, hw: lerp(0.11, 0.17, smoothstep(0, 1, q.s / 1.5)) });
  }
  return { up: up.i, dn: dn.i, st: out, len: out[out.length - 1].s, land: { x: best.x - Math.cos(best.a) * 0.15, z: best.z - Math.sin(best.a) * 0.15 } };
}

// ---------------------------------------------------------------------------------------------
// the surface mesh: pools (kind 0), the stream and the trickles (kind 1)

export function buildSurface(plan, H) {
  const pos = [], aW = [], aF = [], idx = [];
  const vert = (x, y, z, shore, kind, pool, heat, s, d, speed, isStream = 0) => {
    pos.push(x, y, z);
    aW.push(shore, kind, pool, heat);
    aF.push(s, d, speed, isStream);
    return pos.length / 3 - 1;
  };
  // pools: a disc from the centre to just under the crust (or to the wall of a higher pool beside it)
  const F = [0, 0.2, 0.42, 0.62, 0.78, 0.89, 0.96, 1.0];
  for (const p of plan.pools) {
    const c = vert(p.x, p.y, p.z, 9, 0, p.i, p.heat, 0, 0, 0);
    const ring = [];
    for (let k = 0; k < p.N; k++) {
      const a = (k / p.N) * TAU, ca = Math.cos(a), sa = Math.sin(a);
      const rin = p.rin[k];
      const ids = [];
      for (let j = 1; j < F.length; j++) {
        const r = rin * F[j];
        ids.push(vert(p.x + ca * r, p.y, p.z + sa * r, rin - r, 0, p.i, p.heat, 0, 0, 0));
      }
      const rExt = p.collapsed[k] ? p.rOther[k] + 0.035 : rin + 0.11;
      ids.push(vert(p.x + ca * rExt, p.y, p.z + sa * rExt, rin - rExt, 0, p.i, p.heat, 0, 0, 0));
      ring.push(ids);
    }
    const R = ring[0].length;
    for (let k = 0; k < p.N; k++) {
      const A = ring[k], B = ring[(k + 1) % p.N];
      idx.push(c, B[0], A[0]);
      for (let j = 0; j < R - 1; j++) idx.push(A[j], B[j], A[j + 1], B[j], B[j + 1], A[j + 1]);
    }
  }
  // ribbons: the stream and the trickles
  const ribbon = (st, lanes, yAt, shoreAt, speedAt, heatAt, isStream = 0) => {
    let prev = null;
    for (const q of st) {
      const nx = -q.dz, nz = q.dx;
      const row = [];
      for (const o of lanes(q)) {
        const x = q.x + nx * o.d, z = q.z + nz * o.d;
        row.push(vert(x, yAt(q, o, x, z), z, shoreAt(q, o), 1, -1, heatAt(q), q.s, o.d, speedAt(q), isStream));
      }
      if (prev) for (let j = 0; j < row.length - 1; j++) idx.push(prev[j], prev[j + 1], row[j], prev[j + 1], row[j + 1], row[j]);
      prev = row;
    }
  };
  const S = plan.stream;
  if (S && S.st.length > 1) {
    ribbon(
      S.st,
      (q) => [{ d: -q.hwL - 0.1, tuck: 1 }, { d: -q.hwL * 0.55 }, { d: 0 }, { d: q.hwR * 0.55 }, { d: q.hwR + 0.1, tuck: 1 }],
      (q, o, x, z) => {
        const g = H(x, z);
        // a film over the bed (never more than 0.17 m over it, but for the first metre out of the pool), the outer
        // edge tucked under the bank
        let y = q.s < 1.2 ? q.level : Math.min(q.level, g + 0.17);
        if (o.tuck) y = Math.min(y, g - 0.03);
        return y;
      },
      (q, o) => (o.d < 0 ? q.hwL : q.hwR) - Math.abs(o.d),
      (q) => {
        // faster where it drops
        const i = S.st.indexOf(q);
        const a = S.st[Math.max(0, i - 3)], b = S.st[Math.min(S.st.length - 1, i + 3)];
        const slope = (a.level - b.level) / Math.max(0.2, b.s - a.s);
        return clamp(0.35 + slope * 3.2, 0.3, 1.6);
      },
      (q) => (plan.pools[2]?.heat ?? 0.6) * (1 - 0.6 * q.s / Math.max(1, S.len)),
      1,
    );
  }
  for (const T of plan.trickles) {
    ribbon(
      T.st,
      (q) => [{ d: -q.hw - 0.02, tuck: 1 }, { d: 0 }, { d: q.hw + 0.02, tuck: 1 }],
      (q, o) => q.y + (o.tuck ? -0.01 : 0.004),
      (q, o) => q.hw - Math.abs(o.d),
      () => 1.1,
      () => plan.pools[T.up].heat * 0.9,
    );
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aW', new THREE.Float32BufferAttribute(aW, 4));
  g.setAttribute('aF', new THREE.Float32BufferAttribute(aF, 4));
  g.setIndex(idx);
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return { geometry: g, tris: idx.length / 3 };
}

// ---------------------------------------------------------------------------------------------
// the crust and the sinter lip round each pool

export function buildLips(plan, H) {
  // (look round 1) The lip is cream sinter, not a white ring: a warm ochre mat where the water laps it, the cream
  // travertine top (snow lies only in patches on its outer edge, where it meets the drifts), and where it stands over
  // a drop its outer face steps down in a terrace (a ledge half way), streaked orange-brown with mineral stain, the
  // overflow notches stained right down. splat: crust (snow and ice), sinter, stain, ochre
  const pos = [], col = [], spl = [], idx = [];
  let tris = 0;
  for (const p of plan.pools) {
    const base = pos.length / 3;
    // the profile per spoke: 0 under the water, 1 the waterline, 2 the top, 3 the top's outer edge, 4 the face's top
    // (the same point, a hard crease), 5 the ledge's lip, 6 the ledge's lip again (crease), 7 the ledge's back,
    // 8 the lower face's top (crease), 9 the foot, then the apron where the ground falls away below the lip: 10 its
    // middle, 11 its scalloped rim (a little dam), 12 tucked under the snow
    const K = 13;
    const SKIP = new Set([3, 5, 7]); // the duplicated edges are not quads
    const lobes = [5, 4, 6][p.i] ?? 5, ph = hash2(p.i, 5, 667) * TAU;
    p.outer = new Array(p.N).fill(null); // the lip's outer top edge where it stands up (icicles hang there)
    for (let k = 0; k < p.N; k++) {
      const a = (k / p.N) * TAU, ca = Math.cos(a), sa = Math.sin(a);
      const at = (r) => [p.x + ca * r, p.z + sa * r];
      const rs = p.rs[k], rin = p.rin[k], w = p.w[k], nk = p.notchK[k];
      const bump = (vnoise(ca * 9 + p.i, sa * 9, 641) - 0.5) * 0.03 + hash2(k, p.i, 643) * 0.012;
      const prof = [];
      // per spoke: snow lying on the outer edge (patches), a stain streak down the face (about one spoke in four,
      // in runs), how far the ochre mat reaches
      // (the uphill side, where the lip is low, is mostly drifted over: the cream shows at the waterline only)
      const snowK = Math.max(smoothstep(0.42, 0.62, vnoise(ca * 4.2 + p.i * 3, sa * 4.2, 653)), 1 - smoothstep(0.03, 0.14, p.drop[k]));
      const streak = Math.max(nk, smoothstep(0.58, 0.72, vnoise(a * 7.5 + p.i * 5, p.i, 655)) * (0.6 + 0.4 * hash2(k, p.i, 657)));
      const mat = 0.55 + 0.45 * vnoise(ca * 6 + 1, sa * 6 + p.i, 659);
      const V = (r, y, c, si, st, oc, l) => prof.push({ r, y, c, s: si, st, oc, l });
      if (p.collapsed[k]) {
        for (let j = 0; j < K; j++) V(rs + 0.01 * j, p.y - 0.12, 0, 1, 0, 0, 0);
      } else {
        const top = (r, lift) => {
          const [x, z] = at(r);
          const yy = Math.max(H(x, z) + 0.035, p.y + 0.03 + lift);
          return lerp(yy, p.y - 0.012, nk);
        };
        // (at the overflow the outer face leans out into a short spillway instead of standing up)
        const r2 = lerp(rin, rs + w, 0.5), r3 = rs + w;
        const q = p.other[k];
        const y3 = top(r3, bump * 0.6);
        // the foot: at the next pool's water, or on the ground below the face
        const r9 = r3 + 0.05 + nk * 0.28 + 0.14 * smoothstep(0.1, 0.4, p.drop[k]);
        const [x9, z9] = at(r9);
        // the apron: below a lip over a drop the sinter runs on down the slope as a tongue with a lobed rim
        const aw = a * (lobes / 2) + ph + 0.5 * Math.sin(a * 2 + p.i);
        const lobe = Math.pow(Math.abs(Math.sin(aw)), 0.5);
        const apron = q ? 0 : (0.2 + 0.7 * smoothstep(0.1, 0.5, p.drop[k])) * smoothstep(0.08, 0.2, p.drop[k]) * (0.45 + 0.55 * lobe) * (1 - nk * 0.5);
        const foot = q && r9 > p.rOther[k] - 0.02 ? q.y - 0.08 : H(x9, z9) + (apron > 0.02 ? 0.025 : -0.07);
        const tall = smoothstep(0.08, 0.3, y3 - foot);
        if (y3 - foot > 0.16 && !q) {
          const [ox, oz] = at(r3 + 0.02);
          p.outer[k] = { x: ox, y: y3, z: oz, drop: y3 - foot, nx: ca, nz: sa, notch: nk };
        }
        // the terrace: on a face over a drop a ledge half way down (a little scalloped itself), none on a low lip
        const ledge = tall * (1 - nk) * (0.1 + 0.06 * hash2(k >> 2, p.i, 661));
        const ym = lerp(y3, foot, 0.45 + 0.1 * vnoise(a * 5 + 3, p.i, 663));
        const r5 = r3 + 0.025 * tall, r7 = r5 + ledge;
        const lt = (hash2(k, p.i + 3, 647) - 0.5) * 0.08;
        const st = streak * tall;
        const snowEdge = snowK * (1 - nk) * (1 - 0.6 * tall);
        V(rin - 0.03, p.y - 0.06, 0, 0.2, 0.3, 0.5, -0.08);
        V(rin, lerp(p.y + 0.028 + bump, p.y - 0.008, nk), 0, 0.45 * (1 - mat), 0.15 * nk, 0.55 * mat + 0.4, lt - 0.07);
        V(r2, top(r2, bump), snowEdge * 0.45, 1 - snowEdge * 0.45, nk * 0.6, 0.15 * mat, lt + 0.03);
        V(r3, y3, snowEdge, 1 - snowEdge * 0.9, nk * 0.4, 0, lt - 0.01);
        V(r3, y3, snowEdge * 0.3, 1, st * 0.7, 0.1, -0.04);
        V(r5, ym, 0, 1, st, 0.15, -0.06);
        V(r5, ym, 0, 1, st * 0.6, 0.2, 0.0);
        V(r7, ym - 0.01 * tall, 0.15 * snowK * tall, 1, st * 0.5, 0.25, -0.02);
        V(r7, ym - 0.01 * tall, 0, 1, st * 0.9, 0.1, -0.07);
        V(r9, foot, 0, 1 - 0.3 * tall, st * 0.8 + 0.1 * tall, 0.05, -0.1);
        // the apron: draped on the snow, cream with stain run down it in streaks and an ochre wash, its rim a hair
        // lighter (the little dam catches the light), snow dusted on it in patches towards the rim
        const r10 = r9 + apron * 0.55, r11 = r9 + apron, r12 = r11 + 0.05;
        const gy = (r) => { const [x, z] = at(r); return H(x, z); };
        const dust = smoothstep(0.45, 0.7, vnoise(ca * 6.5 + 4, sa * 6.5 + p.i, 669));
        V(r10, gy(r10) + (apron > 0.02 ? 0.03 : -0.07), dust * 0.5, 1, st * 0.7, 0.3 * mat, -0.04);
        V(r11, gy(r11) + (apron > 0.02 ? 0.055 : -0.07), dust * 0.8, 1, st * 0.3, 0.1, 0.05);
        V(r12, gy(r12) - 0.06, dust, 1, 0, 0, 0);
      }
      for (const v of prof) {
        const [x, z] = at(v.r);
        pos.push(x, v.y, z);
        col.push(0.5 + v.l, 0, 0);
        const sum = v.c + v.s + v.st + v.oc || 1;
        spl.push(v.c / sum, v.s / sum, v.st / sum, v.oc / sum);
      }
    }
    for (let k = 0; k < p.N; k++) {
      const k2 = (k + 1) % p.N;
      for (let j = 0; j < K - 1; j++) {
        if (SKIP.has(j)) continue;
        const a0 = base + k * K + j, b0 = base + k2 * K + j, a1 = a0 + 1, b1 = b0 + 1;
        idx.push(a0, b0, a1, b0, b1, a1);
        tris += 2;
      }
    }
  }
  // ---- the stream's wet banks (look round 1): a narrow, patchy band of dark wet ground along both edges, where
  // the water seeps and the snow has melted back; draped on the bank, tucked under the snow at its outer edge ----
  const S = plan.stream;
  if (S && S.st.length > 2) {
    for (const sg of [-1, 1]) {
      const base = pos.length / 3;
      let rows = 0;
      for (let i = 0; i < S.st.length; i += 2) {
        const q = S.st[i];
        const nx = -q.dz * sg, nz = q.dx * sg;
        const hw = sg < 0 ? q.hwL : q.hwR;
        // patchy: wider and narrower, gone in places (and none in the first metre, where the pool's sinter is)
        const wv = vnoise(q.s * 1.1 + (sg < 0 ? 3 : 9), sg, 671);
        // (look round 2: rarer and narrower, so the banks are no ruled dark edge)
        const bw = 0.09 * smoothstep(0.62, 0.86, wv) * smoothstep(0.8, 1.6, q.s);
        const off = bw > 0.01 ? 0.012 : -0.06;
        for (const [o, dy, c, si, st, oc, l] of [
          [hw - 0.01, off, 0, 1, 0.25, 0.15, -0.6],
          [hw + bw * 0.6, off + 0.008, 0, 1, 0.15, 0.2, -0.52],
          [hw + bw, off, 0.5, 0.6, 0, 0.1, -0.3],
          [hw + bw + 0.05, -0.06, 1, 0, 0, 0, 0],
        ]) {
          const x = q.x + nx * o, z = q.z + nz * o;
          pos.push(x, Math.max(H(x, z) + dy, o < hw ? q.level + 0.012 : -1e9), z);
          col.push(0.5 + l, 0, 0);
          const sum = c + si + st + oc || 1;
          spl.push(c / sum, si / sum, st / sum, oc / sum);
        }
        rows++;
      }
      for (let r = 0; r < rows - 1; r++) {
        for (let j = 0; j < 3; j++) {
          const a0 = base + r * 4 + j, b0 = a0 + 4;
          // (wound so the face looks up on either side)
          if (sg > 0) idx.push(a0, a0 + 1, b0, a0 + 1, b0 + 1, b0);
          else idx.push(a0, b0, a0 + 1, a0 + 1, b0, b0 + 1);
          tris += 2;
        }
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aSplat', new THREE.Float32BufferAttribute(spl, 4));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  const mat = makeVaryingMaterial({
    splat: ['mwater.crust', 'mwater.sinter', 'mwater.stain', 'mwater.ochre'],
    splatDither: 0.25,
    splatRag: 0.6,
    splatRagScale: 11,
    grain: 0.4,
    mottle: 0.55,
    mottleScale: 2.6,
    ditherW: 0.5,
    ditherNoise: 0.5,
    speckle: 0.5,
    outline: 0.3,
    sunK: 0.55,
    skyK: 0.3,
    lift: 0.04,
    lampK: 1.0,
    snow: 0,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = 'water:crust';
  mesh.layers.enable(LAYER_SHADOW);
  return { mesh, tris };
}

// ---------------------------------------------------------------------------------------------
// the surface shader

const VERT = /* glsl */ `
in vec4 aW;
in vec4 aF;
out vec3 vWorld;
out vec4 vW;
out vec4 vF;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vW = aW;
  vF = aF;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAG = /* glsl */ `
precision highp float;
precision highp int;
layout(location = 0) out vec4 oColor;
layout(location = 1) out vec4 oNormal;
${SHARED_UNIFORMS}
uniform float uRampSpring;
uniform float uRampMilk;
uniform float uRampNight;
uniform float uRampCrust;
uniform vec4 uRip[${MAX_RIPS}];
uniform int uRipCount;
uniform vec4 uVents[${MAX_VENTS}];
uniform int uVentCount;
uniform float uNightK;
uniform float uWeatherShift;
uniform float uSlush;
uniform float uFlakes;
uniform float uGlowK;
uniform vec4 uMtAur;   // the aurora (the sky module's, shared): x strength, y time, w its light on the ground
uniform vec3 uMtAurA;  // its green
uniform vec3 uMtAurB;  // its violet
in vec3 vWorld;
in vec4 vW;
in vec4 vF;
${SHADER_COMMON}

void main() {
  if (uPass > 0.5) discard;
  ivec2 pix = ivec2(gl_FragCoord.xy) + ivec2(uPixOrigin);
  float bay = bayer4(pix);
  vec2 P = vWorld.xz;
  float t = uTime;
  vec3 N = vec3(0.0, 1.0, 0.0);
  float apx = 1.0 / max(uPPU, 1.0);
  float shore = vW.x;
  float flowK = step(0.5, vW.y);
  float heat = vW.w;
  float night = uNightK;
  float season = seasonAt(P);

  // ---- light: soft cast shadows, cloud shadows, lamps ----
  float lit = smoothstep(0.1, 0.9, shadowAt(vWorld, N, N));
  float cmask = smoothstep(0.52, 0.62, iFbm(P * uCloudScale + uCloudOffset)) * step(0.3, uCloudShadow);
  float shade = (1.0 - lit * (1.0 - cmask)) * step(0.02, uSunAmt);
  float sun = max(uSunDir.y, 0.0) * (1.0 - shade) * uSunAmt;
  vec3 lampC;
  float lampQ = lampsAt(vWorld, N, pix, lampC, 1.0, 1.0);

  // ---- tone: open water at x.75 (the base tone with a 25 % lattice of darker dots), shade a tone down, a soft darker
  // checker band at the waterline, grey weathers a whole tone or two down ----
  float shoreK = 1.0 - smoothstep(1.5 * apx, 3.5 * apx, shore);
  float sweep = 0.02 + 0.96 * iNoise2(P * 0.09 + 5.3);
  // (look round 1) depth: a shelf of milky shallows round the rim (wider in places: a sinter terrace under the
  // water), its edge a 1 px darker drop-off line, then the water deepens in steps to a teal-blue middle (the
  // hottest pool the deepest and clearest, the low one milkier). The ramp runs from deep teal-blue to milky turquoise
  float shelfW = (0.16 + 0.62 * smoothstep(0.3, 0.8, iNoise2(P * 0.62 + vec2(heat * 7.3, 1.7)))) * (1.0 - flowK);
  float dz = shore - shelfW;
  float onShelf = step(dz, 0.0) * (1.0 - flowK);
  float dd = clamp(dz / (0.55 + 0.45 * heat), 0.0, 1.0);
  float depthT = onShelf > 0.5 ? 6.25 : 4.75 - (1.3 + 1.2 * heat) * dd;
  float dropLine = (1.0 - onShelf) * (1.0 - flowK) * (1.0 - step(1.6 * apx, dz));
  // (the stream's open water is dark in the cold, a narrow channel between its shelf ice; the trickles between the
  // pools stay the pools' milky turquoise)
  float streamK = flowK * step(0.5, vF.w);
  float flowT = mix(5.25, 2.25 + 0.75 * smoothstep(0.9, 1.4, vF.z), streamK * uSlush);
  float tv = (flowK > 0.5 ? flowT : depthT) - shade * (1.0 - night) - shoreK * 0.5 * (1.0 - streamK) - dropLine - floor(uWeatherShift + sweep);
  tv = clamp(tv, 0.0, 7.0);
  float base = floor(tv);
  float fq = floor(fract(tv) * 4.0 + 0.5) / 4.0;
  float tone = min(base + step(bay, fq - 0.01), 7.0);
  float hiTone = min(base + step(0.01, fq), 7.0);
  bool dotPix = tone < hiTone - 0.5;

  // ---- the milk: slow soft patches of the paler mineral cloud turning in the water (about 1-2 m), a narrow dithered
  // seam at their edge; in their cores the dots catch it too ----
  vec2 sw = vec2(sin(t * 0.05 + P.y * 0.6), cos(t * 0.043 + P.x * 0.6)) * 0.35;
  float milkN = iNoise(vec3((P + sw) * 1.2 + vec2(t * 0.025, -t * 0.018), t * 0.04)) * 0.5 + iNoise(vec3((P - sw) * 3.1 - vec2(t * 0.05, t * 0.03), t * 0.07 + 3.0)) * 0.5;
  float milkQ = milkN + (bayer4(pix + ivec2(2, 1)) - 0.5) * 0.05;
  // (the milk drifts over the shelves and the slope; the deep middle of the hot top pool stays clear)
  float milkT = 0.5 + 0.2 * heat + 0.16 * dd;
  bool milk = milkQ > milkT && streamK < 0.5;
  bool milkCore = milkQ > milkT + 0.08;

  // ---- light marks (a tone up): ripple rings, bubble rings over the vents, the trickles' landing rings, the flow's
  // dashes on the stream, melting flakes ----
  float mark = 0.0;
  float churn = 0.0;
  // ripples: two slow 1 px rings each (things sitting, stepping or dropping in), fading out in dithered steps
  for (int i = 0; i < ${MAX_RIPS}; i++) {
    if (i >= uRipCount) break;
    vec4 rp = uRip[i];
    float age = t - rp.z;
    if (age < 0.0 || age > 5.0) continue;
    float d = length(P - rp.xy);
    float fw = max(fwidth(d), 1e-4);
    float fade = (1.0 - age / 5.0) * rp.w;
    for (int j = 0; j < 2; j++) {
      float rr = 0.12 + (age - float(j) * 0.9) * 0.3;
      if (rr < 0.08) continue;
      float wob = (iNoise2(vec2(atan(P.y - rp.y, P.x - rp.x) * 2.0, rp.x)) - 0.5) * 0.05;
      mark = max(mark, step(abs(d - rr - wob), 0.6 * fw + 0.002) * step(bay, fade * 1.3 - float(j) * 0.25));
    }
  }
  // vents: bubbles welling up (1 px rings that open and pop), and a slow pale boil at the core; landing rings under
  // the trickles
  for (int i = 0; i < ${MAX_VENTS}; i++) {
    if (i >= uVentCount) break;
    vec4 v = uVents[i];
    vec2 dv = P - v.xy;
    float dd = length(dv);
    if (dd > v.z * 2.6) continue;
    if (v.w < 0.5) {
      vec2 g = P * 4.5 + v.xy * 3.7;
      vec2 cell = floor(g);
      vec2 loc = fract(g) - 0.5;
      float hsh = iHash(cell + v.xy);
      float per = 1.4 + hsh * 2.2;
      float ph = fract(t / per + hsh * 7.0);
      vec2 c = (vec2(iHash(cell + 3.1), iHash(cell + 5.7)) - 0.5) * 0.5;
      float rr = length(loc - c) / 4.5;
      float rad = 0.012 + ph * 0.05;
      float on = step(hsh, 0.28 * (1.0 - smoothstep(v.z * 0.4, v.z * 1.1, dd)));
      mark = max(mark, on * step(ph, 0.7) * step(abs(rr - rad), 0.55 * fwidth(rr) + 0.0015));
      // the boil: a few pale pixels turning over right above the vent
      churn = max(churn, (1.0 - smoothstep(v.z * 0.12, v.z * 0.3, dd)) * step(0.62, iNoise(vec3(P * 7.0, t * 0.7))) * step(bay, 0.5));
    } else {
      float fw = max(fwidth(dd), 1e-4);
      float rg = abs(fract(dd * 3.0 - t * 0.55) - 0.5) / 3.0;
      mark = max(mark, step(rg, 0.5 * fw + 0.002) * step(0.2, dd) * (1.0 - smoothstep(v.z * 0.6, v.z, dd)) * step(0.45, iNoise2(P * 3.0 + t * 0.2)));
      churn = max(churn, (1.0 - smoothstep(0.06, 0.2, dd)) * step(0.4, iNoise(vec3(P * 9.0, t * 1.4))));
    }
  }
  // the stream and the trickles: short light dashes on flow lanes, moving downstream
  if (flowK > 0.5) {
    float s = vF.x, d = vF.y, speed = vF.z;
    float wd = max(fwidth(d), 1e-4);
    float spacing = 0.13;
    float lane = floor(d / spacing);
    float lcd = abs(d - (lane + 0.5) * spacing);
    float lh = iHash(vec2(lane, 13.1));
    float u = s - t * speed * (0.8 + 0.4 * lh);
    float dashLen = mix(0.1, 0.3, iHash(vec2(lane, 3.7))) * (1.0 + speed * 0.5);
    float period = dashLen + mix(0.35, 1.1, iHash(vec2(lane, 9.2)));
    float c2 = floor(u / period);
    float inDash = step(fract(u / period) * period, dashLen) * step(0.42, iHash(vec2(lane, c2)));
    mark = max(mark, step(lcd, 0.55 * wd) * inDash);
    // white water where it drops fast
    churn = max(churn, smoothstep(0.9, 1.5, speed) * step(0.62, iNoise(vec3(s * 2.0 - t * speed * 2.0, d * 9.0, t * 0.5))));
  }
  // snowflakes landing and melting: single pale pixels, gone in a blink
  if (uFlakes > 0.01) {
    float fl = iHash(vec2(pix) * 0.37 + floor(t * 5.0) * 1.31);
    mark = max(mark, step(1.0 - uFlakes * 0.006, fl));
  }

  // ---- slush and ice crust floating at the waterline where the pools meet the snow (winter): a ragged band of
  // crust pixels, solid at the edge and thinning into dots, with a few loose flecks further out ----
  float slush = 0.0;
  float shelfEdge = 0.0;
  // the stream's open channel (look round 1): it winds down the middle of the ribbon, wider near the pool where the
  // water is warmest and where it drops fast; off it is shelf ice (worked out here, where every pixel runs it, so
  // fwidth is defined)
  float hwHere = shore + abs(vF.y);
  // (bridged over by the ice here and there, so it is a broken dark line, never a ruled one)
  // (look round 2: closed over by the ice for about a third of its length, in runs, so the dark thread comes and goes)
  float cw = 0.035 + 0.075 * smoothstep(0.25, 0.7, iNoise2(vec2(vF.x * 1.1, 7.1))) - 0.12 * smoothstep(0.52, 0.66, iNoise2(vec2(vF.x * 0.8, 4.4)))
    + 0.06 * smoothstep(0.9, 1.4, vF.z) + 0.16 * (1.0 - smoothstep(0.6, 2.6, vF.x));
  // (look round 2: longer, wider bends, so it meanders inside its straight bed)
  float wander = (iNoise2(vec2(vF.x * 0.38, 2.3)) - 0.5) * 1.15 + (iNoise2(vec2(vF.x * 1.6, 5.1)) - 0.5) * 0.25;
  float cx = clamp(wander, -max(hwHere - cw - 0.05, 0.0), max(hwHere - cw - 0.05, 0.0));
  float chan = abs(vF.y - cx) - cw;
  float chanW = max(fwidth(chan), 1e-4);
  // (look round 2, R2-W3) the stream in the cold is no ruled gutter: snow has drifted in over its shelf ice from each
  // bank, a ragged edge of uneven width, wider on the side away from the open thread, so the visible stream wanders
  // with it (a meander inside the straight bed); and in two or three places the drift closes right over it (snow
  // bridges). Where the drift lies, the water is not drawn and the snow of the bed shows. Not in its first metres out of
  // the pool (warm, open) nor in a mild season
  if (streamK > 0.5 && uSlush > 0.01) {
    float s = vF.x;
    float sideS = vF.y < 0.0 ? -1.0 : 1.0;
    float away = max(0.0, -sideS * wander);
    float eat = hwHere * (0.05 + 0.55 * smoothstep(0.25, 0.85, iNoise2(vec2(s * 1.15, sideS * 3.7 + 1.0)))) + away * 0.75
      + (iNoise2(vec2(s * 7.0, sideS * 5.1 + 2.0)) - 0.5) * 0.07;
    float on = uSlush * smoothstep(1.3, 2.6, s);
    if (abs(vF.y) > hwHere - max(eat, 0.0) * on) discard;
    float brg = iNoise2(vec2(s * 0.45, 9.7)) + (iNoise2(vec2(s * 6.0, vF.y * 9.0)) - 0.5) * 0.08;
    if (on > 0.5 && brg > 0.72 && s > 3.0) discard;
  }
  if (uSlush > 0.01) {
    if (flowK < 0.5) {
      // (look round 1: the water is hot, so no solid band of slush round it, only a few loose flecks drifting by the
      // rim, where snow blown in has not melted yet)
      float band = 0.03 * uSlush;
      vec2 g = floor(P * 9.0);
      float fleck = step(0.965, iHash(g + floor(t * 0.05 + iHash(g) * 3.0))) * (1.0 - smoothstep(band, band + 0.25, shore)) * step(band, shore);
      slush = fleck * uSlush;
    } else {
      if (vF.w > 0.5) {
        // the stream: shelf ice grown out from both banks over most of its width (grey-white, fewer in a mild
        // season), so the open water is a narrow dark channel winding down it; a darker wet pixel along the ice's
        // edge
        float off = chan - (1.0 - uSlush) * 0.4;
        slush = step(0.0, off);
        shelfEdge = step(off, 0.0) * step(-1.2 * chanW, off);
      } else {
        // the trickles between the pools: a little shelf ice at their edges only
        float side = vF.y < 0.0 ? 1.7 : 5.3;
        float band = (0.02 + 0.06 * iNoise2(vec2(vF.x * 4.0, side + 2.0))) * uSlush;
        slush = step(shore, band);
      }
    }
  }

  // ---- colour (day) ----
  vec3 col = milk ? pal(uRampMilk, tone, season) : pal(uRampSpring, tone, season);
  if (dotPix && milkCore) col = pal(uRampMilk, hiTone - 1.0, season);
  float markT = min(hiTone + 1.0, 7.0);
  if (churn > 0.5) col = pal(uRampMilk, markT, season);
  if (mark > 0.5) col = pal(uRampMilk, markT, season);
  if (slush > 0.5) {
    // (the stream's ice: grey-white, a tone under the snow, with darker streaks of wet ice along it)
    float streaks = streamK * (step(0.62, iNoise2(vec2(vF.x * 2.2, vF.y * 14.0))) + 0.6 * (1.0 - step(0.08, hwHere - abs(vF.y))));
    float st = clamp(4.0 + sun * 1.2 - shade * 1.6 + (bay - 0.5) * 0.8 + (iNoise2(P * 3.0) - 0.5) * 0.9 * flowK - 0.6 * streamK - streaks, 0.0, 6.0);
    col = pal(uRampCrust, floor(st), season);
  }
  if (shelfEdge > 0.5) col = pal(uRampSpring, max(tone - 1.5, 0.0), season) * 0.85;

  // ---- light colour ----
  float litMask = step(0.15, sun / max(uSunAmt, 1e-3)) * step(0.02, uSunAmt);
  vec3 tint = mix(uShadeTint, uSunTint, litMask);
  vec3 lampK = lampC * lampQ;
  col *= tint + lampK * 0.9;
  // grey weathers grey the water with the land (it keeps a little of its turquoise: it is warm, it does not freeze)
  col = mix(col, vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), uWeatherGrey * 0.4);
  // (the stream's open water greyer than the pools': it has cooled, it carries no milk)
  if (streamK > 0.5 && slush < 0.5) col = mix(col, vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), 0.35);

  // ---- night: the warm water glows faintly (a deep teal a little lighter than the moonlit snow round it), its
  // rings and boils a step up, the milk a step down, a lantern lifts a warm pool of rings ----
  float glowA = 0.0;
  if (night > 0.001) {
    float nt = 3.0 - (dotPix ? 1.0 : 0.0) * step(bay, 0.5) + (milkCore ? 1.0 : 0.0) * step(0.5, bay) - shoreK * step(bay, 0.5);
    // (the deep middle a step darker, the shelves a half step paler, as by day)
    nt += (1.0 - flowK) * (onShelf * 0.5 * step(bayer4(pix + 2), 0.5) - step(0.55, dd));
    nt += heat * 0.75 * step(bayer4(pix + 1), 0.5);
    if (mark > 0.5 || churn > 0.5) nt += 1.5;
    nt = clamp(nt + floor(lampQ * 1.6 + bayer4(pix + 3) * 0.5), 0.0, 6.0);
    vec3 nc = pal(uRampNight, nt, season) * (mix(tint, vec3(0.9), 0.5) + lampK * 2.4);
    if (slush > 0.5) nc = pal(uRampCrust, 1.0 + step(bay, 0.5), season) * (tint + lampK * 1.6);
    col = mix(col, nc, night);
    glowA = uGlowK * night * heat * (slush > 0.5 ? 0.0 : 1.0);
  }

  // ---- (look round 2, R2-W2) the aurora mirrored on the open water while it is well open: soft bands of green light
  // (violet in places) lying across the pools as the curtains' hems do overhead, drifting slowly and rippling, their
  // rays flickering along them; broken by the rings and the boils, dimmer in the milk; two flat steps with a dithered
  // seam, added over the turquoise (none on the stream's shelf ice) ----
  float aK = uMtAur.w * smoothstep(0.22, 0.4, uMtAur.x);
  if (aK > 0.01 && slush < 0.5) {
    float at = uMtAur.y;
    float wob = 0.55 * sin(P.x * 1.3 + at * 0.35) + 0.3 * sin(P.x * 3.1 - at * 0.6) + 0.6 * (iNoise2(P * 0.9 + at * 0.05) - 0.5);
    float hem = P.y * 1.05 + P.x * 0.3 + wob - at * 0.2;
    float bnd = 0.5 + 0.5 * sin(hem * 3.1416);
    float ray = 0.55 + 0.45 * iNoise2(vec2(P.x * 4.0 + at * 0.45, at * 0.08 + P.y * 0.6));
    float e = smoothstep(0.55, 1.0, bnd) * ray * (mark > 0.5 || churn > 0.5 ? 0.35 : 1.0) * (milk ? 0.7 : 1.0) * (streamK > 0.5 ? 0.6 : 1.0);
    float lvA = floor(e * aK * 2.0 + bayer4(pix + ivec2(1, 3)) * 0.85) * 0.5;
    vec3 ac = mix(uMtAurA, uMtAurB, smoothstep(0.45, 0.72, iNoise2(P * 0.3 + vec2(at * 0.015, 3.3))));
    col += ac * lvA * 0.26;
  }

  vec3 vn = normalize((viewMatrix * vec4(N, 0.0)).xyz);
  oColor = vec4(col, glowA);
  // outline weight -1: the water flag (no outline, no height mist, little fog)
  oNormal = vec4(vn * 0.5 + 0.5, -1.0);
}
`;

export function makeSurfaceMaterial() {
  const own = {
    uRampSpring: { value: ramp('mwater.spring') },
    uRampMilk: { value: ramp('mwater.milk') },
    uRampNight: { value: ramp('mwater.night') },
    uRampCrust: { value: ramp('mwater.crust') },
    uRip: { value: Array.from({ length: MAX_RIPS }, () => new THREE.Vector4(0, 0, -99, 0)) },
    uRipCount: { value: 0 },
    uVents: { value: Array.from({ length: MAX_VENTS }, () => new THREE.Vector4()) },
    uVentCount: { value: 0 },
    uNightK: { value: 0 },
    uWeatherShift: { value: 0 },
    uSlush: { value: 1 },
    uFlakes: { value: 0 },
    uGlowK: { value: 0.0 },
    // (look round 2) the aurora, shared by reference with the mountain composite (the sky module writes them); zero off
    // the mountain
    uMtAur: MOUNTAIN_U.uMtAur,
    uMtAurA: MOUNTAIN_U.uMtAurA,
    uMtAurB: MOUNTAIN_U.uMtAurB,
  };
  const m = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: { ...U, ...own },
    side: THREE.DoubleSide,
  });
  m.name = 'water:springs';
  return m;
}
