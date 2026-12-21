import * as THREE from 'three';
import { vary, cyl } from '../../engine/geo.js';
import { Rng } from '../../engine/noise.js';
import {
  DEG, corbels, himWindow, himDoor, hood, roofShape, roofSlab, roofSnow, roofEaves, finial, snowBead, drift, quoins, gableInfill,
} from './buildings-kit.js';
// the kitchen's east sill (the cat's day spot) has its own seeded stream so nothing built after it shifts
const KITCHEN_SILL_SEED = 4417;

// The dormitory (10 x 6, faces east into the courtyard, its back door on the west) and the kitchen (7 x 6, faces
// west, a stone chimney smoking through its back slope, a warm stone doorstep for the cat and a deep sill on its
// sunny south end). Both under gable roofs with thick snow, carved eaves on the long sides.
//
// Local frames: origin at the footprint's centre on the ground, +z the front, x along the length (the ridge).

const wallAt = (p, x, z, ry, fn) => {
  p.push(x, 0, z, ry);
  const r = fn();
  p.pop();
  return r;
};

/** a timber gable end over a wall (wall frame at the end, outward +z), filling up to a gable roof's soffit */
function gableEnd(p, mat, R, half, y0, thick, depth, light = -0.02) {
  const soff = R.yE - thick;
  p.add(vary(gableInfill(2 * half, y0, soff + R.t * (R.hd - half) - 0.02, soff + R.t * R.hd - 0.02, depth), light), mat);
}

// ---------------------------------------------------------------------------------------------
// the dormitory

export const DORM = { HW: 5, HD: 3, FOOT: 0.3, DADO: 1.0, TOP1: 3.0, TOP2: 4.85, PITCH: 30 * DEG };

