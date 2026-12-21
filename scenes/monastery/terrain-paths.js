import * as THREE from 'three';
import { instances } from '../../engine/geo.js';
import { Rng, hash2, lerp } from '../../engine/noise.js';
import * as L from './layout.js';

// Cut stone stairs (the plan's TREADS: every route segment steeper than L.STAIR_GRADE) and the low walls beside them
// where they climb. Each tread is a chunky granite block standing on the ramp the plan graded under it, its top at
// the tread's walking height.
//
// Look round 1 (T4): the treads were full-width bright strips over dark risers (a white zebra ladder, and at night
// brighter than the moonlit ground, since the engine's snow cover on them landed above the ground's own night snow)
// and the wall stones were upright slabs, one per tread (a picket fence). Now:
//   - the tread blocks take no engine snow; each carries a pad of trodden snow (its own instanced draw, the ground's
//     snow ramp and light rules a step under the open snow, greyer and packed down the middle where feet go), set
//     back from the nose so the stone edge shows. By night the pads sit with the ground's own snow.
//   - the walls are chunky rough blocks of mixed length (0.45 to 1.1 m), their tops following the flight's pitch with a
//     little jitter, grey faces with the engine's snow on their tops only.

/** a tread block: top at y 0, 1 m wide (x), 1 m deep (z, +z up the flight), 1 m tall, its corners a little uneven */
function treadGeo(seed) {
  const g = new THREE.BoxGeometry(1, 1, 1, 2, 1, 2).translate(0, -0.5, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    // round the nose (the downhill edge, -z) a little and wobble the corners so no two blocks match
    let dy = 0, dz = 0;
    if (y > -0.01 && z < -0.49) { dy = -0.04; dz = 0.03; }
    const j = hash2(Math.round(x * 4) + seed, Math.round(z * 4) - seed, 501 + seed) - 0.5;
    p.setXYZ(i, x * (1 + j * 0.04), y + (y > -0.01 ? j * 0.03 + dy : 0), z + dz);
  }
  g.computeVertexNormals();
  return g;
}

/**
 * a tread's snow pad: a slab over the tread's back four fifths (unit tread size; x across, z up the flight), its top
 * 4 to 5 cm over the stone, rounded edges; vertex colour y packs it down the middle (the trodden line)
 */
function padGeo() {
  const NX = 6, NZ = 3;
  const z0 = -0.28, z1 = 0.5;
  const pos = [], col = [], ind = [];
  // top grid
  for (let j = 0; j <= NZ; j++) for (let i = 0; i <= NX; i++) {
    const u = i / NX, v = j / NZ;
    const x = (u - 0.5) * 0.94;
    const edge = Math.min(u, 1 - u) * NX;
    const front = j === 0 ? 1 : 0;
    const y = 0.05 - (edge < 0.5 ? 0.025 : 0) - front * 0.022 - (hash2(i, j, 521) - 0.5) * 0.008;
    pos.push(x, y, lerp(z0, z1, v));
    col.push(0.5 - (edge < 0.5 ? 0.03 : 0), Math.abs(x) < 0.26 ? 0.8 : Math.abs(x) < 0.36 ? 0.45 : 0.1, 0);
  }
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
    const a = j * (NX + 1) + i, b = a + 1, c = a + NX + 1, d = c + 1;
    ind.push(a, c, b, b, c, d);
  }
  // the front lip (down to the stone) and the two ends
  const base = pos.length / 3;
  for (let i = 0; i <= NX; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1];
    pos.push(x, y, z0, x, -0.01, z0 - 0.015);
    col.push(0.47, 0, 0, 0.44, 0, 0);
  }
  for (let i = 0; i < NX; i++) {
    const a = base + i * 2, b = a + 1, c = a + 2, d = a + 3;
    ind.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(ind);
  g.computeVertexNormals();
  // the top faces up, the lip faces the front (-z)
  let up = 0;
  const n = g.attributes.normal;
  for (let i = 0; i < (NX + 1) * (NZ + 1); i++) up += n.getY(i);
  if (up < 0) {
    for (let t = 0; t < ind.length; t += 3) { const k = ind[t + 1]; ind[t + 1] = ind[t + 2]; ind[t + 2] = k; }
    g.setIndex(ind);
    g.computeVertexNormals();
  }
  return g;
}

/**
 * a wall block: a rough cut stone, 1 m long (x), its top at y 0 and 1 m deep below it, 1 m thick (z); bevelled top
 * edges and a hand-cut wobble, so a run of them reads as chunky blocks with a snow cap rather than slabs
 */
function wallBlockGeo(seed) {
  const g = new THREE.BoxGeometry(1, 1, 1, 3, 3, 2).translate(0, -0.5, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = (a) => hash2(Math.round(x * 6) + a * 13 + seed, Math.round(y * 6) * 7 + Math.round(z * 6), 541 + a) - 0.5;
    let nx = x + k(1) * 0.05, ny = y + k(2) * 0.04, nz = z + k(3) * 0.06;
    // bevel the top edges (the snow cap rounds over them)
    if (y > -0.01) {
      if (Math.abs(x) > 0.45) { nx *= 0.93; ny -= 0.07; }
      if (Math.abs(z) > 0.45) { nz *= 0.86; ny -= 0.06; }
    }
    p.setXYZ(i, nx, ny, nz);
  }
  const f = g.toNonIndexed();
  f.computeVertexNormals();
  return f;
}

