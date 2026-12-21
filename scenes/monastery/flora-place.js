import * as THREE from 'three';
import { LAYER_SHADOW } from '../../engine/core.js';
import { Rng, fbm, vnoise, smoothstep, clamp, lerp } from '../../engine/noise.js';
import { spread, baseHeight } from '../homestead/flora-place.js';

// Where the Snow Monastery's plants grow (flora module), and the instancing batch that draws them.
//
// planFlora(L, T, H) lays everything out on the plan's zones (layout.js zones.pine, juniper, pasture), with natural
// clumping and clearings, and keeps every path, stair, building, pool, the tarn, the bridge, the cave, the yaks'
// shelter in the pines, the props' sites and the lift's cable corridor clear. Its own seeded streams, so the same URL
// gives the same woods. Batch collects instances per (geometry, material, region) and remembers, for every item, the
// InstancedMesh and index it landed in, so single instances can be moved or rescaled later (a pine shaking its snow).

const TAU = Math.PI * 2;
// the prevailing wind on the peak (terrain-surface.js WIND): it blows from the north-west, dry grass leans this way
export const WIND_DIR = { x: 0.62, z: 0.78 };
// a pine's turn: its model's -x side (where flora-models.js thins the caps) faces the wind, give or take about 63
// degrees (a draw of 0..TAU, kept as one draw so the layout's seeded streams stay as they were)
const PINE_RY0 = Math.atan2(-WIND_DIR.z, WIND_DIR.x);
const pineRy = (draw) => PINE_RY0 + (draw - Math.PI) * 0.35;

/** distance in xz from (x, z) to the segment a-b */
function segDist(x, z, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz || 1;
  const t = clamp(((x - ax) * dx + (z - az) * dz) / l2);
  return Math.hypot(x - (ax + dx * t), z - (az + dz * t));
}

/**
 * The layout of every plant. Returns { pines, junipers, rhodos, tufts, snags, logs, keep } where each entry carries
 * { x, z, y, ry, s, v (model variant), light } (pines also r and k, the cap's standing share for wind-scoured ones).
 * models: { pine: [{ r, h }] } the pine variants' sizes (so big ones keep their crowns off the paths).
 */
