import { Rng, smoothstep, clamp } from '../../engine/noise.js';
import * as L from './layout.js';

// The rope bridge's two ends (look round 2): the plan's ground lips stood above the deck near both ends (up to 0.14 m
// at the monastery end, 0.34 m at the Spur's), so the planks lay on the snow there. Each end now has a dressed stone
// abutment under it (about 2 m of coursed granite blocks, the stair walls' stone, its top a seat for the deck's end
// logs) and the crevasse's lip in front of it is cut back into a notch, so the deck flies free from the abutment's face
// and the ground under it (|v| under 1, t 0.04 to 0.96) sits at least 0.3 m below the planks.
//
//   cutAt(x, z)            how far the drawn ground lies under the plan's there (0 almost everywhere)
//   heightAt(x, z)         the plan's height less the cut (the walker's ground: world.heightAt)
//   blocks(x, z)           true in the notch (off the deck): world.walkable keeps walkers out of it
//   abutmentTop(x, z)      the top of an abutment's stone beside the planks, or null (a world surface)
//   ABUTMENTS              [{ end, uF, u0, dir, depth }] in the bridge's frame (u along a to b, v across)
//   abutmentBlocks(seed)   the stone blocks, in the stair walls' instance format (terrain-paths.js wallBlockGeo)
//
// The planks, logs, posts and ropes are props-bridge.js's; it reads the cut ground through terrain.heightAt.

const B = L.BRIDGE;
const LEN = B.len;
const DX = (B.b.x - B.a.x) / LEN, DZ = (B.b.z - B.a.z) / LEN;
const NX = DZ, NZ = -DX;
/** the deck's walking height at u (the plan's sag, flat past the ends) */
export const deckY = (u) => {
  const t = clamp(u / LEN);
  return B.a.y + (B.b.y - B.a.y) * t - B.sag * 4 * t * (1 - t);
};
const toUV = (x, z) => {
  const ox = x - B.a.x, oz = z - B.a.z;
  return [ox * DX + oz * DZ, ox * NX + oz * NZ];
};
const toXZ = (u, v) => [B.a.x + DX * u + NX * v, B.a.z + DZ * u + NZ * v];

/** the abutments' half width across the deck */
export const HV = 1.1;
/** the stone seat under the planks: the end logs (0.18 thick) lie on it, the planks (0.055) on them */
export const SEAT = 0.235;
// the face (towards the gorge) at uF (t 0.04 and 0.96), the back at u0 (the monastery's stops short of the west gate's
// piers), `dir` +1 where the gorge lies towards +u
export const ABUTMENTS = [
  { end: 'a', uF: 0.04 * LEN, u0: -0.12, dir: 1 },
  { end: 'b', uF: 0.96 * LEN, u0: LEN + 0.5, dir: -1 },
].map((e) => ({ ...e, depth: Math.abs(e.uF - e.u0) }));
/** the seat's height at u (it follows the deck: each coping row sits under its own stretch of planks) */
export const seatY = (u) => deckY(u) - SEAT;

// the notch in front of each face: its floor starts FACE under the seat and falls SLOPE per metre into the gorge,
// until it meets the plan's own crevasse wall; it fades out across |v| HV to HV + 0.55 (its two cheeks) and by 2.4 m out
const FACE = 1.3, SLOPE = 0.6;

/** how far the drawn ground lies under the plan's at (x, z) */
export function cutAt(x, z, h) {
  const [u, v] = toUV(x, z);
  const av = Math.abs(v);
  if (av > HV + 0.6 || u < -1.2 || u > LEN + 1.6) return 0;
  if (h === undefined) h = L.height(x, z);
  let cut = 0;
  for (const e of ABUTMENTS) {
    const g = (u - e.uF) * e.dir; // < 0 behind the face (under the abutment), > 0 out over the gorge
    if (g <= 0) {
      // under the abutment's footprint: just under its seat (and a little way past its sides; the bank behind its back
      // edge keeps its level, where the walker steps from the planks onto it)
      const wg = 1 - smoothstep(e.depth, e.depth + 0.03, -g);
      const wv = 1 - smoothstep(HV, HV + 0.3, av);
      const target = seatY(u) - 0.05;
      cut = Math.max(cut, Math.max(0, h - target) * wg * wv);
    } else {
      const wg = 1 - smoothstep(1.9, 2.4, g);
      const wv = 1 - smoothstep(HV, HV + 0.55, av);
      const target = seatY(e.uF) - FACE - SLOPE * g;
      cut = Math.max(cut, Math.max(0, h - target) * wg * wv);
    }
  }
  return cut;
}

