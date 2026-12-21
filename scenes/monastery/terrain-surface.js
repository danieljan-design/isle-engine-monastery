import * as THREE from 'three';
import { LAYER_SHADOW } from '../../engine/core.js';
import { fbm, vnoise, hash2, smoothstep, clamp } from '../../engine/noise.js';
import * as L from './layout.js';
import { caveDark } from './terrain-cave.js';

// The peak's top surface: the plan's height grid as a mesh (0.5 m), split into tiles so the camera only draws what it
// sees, with eight ground layers painted per vertex: deep snow, wind crust (ripples, the lee of drifts), packed snow
// (paths), stone (the courtyard, landings, pads), granite (cliffs), scree, ice and the wind-scoured pasture. Rock
// gets strata and facets in its normals; the snow gets wind ripples in its normals (a soft wave across the wind).

export const LAYERS = ['snow', 'crust', 'packed', 'stone', 'rock', 'scree', 'ice', 'scoured'];
export const GROUND_RAMPS = LAYERS.map((k) => `mterrain.${k}`);

// the prevailing wind comes from the north-west (down the peak); ripples run across it
export const WIND = { x: 0.62, z: 0.78 };

/** project a point radially onto the rim (same parametrisation as layout.rimPoint) */
export function toRim(x, z) {
  return L.rimPoint(Math.atan2(z - L.CENTRE.z, x - L.CENTRE.x));
}

/**
 * The Frozen Fall's runnel along the plan's line (L.FALL.runnel), at arc length s from its top (look round 2, R2-T4):
 * m the meander (metres across the line, + to its left looking down the flow), w the ice's half width, bridge 0..1
 * where a snow bridge crosses it (three: RUNNEL.bridges, [s0, s1] each). water-fall.js can read it (read only) to
 * lay its trickle along the same meander and break it under the bridges.
 */
export const RUNNEL = { bridges: [[2.6, 3.5], [6.1, 7.3], [9.2, 9.9]] };
export function runnelAt(s) {
  const m = 0.3 * Math.sin(s * 0.62 + 0.8) + 0.12 * Math.sin(s * 1.55 + 2.1);
  const w = 1.0 + 0.22 * Math.sin(s * 0.95 + 1.7) + 0.1 * Math.sin(s * 2.3);
  let bridge = 0;
  for (const [a, b] of RUNNEL.bridges) bridge = Math.max(bridge, smoothstep(a - 0.25, a + 0.15, s) * (1 - smoothstep(b - 0.15, b + 0.25, s)));
  return { m, w, bridge };
}

const inCourtyard = (x, z, m = 0) => L.rectDist(L.SITES.courtyard, x, z) < m;
const PADS = ['bathhouse', 'hermitHut', 'liftLower', 'liftUpper', 'pavilion'];

/**
 * Ground layer weights at (x, z): { snow, crust, packed, stone, rock, scree, ice, scoured } (sum 1).
 * Later layers paint over earlier ones.
 */
