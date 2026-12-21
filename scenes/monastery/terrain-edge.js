import * as THREE from 'three';
import { LAYER_SHADOW } from '../../engine/core.js';
import { instances } from '../../engine/geo.js';
import { Rng, fbm, vnoise, ridged, hash2, smoothstep, clamp, lerp } from '../../engine/noise.js';
import * as L from './layout.js';
import { groundWeights, GROUND_SKY } from './terrain-surface.js';

// The peak's rim and what hangs below it:
//   - a snow cornice that overhangs the rim a little, with a ragged lower edge
//   - the cliff wall: the rim's cross-section (a firn band under the cornice, then grey-violet granite strata with
//     blue ice seams), with ledges and pocks
//   - the underside: an inverted, tiered rock mass with hanging spikes, tapering to a tip at y = -45
// (icicles and the snow on the strata ledges come from terrain-rocks.js, from the wall samples returned here)

const TAU = Math.PI * 2;
export const TIP_Y = -45;
export const TIP = { x: -2, z: -6 };

/** split a ring grid (N columns x K rows, column-major) into sector meshes so the camera culls what it cannot see */
function sectorMeshes(N, K, attrs, material, { sectors = 12, name = 'ring', shadow = true } = {}) {
  const out = [];
  const per = Math.ceil(N / sectors);
  for (let s0 = 0; s0 < N; s0 += per) {
    const cols = Math.min(per, N - s0) + 1;
    const g = new THREE.BufferGeometry();
    for (const [key, [arr, size]] of Object.entries(attrs)) {
      const sub = new Float32Array(cols * K * size);
      for (let c = 0; c < cols; c++) {
        const src = ((s0 + c) % N) * K * size;
        sub.set(arr.subarray(src, src + K * size), c * K * size);
      }
      g.setAttribute(key, new THREE.BufferAttribute(sub, size));
    }
    const idx = [];
    for (let c = 0; c < cols - 1; c++) {
      for (let k = 0; k < K - 1; k++) {
        const a = c * K + k, b = (c + 1) * K + k, cc = c * K + k + 1, d = (c + 1) * K + k + 1;
        idx.push(a, b, cc, b, d, cc);
      }
    }
    g.setIndex(idx);
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, material);
    m.name = `${name}:${s0}`;
    if (shadow) m.layers.enable(LAYER_SHADOW);
    out.push(m);
  }
  return out;
}

/** rim samples: { a, x, z, y, nx, nz (outward), rocky } */
export function rimSamples(n) {
  const cols = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    const [x, z] = L.rimPoint(a);
    cols.push({ a, x, z });
  }
  const w = {};
  for (let i = 0; i < n; i++) {
    const p = cols[(i - 1 + n) % n], q = cols[(i + 1) % n], c = cols[i];
    const tx = q.x - p.x, tz = q.z - p.z;
    const tl = Math.hypot(tx, tz);
    c.nx = tz / tl;
    c.nz = -tx / tl;
    if (c.nx * (c.x - L.CENTRE.x) + c.nz * (c.z - L.CENTRE.z) < 0) { c.nx = -c.nx; c.nz = -c.nz; }
    c.y = L.height(c.x, c.z);
    groundWeights(c.x - c.nx * 0.3, c.z - c.nz * 0.3, w);
    c.rocky = clamp(w.rock + w.scree * 0.5);
    c.fall = Math.hypot(c.x - L.FALL.x, c.z - L.FALL.z) < L.FALL.w * 0.6 ? 1 : 0;
  }
  return cols;
}

const TOP_ROWS = [0.08, 0.18, 0.3, 0.45, 0.62, 0.82, 1.05, 1.3, 1.58, 1.9, 2.25, 2.62, 3.0];
const LOW_ROWS = 38; // (look round 4: 26 before; the courses' light and crease need the rows)

function wallBottom(c) {
  const n1 = fbm(Math.cos(c.a) * 2 + 9, Math.sin(c.a) * 2, 3, 401);
  return Math.min(c.y - 7.5 - n1 * 2.4, -4.5 + (n1 - 0.5) * 2.6);
}