export function buildDorm(p, M, C, rng) {
  const { HW, HD, FOOT, DADO, TOP1, TOP2, PITCH } = DORM;
  const name = 'dormitory';
  const base = Math.min(p.ground(-HW, -HD), p.ground(HW, -HD), p.ground(-HW, HD), p.ground(HW, HD), 0) - 0.6;
  p.cube(M.stone, -HW - 0.2, base, -HD - 0.2, HW + 0.2, FOOT - 0.08, HD + 0.2, -0.03);
  p.cube(M.stone, -HW - 0.26, FOOT - 0.08, -HD - 0.26, HW + 0.26, FOOT, HD + 0.26, 0.1);
  // white-washed lower storey on a stone dado, stone quoins, the frieze
  p.cube(M.wash, -HW, FOOT, -HD, HW, TOP1, HD, 0);
  p.cube(M.stone, -HW - 0.04, FOOT, -HD - 0.04, HW + 0.04, DADO, HD + 0.04, -0.02);
  p.cube(M.stone, -HW - 0.06, DADO - 0.06, -HD - 0.06, HW + 0.06, DADO, HD + 0.06, 0.1);
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) quoins(p, M.stone, { x: sx * HW, z: sz * HD, sx, sz, y0: DADO, y1: TOP1 - 0.42, rng });
  p.cube(M.frieze, -HW - 0.05, TOP1 - 0.38, -HD - 0.05, HW + 0.05, TOP1, HD + 0.05);
  p.cube(M.wash, -HW - 0.06, TOP1 - 0.46, -HD - 0.06, HW + 0.06, TOP1 - 0.38, HD + 0.06, 0.12);

  // ---- lower storey: the front door and windows, the back door, a window in each end ----------------------
  wallAt(p, 0, HD, 0, () => {
    himDoor(p, M, { u: 0, y0: FOOT, w: 1.3, h: 2.05, rng, paint: 1, threshold: true });
    C.door(p, 'dormFront', 0, FOOT, 0.4, { w: 1.3, h: 2.05, building: name });
    for (const [u, k] of [[-3.6, 0], [-2.0, 2], [2.0, 2], [3.6, 0]]) {
      const r = himWindow(p, M, { u, y0: FOOT + 1.05, w: 0.78, h: 0.95, rng, paint: k, snowMat: M.snow, iceMat: M.ice });
      C.win(p, r, { building: name, sill: true });
    }
    C.light(p, -2.8, FOOT + 0.95, 1.0, { radius: 3.6, intensity: 2.1 });
    C.light(p, 2.8, FOOT + 0.95, 1.0, { radius: 3.6, intensity: 2.1 });
  });
  wallAt(p, 0, -HD, Math.PI, () => {
    himDoor(p, M, { u: 0, y0: FOOT, w: 1.1, h: 2.0, rng, paint: 0, leaves: 1, threshold: true, lintel: false });
    hood(p, M, { u: 0, y: FOOT + 2.55, w: 1.8, d: 0.7, rng, seed: 81 });
    C.door(p, 'dormBack', 0, FOOT, 0.4, { w: 1.1, h: 2.0, building: name });
    for (const [u, k] of [[-3.6, 1], [-2.0, 0], [2.0, 0], [3.6, 1]]) {
      const r = himWindow(p, M, { u, y0: FOOT + 1.05, w: 0.78, h: 0.95, rng, paint: k, snowMat: M.snow, iceMat: M.ice, lit: Math.abs(u) < 3 || rng.next() > 0.5 });
      C.win(p, r, { building: name, sill: true });
    }
    C.light(p, 0, FOOT + 1.1, 1.1, { radius: 3.4, intensity: 2.0 });
  });
  for (const s of [-1, 1]) {
    wallAt(p, s * HW, 0, (s * Math.PI) / 2, () => {
      const r = himWindow(p, M, { u: 0, y0: FOOT + 1.05, w: 0.78, h: 0.95, rng, paint: 1, snowMat: M.snow, iceMat: M.ice, lit: s > 0 });
      C.win(p, r, { building: name, sill: true });
    });
  }

  // ---- upper storey: timber, a post frame, small windows; a snow ledge on the frieze ---------------------
  const UW = HW - 0.1, UD = HD - 0.1;
  p.cube(M.timber, -UW, TOP1, -UD, UW, TOP2, UD, 0);
  const frameWall = (L, wins, paint, dark = 0.3) => {
    const n = Math.max(2, Math.round(L / 2.45));
    for (let i = 0; i <= n; i++) {
      const u = -L / 2 + (L * i) / n;
      p.cube(M.beam, u - 0.1, TOP1, 0, u + 0.1, TOP2, 0.07, i % 2 ? -0.03 : 0.0);
    }
    p.cube(M.beam, -L / 2, TOP1 + 0.42, 0, L / 2, TOP1 + 0.53, 0.07, 0.03);
    p.cube(M.beam, -L / 2 - 0.04, TOP2 - 0.18, 0, L / 2 + 0.04, TOP2, 0.08, 0.05);
    wins.forEach((u, i) => {
      const r = himWindow(p, M, { u, y0: TOP1 + 0.6, w: 0.66, h: 0.78, out: 0.07, rng, paint: paint + i, panes: [2, 2], hood: false, sillSnow: true, snowMat: M.snow, lintel: false, lit: rng.next() >= dark });
      C.win(p, r, { building: name, sill: true });
    });
    snowBead(p, M.snow, { x0: -L / 2 - 0.05, x1: L / 2 + 0.05, y: TOP1, z: 0.0, w: 0.16, h: 0.09, seed: L * 3 + paint });
  };
  wallAt(p, 0, UD, 0, () => frameWall(2 * UW, [-3.6, -1.2, 1.2, 3.6], 0));
  wallAt(p, 0, -UD, Math.PI, () => frameWall(2 * UW, [-3.6, -1.2, 1.2, 3.6], 1));
  for (const s of [-1, 1]) wallAt(p, s * UW, 0, (s * Math.PI) / 2, () => frameWall(2 * UD, [-1.35, 1.35], 2));

  // ---- eaves on the long sides, the gable roof, timber gable ends ---------------------------------------------
  let yC = 0;
  wallAt(p, 0, UD, 0, () => (yC = corbels(p, M, { u0: -UW, u1: UW, y: TOP2, out: 0.62, rng, paint: 1 })));
  wallAt(p, 0, -UD, Math.PI, () => corbels(p, M, { u0: -UW, u1: UW, y: TOP2, out: 0.62, rng, paint: 2 }));
  const thick = 0.22;
  const R = roofShape({ kind: 'gable', hw: UW + 0.55, hd: UD + 0.62 + 0.28, yE: yC + thick, pitch: PITCH });
  roofSlab(p, M.slate, R, { thick });
  for (const s of [-1, 1]) {
    wallAt(p, s * UW, 0, (s * Math.PI) / 2, () => {
      gableEnd(p, M.timber, R, UD, TOP2, thick, 0.16);
      // a red tie beam and a small dark vent under the apex
      p.cube(M.red, -UD, TOP2 + 0.02, 0.06, UD, TOP2 + 0.16, 0.12, 0.02);
      p.cube(M.glass, -0.22, yC + 0.55, 0.06, 0.22, yC + 0.85, 0.1);
      p.cube(M.ochre, -0.3, yC + 0.47, 0.07, 0.3, yC + 0.55, 0.12, 0.03);
      p.cube(M.ochre, -0.3, yC + 0.85, 0.07, 0.3, yC + 0.93, 0.12, 0.03);
    });
  }
  const sn = roofSnow(p, M.snow, R, { depth: 0.42, over: 0.14, seed: 51 });
  const lines = roofEaves(p, M.ice, R, { thick, rng, seed: 43, density: 2.3, max: 0.75 });
  C.eaves(p, lines, name);
  const top = finial(p, M, 0, sn.top - 0.12, 0, 0.8);
  C.ridge(p, [-R.hw + 0.3, sn.at(-R.hw + 0.3, 0), 0], [R.hw - 0.3, sn.at(R.hw - 0.3, 0), 0], name);
  C.perch(p, [0, top, 0], [-R.hw * 0.6, sn.at(-R.hw * 0.6, 0) + 0.05, 0], [R.hw * 0.6, sn.at(R.hw * 0.6, 0) + 0.05, 0]);

  // ---- drifts: the south end and the back (windward), clear of the back door ----------------------------------
  wallAt(p, -HW - 0.26, 0, -Math.PI / 2, () => drift(p, M.snow, { u0: -HD, u1: HD - 0.3, depth: 0.9, h: 0.5, seed: 91 }));
  wallAt(p, 0, -HD - 0.26, Math.PI, () => {
    drift(p, M.snow, { u0: -HW, u1: -1.6, depth: 0.55, h: 0.36, seed: 93 });
    drift(p, M.snow, { u0: 1.6, u1: HW - 0.4, depth: 0.5, h: 0.3, seed: 94 });
  });

  C.footprint(p, name, { w: 2 * HW, d: 2 * HD, floorY: FOOT, eaveY: R.yE - thick, roofTop: top, ridgeY: sn.top });
  C.collider(p, { x: 0, z: 0, hw: HW + 0.26, hd: HD + 0.26 });
  C.pool(p, { x: 0, z: 0, rx: HW + 0.7, rz: HD + 0.9, box: true, lean: 0.3 });
}

