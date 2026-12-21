import * as THREE from 'three';
import * as L from './layout.js';
import { vary, cyl, cone } from '../../engine/geo.js';
import {
  DEG, corbels, himWindow, himDoor, hood, roofShape, roofSlab, roofSnow, roofEaves, finial, snowBead, drift, quoins, gableInfill, batterGeom,
} from './buildings-kit.js';

// The small buildings away from the courtyard: the bathhouse at the Springs (4 x 3, facing the pools, a small bell
// hangs from its front eave), the hermit's hut on the West Spur (3.5 x 3, thick battered stone, a stovepipe that
// smokes, its bell at the front corner) and the summit pavilion (an open timber roof on four red posts over the great
// bell, on a stone platform with steps).
//
// Local frames: origin at the footprint's centre on the pad, +z the front.

const wallAt = (p, x, z, ry, fn) => {
  p.push(x, 0, z, ry);
  const r = fn();
  p.pop();
  return r;
};
function gableEnd(p, mat, R, half, y0, thick, depth, light = -0.02) {
  const soff = R.yE - thick;
  p.add(vary(gableInfill(2 * half, y0, soff + R.t * (R.hd - half) - 0.02, soff + R.t * R.hd - 0.02, depth), light), mat);
}
/** a point in the frame for a world (x, z) (the plan's bell spots) */
function localOf(p, x, z) {
  const v = new THREE.Vector3(x, 0, z).applyMatrix4(p.m.clone().invert());
  return [v.x, v.z];
}

// ---------------------------------------------------------------------------------------------
// the bathhouse