/**
 * Plan the stair meshes: treads, their snow pads, and low walls of rough blocks along each flight's side where the
 * ground falls away beside it. Returns { treads, pads, walls, wallSegs: [{ a, b }] (for colliders) }
 */
export function planStairs(seed = 91) {
  const rng = new Rng(seed);
  const treads = [];
  const pads = [];
  const walls = [];
  const wallSegs = [];
  for (const f of L.STAIRS) {
    for (const t of f.treads) {
      const depth = t.rise + 0.3 + rng.float(0, 0.1);
      treads.push({ x: t.x, y: t.y, z: t.z, ry: t.ry, s: [t.hw * 2, depth, t.hd * 2 + 0.03], light: rng.float(-0.05, 0.05), flight: f.name });
      pads.push({ x: t.x, y: t.y, z: t.z, ry: t.ry, s: [t.hw * 2 * rng.float(0.92, 0.98), 1, t.hd * 2 + 0.03], light: rng.float(-0.03, 0.02) });
    }
    // a low wall on each side where the ground beside the flight drops (or rises: a retaining wall) by over 0.22 m
    const dx = Math.sin(f.ry), dz = Math.cos(f.ry); // up the flight
    for (const side of [-1, 1]) {
      const px = dz * side, pz = -dx * side; // across the flight
      const off = f.w + 0.34;
      let run = [];
      const flush = () => {
        if (run.length >= 3) {
          wallSegs.push({ a: run[0], b: run[run.length - 1], side });
          // lay rough blocks of mixed length along the run, from its low end up, tops on the flight's pitch
          const a = run[0], b = run[run.length - 1];
          const len = Math.hypot(b.x - a.x, b.z - a.z) + 0.4;
          const ux = (b.x - a.x) / Math.max(1e-6, len - 0.4), uz = (b.z - a.z) / Math.max(1e-6, len - 0.4);
          const yAt = (s) => lerp(a.y, b.y, Math.min(1, Math.max(0, (s - 0.2) / Math.max(1e-6, len - 0.4))));
          let s = 0;
          while (s < len - 0.15) {
            const l = Math.min(len - s, rng.next() < 0.45 ? rng.float(0.45, 0.72) : rng.float(0.8, 1.1));
            const cs = s + l / 2;
            const x = a.x - ux * 0.2 + ux * cs + px * rng.float(-0.03, 0.03), z = a.z - uz * 0.2 + uz * cs + pz * rng.float(-0.03, 0.03);
            const top = yAt(cs) - 0.04 + rng.float(-0.05, 0.04);
            const ground = Math.min(L.height(x, z), L.height(x + px * 0.3, z + pz * 0.3));
            const hgt = Math.max(0.5, top - ground + 0.35);
            // local x runs along the run (a to b); b is the flight's upper or lower end: tilt the block to follow it
            const ry = Math.atan2(-uz, ux); // local +x along the run (three.js rotation.y)
            const climb = Math.atan2(b.y - a.y, len - 0.4);
            walls.push({ x, y: top, z, ry: ry + rng.float(-0.05, 0.05), rz: climb, s: [l - 0.025, hgt, rng.float(0.4, 0.5)], light: rng.float(-0.07, 0.05), k: rng.int(0, 1) });
            s += l;
          }
        }
        run = [];
      };
      // the route's other segments (landings, the next flight): a wall never closes the way onto them
      const P = L.PATHS.find((p) => p.name === f.path);
      const nearOther = (x, z) => {
        for (let i = 0; i < P.pts.length - 1; i++) {
          if (i === f.seg) continue;
          if (L.nearestOnPolyline([P.pts[i], P.pts[i + 1]], x, z).d < P.w + 0.75) return true;
        }
        return false;
      };
      for (const t of f.treads) {
        const wx = t.x + px * off, wz = t.z + pz * off;
        const g = L.height(wx + px * 0.9, wz + pz * 0.9);
        const drop = t.y - g;
        if (drop > 0.22 && L.edgeDist(wx, wz) > 1 && !nearOther(wx, wz)) {
          run.push({ x: wx, y: t.y + 0.42, z: wz, ry: f.ry + Math.PI / 2 });
        } else flush();
      }
      flush();
    }
  }
  return { treads, pads, walls, wallSegs };
}

/** the stair meshes: one instanced draw for the treads, one for their snow pads, two for the wall blocks */
export function buildStairs(plan, M) {
  const g = new THREE.Group();
  g.name = 'terrain:stairs';
  if (plan.treads.length) g.add(instances(treadGeo(3), M.stair, plan.treads, { name: 'terrain:treads' }));
  if (plan.pads.length) g.add(instances(padGeo(), M.pad, plan.pads, { name: 'terrain:treadSnow', castShadow: false }));
  for (const k of [0, 1]) {
    const items = plan.walls.filter((w) => w.k === k);
    if (items.length) g.add(instances(wallBlockGeo(7 + k * 5), M.stairWall, items, { name: `terrain:stairWalls${k}` }));
  }
  return g;
}