export function groundWeights(x, z, out = {}) {
  for (const k of LAYERS) out[k] = 0;
  const sl = L.slopeAt(x, z);
  const n1 = fbm(x * 0.21 + 3.1, z * 0.21 - 1.7, 3, 301); // ~5 m
  const n2 = fbm(x * 0.8 + 7.3, z * 0.8 + 2.9, 2, 307); // ~1 m
  const paint = (k, c) => {
    if (!(c > 0)) return;
    c = Math.min(1, c);
    for (const key of LAYERS) out[key] *= 1 - c;
    out[k] += c;
  };
  out.snow = 1;
  // wind crust: long streaks across the wind (the ripples' shaded troughs) and patches on exposed ground
  {
    const u = x * WIND.x + z * WIND.z, v = -x * WIND.z + z * WIND.x;
    const streak = vnoise(u * 0.35 + 3, v * 1.6, 311) * 0.6 + vnoise(u * 0.9, v * 3.1 + 7, 313) * 0.4;
    paint('crust', smoothstep(0.6, 0.72, streak + (n1 - 0.5) * 0.25) * 0.85);
  }
  // the pasture: wind-scoured, straw through the snow
  paint('scoured', smoothstep(0.25, 0.6, L.zones.pasture(x, z) + (n2 - 0.5) * 0.4));
  // scree under the cliffs (in patches, never a road along the cliff foot)
  paint('scree', smoothstep(0.45, 0.8, L.zones.scree(x, z) + (n2 - 0.5) * 0.3) * smoothstep(30, 36, sl) * 0.8);
  // snow plastered on the steep slopes reads a tone bluer (the crust), bare granite only on the cliffs; the
  // ledges between keep their snow
  paint('crust', smoothstep(30, 40, sl + (n2 - 0.5) * 6) * 0.8);
  paint('rock', smoothstep(45, 55, sl + (n1 - 0.5) * 14 + (n2 - 0.5) * 6));
  // ice: the tarn (the plan's zone) and the Frozen Fall's runnel (look round 2, R2-T4: it meanders a little either side
  // of the plan's straight line, its width comes and goes, and three snow bridges cross it: RUNNEL)
  {
    // (the tarn lies far from the runnel: the plan's zone there, the runnel's own shape near its line)
    const q = L.nearestOnPolyline(L.FALL.runnel, x, z);
    let ice;
    if (q.d < 2.4) {
      const across = (x - q.x) * -q.dz + (z - q.z) * q.dx;
      const r = runnelAt(q.s);
      ice = (1 - smoothstep(r.w - 0.35, r.w + 0.35, Math.abs(across - r.m))) * (1 - r.bridge);
    } else ice = L.zones.ice(x, z);
    paint('ice', smoothstep(0.3, 0.7, ice + (n2 - 0.5) * 0.15));
    // the bridges: drifted snow over the ice, a little crust on their lee
    if (q.d < 1.6) {
      const r = runnelAt(q.s);
      if (r.bridge > 0) paint('crust', r.bridge * 0.35 * (1 - smoothstep(0.6, 1.4, q.d)));
    }
  }
  // frost streaks along the runnel (look round 1, T7): long thin bands of rime and snow down the flow, so the ice reads
  // as a frozen trickle in a snowy gully rather than one smooth strip
  if (out.ice > 0.05) {
    const q = L.nearestOnPolyline(L.FALL.runnel, x, z);
    if (q.d < 2) {
      const across = (x - q.x) * -q.dz + (z - q.z) * q.dx;
      const st = vnoise(across * 1.6 + 3, q.s * 0.3, 331) * 0.7 + vnoise(across * 3.1, q.s * 0.6 + 4, 333) * 0.3;
      paint('crust', smoothstep(0.62, 0.74, st) * out.ice * 0.95);
    }
  }
  // the Yeti's cave (look round 1, T3): a floor of dark grit and walls of bare granite under the arch, so the pocket
  // sits three or four tones under the cliff and the pale yeti reads against it
  {
    const cd = caveDark(x, z);
    if (cd > 0.2) paint(sl > 35 ? 'rock' : 'scree', smoothstep(0.2, 0.55, cd));
  }
  // stone: the courtyard, the stair landings, the building pads (with snow blown into the joints by the walls)
  {
    let st = 0;
    if (inCourtyard(x, z, 0.4)) st = 1 - smoothstep(-0.6, 0.3, L.rectDist(L.SITES.courtyard, x, z));
    for (const k of PADS) st = Math.max(st, 1 - smoothstep(0.2, 0.9, L.rectDist(L.SITES[k], x, z) - 0.6 + (n2 - 0.5) * 0.5));
    if (st > 0) paint('stone', st);
  }
  // paths on top of everything: packed snow, or stone on a stair route's landings and approaches
  const p = L.pathAt(x, z);
  if (p.d < p.w + 1 && !p.onBridge) {
    const edge = (n2 - 0.5) * 0.36 + (vnoise(x * 2.3, z * 2.3, 317) - 0.5) * 0.18;
    const k = 1 - smoothstep(p.w * 0.55, p.w + 0.18, p.d + edge);
    if (p.kind === 'stair') paint('stone', k);
    else paint('packed', k);
  }
  return out;
}