export function buildBathhouse(p, M, C, rng) {
  const HW = 2, HD = 1.5, FOOT = 0.25, TOP = 2.4;
  const name = 'bathhouse';
  const base = Math.min(p.ground(-HW, -HD), p.ground(HW, -HD), p.ground(-HW, HD), p.ground(HW, HD), 0) - 0.5;
  p.cube(M.stone, -HW - 0.18, base, -HD - 0.18, HW + 0.18, FOOT - 0.07, HD + 0.18, -0.03);
  p.cube(M.stone, -HW - 0.23, FOOT - 0.07, -HD - 0.23, HW + 0.23, FOOT, HD + 0.23, 0.1);
  p.cube(M.wash, -HW, FOOT, -HD, HW, TOP, HD, 0.02);
  p.cube(M.stone, -HW - 0.04, FOOT, -HD - 0.04, HW + 0.04, 0.85, HD + 0.04, -0.02);
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) quoins(p, M.stone, { x: sx * HW, z: sz * HD, sx, sz, y0: 0.85, y1: TOP - 0.3, rng, step: 0.38 });
  p.cube(M.beam, -HW - 0.05, TOP - 0.2, -HD - 0.05, HW + 0.05, TOP, HD + 0.05, 0.04);

  // front: the door and a window towards the pools; the bell hangs from the eave between them
  wallAt(p, 0, HD, 0, () => {
    himDoor(p, M, { u: 0.75, y0: FOOT, w: 0.95, h: 1.8, rng, paint: 2, leaves: 1, lintel: false });
    C.door(p, 'bathhouse', 0.75, FOOT, 0.4, { w: 0.95, h: 1.8, building: name });
    const r = himWindow(p, M, { u: -1.15, y0: FOOT + 0.95, w: 0.66, h: 0.72, rng, paint: 0, panes: [2, 2], lintel: false, snowMat: M.snow });
    C.win(p, r, { building: name, sill: true });
    C.light(p, -0.2, FOOT + 0.9, 1.0, { radius: 3.3, intensity: 2.0 });
  });
  wallAt(p, 0, -HD, Math.PI, () => {
    const r = himWindow(p, M, { u: 0, y0: FOOT + 1.25, w: 0.7, h: 0.5, rng, paint: 1, panes: [2, 1], lintel: false, snowMat: M.snow, lit: false });
    C.win(p, r, { building: name, sill: true });
  });
  for (const s of [-1, 1]) wallAt(p, s * HW, 0, (s * Math.PI) / 2, () => {
    const r = himWindow(p, M, { u: 0, y0: FOOT + 1.2, w: 0.5, h: 0.55, rng, paint: 2, panes: [1, 2], lintel: false, snowMat: M.snow, lit: s > 0 });
    C.win(p, r, { building: name, sill: true });
  });

  // eaves, roof, gable ends, a little louvred vent on the ridge
  let yC = 0;
  wallAt(p, 0, HD, 0, () => (yC = corbels(p, M, { u0: -HW, u1: HW, y: TOP, out: 0.45, s: 0.32, rng, paint: 0 })));
  wallAt(p, 0, -HD, Math.PI, () => corbels(p, M, { u0: -HW, u1: HW, y: TOP, out: 0.45, s: 0.32, rng, paint: 1 }));
  const thick = 0.18;
  const R = roofShape({ kind: 'gable', hw: HW + 0.45, hd: HD + 0.45 + 0.32, yE: yC + thick, pitch: 30 * DEG });
  roofSlab(p, M.slate, R, { thick });
  for (const s of [-1, 1]) wallAt(p, s * HW, 0, (s * Math.PI) / 2, () => {
    gableEnd(p, M.timber, R, HD, TOP - 0.02, thick, 0.14);
    p.cube(M.teal, -HD, TOP + 0.02, 0.05, HD, TOP + 0.14, 0.1, 0.02);
  });
  const sn = roofSnow(p, M.snow, R, { depth: 0.36, over: 0.12, seed: 71, skip: (x, z) => Math.abs(x) < 0.42 && Math.abs(z) < 0.3 });
  {
    const y = R.yR - 0.2;
    p.cube(M.timber, -0.4, y, -0.28, 0.4, y + 0.62, 0.28, -0.02);
    for (const s of [-1, 1]) for (let i = 0; i < 3; i++) p.cube(M.beam, -0.36, y + 0.12 + i * 0.16, s * 0.28 - 0.02, 0.36, y + 0.18 + i * 0.16, s * 0.28 + 0.03 * s, -0.05);
    const Rv = roofShape({ kind: 'gable', hw: 0.55, hd: 0.5, yE: y + 0.7, pitch: 30 * DEG });
    roofSlab(p, M.slate, Rv, { thick: 0.08 });
    roofSnow(p, M.snow, Rv, { depth: 0.18, over: 0.06, step: 0.18, seed: 73, lipL: 0.18 });
  }
  const lines = roofEaves(p, M.ice, R, { thick, rng, seed: 53, density: 2.3, max: 0.6 });
  C.eaves(p, lines, name);
  C.ridge(p, [-R.hw + 0.25, sn.at(-R.hw + 0.25, 0), 0], [R.hw - 0.25, sn.at(R.hw - 0.25, 0), 0], name);
  // the bell's hook: under the front eave over the plan's bell spot
  {
    const [bx, bz] = localOf(p, L.SITES.bellBathhouse.x, L.SITES.bellBathhouse.z);
    const hy = R.yE - thick + R.t * (R.hd - bz) - 0.04;
    p.cube(M.beam, bx - 0.05, hy - 0.14, bz - 0.05, bx + 0.05, hy + 0.02, bz + 0.05, 0.02);
    C.hook(p, 'bathhouseBell', bx, hy - 0.14, bz);
  }
  const ftop = finial(p, M, R.hw - 0.75, sn.at(R.hw - 0.75, 0) - 0.08, 0, 0.5);
  C.perch(p, [R.hw - 0.75, ftop, 0], [-R.hw * 0.55, sn.at(-R.hw * 0.55, 0) + 0.05, 0]);
  // a drift against the windward (west-south-west) end
  wallAt(p, -HW - 0.23, 0, -Math.PI / 2, () => drift(p, M.snow, { u0: -HD - 0.1, u1: HD + 0.1, depth: 0.8, h: 0.45, seed: 131 }));
  C.footprint(p, name, { w: 2 * HW, d: 2 * HD, floorY: FOOT, eaveY: R.yE - thick, roofTop: Math.max(ftop, sn.top), ridgeY: sn.top });
  C.collider(p, { x: 0, z: 0, hw: HW + 0.23, hd: HD + 0.23 });
  C.pool(p, { x: 0, z: 0, rx: HW + 0.6, rz: HD + 0.8, box: true, lean: 0.3 });
}

