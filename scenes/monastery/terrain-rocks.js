import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { instances } from '../../engine/geo.js';
import { Rng, vnoise, hash2, clamp, lerp, smoothstep } from '../../engine/noise.js';
import * as L from './layout.js';
import { WIND, groundWeights } from './terrain-surface.js';

// The peak's rocks and snow dressing: granite crags set into the cliffs and along the East Shoulder's crest, the
// ibex's boulder, boulders in clusters with snow caps and collars, small stones at the cliff feet and through the
// crust, wind drifts (in the lee of the big boulders and along the courtyard wall) and icicles under the cornice, the
// wall's ledges and the cliff lips. (The cave's arch is terrain-cave.js; the cliff strata are terrain-cliffs.js.)

const TAU = Math.PI * 2;

/**
 * A lumpy granite block (look round 1, T2): an icosphere pushed towards a rounded box, lumped at two scales, squashed,
 * its strata stepped (terrace), tapered, its foot cut flat at `bottom`; y 0 is the snow line. Normals are part smooth,
 * part faceted (`facet`), so many small facets shade softly instead of a few big gem faces in one tone each.
 * Vertex colour: x the light (a small per-facet jitter, a dark contact band just above the snow line, darker under
 * it), y lichen in small spots round single vertices on the sides (two to four art pixels at play zoom, never a whole
 * facet). Returns { geo, cap, top }: the snow cap shell (rounded, thicker on the flat top, with a lip that hangs over
 * the edge) when asked, and the highest y near the middle.
 */
function rockGeo(seed, { detail = 2, q = 2.4, lump = 0.26, lumpF = 2.2, terrace = 0.2, steps = 3, taper = 0.08, squash = 0.8, bottom = -0.5, facet = 0.45, lichen = 0, faceLight = 0.06, cap = false, contact = true } = {}) {
  const ico = new THREE.IcosahedronGeometry(1, detail);
  ico.deleteAttribute('normal');
  ico.deleteAttribute('uv');
  const base = mergeVertices(ico);
  const p = base.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    const r = Math.pow(Math.abs(v.x) ** q + Math.abs(v.y) ** q + Math.abs(v.z) ** q, -1 / q);
    const k = 1 + (vnoise(v.x * lumpF + seed * 3.1, v.z * lumpF + v.y * 1.6 + seed, 7) - 0.5) * 2 * lump + (vnoise(v.x * 5.1 + seed, v.y * 5.3 - v.z * 4.7, 9) - 0.5) * 0.09;
    v.multiplyScalar(r * k);
    v.y *= squash;
    if (terrace > 0) v.y = lerp(v.y, Math.round(v.y * steps) / steps, terrace);
    const tp = 1 - taper * v.y;
    v.x *= tp;
    v.z *= tp;
    if (v.y < bottom) v.y = bottom;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  base.computeVertexNormals();
  const sm = base.attributes.normal;
  const idx = base.index.array;
  // per vertex: lichen spots, the contact band
  const lich = new Float32Array(p.count), lt = new Float32Array(p.count);
  let top = -1;
  for (let i = 0; i < p.count; i++) {
    const ny = sm.getY(i), y = p.getY(i);
    if (lichen > 0 && ny > -0.25 && ny < 0.72 && y > 0.06 && hash2(i, seed, 93) < lichen) lich[i] = 0.95;
    if (contact) lt[i] = -0.1 * (1 - smoothstep(0.0, 0.24, y)) - (y < 0 ? 0.05 : 0);
    if (Math.hypot(p.getX(i), p.getZ(i)) < 0.45) top = Math.max(top, y);
  }
  const geo = base.toNonIndexed();
  const sn = geo.attributes.normal.array.slice();
  geo.computeVertexNormals();
  const fn = geo.attributes.normal.array;
  for (let i = 0; i < fn.length; i += 3) {
    const x = fn[i] * facet + sn[i] * (1 - facet), y = fn[i + 1] * facet + sn[i + 1] * (1 - facet), z = fn[i + 2] * facet + sn[i + 2] * (1 - facet);
    const l = Math.hypot(x, y, z) || 1;
    fn[i] = x / l; fn[i + 1] = y / l; fn[i + 2] = z / l;
  }
  const col = new Float32Array(fn.length);
  for (let c = 0; c < idx.length; c++) {
    const i = idx[c];
    col[c * 3] = 0.5 + lt[i] + (hash2(Math.floor(c / 3), seed, 77) - 0.5) * faceLight;
    col[c * 3 + 1] = lich[i];
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));

  let capGeo = null;
  if (cap) {
    // the cap: every face turned up over about 65 degrees, lifted off the rock along the smooth normal (thicker on the
    // flat top), its free edges rolled over and down into a lip
    const map = new Map();
    const cp = [], cc = [], ci = [];
    const cv = (i, out = 0) => {
      const key = i * 2 + out;
      if (map.has(key)) return map.get(key);
      const ny = Math.max(0, sm.getY(i));
      const nx = sm.getX(i), nz = sm.getZ(i);
      const t = out ? 0.085 : 0.045 + 0.1 * ny * ny;
      const dy = out ? -0.075 : 0.03 * ny;
      cp.push(p.getX(i) + nx * t, p.getY(i) + sm.getY(i) * t + dy, p.getZ(i) + nz * t);
      cc.push(out ? 0.45 : 0.5 + 0.03 * ny, 0, 0);
      map.set(key, cp.length / 3 - 1);
      return cp.length / 3 - 1;
    };
    const edges = new Map();
    for (let f = 0; f < idx.length; f += 3) {
      const a = idx[f], b = idx[f + 1], c = idx[f + 2];
      const ny = (sm.getY(a) + sm.getY(b) + sm.getY(c)) / 3;
      if (ny < 0.42 || Math.min(p.getY(a), p.getY(b), p.getY(c)) < 0.02) continue;
      ci.push(cv(a), cv(b), cv(c));
      for (const [u, w] of [[a, b], [b, c], [c, a]]) {
        const k = u < w ? `${u}_${w}` : `${w}_${u}`;
        const e = edges.get(k);
        if (e) e.n++;
        else edges.set(k, { u, w, n: 1 });
      }
    }
    for (const e of edges.values()) {
      if (e.n !== 1) continue;
      // the face lies to the left of u -> w: the lip hangs off the other side
      const A = cv(e.u), B = cv(e.w), A2 = cv(e.u, 1), B2 = cv(e.w, 1);
      ci.push(A, A2, B, B, A2, B2);
    }
    capGeo = new THREE.BufferGeometry();
    capGeo.setAttribute('position', new THREE.Float32BufferAttribute(cp, 3));
    capGeo.setAttribute('color', new THREE.Float32BufferAttribute(cc, 3));
    capGeo.setIndex(ci);
    capGeo.computeVertexNormals();
  }
  return { geo, cap: capGeo, top };
}

