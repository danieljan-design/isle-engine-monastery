import * as THREE from 'three';
import { Rng, fbm, vnoise, hash2, smoothstep, clamp } from '../../engine/noise.js';
import * as L from './layout.js';
import { caveLocal } from './terrain-cave.js';
import { groundWeights, GROUND_SKY, WIND } from './terrain-surface.js';

// The granite cliffs' jointed blocks (look round 3, R3-T1; strata lines in rounds 1 and 2). The ground's 0.5 m grid
// draws a cliff as one smooth face, so the structure is geometry laid over it: the faces are cut into courses along
// the bedding planes of a stratum field (a plane dipping gently across the island, a broad warp, a little wander, small
// steps where cracks run down the faces), traced through every cliff cell (marching squares on the plan's grid) and
// chained into lines; each course is cut by vertical joints into blocks 1.5 to 3 m long. A block stands a little proud
// of the face: two front facets meeting at an upright ridge (one turned to the light, one away, a tone apart), a dark
// crease along its foot, its top a flat tread (the step the course above stands back from) that holds a thin line of
// snow and stops at the joint. The joints are one-pixel dark cracks, a few of them deep dark slots. Nothing floats free
// on the face and nothing crosses the boulders or the crags. Round 2's bands of thin snow lines (white slashes over a
// dark underline at play zoom) are gone.

const SUB = 0.55; // metres between two levels of the stratum field
const STEEP = 44; // degrees: the cells the bedding lines are traced through (the granite's own threshold is about 50)

// the strata dip about 3 degrees towards the north-east, warp broadly, wander by a few centimetres, and step by 0.24 m
// where a crack runs down the face (cells of a coarse noise)
const DIP = { x: Math.cos(0.7) * 0.055, z: Math.sin(0.7) * 0.055 };
const warp = (x, z) => (fbm(x * 0.05 + 13, z * 0.05 - 2, 2, 701) - 0.5) * 1.3 + (vnoise(x * 0.5 + 3, z * 0.5 - 8, 709) - 0.5) * 0.06;
const crack = (x, z) => Math.floor(vnoise(x * 0.42 + 21, z * 0.42 - 5, 713) * 4) * 0.24;
// thicker and thinner beds over the mountain (the field's spacing 0.88 to 1.14 of SUB)
const level = (x, z, h) => (h + x * DIP.x + z * DIP.z + warp(x, z) + crack(x, z)) * (0.88 + 0.26 * vnoise(x * 0.045 + 2, z * 0.045 + 7, 711));

// the bedding planes: which levels of the field are planes (courses of 2 to 4 levels, about 1 to 2.3 m), one table per
// region of the island so neighbouring faces don't share a rhythm; `next[k]` is the plane above level k
const KMIN = -260, KMAX = 260;
const REGIONS = 3;
const PLANES = (() => {
  const t = [];
  for (let r = 0; r < REGIONS; r++) {
    const rng = new Rng(9300 + r * 37);
    const on = new Uint8Array(KMAX - KMIN + 1);
    // (look round 4) every other plane is "minor": on a tight buttress it is left out, so the blocks there are two
    // courses tall
    const minor = new Uint8Array(KMAX - KMIN + 1);
    const next = new Int16Array(KMAX - KMIN + 1).fill(KMAX + 1);
    let k = KMIN + rng.int(0, 3);
    let n = 0;
    while (k <= KMAX) {
      on[k - KMIN] = 1;
      minor[k - KMIN] = n++ & 1;
      const u = rng.next();
      k += u < 0.32 ? 2 : u < 0.86 ? 3 : 4;
    }
    let up = KMAX + 1;
    for (let q = KMAX; q >= KMIN; q--) {
      next[q - KMIN] = up;
      if (on[q - KMIN]) up = q;
    }
    t.push({ on, next, minor });
  }
  return t;
})();
const regionAt = (x, z) => Math.min(REGIONS - 1, Math.floor(vnoise(x * 0.035 + 40, z * 0.035 - 11, 717) * REGIONS * 0.999));
const planeAt = (x, z, k) => k >= KMIN && k <= KMAX && PLANES[regionAt(x, z)].on[k - KMIN] === 1;
const nextAt = (x, z, k) => (k < KMIN || k > KMAX ? KMAX + 1 : PLANES[regionAt(x, z)].next[k - KMIN]);
const minorAt = (x, z, k) => k >= KMIN && k <= KMAX && PLANES[regionAt(x, z)].minor[k - KMIN] === 1;
// the plane above k skipping a minor one (a tight buttress's two-course blocks)
const nextMajorAt = (x, z, k) => {
  const n = nextAt(x, z, k);
  return n <= KMAX && minorAt(x, z, n) ? nextAt(x, z, n) : n;
};