// ---------------------------------------------------------------------------------------------
// the hermit's hut

export function buildHut(p, M, C, rng) {
  const HW = 1.75, HD = 1.5, FOOT = 0.2, TOP = 2.1, BAT = 0.12;
  const name = 'hermitHut';
  const base = Math.min(p.ground(-HW, -HD), p.ground(HW, -HD), p.ground(-HW, HD), p.ground(HW, HD), 0) - 0.5;
  p.cube(M.stone, -HW - 0.12, base, -HD - 0.12, HW + 0.12, FOOT, HD + 0.12, -0.04);
  p.add(vary(batterGeom(HW, HD, HW - BAT, HD - BAT, FOOT, TOP), 0.0), M.stone);
  const fz = (y) => HD - (BAT * (y - FOOT)) / (TOP - FOOT);
  // the front (east): a low door, a small window, the bell at the corner
  wallAt(p, 0, fz(1.0) + 0.01, 0, () => {
    himDoor(p, M, { u: 0.45, y0: FOOT, w: 0.82, h: 1.68, rng, paint: 0, leaves: 1, lintel: false, studs: false });
    C.door(p, 'hermitHut', 0.45, FOOT, 0.4, { w: 0.82, h: 1.68, building: name });
    const r = himWindow(p, M, { u: -0.85, y0: FOOT + 0.9, w: 0.5, h: 0.55, rng, paint: 2, panes: [1, 2], lintel: false, snowMat: M.snow });
    C.win(p, r, { building: name, sill: true });
    C.light(p, -0.3, FOOT + 0.85, 1.0, { radius: 3.2, intensity: 2.0 });
  });
  for (const s of [-1, 1]) wallAt(p, s * (HW - BAT * 0.6), 0, (s * Math.PI) / 2, () => {
    const r = himWindow(p, M, { u: 0, y0: FOOT + 1.0, w: 0.42, h: 0.46, rng, paint: 1, panes: [1, 1], lintel: false, snowMat: M.snow, lit: s < 0 });
    C.win(p, r, { building: name, sill: true });
  });
  p.cube(M.beam, -HW + BAT - 0.04, TOP - 0.02, -HD + BAT - 0.04, HW - BAT + 0.04, TOP + 0.2, HD - BAT + 0.04, 0.04);
  // a heavy low roof, stone gable ends
  const thick = 0.18, yE = TOP + 0.2 + thick;
  const R = roofShape({ kind: 'gable', hw: HW + 0.42, hd: HD + 0.58, yE, pitch: 28 * DEG });
  roofSlab(p, M.slate, R, { thick });
  for (const s of [-1, 1]) wallAt(p, s * (HW - BAT - 0.15), 0, (s * Math.PI) / 2, () => gableEnd(p, M.stone, R, HD - BAT, TOP, thick, 0.3, 0.02));
  // the stovepipe through the back slope, a cone hat
  const [cx, cz] = [0.75, -0.95];
  const ptop = R.f(cx, cz) + 1.0;
  p.add(cyl(0.09, 0.09, ptop - TOP, 8), M.iron, cx, TOP, cz);
  p.add(cyl(0.12, 0.12, 0.08, 8), M.iron, cx, R.f(cx, cz) + 0.3, cz);
  p.add(cone(0.2, 0.16, 8), M.iron, cx, ptop + 0.12, cz);
  for (const a of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) p.cube(M.iron, cx + Math.cos(a) * 0.08 - 0.012, ptop, cz + Math.sin(a) * 0.08 - 0.012, cx + Math.cos(a) * 0.08 + 0.012, ptop + 0.13, cz + Math.sin(a) * 0.08 + 0.012);
  C.hook(p, 'hermitChimney', cx, ptop + 0.06, cz);
  const sn = roofSnow(p, M.snow, R, { depth: 0.48, over: 0.14, seed: 81, skip: (x, z) => Math.hypot(x - cx, z - cz) < 0.14 });
  const lines = roofEaves(p, M.ice, R, { thick, rng, seed: 57, density: 2.4, max: 0.65 });
  C.eaves(p, lines, name);
  C.ridge(p, [-R.hw + 0.25, sn.at(-R.hw + 0.25, 0), 0], [R.hw - 0.25, sn.at(R.hw - 0.25, 0), 0], name);
  C.perch(p, [0, sn.top + 0.05, 0], [cx, ptop + 0.2, cz]);
  // the bell's hook under the front eave, over the plan's bell spot
  {
    const [bx, bz] = localOf(p, L.SITES.bellHermit.x, L.SITES.bellHermit.z);
    const hy = R.yE - thick + R.t * (R.hd - Math.abs(bz)) - 0.04;
    p.cube(M.beam, bx - 0.05, hy - 0.14, bz - 0.05, bx + 0.05, hy + 0.02, bz + 0.05, 0.02);
    C.hook(p, 'hermitBell', bx, hy - 0.14, bz);
  }
  // drifts: the south end and the back (windward)
  wallAt(p, -HW - 0.12, 0, -Math.PI / 2, () => drift(p, M.snow, { u0: -HD - 0.1, u1: HD + 0.1, depth: 0.85, h: 0.5, seed: 141 }));
  wallAt(p, 0, -HD - 0.12, Math.PI, () => drift(p, M.snow, { u0: -HW, u1: HW, depth: 0.7, h: 0.42, seed: 143 }));
  C.footprint(p, name, { w: 2 * HW, d: 2 * HD, floorY: FOOT, eaveY: R.yE - thick, roofTop: Math.max(ptop + 0.28, sn.top), ridgeY: sn.top });
  C.collider(p, { x: 0, z: 0, hw: HW + 0.12, hd: HD + 0.12 });
  C.pool(p, { x: 0, z: 0, rx: HW + 0.6, rz: HD + 0.7, box: true, lean: 0.3 });
}

