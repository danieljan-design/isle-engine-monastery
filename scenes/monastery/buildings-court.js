import * as THREE from 'three';
import * as L from './layout.js';
import { vary } from '../../engine/geo.js';
import {
  DEG, Part, corbels, himWindow, himDoor, hood, roofShape, roofSlab, roofSnow, roofEaves, finial, snowBead, drift, batterGeom, gableInfill, icicles,
} from './buildings-kit.js';

// The courtyard wall (2.2 m of stone with a timber cap, a slate coping and a bead of snow on top), its corner piers,
// the east gate under a little timber gate roof, the south door and the west gate (each under a slate hood, their
// leaves standing open against the inside of the wall), and the bell tower in the north-east corner, open at the top
// with its bell hanging from a beam.
//
// buildCourt draws in the world frame (the Part at identity); buildTower in the tower's frame.

const T = 0.7; // wall thickness
const CAP = 1.85; // top of the stone (the timber cap and coping above it)

/** the court's floor level */
export const courtFloor = () => (L.height(-10, -12) + L.height(10, 2) + L.height(-10, 2) + L.height(4, -12)) / 4;

export function buildCourt(p, M, C, rng) {
  const S = L.SITES;
  const FLOOR = courtFloor();
  const X0 = -14, X1 = 14, Z0 = -17, Z1 = 7;
  const segs = [];

  /** the lowest ground under a run (both faces and a little beyond), in the frame's y */
  const baseUnder = (len, reach = 0.6) => {
    let m = 0;
    for (let u = -len / 2; u <= len / 2 + 1e-6; u += 0.5) for (const v of [-reach, 0, reach]) m = Math.min(m, p.ground(u, v));
    return m - 0.45;
  };
  /** a wall run in its own frame (local x along the wall): body, plinth course, timber cap, coping, snow */
  const run = (ax, az, bx, bz, out, driftSide) => {
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.1) return;
    const ry = Math.abs(bz - az) > Math.abs(bx - ax) ? Math.PI / 2 : 0;
    p.push((ax + bx) / 2, FLOOR, (az + bz) / 2, ry);
    const base = baseUnder(len);
    p.cube(M.stone, -len / 2, base, -T / 2, len / 2, CAP, T / 2, rng.float(-0.03, 0.02));
    p.cube(M.stone, -len / 2, base, -T / 2 - 0.08, len / 2, 0.3, T / 2 + 0.08, -0.05);
    // the timber cap with short block ends under it on both faces
    p.cube(M.beam, -len / 2, CAP, -T / 2 - 0.08, len / 2, CAP + 0.15, T / 2 + 0.08, 0.02);
    const n = Math.max(1, Math.round(len / 0.62));
    for (let i = 0; i < n; i++) {
      const u = -len / 2 + ((i + 0.5) * len) / n;
      for (const s of [-1, 1]) p.cube(M.beam, u - 0.08, CAP - 0.14, s * (T / 2) - 0.02 * s, u + 0.08, CAP, s * (T / 2 + 0.12), rng.float(-0.06, 0.03));
    }
    // a low slate coping and the snow on it
    const R = roofShape({ kind: 'gable', hw: len / 2, hd: T / 2 + 0.14, yE: CAP + 0.21, pitch: 16 * DEG });
    roofSlab(p, M.slate, R, { thick: 0.07 });
    snowBead(p, M.snow, { x0: -len / 2 + 0.02, x1: len / 2 - 0.02, y: CAP + 0.2, z: 0, w: T + 0.34, h: 0.28, seed: ax * 1.3 + az * 2.1 });
    if (len > 2.5) icicles(p, M.ice, { x0: -len / 2 + 0.3, x1: len / 2 - 0.3, y: CAP + 0.12, z: out * (T / 2 + 0.16), rng, seed: ax + az, density: 0.9, max: 0.4, min: 0.12 });
    // drifts against the windward (south and west) faces, only where the ground runs on level
    if (driftSide) {
      p.push(0, 0, driftSide * T / 2 + driftSide * 0.08, driftSide > 0 ? 0 : Math.PI);
      let u0 = null;
      const flush = (u1) => {
        if (u0 !== null && u1 - u0 > 1.6) drift(p, M.snow, { u0, u1, depth: 0.85, h: 0.42, seed: ax + az * 3 + u0 });
        u0 = null;
      };
      for (let u = -len / 2 + 0.2; u <= len / 2 - 0.2; u += 0.5) {
        const ok = p.ground(u, 0.9) > -0.3 && p.ground(u, 0.0) > -0.3 && Math.sin(u * 0.9 + ax) > -0.55;
        if (ok && u0 === null) u0 = u;
        if (!ok) flush(u);
      }
      flush(len / 2 - 0.2);
      p.pop();
    }
    C.collider(p, { x: 0, z: 0, hw: len / 2, hd: T / 2 + 0.08 });
    segs.push({ a: [ax, FLOOR, az], b: [bx, FLOOR, bz] });
    p.pop();
  };
  /** a pier: a square stone post a little taller than the wall, a pyramid cap with snow */
  const pier = (x, z, w = 1.0, h = 2.45) => {
    p.push(x, FLOOR, z, 0);
    const base = Math.min(p.ground(-w / 2, -w / 2), p.ground(w / 2, -w / 2), p.ground(-w / 2, w / 2), p.ground(w / 2, w / 2), 0) - 0.45;
    p.cube(M.stone, -w / 2, base, -w / 2, w / 2, h - 0.15, w / 2, 0.03);
    p.cube(M.stone, -w / 2 - 0.08, base, -w / 2 - 0.08, w / 2 + 0.08, 0.32, w / 2 + 0.08, -0.04);
    p.cube(M.beam, -w / 2 - 0.08, h - 0.15, -w / 2 - 0.08, w / 2 + 0.08, h, w / 2 + 0.08, 0.02);
    const R = roofShape({ kind: 'pyramid', hw: w / 2 + 0.14, hd: w / 2 + 0.14, yE: h + 0.08, pitch: 28 * DEG });
    roofSlab(p, M.slate, R, { thick: 0.08 });
    roofSnow(p, M.snow, R, { depth: 0.24, over: 0.06, step: 0.2, seed: x + z * 2, lipL: 0.2 });
    C.collider(p, { x: 0, z: 0, hw: w / 2 + 0.08, hd: w / 2 + 0.08 });
    C.perch(p, [0, h + 0.08 + R.t * R.hd + 0.25, 0]);
    p.pop();
  };

  // corner piers (the tower takes the north-east corner)
  pier(X0, Z0);
  pier(X0, Z1);
  pier(X1, Z1);

  // the runs between piers, openings and the tower
  run(X0 + 0.5, Z0, 10, Z0, -1, 0); // north
  run(X0, Z0 + 0.5, X0, -1.5, -1, -1); // west, north of the west gate
  run(X0, 1.5, X0, Z1 - 0.5, -1, -1); // west, south of it
  run(X0 + 0.5, Z1, -3.0, Z1, 1, 1); // south, west of the south door
  run(0.0, Z1, X1 - 0.5, Z1, 1, 1); // south, east of it
  run(X1, -13, X1, 1.5, 1, 0); // east, north of the gate

  // ---- the east gate: two piers, beams and carved eaves, a little gable roof; leaves open inward ----------------
  {
    const g = S.gate;
    p.push(g.x, FLOOR, g.z, g.ry);
    const W = g.w / 2; // 1.5
    for (const s of [-1, 1]) {
      p.push(s * (W + 0.5), 0, 0, 0);
      const base = Math.min(p.ground(-0.5, -0.5), p.ground(0.5, 0.5), 0) - 0.45;
      p.cube(M.stone, -0.5, base, -0.5, 0.5, 2.9, 0.5, 0.02);
      p.cube(M.stone, -0.58, base, -0.58, 0.58, 0.32, 0.58, -0.04);
      C.collider(p, { x: 0, z: 0, hw: 0.58, hd: 0.58 });
      p.pop();
    }
    // lintel beams front and back, a painted board between
    for (const s of [-1, 1]) p.cube(M.beam, -W - 1.0, 2.9, s * 0.42 - 0.09, W + 1.0, 3.1, s * 0.42 + 0.09, 0.02);
    p.cube(M.red, -W, 2.62, -0.36, W, 2.9, 0.36, 0.0);
    p.cube(M.ochre, -W, 2.55, -0.38, W, 2.62, 0.38, 0.03);
    let yC = 0;
    p.push(0, 0, 0.5, 0);
    yC = corbels(p, M, { u0: -W - 1.0, u1: W + 1.0, y: 3.1, out: 0.48, s: 0.34, rng, paint: 0 });
    p.pop();
    p.push(0, 0, -0.5, Math.PI);
    corbels(p, M, { u0: -W - 1.0, u1: W + 1.0, y: 3.1, out: 0.48, s: 0.34, rng, paint: 1 });
    p.pop();
    const R = roofShape({ kind: 'gable', hw: W + 1.45, hd: 0.5 + 0.48 + 0.42, yE: yC + 0.2, pitch: 30 * DEG });
    roofSlab(p, M.slate, R, { thick: 0.2 });
    // gable ends: timber infill over the piers with a teal board
    for (const s of [-1, 1]) {
      p.push(s * (W + 1.0), 0, 0, s * Math.PI / 2);
      p.add(vary(gableInfill(1.0, 3.1, yC + R.t * (R.hd - 0.5) - 0.02, yC + R.t * R.hd - 0.02, 0.12), -0.02), M.timber);
      p.cube(M.teal, -0.42, yC + 0.05, 0.05, 0.42, yC + 0.17, 0.09, 0.02);
      p.pop();
    }
    const sn = roofSnow(p, M.snow, R, { depth: 0.36, over: 0.12, seed: 41, lipL: 0.35 });
    const lines = roofEaves(p, M.ice, R, { thick: 0.2, rng, seed: 17, density: 2.4, max: 0.6 });
    C.eaves(p, lines, 'gate');
    const top = finial(p, M, 0, sn.top - 0.08, 0, 0.62);
    C.perch(p, [0, top, 0]);
    C.ridge(p, [-R.hw + 0.3, sn.at(-R.hw + 0.3, 0), 0], [R.hw - 0.3, sn.at(R.hw - 0.3, 0), 0], 'gate');
    // the threshold, the leaves standing open against the piers' inner faces
    p.cube(M.stone, -W, -0.25, -0.5, W, 0.04, 0.5, 0.05);
    for (const s of [-1, 1]) {
      p.push(s * W, 0, -0.56, s > 0 ? 0 : Math.PI);
      leaf(p, M, 1.15, 2.45, rng);
      C.collider(p, { x: 0.6, z: -0.06, hw: 0.6, hd: 0.08 });
      p.pop();
    }
    C.door(p, 'gate', 0, 0, 0, { w: g.w, h: 2.9, kind: 'gate' });
    C.hook(p, 'gateOutside', 0, 0, 1.6);
    C.hook(p, 'gateInside', 0, 0, -1.6);
    C.footprint(p, 'gate', { w: 2 * W + 2, d: 1, floorY: 0, eaveY: R.yE - 0.2, roofTop: top, ridgeY: sn.top });
    C.pool(p, { x: 0, z: 0, rx: W + 1.4, rz: 1.3, box: true, lean: 0.25, strength: 0.7 });
    p.pop();
  }

  // ---- the south door and the west gate: small piers, a slate hood, one leaf open inward ---------------------
  const doorway = (s, key) => {
    p.push(s.x, FLOOR, s.z, s.ry);
    const W = s.w / 2; // 0.8
    for (const k of [-1, 1]) {
      p.push(k * (W + 0.35), 0, 0, 0);
      const base = Math.min(p.ground(-0.35, -0.45), p.ground(0.35, 0.45), 0) - 0.45;
      p.cube(M.stone, -0.35, base, -0.45, 0.35, 2.6, 0.45, 0.02);
      p.cube(M.stone, -0.42, base, -0.52, 0.42, 0.32, 0.52, -0.04);
      C.collider(p, { x: 0, z: 0, hw: 0.42, hd: 0.52 });
      p.pop();
    }
    for (const k of [-1, 1]) p.cube(M.beam, -W - 0.7, 2.6, k * 0.36 - 0.08, W + 0.7, 2.76, k * 0.36 + 0.08, 0.02);
    p.cube(M.red, -W, 2.4, -0.3, W, 2.6, 0.3, 0.0);
    let yC = 0;
    p.push(0, 0, 0.45, 0);
    yC = corbels(p, M, { u0: -W - 0.7, u1: W + 0.7, y: 2.76, out: 0.36, s: 0.32, rng, paint: 2 });
    p.pop();
    p.push(0, 0, -0.45, Math.PI);
    corbels(p, M, { u0: -W - 0.7, u1: W + 0.7, y: 2.76, out: 0.36, s: 0.32, rng, paint: 0 });
    p.pop();
    const R = roofShape({ kind: 'gable', hw: W + 1.0, hd: 0.45 + 0.36 + 0.34, yE: yC + 0.16, pitch: 32 * DEG });
    roofSlab(p, M.slate, R, { thick: 0.16 });
    for (const k of [-1, 1]) {
      p.push(k * (W + 0.7), 0, 0, k * Math.PI / 2);
      p.add(vary(gableInfill(0.9, 2.76, yC + R.t * (R.hd - 0.45) - 0.02, yC + R.t * R.hd - 0.02, 0.1), -0.02), M.timber);
      p.pop();
    }
    const sn = roofSnow(p, M.snow, R, { depth: 0.3, over: 0.1, seed: s.x + 7, lipL: 0.3 });
    const lines = roofEaves(p, M.ice, R, { thick: 0.16, rng, seed: s.z + 3, density: 2.4, max: 0.5 });
    C.eaves(p, lines, key);
    C.ridge(p, [-R.hw + 0.2, sn.at(-R.hw + 0.2, 0), 0], [R.hw - 0.2, sn.at(R.hw - 0.2, 0), 0], key);
    C.perch(p, [0, sn.top + 0.05, 0]);
    p.cube(M.stone, -W, -0.25, -0.45, W, 0.04, 0.45, 0.05);
    // the leaf stands open against the inside of the wall on the side no route passes (local -x: west of the
    // south door, north of the west gate)
    p.push(-W, 0, -0.54, Math.PI);
    leaf(p, M, s.w - 0.05, 2.35, rng);
    C.collider(p, { x: (s.w - 0.05) / 2, z: -0.06, hw: (s.w - 0.05) / 2, hd: 0.08 });
    p.pop();
    C.door(p, key, 0, 0, 0, { w: s.w, h: 2.4, kind: 'door' });
    C.footprint(p, key, { w: 2 * W + 1.4, d: 0.9, floorY: 0, eaveY: R.yE - 0.16, roofTop: sn.top, ridgeY: sn.top });
    C.pool(p, { x: 0, z: 0, rx: W + 1.0, rz: 1.0, box: true, lean: 0.2, strength: 0.6 });
    p.pop();
  };
  doorway(S.southDoor, 'southDoor');
  doorway(S.westGate, 'westGate');

  C.D.court = { floorY: FOOT_Y(FLOOR), wallH: 2.2, wallTop: +(FLOOR + CAP + 0.48).toFixed(3), thickness: T, rect: { x0: X0, x1: X1, z0: Z0, z1: Z1 }, segments: segs };
  C.D.courtFloor = FLOOR;
}
const FOOT_Y = (y) => +y.toFixed(3);

