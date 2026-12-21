import * as THREE from 'three';
import { vary, gableEnd } from '../../engine/geo.js';
import { Rng } from '../../engine/noise.js';
import { Part } from '../homestead/buildings-kit.js';
import { ST, CAB, ringGeometry, lantern } from './lift-kit.js';

// The lift's bodies: a station (stone base, timber shed with a snow-loaded roof, boarding deck and steps, the
// station sheave, a lamp), its bull-wheel (its own group, it turns), a lattice pylon, and the cabin. Each is built
// in its own frame (patterns follow the walls); lift.js places and moves them. Notes: docs/monastery/lift.md.

// ---------------------------------------------------------------------------------------------
// shared bits

/** a roof slab from the ridge line down one side, in a Part: canonical (u, y) points, along z from z0 to z1 */
function slab(p, mat, X, { u0, y0, dir, run, pitch, thick, z0, z1, light = 0 }) {
  // (u0, y0) is the slab's underside at the ridge; it falls `dir` (+1 / -1) in u for `run` metres (in plan)
  const s = Math.sin(pitch), c = Math.cos(pitch), t = Math.tan(pitch);
  const nx = dir * s, ny = c; // the slab's up normal (u, y)
  const a = [u0 + nx * thick * 0.5, y0 + ny * thick * 0.5];
  const b = [u0 + dir * run + nx * thick * 0.5, y0 - run * t + ny * thick * 0.5];
  p.beam(mat, [X(a[0]), a[1], (z0 + z1) / 2], [X(b[0]), b[1], (z0 + z1) / 2], Math.abs(z1 - z0), thick, light);
}

/** the top of a slab laid as `slab` does, at plan distance d from the ridge (y) */
const slabTop = (y0, d, pitch, thick) => y0 - d * Math.tan(pitch) + thick / Math.cos(pitch);

// ---------------------------------------------------------------------------------------------
// a station

/**
 * One station in its own frame (y 0 = the station's ground, +z out along the line). S = +1 puts the cabin's side
 * on local +x (the lower station), -1 on local -x (the upper). Returns { group, snow (the snow-cap mesh, hidden
 * out of winter), wheel (its turning group), lamp (local point), board (local point on the deck), colliders and
 * surface pieces in canonical u, z }.
 */