export const heightAt = (x, z) => {
  const h = L.height(x, z);
  return h - cutAt(x, z, h);
};

/** in the notch (in front of a face, beside or under the deck): no walking (the deck is a surface, so it stays) */
export function blocks(x, z) {
  const [u, v] = toUV(x, z);
  if (Math.abs(v) > HV + 0.5) return false;
  for (const e of ABUTMENTS) {
    const g = (u - e.uF) * e.dir;
    if (g > -0.05 && g < 2.4 && cutAt(x, z) > 0.05) return true;
  }
  return false;
}

/** the abutment's stone top beside the planks (a walker stepping off the deck's end lands on it), else null */
export function abutmentTop(x, z) {
  const [u, v] = toUV(x, z);
  const av = Math.abs(v);
  if (av > HV || av < 0.6) return null;
  for (const e of ABUTMENTS) {
    const g = (u - e.uF) * e.dir;
    if (g <= 0 && g >= -e.depth) return seatY(u);
  }
  return null;
}

/**
 * The abutments' stone, as items for the stair walls' instanced blocks (top at y, 1 m down and 1 m thick, scaled by
 * s: [length, height, thickness]): a coping course under the deck's end (rows across the deck, each under its own
 * stretch of planks), then three courses of face stones, each stepping out a little (a batter), joints staggered.
 */
export function abutmentBlocks(seed = 77) {
  const rng = new Rng(seed);
  const out = [];
  const ry = Math.atan2(-NZ, NX); // local +x across the deck (along v)
  for (const e of ABUTMENTS) {
    // a: into the bank from the face (0 at the face); the block's local z runs along a
    const at = (a, v) => toXZ(e.uF - e.dir * a, v);
    // the coping: rows from the face back, 0.3 to 0.36 deep, stones across of 0.5 to 0.9 m, overhanging the face a hair
    let a = -0.05;
    const rows = [];
    while (a < e.depth - 0.05) {
      const d = Math.min(e.depth - a, rng.float(0.3, 0.36));
      rows.push([a, d]);
      a += d;
    }
    for (const [a0, d] of rows) {
      const ac = a0 + d / 2;
      const top = seatY(e.uF - e.dir * ac);
      lay(-HV, HV, (v0, l) => {
        const [x, z] = at(ac, v0 + l / 2);
        out.push({ x, y: top + rng.float(-0.015, 0.01), z, ry: ry + rng.float(-0.02, 0.02), s: [l - 0.02, 0.32, d - 0.015], light: rng.float(-0.05, 0.06), k: rng.int(0, 1) });
      });
    }
    // three face courses under it, stepping out 0.045 m each, 0.55 to 0.6 tall, 0.6 deep
    let y = seatY(e.uF) - 0.32;
    for (let c = 1; c <= 3; c++) {
      const h = c === 3 ? 0.62 : rng.float(0.54, 0.6);
      const step = 0.045 * c;
      lay(-HV - step * 0.6, HV + step * 0.6, (v0, l) => {
        const [x, z] = at(0.3 - step, v0 + l / 2);
        out.push({ x, y: y + rng.float(-0.012, 0.012), z, ry: ry + rng.float(-0.025, 0.025), s: [l - 0.025, h + 0.02, 0.6], light: rng.float(-0.08, 0.04), k: rng.int(0, 1) });
      });
      y -= h;
    }
  }
  return out;

  /** stones of mixed length from v0 to v1 (fn(start, length)), never a sliver at the end */
  function lay(v0, v1, fn) {
    let v = v0;
    while (v < v1 - 0.05) {
      let l = rng.next() < 0.4 ? rng.float(0.45, 0.62) : rng.float(0.7, 0.92);
      if (v1 - (v + l) < 0.35) l = v1 - v;
      fn(v, l);
      v += l;
    }
  }
}