/** an open door leaf in its frame: hinge at x = 0, the leaf running to +x, its face towards +z */
function leaf(p, M, w, h, rng) {
  const nb = Math.max(3, Math.round(w / 0.32));
  for (let i = 0; i < nb; i++) {
    const a = (w * i) / nb, b = (w * (i + 1)) / nb;
    p.cube(M.red, a + 0.005, 0.03, -0.08, b - 0.005, h, 0, rng.float(-0.05, 0.05) + (i % 2 ? -0.03 : 0.02));
  }
  for (const fy of [0.22, 0.75]) {
    p.cube(M.beam, 0.04, h * fy, 0, w - 0.04, h * fy + 0.1, 0.03, -0.02);
    const ns = Math.max(2, Math.round(w / 0.24));
    for (let i = 0; i < ns; i++) {
      const u = ((i + 0.5) * w) / ns;
      // studs on both faces (the leaf is seen from either side, whichever way it opened)
      p.cube(M.gold, u - 0.035, h * fy + 0.15, 0, u + 0.035, h * fy + 0.22, 0.04);
      p.cube(M.gold, u - 0.035, h * fy + 0.15, -0.12, u + 0.035, h * fy + 0.22, -0.08);
    }
    p.cube(M.beam, 0.04, h * fy, -0.11, w - 0.04, h * fy + 0.1, -0.08, -0.02);
  }
}