export function buildStation(M, { S = 1, seed = 1, name = 'lift-station' } = {}) {
  const rng = new Rng(seed);
  const p = new Part(name);
  const sn = new Part(`${name}-snow`);
  const X = (u) => S * u;
  const T = ST.top;
  const cube = (mat, u0, y0, z0, u1, y1, z1, l) => p.cube(mat, X(u0), y0, z0, X(u1), y1, z1, l);
  const beam = (mat, a, b, w, h, l) => p.beam(mat, [X(a[0]), a[1], a[2]], [X(b[0]), b[1], b[2]], w, h, l);
  const L = () => rng.float(-0.05, 0.05);

  // ---- the stone base: a back block across the whole width (under the wheel), an inner block along the line on
  // the far side from the cabin; the cabin's bay between the inner block and the deck is open to the ground
  const blocks = [
    [ST.U0, ST.Z0, ST.U1, ST.bayZ0],
    [ST.U0, ST.bayZ0, ST.bayU0, ST.Z1],
  ];
  for (const [u0, z0, u1, z1] of blocks) {
    // footing course (a little proud, darker), the body, a lighter coping
    cube(M.stone, u0 - 0.07, -0.5, z0 - 0.07, u1 + 0.07, 0.22, z1 + 0.07, -0.08);
    cube(M.stone, u0, 0.2, z0, u1, T - 0.12, z1, 0.0);
    cube(M.stoneTop, u0 - 0.05, T - 0.12, z0 - 0.05, u1 + 0.05, T, z1 + 0.05, 0.1);
  }
  // the wheel's pier: a stone column with a capital, an iron bearing
  cube(M.stone, -0.45, T - 0.02, ST.wheel.z - 0.45, 0.45, 4.05, ST.wheel.z + 0.45, -0.02);
  cube(M.stoneTop, -0.56, 4.05, ST.wheel.z - 0.56, 0.56, 4.2, ST.wheel.z + 0.56, 0.08);
  p.add(vary(new THREE.CylinderGeometry(0.22, 0.26, 0.26, 10), 0.0), M.iron, 0, 4.33, ST.wheel.z);

  // ---- the boarding deck (timber, on posts) along the cabin's bay, and the steps off it
  const DU0 = ST.deckU0, DU1 = ST.U1;
  cube(M.deck, DU0, T - 0.08, ST.bayZ0, DU1, T, ST.Z1);
  for (const u of [DU0 + 0.14, DU1 - 0.12]) cube(M.timber, u - 0.07, T - 0.3, ST.bayZ0, u + 0.07, T - 0.08, ST.Z1, -0.04);
  for (const u of [DU0 + 0.14, DU1 - 0.12]) for (const z of [-0.12, ST.Z1 - 0.1]) cube(M.timber, u - 0.08, -0.3, z - 0.08, u + 0.08, T - 0.3, z + 0.08, L());
  // cross braces under the deck's outer side
  beam(M.timber, [DU1 - 0.12, 0.12, -0.12], [DU1 - 0.12, T - 0.36, ST.Z1 - 0.1], 0.08, 0.1, -0.03);
  beam(M.timber, [DU1 - 0.12, T - 0.36, -0.12], [DU1 - 0.12, 0.12, ST.Z1 - 0.1], 0.08, 0.1, -0.06);
  // the steps: five treads on two stringers, a handrail each side, up onto the back block from the far side (where
  // the plan's paths arrive)
  const n = ST.stepN, run = (ST.U0 - ST.stepU0) / n, rise = T / (n + 1);
  for (let i = 0; i < n; i++) {
    const u0 = ST.stepU0 + run * i, u1 = u0 + run + 0.03;
    cube(M.deck, u0, rise * (i + 1) - 0.06, ST.stepZ0, u1, rise * (i + 1), ST.stepZ1, 0.02 * (i % 2 ? 1 : -1));
    cube(M.stone, u0 + 0.02, -0.3, ST.stepZ0 + 0.06, u1 - 0.02, rise * (i + 1) - 0.06, ST.stepZ1 - 0.06, -0.06);
  }
  for (const z of [ST.stepZ0 - 0.05, ST.stepZ1 + 0.05]) {
    beam(M.timber, [ST.stepU0 - 0.05, 0.02, z], [ST.U0, T - 0.12, z], 0.08, 0.22, -0.02);
    cube(M.timber, ST.stepU0 + 0.02, -0.2, z - 0.045, ST.stepU0 + 0.11, 0.98, z + 0.045, 0.0);
    beam(M.timber, [ST.stepU0 + 0.065, 0.95, z], [ST.U0 + 0.05, T + 0.95, z], 0.08, 0.08, 0.04);
  }

  // ---- the shed over the dock: posts, plates, a tie at the back, knee braces, a half wall, railings
  const PH = ST.eave; // the plates' underside
  const ZB = ST.postZb, ZF = ST.postZ1;
  const posts = [[ST.postU0, ZB], [ST.postU1, ZB], [ST.postU0, ZF], [ST.postFrontIn, ZF], [ST.postU1, ZF]];
  for (const [u, z] of posts) cube(M.timber, u - 0.11, T, z - 0.11, u + 0.11, PH, z + 0.11, L());
  // eave plates along the sides, a tie across the back (none at the front: the rope goes out there)
  for (const u of [ST.postU0, ST.postU1]) cube(M.timber, u - 0.12, PH, ST.roofZ0 + 0.12, u + 0.12, PH + 0.2, ST.roofZ1 - 0.1, 0.03);
  cube(M.timber, ST.postU0 - 0.14, PH, ZB - 0.11, ST.postU1 + 0.14, PH + 0.18, ZB + 0.11, 0.0);
  // knee braces from the posts to the plates and the tie
  for (const u of [ST.postU0, ST.postU1]) {
    beam(M.timber, [u, PH - 0.8, ZB + 0.1], [u, PH - 0.02, ZB + 0.8], 0.12, 0.12, -0.02);
    beam(M.timber, [u, PH - 0.8, ZF - 0.1], [u, PH - 0.02, ZF - 0.8], 0.12, 0.12, -0.02);
  }
  for (const [u, du] of [[ST.postU0, 1], [ST.postU1, -1]]) beam(M.timber, [u + du * 0.1, PH - 0.8, ZB], [u + du * 0.8, PH - 0.02, ZB], 0.12, 0.12, -0.02);
  // a half wall of boards on the far side, under the roof
  const WH = T + 1.05;
  cube(M.planks, ST.postU0 - 0.05, T, ZB, ST.postU0 + 0.04, WH, ZF);
  cube(M.timber, ST.postU0 - 0.09, WH, ZB - 0.11, ST.postU0 + 0.08, WH + 0.08, ZF + 0.11, 0.05);
  // railings: posts and two rails; the cabin's door gap and the steps' opening are left open
  const railZ = (u, z0, z1, gaps = []) => {
    let a = z0;
    for (const [g0, g1] of [...gaps, [z1, z1]]) {
      if (g0 - a > 0.05) {
        for (const y of [T + 0.5, T + 0.93]) cube(M.timber, u - 0.045, y - 0.045, a, u + 0.045, y + 0.045, g0, 0.04);
        const n = Math.max(1, Math.round((g0 - a) / 1.3));
        for (let k = 0; k <= n; k++) {
          const z = a + ((g0 - a) * k) / n;
          cube(M.timber, u - 0.05, T, z - 0.05, u + 0.05, T + 0.98, z + 0.05, 0.0);
        }
      }
      a = g1;
    }
  };
  const railU = (z, u0, u1) => {
    for (const y of [T + 0.5, T + 0.93]) cube(M.timber, u0, y - 0.045, z - 0.045, u1, y + 0.045, z + 0.045, 0.04);
    const n = Math.max(1, Math.round((u1 - u0) / 1.3));
    for (let k = 0; k <= n; k++) {
      const u = u0 + ((u1 - u0) * k) / n;
      cube(M.timber, u - 0.05, T, z - 0.05, u + 0.05, T + 0.98, z + 0.05, 0.0);
    }
  };
  const doorZ0 = ST.dockZ - 0.62, doorZ1 = ST.dockZ + 0.62;
  railZ(ST.U1 - 0.06, ST.Z0 + 0.06, ST.Z1 - 0.06); // the deck's outer edge
  railZ(ST.U0 + 0.06, ST.Z0 + 0.06, ZB, [[ST.stepZ0 - 0.07, ST.stepZ1 + 0.07]]); // the far side, behind the half wall
  railZ(ST.U0 + 0.06, ZF, ST.Z1 - 0.06); // and in front of it
  railU(ST.Z0 + 0.06, ST.U0 + 0.06, ST.U1 - 0.06); // the back
  railZ(ST.bayU1 + 0.05, ST.bayZ0 - 0.05, ST.Z1 - 0.06, [[doorZ0, doorZ1]]); // the bay, deck side
  railZ(ST.bayU0 - 0.05, ST.bayZ0 - 0.05, ST.Z1 - 0.06); // the bay, inner side
  railU(ST.bayZ0 - 0.05, ST.bayU0 - 0.05, ST.bayU1 + 0.05); // the bay's back
  railU(ST.Z1 - 0.06, ST.U0 + 0.06, ST.bayU0 - 0.05); // the inner block's front
  railU(ST.Z1 - 0.06, ST.bayU1 + 0.05, ST.U1 - 0.06); // the deck's front

  // ---- the roof: slate slabs on the plates, ridge along the line, a heavy snow cap
  const pitch = ST.pitch;
  const plateTop = PH + 0.2;
  const half = ST.postU1 - ST.ridgeU; // ridge to plate (both sides: the ridge sits midway)
  const yU = plateTop + half * Math.tan(pitch); // underside at the ridge
  const over = half + 0.51; // the run out to the eave's edge
  const rz0 = ST.roofZ0, rz1 = ST.roofZ1;
  const thick = 0.14;
  for (const dir of [1, -1]) slab(p, M.slate, X, { u0: ST.ridgeU, y0: yU, dir, run: over, pitch, thick, z0: rz0, z1: rz1 });
  // bargeboards along both gables, painted ochre, and a brass finial at each ridge end
  for (const z of [rz0 - 0.03, rz1 + 0.03]) {
    for (const dir of [1, -1]) {
      const a = [ST.ridgeU, yU + 0.02, z], b = [ST.ridgeU + dir * over, yU - over * Math.tan(pitch) + 0.02, z];
      beam(M.ochre, a, b, 0.06, 0.24, 0.0);
    }
    p.add(vary(new THREE.SphereGeometry(0.11, 8, 6), 0.0), M.brass, X(ST.ridgeU), yU + 0.42, z);
    p.add(vary(new THREE.ConeGeometry(0.05, 0.3, 6), 0.0), M.brass, X(ST.ridgeU), yU + 0.63, z);
    p.cube(M.brass, X(ST.ridgeU) - 0.05, yU + 0.12, z - 0.05, X(ST.ridgeU) + 0.05, yU + 0.34, z + 0.05);
  }
  // the back gable boarded above the tie (the front stays open for the rope)
  {
    const w = ST.postU1 - ST.postU0 + 0.2, h = yU - (PH + 0.18) - 0.04;
    p.add(gableEnd(w, h, 0.08), M.planks, X((ST.postU0 + ST.postU1) / 2), PH + 0.18, ZB, 0);
  }
  // the snow: a thick slab on each side, a roll along each eave and over the ridge
  const st = 0.26;
  for (const dir of [1, -1]) {
    const y0 = slabTop(yU, 0, pitch, thick);
    slab(sn, M.snow, X, { u0: ST.ridgeU, y0, dir, run: over - 0.07, pitch, thick: st, z0: rz0 + 0.05, z1: rz1 - 0.05 });
    const d = over - 0.12;
    const ye = slabTop(y0, d, pitch, st) - 0.07;
    sn.rod(M.snow, [X(ST.ridgeU + dir * d), ye, rz0 + 0.06], [X(ST.ridgeU + dir * d), ye, rz1 - 0.06], 0.16, 7);
  }
  sn.rod(M.snow, [X(ST.ridgeU), slabTop(yU, 0, pitch, thick) + st * 0.8, rz0 + 0.06], [X(ST.ridgeU), slabTop(yU, 0, pitch, thick) + st * 0.8, rz1 - 0.06], 0.2, 8);

  // ---- the bull-wheel's hat: a little slate cone on its fixed axle, over the hub
  {
    const z = ST.wheel.z;
    p.add(vary(new THREE.CylinderGeometry(0.08, 0.08, 0.8, 8), 0.0), M.ironClean, 0, 4.85, z);
    p.add(vary(new THREE.ConeGeometry(0.8, 0.46, 8).translate(0, 0.23, 0), 0.0), M.slate, 0, 5.2, z, Math.PI / 8);
    p.add(vary(new THREE.CylinderGeometry(0.8, 0.8, 0.06, 8), -0.05), M.ochre, 0, 5.2, z, Math.PI / 8);
    p.add(vary(new THREE.SphereGeometry(0.08, 6, 5), 0.0), M.brass, 0, 5.72, z);
  }

  // ---- the station sheave: a frame at z 0 whose sheaves turn the rope level for the dock
  {
    const z = ST.sheaveZ, yb = 3.92, Ls = ST.line;
    for (const u of [-2.3, 0.35]) cube(M.timber, u - 0.09, T, z - 0.09, u + 0.09, yb, z + 0.09, L());
    cube(M.timber, -Ls - 0.6, yb, z - 0.11, Ls - 0.2, yb + 0.2, z + 0.11, 0.03);
    beam(M.timber, [-2.3, yb - 0.75, z], [-1.65, yb - 0.02, z], 0.1, 0.1, -0.03);
    beam(M.timber, [0.35, yb - 0.75, z], [1.0, yb - 0.02, z], 0.1, 0.1, -0.03);
    sheave(p, M, X(-Ls), 4.6 - 0.06 - 0.22, z, 0.22);
    // the cabin side: an iron bracket out from the beam's end carries its sheave
    cube(M.iron, Ls - 0.28, yb + 0.12, z - 0.09, Ls + 0.16, yb + 0.22, z - 0.05, 0.0);
    cube(M.iron, Ls - 0.28, yb + 0.12, z + 0.05, Ls + 0.16, yb + 0.22, z + 0.09, 0.0);
    sheave(p, M, X(Ls), 4.6 - 0.06 - 0.22, z, 0.22);
    for (const u of [-Ls, Ls]) {
      cube(M.iron, u - 0.03, yb + 0.16, z - 0.09, u + 0.03, 4.32, z - 0.05, 0.0);
      cube(M.iron, u - 0.03, yb + 0.16, z + 0.05, u + 0.03, 4.32, z + 0.09, 0.0);
    }
  }

  // ---- the lamp: a lantern on an iron bracket off the deck's middle post, over the steps
  const lampU = ST.U1 + 0.36, lampY = T + 1.75, lampZ = ST.postZb;
  cube(M.iron, ST.postU1 + 0.1, T + 2.2, lampZ - 0.035, lampU + 0.05, T + 2.27, lampZ + 0.035, 0.0);
  beam(M.iron, [ST.postU1 + 0.11, T + 1.75, lampZ], [lampU - 0.12, T + 2.21, lampZ], 0.05, 0.05, 0.0);
  cube(M.iron, lampU - 0.012, lampY + 0.2, lampZ - 0.012, lampU + 0.012, T + 2.2, lampZ + 0.012, 0.0);
  lantern(p, M, X(lampU), lampY, lampZ, 1.15);

  // ---- a few things on the deck and the base: a coil of spare rope, a shovel, a crate of grease pots
  {
    const z = 0.95, u = 3.3;
    p.add(vary(new THREE.TorusGeometry(0.2, 0.07, 5, 10).rotateX(Math.PI / 2), 0.0), M.rope, X(u), T + 0.07, z);
    p.add(vary(new THREE.TorusGeometry(0.16, 0.065, 5, 10).rotateX(Math.PI / 2), 0.05), M.rope, X(u), T + 0.18, z);
    // a snow shovel leaning on the half wall, a crate by the wheel's pier
    beam(M.timber, [ST.postU0 + 0.16, T + 0.3, -0.9], [ST.postU0 + 0.09, T + 1.3, -0.75], 0.05, 0.05, 0.06);
    p.add(vary(new THREE.BoxGeometry(0.3, 0.36, 0.04), 0.0), M.ironClean, X(ST.postU0 + 0.19), T + 0.2, -0.94, 0, -0.12);
    cube(M.planks, -2.7, T, 0.7, -2.15, T + 0.42, 1.2);
    cube(M.timber, -2.72, T + 0.4, 0.68, -2.13, T + 0.46, 1.22, 0.06);
  }

  const group = p.build({ name });
  const snowGroup = sn.build({ name: `${name}-snow` });
  group.add(snowGroup);

  // ---- the bull-wheel: its own group (it turns about its upright axle)
  const wheel = buildWheel(M, rng);
  wheel.position.set(X(ST.wheel.u), ST.wheel.y, ST.wheel.z);
  group.add(wheel);

  return {
    group,
    snow: snowGroup,
    wheel,
    lamp: new THREE.Vector3(X(lampU), lampY - 0.04, lampZ),
    board: new THREE.Vector3(X(ST.boardU), T, ST.boardZ),
    flag: new THREE.Vector3(X(ST.postU1 + 0.12), T + 2.4, ST.postZ1),
  };
}