// (look round 4, R4-T2) the wall's courses: the stratum layer at depth d (the same field the offsets step on)
function wallLayer(c, d, D) {
  const ca = Math.cos(c.a), sa = Math.sin(c.a);
  const firnD = 1.1 + vnoise(ca * 9 + 3, sa * 9, 403) * 0.7;
  const tall = smoothstep(8, 30, D);
  // (the layers wander less round the rim than round 3's, so the courses read level, not as diagonal smears)
  const u = (d - firnD) / (1.0 + vnoise(ca * 4, sa * 4 + 7, 407) * 1.3 + tall * 1.1) + vnoise(ca * 6 + 1, sa * 6, 409) * 1.1;
  return { firnD, tall, lay: Math.floor(u), fr: u - Math.floor(u) };
}

// (look round 4, R4-T2) a few deep slots down the wall: in about a third of 8 m bins, one 0.6 to 1 m wide, from under
// the firn most of the way down. Returns 0..1 across the slot
function wallSlot(a) {
  const BIN = 8 / (Math.PI * 2 * 45); // about 8 m of a 45 m rim, as a fraction of the turn
  const u = a / (Math.PI * 2) / BIN;
  const b = Math.floor(u);
  if (hash2(b, 5, 461) > 0.45) return 0;
  const centre = 0.2 + hash2(b, 7, 463) * 0.6, half = (0.04 + hash2(b, 9, 465) * 0.035);
  const f = Math.abs(u - b - centre) / half;
  return f >= 1 ? 0 : 1 - f * f;
}

/** outward offset of the wall at column c and depth d (negative: recessed under the rim) */
function wallOffset(c, d, D) {
  const a = c.a;
  const ca = Math.cos(a), sa = Math.sin(a);
  if (d < 0.05) return -0.03;
  // firn under the cornice: tucked in, gently uneven
  const { firnD, tall, lay } = wallLayer(c, d, D);
  const firn = -0.16 + (vnoise(ca * 60, sa * 60 + d * 2.2, 405) - 0.5) * 0.12;
  if (d < firnD) return firn;
  // granite: strata ledges (each layer its own step), ribs, pocks; taller walls get bigger relief
  const step = ((hash2(lay, 3, 411) - 0.5) * 0.7 + (hash2(lay, Math.floor(a * 9), 413) - 0.5) * 0.28) * (1 + tall * 1.6);
  const rib = (ridged(ca * 7 + 5, sa * 7 + 2, 3, 415) - 0.45) * (1.0 + tall * 1.9);
  const pock = (vnoise(ca * 40 + d * 0.7, sa * 40, 417) - 0.5) * 0.32;
  const k = smoothstep(firnD, firnD + 0.5, d);
  const tuck = -smoothstep(D - 2.5, D, d) * 0.7;
  const slot = wallSlot(a) * smoothstep(firnD + 0.2, firnD + 0.8, d) * (1 - smoothstep(D * 0.6, D * 0.85, d)) * 1.5;
  return lerp(firn, step + rib + pock, k) + tuck - slot;
}