// ---------------------------------------------------------------------------------------------
// the bell tower (frame: the tower's centre on the ground; +z south, into the courtyard)

// the open belfry is tall and the eaves short, so the bell shows between the rail and the eave from the 30 degree view
export const TOWER = { HW: 2.0, FOOT: 0.3, BODY: 6.0, BATTER: 0.15, POSTS: 9.1, HOOK: 8.62, DROP: 0.62, BELL: 0.86 };

export function buildTower(p, M, C, rng) {
  const { HW, FOOT, BODY, BATTER, POSTS, HOOK, DROP, BELL } = TOWER;
  const name = 'bellTower';
  const inset = (y) => (BATTER * (y - FOOT)) / (BODY - FOOT);
  const base = Math.min(p.ground(-HW, -HW), p.ground(HW, -HW), p.ground(-HW, HW), p.ground(HW, HW), 0) - 0.6;
  p.cube(M.stone, -HW - 0.15, base, -HW - 0.15, HW + 0.15, FOOT, HW + 0.15, -0.03);
  p.cube(M.stone, -HW - 0.2, FOOT - 0.08, -HW - 0.2, HW + 0.2, FOOT, HW + 0.2, 0.1);
  // the battered stone body, a lighter string course, a white-washed band and the dark frieze at the top
  const band = (y0, y1, mat, out, light) => {
    const a = HW - inset(y0) + out, b = HW - inset(y1) + out;
    p.add(vary(batterGeom(a, a, b, b, y0, y1), light), mat);
  };
  band(FOOT, BODY, M.stone, 0, 0);
  band(3.0, 3.18, M.stone, 0.05, 0.14);
  band(4.75, 5.55, M.wash, 0.03, 0.02);
  band(5.55, BODY, M.frieze, 0.05, 0);
  band(BODY - 0.08, BODY, M.wash, 0.07, 0.1);
  // slits on every face, a door on the courtyard side under a hood
  const face = (ry, fn) => {
    p.push(0, 0, 0, ry);
    fn();
    p.pop();
  };
  for (let k = 0; k < 4; k++) {
    face((k * Math.PI) / 2, () => {
      for (const [y0, hh] of [[1.75, 0.75], [3.6, 0.75]]) {
        if (k === 0 && y0 < 3) continue;
        p.push(0, 0, HW - inset(y0 + 0.4) + 0.005, 0);
        const r = himWindow(p, M, { u: 0, y0, w: 0.3, h: hh, rng, paint: k + (y0 > 3 ? 1 : 0), panes: [1, 2], hood: false, sillSnow: true, snowMat: M.snow, lintel: false, lit: (k + (y0 > 3 ? 1 : 0)) % 2 === 0 });
        C.win(p, r, { building: name, sill: true });
        p.pop();
      }
    });
  }
  face(0, () => {
    p.push(0, 0, HW - inset(1.2) + 0.01, 0);
    himDoor(p, M, { u: 0, y0: FOOT, w: 1.0, h: 1.95, rng, paint: 0, leaves: 1, lintel: false });
    hood(p, M, { u: 0, y: FOOT + 2.45, w: 1.7, d: 0.62, rng, seed: 61 });
    C.door(p, 'tower', 0, FOOT, 0.3, { w: 1.0, h: 1.95, building: name });
    p.pop();
  });

  // ---- the belfry: a deck on painted block ends, four red posts, a rail, the bell beam ----------------------
  const B = HW - BATTER;
  p.cube(M.deck, -B - 0.08, BODY, -B - 0.08, B + 0.08, BODY + 0.15, B + 0.08, 0.02);
  for (let k = 0; k < 4; k++) {
    face((k * Math.PI) / 2, () => {
      for (let i = 0; i < 9; i++) {
        const u = -B + 0.2 + (i * (2 * B - 0.4)) / 8;
        p.cube(M[['red', 'ochre', 'teal'][(i + k) % 3]], u - 0.08, BODY - 0.16, B - 0.1, u + 0.08, BODY, B + 0.16, rng.float(-0.04, 0.04));
      }
      // the rail between the corner posts
      const ry0 = BODY + 0.15;
      p.cube(M.beam, -B + 0.15, ry0, B - 0.12, B - 0.15, ry0 + 0.1, B - 0.02, -0.03);
      p.cube(M.ochre, -B + 0.15, ry0 + 0.1, B - 0.09, B - 0.15, ry0 + 0.62, B - 0.05, 0.0);
      p.cube(M.teal, -B + 0.15, ry0 + 0.32, B - 0.1, B - 0.15, ry0 + 0.4, B - 0.03, 0.02);
      p.cube(M.red, -B + 0.1, ry0 + 0.62, B - 0.14, B - 0.1, ry0 + 0.74, B + 0.0, 0.06);
      snowBead(p, M.snow, { x0: -B + 0.15, x1: B - 0.15, y: ry0 + 0.74, z: B - 0.07, w: 0.2, h: 0.08, seed: k * 5 + 1 });
      // the top plate
      p.cube(M.beam, -B - 0.05, POSTS, B - 0.2, B + 0.05, POSTS + 0.16, B + 0.02, 0.02);
    });
  }
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const x = sx * (B - 0.16), z = sz * (B - 0.16);
    p.cube(M.red, x - 0.15, BODY + 0.15, z - 0.15, x + 0.15, POSTS, z + 0.15, rng.float(-0.03, 0.03));
    p.cube(M.ochre, x - 0.2, POSTS - 0.3, z - 0.2, x + 0.2, POSTS - 0.1, z + 0.2, 0.03);
  }
  // the bell beam, with brackets at the posts
  p.cube(M.beam, -B, HOOK + 0.02, -0.1, B, HOOK + 0.22, 0.1, 0.0);
  for (const s of [-1, 1]) p.beam(M.beam, [s * (B - 0.3), POSTS - 0.55, 0], [s * (B - 0.75), HOOK + 0.05, 0], 0.1, 0.1, -0.03);
  // the eaves and the pyramid roof
  let yC = 0;
  for (let k = 0; k < 4; k++) face((k * Math.PI) / 2, () => {
    p.push(0, 0, B, 0);
    const y = corbels(p, M, { u0: -B, u1: B, y: POSTS + 0.16, out: 0.42, s: 0.34, rng, paint: k });
    if (k === 0) yC = y;
    p.pop();
  });
  const thick = 0.2;
  const R = roofShape({ kind: 'pyramid', hw: B + 0.58, hd: B + 0.58, yE: yC + thick, pitch: 30 * DEG });
  roofSlab(p, M.slate, R, { thick });
  const sn = roofSnow(p, M.snow, R, { depth: 0.36, over: 0.12, seed: 31, lipL: 0.36 });
  const lines = roofEaves(p, M.ice, R, { thick, rng, seed: 23, density: 2.3, max: 0.65 });
  C.eaves(p, lines, name);
  const top = finial(p, M, 0, sn.top - 0.12, 0, 0.9);
  C.perch(p, [0, top, 0], ...[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz]) => [sx * R.hw * 0.5, sn.at(sx * R.hw * 0.5, sz * R.hw * 0.5) + 0.05, sz * R.hw * 0.5]));
  C.ridge(p, [0, sn.top, 0], [0, sn.top, 0], name);

  // ---- the bell, on its own pivot at the hook (anchors.towerBell.pivot swings it about the beam, x) -----------
  const bp = new Part('buildings:towerBell');
  bp.push(0, -DROP, 0);
  const prof = [[0.0, 0.02], [0.1, 0.0], [0.2, -0.05], [0.25, -0.14], [0.27, -0.34], [0.31, -0.56], [0.4, -0.74], [0.45, -0.82], [0.44, -0.86], [0.37, -0.84], [0.31, -0.66], [0.24, -0.3], [0.16, -0.16], [0.0, -0.14]];
  const lathe = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 12);
  bp.add(vary(lathe, 0.0), M.bronze);
  bp.add(vary(new THREE.TorusGeometry(0.43, 0.035, 4, 12).rotateX(Math.PI / 2), 0.08), M.bronze, 0, -0.62, 0);
  bp.add(vary(new THREE.TorusGeometry(0.29, 0.03, 4, 12).rotateX(Math.PI / 2), 0.08), M.bronze, 0, -0.28, 0);
  bp.cube(M.iron, -0.08, 0, -0.06, 0.08, 0.06, 0.06);
  bp.add(new THREE.TorusGeometry(0.07, 0.025, 4, 8), M.iron, 0, 0.07, 0, Math.PI / 2);
  bp.add(new THREE.SphereGeometry(0.08, 6, 4), M.iron, 0, -0.74, 0);
  bp.cube(M.iron, -0.015, -0.7, -0.015, 0.015, -0.12, 0.015);
  bp.pop();
  // the hanger: two iron straps from the beam to the crown
  for (const s of [-1, 1]) bp.cube(M.iron, s * 0.06 - 0.02, -DROP + 0.05, -0.025, s * 0.06 + 0.02, 0.02, 0.025);
  const pivot = new THREE.Group();
  pivot.name = 'buildings:towerBellPivot';
  const hookW = p.world(0, HOOK, 0);
  pivot.position.copy(hookW);
  pivot.rotation.y = Math.atan2(p.dir(0, 0, 1).x, p.dir(0, 0, 1).z);
  pivot.add(bp.build({ name: 'buildings:towerBell' }));
  let sway = 0;
  C.D.bell = {
    pivot,
    at: { x: hookW.x, y: hookW.y, z: hookW.z, hook: [hookW.x, hookW.y, hookW.z], crown: +(hookW.y - DROP).toFixed(3), bottom: +(hookW.y - DROP - BELL).toFixed(3), height: BELL, radius: 0.45 },
    swing: 0,
    update(dt, env) {
      // a slow sway in the wind (more in the blizzard); anything else may add its own swing on top
      sway += dt;
      const w = env?.windStrength ?? 0.3;
      pivot.rotation.x = this.swing + Math.sin(sway * 1.3) * 0.025 * w + Math.sin(sway * 0.47 + 1) * 0.015 * w;
    },
  };

  C.footprint(p, name, { w: 2 * HW, d: 2 * HW, floorY: FOOT, eaveY: R.yE - thick, roofTop: top, ridgeY: sn.top });
  C.collider(p, { x: 0, z: 0, hw: HW + 0.2, hd: HW + 0.2 });
  C.pool(p, { x: 0, z: 0, rx: HW + 0.6, rz: HW + 0.6, box: true, lean: 0.4 });
  // a drift in the angle by the door (windward, south-west) and against the west face
  face(0, () => {
    p.push(0, 0, HW + 0.2, 0);
    drift(p, M.snow, { u0: -HW - 0.1, u1: -0.75, depth: 0.7, h: 0.4, seed: 71 });
    drift(p, M.snow, { u0: 0.75, u1: HW, depth: 0.6, h: 0.3, seed: 73 });
    p.pop();
  });
  face(-Math.PI / 2, () => {
    p.push(0, 0, HW + 0.2, 0);
    drift(p, M.snow, { u0: -HW + 0.3, u1: HW - 0.2, depth: 0.8, h: 0.45, seed: 75 });
    p.pop();
  });
}