/** a sheave: a small grooved wheel turning about an axis across the line (the rope runs over its top) */
function sheave(p, M, x, y, z, r) {
  p.add(vary(new THREE.CylinderGeometry(r, r, 0.09, 12).rotateZ(Math.PI / 2), -0.02), M.iron, x, y, z);
  p.add(vary(new THREE.CylinderGeometry(r * 0.35, r * 0.35, 0.16, 6).rotateZ(Math.PI / 2), 0.05), M.iron, x, y, z);
}

/** the bull-wheel: an iron rim with the rope's groove, ochre spokes, an iron hub with a brass cap (origin: its centre) */
function buildWheel(M, rng) {
  const w = new Part('lift-wheel');
  const R = ST.wheel.R;
  // (look round 1: the iron rim a tone darker, the spokes in the dustier, darker ochre)
  w.add(vary(ringGeometry(R + 0.1, R - 0.1, 0.26, 32).translate(0, -0.13, 0), -0.1), M.ironDark);
  w.add(vary(ringGeometry(R + 0.13, R + 0.07, 0.08, 32).translate(0, 0.1, 0), -0.02), M.ironDark);
  w.add(vary(ringGeometry(R + 0.13, R + 0.07, 0.08, 32).translate(0, -0.18, 0), -0.14), M.ironDark);
  w.add(vary(ringGeometry(1.0, 0.88, 0.12, 24).translate(0, -0.06, 0), 0.0), M.wheelPaint);
  const n = 8;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const g = new THREE.BoxGeometry(0.17, 0.12, R - 0.4).translate(0, 0, 0.3 + (R - 0.4) / 2);
    w.add(vary(g, rng.float(-0.04, 0.04) + (i % 2 ? 0.02 : -0.04)), M.wheelPaint, 0, 0, 0, a);
  }
  w.add(vary(new THREE.CylinderGeometry(0.34, 0.34, 0.3, 12), 0.08), M.ironDark, 0, 0, 0);
  w.add(vary(new THREE.CylinderGeometry(0.15, 0.17, 0.08, 8), 0.0), M.brass, 0, 0.18, 0);
  const g = w.build({ name: 'lift-wheel' });
  return g;
}