// ---------------------------------------------------------------------------------------------
// the summit pavilion

/** the bell beam's offset south of the pavilion's middle (local +z), so the great bell shows between the front posts */
export const PAVILION_BELL_Z = 1.75;

export function buildPavilion(p, M, C, rng) {
  const H = 2.9, FLOOR = 0.35, P = 2.05, POST = 3.55;
  const name = 'pavilion';
  const base = Math.min(p.ground(-H, -H), p.ground(H, -H), p.ground(-H, H), p.ground(H, H), 0) - 0.6;
  p.cube(M.stone, -H, base, -H, H, FLOOR - 0.08, H, -0.02);
  // the floor under the roof is swept clear; the top course a little lighter
  p.cube(M.stoneClear, -H - 0.06, FLOOR - 0.08, -H - 0.06, H + 0.06, FLOOR, H + 0.06, 0.1);
  const steps = [[FLOOR - 0.12, H + 0.06, H + 0.46], [FLOOR - 0.24, H + 0.46, H + 0.86]];
  for (const [y, z0, z1] of steps) p.cube(M.stone, -1.2, base + 0.3, z0, 1.2, y, z1, 0.06);
  C.surface(p, { x0: -H, x1: H, z0: -H, z1: H + 0.06, y: FLOOR, steps: { x0: -1.2, x1: 1.2, treads: steps } });
  // posts on stone bases, capitals and bracket arms
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const x = sx * P, z = sz * P;
    p.cube(M.stone, x - 0.26, FLOOR, z - 0.26, x + 0.26, FLOOR + 0.18, z + 0.26, 0.08);
    p.cube(M.red, x - 0.17, FLOOR + 0.18, z - 0.17, x + 0.17, POST - 0.3, z + 0.17, rng.float(-0.03, 0.03));
    p.cube(M.ochre, x - 0.23, POST - 0.3, z - 0.23, x + 0.23, POST, z + 0.23, 0.03);
    p.cube(M.teal, x - 0.6, POST, z - 0.16, x + 0.6, POST + 0.15, z + 0.16, 0.02);
    p.cube(M.teal, x - 0.16, POST, z - 0.6, x + 0.16, POST + 0.15, z + 0.6, 0.0);
    C.collider(p, { x, z, r: 0.3 });
  }
  // ring beams, the bell beam, a boarded ceiling. The bell beam spans east to west 1.75 m south of the middle (look
  // round 2): hung in the middle, the bell sat right behind the south-east post from the default view (az 45) and
  // behind the south-west one from az 315, both on the diagonal; off the middle to the south it shows between the two
  // front posts from both (about 0.3 m clear of each post's line of sight, swinging), under the deep roof's eave
  const yb = POST + 0.15;
  for (const s of [-1, 1]) {
    p.cube(M.beam, -P - 0.2, yb, s * P - 0.13, P + 0.2, yb + 0.24, s * P + 0.13, 0.02);
    p.cube(M.beam, s * P - 0.13, yb, -P - 0.2, s * P + 0.13, yb + 0.24, P + 0.2, 0.0);
  }
  const BZ = PAVILION_BELL_Z;
  p.cube(M.beam, -P, yb - 0.08, BZ - 0.14, P, yb + 0.24, BZ + 0.14, 0.04);
  p.cube(M.red, -P, yb - 0.14, BZ - 0.15, P, yb - 0.08, BZ + 0.15, 0.04);
  p.cube(M.deck, -P + 0.13, yb + 0.24, -P + 0.13, P - 0.13, yb + 0.3, P - 0.13, -0.08);
  C.hook(p, 'pavilionBell', 0, yb - 0.14, BZ, { beamY: +(p.world(0, yb + 0.24, BZ).y).toFixed(3) });
  // eaves and the pyramid roof
  let yC = 0;
  for (let k = 0; k < 4; k++) {
    p.push(0, 0, 0, (k * Math.PI) / 2);
    p.push(0, 0, P + 0.13, 0);
    const y = corbels(p, M, { u0: -P - 0.13, u1: P + 0.13, y: yb + 0.24, out: 0.7, s: 0.34, rng, paint: k });
    if (k === 0) yC = y;
    p.pop();
    p.pop();
  }
  const thick = 0.22;
  const R = roofShape({ kind: 'pyramid', hw: P + 0.13 + 1.0, hd: P + 0.13 + 1.0, yE: yC + thick, pitch: 30 * DEG });
  roofSlab(p, M.slate, R, { thick });
  // (look round 2 leftovers: the full windward scour bared the slate at the south-west hip's foot and cut the lip
  // there, a dark notch right on the corner az 315 looks at, under the finale's shot; here the hip is only thinned)
  const sn = roofSnow(p, M.snow, R, { depth: 0.42, over: 0.14, seed: 91, scour: 0.3 });
  const lines = roofEaves(p, M.ice, R, { thick, rng, seed: 59, density: 2.2, max: 0.8 });
  C.eaves(p, lines, name);
  const top = finial(p, M, 0, sn.top - 0.12, 0, 1.0);
  C.ridge(p, [0, sn.top, 0], [0, sn.top, 0], name);
  C.perch(p, [0, top, 0], ...[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz]) => [sx * R.hw * 0.5, sn.at(sx * R.hw * 0.5, sz * R.hw * 0.5) + 0.05, sz * R.hw * 0.5]));
  // drifts against the platform's windward sides
  wallAt(p, 0, H + 0.06, 0, () => {
    drift(p, M.snow, { u0: -H, u1: -1.4, depth: 0.7, h: 0.32, seed: 151 });
    drift(p, M.snow, { u0: 1.4, u1: H, depth: 0.6, h: 0.28, seed: 152 });
  });
  wallAt(p, -H - 0.06, 0, -Math.PI / 2, () => drift(p, M.snow, { u0: -H, u1: H, depth: 0.7, h: 0.34, seed: 153 }));
  C.footprint(p, name, { w: 2 * H, d: 2 * H, floorY: FLOOR, eaveY: R.yE - thick, roofTop: top, ridgeY: sn.top });
  C.pool(p, { x: 0, z: 0, rx: H + 0.4, rz: H + 0.4, box: true, lean: 0.35, strength: 0.8 });
  C.pool(p, { x: 0, z: 0, rx: P, rz: P, box: true, lean: 0.1, strength: 0.6 });
}