/** the dominant ground kind at (x, z) */
export function groundKind(x, z) {
  const w = groundWeights(x, z);
  let best = 'snow';
  for (const k of LAYERS) if (w[k] > w[best]) best = k;
  return best;
}

// ---- normals: strata and facets on rock, wind ripples on snow ------------------------------------

function cellJitter(x, z, size, seed) {
  const gx = Math.floor(x / size), gz = Math.floor(z / size);
  let best = 1e9, bx = 0, bz = 0;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const cx = gx + i, cz = gz + j;
    const px = (cx + 0.15 + hash2(cx, cz, seed) * 0.7) * size;
    const pz = (cz + 0.15 + hash2(cx, cz, seed + 1) * 0.7) * size;
    const d = (x - px) ** 2 + (z - pz) ** 2;
    if (d < best) { best = d; bx = cx; bz = cz; }
  }
  return [hash2(bx, bz, seed + 2), hash2(bx, bz, seed + 3), hash2(bx, bz, seed + 4)];
}

const _n = new THREE.Vector3();
const _h = new THREE.Vector3();
const _t = new THREE.Vector3();
/** the plan's normal bent into strata and facets where there is rock, into wind ripples where there is open snow */
export function groundNormal(x, z, w, out = new THREE.Vector3()) {
  const n = L.normalAt(x, z, 0.5);
  out.set(n[0], n[1], n[2]);
  const rockW = clamp(w.rock * 1.3 + w.scree * 0.4);
  if (rockW > 0.02) {
    const h = L.height(x, z);
    const T = 1.4 + fbm(x * 0.03 + 5, z * 0.03, 2, 341) * 1.0;
    const ph = (h + fbm(x * 0.045, z * 0.045 + 3, 2, 343) * 4.5) / T;
    const f = ph - Math.floor(ph);
    _h.set(n[0], 0, n[2]);
    const hl = _h.length();
    if (hl > 1e-4) _h.multiplyScalar(1 / hl);
    const top = smoothstep(0.62, 0.8, f) * (1 - smoothstep(0.96, 1.0, f));
    _n.copy(out);
    if (top > 0) _n.lerp(_t.set(_h.x * 0.25, 1, _h.z * 0.25).normalize(), top * 0.35);
    else _n.lerp(_t.set(_h.x, 0.3, _h.z).normalize(), 0.25);
    const [a, b, c] = cellJitter(x, z, 2.6, 351);
    _n.x += (a - 0.5) * 0.36;
    _n.z += (b - 0.5) * 0.36;
    _n.y += (c - 0.5) * 0.14;
    _n.normalize();
    out.lerp(_n, rockW).normalize();
  }
  // wind ripples: a soft wave across the wind (about 1.6 m apart), on open snow that is not too steep
  const snowW = clamp(w.snow + w.crust * 0.8 + w.scoured * 0.5) * (1 - smoothstep(18, 32, L.slopeAt(x, z)));
  if (snowW > 0.02) {
    const u = x * WIND.x + z * WIND.z;
    const wob = (fbm(x * 0.11 + 2, z * 0.11 - 6, 2, 361) - 0.5) * 6;
    const ph = (u + wob) * (Math.PI * 2 / 1.6);
    // asymmetric dunes: a long gentle windward side and a short steep lee
    const s = Math.sin(ph) + 0.35 * Math.sin(ph * 2 + 0.8);
    const amp = 0.06 * snowW * smoothstep(0.35, 0.6, vnoise(x * 0.07 + 4, z * 0.07, 363) + 0.15);
    out.x += WIND.x * s * amp;
    out.z += WIND.z * s * amp;
    // hummocks (look round 1, T5): soft mounds 3 to 5 m across, their lee (downwind) sides steeper, so the open snow
    // models in whole tones with a shaded side to every mound (the fine ripples are terrain-snow.js's decal)
    const e = 0.4;
    const H = (px, pz) => fbm(px * 0.24 + 5, pz * 0.24 - 3, 2, 365) + 0.35 * vnoise(px * 0.6 - 2, pz * 0.6 + 9, 367);
    let gx = (H(x + e, z) - H(x - e, z)) / (2 * e), gz = (H(x, z + e) - H(x, z - e)) / (2 * e);
    const along = gx * WIND.x + gz * WIND.z;
    const k = along < 0 ? 1.7 : 0.75; // falling away downwind: the lee
    gx += WIND.x * along * (k - 1);
    gz += WIND.z * along * (k - 1);
    const hk = 1.5 * snowW * smoothstep(0.3, 0.55, vnoise(x * 0.05 - 3, z * 0.05 + 1, 369) + 0.2);
    out.x -= gx * hk;
    out.z -= gz * hk;
    out.normalize();
  }
  return out;
}