// ---------------------------------------------------------------------------------------------
// a lattice pylon (its own frame: origin on the ground at its centre, +z up the line, +x the cabin's side)

/**
 * p: { x, y (ground at the centre), z, top (the rope's height), ry }; groundAt(lx, lz) the ground's height in the
 * pylon's frame. Returns { group, feet: [[lx, lz], ...] }.
 */
export function buildPylon(M, p, groundAt, seed = 1, { a0 = 0.95, a1 = 0.36, name = 'lift-pylon', gap = 1.9 } = {}) {
  const rng = new Rng(seed);
  const part = new Part(name);
  const yTop = p.top - p.y; // the rope over the centre's ground
  const yM = yTop - 0.47; // the mast's top (the crossarm sits on it)
  const aAt = (y) => a0 + (a1 - a0) * (y / yM);
  const L = () => rng.float(-0.05, 0.05);
  const feet = [];
  let lowest = -Infinity;
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const g = groundAt(sx * a0, sz * a0);
    const yf = g + 0.25; // the footing's top
    const ax = sx * aAt(yf), az = sz * aAt(yf);
    // the leg (tapered tower: every leg leans in towards the top corner)
    part.beam(M.timber, [ax, yf - 0.02, az], [sx * a1, yM, sz * a1], 0.24, 0.24, L());
    // a stone footing under it
    part.cube(M.stone, ax - 0.32, g - 0.55, az - 0.32, ax + 0.32, yf, az + 0.32, rng.float(-0.06, 0.04));
    feet.push([ax, az, g]);
    lowest = Math.max(lowest, yf);
  }
  // girts (rings) and X braces on all four faces between them
  const y0 = lowest + 0.55;
  const n = Math.max(1, Math.round((yM - 0.2 - y0) / gap));
  const levels = [];
  for (let i = 0; i <= n; i++) levels.push(y0 + ((yM - 0.2 - y0) * i) / n);
  const corner = (k, y) => {
    const a = aAt(y);
    return [[-a, y, -a], [a, y, -a], [a, y, a], [-a, y, a]][k];
  };
  for (let i = 0; i < levels.length; i++) {
    const y = levels[i];
    for (let k = 0; k < 4; k++) part.beam(M.timber, corner(k, y), corner((k + 1) % 4, y), 0.15, 0.15, L());
    if (i === 0) continue;
    const yl = levels[i - 1];
    for (let k = 0; k < 4; k++) {
      part.beam(M.timber, corner(k, yl), corner((k + 1) % 4, y), 0.12, 0.12, L() - 0.04);
      part.beam(M.timber, corner((k + 1) % 4, yl), corner(k, y), 0.12, 0.12, L() - 0.06);
    }
  }
  // the head: a cap plate, the crossarm on it, knee braces out to it, iron brackets and the sheaves at its ends
  part.cube(M.timber, -a1 - 0.08, yM - 0.06, -a1 - 0.08, a1 + 0.08, yM + 0.03, a1 + 0.08, 0.04);
  const Ls = ST.line;
  part.cube(M.timber, -Ls + 0.2, yTop - 0.45, -0.13, Ls - 0.2, yTop - 0.17, 0.13, 0.05);
  for (const sx of [-1, 1]) {
    part.beam(M.timber, [sx * aAt(yM - 1.2), yM - 1.2, 0], [sx * (Ls - 0.6), yTop - 0.46, 0], 0.13, 0.13, -0.03);
    part.cube(M.iron, sx * (Ls - 0.3), yTop - 0.36, -0.1, sx * (Ls + 0.16), yTop - 0.24, -0.055, 0.0);
    part.cube(M.iron, sx * (Ls - 0.3), yTop - 0.36, 0.055, sx * (Ls + 0.16), yTop - 0.24, 0.1, 0.0);
    sheave(part, M, sx * Ls, yTop - 0.06 - 0.24, 0, 0.24);
  }
  // a little roof over the head (it catches its own snow)
  part.cube(M.timber, -0.1, yTop - 0.17, -0.1, 0.1, yTop + 0.18, 0.1, 0.0);
  part.add(vary(new THREE.ConeGeometry(0.42, 0.34, 4).translate(0, 0.17, 0), 0.0), M.slate, 0, yTop + 0.16, 0, Math.PI / 4);
  return { group: part.build({ name }), feet };
}

