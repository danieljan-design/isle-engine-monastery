import * as THREE from 'three';
import { makeVaryingMaterial } from '../../engine/material.js';
import { instances } from '../../engine/geo.js';
import { Rng, hash2, clamp } from '../../engine/noise.js';
import './water-ramps.js';

// Icicles (instanced, one draw call): long ones in clusters on both flanks of the Frozen Fall where its spray has
// frozen on the cornice, and round the stream's spill off the south rim. The rim's own icicles (under the cornice,
// on the strata ledges and the cliff lips) are the terrain module's (terrain-rocks.js): when the scene has none
// (?only=water, or terrain drops them) this module hangs its own along the cornice so the rim is never bare.
// Each icicle is a slightly crooked five-sided cone, glassy blue at the root and pale towards the tip; clusters mix
// one long one with a few short ones, leaning a touch, never in a regular row. Shown while the cold holds.

const TAU = Math.PI * 2;

function icicleGeo() {
  // a crooked cone from y 0 (root, radius 1) to y -1 (the tip), its lower half bent a little
  const g = new THREE.ConeGeometry(1, 1, 5, 3, true).rotateX(Math.PI).translate(0, -0.5, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    const k = Math.max(0, -y - 0.35);
    p.setX(i, p.getX(i) + k * 0.16);
    p.setZ(i, p.getZ(i) + (hash2(Math.round(p.getX(i) * 50), Math.round(y * 50), 7) - 0.5) * 0.08);
  }
  g.computeVertexNormals();
  return g;
}

/** a cluster along the cornice at rim column c: one long icicle and a few short ones */
function cluster(out, rng, c, lenK, n, spreadM) {
  const tx = -c.nz, tz = c.nx;
  const over = (c.over ?? 0.2) * 0.8, drop = c.drop ?? 0.35;
  const long = rng.int(0, n - 1);
  for (let k = 0; k < n; k++) {
    const t = rng.float(-spreadM, spreadM);
    let len = (k === long ? rng.float(0.7, 1.0) : rng.float(0.15, 0.5)) * lenK;
    len = Math.max(0.12, len);
    const r = clamp(0.035 + len * 0.045, 0.035, 0.11) * rng.float(0.8, 1.2);
    out.push({
      x: c.x + c.nx * (over + rng.float(-0.04, 0.04)) + tx * t,
      y: c.y - drop + 0.05,
      z: c.z + c.nz * (over + rng.float(-0.04, 0.04)) + tz * t,
      ry: rng.float(0, TAU),
      rx: rng.float(-0.06, 0.06),
      rz: rng.float(-0.06, 0.06),
      s: [r, len, r * rng.float(0.8, 1.2)],
      light: rng.float(-0.06, 0.08),
      blend: rng.float(0, 0.4),
    });
  }
}

export function buildIce({ L, T, scene, plan, fall }) {
  const rng = new Rng(6161);
  const items = [];
  const C = L.CENTRE;
  const colAt = (a) => {
    if (T?.rim?.at) return T.rim.at(a);
    const [x, z] = L.rimPoint(a);
    const [x1, z1] = L.rimPoint(a + 0.004), [x0, z0] = L.rimPoint(a - 0.004);
    let tx = x1 - x0, tz = z1 - z0;
    const tl = Math.hypot(tx, tz);
    let nx = tz / tl, nz = -tx / tl;
    if (nx * (x - C.x) + nz * (z - C.z) < 0) { nx = -nx; nz = -nz; }
    return { x, z, y: L.height(x - nx * 0.3, z - nz * 0.3), nx, nz, over: 0.2, drop: 0.35 };
  };
  const arcAround = (x, z, from, to, step, fn) => {
    const a0 = Math.atan2(z - C.z, x - C.x);
    const r0 = Math.hypot(x - C.x, z - C.z);
    for (let s = from; s <= to; s += step) fn(colAt(a0 + s / r0), s);
  };

  // ---- the Frozen Fall's flanks: long icicles where its spray froze, longest next to the curtain ----
  const F = L.FALL;
  const half = F.w / 2;
  arcAround(F.x, F.z, -half - 2.6, half + 2.6, 0.24, (c, s) => {
    const d = Math.abs(s) - half; // metres out from the curtain's edge (negative: behind its outer pillars)
    if (d < -0.15) return;
    const k = clamp(1 - d / 2.8);
    if (rng.next() > 0.55 + 0.5 * k) return;
    cluster(items, rng, c, 0.6 + 2.2 * k * k, rng.int(2, 4), 0.14);
  });

  // ---- round the stream's spill: the spray freezes on both sides of it ----
  const lip = plan.stream?.lip;
  if (lip) {
    arcAround(lip.x, lip.z, -1.6, 1.6, 0.2, (c, s) => {
      const d = Math.abs(s);
      if (d < 0.45 || rng.next() > 0.85 - d * 0.35) return;
      cluster(items, rng, c, 0.4 + 1.1 * (1 - d / 1.8), rng.int(1, 3), 0.08);
    });
  }

  // ---- under the springs' sinter lips where they stand up over the shelf, thickest under the overflows (the warm
  // water drips and freezes there) ----
  for (const p of plan.pools) {
    if (!p.outer) continue;
    for (let k = 0; k < p.N; k++) {
      const o = p.outer[k];
      if (!o || rng.next() > 0.16 + 0.7 * o.notch) continue;
      const n = rng.int(1, 3);
      for (let j = 0; j < n; j++) {
        const len = Math.min(o.drop * 0.85, rng.float(0.08, 0.32) * (1 + o.notch));
        if (len < 0.06) continue;
        const r = rng.float(0.022, 0.035);
        const t = rng.float(-0.06, 0.06);
        items.push({ x: o.x - o.nz * t, y: o.y - 0.01, z: o.z + o.nx * t, ry: rng.float(0, TAU), rx: rng.float(-0.05, 0.05), rz: rng.float(-0.05, 0.05), s: [r, len, r], light: rng.float(-0.04, 0.06), blend: rng.float(0, 0.3) });
      }
    }
  }

  // ---- the rim, only when nothing else hangs icicles there ----
  let rimOwn = false;
  let hasTerrainIce = false;
  scene.traverse((o) => {
    if (o.name === 'terrain:icicles') hasTerrainIce = true;
  });
  if (!hasTerrainIce) {
    rimOwn = true;
    const N = 420;
    for (let i = 0; i < N; i++) {
      const a = (i / N) * TAU;
      const c = colAt(a);
      if (Math.hypot(c.x - F.x, c.z - F.z) < half + 2.4) continue;
      // more on the sides the camera sees
      const facing = 0.4 + 0.35 * (c.nx * 0.7 + c.nz * 0.7);
      if (rng.next() > facing * 0.6) continue;
      cluster(items, rng, c, rng.float(0.4, 1.3), rng.int(1, 4), 0.16);
    }
  }

  const mat = makeVaryingMaterial({ ramp: 'mwater.icicle', ramp2: 'mwater.ice', grain: 0.2, outline: 0.35, sunK: 0.6, skyK: 0.35, lift: 0.1, snow: 0, speckle: 0, ditherW: 0.3, lampK: 1.1 });
  const mesh = instances(icicleGeo(), mat, items, { name: 'water:icicles', castShadow: false });
  scene.add(mesh);
  return {
    mesh,
    count: items.length,
    rimOwn,
    tris: items.length * 30,
    update(dt, t, k) {
      mesh.visible = k.cold > 0.25;
    },
  };
}