/**
 * Cut the cliffs into blocks. heightAt: the drawn ground's height; avoid: [{ x, z, r }] (boulders and crags: no block
 * within r of them). Returns { mesh, icicles: [items], tris, segs (blocks) }.
 * M.ledge (look round 3: rock ramp, snow through ramp2): vertex colour x the light, y the snow on a tread.
 */
export function buildLedges(M, { heightAt = L.height, seed = 31, avoid = [] } = {}) {
  const rng = new Rng(seed);
  const G = L.HEIGHT_GRID;
  const step = G.step;
  const pos = [], nor = [], col = [];
  const icicles = [];
  let blocks = 0, cornices = 0, snowyN = 0, tallN = 0;

  // boulders and crags: a coarse hash of discs to keep the blocks off
  const AV = new Map();
  for (const a of avoid) {
    const r = a.r + 0.3;
    for (let j = Math.floor((a.z - r) / 2); j <= Math.floor((a.z + r) / 2); j++) {
      for (let i = Math.floor((a.x - r) / 2); i <= Math.floor((a.x + r) / 2); i++) {
        const key = i * 4099 + j;
        let list = AV.get(key);
        if (!list) AV.set(key, (list = []));
        list.push(a);
      }
    }
  }
  const nearRock = (x, z) => {
    const list = AV.get(Math.floor(x / 2) * 4099 + Math.floor(z / 2));
    if (!list) return false;
    for (const a of list) if ((a.x - x) ** 2 + (a.z - z) ** 2 < (a.r + 0.3) ** 2) return true;
    return false;
  };
  const skip = (x, z) => {
    if (L.edgeDist(x, z) < 0.9) return true;
    const p = L.pathAt(x, z);
    if (p.d < p.w + 0.4) return true;
    if (L.buildingAt(x, z, 0.4)) return true;
    if (L.rectDist(L.SITES.courtyard, x, z) < 0.3) return true;
    // the cave's arch has its own strata
    const c = caveLocal(x, z);
    if (c.s > -9 && c.s < 1.5 && Math.abs(c.t) < 6.5) return true;
    // (look round 2) no blocks on the warm sinter banks between the hot pools (terrain-springs.js)
    if (L.poolAt(x, z).d < 1.6) return true;
    if (nearRock(x, z)) return true;
    return false;
  };
  const gw = {};
  // how far the face at (x, z) is granite: none where the ground's own snow already breaks it
  const faceOk = (x, z) => {
    if (skip(x, z)) return 0;
    groundWeights(x, z, gw);
    return gw.rock;
  };
  // the face's normal (3D) and its horizontal outward direction
  const faceN = (x, z) => {
    const e = 0.35;
    const hx = (heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e), hz = (heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e);
    const l3 = Math.hypot(hx, 1, hz);
    const lh = Math.hypot(hx, hz) || 1;
    return { n3: [-hx / l3, 1 / l3, -hz / l3], n: [-hx / lh, -hz / lh] };
  };

  // (look round 4) how tightly the face turns: the divergence of the face's horizontal normal on the plan's grid (one
  // over the radius of the contour), blurred over about 1.5 m so a buttress reads as one column top to bottom. Over
  // about 0.36 (a turn of some 40 degrees in 1.8 m) the face is a tight buttress (or gully): its blocks are merged into
  // two-course blocks and may wrap the nose
  const TIGHT = (() => {
    const nx = G.nx, nz = Math.floor(G.data.length / G.nx);
    const hx = new Float32Array(nx * nz), hz = new Float32Array(nx * nz);
    for (let j = 1; j < nz - 1; j++) {
      for (let i = 1; i < nx - 1; i++) {
        const gx = (G.data[j * nx + i + 1] - G.data[j * nx + i - 1]) / (2 * step);
        const gz = (G.data[(j + 1) * nx + i] - G.data[(j - 1) * nx + i]) / (2 * step);
        const l = Math.hypot(gx, gz);
        if (l < 0.9) continue; // under about 42 degrees: not a face
        hx[j * nx + i] = -gx / l;
        hz[j * nx + i] = -gz / l;
      }
    }
    const div = new Float32Array(nx * nz);
    for (let j = 1; j < nz - 1; j++) {
      for (let i = 1; i < nx - 1; i++) {
        const q = j * nx + i;
        if (!hx[q] && !hz[q]) continue;
        const a = hx[q + 1] || hx[q], b = hx[q - 1] || hx[q], c = hz[q + nx] || hz[q], d = hz[q - nx] || hz[q];
        div[q] = Math.abs((a - b) / (2 * step) + (c - d) / (2 * step));
      }
    }
    const out = new Float32Array(nx * nz);
    for (let j = 2; j < nz - 2; j++) {
      for (let i = 2; i < nx - 2; i++) {
        let s = 0, w = 0;
        for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
          const q = (j + dj) * nx + i + di;
          if (!hx[q] && !hz[q]) continue;
          s += div[q];
          w++;
        }
        out[j * nx + i] = w ? s / w : 0;
      }
    }
    return out;
  })();
  const tightAt = (x, z) => {
    const i = Math.round((x - G.x0) / step), j = Math.round((z - G.z0) / step);
    if (i < 0 || j < 0 || i >= G.nx) return false;
    return (TIGHT[j * G.nx + i] || 0) > 0.36;
  };

  // ---- 1. marching squares: segments of every bedding plane through the cliff cells ----
  const byK = new Map();
  const i0 = Math.floor((L.BOUNDS.x0 - G.x0) / step), i1 = Math.floor((L.BOUNDS.x1 - G.x0) / step);
  const j0 = Math.floor((L.BOUNDS.z0 - G.z0) / step), j1 = Math.floor((L.BOUNDS.z1 - G.z0) / step);
  const F = (i, j) => level(G.x0 + i * step, G.z0 + j * step, G.data[j * G.nx + i]);
  for (let j = j0; j < j1; j++) {
    for (let i = i0; i < i1; i++) {
      const x = G.x0 + (i + 0.5) * step, z = G.z0 + (j + 0.5) * step;
      if (L.slopeAt(x, z) < STEEP) continue;
      if (skip(x, z)) continue;
      const v = [F(i, j), F(i + 1, j), F(i + 1, j + 1), F(i, j + 1)];
      const cx = [G.x0 + i * step, G.x0 + (i + 1) * step, G.x0 + (i + 1) * step, G.x0 + i * step];
      const cz = [G.z0 + j * step, G.z0 + j * step, G.z0 + (j + 1) * step, G.z0 + (j + 1) * step];
      const lo = Math.min(...v), hi = Math.max(...v);
      for (let k = Math.ceil(lo / SUB); k * SUB < hi; k++) {
        if (!planeAt(x, z, k)) continue;
        const lv = k * SUB;
        const hits = [];
        for (let e = 0; e < 4; e++) {
          // the crossing on each edge is worked out from its lower corner (smaller x, then z), so two cells sharing an
          // edge agree to the last bit and the chains join
          let ea = e, eb = (e + 1) % 4;
          if (cx[ea] > cx[eb] || cz[ea] > cz[eb]) { const t0 = ea; ea = eb; eb = t0; }
          const a = v[ea], b = v[eb];
          if ((a < lv) !== (b < lv)) {
            const t = (lv - a) / (b - a);
            hits.push([cx[ea] + (cx[eb] - cx[ea]) * t, cz[ea] + (cz[eb] - cz[ea]) * t]);
          }
        }
        let list = byK.get(k);
        if (!list) byK.set(k, (list = []));
        if (hits.length >= 2) list.push([hits[0][0], hits[0][1], hits[1][0], hits[1][1]]);
        if (hits.length === 4) list.push([hits[2][0], hits[2][1], hits[3][0], hits[3][1]]);
      }
    }
  }

  // ---- 2. chain the segments of each plane into polylines ----
  const key = (x, z) => `${Math.round(x * 2000)},${Math.round(z * 2000)}`;
  const chains = [];
  for (const [k, list] of byK) {
    const at = new Map();
    list.forEach((s, n) => {
      for (const e of [0, 1]) {
        const kk = key(s[e * 2], s[e * 2 + 1]);
        let a = at.get(kk);
        if (!a) at.set(kk, (a = []));
        a.push(n);
      }
    });
    const used = new Uint8Array(list.length);
    const other = (n, x, z) => {
      const s = list[n];
      return key(s[0], s[1]) === key(x, z) ? [s[2], s[3]] : [s[0], s[1]];
    };
    for (let n0 = 0; n0 < list.length; n0++) {
      if (used[n0]) continue;
      used[n0] = 1;
      const s = list[n0];
      const pts = [[s[0], s[1]], [s[2], s[3]]];
      for (const dirn of [1, 0]) {
        for (;;) {
          const end = dirn ? pts[pts.length - 1] : pts[0];
          const cand = (at.get(key(end[0], end[1])) || []).find((m) => !used[m]);
          if (cand === undefined) break;
          used[cand] = 1;
          const p = other(cand, end[0], end[1]);
          if (dirn) pts.push(p);
          else pts.unshift(p);
        }
      }
      if (pts.length >= 3) chains.push({ k, pts });
    }
  }
  // a stable order, so the random stream (block lengths, joints, icicles) is the same every build
  chains.sort((a, b) => a.k - b.k || a.pts[0][0] - b.pts[0][0] || a.pts[0][1] - b.pts[0][1]);

  // ---- 3. the face over a point of a plane: march into the cliff to the plane above (the course's top) ----
  // returns { mx, mz, my (half way up), tx, tz, ty (the top), top (the cliff's top came first) }
  const course = (x, z, n, k, k2) => {
    const target = k2 * SUB, mid = (k + k2) * 0.5 * SUB;
    let d = 0, lv0 = level(x, z, heightAt(x, z));
    let m = null;
    for (let it = 0; it < 48; it++) {
      const d1 = d + 0.11;
      const px = x - n[0] * d1, pz = z - n[1] * d1;
      const h = heightAt(px, pz);
      const lv = level(px, pz, h);
      if (!m && lv >= mid) {
        const t = clamp((mid - lv0) / (lv - lv0 || 1));
        const dd = d + (d1 - d) * t;
        m = [x - n[0] * dd, z - n[1] * dd];
      }
      if (lv >= target) {
        const t = clamp((target - lv0) / (lv - lv0 || 1));
        const dd = d + (d1 - d) * t;
        const tx = x - n[0] * dd, tz = z - n[1] * dd;
        if (!m) m = [(x + tx) / 2, (z + tz) / 2];
        return { mx: m[0], mz: m[1], my: heightAt(m[0], m[1]), tx, tz, ty: heightAt(tx, tz), top: false };
      }
      // over the cliff's lip: the course ends there (a clifftop course, its tread under the plateau's snow)
      if (L.slopeAt(px, pz) < 36) {
        if (!m) m = [(x + px) / 2, (z + pz) / 2];
        return { mx: m[0], mz: m[1], my: heightAt(m[0], m[1]), tx: px, tz: pz, ty: h, top: true };
      }
      d = d1;
      lv0 = lv;
    }
    return null;
  };

  // ---- 4. the blocks ----
  // a light per vertex like the ground's (look round 1: bare rock gives back a third of the steep-face sky compensation)
  const comp = (ny) => GROUND_SKY.comp * (1 - ny) * 0.65 - 0.04;
  const v3 = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  // a quad a b c d (a b along the bottom, c d along the top), one normal for all of it, wound to face that normal
  const quad = (a, b, c, d, nrm, ca, cb, cc, cd) => {
    e1.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    e2.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
    v3.crossVectors(e1, e2);
    const flip = v3.x * nrm[0] + v3.y * nrm[1] + v3.z * nrm[2] < 0;
    const tri = (p, q, r, cp, cq, cr) => {
      pos.push(...p, ...q, ...r);
      nor.push(...nrm, ...nrm, ...nrm);
      col.push(cp[0], cp[1], 0, cq[0], cq[1], 0, cr[0], cr[1], 0);
    };
    if (!flip) {
      tri(a, b, c, ca, cb, cc);
      tri(c, b, d, cc, cb, cd);
    } else {
      tri(a, c, b, ca, cc, cb);
      tri(c, d, b, cc, cd, cb);
    }
  };
  const norm3 = (x, y, z) => {
    const l = Math.hypot(x, y, z) || 1;
    return [x / l, y / l, z / l];
  };

  /**
   * One block over the plane's points Q (each { x, z, y, n, n3, t, s }), s the arc length along the plane from the
   * block's start (0) to its end (len); gaps at both ends (the joints) already taken off. k, k2: the course's planes.
   */
  const emitBlock = (Q, k, k2, deepA, deepB) => {
    const len = Q[Q.length - 1].s;
    if (len < 0.6) return false;
    // the ridge somewhere in the middle; on a block that wraps a buttress's nose (look round 4), at the nose: the point
    // furthest off the block's chord
    let sr = len * rng.float(0.32, 0.68);
    {
      const a = Q[0], b = Q[Q.length - 1];
      const cx = b.x - a.x, cz = b.z - a.z, cl = Math.hypot(cx, cz) || 1;
      let best = 0, bs = sr;
      for (const q of Q) {
        const d = Math.abs(((q.x - a.x) * cz - (q.z - a.z) * cx) / cl);
        if (d > best) { best = d; bs = q.s; }
      }
      if (best > 0.12) sr = clamp(bs, len * 0.25, len * 0.75);
    }
    // how far the block stands out at the ridge, how deep its tread (the lip), a light jitter
    const oR = rng.float(0.1, 0.2), e0 = 0.03;
    const lip = rng.float(0.06, 0.24);
    const jit = rng.float(-0.05, 0.05);
    // (look round 4, R4-T1) snow only where the step is wide: about three treads in ten, chosen by the tread's depth,
    // the deepest tenth with a lumpy pillow; in broken lengths that stop short of the joints (one gap in some)
    const depth = oR + lip + rng.float(-0.03, 0.03);
    let snowy = depth > 0.33;
    const pillow = depth > 0.39;
    const a0 = rng.float(0.15, 0.45), a1 = len - rng.float(0.15, 0.45);
    if (a1 - a0 < 0.45) snowy = false;
    const gapOn = snowy && a1 - a0 > 1.4 && rng.next() < 0.45;
    const gc = gapOn ? rng.float(a0 + 0.5, a1 - 0.5) : 0, gh = gapOn ? rng.float(0.15, 0.35) : 0;
    const snowAt = (s) => (!snowy || s < a0 - 1e-4 || s > a1 + 1e-4 || (gapOn && Math.abs(s - gc) < gh - 1e-4) ? 0 : 1);
    // stations: every other point, a station close inside each end (the dark crack is short), the ridge, and both
    // sides of every end of the snow (so it ends within a few centimetres)
    const want = [0, Math.min(0.07, len * 0.1), sr, Math.max(len - 0.07, len * 0.9), len];
    for (let q = 2; q < Q.length - 2; q += 2) want.push(Q[q].s);
    if (snowy) {
      want.push(a0 - 0.05, a0, a1, a1 + 0.05);
      if (gapOn) want.push(gc - gh, gc - gh + 0.05, gc + gh - 0.05, gc + gh);
    }
    want.sort((a, b) => a - b);
    const S = [];
    for (const s of want) if (s >= 0 && s <= len && (!S.length || s - S[S.length - 1] > 0.03)) S.push(s);
    if (S[S.length - 1] < len - 0.001) S.push(len);
    // a point of the plane at arc length s (linear between Q's points)
    let qi = 0;
    const along = (s) => {
      while (qi < Q.length - 2 && Q[qi + 1].s < s) qi++;
      const a = Q[qi], b = Q[qi + 1];
      const t = clamp((s - a.s) / (b.s - a.s || 1));
      const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
      const f = faceN(x, z);
      return { x, z, y: heightAt(x, z), n: f.n, n3: f.n3 };
    };
    const st = [];
    for (const s of S) {
      const p = along(s);
      const c = course(p.x, p.z, p.n, k, k2);
      if (!c) return false;
      st.push({ ...p, ...c, s });
    }
    // the block's own frame: its mean face normal and the plane's direction
    let nx = 0, ny = 0, nz = 0;
    for (const p of st) { nx += p.n3[0]; ny += p.n3[1]; nz += p.n3[2]; }
    const N = norm3(nx, ny, nz);
    const tx0 = st[st.length - 1].x - st[0].x, tz0 = st[st.length - 1].z - st[0].z;
    const tl = Math.hypot(tx0, tz0) || 1;
    const T = [tx0 / tl, 0, tz0 / tl];
    // the two front facets turned 24 to 32 degrees either side of the face about the upright, the whole block tilted a
    // little up or down; the upper half of each facet turned a touch more to the sky (a soft convex front)
    const ta = Math.tan(rng.float(0.42, 0.56));
    const tilt = rng.float(-0.1, 0.12);
    const facetN = (side, up) => norm3(N[0] + side * T[0] * ta, N[1] + tilt + up, N[2] + side * T[2] * ta);
    const NL = [facetN(-1, 0), facetN(-1, 0.16)], NR = [facetN(1, 0), facetN(1, 0.16)];
    const tread = norm3(N[0] * 0.18, 1, N[2] * 0.18);
    // how far the block stands out: little at its ends, most at the ridge; the top a lip further out (the tread)
    const prof = (s) => e0 + (oR - e0) * (s <= sr ? s / sr : (len - s) / (len - sr || 1));
    // (look round 4) the granite's grain: a world noise on the light at every vertex, so each facet carries two or
    // three tones of the ramp in soft patches under the material's speckle
    const gr = (q) => (vnoise(q[0] * 1.3 + q[1] * 0.6, q[2] * 1.3 - q[1] * 0.6, 741) - 0.5) * 0.18 + (vnoise(q[0] * 3.1 - q[1], q[2] * 3.1 + q[1], 743) - 0.5) * 0.08;
    const P = st.map((p) => {
      const f = prof(p.s);
      const ob = 0.02 + f * 0.55, om = 0.02 + f * 0.9 + lip * 0.35, ot = f + lip;
      const nb = p.n, nm = faceN(p.mx, p.mz).n, nt = faceN(p.tx, p.tz).n;
      // dark joint cracks: the end stations sink to the ramp's floor, deep joints darker and wider
      const end = p.s < 0.02 || p.s > len - 0.02;
      const crackK = end ? ((p.s < 0.02 ? deepA : deepB) ? -0.42 : -0.3) : 0;
      const b = [p.x + nb[0] * ob, p.y - 0.04, p.z + nb[1] * ob];
      const m = [p.mx + nm[0] * om, p.my, p.mz + nm[1] * om];
      // the crease at the block's foot: a dark band about 0.14 m tall (the shadow under the tread below's lip)
      const cf = clamp(0.14 / (Math.hypot(m[0] - b[0], m[1] - b[1], m[2] - b[2]) || 1), 0.06, 0.35);
      const c = [b[0] + (m[0] - b[0]) * cf, b[1] + (m[1] - b[1]) * cf, b[2] + (m[2] - b[2]) * cf];
      const t = [p.tx + nt[0] * ot, p.ty, p.tz + nt[1] * ot];
      const k0 = [p.tx - nt[0] * 0.06, p.ty, p.tz - nt[1] * 0.06];
      // the snow: none at the joints; a pillow on the deep ledges (a lumpy rise to the front, rolled over the lip)
      const w = end ? 0 : snowAt(p.s);
      const h = pillow && w ? 0.05 + 0.1 * vnoise(p.tx * 2.3 + 1, p.tz * 2.3 - p.ty, 747) : 0;
      return {
        b, c, m, t, k: k0,
        pk: [k0[0], k0[1] + 0.015 * (h > 0), k0[2]],
        pt: [t[0] + nt[0] * 0.025 * (h > 0), t[1] + h, t[2] + nt[1] * 0.025 * (h > 0)],
        pf: [t[0] + nt[0] * 0.04 * (h > 0), t[1] - 0.05 * (h > 0), t[2] + nt[1] * 0.04 * (h > 0)],
        h, w,
        gb: gr(b), gm: gr(m), gt: gr(t),
        crackK,
        top: p.top,
        s: p.s,
      };
    });
    for (let q = 0; q < P.length - 1; q++) {
      const A = P[q], B = P[q + 1];
      const right = (A.s + B.s) * 0.5 > sr;
      const nf = right ? NR : NL;
      const lo = 0.5 + comp(nf[0][1]) + jit, hi = 0.5 + comp(nf[1][1]) + jit;
      // the foot of the block a dark crease, the face in the grain's patches, the top a touch up
      const cb = (P_) => [lo - 0.24 + P_.crackK + P_.gb * 0.5, 0];
      const cc = (P_) => [lo - 0.2 + P_.crackK + P_.gb * 0.5, 0];
      const cc2 = (P_) => [lo - 0.03 + P_.crackK * 0.95 + P_.gb, 0];
      const cm = (P_) => [lo + P_.crackK * 0.9 + P_.gm, 0];
      const cm2 = (P_) => [hi + P_.crackK * 0.9 + P_.gm, 0];
      const ct = (P_) => [hi + 0.03 + P_.crackK * 0.8 + P_.gt, 0];
      quad(A.b, B.b, A.c, B.c, nf[0], cb(A), cb(B), cc(A), cc(B));
      quad(A.c, B.c, A.m, B.m, nf[0], cc2(A), cc2(B), cm(A), cm(B));
      quad(A.m, B.m, A.t, B.t, nf[1], cm2(A), cm2(B), ct(A), ct(B));
      // the tread: snow in broken lengths or a step of bare granite a little over the face; lit like the facet under
      // it (so the snow over the shade facet is a tone darker)
      const tn = norm3(tread[0] + nf[1][0] * 0.4, tread[1] + nf[1][1] * 0.4, tread[2] + nf[1][2] * 0.4);
      const tl = 0.52 + jit * 0.5;
      const ck = (P_) => [tl + P_.crackK * (P_.w ? 0.3 : 0.6) + (P_.w ? 0 : P_.gt * 0.5), P_.w];
      if (A.h > 0 || B.h > 0) {
        quad(A.pk, B.pk, A.pt, B.pt, tn, ck(A), ck(B), ck(A), ck(B));
        // the pillow's rolled front, a tone under its top
        const fn = norm3(nf[1][0] + tread[0] * 0.6, nf[1][1] + 0.6, nf[1][2] + tread[2] * 0.6);
        const cf2 = (P_) => [tl - 0.06, P_.w];
        quad(A.pf, B.pf, A.pt, B.pt, fn, cf2(A), cf2(B), cf2(A), cf2(B));
      } else {
        quad(A.k, B.k, A.t, B.t, tn, ck(A), ck(B), ck(A), ck(B));
      }
    }
    // a cornice on a lee clifftop (look round 3, R3-T2): where the course's top is the cliff's lip and the face looks
    // downwind, the plateau's snow rolls out over the top block as a lip with a shade band under its nose; always on
    // the high ground (the dome over the Hollow, the summit), in patches lower down
    {
      const hl = Math.hypot(N[0], N[2]) || 1;
      const ox = N[0] / hl, oz = N[2] / hl;
      const leeK = ox * WIND.x + oz * WIND.z;
      const tops = st.filter((p) => p.top).length / st.length;
      const y0 = st[0].ty;
      const want = y0 > 22 ? 0.15 : 0.35 + 0.4 * vnoise(st[0].tx * 0.08 + 5, st[0].tz * 0.08, 731);
      if (tops > 0.7 && leeK > want && len > 1.0) {
        const C = st.map((p, q) => {
          const f = clamp(p.s / 0.45) * clamp((len - p.s) / 0.45);
          const nose = (0.16 + 0.16 * vnoise(p.tx * 1.3, p.tz * 1.3, 733)) * f;
          const o = P[q].t;
          const bx = p.tx - ox * 0.45, bz = p.tz - oz * 0.45;
          return [
            [bx, heightAt(bx, bz) - 0.03, bz],
            [o[0] - ox * 0.12, p.ty + 0.05 + nose * 0.35, o[2] - oz * 0.12],
            [o[0] + ox * nose, p.ty + 0.02 + nose * 0.25, o[2] + oz * nose],
            [o[0] + ox * nose * 0.85, p.ty - 0.05 - nose * 0.55, o[2] + oz * nose * 0.85],
            [o[0] - ox * 0.03, p.ty - 0.08 - nose * 0.7, o[2] - oz * 0.03],
          ];
        });
        const WANT = [[0, 1, 0], [ox * 0.4, 1, oz * 0.4], [ox, 0.2, oz], [ox * 0.6, -0.8, oz * 0.6]];
        const CC = [[0.5, 1], [0.52, 1], [0.47, 1], [0.4, 1], [0.36, 1]];
        for (let q = 0; q < C.length - 1; q++) {
          for (let i = 0; i < 4; i++) {
            const a = C[q][i], b = C[q + 1][i], c = C[q][i + 1], d = C[q + 1][i + 1];
            e1.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
            e2.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
            v3.crossVectors(e1, e2).normalize();
            const w = WANT[i];
            if (v3.x * w[0] + v3.y * w[1] + v3.z * w[2] < 0) v3.negate();
            quad(a, b, c, d, [v3.x, v3.y, v3.z], CC[i], CC[i], CC[i + 1], CC[i + 1]);
          }
        }
        cornices++;
      }
    }
    // now and then a few icicles under a snowy tread's lip, where it stands well out
    if (snowy && rng.next() < 0.25) {
      const p = P[Math.min(P.length - 1, Math.max(0, Math.round(P.length / 2)))];
      const cnt = rng.int(1, 3);
      for (let c = 0; c < cnt; c++) {
        const u = rng.float(-0.3, 0.3);
        icicles.push({ x: p.t[0] - N[0] * 0.05 + T[0] * u, y: p.t[1] - 0.03, z: p.t[2] - N[2] * 0.05 + T[2] * u, ry: rng.float(0, Math.PI * 2), s: [0.06, rng.float(0.2, 0.6), 0.06], light: rng.float(-0.05, 0.05) });
      }
    }
    blocks++;
    if (snowy) snowyN++;
    return true;
  };

  // a dark slot behind a joint: a strip on the face from the plane up to the course's top, under both blocks' ends
  const slot = (x, z, y, n, n3, t, w, k, k2) => {
    const c = course(x, z, n, k, k2);
    if (!c) return;
    const o = 0.012;
    const hw = w * 0.5;
    const a = [x - t[0] * hw + n[0] * o, y - 0.04, z - t[1] * hw + n[1] * o];
    const b = [x + t[0] * hw + n[0] * o, y - 0.04, z + t[1] * hw + n[1] * o];
    const nt = faceN(c.tx, c.tz).n;
    const cc = [c.tx - t[0] * hw + nt[0] * o, c.ty + 0.02, c.tz - t[1] * hw + nt[1] * o];
    const d = [c.tx + t[0] * hw + nt[0] * o, c.ty + 0.02, c.tz + t[1] * hw + nt[1] * o];
    const dk = [0.06, 0];
    quad(a, b, cc, d, n3, dk, dk, dk, dk);
  };

  for (const ch of chains) {
    // smooth the marching squares' zigzag (the ends stay put)
    let pts = ch.pts;
    for (let pass = 0; pass < 2; pass++) {
      pts = pts.map((p, i) => (i === 0 || i === pts.length - 1 ? p : [0.25 * pts[i - 1][0] + 0.5 * p[0] + 0.25 * pts[i + 1][0], 0.25 * pts[i - 1][1] + 0.5 * p[1] + 0.25 * pts[i + 1][1]]));
    }
    // resample every 0.25 m
    {
      const out = [pts[0]];
      let carry = 0;
      for (let i = 1; i < pts.length; i++) {
        const [ax, az] = pts[i - 1], [bx, bz] = pts[i];
        const l = Math.hypot(bx - ax, bz - az);
        let t = 0.25 - carry;
        while (t <= l) {
          out.push([ax + ((bx - ax) * t) / l, az + ((bz - az) * t) / l]);
          t += 0.25;
        }
        carry = l - (t - 0.25);
      }
      if (out.length < 4) continue;
      pts = out;
    }
    const k = ch.k;
    // (look round 4) on a tight buttress every minor plane is left out and the course runs up to the next major one
    const P = pts.map(([x, z]) => {
      const tg = tightAt(x, z);
      return { x, z, y: heightAt(x, z), tg, ok: faceOk(x, z) > 0.42 && planeAt(x, z, k) && !(tg && minorAt(x, z, k)), k2: tg ? nextMajorAt(x, z, k) : nextAt(x, z, k) };
    });
    // walk the plane: runs of good points, cut into blocks at joints 1.5 to 3 m apart; a run ends off the granite, at a
    // crack's step, where the course above changes, or where the plane turns hard
    let i = 0;
    while (i < P.length - 1) {
      if (!P[i].ok || P[i].k2 > KMAX) { i++; continue; }
      // one run
      let j = i;
      while (j + 1 < P.length && P[j + 1].ok && P[j + 1].k2 === P[i].k2 && P[j + 1].tg === P[i].tg && Math.abs(P[j + 1].y - P[j].y) < 0.13) j++;
      if (j - i >= 3) {
        // cut the run into blocks; a joint's gap (and whether it is a deep slot) is shared by the blocks either side
        let a = i;
        let deepA = false, gapA = 0;
        while (a < j) {
          let b = Math.min(j, a + rng.int(6, 12));
          // a block also ends where the plane turns more than about 35 degrees from where it set out (on a tight
          // buttress about 60: its blocks wrap the nose, look round 4)
          const hx = P[Math.min(b, a + 2)].x - P[a].x, hz = P[Math.min(b, a + 2)].z - P[a].z;
          const hl = Math.hypot(hx, hz) || 1;
          const turnK = P[a].tg ? 0.5 : 0.82;
          for (let q = a + 2; q < b; q++) {
            const dx = P[q + 1].x - P[q].x, dz = P[q + 1].z - P[q].z;
            if ((dx * hx + dz * hz) / ((Math.hypot(dx, dz) || 1) * hl) < turnK) { b = q; break; }
          }
          // a short piece left at the run's end joins this block
          if (j - b < 3) b = j;
          const deepB = b < j && rng.next() < 0.18;
          const gapB = b < j ? (deepB ? rng.float(0.16, 0.28) : rng.float(0.05, 0.09)) : 0;
          // the block's points with arc lengths, the half gaps taken off both ends
          const Q = [];
          let s = 0;
          for (let q = a; q <= b; q++) {
            if (q > a) s += Math.hypot(P[q].x - P[q - 1].x, P[q].z - P[q - 1].z);
            Q.push({ x: P[q].x, z: P[q].z, s });
          }
          const total = s;
          const s0 = gapA * 0.5, s1 = total - gapB * 0.5;
          if (s1 - s0 > 0.6) {
            // re-base the arc lengths on the trimmed block (interpolated end points)
            const cut = [];
            const lerpAt = (sv) => {
              for (let q = 0; q < Q.length - 1; q++) {
                if (Q[q + 1].s >= sv) {
                  const t = clamp((sv - Q[q].s) / (Q[q + 1].s - Q[q].s || 1));
                  return { x: Q[q].x + (Q[q + 1].x - Q[q].x) * t, z: Q[q].z + (Q[q + 1].z - Q[q].z) * t };
                }
              }
              return { x: Q[Q.length - 1].x, z: Q[Q.length - 1].z };
            };
            const p0 = lerpAt(s0);
            cut.push({ ...p0, s: 0 });
            for (const q of Q) if (q.s > s0 + 0.02 && q.s < s1 - 0.02) cut.push({ x: q.x, z: q.z, s: q.s - s0 });
            const p1 = lerpAt(s1);
            cut.push({ ...p1, s: s1 - s0 });
            if (emitBlock(cut, k, P[i].k2, deepA, deepB) && P[i].tg) tallN++;
          }
          // the joint at b: a dark slot behind it
          if (b < j) {
            const p = P[b];
            const f = faceN(p.x, p.z);
            const tx = P[b + 1].x - P[b - 1].x, tz = P[b + 1].z - P[b - 1].z;
            const tl = Math.hypot(tx, tz) || 1;
            slot(p.x, p.z, p.y, f.n, f.n3, [tx / tl, tz / tl], gapB + 0.1, k, P[i].k2);
          }
          deepA = deepB;
          gapA = gapB;
          a = b;
        }
      }
      i = j + 1;
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeBoundingSphere();
  const mesh = new THREE.Mesh(g, M.ledge);
  mesh.name = 'terrain:cliffBlocks';
  return { mesh, icicles, tris: pos.length / 9, segs: blocks, cornices, snowy: snowyN, tall: tallN };
}

export const LEDGE_LEVEL = SUB;