export function planFlora(L, T, H, models) {
  const S = L.SITES;
  const B = L.BOUNDS;
  const lift = L.LIFT;
  const A = lift?.lower?.wheel, Bw = lift?.upper?.wheel;
  const liftDist = A && Bw ? (x, z) => segDist(x, z, A[0], A[2], Bw[0], Bw[2]) : () => Infinity;
  // the yaks' night spots in the pines (life-places.js: the pines spot and two beside it) stay a clearing
  const shelter = [[-28, 20], [-26, 21.5], [-29, 22.5]];
  // the props' and creatures' spots (cairns, bells, bench, woodpile, the rail, the ibex rock, the leopard's ledge)
  const spots = ['cairnLanding', 'benchLanding', 'woodpileLanding', 'hitchingRail', 'bellBathhouse', 'bellHermit', 'bellHollow', 'ibexRock', 'leopardLedge', 'turnips', 'spawn', 'greatBell', 'cairnWest', 'cairnNorth', 'cairnEast'].map((k) => S[k]).filter(Boolean);
  const lines = [S.flagsLanding].filter((f) => f?.a && f?.b);
  // the terrain's boulders and crest crags (T.rocks): nothing grows on them
  const rocks = Array.isArray(T?.rocks) ? T.rocks.filter((r) => Number.isFinite(r.x)) : [];
  const rockGrid = new Map();
  for (const r of rocks) {
    const k = `${Math.floor(r.x / 8)},${Math.floor(r.z / 8)}`;
    if (!rockGrid.has(k)) rockGrid.set(k, []);
    rockGrid.get(k).push(r);
  }
  const occupied = (x, z, m) => {
    const gx = Math.floor(x / 8), gz = Math.floor(z / 8);
    for (let j = gz - 1; j <= gz + 1; j++) for (let i = gx - 1; i <= gx + 1; i++) {
      const list = rockGrid.get(`${i},${j}`);
      if (list) for (const r of list) if (Math.hypot(x - r.x, z - r.z) < r.r + m) return true;
    }
    return false;
  };
  /** is (x, z) kept clear of a plant reaching r metres (m: extra margin for the plan's own reserved ground) */
  const clearOf = (x, z, r, m = 0.5) => {
    if (L.reserved(x, z, m + r * 0.6)) return false;
    if (L.edgeDist(x, z) < 1.5 + r * 0.5) return false;
    for (const [sx, sz] of shelter) if (Math.hypot(x - sx, z - sz) < 2.2 + r) return false;
    for (const s of spots) if (Math.hypot(x - s.x, z - s.z) < 1.6 + r) return false;
    for (const f of lines) if (segDist(x, z, f.a[0], f.a[1], f.b[0], f.b[1]) < 1.2 + r) return false;
    if (occupied(x, z, 0.3 + r * 0.5)) return false;
    return true;
  };
  // the leopard's ledge stays in sight from the default view (az 45, 30 degrees down: look round 1, F3): a tree in
  // front of it (towards the camera) whose crown's screen shape would cover the ledge or her pacing span (1.25 m
  // each way, her body and her head when she sits up) is grown smaller, or not at all. In screen metres: across =
  // (x - z) / sqrt 2, up = y cos 30 - depth sin 30, depth = (x + z) / sqrt 2 (towards the camera)
  const LL = S.leopardLedge;
  const ledgePts = [];
  if (LL) {
    const ly = LL.y ?? H(LL.x, LL.z);
    for (let dx = -1.9; dx <= 1.91; dx += 0.38) for (const dz of [-0.5, 0, 0.5]) for (const dy of [0.15, 1.0]) {
      const x = LL.x + dx, z = LL.z + dz, y = ly + dy;
      ledgePts.push({ d: (x + z) * Math.SQRT1_2, sx: (x - z) * Math.SQRT1_2, sy: y * 0.866 - (x + z) * Math.SQRT1_2 * 0.5 });
    }
  }
  /** would a tree at (x, z), crown radius R and height Ht, hide the leopard's ledge from az 45 */
  const hidesLedge = (x, z, R, Ht) => {
    if (!ledgePts.length) return false;
    const d = (x + z) * Math.SQRT1_2, sx = (x - z) * Math.SQRT1_2;
    const yb = H(x, z), y0 = yb + 0.1 * Ht;
    const topSy = (yb + Ht) * 0.866 - d * 0.5, y0Sy = y0 * 0.866 - d * 0.5;
    for (const p of ledgePts) {
      if (d < p.d + 0.3) continue; // behind her
      if (p.sy > topSy + 0.3 || p.sy < y0Sy - R * 0.5) continue; // over its top, or under its crown
      const w = R * clamp((topSy - p.sy) / Math.max(0.1, topSy - y0Sy)) * 1.3 + 0.45;
      if (Math.abs(p.sx - sx) < w) return true;
    }
    return false;
  };
  const out = { pines: [], junipers: [], rhodos: [], tufts: [], snags: [], logs: [], moss: [], liftDist };
  const taken = []; // { x, z, r } trunks and shrubs already standing
  const near = (x, z, r) => taken.some((p) => Math.hypot(p.x - x, p.z - z) < p.r + r);

  // ---- pines: clumps in the two Pine Steps, clearings between them, big old ones at a clump's heart, young ones
  // and saplings at its edges ----
  {
    const rng = new Rng(7301);
    const clumpN = (x, z) => fbm(x * 0.11 + 13, z * 0.11 - 5, 2, 23); // clumps of about 8 m
    const pts = spread({ x0: B.x0, z0: B.z0, x1: B.x1, z1: B.z1, r: 2.3, rng, accept: (x, z) => {
      const w = L.zones.pine(x, z);
      if (w < 0.12) return false;
      const c = clumpN(x, z);
      // clearings: where the clump noise is low, little grows
      const p = w * (0.18 + 0.82 * smoothstep(0.3, 0.52, c));
      return rng.next() < p * 1.5;
    } });
    const sizes = models.pine;
    for (const [x, z] of pts) {
      const w = L.zones.pine(x, z), c = clumpN(x, z);
      // the heart of a clump grows the big old ones
      const heart = clamp(w * smoothstep(0.36, 0.6, c) + rng.float(-0.25, 0.25));
      let v = heart > 0.66 ? 5 : heart > 0.5 ? 4 : heart > 0.34 ? 3 : heart > 0.18 ? 2 : rng.chance(0.5) ? 1 : 0;
      const s = rng.float(0.88, 1.12);
      // fit: smaller where the bigger one would reach a path, the cable or a kept spot
      let fit = false;
      let vFree = -1; // the variant that would fit but for the leopard's sightline (keeps the saplings' stream as it was)
      for (; v >= 0; v--) {
        const R = sizes[v].r * s, Ht = sizes[v].h * s;
        const reach = R * 0.55;
        if (!clearOf(x, z, reach, 0.4)) continue;
        // under the lift's cable (4 m over the ground at least): only low ones, and never in its corridor
        if (liftDist(x, z) < R + 3.5 && Ht > 4) continue;
        if (liftDist(x, z) < 3) continue;
        if (near(x, z, Math.max(0.9, R * 0.62))) continue;
        if (L.slopeAt(x, z) > 40) continue;
        if (vFree < 0) vFree = v;
        if (hidesLedge(x, z, R, Ht)) continue;
        fit = true;
        break;
      }
      const ry = pineRy(rng.float(0, TAU));
      const light = rng.float(-0.05, 0.04);
      // a few wind-scoured pines wear the thin caps (more of the dark tiers show)
      const k = rng.chance(0.12) ? 0 : 1;
      if (!fit) continue;
      const R = sizes[v].r * s;
      out.pines.push({ x, z, ry, s, v, light, r: R, h: sizes[v].h * s, k, vFree });
      taken.push({ x, z, r: Math.max(0.9, R * 0.62) });
    }
    // saplings at the edges of the clumps (beside a bigger pine, on its sunny, downhill side mostly)
    const big = out.pines.filter((p) => (p.vFree ?? p.v) >= 3);
    for (const p of big) {
      const n = rng.int(0, 2);
      for (let i = 0; i < n; i++) {
        const a = rng.float(0, TAU), d = p.r * rng.float(0.95, 1.45);
        const x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d;
        const v = rng.chance(0.6) ? 0 : 1;
        const s = rng.float(0.85, 1.15);
        const R = sizes[v].r * s;
        const ry = pineRy(rng.float(0, TAU)), light = rng.float(-0.04, 0.05);
        if (!clearOf(x, z, R * 0.6, 0.3) || near(x, z, Math.max(0.6, R * 0.55)) || L.slopeAt(x, z) > 38 || liftDist(x, z) < 3) continue;
        if (hidesLedge(x, z, R, sizes[v].h * s)) continue;
        out.pines.push({ x, z, ry, s, v, light, r: R, h: sizes[v].h * s, k: 1 });
        taken.push({ x, z, r: Math.max(0.6, R * 0.55) });
      }
    }
    // a few lone pines on sheltered ledges elsewhere (the springs' back slope, the spur, the landing's west side)
    const lone = [[-24, 14], [-20, 11.5], [-43, -9], [-45, 3], [22, 30], [26, 32.5], [46, 5], [51, -6], [-4, 27], [6, 25]];
    for (const [x0, z0] of lone) {
      for (let tries = 0; tries < 10; tries++) {
        const x = x0 + rng.float(-2, 2), z = z0 + rng.float(-2, 2);
        const v = rng.int(1, 3);
        const s = rng.float(0.85, 1.05);
        const R = sizes[v].r * s;
        if (!clearOf(x, z, R * 0.6, 0.4) || near(x, z, R * 0.6) || L.slopeAt(x, z) > 30 || liftDist(x, z) < R + 3.5 || hidesLedge(x, z, R, sizes[v].h * s)) continue;
        out.pines.push({ x, z, ry: pineRy(rng.float(0, TAU)), s, v, light: rng.float(-0.04, 0.04), r: R, h: sizes[v].h * s, k: rng.chance(0.4) ? 0 : 1 });
        taken.push({ x, z, r: R * 0.6 });
        break;
      }
    }
  }

  // ---- dead snags: at clump edges and one on the spur ----
  {
    const rng = new Rng(7411);
    const cands = [[-36, 25], [-23, 26.5], [-38, 12], [39, -28], [48, -17], [-40, -14], [-26, 8]];
    for (const [x0, z0] of cands) {
      for (let tries = 0; tries < 12; tries++) {
        const x = x0 + rng.float(-2.5, 2.5), z = z0 + rng.float(-2.5, 2.5);
        if (!clearOf(x, z, 0.6, 0.4) || occupied(x, z, 1.2) || near(x, z, 0.8) || L.slopeAt(x, z) > 32 || liftDist(x, z) < 6 || hidesLedge(x, z, 0.5, 6.4)) continue;
        const v = out.snags.length % 2;
        out.snags.push({ x, z, ry: rng.float(0, TAU), s: rng.float(0.85, 1.15), v });
        taken.push({ x, z, r: 0.8 });
        break;
      }
    }
  }

  // ---- fallen logs: lying in the pines' clearings and at their edges, clear of every trunk ----
  {
    const rng = new Rng(7433);
    // (and well away from the snags, so a log never reads as a beam propped on one)
    const trunk = (x, z, r) => out.pines.some((p) => Math.hypot(p.x - x, p.z - z) < r + Math.min(1.2, p.r * 0.3)) || out.snags.some((p) => Math.hypot(p.x - x, p.z - z) < r + 3.5);
    const cands = spread({ x0: B.x0, z0: B.z0, x1: B.x1, z1: B.z1, r: 5, rng, accept: (x, z) => L.zones.pine(x, z) > 0.08 && L.slopeAt(x, z) < 24 });
    const len = 4.2;
    for (const [x, z] of cands) {
      if (out.logs.length >= 3) break;
      for (let k = 0; k < 6; k++) {
        const ry = rng.float(0, TAU);
        const ax = Math.cos(-ry), az = Math.sin(-ry);
        const ok = [-0.55, -0.27, 0, 0.27, 0.55].every((t) => {
          const px = x + ax * len * t, pz = z + az * len * t;
          return clearOf(px, pz, 0.45, 0.3) && !trunk(px, pz, 0.45) && L.slopeAt(px, pz) < 24;
        });
        if (!ok) continue;
        // from the default view (az 45) a log just upslope of a snag lines up with its top and reads as a beam on a
        // post: keep it out of every snag's screen column behind it
        const SQ = Math.SQRT1_2;
        const behindSnag = [-0.5, -0.25, 0, 0.25, 0.5].some((t) => {
          const px = x + ax * len * t, pz = z + az * len * t;
          return out.snags.some((g) => Math.abs((px - pz) - (g.x - g.z)) * SQ < 1.4 && (g.x + g.z - px - pz) * SQ > -1 && (g.x + g.z - px - pz) * SQ < 12);
        });
        if (behindSnag) continue;
        const h0 = H(x - ax * len * 0.45, z - az * len * 0.45), h1 = H(x + ax * len * 0.45, z + az * len * 0.45);
        if (Math.abs(h1 - h0) > 1.1) continue;
        // (the tilt along the log: a positive turn about its own z lifts its +x end)
        out.logs.push({ x, z, ry, len, rx: Math.atan2(h1 - h0, len * 0.9), y: (h0 + h1) / 2 });
        for (const t of [-0.45, 0, 0.45]) taken.push({ x: x + ax * len * t, z: z + az * len * t, r: 0.6 });
        break;
      }
    }
  }

  // ---- junipers: squat mounds round the pines' edges, the springs' rocks, the spur and the shoulder's foot ----
  {
    const rng = new Rng(7507);
    const pts = spread({ x0: B.x0, z0: B.z0, x1: B.x1, z1: B.z1, r: 1.7, rng, accept: (x, z) => {
      const w = L.zones.juniper(x, z);
      if (w < 0.08) return false;
      // drifts of them: thicker in patches
      const d = smoothstep(0.4, 0.62, vnoise(x * 0.18 + 2, z * 0.18 - 7, 29));
      return rng.next() < w * (0.35 + 0.9 * d);
    } });
    for (const [x, z] of pts) {
      const v = rng.int(0, 2);
      const s = rng.float(0.75, 1.2);
      const r = 1.0 * s;
      const ry = rng.float(0, TAU), light = rng.float(-0.05, 0.04);
      if (!clearOf(x, z, r * 0.7, 0.2) || near(x, z, r * 0.6) || L.slopeAt(x, z) > 36) continue;
      if (L.zones.pasture(x, z) > 0.5) continue; // the yaks graze the pasture open
      out.junipers.push({ x, z, ry, s, v, light });
      taken.push({ x, z, r: r * 0.6 });
    }
  }

  // ---- dwarf rhododendrons: low leathery shrubs in loose groups, by the springs and the junipers, a few on the
  // spur and in the pines' clearings ----
  {
    const rng = new Rng(7603);
    const pts = spread({ x0: B.x0, z0: B.z0, x1: B.x1, z1: B.z1, r: 1.25, rng, accept: (x, z) => {
      const w = Math.max(L.zones.juniper(x, z) * 0.8, L.zones.pine(x, z) * 0.35);
      if (w < 0.06) return false;
      const g = smoothstep(0.5, 0.7, vnoise(x * 0.23 - 4, z * 0.23 + 9, 31));
      return rng.next() < w * g * 1.1;
    } });
    for (const [x, z] of pts) {
      const v = rng.int(0, 2);
      const s = rng.float(0.8, 1.2);
      const ry = rng.float(0, TAU), light = rng.float(-0.05, 0.05);
      if (!clearOf(x, z, 0.4, 0.15) || near(x, z, 0.45) || L.slopeAt(x, z) > 34) continue;
      if (L.zones.pasture(x, z) > 0.6) continue;
      out.rhodos.push({ x, z, ry, s, v, light });
      taken.push({ x, z, r: 0.45 });
    }
  }

  // ---- moss and lichen: crusts at the foot of a third of the boulders, on their sunny, downwind side ----
  {
    const rng = new Rng(7811);
    for (const r of rocks) {
      if (!rng.chance(0.35) || r.r > 3.5) continue;
      const a = Math.atan2(WIND_DIR.z, WIND_DIR.x) + rng.float(-1.2, 1.2);
      const d = r.r * rng.float(0.85, 1.05) + 0.15;
      const x = r.x + Math.cos(a) * d, z = r.z + Math.sin(a) * d;
      if (L.reserved(x, z, 0.1) || L.slopeAt(x, z) > 38 || near(x, z, 0.3)) continue;
      out.moss.push({ x, z, ry: rng.float(0, TAU), s: rng.float(0.8, 1.25), v: rng.int(0, 1), light: rng.float(-0.04, 0.04) });
    }
  }

  // ---- dry grass: thick on the scoured pasture, in streaks on the wind-scoured slopes and crests, a few round
  // the shrubs ----
  {
    const rng = new Rng(7717);
    const cell = 0.56;
    for (let z = B.z0; z < B.z1; z += cell) {
      for (let x = B.x0; x < B.x1; x += cell) {
        const px = x + rng.float(0, cell), pz = z + rng.float(0, cell);
        const roll = rng.next();
        const vroll = rng.next();
        const past = L.zones.pasture(px, pz);
        // wind-scoured ground: exposed convex slopes and crests facing the wind, in streaks across it
        const u = px * WIND_DIR.x + pz * WIND_DIR.z, v = -px * WIND_DIR.z + pz * WIND_DIR.x;
        const streak = smoothstep(0.55, 0.72, vnoise(u * 0.25 + 5, v * 0.9, 37) * 0.7 + vnoise(px * 0.6, pz * 0.6 + 3, 39) * 0.3);
        const sl = L.slopeAt(px, pz);
        const scour = streak * smoothstep(10, 22, sl) * (1 - smoothstep(34, 42, sl)) * 0.16;
        const shrub = Math.max(L.zones.juniper(px, pz), L.zones.pine(px, pz) * 0.5) * 0.06;
        let p = Math.max(past * (0.4 + 0.75 * smoothstep(0.3, 0.7, fbm(px * 0.35 + 5, pz * 0.35, 2, 61))), scour, shrub);
        if (p < 0.01 || roll > p) continue;
        if (L.reserved(px, pz, 0.15) || L.edgeDist(px, pz) < 1.6) continue;
        if (near(px, pz, 0.25) || occupied(px, pz, 0.05)) continue;
        if (L.surfaceAt(px, pz) !== 'snow') continue;
        out.tufts.push({ x: px, z: pz, v: Math.floor(vroll * 4), s: 0.8 + 0.45 * (roll / Math.max(p, 1e-3)), light: (vroll - 0.5) * 0.08, past: past > 0.3 });
      }
    }
  }
  return out;
}