// ---------------------------------------------------------------------------------------------
// the summit's sheave pier (its own frame like a pylon's: origin on the ground, +z along the line): a stone column
// on a stepped footing with a timber crosshead, iron brackets and the two sheaves, holding the rope level out over
// the plateau's lip in front of the upper station

export function buildSheavePier(M, yTop, groundAt, seed = 1) {
  const rng = new Rng(seed);
  const p = new Part('lift-pier');
  const Ls = ST.line;
  let gmin = Infinity;
  for (const [x, z] of [[-0.6, -0.6], [0.6, -0.6], [-0.6, 0.6], [0.6, 0.6], [0, 0]]) gmin = Math.min(gmin, groundAt(x, z));
  const yh = yTop - 0.06 - 0.44 - 0.2; // the crosshead's underside
  // footing and column (the stone runs a little into the ground on the downhill side)
  p.cube(M.stone, -0.62, gmin - 0.6, -0.62, 0.62, 0.35, 0.62, -0.08);
  p.cube(M.stoneTop, -0.66, 0.35, -0.66, 0.66, 0.47, 0.66, 0.06);
  p.cube(M.stone, -0.42, 0.45, -0.42, 0.42, yh - 0.14, 0.42, 0.0);
  p.cube(M.stoneTop, -0.5, yh - 0.14, -0.5, 0.5, yh, 0.5, 0.08);
  // the crosshead with knee braces, the brackets and sheaves at its ends, a cap on the column
  p.cube(M.timber, -(Ls - 0.2), yh, -0.14, Ls - 0.2, yh + 0.24, 0.14, 0.04);
  for (const sx of [-1, 1]) {
    p.beam(M.timber, [sx * 0.42, yh - 0.7, 0], [sx * (Ls - 0.62), yh + 0.01, 0], 0.13, 0.13, rng.float(-0.05, 0.0));
    p.cube(M.iron, sx * (Ls - 0.3), yh + 0.14, -0.1, sx * (Ls + 0.16), yh + 0.24, -0.055, 0.0);
    p.cube(M.iron, sx * (Ls - 0.3), yh + 0.14, 0.055, sx * (Ls + 0.16), yh + 0.24, 0.1, 0.0);
    for (const z of [-0.075, 0.075]) p.cube(M.iron, sx * Ls - 0.03, yh + 0.2, z - 0.02, sx * Ls + 0.03, yTop - 0.3, z + 0.02, 0.0);
    sheave(p, M, sx * Ls, yTop - 0.06 - 0.24, 0, 0.24);
  }
  p.add(vary(new THREE.ConeGeometry(0.42, 0.3, 4).translate(0, 0.15, 0), 0.0), M.slate, 0, yh + 0.24, 0, Math.PI / 4);
  return { group: p.build({ name: 'lift-pier' }), r: 0.66 };
}

