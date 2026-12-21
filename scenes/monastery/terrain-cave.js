import * as THREE from 'three';
import { LAYER_SHADOW } from '../../engine/core.js';
import { Rng, vnoise, hash2, smoothstep, clamp, lerp } from '../../engine/noise.js';
import * as L from './layout.js';

// The Yeti's Hollow (look round 1, T3): a carved arch growing out of the cliff over the pocket the plan cuts
// (layout.js CAVE), instead of a boulder on a ledge. One hood of granite in the cave's own frame (local x across the
// mouth, y up from the floor, z out of the cave along CAVE.dir):
//   - the inside: a vault from the mouth back to a rounded back wall, in the deep blue-violet cave ramp, so the
//     sleeping yeti and his hay read as a pale shape in a dark mouth
//   - the front: the arch's face, a ring of stratified rock round the mouth (proud and recessed bands every 0.6 to
//     0.9 m, the 'blocks' pattern on top), with a rolled snow lip along its top edge and icicles hanging from it
//   - the outside: the hood's back and flanks rising into the cliff behind (its north-east flank is buried in the
//     massif, the south-west one stands on the Hollow's terrace as a buttress), snow on every ledge and on the top
// The pocket's ground (its floor and low walls) is darkened per vertex by caveDark (terrain.js aoAt).

const C = L.CAVE;
const DIR = { x: C.dir[0], z: C.dir[1] };
const ACROSS = { x: C.dir[1], z: -C.dir[0] }; // local +x (three.js rotation.y = atan2(dir.x, dir.z))
const LEN = Math.hypot(C.back.x - C.mouth.x, C.back.z - C.mouth.z);

// the hood's measures (local, metres)
const S_FRONT = 0.35; // the arch's face, a little proud of the mouth point
const S_VAULT = -LEN; // where the vault's straight run ends and the rounded back begins
const S_BACK = -LEN - 1.6; // the back wall's deepest point
const S_OUT = -LEN - 4.6; // the hood's outside runs this far back (well into the summit plateau, look round 2)
const PHI0 = -0.26; // the arch's feet go a little under the floor
const TOP = 30.58 - C.floorY; // the hood's top meets the massif's (30.6)

/** the cave's frame at (x, z): s along CAVE.dir (out of the cave, 0 at the mouth), t across (local x) */
export function caveLocal(x, z) {
  const dx = x - C.mouth.x, dz = z - C.mouth.z;
  return { s: dx * DIR.x + dz * DIR.z, t: dx * ACROSS.x + dz * ACROSS.z };
}

/** 0..1: how far into the cave's dark the ground at (x, z) lies (the floor and the pocket's walls under the hood) */
export function caveDark(x, z) {
  const { s, t } = caveLocal(x, z);
  if (s > 1.4 || s < S_BACK - 1.5 || Math.abs(t) > C.hw + 2) return 0;
  const inS = 1 - smoothstep(-0.7, 0.9, s);
  const inT = 1 - smoothstep(C.hw - 0.1, C.hw + 1.2, Math.abs(t));
  const deep = smoothstep(0.2, -3.2, s);
  // (look round 2) only the pocket itself: the plateau round its rounded back end stays snow, so where the hood's
  // top dives under the plateau no dark ground shows through
  const up = smoothstep(C.h + 0.8, C.h + 2.2, L.height(x, z) - C.floorY);
  return inS * inT * (0.6 + 0.4 * deep) * (1 - up);
}

// the inside's half width and height along the cave (they shrink a little towards the back)
function inner(s) {
  const u = clamp((S_FRONT - s) / (S_FRONT - S_VAULT));
  return { a: C.hw * (1.03 - 0.1 * u), b: C.h * (1 - 0.16 * u) };
}

// strata: bands 0.6 to 0.9 m high, each proud or recessed by its own amount
function band(y) {
  const k = Math.floor((y + 0.3) / 0.74);
  const f = (y + 0.3) / 0.74 - k;
  // the step between two bands takes the top 15% of the band (a ledge where the band above is recessed)
  const a = hash2(k, 5, 611) - 0.5, b = hash2(k + 1, 5, 611) - 0.5;
  return lerp(a, b, smoothstep(0.85, 1.0, f));
}