/** wall band weights at column c, depth d: [firn, granite, pale granite, ice seam] */
function wallBands(c, d, out) {
  const ca = Math.cos(c.a), sa = Math.sin(c.a);
  const n = vnoise(ca * 22 + 1, sa * 22, 421);
  const n2 = vnoise(ca * 70, sa * 70 + d * 3, 423);
  let firn = 0, gr = 1, pale = 0, ice = 0;
  const paint = (k, cov) => {
    cov = clamp(cov);
    firn *= 1 - cov; gr *= 1 - cov; pale *= 1 - cov; ice *= 1 - cov;
    if (k === 0) firn += cov; else if (k === 1) gr += cov; else if (k === 2) pale += cov; else ice += cov;
  };
  // (look round 4, R4-T2) pale granite on whole courses (one in three or so, by the stratum layer the offsets step
  // on), so the wall reads as banded courses rather than a smear of wandering bands
  const D = c.y - c.yb;
  const { firnD: fd, lay } = wallLayer(c, d, D);
  if (d > fd) paint(2, hash2(lay, 1, 467) > 0.66 ? 1 : 0);
  // ice seams: only a thin one or two under the firn now (they read as teal specks lower down), more by the Fall
  const seam = Math.abs(Math.sin((d + n * 2.4) * 2.3 + sa * 3.1));
  paint(3, smoothstep(0.95, 0.99, 1 - seam + (n2 - 0.5) * 0.03 + c.fall * 0.08) * (1 - smoothstep(2.5, 4, d)));
  // the firn band under the cornice (thicker on gentle snowy rims, thin under rocky ones)
  const firnD = (0.9 + n * 0.6 + (n2 - 0.5) * 0.2) * (1 - c.rocky * 0.6);
  paint(0, 1 - smoothstep(firnD - 0.25, firnD + 0.25, d));
  out[0] = firn; out[1] = gr; out[2] = pale; out[3] = ice;
  return out;
}

