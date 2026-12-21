import * as THREE from 'three';
import { groundFor } from '../../engine/ground.js';
import { instances, blob } from '../../engine/geo.js';
import { Rng } from '../../engine/noise.js';

// The props' placing kit: heights, the region builders, colliders, contact pools, snow drifts at the feet of things,
// and the clearances (paths, stairs, doors kept clear by a metre). One per build.

// the prevailing wind (env's mountain profile, windDir -0.62 rad: towards the north-east); drifts tail downwind
const WIND = { x: Math.cos(-0.62), z: Math.sin(-0.62), ry: 0.62 };

export function makeKit(ctx, M, R) {
  const { world, layout: L } = ctx;
  const pools = groundFor(ctx);
  const drifts = [];
  const rng = new Rng(4711);
  const kit = {
    L, M, R, WIND,
    seats: [],
    H: (x, z) => L.height(x, z),
    /** the region builder for a point */
    b: (x, z) => R.get(R.at(x, z)),
    collide(c) {
      return world.addCollider(c);
    },
    pool(o) {
      return pools.add(o);
    },
    /** metres from (x, z) to the nearest path's edge (negative on a path) */
    gap(x, z) {
      const p = L.pathAt(x, z);
      return p.d - p.w;
    },
    /** nudge (x, z) away from the nearest path until it is at least `clear` metres off its edge */
    clear(x, z, clear = 1) {
      for (let i = 0; i < 16; i++) {
        const p = L.pathAt(x, z);
        const g = p.d - p.w;
        if (g >= clear) break;
        const dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz) || 1;
        x += (dx / d) * (clear - g + 0.02);
        z += (dz / d) * (clear - g + 0.02);
      }
      return [x, z];
    },
    /**
     * a snow drift at the foot of something of radius r at (x, z): a long tail downwind and a small heap on the
     * windward side, never on a path, a stair or water. o: { k (size), lee (false: no tail), side (true: windward) }
     */
    drift(x, z, r = 0.4, o = {}) {
      const k = o.k ?? 1;
      const put = (px, pz, sx, sy, sz, ry) => {
        if (L.stairAt(px, pz) !== null) return;
        if (kit.gap(px, pz) < 0.12 + sx * 0.4) return;
        if (L.waterDepthAt(px, pz) > 0.01 || L.poolAt(px, pz).d < 1.2) return;
        drifts.push({ x: px, y: L.height(px, pz) - sy * 0.2, z: pz, ry, s: [sx, sy, sz], light: rng.float(-0.04, 0.04) });
      };
      if (o.lee !== false) {
        // the tail: its tall end against the thing, thinning away downwind
        const sx = (0.5 + r * 0.9) * k;
        const d = r * 0.6 + sx * 0.75;
        put(x + WIND.x * d, z + WIND.z * d, sx, (0.12 + r * 0.17) * k, (0.28 + r * 0.55) * k, WIND.ry + rng.float(-0.15, 0.15));
      }
      if (o.side !== false) {
        // a low heap blown against the windward side (its tall end towards the thing)
        const sx = (0.22 + r * 0.35) * k;
        const d = r * 0.6 + sx * 0.6;
        put(x - WIND.x * d + rng.float(-0.08, 0.08), z - WIND.z * d + rng.float(-0.08, 0.08), sx, (0.08 + r * 0.12) * k, (0.3 + r * 0.6) * k, WIND.ry + Math.PI + rng.float(-0.3, 0.3));
      }
    },
    /** a free-standing snow heap (where the paths were shovelled): r metres */
    heap(x, z, r = 0.6) {
      drifts.push({ x, y: L.height(x, z) - r * 0.08, z, ry: rng.float(0, 3), s: [r, r * 0.55, r * 0.85], light: rng.float(-0.03, 0.05) });
    },
    buildDrifts(scene) {
      if (!drifts.length) return null;
      // a wind-tail: a blob whose -x end (against the thing) stands tallest and whose +x end thins out downwind
      const geo = blob(1, { detail: 2, lump: 0.16, seed: 5, squash: 1 });
      const p = geo.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i);
        const t = (x + 1) / 2;
        p.setY(i, Math.max(y, -0.15) * (1 - 0.72 * t * t));
      }
      geo.computeVertexNormals();
      const m = instances(geo, M.drift, drifts, { name: 'mprops:drifts', castShadow: false });
      scene.add(m);
      return m;
    },
    get driftCount() {
      return drifts.length;
    },
  };
  return kit;
}

export const DRIFT_WIND = WIND;
export const Vec3 = THREE.Vector3;