/**
 * The snow collar round a boulder's foot (look round 1, T2): a ring mound on the snow line (local y 0), from inside
 * the rock's footprint (radius about 1) out to about 1.5, highest just outside the rock, drawn out into a tail to
 * leeward (local +z), its inner edge a tone darker (the contact shade). Instances tilt it to the slope.
 */
function collarGeo() {
  const R = [0.74, 0.9, 1.0, 1.12, 1.28, 1.48];
  const H = [0.08, 0.13, 0.13, 0.08, 0.03, -0.04];
  const LT = [0.37, 0.42, 0.5, 0.52, 0.5, 0.5];
  const N = 22;
  const pos = [], col = [], ind = [];
  for (let a = 0; a < N; a++) {
    const ang = (a / N) * TAU;
    const cx = Math.cos(ang), sz = Math.sin(ang);
    const wob = 1 + (vnoise(cx * 1.6 + 3, sz * 1.6, 661) - 0.5) * 0.24;
    for (let k = 0; k < R.length; k++) {
      // the lee tail: the outer rings reach much further downwind
      const tail = 1 + (k >= 2 ? Math.pow(Math.max(0, sz), 2) * (0.5 + k * 0.25) : 0);
      const r = R[k] * (k >= 2 ? wob : 1) * tail;
      pos.push(cx * r, H[k] * (k >= 2 ? 1 + Math.max(0, sz) * 0.3 : 1), sz * r);
      col.push(LT[k], 0, 0);
    }
  }
  const K = R.length;
  for (let a = 0; a < N; a++) {
    const b = (a + 1) % N;
    for (let k = 0; k < K - 1; k++) {
      const i0 = a * K + k, i1 = b * K + k, i2 = a * K + k + 1, i3 = b * K + k + 1;
      ind.push(i0, i2, i1, i1, i2, i3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(ind);
  g.computeVertexNormals();
  // face up
  let up = 0;
  for (let i = 0; i < g.attributes.normal.count; i++) up += g.attributes.normal.getY(i);
  if (up < 0) {
    for (let t = 0; t < ind.length; t += 3) { const k = ind[t + 1]; ind[t + 1] = ind[t + 2]; ind[t + 2] = k; }
    g.setIndex(ind);
    g.computeVertexNormals();
  }
  return g;
}

let SHAPES = null;
export function rockShapes() {
  if (SHAPES) return SHAPES;
  SHAPES = {
    crag: [0, 1, 2, 3].map((k) => rockGeo(11 + k * 7, { q: 2.7 + k * 0.3, lump: 0.26, terrace: 0.5, steps: 2.4 + k * 0.4, taper: 0.18, squash: 1, bottom: -0.62, facet: 0.55, lichen: 0.03, contact: false })),
    boulder: [0, 1, 2].map((k) => rockGeo(41 + k * 5, { q: 2.2 + k * 0.25, lump: 0.24, lumpF: 1.8 + k * 0.4, terrace: 0.14, steps: 3, taper: 0.07, squash: 0.8 - k * 0.05, bottom: -0.55, facet: 0.4, lichen: 0.1, cap: true })),
    stone: [0, 1].map((k) => rockGeo(71 + k * 3, { detail: 1, q: 2.2, lump: 0.22, terrace: 0, taper: 0.05, squash: 0.62, bottom: -0.4, facet: 0.7, faceLight: 0.12, contact: false })),
  };
  return SHAPES;
}

/**
 * A low snow mound, base on y 0, its proportions baked in (sx across, sy high, sz along local +z, the downwind
 * tail), so instances scale it evenly: the engine turns instance normals by the instance matrix as it is, so an
 * unevenly scaled mound would be shaded as if it were steep.
 */
export function driftGeo(sx = 1, sy = 0.22, sz = 2.0) {
  const base = mergeVertices(new THREE.IcosahedronGeometry(1, 2));
  const p = base.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    // a steep face to windward (-z), a long soft tail to leeward (+z)
    const tail = v.z > 0 ? 1 + v.z * 0.9 : 1;
    v.z *= tail;
    // a soft crest a little to windward, falling away in a long, low tail
    v.y = Math.pow(Math.max(0, v.y), 1.6) * (v.z > 0 ? 1 - v.z * 0.35 : 1);
    v.x *= 1 + (vnoise(v.x * 3 + 1, v.z * 3, 61) - 0.5) * 0.12;
    p.setXYZ(i, v.x * sx, v.y * sy - 0.02, v.z * sz);
  }
  const g = base.toNonIndexed();
  g.computeVertexNormals();
  const c = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < c.length / 3; i++) c[i * 3] = 0.5;
  g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  return g;
}

/** an icicle: a thin, slightly crooked cone hanging from y 0 to y -1 */
function icicleGeo() {
  const g = new THREE.ConeGeometry(1, 1, 5, 2, true).rotateX(Math.PI).translate(0, -0.5, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    p.setX(i, p.getX(i) + (y < -0.5 ? 0.12 * (hash2(i, 3, 5) - 0.5) : 0));
  }
  g.computeVertexNormals();
  return g;
}

/**
 * Plan every rock (deterministic): { crag, crest, boulder, stone, cave, drift, icicle } lists of instance items, and
 * `colliders` [{ x, z, r }].
 */
export function planRocks({ wall, seed = 1234 } = {}) {
  const rng = new Rng(seed);
  const crag = [], crest = [], boulder = [], stone = [], drift = [], bank = [], icicle = [], colliders = [];
  const occ = [];
  const free = (x, z, r) => {
    for (const o of occ) if ((o.x - x) ** 2 + (o.z - z) ** 2 < (o.r + r) ** 2) return false;
    return true;
  };
  const windRy = Math.atan2(WIND.x, WIND.z);

  // ---- crags set into the cliffs: every ~2.4 m where the ground is a cliff, long axis along the contour ----
  for (let z = L.BOUNDS.z0; z < L.BOUNDS.z1; z += 2.4) {
    for (let x = L.BOUNDS.x0; x < L.BOUNDS.x1; x += 2.4) {
      const px = x + rng.float(-0.9, 0.9), pz = z + rng.float(-0.9, 0.9);
      if (L.edgeDist(px, pz) < 2) continue;
      const sl = L.slopeAt(px, pz);
      if (sl < 46 || rng.next() > 0.55) continue;
      if (L.reserved(px, pz, 0.6)) continue;
      const n = L.normalAt(px, pz, 0.8);
      const s = rng.float(0.8, 1.7);
      const h = L.height(px, pz);
      crag.push({ x: px, y: h - s * 0.35, z: pz, ry: Math.atan2(n[0], n[2]) + rng.float(-0.3, 0.3), s: [s * rng.float(1.1, 1.7), s * rng.float(0.8, 1.2), s * rng.float(0.7, 1.0)], light: rng.float(-0.05, 0.05), k: rng.int(0, 3) });
    }
  }
  // (look round 3) the cliffs carry their own jointed blocks now (terrain-cliffs.js): only about one crag in six stays,
  // so the faces aren't rows of capped lumps (the random stream above is unchanged, so every boulder stays put)
  {
    const keep = crag.filter((c) => hash2(Math.round(c.x * 10), Math.round(c.z * 10), 811) < 0.17);
    crag.length = 0;
    crag.push(...keep);
  }
  // ---- the East Shoulder's crest: big crags in a broken line (the ibex stand on them), the ibex's boulder ----
  {
    const S = L.SHOULDER;
    for (let i = 0; i < S.length - 1; i++) {
      const [ax, az] = S[i], [bx, bz] = S[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      for (let s = rng.float(0, 2); s < len; s += rng.float(2.6, 4.2)) {
        const t = s / len;
        const x = lerp(ax, bx, t) + rng.float(-1.2, 1.2), z = lerp(az, bz, t) + rng.float(-1.2, 1.2);
        if (L.reserved(x, z, 1.0) || !free(x, z, 1.2)) continue;
        const sz = rng.float(1.4, 2.6);
        crest.push({ x, y: L.height(x, z) - sz * 0.3, z, ry: Math.atan2(bx - ax, bz - az) + Math.PI / 2 + rng.float(-0.4, 0.4), s: [sz * rng.float(0.8, 1.2), sz * rng.float(1.0, 1.5), sz * rng.float(0.7, 1.0)], light: rng.float(-0.04, 0.05), k: rng.int(0, 3) });
        occ.push({ x, z, r: sz * 0.9 });
        if (sz > 1.6) colliders.push({ x, z, r: sz * 0.75 });
      }
    }
    // the ibex's boulder: the big male stands on its capped top (registered as a surface in terrain.js)
    const ib = L.SITES.ibexRock;
    boulder.push({ x: ib.x, y: L.height(ib.x, ib.z) + 0.15, z: ib.z, ry: 0.6, s: [1.9, 1.8, 1.65], light: 0.03, k: 1, ibex: true });
    occ.push({ x: ib.x, z: ib.z, r: 2.1 });
    colliders.push({ x: ib.x, z: ib.z, r: 1.7 });
  }
  // ---- boulders (look round 1, T2): fewer, in clusters (one big block, a few smaller ones leaning on it, small stones
  // between), sunk a third into the snow (y 0 of the shape is the snow line) with a collar of snow round the foot ----
  const collar = [];
  {
    const shapes = rockShapes();
    // place one block of radius r at (x, z) if it fits; returns the item or null
    const put = (x, z, r, k = rng.int(0, 2), maxSlope = 30) => {
      // (clear of every path by the block's own size, so its collider never reaches the way)
      if (L.reserved(x, z, 0.4 + r) || !free(x, z, r * 0.7) || L.slopeAt(x, z) > maxSlope || L.edgeDist(x, z) < 2.2) return null;
      const s = [r * rng.float(0.95, 1.3), r * rng.float(0.8, 1.05), r * rng.float(0.9, 1.2)];
      const it = { x, y: L.height(x, z) - 0.03 * r, z, ry: rng.float(0, TAU), s, light: rng.float(-0.04, 0.04), k };
      boulder.push(it);
      occ.push({ x, z, r: r * 0.75 });
      return it;
    };
    const cluster = (cx, cz, big) => {
      const first = put(cx, cz, big);
      if (!first) return 0;
      let n = 1;
      const m = rng.int(1, big > 1.0 ? 4 : 2);
      for (let i = 0; i < m; i++) {
        const a = rng.float(0, TAU), r = big * rng.float(0.35, 0.7);
        const d = big * 0.95 + r * 0.9 + rng.float(0, 0.6);
        if (put(cx + Math.cos(a) * d, cz + Math.sin(a) * d, r)) n++;
      }
      // small stones through the snow round the cluster (from ppu 6, with the scree)
      for (let i = 0, ns = rng.int(3, 8); i < ns; i++) {
        const a = rng.float(0, TAU), d = big * rng.float(1.3, 3.4);
        const x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
        if (L.reserved(x, z, 0.1) || !free(x, z, 0.15)) continue;
        const r = rng.float(0.08, 0.24);
        stone.push({ x, y: L.height(x, z) - r * 0.25, z, ry: rng.float(0, TAU), s: [r * rng.float(1, 1.5), r, r * rng.float(0.9, 1.3)], light: rng.float(-0.08, 0.06), k: rng.int(0, 1) });
      }
      return n;
    };
    // the tumble on the shoulder
    const bs = L.SITES.boulders;
    cluster(bs.x, bs.z, 1.35);
    cluster(bs.x + 3.6, bs.z - 2.4, 0.95);
    cluster(bs.x - 3.2, bs.z + 2.2, 0.8);
    // clusters at the cliff feet and on the shoulder, a few out on the snowfields
    // (a jittered grid of candidates, at least 9 m apart once taken)
    const pts = [];
    const accept = (x, z) => {
      if (L.edgeDist(x, z) < 3 || L.reserved(x, z, 1.6)) return false;
      if (L.slopeAt(x, z) > 28) return false;
      if (pts.some(([px, pz]) => (px - x) ** 2 + (pz - z) ** 2 < 81)) return false;
      const near = L.zones.scree(x + 2, z + 2) + L.zones.crag(x, z + 2.5) * 0.6;
      return hash2(Math.round(x * 3), Math.round(z * 3), 801) < 0.3 + near * 0.6;
    };
    for (let z = L.BOUNDS.z0 + 3; z < L.BOUNDS.z1; z += 7.5) {
      for (let x = L.BOUNDS.x0 + 3; x < L.BOUNDS.x1; x += 7.5) {
        const px = x + rng.float(-3, 3), pz = z + rng.float(-3, 3);
        if (accept(px, pz)) pts.push([px, pz]);
      }
    }
    for (const [x, z] of pts) cluster(x, z, rng.float(0.6, 1.25));
    for (const b of boulder) {
      const r = Math.max(b.s[0], b.s[2]);
      if (r > 0.55 && !b.ibex) colliders.push({ x: b.x, z: b.z, r: r * 0.8 });
      // the collar, tilted to the slope (its local +z downwind); round the ibex's boulder too
      {
        const n = L.normalAt(b.x, b.z, Math.max(0.5, r * 0.8));
        const ry = windRy + rng.float(-0.25, 0.25);
        // the normal in the collar's own yaw frame, then the tilt that takes local up onto it (Euler YXZ)
        const c = Math.cos(-ry), s = Math.sin(-ry);
        const nx = n[0] * c + n[2] * s, nz = -n[0] * s + n[2] * c;
        const R = r * 0.98;
        collar.push({ x: b.x, y: L.height(b.x, b.z) - 0.02, z: b.z, ry, rx: Math.atan2(nz, n[1]), rz: -Math.asin(clamp(nx, -1, 1)), s: [R, Math.min(R, 1.1), R], light: rng.float(-0.02, 0.03) });
      }
      // a long drift in the lee of the big ones
      if (r > 1.05) {
        const dx = b.x + WIND.x * r * 0.9, dz = b.z + WIND.z * r * 0.9;
        if (!L.reserved(dx, dz, 0) && L.slopeAt(dx, dz) < 24) { const k = r * rng.float(0.8, 1.0); drift.push({ x: dx, y: L.height(dx, dz) - 0.08, z: dz, ry: windRy + rng.float(-0.2, 0.2), s: [k * 0.8, k * rng.float(0.85, 1.1), k], light: rng.float(0.0, 0.04) }); }
      }
    }
    // the ibex's boulder top (its cap): the rock's top near the middle plus the cap's thickness there
    const ibx = boulder.find((b) => b.ibex);
    if (ibx) ibx.top = ibx.y + (shapes.boulder[1].top + 0.13) * ibx.s[1];
    // (look round 3, R3-T3) the rock the stream bends round (L.STREAM_ROCK), with its collar; its own random stream,
    // so every other boulder, collar and drift keeps its place
    {
      const sr = L.STREAM_ROCK;
      const r3 = new Rng(4471);
      // a big faceted stone of the boulders' granite with only a dusting of snow (a capped boulder read as a snow
      // mound here), so the bend reads as rock
      const it = { x: sr.x, y: L.height(sr.x, sr.z) - 0.12, z: sr.z, ry: 2.3, s: [sr.r * 1.15, sr.r * 1.05, sr.r * 0.95], light: 0.02, k: 1, stream: true };
      stone.push(it);
      colliders.push({ x: sr.x, z: sr.z, r: sr.r * 0.85 });
      const r = Math.max(it.s[0], it.s[2]);
      const n = L.normalAt(it.x, it.z, Math.max(0.5, r * 0.8));
      const ry = windRy + r3.float(-0.25, 0.25);
      const c = Math.cos(-ry), s = Math.sin(-ry);
      const nx = n[0] * c + n[2] * s, nz = -n[0] * s + n[2] * c;
      const R = r * 0.98;
      collar.push({ x: it.x, y: L.height(it.x, it.z) - 0.02, z: it.z, ry, rx: Math.atan2(nz, n[1]), rz: -Math.asin(clamp(nx, -1, 1)), s: [R, Math.min(R, 1.1), R], light: 0.01 });
      // two small stones on the bank below it
      for (const [dx, dz, rr] of [[0.9, 0.7, 0.16], [0.4, 1.15, 0.11]]) {
        const x = sr.x + dx, z = sr.z + dz;
        stone.push({ x, y: L.height(x, z) - rr * 0.3, z, ry: r3.float(0, TAU), s: [rr * 1.3, rr, rr * 1.1], light: r3.float(-0.06, 0.04), k: r3.int(0, 1) });
      }
    }
  }
  // ---- scree stones at the cliff feet (shown from ppu 6) ----
  for (let z = L.BOUNDS.z0; z < L.BOUNDS.z1; z += 1.3) {
    for (let x = L.BOUNDS.x0; x < L.BOUNDS.x1; x += 1.3) {
      const px = x + rng.float(-0.6, 0.6), pz = z + rng.float(-0.6, 0.6);
      const sc = L.zones.scree(px, pz);
      if (sc < 0.3 || rng.next() > sc * 0.55 || L.edgeDist(px, pz) < 1.2 || L.reserved(px, pz, 0.2)) continue;
      const r = rng.float(0.12, 0.38);
      stone.push({ x: px, y: L.height(px, pz) - r * 0.2, z: pz, ry: rng.float(0, TAU), s: [r * rng.float(1, 1.5), r, r * rng.float(0.9, 1.3)], light: rng.float(-0.08, 0.06), k: rng.int(0, 1) });
    }
  }
  // ---- small stones through the crust on the open snow (look round 1, T5; shown from ppu 6, with the scree) ----
  {
    const w = {};
    for (let z = L.BOUNDS.z0; z < L.BOUNDS.z1; z += 2.6) {
      for (let x = L.BOUNDS.x0; x < L.BOUNDS.x1; x += 2.6) {
        const px = x + rng.float(-1.2, 1.2), pz = z + rng.float(-1.2, 1.2);
        if (rng.next() > 0.42 || L.edgeDist(px, pz) < 2 || L.slopeAt(px, pz) > 28 || L.reserved(px, pz, 0.3)) continue;
        groundWeights(px, pz, w);
        if (w.snow + w.crust + w.scoured < 0.8) continue;
        const r = rng.float(0.05, 0.13) * (rng.next() < 0.2 ? 1.6 : 1);
        stone.push({ x: px, y: L.height(px, pz) - r * 0.35, z: pz, ry: rng.float(0, TAU), s: [r * rng.float(1, 1.5), r, r * rng.float(0.9, 1.3)], light: rng.float(-0.08, 0.06), k: rng.int(0, 1) });
      }
    }
  }
  // (the cave's arch is terrain-cave.js since look round 1: no roof boulder, lintel or jambs here)
  const cave = [];
  // ---- drifts along the outside of the courtyard wall and in its inside corners (not in front of the gates) ----
  {
    const doors = [L.SITES.gate, L.SITES.southDoor, L.SITES.westGate];
    const edges = [
      [[-14, -17], [14, -17], [0, -1]], [[14, -17], [14, 7], [1, 0]], [[14, 7], [-14, 7], [0, 1]], [[-14, 7], [-14, -17], [-1, 0]],
    ];
    for (const [[ax, az], [bx, bz], [ox, oz]] of edges) {
      const len = Math.hypot(bx - ax, bz - az);
      const ry = Math.atan2(ox, oz);
      for (let s = 0.8; s < len - 0.8; s += rng.float(1.1, 1.6)) {
        const x = lerp(ax, bx, s / len) + ox * 0.55, z = lerp(az, bz, s / len) + oz * 0.55;
        if (doors.some((d) => Math.hypot(d.x - x, d.z - z) < 2.6)) continue;
        if (L.slopeAt(x, z) > 30 || L.height(x, z) < 14) continue; // not over the cliff edge
        // deeper on the windward (north and west) sides, where the wind piles the snow against the wall
        const windward = clamp(-(ox * WIND.x + oz * WIND.z) + 0.4, 0.3, 1.2);
        { const k = rng.float(1.2, 1.6); bank.push({ x, y: L.height(x, z) - 0.06, z, ry: ry + Math.PI + rng.float(-0.1, 0.1), s: [k, k * rng.float(0.8, 1.2) * windward, k * windward], light: rng.float(-0.03, 0.02) }); }
      }
    }
    // inside corners (not the bell tower's)
    for (const [x, z, ry] of [[-13.2, -16.2, Math.PI * 0.75], [-13.2, 6.2, Math.PI * 0.25], [13.2, 6.2, -Math.PI * 0.25]]) {
      if (doors.some((d) => Math.hypot(d.x - x, d.z - z) < 2.6)) continue;
      bank.push({ x, y: L.height(x, z) - 0.04, z, ry, s: [1.1, 1.2, 1.1], light: 0.01 });
    }
  }
  // ---- icicles: under the cornice (in clusters), under the wall's ledges, and on the cliff lips ----
  if (wall) {
    const N = wall.cols.length;
    // (look round 4, R4-T2) a fringe: every column on the sides the camera sees by default (and by the Fall), the odd
    // long one, so the lip reads as an icicle fringe like the Frozen Fall's ice
    for (let i = 0; i < N; i++) {
      const c = wall.cols[i];
      if (c.rocky > 0.7) continue;
      // more on the sides the camera sees and by the Frozen Fall
      const facing = 0.45 + 0.35 * (c.nx * 0.7 + c.nz * 0.7);
      if (rng.next() > facing * (facing > 0.6 ? 0.62 : 0.5) + (c.fall ? 0.5 : 0)) continue;
      const n = rng.int(1, 3);
      for (let k = 0; k < n; k++) {
        const t = rng.float(-0.25, 0.25);
        const tx = -c.nz, tz = c.nx;
        const len = (rng.next() < 0.18 ? rng.float(1.4, 2.6) : rng.float(0.35, 1.2)) * (c.fall ? 1.8 : 1);
        icicle.push({ x: c.x + c.nx * (c.over * 0.8) + tx * t, y: c.y - c.drop + 0.06, z: c.z + c.nz * (c.over * 0.8) + tz * t, ry: rng.float(0, TAU), s: [rng.float(0.05, 0.09) * (0.6 + len * 0.4), len, rng.float(0.05, 0.09) * (0.6 + len * 0.4)], light: rng.float(-0.05, 0.08) });
      }
    }
    for (const l of wall.ledges) {
      if (rng.next() > 0.45) continue;
      const n = rng.int(1, 3);
      for (let k = 0; k < n; k++) {
        const len = rng.float(0.3, 1.3);
        const tx = -l.nz, tz = l.nx, t = rng.float(-0.5, 0.5);
        icicle.push({ x: l.x + tx * t - l.nx * 0.06, y: l.y + 0.04, z: l.z + tz * t - l.nz * 0.06, ry: rng.float(0, TAU), s: [0.07, len, 0.07], light: rng.float(-0.05, 0.05) });
      }
    }
  }
  // cliff lips: a flat top with a drop of over 2.5 m within 1.2 m outward
  for (let z = L.BOUNDS.z0; z < L.BOUNDS.z1; z += 0.9) {
    for (let x = L.BOUNDS.x0; x < L.BOUNDS.x1; x += 0.9) {
      if (rng.next() > 0.5 || L.edgeDist(x, z) < 2 || L.slopeAt(x, z) > 22) continue;
      const h = L.height(x, z);
      let best = null;
      for (const [dx, dz] of [[0.85, 0.85], [1.2, 0], [0, 1.2], [-0.85, 0.85], [0.85, -0.85]]) {
        const d = h - L.height(x + dx, z + dz);
        if (d > 2.5 && (!best || d > best.d)) best = { d, dx, dz };
      }
      if (!best || L.reserved(x, z, 0.3)) continue;
      const ux = best.dx / Math.hypot(best.dx, best.dz), uz = best.dz / Math.hypot(best.dx, best.dz);
      // find the lip: walk out until the ground falls away
      let lx = x, lz = z;
      for (let s = 0; s < 1.4; s += 0.1) {
        if (h - L.height(x + ux * s, z + uz * s) > 0.25) { lx = x + ux * s; lz = z + uz * s; break; }
      }
      const cnt = rng.int(1, 3);
      for (let k = 0; k < cnt; k++) {
        const len = rng.float(0.3, 1.2);
        const t = rng.float(-0.35, 0.35);
        icicle.push({ x: lx - uz * t + ux * 0.05, y: h - 0.08, z: lz + ux * t + uz * 0.05, ry: rng.float(0, TAU), s: [0.07, len, 0.07], light: rng.float(-0.05, 0.05) });
      }
    }
  }
  return { crag, crest, boulder, stone, cave, drift, bank, icicle, collar, colliders };
}

/** the rock and snow meshes: one instanced draw per shape variant and material */
export function buildRocks(plan, M) {
  const shapes = rockShapes();
  const g = new THREE.Group();
  g.name = 'terrain:rocks';
  const byK = (list, n) => Array.from({ length: n }, (_, k) => list.filter((it) => (it.k ?? 0) === k));
  byK(plan.crag.concat(plan.crest, plan.cave), 4).forEach((items, k) => items.length && g.add(instances(shapes.crag[k].geo, M.crag, items, { name: `terrain:crag${k}` })));
  byK(plan.boulder, 3).forEach((items, k) => {
    if (!items.length) return;
    g.add(instances(shapes.boulder[k].geo, M.boulder, items, { name: `terrain:boulder${k}` }));
    // the boulders' snow caps (the ground's own snow and light rules, like the drifts)
    g.add(instances(shapes.boulder[k].cap, M.drift, items.map((it) => ({ ...it, light: 0 })), { name: `terrain:boulderCap${k}`, castShadow: false }));
  });
  if (plan.collar.length) g.add(instances(collarGeo(), M.drift, plan.collar, { name: 'terrain:collars', castShadow: false }));
  const stones = new THREE.Group();
  stones.name = 'terrain:stones';
  byK(plan.stone, 2).forEach((items, k) => items.length && stones.add(instances(shapes.stone[k].geo, M.boulder, items, { name: `terrain:stone${k}` })));
  g.add(stones);
  if (plan.drift.length) g.add(instances(driftGeo(1, 0.21, 2.0), M.drift, plan.drift, { name: 'terrain:drifts', castShadow: false }));
  // banks against the courtyard wall: long along the wall (local x), a short tail out from it
  if (plan.bank.length) g.add(instances(driftGeo(1, 0.3, 0.62), M.drift, plan.bank, { name: 'terrain:banks', castShadow: false }));
  const ice = plan.icicle.length ? instances(icicleGeo(), M.icicle, plan.icicle, { name: 'terrain:icicles', castShadow: false }) : null;
  if (ice) g.add(ice);
  const cnt = (geo) => (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
  const tris = (plan.crag.length + plan.crest.length + plan.cave.length) * cnt(shapes.crag[0].geo) + plan.boulder.length * (cnt(shapes.boulder[0].geo) + cnt(shapes.boulder[0].cap)) + plan.collar.length * 220 + plan.stone.length * cnt(shapes.stone[0].geo) + (plan.drift.length + plan.bank.length) * 320 + plan.icicle.length * 20;
  return { group: g, stones, ice, tris };
}