/** The wall, the cornice and the underside. Returns { group, cols, bottom, offsetAt(angle, depth), under, ledges } */
export function buildWall(M, { columns = 900, meshHeight } = {}) {
  const cols = rimSamples(columns);
  const N = cols.length;
  const K = TOP_ROWS.length + LOW_ROWS;
  const pos = new Float32Array(N * K * 3);
  const spl = new Float32Array(N * K * 4);
  const shade = new Float32Array(N * K * 3);
  const depthAt = (c, k) => {
    if (k < TOP_ROWS.length) return TOP_ROWS[k];
    const D = c.y - c.yb;
    const t = (k - TOP_ROWS.length + 1) / LOW_ROWS;
    return lerp(TOP_ROWS[TOP_ROWS.length - 1], D, t);
  };
  const bands = [0, 0, 0, 0];
  const ledges = []; // proud strata (offset jumps out): snow and icicles sit on them (terrain-rocks.js)
  for (let i = 0; i < N; i++) {
    const c = cols[i];
    c.yb = wallBottom(c);
    const D = c.y - c.yb;
    let prev = null;
    for (let k = 0; k < K; k++) {
      const d = depthAt(c, k);
      const o = wallOffset(c, d, D);
      const v = (i * K + k) * 3;
      pos[v] = c.x + c.nx * o;
      pos[v + 1] = c.y - d;
      pos[v + 2] = c.z + c.nz * o;
      wallBands(c, d, bands);
      spl.set(bands, (i * K + k) * 4);
      const ref = -0.12 + (d > 2.4 ? 0.05 : 0);
      let lt = clamp((o - ref) * 0.15, -0.1, 0.08);
      if (d < 0.35) lt -= 0.1 * (1 - d / 0.35); // in the cornice's shade
      // (look round 4) the granite a little darker, the slots dark
      if (d > 1.2) lt -= 0.04 + wallSlot(c.a) * 0.4 * smoothstep(1.4, 2.2, d) * (1 - smoothstep(D * 0.55, D * 0.85, d));
      // each course lit along its top (the lip) and darker towards its foot (the crease over the next)
      { const ly = wallLayer(c, d, D); if (d > ly.firnD + 0.3) lt += 0.07 - ly.fr * 0.16; }
      shade[(i * K + k) * 3] = 0.5 + lt;
      if (prev !== null && i % 3 === 0 && d > 1.2 && d < Math.min(D - 1, 14) && prev - o > 0.28) ledges.push({ i, x: c.x + c.nx * prev, y: c.y - depthAt(c, k - 1), z: c.z + c.nz * prev, nx: c.nx, nz: c.nz, a: c.a, w: prev - o });
      prev = o;
    }
  }
  const nrm = new Float32Array(N * K * 3);
  {
    const P = (i, k) => {
      const b = (((i + N) % N) * K + k) * 3;
      return [pos[b], pos[b + 1], pos[b + 2]];
    };
    for (let i = 0; i < N; i++) {
      for (let k = 0; k < K; k++) {
        const a = P(i + 1, k), b = P(i - 1, k);
        const c = P(i, Math.max(0, k - 1)), d = P(i, Math.min(K - 1, k + 1));
        const tx = a[0] - b[0], ty = a[1] - b[1], tz = a[2] - b[2];
        const ux = c[0] - d[0], uy = c[1] - d[1], uz = c[2] - d[2];
        let nx = ty * uz - tz * uy, ny = tz * ux - tx * uz, nz = tx * uy - ty * ux;
        const l = Math.hypot(nx, ny, nz) || 1;
        nx /= l; ny /= l; nz /= l;
        const col = cols[i];
        if (nx * col.nx + nz * col.nz < 0) { nx = -nx; ny = -ny; nz = -nz; }
        const v = (i * K + k) * 3;
        nrm[v] = nx; nrm[v + 1] = ny; nrm[v + 2] = nz;
      }
    }
  }
  const group = new THREE.Group();
  group.name = 'terrain:edge';
  // the wall's winding faces outward whichever way the ring runs: draw both sides only if the ring runs clockwise
  for (const m of sectorMeshes(N, K, { position: [pos, 3], normal: [nrm, 3], aSplat: [spl, 4], color: [shade, 3] }, M.wall, { name: 'terrain:wall' })) group.add(m);

  // ---- the snow cornice --------------------------------------------------------------------------
  {
    const lp = [];
    const quad = (a, b, c, d) => lp.push(...a, ...b, ...c, ...a, ...c, ...d);
    const pts = [];
    for (let i = 0; i < N; i++) {
      const c = cols[i];
      const rough = vnoise(Math.cos(c.a) * 90, Math.sin(c.a) * 90, 431);
      const jag = hash2(i, 7, 433);
      const over = (0.22 + rough * 0.2) * (c.rocky > 0.6 ? 0.4 : 1) * (c.fall ? 0.3 : 1);
      const drop = (0.32 + rough * 0.2 + (jag > 0.78 ? 0.14 : 0) + (jag < 0.1 ? -0.08 : 0)) * (c.rocky > 0.6 ? 0.55 : 1);
      c.over = over;
      c.drop = drop;
      const ix = c.x - c.nx * 0.45, iz = c.z - c.nz * 0.45;
      const iy = meshHeight(ix, iz) + 0.012;
      pts.push({
        p0: [ix, iy, iz],
        p1: [c.x + c.nx * over * 0.7, c.y + 0.05, c.z + c.nz * over * 0.7],
        p2: [c.x + c.nx * over, c.y - 0.02 - drop * 0.25, c.z + c.nz * over],
        p3: [c.x + c.nx * (over * 0.85), c.y - drop, c.z + c.nz * (over * 0.85)],
        p4: [c.x - c.nx * 0.14, c.y - drop + 0.03, c.z - c.nz * 0.14],
      });
    }
    for (let i = 0; i < N; i++) {
      const A = pts[i], B = pts[(i + 1) % N];
      quad(A.p0, B.p0, B.p1, A.p1);
      quad(A.p1, B.p1, B.p2, A.p2);
      quad(A.p2, B.p2, B.p3, A.p3);
      quad(A.p3, B.p3, B.p4, A.p4);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
    g.computeVertexNormals();
    // make the normals face out and up (the ring may run either way)
    {
      const nn = g.attributes.normal, p = g.attributes.position;
      let flip = 0;
      for (let v = 0; v < p.count; v += 6) {
        const c = cols[Math.floor(v / 24) % N];
        flip += nn.getX(v) * c.nx + nn.getZ(v) * c.nz + nn.getY(v) > 0 ? 1 : -1;
      }
      if (flip < 0) {
        for (let v = 0; v < nn.count; v++) nn.setXYZ(v, -nn.getX(v), -nn.getY(v), -nn.getZ(v));
        const arr = p.array;
        for (let t = 0; t < arr.length; t += 9) for (let q = 0; q < 3; q++) { const tmp = arr[t + 3 + q]; arr[t + 3 + q] = arr[t + 6 + q]; arr[t + 6 + q] = tmp; }
      }
    }
    const p = g.attributes.position;
    const s1 = new Float32Array(p.count * 4), s2 = new Float32Array(p.count * 4), col = new Float32Array(p.count * 3);
    const w = {};
    for (let v = 0; v < p.count; v++) {
      const x = p.getX(v), z = p.getZ(v);
      const [rx, rz] = L.rimPoint(Math.atan2(z - L.CENTRE.z, x - L.CENTRE.x));
      const ix = rx + (L.CENTRE.x - rx) * 0.012, iz = rz + (L.CENTRE.z - rz) * 0.012;
      groundWeights(ix, iz, w);
      // the cornice is snow (a rocky rim keeps a thin crust of it); paths and stone end before the lip
      const snow = w.snow + w.packed + w.stone + w.ice + w.scoured;
      s1.set([snow, w.crust, 0, 0], v * 4);
      s2.set([w.rock * 0.6, w.scree, 0, 0], v * 4);
      const ny = g.attributes.normal.getY(v);
      col[v * 3] = 0.5 + (ny < 0.5 ? -0.2 : ny < 0.85 ? -0.06 : 0) + GROUND_SKY.comp * (1 - ny);
    }
    g.setAttribute('aSplat', new THREE.BufferAttribute(s1, 4));
    g.setAttribute('aSplat2', new THREE.BufferAttribute(s2, 4));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const lip = new THREE.Mesh(g, M.ground);
    lip.name = 'terrain:cornice';
    lip.layers.enable(LAYER_SHADOW);
    group.add(lip);
  }

  // ---- underside -----------------------------------------------------------------------------------
  const bottom = [];
  for (let i = 0; i < N; i++) {
    const v = (i * K + K - 1) * 3;
    bottom.push([pos[v], pos[v + 1], pos[v + 2]]);
  }
  const under = buildUnderside(bottom, cols, M);
  group.add(under.mesh);

  const offsetAt = (a, d) => {
    const i = ((Math.round((a / TAU) * N) % N) + N) % N;
    const c = cols[i];
    return wallOffset(c, d, c.y - c.yb);
  };
  return { group, cols, bottom, offsetAt, under, ledges, tris: (N * (K - 1) * 2) + N * 8 };
}

// tiers of the underside: [fraction of the way down, radius scale]. Steep bands near the rim with inward shelves
// between, then a tapering root to the tip (a craggier, longer root than Homestead's: the peak's keel)
const TIERS = [
  [0.0, 1.0], [0.05, 0.985], [0.11, 0.965], [0.13, 0.925], [0.21, 0.905], [0.28, 0.87], [0.3, 0.82], [0.4, 0.79], [0.47, 0.73],
  [0.49, 0.665], [0.58, 0.6], [0.66, 0.51], [0.69, 0.42], [0.78, 0.32], [0.85, 0.22], [0.91, 0.13], [0.96, 0.055], [1.0, 0.0],
];

function buildUnderside(bottom, cols, M) {
  const N = bottom.length;
  const R = TIERS.length;
  const pos = new Float32Array(N * R * 3);
  for (let i = 0; i < N; i++) {
    const c = cols[i];
    const ca = Math.cos(c.a), sa = Math.sin(c.a);
    const [bx, by, bz] = bottom[i];
    const lobe = ridged(ca * 2.2 + 4, sa * 2.2 + 1, 3, 451);
    for (let j = 0; j < R; j++) {
      let [t, s] = TIERS[j];
      if (j > 0 && j < R - 1) {
        t = clamp(t + (vnoise(ca * 5 + j * 1.7, sa * 5, 453) - 0.5) * 0.05 + (lobe - 0.5) * 0.06 * t, 0.01, 0.99);
        s *= 1 + (vnoise(ca * 13 + j, sa * 13 - j, 455) - 0.5) * 0.13 + (ridged(ca * 16 + j * 0.3, sa * 16, 2, 457) - 0.5) * 0.09;
      }
      const y = lerp(by, TIP_Y, t) - (lobe - 0.5) * 3 * Math.sin(t * Math.PI);
      const v = (i * R + j) * 3;
      pos[v] = TIP.x + (bx - TIP.x) * s;
      pos[v + 1] = j === 0 ? by : y;
      pos[v + 2] = TIP.z + (bz - TIP.z) * s;
    }
  }
  const nrm = new Float32Array(N * R * 3);
  for (let i = 0; i < N * R; i++) nrm[i * 3 + 1] = -1;
  const mesh = new THREE.Group();
  mesh.name = 'terrain:under';
  for (const m of sectorMeshes(N, R, { position: [pos, 3], normal: [nrm, 3] }, M.under, { name: 'terrain:under', shadow: false })) mesh.add(m);
  return { mesh, tiersAt: (i, j) => [pos[(i * R + j) * 3], pos[(i * R + j) * 3 + 1], pos[(i * R + j) * 3 + 2]], R, N };
}

// ---- hanging spikes under the peak ----------------------------------------------------------------

function spikeGeo(seed, sides = 7, rings = 7) {
  const rng = new Rng(seed);
  const pts = [];
  for (let j = 0; j <= rings; j++) {
    const t = j / rings;
    const r = j === rings ? 0 : Math.pow(1 - t, 0.85) * (1 + rng.float(-0.12, 0.12));
    const ox = rng.float(-0.08, 0.08) * t, oz = rng.float(-0.08, 0.08) * t;
    const ring = [];
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * TAU + seed;
      const k = r * (1 + (hash2(i, j, seed) - 0.5) * 0.35);
      ring.push([Math.cos(a) * k + ox, -t, Math.sin(a) * k + oz]);
    }
    pts.push(ring);
  }
  const p = [];
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < sides; i++) {
      const a = pts[j][i], b = pts[j][(i + 1) % sides], c = pts[j + 1][i], d = pts[j + 1][(i + 1) % sides];
      p.push(...a, ...b, ...c, ...b, ...d, ...c);
    }
  }
  for (let i = 0; i < sides; i++) {
    const a = pts[0][i], b = pts[0][(i + 1) % sides];
    p.push(0, 0, 0, ...b, ...a);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.computeVertexNormals();
  return g;
}