/**
 * Instancing batch (a copy of Homestead's flora Batch that remembers where every item went): add(geom, mat, item,
 * { tag, castShadow, regionSize }); after build(scene) each item has item._mesh and item._i, and setMatrix(item,
 * sx, sy, sz, dy) rewrites one instance with its own position and rotation and a new scale (marking the mesh dirty).
 */
export class Batch {
  constructor(name, regionSize = 40) {
    this.name = name;
    this.regionSize = regionSize;
    this.sets = new Map();
    this.meshes = [];
  }
  add(geom, mat, item, opts = {}) {
    const rs = opts.regionSize ?? this.regionSize;
    const rk = rs > 0 ? `${Math.floor((item.x + 200) / rs)},${Math.floor((item.z + 200) / rs)}` : 'all';
    const key = `${geom.uuid}|${mat.uuid}|${rk}|${opts.castShadow === false ? 0 : 1}|${opts.tag || ''}`;
    let s = this.sets.get(key);
    if (!s) {
      s = { geom, mat, items: [], castShadow: opts.castShadow !== false, tag: opts.tag || '' };
      this.sets.set(key, s);
    }
    // an item may sit in several meshes (a pine's needles and its snow): keep a record per tag
    const rec = { ...item, _tag: opts.tag || '' };
    s.items.push(rec);
    return rec;
  }
  build(scene) {
    for (const s of this.sets.values()) {
      if (!s.items.length) continue;
      const mesh = new THREE.InstancedMesh(s.geom, s.mat, s.items.length);
      mesh.name = `flora:${this.name}${s.tag ? ':' + s.tag : ''}`;
      const useColor = s.items.some((it) => it.light !== undefined || it.blend !== undefined);
      const col = new THREE.Color();
      s.items.forEach((it, i) => {
        mesh.setMatrixAt(i, compose(it, it.sx ?? 1, it.sy ?? 1, it.sz ?? 1, 0));
        if (useColor) mesh.setColorAt(i, col.setRGB(0.5 + (it.light ?? 0), it.blend ?? 0, 0));
        it._mesh = mesh;
        it._i = i;
      });
      mesh.count = s.items.length;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      if (s.castShadow) mesh.layers.enable(LAYER_SHADOW);
      mesh.userData.floraTag = s.tag;
      scene.add(mesh);
      this.meshes.push(mesh);
    }
    return this.meshes;
  }
  byTag(tag) {
    return this.meshes.filter((m) => m.userData.floraTag === tag);
  }
  get count() {
    let n = 0;
    for (const s of this.sets.values()) n += s.items.length;
    return n;
  }
  /** rewrite one built item's instance with scale (s * sx, s * sy, s * sz), lowered by dy metres */
  setMatrix(item, sx = 1, sy = 1, sz = 1, dy = 0) {
    if (!item?._mesh) return;
    item._mesh.setMatrixAt(item._i, compose(item, sx, sy, sz, dy));
    item._mesh.instanceMatrix.needsUpdate = true;
  }
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
/** an item's instance matrix (position, rotation, its own scale times sx, sy, sz, lowered by dy); a shared Matrix4 */
export function compose(it, sx = 1, sy = 1, sz = 1, dy = 0) {
  const s = it.s ?? 1;
  _e.set(it.rx ?? 0, it.ry ?? 0, it.rz ?? 0, 'YXZ');
  _q.setFromEuler(_e);
  _p.set(it.x, (it.y ?? 0) - dy, it.z);
  _s.set(s * sx, s * sy, s * sz);
  return _m.compose(_p, _q, _s);
}

export { baseHeight, lerp };