// ---- mesh -----------------------------------------------------------------------------------------

/**
 * The ground takes more of its light from the sky (skyK) and less from its flat lift (Homestead round D), so the
 * night ground sits darker while flat ground by day is unchanged; `comp` puts the sky light slopes lose back through
 * the vertex light channel.
 */
export const GROUND_SKY = { skyK: 0.8, lift: -0.44, comp: 0.5 * (0.8 - 0.2) };

export const GRID = { x0: L.BOUNDS.x0, z0: L.BOUNDS.z0, step: 0.5, nx: 0, nz: 0 };
GRID.nx = Math.round((L.BOUNDS.x1 - GRID.x0) / GRID.step) + 1;
GRID.nz = Math.round((L.BOUNDS.z1 - GRID.z0) / GRID.step) + 1;

/**
 * Build the top surface. Returns { group, heights, inside, meshHeight(x, z), tris }. `cut(x, z, h)` (look round 2,
 * the rope bridge's ends: terrain-bridge.js) lowers the drawn ground under the plan's by that much; where it bites the
 * ground is bare granite and its normals come from the cut surface itself.
 */
export function buildSurface(material, { tile = 64, aoAt = null, cut = null } = {}) {
  const { x0, z0, step, nx, nz } = GRID;
  const N = nx * nz;
  const pos = new Float32Array(N * 3);
  const nrm = new Float32Array(N * 3);
  const sp1 = new Float32Array(N * 4);
  const sp2 = new Float32Array(N * 4);
  const col = new Float32Array(N * 3);
  const inside = new Uint8Array(N);
  const hgt = new Float32Array(N);
  const w = {};
  const v = new THREE.Vector3();
  const need = new Uint8Array(N);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    if (L.edgeDist(x0 + i * step, z0 + j * step) > 0) inside[j * nx + i] = 1;
  }
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    if (!inside[j * nx + i]) continue;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      const ii = i + a, jj = j + b;
      if (ii >= 0 && jj >= 0 && ii < nx && jj < nz) need[jj * nx + ii] = 1;
    }
  }
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (!need[k]) continue;
      let x = x0 + i * step;
      let z = z0 + j * step;
      if (!inside[k]) [x, z] = toRim(x, z);
      const h0 = L.height(x, z);
      const c = cut && inside[k] ? cut(x, z, h0) : 0;
      const y = h0 - c;
      hgt[k] = y;
      pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z;
      groundWeights(x, z, w);
      if (c > 0.02) {
        // cut back: bare granite (the notch's floor and cheeks in front of a bridge abutment)
        const r = smoothstep(0.04, 0.3, c);
        for (const key of LAYERS) w[key] *= 1 - r;
        w.rock += r;
      }
      sp1[k * 4] = w.snow; sp1[k * 4 + 1] = w.crust; sp1[k * 4 + 2] = w.packed; sp1[k * 4 + 3] = w.stone;
      sp2[k * 4] = w.rock; sp2[k * 4 + 1] = w.scree; sp2[k * 4 + 2] = w.ice; sp2[k * 4 + 3] = w.scoured;
      groundNormal(x, z, w, v);
      if (cut && inside[k]) {
        // on and round a cut, the normal of the cut surface (the plan's would light the notch as the lip it was)
        const e = step;
        const H = (px, pz) => {
          const hh = L.height(px, pz);
          return hh - cut(px, pz, hh);
        };
        const near = c > 0.005 || cut(x + e, z) > 0.005 || cut(x - e, z) > 0.005 || cut(x, z + e) > 0.005 || cut(x, z - e) > 0.005;
        if (near) v.set(-(H(x + e, z) - H(x - e, z)) / (2 * e), 1, -(H(x, z + e) - H(x, z - e)) / (2 * e)).normalize();
      }
      nrm[k * 3] = v.x; nrm[k * 3 + 1] = v.y; nrm[k * 3 + 2] = v.z;
      // (the steep-face sky compensation is for plastered snow; bare rock gives back a third of it, look round 1, T1)
      col[k * 3] = 0.5 + (aoAt ? aoAt(x, z, y, w) : 0) + GROUND_SKY.comp * (1 - v.y) * (1 - 0.35 * clamp(w.rock * 1.3));
    }
  }

  const group = new THREE.Group();
  group.name = 'terrain:top';
  let tris = 0;
  for (let tj = 0; tj < nz - 1; tj += tile) {
    for (let ti = 0; ti < nx - 1; ti += tile) {
      const i1 = Math.min(nx - 1, ti + tile), j1 = Math.min(nz - 1, tj + tile);
      const tw = i1 - ti + 1, th = j1 - tj + 1;
      const idx = [];
      for (let j = tj; j < j1; j++) for (let i = ti; i < i1; i++) {
        const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
        if (!(inside[a] || inside[b] || inside[c] || inside[d])) continue;
        const la = (j - tj) * tw + (i - ti);
        idx.push(la, la + tw, la + 1, la + 1, la + tw, la + tw + 1);
      }
      if (!idx.length) continue;
      tris += idx.length / 3;
      const tp = new Float32Array(tw * th * 3), tn = new Float32Array(tw * th * 3);
      const t1 = new Float32Array(tw * th * 4), t2 = new Float32Array(tw * th * 4), tc = new Float32Array(tw * th * 3);
      for (let j = 0; j < th; j++) for (let i = 0; i < tw; i++) {
        const k = (tj + j) * nx + ti + i, l = j * tw + i;
        tp.set(pos.subarray(k * 3, k * 3 + 3), l * 3);
        tn.set(nrm.subarray(k * 3, k * 3 + 3), l * 3);
        t1.set(sp1.subarray(k * 4, k * 4 + 4), l * 4);
        t2.set(sp2.subarray(k * 4, k * 4 + 4), l * 4);
        tc.set(col.subarray(k * 3, k * 3 + 3), l * 3);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(tp, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(tn, 3));
      g.setAttribute('aSplat', new THREE.BufferAttribute(t1, 4));
      g.setAttribute('aSplat2', new THREE.BufferAttribute(t2, 4));
      g.setAttribute('color', new THREE.BufferAttribute(tc, 3));
      g.setIndex(idx);
      g.computeBoundingSphere();
      g.computeBoundingBox();
      const m = new THREE.Mesh(g, material);
      m.name = `terrain:top:${ti}:${tj}`;
      m.layers.enable(LAYER_SHADOW);
      group.add(m);
    }
  }

  /** exact height of the drawn surface (same triangles as the mesh); falls back to the plan near the rim */
  function meshHeight(x, z) {
    const fx = (x - x0) / step, fz = (z - z0) / step;
    const i = Math.floor(fx), j = Math.floor(fz);
    if (i < 0 || j < 0 || i >= nx - 1 || j >= nz - 1) return L.height(x, z);
    const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
    if (!(inside[a] && inside[b] && inside[c] && inside[d])) return L.height(x, z);
    const u = fx - i, t = fz - j;
    if (u + t <= 1) return hgt[a] + (hgt[b] - hgt[a]) * u + (hgt[c] - hgt[a]) * t;
    return hgt[d] + (hgt[c] - hgt[d]) * (1 - u) + (hgt[b] - hgt[d]) * (1 - t);
  }

  return { group, meshHeight, inside, heights: hgt, tris };
}