// ---------------------------------------------------------------------------------------------
// the cabin (its own frame: origin on the rope at the grip, +z up the line, +x out to the west, the door's side)

export function buildCabin(M) {
  const p = new Part('lift-cabin');
  const sn = new Part('lift-cabin-snow');
  const W = CAB.wall, Lz = CAB.len;
  const F = CAB.floorTop;
  // floor slab, two skids under it, an ochre skirt round its edge
  p.cube(M.timber, -W - 0.02, CAB.floor, -Lz - 0.02, W + 0.02, F, Lz + 0.02, -0.05);
  for (const x of [-0.5, 0.5]) p.cube(M.iron, x - 0.05, CAB.floor - 0.08, -Lz + 0.05, x + 0.05, CAB.floor, Lz - 0.05, 0.0);
  p.cube(M.ochre, -W - 0.04, CAB.floor - 0.01, -Lz - 0.04, W + 0.04, F + 0.05, -Lz + 0.0, -0.04);
  p.cube(M.ochre, -W - 0.04, CAB.floor - 0.01, Lz - 0.0, W + 0.04, F + 0.05, Lz + 0.04, -0.04);
  p.cube(M.ochre, -W - 0.04, CAB.floor - 0.01, -Lz, -W + 0.0, F + 0.05, Lz, -0.06);
  p.cube(M.ochre, W - 0.0, CAB.floor - 0.01, -Lz, W + 0.04, F + 0.05, Lz, -0.02);
  // the lower walls (deep red boards), a sill rail, the band over the windows with its rail
  const t = 0.06;
  p.cube(M.red, W - t, F, -Lz, W, CAB.sill, Lz, 0.0);
  p.cube(M.red, -W, F, -Lz, -W + t, CAB.sill, Lz, -0.03);
  p.cube(M.red, -W, F, Lz - t, W, CAB.sill, Lz, 0.02);
  p.cube(M.red, -W, F, -Lz, W, CAB.sill, -Lz + t, -0.02);
  // a sill rail round the lower walls and a rail under the eave (the windows are open between them)
  for (const [y0, y1] of [[CAB.sill, CAB.sill + 0.07], [CAB.eave - 0.09, CAB.eave]]) {
    p.cube(M.ochre, W - t, y0, -Lz - 0.03, W + 0.03, y1, Lz + 0.03, 0.04);
    p.cube(M.ochre, -W - 0.03, y0, -Lz - 0.03, -W + t, y1, Lz + 0.03, 0.0);
    p.cube(M.ochre, -W - 0.03, y0, Lz - t, W + 0.03, y1, Lz + 0.03, 0.03);
    p.cube(M.ochre, -W - 0.03, y0, -Lz - 0.03, W + 0.03, y1, -Lz + t, 0.0);
  }
  // window mullions (one in each opening) and the corner posts
  const ym0 = CAB.sill + 0.07, ym1 = CAB.eave - 0.09;
  for (const x of [-W + t / 2, W - t / 2]) p.cube(M.ochre, x - 0.045, ym0, -0.045, x + 0.045, ym1, 0.045, 0.02);
  for (const z of [-Lz + t / 2, Lz - t / 2]) p.cube(M.ochre, -0.045, ym0, z - 0.045, 0.045, ym1, z + 0.045, 0.02);
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) p.cube(M.ochre, x * W - 0.055, CAB.floor, z * Lz - 0.055, x * W + 0.055, CAB.eave, z * Lz + 0.055, 0.05);
  // the door on the west side: a teal half door, ochre jambs, a brass handle
  p.cube(M.teal, W, F + 0.05, -0.34, W + 0.025, CAB.sill - 0.04, 0.34, 0.0);
  for (const z of [-0.37, 0.37]) p.cube(M.ochre, W, F, z - 0.035, W + 0.035, CAB.sill, z + 0.035, 0.06);
  p.cube(M.brass, W + 0.02, CAB.sill - 0.36, 0.2, W + 0.06, CAB.sill - 0.3, 0.26);
  // a bench along the inside of the east wall
  p.cube(M.timber, -W + t, F + 0.38, -Lz + t, -W + 0.34, F + 0.44, Lz - t, 0.04);
  // the roof: two slate slabs from the ridge (along z), gable ends closed in red, the snow on it
  const run = W + 0.1, pitch = Math.atan2(CAB.rise, W);
  const yU = CAB.eave + W * Math.tan(pitch); // underside at the ridge
  const X = (u) => u;
  for (const dir of [1, -1]) slab(p, M.slate, X, { u0: 0, y0: yU, dir, run, pitch, thick: 0.07, z0: -Lz - 0.15, z1: Lz + 0.15 });
  for (const z of [-Lz + 0.03, Lz - 0.03]) p.add(gableEnd(2 * W, yU - CAB.eave, 0.05), M.red, 0, CAB.eave, z, 0);
  for (const dir of [1, -1]) {
    const y0 = slabTop(yU, 0, pitch, 0.07);
    slab(sn, M.snow, X, { u0: 0, y0, dir, run: run - 0.04, pitch, thick: 0.1, z0: -Lz - 0.12, z1: Lz + 0.12 });
    const d = run - 0.07;
    sn.rod(M.snow, [dir * d, slabTop(y0, d, pitch, 0.1) - 0.04, -Lz - 0.11], [dir * d, slabTop(y0, d, pitch, 0.1) - 0.04, Lz + 0.11], 0.065, 6);
  }
  // the hanger: a C of iron from the roof's peak out round the sheaves to the grip on the rope's outer side
  const ar = 0.12;
  const peak = slabTop(yU, 0, pitch, 0.07) + 0.05;
  p.add(vary(new THREE.CylinderGeometry(0.085, 0.11, 0.14, 8), 0.0), M.brass, 0, peak + 0.02, 0);
  p.beam(M.ironClean, [0, peak, 0], [0, CAB.armLow - ar / 2, 0], ar, ar, 0.0);
  p.beam(M.ironClean, [-ar / 2, CAB.armLow, 0], [CAB.arm + ar / 2, CAB.armLow, 0], ar, ar, 0.04);
  p.beam(M.ironClean, [CAB.arm, CAB.armLow - ar / 2, 0], [CAB.arm, 0.12, 0], ar, ar, 0.0);
  p.beam(M.ironClean, [CAB.arm + ar / 2, 0.12, 0], [0.12, 0.12, 0], ar, ar, 0.04);
  // the grip: a clamp on the rope's outer side with a lip over its top, and two little rollers
  p.cube(M.ironClean, 0.07, -0.11, -0.2, 0.2, 0.18, 0.2, 0.0);
  p.cube(M.ironClean, -0.07, 0.07, -0.15, 0.2, 0.13, 0.15, 0.06);
  for (const z of [-0.12, 0.12]) p.add(vary(new THREE.CylinderGeometry(0.055, 0.055, 0.1, 8).rotateZ(Math.PI / 2), 0.08), M.ironClean, 0.13, 0.2, z);
  // the lantern inside, hanging under the ridge at the front
  const lampAt = new THREE.Vector3(0, CAB.eave - 0.26, 0.55);
  p.cube(M.ironClean, -0.012, lampAt.y + 0.24, lampAt.z - 0.012, 0.012, yU - 0.02, lampAt.z + 0.012);
  lantern(p, M, 0, lampAt.y, lampAt.z, 0.85);
  const group = new THREE.Group();
  group.name = 'lift-cabin';
  const body = p.build({ name: 'lift-cabin' });
  const snow = sn.build({ name: 'lift-cabin-snow' });
  group.add(body, snow);
  return { group, snow, lamp: lampAt, floor: new THREE.Vector3(0, F, 0) };
}
