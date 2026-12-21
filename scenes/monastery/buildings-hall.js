import { DEG, corbels, himWindow, himDoor, roofShape, roofSlab, roofSnow, roofEaves, finial, snowBead, drift, quoins } from './buildings-kit.js';

// The main hall (DESIGN.md section 5): 14 x 9 m, two storeys, on the courtyard's north side facing south. A stone
// plinth with a porch and steps; a stone lower storey with its middle bay white-washed round the great door and a
// dark red frieze under its top; a timber upper storey with a balcony along the front on six red columns; deep carved
// eaves; a hipped slate roof under a thick cap of snow with a gold finial on the ridge.
//
// Local frame: origin at the footprint's centre on the ground (floor of the plinth's foot), +z the front (south).

export const HALL = { HW: 7, HD: 4.5, FOOT: 0.45, TOP1: 3.75, TOP2: 6.55, PORCH: 6.0, BAL: 5.75, OVER: 1.3, PITCH: 22 * DEG };

export function buildHall(p, M, C, rng) {
  const { HW, HD, FOOT, TOP1, TOP2, PORCH, BAL, OVER, PITCH } = HALL;
  const name = 'mainHall';

  // ---- plinth, porch and steps ------------------------------------------------------------------
  const base = Math.min(p.ground(-HW, -HD), p.ground(HW, -HD), p.ground(-HW, PORCH), p.ground(HW, PORCH), 0) - 0.6;
  p.cube(M.stone, -HW - 0.35, base, -HD - 0.35, HW + 0.35, FOOT - 0.1, PORCH, -0.02);
  p.cube(M.stoneClear, -HW - 0.42, FOOT - 0.1, -HD - 0.42, HW + 0.42, FOOT, PORCH + 0.07, 0.1); // the lighter top course (under the eaves)
  const steps = [[FOOT - 0.15, PORCH + 0.07, PORCH + 0.47], [FOOT - 0.3, PORCH + 0.47, PORCH + 0.87]];
  for (const [y, z0, z1] of steps) p.cube(M.stone, -1.95, base + 0.3, z0, 1.95, y, z1, 0.06);
  for (const s of [-1, 1]) p.cube(M.stone, s * 1.95, base + 0.3, PORCH, s * 2.3, FOOT + 0.06, PORCH + 0.95, -0.04);
  C.surface(p, { x0: -HW - 0.4, x1: HW + 0.4, z0: HD - 0.05, z1: PORCH + 0.07, y: FOOT, steps: { x0: -1.95, x1: 1.95, treads: steps } });

  // ---- lower storey: stone, the middle bay white-washed, a frieze under the top -------------------
  p.cube(M.stone, -HW, FOOT, -HD, HW, TOP1, HD, 0);
  p.cube(M.wash, -2.75, FOOT + 0.05, HD - 0.02, 2.75, TOP1 - 0.42, HD + 0.035, 0.02);
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) quoins(p, M.stone, { x: sx * HW, z: sz * HD, sx, sz, y0: FOOT, y1: TOP1 - 0.42, rng });
  // frieze band round the top of the lower storey, a thin white line under it
  p.cube(M.frieze, -HW - 0.05, TOP1 - 0.42, -HD - 0.05, HW + 0.05, TOP1, HD + 0.05);
  p.cube(M.wash, -HW - 0.06, TOP1 - 0.5, -HD - 0.06, HW + 0.06, TOP1 - 0.42, HD + 0.06, 0.12);

  // lower windows and the great door
  const wall = (x, z, ry, fn) => {
    p.push(x, 0, z, ry);
    fn();
    p.pop();
  };
  wall(0, HD + 0.035, 0, () => {
    himDoor(p, M, { u: 0, y0: FOOT, w: 2.0, h: 2.3, rng, paint: 2, threshold: false });
    C.door(p, 'hall', 0, FOOT, 0.3, { w: 2.0, h: 2.3, building: name });
  });
  wall(0, HD, 0, () => {
    for (const [u, k] of [[-5.6, 0], [-3.7, 1], [3.7, 1], [5.6, 0]]) {
      const r = himWindow(p, M, { u, y0: FOOT + 1.05, w: 0.9, h: 1.15, rng, paint: k, hood: false, snowMat: M.snow });
      C.win(p, r, { building: name, light: false, sill: true });
    }
    // lamp-lit at night: one light for each pair of lower windows, out over the porch
    C.light(p, -4.65, FOOT + 1.0, 1.1, { radius: 3.8, intensity: 2.2 });
    C.light(p, 4.65, FOOT + 1.0, 1.1, { radius: 3.8, intensity: 2.2 });
  });
  for (const s of [-1, 1]) {
    wall(s * HW, 0, (s * Math.PI) / 2, () => {
      for (const [u, k] of [[-2.0, 2], [2.0, 0]]) {
        const r = himWindow(p, M, { u, y0: FOOT + 1.05, w: 0.85, h: 1.1, rng, paint: k, snowMat: M.snow, iceMat: M.ice, lit: rng.next() > 0.4 });
        C.win(p, r, { building: name, sill: true });
      }
      // a ledge with snow where the timber storey stands back
      snowBead(p, M.snow, { x0: -HD + 0.15, x1: HD - 0.15, y: TOP1, z: 0.04, w: 0.2, h: 0.1, seed: s * 7 });
    });
  }
  wall(0, -HD, Math.PI, () => {
    for (const [u, k] of [[-4.6, 1], [-1.5, 2], [1.5, 0], [4.6, 1]]) {
      const r = himWindow(p, M, { u, y0: FOOT + 1.05, w: 0.85, h: 1.1, rng, paint: k, snowMat: M.snow, iceMat: M.ice, lit: rng.next() > 0.45 });
      C.win(p, r, { building: name, sill: true });
    }
    snowBead(p, M.snow, { x0: -HW + 0.15, x1: HW - 0.15, y: TOP1, z: 0.04, w: 0.2, h: 0.1, seed: 3 });
  });

  // ---- upper storey: timber on a frame of posts and rails, windows all round ------------------------
  const UW = HW - 0.15, UD0 = -HD + 0.15, UD1 = HD;
  p.cube(M.timber, -UW, TOP1, UD0, UW, TOP2, UD1, 0);
  const posts = (L, fn) => {
    // posts every ~2.3 m, a sill rail and the top plate (proud of the boards)
    const n = Math.round(L / 2.3);
    for (let i = 0; i <= n; i++) {
      const u = -L / 2 + (L * i) / n;
      p.cube(M.beam, u - 0.11, TOP1, 0, u + 0.11, TOP2, 0.07, i % 2 ? -0.03 : 0.0);
    }
    p.cube(M.beam, -L / 2, TOP1 + 0.55, 0, L / 2, TOP1 + 0.67, 0.07, 0.03);
    p.cube(M.beam, -L / 2 - 0.05, TOP2 - 0.2, 0, L / 2 + 0.05, TOP2, 0.08, 0.05);
    fn();
  };
  const upWin = (u, k, dark = 0) => {
    const r = himWindow(p, M, { u, y0: TOP1 + 0.72, w: 0.82, h: 1.0, out: 0.07, rng, paint: k, hood: false, sillSnow: false, panes: [2, 2], lintel: false, lit: rng.next() >= dark });
    C.win(p, r, { building: name });
  };
  wall(0, UD1, 0, () => posts(2 * UW, () => [-5.75, -3.45, -1.15, 1.15, 3.45, 5.75].forEach((u, i) => upWin(u, i % 3))));
  for (const s of [-1, 1]) wall(s * UW, (UD0 + UD1) / 2, (s * Math.PI) / 2, () => posts(UD1 - UD0, () => [-1.1, 1.1].forEach((u, i) => upWin(u, i + 1, 0.4))));
  wall(0, UD0, Math.PI, () => posts(2 * UW, () => [-3.45, -1.15, 1.15, 3.45].forEach((u, i) => upWin(u, (i + 2) % 3, 0.45))));
  // the balcony's light: warm windows behind the rail
  C.light(p, 0, TOP1 + 1.0, UD1 + 0.95, { radius: 3.6, intensity: 1.7 });

  // ---- the balcony along the front, on six red columns ---------------------------------------------
  {
    const y = TOP1;
    p.cube(M.deck, -HW, y, HD, HW, y + 0.16, BAL, 0.02);
    p.cube(M.red, -HW - 0.04, y - 0.16, BAL - 0.02, HW + 0.04, y + 0.16, BAL + 0.04, 0.0);
    for (const s of [-1, 1]) p.cube(M.red, s * HW - 0.04, y - 0.16, HD, s * HW + 0.04, y + 0.16, BAL, -0.03);
    // small painted block ends under the floor
    for (let i = 0; i < 24; i++) {
      const u = -HW + 0.3 + (i * (2 * HW - 0.6)) / 23;
      p.cube(M[['ochre', 'teal', 'red'][i % 3]], u - 0.08, y - 0.32, BAL - 0.24, u + 0.08, y - 0.16, BAL + 0.02, rng.float(-0.04, 0.04));
    }
    // columns with stone bases and wide painted capitals
    for (const x of [-6.7, -4.25, -1.75, 1.75, 4.25, 6.7]) {
      const z = BAL - 0.3;
      p.cube(M.stone, x - 0.24, FOOT, z - 0.24, x + 0.24, FOOT + 0.16, z + 0.24, 0.08);
      p.cube(M.red, x - 0.15, FOOT + 0.16, z - 0.15, x + 0.15, y - 0.45, z + 0.15, rng.float(-0.03, 0.03));
      p.cube(M.ochre, x - 0.21, y - 0.75, z - 0.18, x + 0.21, y - 0.45, z + 0.18, 0.02);
      p.cube(M.teal, x - 0.62, y - 0.45, z - 0.17, x + 0.62, y - 0.3, z + 0.17, 0.03);
      p.cube(M.beam, x - 0.45, y - 0.3, z - 0.17, x + 0.45, y - 0.16, z + 0.17, 0.0);
      C.collider(p, { x, z, r: 0.22 });
    }
    p.cube(M.beam, -HW, y - 0.3, BAL - 0.47, HW, y - 0.16, BAL - 0.13, -0.02); // the beam on the capitals
    // the rail: posts, a red top rail, an ochre panel with a teal middle rail
    const ry = y + 0.16, top = ry + 0.95;
    const railRun = (a, b) => {
      p.beam(M.red, [a[0], top - 0.06, a[1]], [b[0], top - 0.06, b[1]], 0.14, 0.12, 0.06);
      p.beam(M.beam, [a[0], ry + 0.06, a[1]], [b[0], ry + 0.06, b[1]], 0.1, 0.1, -0.03);
      p.beam(M.ochre, [a[0], ry + 0.45, a[1]], [b[0], ry + 0.45, b[1]], 0.05, 0.66, 0.0);
      p.beam(M.teal, [a[0], ry + 0.45, a[1]], [b[0], ry + 0.45, b[1]], 0.08, 0.1, 0.02);
    };
    const zr = BAL - 0.1;
    const xs = [];
    for (let i = 0; i <= 10; i++) xs.push(-HW + 0.1 + (i * (2 * HW - 0.2)) / 10);
    for (const x of xs) p.cube(M.beam, x - 0.08, ry, zr - 0.08, x + 0.08, top + 0.04, zr + 0.08, 0.04);
    for (let i = 0; i < xs.length - 1; i++) railRun([xs[i], zr], [xs[i + 1], zr]);
    for (const s of [-1, 1]) {
      p.cube(M.beam, s * (HW - 0.1) - 0.08, ry, HD + 0.1 - 0.08, s * (HW - 0.1) + 0.08, top + 0.04, HD + 0.1 + 0.08, 0.04);
      railRun([s * (HW - 0.1), HD + 0.1], [s * (HW - 0.1), zr]);
    }
    C.sillLine(p, { building: name, kind: 'balcony', a: [-HW + 0.1, top, zr], b: [HW - 0.1, top, zr] });
  }

  // ---- eaves and the roof ----------------------------------------------------------------------------
  const zc = (UD0 + UD1) / 2, hdU = (UD1 - UD0) / 2;
  let yC = 0;
  wall(0, UD1, 0, () => (yC = corbels(p, M, { u0: -UW, u1: UW, y: TOP2, out: 0.85, rng, paint: 0 })));
  wall(0, UD0, Math.PI, () => corbels(p, M, { u0: -UW, u1: UW, y: TOP2, out: 0.85, rng, paint: 1 }));
  for (const s of [-1, 1]) wall(s * UW, zc, (s * Math.PI) / 2, () => corbels(p, M, { u0: -hdU, u1: hdU, y: TOP2, out: 0.85, rng, paint: 2 }));
  const thick = 0.24;
  p.push(0, 0, zc);
  const R = roofShape({ kind: 'hip', hw: UW + OVER, hd: hdU + OVER, yE: yC + thick, pitch: PITCH });
  roofSlab(p, M.slate, R, { thick });
  const sn = roofSnow(p, M.snow, R, { depth: 0.46, over: 0.16, seed: 11 });
  const lines = roofEaves(p, M.ice, R, { thick, rng, seed: 5, density: 2.2, max: 0.85 });
  C.eaves(p, lines, name);
  // the lantern on the ridge: a short timber drum with small windows and a red band, carved eaves, its own little
  // hip roof edged in gold under the snow, and the gold finial on top
  const lw = R.rl + 0.65, ld = 1.2, ly0 = R.yR - 0.8, ly1 = R.yR + 0.85;
  p.cube(M.timber, -lw, ly0, -ld, lw, ly1, ld, 0);
  p.cube(M.red, -lw - 0.04, ly1 - 0.3, -ld - 0.04, lw + 0.04, ly1 - 0.12, ld + 0.04, 0.02);
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) p.cube(M.beam, sx * lw - 0.12, ly0, sz * ld - 0.12, sx * lw + 0.06 * sx, ly1, sz * ld + 0.06 * sz, -0.02);
  const lwin = (L, n, paint) => {
    for (let i = 0; i < n; i++) {
      const u = -L / 2 + ((i + 0.5) * L) / n;
      const r = himWindow(p, M, { u, y0: R.yR + 0.02, w: 0.42, h: 0.42, out: 0.0, rng, paint: paint + i, panes: [1, 2], hood: false, sill: false, lintel: false });
      C.win(p, r, { building: name });
    }
  };
  wall(0, ld, 0, () => lwin(2 * lw, 4, 0));
  wall(0, -ld, Math.PI, () => lwin(2 * lw, 4, 1));
  for (const s of [-1, 1]) wall(s * lw, 0, (s * Math.PI) / 2, () => lwin(2 * ld, 1, 2));
  let lyC = 0;
  wall(0, ld, 0, () => (lyC = corbels(p, M, { u0: -lw, u1: lw, y: ly1, out: 0.5, s: 0.32, rng, paint: 1 })));
  wall(0, -ld, Math.PI, () => corbels(p, M, { u0: -lw, u1: lw, y: ly1, out: 0.5, s: 0.32, rng, paint: 2 }));
  for (const s of [-1, 1]) wall(s * lw, 0, (s * Math.PI) / 2, () => corbels(p, M, { u0: -ld, u1: ld, y: ly1, out: 0.5, s: 0.32, rng, paint: 0 }));
  const R2 = roofShape({ kind: 'hip', hw: lw + 0.62, hd: ld + 0.62, yE: lyC + 0.18, pitch: 28 * DEG });
  roofSlab(p, M.gold, R2, { thick: 0.18 });
  const sn2 = roofSnow(p, M.snow, R2, { depth: 0.3, over: 0.1, seed: 13, lipL: 0.3 });
  const lines2 = roofEaves(p, M.ice, R2, { thick: 0.18, rng, seed: 9, density: 2.0, max: 0.45 });
  C.eaves(p, lines2, name + ':lantern');
  const top = finial(p, M, 0, sn2.top - 0.1, 0, 1.25);
  C.ridge(p, [-R2.rl, sn2.at(-R2.rl, 0), 0], [R2.rl, sn2.at(R2.rl, 0), 0], name);
  // perches: the finial, the lantern's ridge ends, the main roof's four hips half way down
  const hips = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz]) => {
    const x = sx * (R.rl + (R.hw - R.rl) * 0.55), z = sz * R.hd * 0.55;
    return [x, sn.at(x, z) + 0.05, z];
  });
  C.perch(p, [0, top, 0], [-R2.rl, sn2.at(-R2.rl, 0) + 0.05, 0], [R2.rl, sn2.at(R2.rl, 0) + 0.05, 0], ...hips);
  p.pop();

  // ---- snow drifts against the windward walls (south and west) ----------------------------------------
  wall(-HW - 0.35, 0, -Math.PI / 2, () => drift(p, M.snow, { u0: -HD + 0.2, u1: HD - 0.6, depth: 0.9, h: 0.5, seed: 21 }));
  wall(0, PORCH, 0, () => {
    drift(p, M.snow, { u0: -HW - 0.2, u1: -2.5, depth: 0.8, h: 0.42, seed: 23 });
    drift(p, M.snow, { u0: 2.5, u1: HW + 0.2, depth: 0.7, h: 0.36, seed: 24 });
  });

  C.footprint(p, name, { w: 2 * HW, d: 2 * HD, floorY: FOOT, eaveY: R.yE - thick, roofTop: top, ridgeY: sn.top });
  C.collider(p, { x: 0, z: 0, hw: HW + 0.42, hd: HD + 0.42 });
  C.pool(p, { x: 0, z: 0.5, rx: HW + 0.8, rz: HD + 1.3, box: true, lean: 0.35 });
  C.pool(p, { x: 0, z: HD + 0.8, rx: HW, rz: 0.9, box: true, lean: 0.1, strength: 0.7 });
}