/** Build the hood. Returns { group, icicles: [items in world space], colliders: [{ x, z, r }], tris } */
export function buildCave(M, { seed = 77 } = {}) {
  const rng = new Rng(seed);
  const NP = 40; // around the arch
  const phiAt = (j) => lerp(PHI0, Math.PI - PHI0, j / NP);
  const lump = (x, y, z, k) => (vnoise(x * 1.1 + k, y * 1.3 + z * 0.9, 621 + k) - 0.5);

  // ---- the inside: straight vault rings, then the rounded back ----
  const innerRows = [];
  const NS = 12, NB = 6;
  for (let i = 0; i <= NS + NB; i++) {
    let s, a, b;
    if (i <= NS) {
      s = lerp(S_FRONT, S_VAULT, i / NS);
      ({ a, b } = inner(s));
    } else {
      const u = (i - NS) / NB;
      s = lerp(S_VAULT, S_BACK, u);
      const k = Math.sqrt(Math.max(0, 1 - u * u));
      ({ a, b } = inner(S_VAULT));
      a *= Math.max(k, 0.02);
      b *= Math.max(k, 0.02);
    }
    const row = [];
    // (look round 4, R4-T3) the mouth is lumpy and a little lopsided (the cliff side's shoulder higher, a broad bulge
    // and a few chips round the rim), fading back into the vault over the first three rings
    const fade = clamp(1 - i / 3);
    for (let j = 0; j <= NP; j++) {
      const f = phiAt(j);
      const w = 1 + lump(Math.cos(f) * 2, Math.sin(f) * 2, s * 0.8, 1) * 0.2 + band(b * Math.sin(f)) * 0.05
        + fade * ((vnoise(f * 1.7 + 3, 0.5, 671) - 0.5) * 0.24 + (hash2(j, 3, 673) - 0.5) * 0.07);
      row.push([a * Math.cos(f) * w, b * Math.sin(f) * w * (1 + fade * 0.1 * Math.cos(f)), s]);
    }
    innerRows.push(row);
  }

  // ---- the outside (look round 2, R2-T3): a brow of granite growing out of the massif rather than a block. The top is
  // lumpy and ridged and stands a little proud of the summit plateau over the mouth, then sinks under the plateau's
  // snow from 8 m back (no seam, no notch); the upper face leans out over the mouth as a brow; the flanks come down in
  // stepped strata (a ledge, then a riser, every 0.8 m), the buttress side (south-west, local -x) swelling over the
  // Hollow's terrace near the mouth and drawing back to the plateau's edge deeper in, so it never overhangs the low
  // ground behind as a box; its foot runs down to the ground wherever the ground falls away ----
  const outerAt = (s, f) => {
    const { a } = inner(Math.max(s, S_VAULT));
    const back = Math.max(0, S_FRONT - s);
    const sw = Math.cos(f) < 0;
    const sf = Math.max(0, Math.sin(f));
    // rounded shoulders, the buttress side's lower than the cliff side's (the rock steps down to the south-west)
    // deep in (over the slot's rounded back end) the top runs flat and wide, so it covers the end of the cut
    const deep = smoothstep(-4, -7.5, s);
    let yn = (1 - Math.pow(1 - Math.min(1, sf * (1.12 + 0.6 * deep)), 2.2)) * (1 - 0.22 * (1 - deep) * Math.max(0, -Math.cos(f)));
    // the cliff side (local +x) behind the face runs on flat into the summit plateau (the ground there is at the
    // clifftop), so no crease shows where the two meet; its wall is buried in the plateau
    const cliffFlat = Math.cos(f) > 0 ? smoothstep(-0.3, -1.8, s) * smoothstep(0.0, 0.35, Math.cos(f)) : 0;
    yn = Math.max(yn, cliffFlat);
    const swOut = 1.6 + Math.min(back, 3) * 0.22 - Math.max(0, back - 6) * 0.35;
    const ao = a + (sw ? swOut : 1.45 + back * 0.15) + (1 - yn) * (sw ? 1.7 : 0.35);
    const y = f < 0 || f > Math.PI ? Math.sin(f) * 1.2 : TOP * yn;
    // stepped strata down the flanks: further out at every step, a hand of jitter per step and stretch of the hood
    const dn = Math.max(0, TOP - y);
    const kS = Math.floor(dn / 0.8), fr = dn / 0.8 - kS;
    const stepOut = ((kS + smoothstep(0.72, 0.96, fr)) * (sw ? 0.22 : 0.1) + (hash2(kS, Math.floor(s / 1.7), 655) - 0.5) * 0.2) * smoothstep(0.3, 1.2, dn);
    let x = (ao + stepOut) * Math.cos(f);
    const rel = sw ? 1.5 : 1;
    x *= 1 + (lump(x, y, s, 3) * 0.07 + (lump(y * 1.6, s * 1.3, 0, 11) - 0.2) * 0.05) * rel;
    // (look round 2) the outline wobbles by half a metre over a few metres of height, so the face's sides are torn rock
    x += lump(y * 0.55, s * 0.4, 0, 15) * 1.1 * smoothstep(0.5, 2, y);
    // the top: lumps and ridges (always a little over the plateau where they meet, so no dark seam shows), sinking
    // under the summit's snow from 8 m back
    const topK = smoothstep(0.55, 1.0, yn);
    const ridge = 1 - Math.abs(vnoise(x * 0.45 + 7, s * 0.85 + x * 0.25, 657) * 2 - 1);
    // over the plateau itself (the ground under this point at the clifftop, not the slot) the top dives under the
    // plateau's snow towards the cliff side: no crease, no notch, no ridge standing proud to throw a pit of shadow
    // (the lowest ground within 1.2 m, so the vertices next to the slot's rim keep covering it)
    let gmin = Infinity;
    for (const [du, dv] of [[0, 0], [1.2, 0], [-1.2, 0], [0, 1.2], [0, -1.2]]) {
      const lx = x + du, ls = s + dv;
      gmin = Math.min(gmin, L.height(C.mouth.x + ACROSS.x * lx + DIR.x * ls, C.mouth.z + ACROSS.z * lx + DIR.z * ls));
    }
    const onPlateau = cliffFlat * smoothstep(TOP - 0.5, TOP - 0.08, gmin - C.floorY);
    let yy = y + topK * (0.12 + 0.34 * ridge + lump(x * 0.9, 0, s, 5) * 0.28) * (1 - onPlateau);
    yy -= onPlateau * 0.4;
    yy -= smoothstep(-8.9, S_OUT, s) * 1.1 * topK;
    if (y > 1) yy += lump(x * 0.7, 0, s, 9) * 0.5 * smoothstep(1, 4, y) * (1 - topK);
    // the brow: the upper face leans out over the mouth
    const brow = smoothstep(C.h + 0.4, TOP, y) * 0.5;
    return [x, yy, s + brow];
  };
  const outerRows = [];
  const NO = 22;
  for (let i = 0; i <= NO; i++) {
    const s = lerp(S_FRONT, S_OUT, Math.pow(i / NO, 1.1));
    const row = [];
    for (let j = 0; j <= NP; j++) row.push(outerAt(s, phiAt(j)));
    outerRows.push(row);
  }
  // the buttress side's foot runs down to the ground where the ground falls away behind the terrace (the last three
  // columns, stepping out a little as they go down)
  for (let i = 1; i <= NO; i++) {
    const row = outerRows[i];
    for (const [j, k] of [[NP - 2, 0.35], [NP - 1, 0.7], [NP, 1]]) {
      const p = row[j];
      const wx = C.mouth.x + ACROSS.x * p[0] + DIR.x * p[2], wz = C.mouth.z + ACROSS.z * p[0] + DIR.z * p[2];
      const yg = L.height(wx, wz) - C.floorY - 0.6 * k;
      if (yg >= p[1]) continue;
      const ny = lerp(p[1], yg, k);
      p[0] -= (p[1] - ny) * 0.22;
      p[1] = ny;
    }
  }
  // close the hood's back end (deep in the plateau now; only its buttress corner can show)
  outerRows.push(outerRows[NO].map(([x, y, z]) => [x * 0.04, Math.min(y, Math.max(0, y * 0.9)), z - 0.25]));

  // ---- the front: the arch's face between the inside's first ring and the outside's, stepped in strata ----
  const NR = 16;
  const frontRows = [];
  for (let r = 0; r <= NR; r++) {
    const u = r / NR;
    const row = [];
    for (let j = 0; j <= NP; j++) {
      const p = innerRows[0][j], q = outerRows[0][j];
      const x = lerp(p[0], q[0], u), y = lerp(p[1], q[1], u), z0 = lerp(p[2], q[2], u);
      // proud and recessed bands (their steps catch snow or throw a dark line); both edges stay on the inside's and the
      // outside's first rings (no seams)
      const k = smoothstep(0, 0.12, u) * (1 - smoothstep(0.85, 1, u));
      // (look round 2) bigger, slower lumps: the face bulges and hollows like a weathered brow, not a cut slab
      const dz = (band(y) * 0.2 + lump(x, y, 0, 7) * 0.1 + lump(x * 0.45, y * 0.5, 0, 13) * 0.55 + 0.12) * k;
      row.push([x, y, z0 + dz]);
    }
    frontRows.push(row);
  }

  const group = new THREE.Group();
  group.name = 'terrain:cave';
  group.position.set(C.mouth.x, C.floorY, C.mouth.z);
  group.rotation.y = Math.atan2(DIR.x, DIR.z);
  let tris = 0;
  const sheet = (rows, mat, want, name, colorOf) => {
    const nr = rows.length, nc = rows[0].length;
    const pos = new Float32Array(nr * nc * 3);
    const col = new Float32Array(nr * nc * 3);
    for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) {
      const p = rows[i][j];
      pos.set(p, (i * nc + j) * 3);
      const c = colorOf ? colorOf(p, i, j) : [0.5, 0, 0];
      col.set(c, (i * nc + j) * 3);
    }
    const idx = [];
    for (let i = 0; i < nr - 1; i++) for (let j = 0; j < nc - 1; j++) {
      const a = i * nc + j, b = (i + 1) * nc + j, c = i * nc + j + 1, d = (i + 1) * nc + j + 1;
      idx.push(a, b, c, c, b, d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    // wind so the normals face `want` (a function of the point): flip the whole sheet if most disagree
    const n = g.attributes.normal;
    let agree = 0;
    for (let v = 0; v < n.count; v++) {
      const w = want(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]);
      agree += n.getX(v) * w[0] + n.getY(v) * w[1] + n.getZ(v) * w[2] > 0 ? 1 : -1;
    }
    if (agree < 0) {
      for (let t = 0; t < idx.length; t += 3) { const k = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = k; }
      g.setIndex(idx);
      g.computeVertexNormals();
    }
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, mat);
    m.name = name;
    m.layers.enable(LAYER_SHADOW);
    group.add(m);
    tris += idx.length / 3;
    return m;
  };
  // the inside faces the cave's axis; deeper is darker
  sheet(innerRows, M.caveIn, (x, y, z) => (z < S_VAULT ? [-x, 1.2 - y, S_VAULT + 0.8 - z] : [-x, Math.max(0.4, C.h * 0.4) - y, 0]), 'terrain:caveIn', (p) => [0.5 - smoothstep(S_FRONT, S_VAULT, p[2]) * 0.12 - (p[1] < 0.6 ? 0.05 : 0), 0, 0]);
  // the outside faces away from it
  sheet(outerRows, M.arch, (x, y) => [x, y - 0.3, 0], 'terrain:caveHood', (p) => [0.5 + (hash2(Math.round(p[0] * 3), Math.round(p[1] * 3), 631) - 0.5) * 0.06, 0, 0]);
  // the face looks out of the cave
  // (look round 2) the face stands in the cliff's notch, in shade most of the day: a step lighter than the shade ramp
  // alone and warmer on its bulges, so it reads as weathered granite round a dark mouth rather than a dark slab
  // (look round 4, R4-T3) the face is cut into blocks (below), so this sheet is what shows in their joints and round
  // the mouth: a darker inner rim (the first rows), a tone under the blocks elsewhere
  sheet(frontRows, M.arch, () => [0, 0, 1], 'terrain:caveFront', (p, r) => [(r <= 2 ? 0.34 + r * 0.03 : 0.47) + (hash2(Math.round(p[0] * 3), Math.round(p[1] * 3), 633) - 0.5) * 0.06 + lump(p[0] * 0.45, p[1] * 0.5, 0, 13) * 0.1, 0, 0]);

  // ---- the snow on top: a blanket over the hood's top and shoulders (the ground's own snow and light rules, so it runs
  // on into the massif's snow without a seam), its front edge rolled over the brow as an overhanging lip. Look round 2
  // (R2-T3): a ragged lid, not a slab: where its noise says so (more often down the shoulders, on the ridges and at the
  // lip) the sheet sinks under the rock, so the granite breaks through in patches and the edges come out torn; the lip
  // hangs further in some places than in others and is gone in a few ----
  {
    const cols = [];
    // (every column that reaches the top in any row: behind the face the cliff side runs on flat into the plateau)
    for (let j = 0; j <= NP; j++) if (outerRows.some((r) => r[j][1] > TOP * 0.6)) cols.push(j);
    const rows = [];
    for (let i = -2; i <= NO; i++) {
      const row = [];
      for (const j of cols) {
        const b = outerRows[Math.max(0, i)][j];
        const fat = 0.55 + 0.9 * vnoise(b[0] * 1.6 + 1, b[2] * 0.9, 641);
        // bare: high on the shoulders (the sheet's sides), on the brow's ridges, in patches over the top
        const hy = clamp((b[1] - TOP * 0.6) / (TOP * 0.4));
        const patch = vnoise(b[0] * 0.9 + 4, b[2] * 0.75 - 2, 643) * 0.7 + vnoise(b[0] * 2.3, b[2] * 2.1 + 5, 645) * 0.3;
        const bare = smoothstep(0.0, 0.12, (1 - hy) * 0.6 + (patch - 0.6) * 0.9 + (i < 1 ? 0.18 * (1 - fat) : 0));
        const sink = -0.3 * bare;
        // (the lip only where the face's own top is high; lower on the cliff side the sheet starts flat at the face)
        const lipK = smoothstep(TOP * 0.6, TOP * 0.75, outerRows[0][j][1]);
        if (i === -2) row.push([b[0] * 1.02, b[1] - (0.1 + 0.16 * fat) * lipK + sink, b[2] + (0.06 + 0.32 * fat * (1 - bare)) * lipK]);
        // (look round 4, R4-T3) a pillow: the sheet swells over the brow's first metres and rolls over the lip
        else if (i === -1) row.push([b[0] * 1.01, b[1] + (0.04 + 0.12 * fat * (1 - bare)) * lipK + sink, b[2] + (0.06 + 0.26 * fat * (1 - bare)) * lipK]);
        else row.push([b[0] * 1.01, b[1] + 0.06 + 0.06 * fat + (i <= 3 ? (0.16 - 0.035 * i) * fat * (1 - bare) * lipK : 0) + sink, b[2]]);
      }
      rows.push(row);
    }
    sheet(rows, M.drift, () => [0, 1, 0.4], 'terrain:caveSnow', (p, i) => [i === 0 ? 0.46 : 0.5, 0, 0]);
  }
  // ---- (look round 4, R4-T3) the face cut into blocks like every other cliff (terrain-cliffs.js): courses 0.8 to
  // 1.25 m tall across the face, cut by joints into blocks 0.9 to 2 m long, each standing a little proud of the face
  // (two facets meeting at an upright ridge, a dark crease at its foot, a tread on top); over the mouth the course's
  // lower edge follows the arch (a dark rim of the face sheet shows between). Snow only on a few deep treads, in short
  // lumpy lengths (round 3's three ruled strips are gone) ----
  {
    const pos = [], nor = [], col = [];
    const outer = frontRows[NR], mouth = frontRows[0];
    // the face's outer edge at height y on one side (sd -1 the buttress side, 1 the cliff side)
    const outX = (y, sd) => {
      let best = null;
      for (let j = 0; j < NP; j++) {
        const a = outer[j], b = outer[j + 1];
        if ((a[1] - y) * (b[1] - y) > 0) continue;
        const t = (y - a[1]) / (b[1] - a[1] || 1);
        const x = a[0] + (b[0] - a[0]) * t;
        if (Math.sign(x) === sd && (best === null || Math.abs(x) > Math.abs(best))) best = x;
      }
      return best;
    };
    // the top of the mouth (its lumpy ring) over x, or -Infinity beside it
    const mouthTop = (x) => {
      let best = -Infinity;
      for (let j = 0; j < NP; j++) {
        const a = mouth[j], b = mouth[j + 1];
        if ((a[0] - x) * (b[0] - x) > 0) continue;
        const t = (x - a[0]) / (b[0] - a[0] || 1);
        best = Math.max(best, a[1] + (b[1] - a[1]) * t);
      }
      return best;
    };
    // the face's depth at (x, y): from the front sheet itself (the three nearest of its points)
    const fpts = frontRows.flat();
    const faceZ = (x, y) => {
      const near = [[1e9, 0], [1e9, 0], [1e9, 0]];
      for (const q of fpts) {
        const d = (q[0] - x) ** 2 + (q[1] - y) ** 2;
        if (d < near[2][0]) {
          near[2] = [d, q[2]];
          near.sort((m, n) => m[0] - n[0]);
        }
      }
      let w = 0, z = 0;
      for (const [d, qz] of near) { const k = 1 / (Math.sqrt(d) + 0.05); w += k; z += qz * k; }
      return z / w;
    };
    const norm = (x, y, z) => { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };
    const quad = (a, b, c, d, n, ca, cb, cc, cd) => {
      // wound to face n
      const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const cx = e1[1] * e2[2] - e1[2] * e2[1], cy = e1[2] * e2[0] - e1[0] * e2[2], cz = e1[0] * e2[1] - e1[1] * e2[0];
      const flip = cx * n[0] + cy * n[1] + cz * n[2] < 0;
      const tri = (p, q, r, cp, cq, cr) => { pos.push(...p, ...q, ...r); nor.push(...n, ...n, ...n); col.push(...cp, 0, ...cq, 0, ...cr, 0); };
      if (!flip) { tri(a, b, c, ca, cb, cc); tri(c, b, d, cc, cb, cd); } else { tri(a, c, b, ca, cc, cb); tri(c, d, b, cc, cd, cb); }
    };
    const LT = 0.5 + 0.3 * 0.65 - 0.04; // the cliffs' light on a near-upright face (terrain-cliffs.js comp)
    const RIM = 0.32; // the dark rim left round the mouth
    const topY = Math.max(...outer.map((p) => p[1]));
    // the bedding: course boundaries 0.65 to 1.35 m apart, each dipping and wandering across the face (so the
    // courses are rough rock, not coursed masonry)
    const LV = [0.05];
    while (LV[LV.length - 1] < topY - 0.9) LV.push(LV[LV.length - 1] + rng.float(0.65, 1.35));
    LV[LV.length - 1] = Math.min(LV[LV.length - 1], topY - 0.15);
    const DIPS = LV.map((_, k) => (k ? rng.float(-0.07, 0.07) : 0));
    const bedY = (k, x) => (k === 0 ? LV[0] : LV[k] + DIPS[k] * x + (vnoise(x * 0.55 + k * 3.1, k * 1.7, 687) - 0.5) * 0.34);
    for (let kc = 0; kc < LV.length - 1; kc++) {
      const y0 = LV[kc], y1 = LV[kc + 1];
      const ym = (y0 + y1) * 0.5;
      // the span across the face at this course (the inward of its outline at the course's foot, middle and top)
      const xs = [y0 + 0.1, ym, y1 - 0.1].map((y) => [outX(y, -1), outX(y, 1)]);
      if (xs.some(([l, r]) => l === null || r === null)) continue;
      const xl = Math.max(...xs.map((q) => q[0])) + 0.12, xr = Math.min(...xs.map((q) => q[1])) - 0.12;
      // stations every 0.22 m; a station is good where the course clears the mouth by the rim
      const st = [];
      for (let x = xl; x <= xr + 1e-6; x += (xr - xl) / Math.max(1, Math.round((xr - xl) / 0.22))) {
        const yt = bedY(kc + 1, x);
        const yb = Math.max(bedY(kc, x), mouthTop(x) + RIM);
        st.push({ x, yb, yt, ok: yb < yt - 0.3 });
      }
      // runs of good stations, cut into blocks with 6 cm joints
      let i = 0;
      while (i < st.length) {
        if (!st[i].ok) { i++; continue; }
        let j = i;
        while (j + 1 < st.length && st[j + 1].ok) j++;
        let a = i;
        while (a < j) {
          let b = Math.min(j, a + rng.int(3, 10));
          if (j - b < 3) b = j;
          const xa = st[a].x + (a > i ? 0.03 : 0), xb = st[b].x - (b < j ? 0.03 : 0);
          if (xb - xa > 0.4) {
            const S = st.slice(a, b + 1).map((p, q, arr) => ({ ...p, x: q === 0 ? xa : q === arr.length - 1 ? xb : p.x }));
            const len = xb - xa;
            const sr = xa + len * rng.float(0.3, 0.7);
            const oR = rng.float(0.06, 0.18), lip = rng.float(0.04, 0.2), jit = rng.float(-0.06, 0.06);
            // some blocks sit a little low under the bed above (a dark crack over them)
            const jog = rng.next() < 0.4 ? rng.float(0.04, 0.12) : 0;
            const ta = Math.tan(rng.float(0.38, 0.52));
            const NLf = norm(-ta, 0.06, 1), NRf = norm(ta, 0.06, 1);
            const deep = oR + lip > 0.29 && y1 > C.h * 0.6;
            const s0 = xa + rng.float(0.15, 0.35), s1 = xb - rng.float(0.15, 0.35);
            const prof = (x) => 0.02 + (oR - 0.02) * (x <= sr ? (x - xa) / (sr - xa || 1) : (xb - x) / (xb - sr || 1));
            const gr = (x, y) => (vnoise(x * 1.4 + y * 0.5, y * 1.4 - x * 0.3, 681) - 0.5) * 0.16;
            const P = S.map((p) => {
              // rough rock, not masonry: rounded shoulders at the block's ends (the top drops, the front draws in) and a
              // ragged top edge
              const sh = 1 - clamp(Math.min(p.x - xa, xb - p.x) / 0.32);
              const y1 = p.yt - jog - sh * sh * 0.14 + (hash2(Math.round(p.x * 9), Math.round(p.yt * 7), 689) - 0.5) * 0.07;
              const f = prof(p.x) * (1 - sh * 0.5);
              const zb = faceZ(p.x, p.yb) + 0.02 + f * 0.6, zt = faceZ(p.x, y1) + f + lip * (1 - sh * 0.6);
              const end = p.x - xa < 0.02 || xb - p.x < 0.02;
              const ck = end ? -0.3 : 0;
              const w = deep && !end && p.x >= s0 && p.x <= s1 ? 1 : 0;
              const h = w ? 0.05 + 0.09 * vnoise(p.x * 2.1, y1 * 3, 683) : 0;
              const yc = p.yb + Math.min(0.13, (y1 - p.yb) * 0.25);
              return {
                x: p.x, ck, w, h,
                b: [p.x, p.yb, zb], c: [p.x, yc, zb + (zt - zb) * ((yc - p.yb) / (y1 - p.yb))], t: [p.x, y1, zt],
                k: [p.x, y1 + 0.01 + h * 0.2, faceZ(p.x, y1) - 0.05], pt: [p.x, y1 + h, zt + 0.02 * (h > 0)], pf: [p.x, y1 - 0.05 * (h > 0), zt + 0.035 * (h > 0)],
                gb: gr(p.x, p.yb), gt: gr(p.x, y1),
              };
            });
            for (let q = 0; q < P.length - 1; q++) {
              const A = P[q], B = P[q + 1];
              const nf = (A.x + B.x) * 0.5 > sr ? NRf : NLf;
              const lo = LT + jit;
              quad(A.b, B.b, A.c, B.c, nf, [lo - 0.24 + A.ck + A.gb * 0.5, 0], [lo - 0.24 + B.ck + B.gb * 0.5, 0], [lo - 0.2 + A.ck, 0], [lo - 0.2 + B.ck, 0]);
              quad(A.c, B.c, A.t, B.t, norm(nf[0], nf[1] + 0.08, nf[2]), [lo - 0.03 + A.ck + A.gb, 0], [lo - 0.03 + B.ck + B.gb, 0], [lo + 0.03 + A.ck * 0.8 + A.gt, 0], [lo + 0.03 + B.ck * 0.8 + B.gt, 0]);
              const tn = norm(nf[0] * 0.4, 1, 0.18 + nf[2] * 0.4);
              const tl = 0.52 + jit * 0.5;
              if (A.w || B.w) {
                quad(A.k, B.k, A.pt, B.pt, tn, [tl, A.w], [tl, B.w], [tl, A.w], [tl, B.w]);
                quad(A.pf, B.pf, A.pt, B.pt, norm(nf[0], 0.6, nf[2] + 0.4), [tl - 0.06, A.w], [tl - 0.06, B.w], [tl - 0.06, A.w], [tl - 0.06, B.w]);
              } else {
                quad(A.k, B.k, A.t, B.t, tn, [tl + A.ck * 0.6 + A.gt * 0.5, 0], [tl + B.ck * 0.6 + B.gt * 0.5, 0], [tl + A.ck * 0.6, 0], [tl + B.ck * 0.6, 0]);
              }
            }
          }
          a = b;
        }
        i = j + 1;
      }
    }
    if (pos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.computeBoundingSphere();
      const m = new THREE.Mesh(g, M.ledge);
      m.name = 'terrain:caveLedges';
      m.layers.enable(LAYER_SHADOW);
      group.add(m);
      tris += pos.length / 9;
    }
  }

  // ---- world space helpers ----
  const toWorld = (x, y, z) => ({ x: C.mouth.x + ACROSS.x * x + DIR.x * z, y: C.floorY + y, z: C.mouth.z + ACROSS.z * x + DIR.z * z });

  // ---- icicles under the arch's front edge (more over the middle, longer where the lip is thick) ----
  // (look round 3, R3-L2) the fringe parts over the middle of the arch: from the default view (az 45, straight into the
  // mouth) the long ones there hung across the sleeping yeti's face, shot 5's subject. Over his head only every other
  // one stays, a short frosted stub; either side of that they shorten towards the parting; the sides are as before
  // (the random stream is drawn as it was, so every other icicle keeps its place and length)
  const icicles = [];
  let parted = 0;
  for (let j = 1; j < NP; j++) {
    const f = phiAt(j);
    if (f < 0.55 || f > Math.PI - 0.55) continue;
    const n = rng.int(0, 2) + (Math.abs(f - Math.PI / 2) < 0.6 ? 1 : 0);
    const off = Math.abs(f - Math.PI / 2);
    for (let k = 0; k < n; k++) {
      const p = frontRows[1][j];
      const w = toWorld(p[0] + rng.float(-0.15, 0.15), p[1] - 0.04, p[2] + 0.05);
      let len = rng.float(0.18, 0.62) * (off < 0.5 ? 1.2 : 0.8);
      const it = { x: w.x, y: w.y, z: w.z, ry: rng.float(0, Math.PI * 2), s: [rng.float(0.045, 0.075), len, rng.float(0.045, 0.075)], light: rng.float(-0.05, 0.06) };
      if (off < 0.38) {
        if (parted++ % 2) continue;
        len = Math.min(len, 0.08 + 0.06 * (off / 0.38));
      } else if (off < 0.56) len = Math.min(len, 0.16 + 0.9 * (off - 0.38));
      it.s[1] = len;
      icicles.push(it);
    }
  }

  // ---- colliders: the arch's two feet and the buttress flank on the open side ----
  const colliders = [];
  for (const sd of [-1, 1]) {
    const p = toWorld(sd * (C.hw + 0.95), 0, S_FRONT - 0.3);
    colliders.push({ x: p.x, z: p.z, r: 0.9 });
  }
  for (let s = -1.2; s > S_VAULT - 0.5; s -= 1.3) {
    const o = outerAt(s, Math.PI);
    const p = toWorld(o[0] + 0.7, 0, s);
    colliders.push({ x: p.x, z: p.z, r: 0.85 });
  }

  return { group, icicles, colliders, tris };
}