export function buildSpikes(under, M, rng) {
  const geos = [0, 1, 2, 3].map((k) => spikeGeo(3 + k * 11));
  const items = [[], [], [], []];
  const { N, R } = under;
  const shelves = [3, 4, 6, 7, 9, 10, 12, 13, 14];
  for (let n = 0; n < 52; n++) {
    const j = shelves[rng.int(0, shelves.length - 1)];
    const i = rng.int(0, N - 1);
    const [x, y, z] = under.tiersAt(i, j);
    const depth = TIP_Y - y;
    const len = clamp(rng.float(3, 11) * (1 - j / R) + 2, 2, Math.max(2.5, -depth * 0.9 + 4));
    const rad = rng.float(1.1, 3.3) * (1 - (j / R) * 0.6);
    const cx = TIP.x + (x - TIP.x) * 0.96, cz = TIP.z + (z - TIP.z) * 0.96;
    items[n % 4].push({ x: cx, y: y + 0.6, z: cz, ry: rng.float(0, TAU), s: [rad, len, rad * rng.float(0.8, 1.2)] });
  }
  const g = new THREE.Group();
  g.name = 'terrain:spikes';
  items.forEach((list, k) => list.length && g.add(instances(geos[k], M.under, list, { name: `terrain:spike${k}`, castShadow: false })));
  return g;
}