// ---------------------------------------------------------------------------------------------
// the kitchen

export const KITCHEN = { HW: 3.5, HD: 3, FOOT: 0.25, TOP: 3.2, PITCH: 32 * DEG, DOOR: 1.1, CHIM: [1.55, -1.55] };

export function buildKitchen(p, M, C, rng) {
  const { HW, HD, FOOT, TOP, PITCH, DOOR, CHIM } = KITCHEN;
  const name = 'kitchen';
  const base = Math.min(p.ground(-HW, -HD), p.ground(HW, -HD), p.ground(-HW, HD), p.ground(HW, HD), 0) - 0.6;
  p.cube(M.stone, -HW - 0.2, base, -HD - 0.2, HW + 0.2, FOOT - 0.08, HD + 0.2, -0.03);
  p.cube(M.stone, -HW - 0.25, FOOT - 0.08, -HD - 0.25, HW + 0.25, FOOT, HD + 0.25, 0.1);
  // stone walls, quoins, a white-washed band and the wall plate
  p.cube(M.stone, -HW, FOOT, -HD, HW, TOP, HD, 0.02);
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) quoins(p, M.stone, { x: sx * HW, z: sz * HD, sx, sz, y0: FOOT, y1: TOP - 0.7, rng });
  p.cube(M.wash, -HW - 0.03, TOP - 0.66, -HD - 0.03, HW + 0.03, TOP - 0.22, HD + 0.03, 0.02);
  p.cube(M.beam, -HW - 0.06, TOP - 0.22, -HD - 0.06, HW + 0.06, TOP, HD + 0.06, 0.04);

  // ---- the front (west, into the courtyard): the door, its warm doorstep, a window -------------------------
  wallAt(p, 0, HD, 0, () => {
    himDoor(p, M, { u: DOOR, y0: FOOT, w: 1.1, h: 2.05, rng, paint: 2, leaves: 1, threshold: false, lintel: false });
    // a little warm pane over the door (lit at night), the hood above
    p.cube(M.glass, DOOR - 0.36, FOOT + 2.38, 0.02, DOOR + 0.36, FOOT + 2.62, 0.06);
    p.cube(M.ochre, DOOR - 0.42, FOOT + 2.32, 0.03, DOOR + 0.42, FOOT + 2.38, 0.09, 0.02);
    p.cube(M.ochre, DOOR - 0.42, FOOT + 2.62, 0.03, DOOR + 0.42, FOOT + 2.68, 0.09, 0.02);
    // the doorstep: a broad stone slab, swept clear (the cat's warm spot)
    p.cube(M.stoneClear, DOOR - 0.8, -0.1, 0.0, DOOR + 0.8, FOOT - 0.02, 0.95, 0.06);
    p.cube(M.stoneClear, DOOR - 0.86, FOOT - 0.06, -0.02, DOOR + 0.86, FOOT + 0.04, 1.0, 0.12);
    C.hook(p, 'kitchenStep', DOOR, FOOT + 0.04, 0.55, { ry: Math.atan2(p.dir(0, 0, 1).x, p.dir(0, 0, 1).z), w: 1.7, d: 1.0 });
    C.door(p, 'kitchen', DOOR, FOOT, 0.55, { w: 1.1, h: 2.05, building: name });
    C.surface(p, { x0: DOOR - 0.86, x1: DOOR + 0.86, z0: 0.02, z1: 1.0, y: FOOT + 0.04 });
    const r = himWindow(p, M, { u: -1.6, y0: FOOT + 1.0, w: 0.85, h: 0.95, rng, paint: 0, snowMat: M.snow, iceMat: M.ice });
    C.win(p, r, { building: name, sill: true });
    // the doorstep's light: warmer, close, a little flicker (the stove inside)
    C.light(p, DOOR, FOOT + 1.0, 0.9, { radius: 3.0, intensity: 3.0, color: '#ffbe6a', flicker: 0.06 });
  });
  // ---- the back (east, the side the default view sees): two windows, lit ---------------------------------------
  // (look round 2) and between them, high up, a small window over a deep snowy stone sill: the cat's day spot. It sits
  // high (about 1.95 m) because the courtyard's east wall stands 1.5 m in front of this wall and hides everything under
  // about 1.75 m from the default view (az 45); there the sill and the cat on it show over the wall's coping. The cat
  // gets up and down from the lane between the kitchen and the wall (`via`: her way in, world [x, z] points from the
  // courtyard south of the kitchen, through the lane's south mouth, to the lane under the sill; from `lane` on the
  // points are inside the lane, narrower than a walker's circle, so she follows them as a path). Its own seeded stream
  // (KITCHEN_SILL_SEED), so the shared one, and everything built after the kitchen, is as it was.
  const way = [[HW + 1.55, -HD - 0.1], [HW + 0.5, -HD - 0.55], [0, -HD - 0.64]].map(([lx, lz]) => {
    const q = p.world(lx, 0, lz);
    return [+q.x.toFixed(3), +q.z.toFixed(3)];
  });
  wallAt(p, 0, -HD, Math.PI, () => {
    for (const [u, k] of [[-1.6, 1], [1.6, 2]]) {
      const r = himWindow(p, M, { u, y0: FOOT + 1.0, w: 0.85, h: 0.95, rng, paint: k, snowMat: M.snow, iceMat: M.ice });
      C.win(p, r, { building: name, sill: true });
    }
    C.light(p, 0, FOOT + 1.0, 1.0, { radius: 3.4, intensity: 2.0 });
    const r2 = new Rng(KITCHEN_SILL_SEED);
    const sy = 1.95;
    const r = himWindow(p, M, { u: 0, y0: sy + 0.1, w: 0.5, h: 0.3, rng: r2, paint: 0, panes: [2, 1], hood: false, lintel: false, sill: false, snowMat: M.snow, iceMat: M.ice });
    C.win(p, r, { building: name });
    // the sill: a deep slab on two stepped corbels, snow lying on it (the engine's cover on the stone) and heaped at
    // both ends, the middle where she lies kept low
    p.cube(M.stone, -0.66, sy - 0.14, -0.02, 0.66, sy, 0.5, 0.06);
    p.cube(M.stone, -0.7, sy - 0.17, 0.42, 0.7, sy - 0.11, 0.52, -0.04);
    for (const s of [-1, 1]) {
      p.cube(M.stone, s * 0.5 - 0.08, sy - 0.32, 0.0, s * 0.5 + 0.08, sy - 0.14, 0.38, -0.05);
      p.cube(M.stone, s * 0.5 - 0.07, sy - 0.5, 0.0, s * 0.5 + 0.07, sy - 0.32, 0.22, -0.08);
      snowBead(p, M.snow, { x0: s > 0 ? 0.36 : -0.68, x1: s > 0 ? 0.68 : -0.36, y: sy - 0.01, z: 0.25, w: 0.5, h: 0.16, seed: 131 + s });
    }
    snowBead(p, M.snow, { x0: -0.6, x1: 0.6, y: sy - 0.02, z: 0.46, w: 0.1, h: 0.05, seed: 135 });
    const n = p.dir(0, 0, 1);
    C.hook(p, 'catSill', 0, sy, 0.27, { ry: Math.atan2(n.x, n.z), w: 1.32, d: 0.52, via: way, lane: 1 });
    C.surface(p, { x0: -0.66, x1: 0.66, z0: -0.02, z1: 0.5, y: sy });
  });
  // ---- the south end (the sun side): a window with a deep, swept stone sill (the cat's day spot until look round 2,
  // when it moved to the east wall: from the default view the east gate's roof stands in front of this one) --------
  wallAt(p, HW, 0, Math.PI / 2, () => {
    const r = himWindow(p, M, { u: 0, y0: FOOT + 1.05, w: 0.85, h: 0.95, rng, paint: 1, sill: false, snowMat: M.snow, iceMat: M.ice });
    C.win(p, r, { building: name });
    const sy = FOOT + 0.85;
    p.cube(M.stoneClear, -0.68, sy - 0.14, -0.02, 0.68, sy, 0.52, 0.1);
    p.cube(M.stone, -0.6, sy - 0.32, 0.0, -0.44, sy - 0.14, 0.4, -0.04);
    p.cube(M.stone, 0.44, sy - 0.32, 0.0, 0.6, sy - 0.14, 0.4, -0.04);
    C.hook(p, 'southSill', 0, sy, 0.27, { ry: Math.atan2(p.dir(0, 0, 1).x, p.dir(0, 0, 1).z), w: 1.36, d: 0.54 });
    C.surface(p, { x0: -0.68, x1: 0.68, z0: -0.02, z1: 0.52, y: sy });
  });
  wallAt(p, -HW, 0, -Math.PI / 2, () => {
    const r = himWindow(p, M, { u: 0.6, y0: FOOT + 1.2, w: 0.6, h: 0.7, rng, paint: 2, panes: [2, 2], snowMat: M.snow, iceMat: M.ice, lit: false });
    C.win(p, r, { building: name, sill: true });
  });

  // ---- eaves, roof, stone gable ends --------------------------------------------------------------------------
  let yC = 0;
  wallAt(p, 0, HD, 0, () => (yC = corbels(p, M, { u0: -HW, u1: HW, y: TOP, out: 0.55, rng, paint: 2 })));
  wallAt(p, 0, -HD, Math.PI, () => corbels(p, M, { u0: -HW, u1: HW, y: TOP, out: 0.55, rng, paint: 0 }));
  const thick = 0.22;
  const R = roofShape({ kind: 'gable', hw: HW + 0.5, hd: HD + 0.55 + 0.3, yE: yC + thick, pitch: PITCH });
  roofSlab(p, M.slate, R, { thick });
  for (const s of [-1, 1]) {
    wallAt(p, s * (HW - 0.25), 0, (s * Math.PI) / 2, () => {
      gableEnd(p, M.stone, R, HD, TOP - 0.02, thick, 0.5, 0.02);
      p.cube(M.wash, -HD - 0.03, TOP - 0.02, 0.25, HD + 0.03, TOP + 0.08, 0.3, 0.1);
      p.cube(M.glass, -0.2, yC + 0.5, 0.24, 0.2, yC + 0.8, 0.28);
      p.cube(M.teal, -0.28, yC + 0.42, 0.25, 0.28, yC + 0.5, 0.31, 0.03);
    });
  }
  // the chimney: a stone stack through the back slope, a collar, slate vents and a cap
  const [cx, cz] = CHIM;
  const top = R.f(cx, cz) + 1.35;
  p.cube(M.stone, cx - 0.42, TOP - 0.4, cz - 0.42, cx + 0.42, top, cz + 0.42, 0.04);
  p.cube(M.stone, cx - 0.5, top - 0.22, cz - 0.5, cx + 0.5, top, cz + 0.5, 0.12);
  for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) p.cube(M.stone, cx + dx * 0.33 - 0.08, top, cz + dz * 0.33 - 0.08, cx + dx * 0.33 + 0.08, top + 0.32, cz + dz * 0.33 + 0.08, 0.06);
  p.cube(M.slate, cx - 0.56, top + 0.32, cz - 0.56, cx + 0.56, top + 0.42, cz + 0.56, -0.02);
  snowBead(p, M.snow, { x0: cx - 0.52, x1: cx + 0.52, y: top + 0.41, z: cz, w: 1.0, h: 0.2, seed: 113 });
  C.hook(p, 'kitchenChimney', cx, top + 0.2, cz);
  const sn = roofSnow(p, M.snow, R, { depth: 0.42, over: 0.14, seed: 61, skip: (x, z) => Math.abs(x - cx) < 0.44 && Math.abs(z - cz) < 0.44 });
  const lines = roofEaves(p, M.ice, R, { thick, rng, seed: 47, density: 2.3, max: 0.7 });
  C.eaves(p, lines, name);
  const ftop = finial(p, M, -1.6, sn.at(-1.6, 0) - 0.1, 0, 0.62);
  C.ridge(p, [-R.hw + 0.3, sn.at(-R.hw + 0.3, 0), 0], [R.hw - 0.3, sn.at(R.hw - 0.3, 0), 0], name);
  C.perch(p, [-1.6, ftop, 0], [cx, top + 0.62, cz], [R.hw * 0.55, sn.at(R.hw * 0.55, 0) + 0.05, 0]);

  // ---- drifts: the front's north end and the south end (windward), clear of the doorstep and the sill ------------
  wallAt(p, 0, HD + 0.25, 0, () => drift(p, M.snow, { u0: -HW - 0.1, u1: -0.6, depth: 0.7, h: 0.38, seed: 121 }));
  wallAt(p, HW + 0.25, 0, Math.PI / 2, () => {
    drift(p, M.snow, { u0: -HD, u1: -0.85, depth: 0.8, h: 0.45, seed: 123 });
    drift(p, M.snow, { u0: 0.85, u1: HD - 0.2, depth: 0.6, h: 0.32, seed: 125 });
  });

  C.footprint(p, name, { w: 2 * HW, d: 2 * HD, floorY: FOOT, eaveY: R.yE - thick, roofTop: Math.max(top + 0.6, ftop), ridgeY: sn.top });
  C.collider(p, { x: 0, z: 0, hw: HW + 0.25, hd: HD + 0.25 });
  C.pool(p, { x: 0, z: 0, rx: HW + 0.6, rz: HD + 0.8, box: true, lean: 0.3 });
}
