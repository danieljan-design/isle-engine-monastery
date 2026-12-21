import * as THREE from 'three';
import { Rng } from '../../engine/noise.js';
import { A, at, box, boxC, cyl, cone, blob, rock, tube, vary, flat, lathe, beam, pole, litTop } from '../homestead/props-shapes.js';

// The Snow Monastery's prop shapes. Each adder takes a builder, the materials (props-mat.js) and a parent matrix P
// (prop space: +y up, front +z unless noted) and adds its parts. Sizes in metres, the island's chunky toy scale;
// thin parts are at least about 0.05 m so they hold up at the close zoom. The general helpers (A, at, box, beam,
// pole, lathe, litTop...) come read only from Homestead's props-shapes.js.

const TAU = Math.PI * 2;

/** split a grouped indexed geometry (a closed cylinder: side, top, bottom) into one geometry per group */
function splitGroups(geo) {
  const idx = geo.index.array;
  return geo.groups.map((g) => {
    const ng = new THREE.BufferGeometry();
    for (const k of ['position', 'normal', 'uv']) ng.setAttribute(k, geo.attributes[k]);
    ng.setIndex(Array.from(idx.slice(g.start, g.start + g.count)));
    return ng.toNonIndexed();
  });
}

/** a log along local y (length len, radius r): bark side and end-grain caps */
export function addLog(b, M, P, r, len, light = 0, seg = 7) {
  const [side, cap0, cap1] = splitGroups(new THREE.CylinderGeometry(r, r, len, seg, 1, false));
  b.add(vary(side, light * 0.5), M.bark, P);
  b.add(vary(cap0, light), M.endGrain, P);
  b.add(vary(cap1, light), M.endGrain, P);
}

// ---- stone ------------------------------------------------------------------------------------------

/** a rough stone slab (a cairn's course): a squat seven-sided block with jittered corners, top at y h */
function slab(r, h, seed) {
  const g = new THREE.CylinderGeometry(r * 0.92, r, h, 7, 1).translate(0, h / 2, 0);
  const p = g.attributes.position;
  const rng = new Rng(seed);
  const jit = new Map();
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i).toFixed(3)},${p.getZ(i).toFixed(3)},${p.getY(i) > h / 2 ? 1 : 0}`;
    if (!jit.has(key)) jit.set(key, [rng.float(0.86, 1.1), rng.float(-0.03, 0.03) * h * 4]);
    const [k, dy] = jit.get(key);
    p.setXYZ(i, p.getX(i) * k, p.getY(i) + (p.getY(i) > h / 2 ? dy : 0), p.getZ(i) * k);
  }
  return flat(g);
}

/** a cairn: a broad, low heap of rough stones (about 1.4 m across, 1 m high) built in courses round a core, a
 *  rounded capstone, a ring of loose stones at its foot; returns its top */
export function cairn(b, M, P, seed = 3, s = 1) {
  const rng = new Rng(seed);
  // the core courses: wide and chunky, each set askew on the last
  let y = 0;
  const sizes = [0.62, 0.55, 0.46, 0.34];
  sizes.forEach((r0, i) => {
    const r = r0 * s, h = (0.2 + rng.float(0, 0.05)) * s;
    b.add(slab(r, h, seed * 7 + i), i % 2 ? M.cairnPale : M.cairnStone, A(P, rng.float(-0.05, 0.05) * s, y, rng.float(-0.05, 0.05) * s, rng.float(0, 6), 1, rng.float(-0.07, 0.07), rng.float(-0.07, 0.07)));
    y += h * 0.92;
  });
  b.add(rock(0.2 * s, seed * 7 + 9, 0.72), M.cairnStone, A(P, 0, y + 0.07 * s, 0, rng.float(0, 6)));
  y += 0.18 * s;
  // stones leaning on the courses all round (they break the stepped outline)
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * TAU + rng.float(-0.25, 0.25);
    const rr = rng.float(0.13, 0.2) * s;
    const lift = i % 3 === 0 ? 0.22 : 0.04;
    b.add(rock(rr, seed + 20 + i, 0.75), i % 2 ? M.cairnPale : M.cairnStone, A(P, Math.cos(a) * (0.58 - lift * 0.6) * s, lift * s, Math.sin(a) * (0.55 - lift * 0.6) * s, a));
  }
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + rng.float(-0.3, 0.3);
    b.add(rock(rng.float(0.08, 0.13) * s, seed + 40 + i, 0.6), M.cairnStone, A(P, Math.cos(a) * 0.86 * s, 0.02, Math.sin(a) * 0.8 * s, a));
  }
  return y;
}

/** a ring of footing stones round a post (r out, n stones) */
export function footing(b, M, P, r = 0.28, n = 5, seed = 1) {
  const rng = new Rng(seed);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + rng.float(-0.25, 0.25);
    b.add(rock(rng.float(0.1, 0.15), seed * 13 + i, 0.6), M.stone, A(P, Math.cos(a) * r, 0.0, Math.sin(a) * r, a));
  }
}

// ---- timber -----------------------------------------------------------------------------------------

/** a tall timber pole (for flag lines) on a footing of stones, a little cap and a knob; returns its top height */
export function flagPole(b, M, P, h = 3.2, seed = 1) {
  b.add(litTop(box(0.13, h + 0.3, 0.13), 0.12), M.timber, A(P, 0, -0.3, 0));
  b.add(litTop(box(0.2, 0.06, 0.2), 0.16), M.timber, A(P, 0, h - 0.02, 0));
  b.add(cone(0.1, 0.12, 4), M.red, A(P, 0, h + 0.04, 0, Math.PI / 4));
  b.add(blob(0.05, { detail: 0, seed }), M.gold, A(P, 0, h + 0.19, 0));
  footing(b, M, P, 0.24, 5, seed);
  return h;
}

/** chunky monastery bench: a thick plank on two stone blocks (seat 0.45 m), along x, facing +z; back: a backrest */
export function bench(b, M, P, len = 1.4, back = false) {
  for (const sx of [-1, 1]) {
    b.add(box(0.3, 0.38, 0.36), M.stone, A(P, sx * (len / 2 - 0.22), -0.04, 0));
    b.add(box(0.36, 0.05, 0.42), M.slate, A(P, sx * (len / 2 - 0.22), -0.06, 0));
  }
  b.add(vary(boxC(len, 0.09, 0.42), 0.04), M.weathered, A(P, 0, 0.385, 0));
  b.add(vary(boxC(len + 0.02, 0.03, 0.06), -0.1), M.timber, A(P, 0, 0.35, 0.19));
  if (back) {
    for (const sx of [-1, 1]) b.add(box(0.08, 0.62, 0.08), M.timber, A(P, sx * (len / 2 - 0.12), 0.3, -0.19, 0, 1, -0.08));
    b.add(vary(boxC(len - 0.1, 0.14, 0.05), 0.06), M.weathered, A(P, 0, 0.82, -0.25, 0, 1, -0.08));
    b.add(vary(boxC(len - 0.1, 0.06, 0.05), -0.04), M.red, A(P, 0, 0.71, -0.24, 0, 1, -0.08));
  }
}

/** a woodpile under a lean-to roof: logs stacked along x, ends facing +z; returns { len, depth, top } */
export function woodpile(b, M, P, len = 2.0, rows = 5, seed = 17) {
  const rng = new Rng(seed);
  const r0 = 0.085, depth = 0.5;
  for (let row = 0; row < rows; row++) {
    const n = Math.floor(len / (r0 * 2.05)) - (row % 2);
    const span = n * r0 * 2.05;
    for (let i = 0; i < n; i++) {
      const r = r0 * rng.float(0.84, 1.12);
      const x = -span / 2 + r0 * 1.02 + i * r0 * 2.05 + rng.float(-0.012, 0.012);
      const y = r0 + row * r0 * 1.78 + 0.03;
      const light = rng.float(-0.12, 0.1);
      addLog(b, M, A(P, x, y, rng.float(-0.03, 0.03), Math.PI / 2 + rng.float(-0.04, 0.04), 1, 0, Math.PI / 2), r, depth * (0.92 + Math.abs(light) * 0.4), light);
    }
  }
  // frame: posts, rails, a plank roof sloping to the back
  const top = r0 + rows * r0 * 1.78 + 0.25;
  for (const sx of [-1, 1]) {
    const x = sx * (len / 2 + 0.07);
    b.add(litTop(box(0.1, top + 0.2, 0.1), 0.1), M.timber, A(P, x, -0.12, 0.3));
    b.add(litTop(box(0.1, top + 0.0, 0.1), 0.1), M.timber, A(P, x, -0.12, -0.3));
  }
  b.add(boxC(len + 0.3, 0.07, 0.07), M.timber, A(P, 0, top + 0.06, 0.3));
  b.add(boxC(len + 0.3, 0.07, 0.07), M.timber, A(P, 0, top - 0.14, -0.3));
  const n = 5, rw = (len + 0.6) / n;
  for (let i = 0; i < n; i++) b.add(vary(boxC(rw - 0.004, 0.06, 0.95), rng.float(-0.12, 0.02)), M.board, A(P, -(len + 0.6) / 2 + rw * (i + 0.5), top + 0.02, 0.02, 0, 1, -0.2));
  for (const z of [-0.16, 0.16]) b.add(boxC(len + 0.2, 0.06, 0.08), M.timber, A(P, 0, 0.02, z));
  return { len, depth, top };
}

/** a chopping block with an axe in it and a scatter of chips */
export function choppingBlock(b, M, P, seed = 5) {
  const rng = new Rng(seed);
  b.add(new THREE.CylinderGeometry(0.23, 0.26, 0.42, 9, 1, true).translate(0, 0.21, 0), M.bark, P);
  b.add(vary(cyl(0.22, 0.22, 0.02, 9), 0.05), M.endGrain, A(P, 0, 0.41, 0));
  const ax = A(P, 0.04, 0.42, 0.02, 0.6, 1, 0, -0.62);
  b.add(boxC(0.045, 0.62, 0.045), M.weathered, ax.clone().multiply(at(0, 0.31, 0)));
  b.add(boxC(0.06, 0.1, 0.05), M.iron, ax);
  b.add(boxC(0.05, 0.16, 0.03), M.iron, ax.clone().multiply(at(0.07, 0, 0)));
  for (let i = 0; i < 8; i++) {
    const a = rng.float(0, TAU), r = rng.float(0.3, 0.75);
    b.add(box(0.07, 0.02, 0.04), M.endGrain, A(P, Math.cos(a) * r, -0.005, Math.sin(a) * r * 0.8, rng.float(0, 3)));
  }
}

/** a wooden snow shovel (1.35 m), blade at the bottom, along local +y; lean it with rx / rz */
export function shovel(b, M, P) {
  b.add(boxC(0.05, 1.1, 0.045), M.weathered, A(P, 0, 0.75, 0));
  // D-grip
  b.add(boxC(0.2, 0.04, 0.04), M.timber, A(P, 0, 1.33, 0));
  for (const sx of [-1, 1]) b.add(boxC(0.035, 0.12, 0.035), M.timber, A(P, sx * 0.085, 1.27, 0));
  // blade: a broad, slightly dished board with an iron edge
  b.add(vary(boxC(0.42, 0.4, 0.035), 0.06), M.board, A(P, 0, 0.2, 0.0, 0, 1, 0.12));
  b.add(boxC(0.43, 0.035, 0.05), M.iron, A(P, 0, 0.005, 0.02, 0, 1, 0.12));
  for (const sx of [-1, 1]) b.add(boxC(0.03, 0.4, 0.07), M.timber, A(P, sx * 0.205, 0.2, 0.02, 0, 1, 0.12));
}

/** a water barrel with iron hoops and an ice lid (a cracked disc of ice standing proud of the rim), 0.82 m */
export function iceBarrel(b, M, P, s = 1, seed = 1) {
  const prof = [[0.22, 0], [0.25, 0.02], [0.28, 0.15], [0.3, 0.32], [0.305, 0.41], [0.3, 0.5], [0.28, 0.67], [0.25, 0.8], [0.235, 0.82]];
  b.add(lathe(prof.map(([r, y]) => [r * s, y * s]), 11), M.board, P);
  for (const y of [0.1, 0.36, 0.68]) {
    const r = (y === 0.36 ? 0.31 : 0.29) * s;
    b.add(new THREE.CylinderGeometry(r, r, 0.05 * s, 11, 1, true).translate(0, y * s, 0), M.iron, P);
  }
  // the ice: a thick disc a little domed, with a frozen ladle handle sticking out
  const rng = new Rng(seed);
  b.add(cyl(0.225 * s, 0.232 * s, 0.07 * s, 11), M.ice, A(P, 0, 0.77 * s, 0));
  b.add(blob(0.2 * s, { detail: 1, lump: 0.08, seed, squash: 0.18 }), M.ice, A(P, 0, 0.84 * s, 0));
  if (rng.chance(0.6)) b.add(pole([0.05, 0.85 * s, 0.02], [0.34, 1.2 * s, 0.12], 0.022, 5), M.weathered, P);
}

/** clay pots: 0 a big round water jar, 1 a lidded pot, 2 a tall cream-glazed jar with a red band */
export function pot(b, M, P, kind = 0, s = 1) {
  if (kind === 0) {
    b.add(lathe([[0.0, 0], [0.16, 0], [0.26, 0.12], [0.29, 0.26], [0.25, 0.4], [0.15, 0.48], [0.13, 0.5], [0.16, 0.54], [0.14, 0.56], [0.0, 0.56]].map(([r, y]) => [r * s, y * s]), 11), M.clay, P);
  } else if (kind === 1) {
    b.add(lathe([[0.0, 0], [0.12, 0], [0.19, 0.08], [0.21, 0.2], [0.17, 0.3], [0.15, 0.32], [0.0, 0.32]].map(([r, y]) => [r * s, y * s]), 10), M.clay, P);
    b.add(cyl(0.165 * s, 0.17 * s, 0.035 * s, 10), M.clay, A(P, 0, 0.31 * s, 0));
    b.add(blob(0.04 * s, { detail: 0 }), M.clay, A(P, 0, 0.37 * s, 0));
  } else {
    b.add(lathe([[0.0, 0], [0.12, 0], [0.18, 0.14], [0.19, 0.36], [0.15, 0.52], [0.1, 0.58], [0.12, 0.62], [0.0, 0.62]].map(([r, y]) => [r * s, y * s]), 11), M.cream, P);
    b.add(new THREE.CylinderGeometry(0.193 * s, 0.193 * s, 0.06 * s, 11, 1, true).translate(0, 0.3 * s, 0), M.red, P);
  }
}

/** a hand cart: a plank bed on two spoked wheels, shafts towards -z, a sack and a barrel aboard */
export function handCart(b, M, P, seed = 3) {
  const rng = new Rng(seed);
  // bed
  b.add(box(0.95, 0.06, 1.35), M.board, A(P, 0, 0.55, 0.1));
  for (const sx of [-1, 1]) b.add(box(0.05, 0.26, 1.35), M.boardDark, A(P, sx * 0.47, 0.6, 0.1));
  b.add(box(0.95, 0.26, 0.05), M.boardDark, A(P, 0, 0.6, 0.76));
  for (const sx of [-1, 1]) for (const z of [-0.45, 0.2, 0.7]) b.add(box(0.06, 0.32, 0.06), M.timber, A(P, sx * 0.49, 0.56, z));
  // axle and wheels
  b.add(new THREE.CylinderGeometry(0.035, 0.035, 1.2, 6).rotateZ(Math.PI / 2), M.iron, A(P, 0, 0.36, 0.2));
  for (const sx of [-1, 1]) {
    const W = A(P, sx * 0.58, 0.36, 0.2);
    b.add(new THREE.TorusGeometry(0.33, 0.045, 4, 14).rotateY(Math.PI / 2), M.timber, W);
    b.add(new THREE.TorusGeometry(0.355, 0.02, 3, 14).rotateY(Math.PI / 2), M.iron, W);
    for (let i = 0; i < 6; i++) b.add(boxC(0.04, 0.62, 0.04), M.weathered, W.clone().multiply(at(0, 0, 0, 0, 1, (i / 6) * Math.PI, 0)));
    b.add(new THREE.CylinderGeometry(0.07, 0.07, 0.12, 8).rotateZ(Math.PI / 2), M.timber, W);
  }
  // shafts and the cross bar, resting on a little prop leg
  for (const sx of [-1, 1]) b.add(beam([sx * 0.38, 0.58, -0.5], [sx * 0.3, 0.42, -1.45], 0.06, 0.07), M.timber, P);
  b.add(boxC(0.68, 0.05, 0.05), M.weathered, A(P, 0, 0.43, -1.42));
  b.add(beam([0, 0.56, -0.45], [0, 0.0, -0.6], 0.05, 0.05), M.timber, P);
  // load: two sacks and a small keg
  for (let i = 0; i < 2; i++) {
    const S = A(P, -0.2 + i * 0.36, 0.58, 0.35 + i * 0.12, rng.float(0, 3), 1, 0.25, i ? 0.3 : -0.2);
    b.add(lathe([[0.0, 0], [0.15, 0.01], [0.18, 0.1], [0.17, 0.24], [0.12, 0.34], [0.06, 0.38], [0.0, 0.38]], 8), M.wool, S);
    b.add(cyl(0.06, 0.06, 0.03, 8), M.rope, S.clone().multiply(at(0, 0.33, 0)));
  }
  const K = A(P, 0.15, 0.58, -0.25, 0.3);
  b.add(lathe([[0.15, 0], [0.18, 0.05], [0.19, 0.18], [0.18, 0.31], [0.15, 0.36]], 9), M.board, K);
  b.add(cyl(0.15, 0.15, 0.02, 9), M.boardDark, A(K, 0, 0.35, 0));
  for (const y of [0.07, 0.29]) b.add(new THREE.CylinderGeometry(0.185, 0.185, 0.03, 9, 1, true).translate(0, y, 0), M.iron, K);
}

/** a drying rack: two A-frame ends and two rails (at 1.55 and 1.15 m) along x; returns the rails' heights */
export function dryingRack(b, M, P, len = 2.4) {
  for (const sx of [-1, 1]) {
    const x = sx * len / 2;
    b.add(beam([x, -0.05, -0.38], [x, 1.68, 0.0], 0.07, 0.07), M.timber, P);
    b.add(beam([x, -0.05, 0.38], [x, 1.68, 0.0], 0.07, 0.07), M.timber, P);
    b.add(boxC(0.06, 0.06, 0.7), M.weathered, A(P, x, 0.45, 0));
  }
  b.add(boxC(len + 0.24, 0.06, 0.06), M.weathered, A(P, 0, 1.6, 0));
  b.add(boxC(len + 0.1, 0.05, 0.05), M.weathered, A(P, 0, 1.12, 0.2));
  return [1.57, 1.1];
}

/** a hitching rail: two posts with caps, a rail along x, rope loops hanging off it, a feed box at one end */
export function hitchRail(b, M, P, len = 2.8, seed = 9) {
  const rng = new Rng(seed);
  for (const sx of [-1, 1]) {
    b.add(litTop(box(0.18, 1.25, 0.18), 0.16), M.timber, A(P, sx * len / 2, -0.2, 0, rng.float(-0.1, 0.1)));
    b.add(cone(0.15, 0.1, 4), M.red, A(P, sx * len / 2, 1.05, 0, Math.PI / 4));
  }
  b.add(litTop(boxC(len + 0.3, 0.12, 0.12), 0.18), M.weathered, A(P, 0, 0.88, 0));
  for (const x of [-0.7, 0.25, 0.95]) {
    b.add(new THREE.TorusGeometry(0.08, 0.018, 3, 8), M.rope, A(P, x, 0.8, 0.0, 0, 1, Math.PI / 2 + rng.float(-0.2, 0.2), 0));
    b.add(pole([x, 0.74, 0], [x + rng.float(-0.05, 0.05), 0.42, rng.float(0.02, 0.08)], 0.016, 4), M.rope, P);
  }
  // a feed box of hay at the east end
  const F = A(P, len / 2 + 0.75, 0, 0.1, 0.2);
  b.add(box(0.9, 0.36, 0.5), M.board, F);
  b.add(blob(0.36, { detail: 1, lump: 0.25, seed, squash: 0.45 }).scale(1.25, 1, 0.7), M.straw, A(F, 0, 0.4, 0));
}

/** a broken wooden sled: two curled runners (one snapped), slats; lies along z, front +z */
export function brokenSled(b, M, P) {
  const run = (sx, broken) => {
    const pts = [[sx, 0.04, -0.75], [sx, 0.04, 0.35], [sx, 0.1, 0.62], [sx, 0.26, 0.75], [sx, 0.38, 0.68]];
    const use = broken ? pts.slice(0, 2) : pts;
    b.add(tube(use.map((p) => new THREE.Vector3(...p)), 0.035, 4), M.timber, P);
    for (const z of [-0.6, -0.15, 0.3]) b.add(box(0.05, 0.22, 0.05), M.weathered, A(P, sx, 0.04, z));
  };
  run(-0.28, false);
  run(0.28, true);
  // the snapped tip lying beside it
  b.add(tube([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.0, 0.05, 0.26), new THREE.Vector3(0.0, 0.18, 0.38)], 0.035, 4), M.timber, A(P, 0.62, 0.02, 0.5, 0.9, 1, 0, Math.PI / 2 - 0.1));
  for (let i = 0; i < 5; i++) {
    const z = -0.62 + i * 0.27;
    b.add(vary(boxC(0.7, 0.035, 0.18), (i % 2) * 0.05 - 0.03), M.board, A(P, i === 3 ? 0.06 : 0, 0.27, z, i === 3 ? 0.25 : 0, 1, 0, i === 3 ? 0.18 : 0));
  }
  b.add(pole([-0.26, 0.37, 0.68], [0.1, 0.33, 0.7], 0.022, 4), M.rope, P);
}

/** a brazier: a stone plinth, an iron bowl on three legs; returns the coal bed's height */
export function brazier(b, M, P) {
  b.add(box(0.62, 0.22, 0.62), M.stone, A(P, 0, -0.04, 0));
  b.add(box(0.7, 0.05, 0.7), M.slate, A(P, 0, 0.16, 0));
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU + 0.5;
    b.add(beam([Math.cos(a) * 0.22, 0.2, Math.sin(a) * 0.22], [Math.cos(a) * 0.3, 0.72, Math.sin(a) * 0.3], 0.05, 0.05), M.iron, P);
    b.add(blob(0.045, { detail: 0, seed: i }), M.iron, A(P, Math.cos(a) * 0.22, 0.22, Math.sin(a) * 0.22));
  }
  b.add(lathe([[0.1, 0.62], [0.26, 0.66], [0.38, 0.8], [0.42, 0.94], [0.44, 0.96], [0.4, 0.96], [0.36, 0.86], [0.24, 0.74], [0.0, 0.72]], 12), M.iron, P);
  b.add(new THREE.TorusGeometry(0.43, 0.025, 4, 12).rotateX(Math.PI / 2), M.bronze, A(P, 0, 0.955, 0));
  // ring handles
  for (const sx of [-1, 1]) b.add(new THREE.TorusGeometry(0.06, 0.015, 3, 8).rotateY(Math.PI / 2), M.iron, A(P, sx * 0.45, 0.86, 0));
  return 0.86;
}

// ---- lanterns ---------------------------------------------------------------------------------------

/**
 * A lantern head (0.32 m across at s 1): a timber frame round a glass box, a red four-sided roof, a gold knob. The
 * glass is not added here (it is instanced per state, see props-lights.js): its centre is at (0, 0.21 s, 0) and its
 * size LANTERN_GLASS x s. Base at y 0.
 */
export const LANTERN_GLASS = [0.2, 0.24, 0.2];
export function lanternHead(b, M, P, s = 1) {
  b.add(box(0.3 * s, 0.05 * s, 0.3 * s), M.timber, P);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.add(box(0.05 * s, 0.26 * s, 0.05 * s), M.timber, A(P, sx * 0.115 * s, 0.05 * s, sz * 0.115 * s));
  b.add(box(0.28 * s, 0.04 * s, 0.28 * s), M.timber, A(P, 0, 0.3 * s, 0));
  b.add(cone(0.27 * s, 0.17 * s, 4), M.red, A(P, 0, 0.33 * s, 0, Math.PI / 4));
  b.add(blob(0.04 * s, { detail: 0 }), M.gold, A(P, 0, 0.52 * s, 0));
}

/** a standing lantern: a stone footing, a timber post and the head (h to the head's base); returns the glass centre */
export function standLantern(b, M, P, h = 1.35) {
  b.add(box(0.36, 0.24, 0.36), M.stone, A(P, 0, -0.06, 0));
  b.add(box(0.42, 0.04, 0.42), M.slate, A(P, 0, 0.16, 0));
  b.add(litTop(box(0.13, h - 0.16, 0.13), 0.1), M.timber, A(P, 0, 0.18, 0));
  b.add(litTop(box(0.22, 0.05, 0.22), 0.16), M.timber, A(P, 0, h - 0.05, 0));
  lanternHead(b, M, A(P, 0, h, 0));
  return [0, h + 0.21, 0];
}

/** a wall lantern on a bracket (the wall is at local z 0, the bracket reaches out along +z); returns the glass centre */
export function wallLantern(b, M, P, reach = 0.4) {
  b.add(boxC(0.12, 0.36, 0.06), M.timber, A(P, 0, 0, 0.03));
  b.add(boxC(0.07, 0.07, reach + 0.04), M.timber, A(P, 0, 0.12, 0.03 + reach / 2));
  b.add(beam([0, -0.14, 0.05], [0, 0.1, reach * 0.75], 0.05, 0.05), M.timber, P);
  b.add(boxC(0.03, 0.12, 0.03), M.iron, A(P, 0, 0.03, reach));
  lanternHead(b, M, A(P, 0, -0.38, reach, 0, 0.9));
  return [0, -0.38 + 0.21 * 0.9, reach];
}

// ---- bells ------------------------------------------------------------------------------------------

/**
 * A bell's body, hung from its crown at y 0 with the mouth at -h: a bronze lathe with two plain raised bands, a crown
 * loop and the iron clapper inside. Added to b (its own builder: the bell is its own mesh, it swings).
 */
export function bellBody(b, M, P = null, h = 0.42, mouth = 0.2) {
  const k = h / 0.42, m = mouth / 0.2;
  const prof = [
    [0.0, 0.0], [0.07, 0.0], [0.11, -0.02], [0.13, -0.07], [0.135, -0.16], [0.14, -0.25], [0.155, -0.32], [0.18, -0.37], [0.205, -0.405], [0.21, -0.42],
    [0.19, -0.42], [0.17, -0.39], [0.13, -0.33], [0.115, -0.2], [0.1, -0.08], [0.0, -0.05],
  ].map(([r, y]) => [r * m, y * k]);
  // outer surface bottom-up (normals out), inner top-down (normals in)
  b.add(lathe(prof.slice().reverse(), 12), M.bronze, P);
  b.add(new THREE.CylinderGeometry(0.142 * m, 0.142 * m, 0.03 * k, 12, 1, true).translate(0, -0.12 * k, 0), M.bronze, P);
  b.add(new THREE.CylinderGeometry(0.168 * m, 0.168 * m, 0.025 * k, 12, 1, true).translate(0, -0.345 * k, 0), M.bronze, P);
  b.add(new THREE.TorusGeometry(0.045 * m, 0.016 * m, 4, 8).translate(0, 0.035 * k, 0), M.iron, P);
  b.add(new THREE.CylinderGeometry(0.012 * m, 0.012 * m, 0.3 * k, 4).translate(0, -0.2 * k, 0), M.iron, P);
  b.add(new THREE.SphereGeometry(0.04 * m, 6, 4).translate(0, -0.36 * k, 0), M.iron, P);
}

/** a small timber bell frame (two posts, a beam, a little gabled roof) along x; the bell hangs at (0, top, 0) */
export function bellFrame(b, M, P, span = 1.3, h = 2.3) {
  for (const sx of [-1, 1]) {
    b.add(litTop(box(0.16, h + 0.2, 0.16), 0.1), M.timber, A(P, sx * span / 2, -0.2, 0));
    b.add(box(0.3, 0.2, 0.3), M.stone, A(P, sx * span / 2, -0.08, 0));
    b.add(beam([sx * span / 2, h - 0.55, 0], [sx * (span / 2 - 0.3), h - 0.12, 0], 0.07, 0.07), M.timber, P);
  }
  b.add(litTop(boxC(span + 0.4, 0.16, 0.18), 0.16), M.timber, A(P, 0, h, 0));
  b.add(boxC(span + 0.46, 0.06, 0.2), M.red, A(P, 0, h - 0.11, 0));
  // the little roof: two boards with a ridge, overhanging
  // (raised on two short king posts so the bell under it shows)
  for (const sx of [-1, 1]) b.add(box(0.08, 0.3, 0.08), M.timber, A(P, sx * span * 0.3, h + 0.08, 0));
  for (const sz of [-1, 1]) b.add(vary(boxC(span + 0.8, 0.05, 0.46), sz * 0.05), M.board, A(P, 0, h + 0.44, sz * 0.185, 0, 1, sz * 0.62, 0));
  b.add(boxC(span + 0.86, 0.07, 0.07), M.timber, A(P, 0, h + 0.58, 0));
  for (const sx of [-1, 1]) b.add(blob(0.06, { detail: 0 }), M.gold, A(P, sx * (span / 2 + 0.42), h + 0.62, 0));
  return { hang: [0, h - 0.08, 0] };
}

/** a gallows post: a post with an arm along +x (the bell hangs from the arm's end); returns the hang point */
export function gallows(b, M, P, h = 2.1, arm = 0.62, seed = 1, twoArms = false) {
  b.add(litTop(box(0.15, h + 0.25, 0.15), 0.1), M.timber, A(P, 0, -0.25, 0));
  b.add(cone(0.12, 0.1, 4), M.red, A(P, 0, h, 0, Math.PI / 4));
  const ax = twoArms ? -arm : -0.06;
  b.add(litTop(boxC(arm - ax + 0.08, 0.1, 0.1), 0.16), M.timber, A(P, (arm + ax) / 2, h - 0.14, 0));
  b.add(beam([0.07, h - 0.6, 0], [arm * 0.62, h - 0.19, 0], 0.06, 0.06), M.timber, P);
  if (twoArms) b.add(beam([-0.07, h - 0.6, 0], [-arm * 0.62, h - 0.19, 0], 0.06, 0.06), M.timber, P);
  footing(b, M, P, 0.25, 5, seed);
  return { hang: [arm - 0.06, h - 0.2, 0], hang2: [-(arm - 0.06), h - 0.2, 0] };
}

// ---- the Hollow --------------------------------------------------------------------------------------

/** the yeti's nest: a ring of hay with old blankets in it (r about 1.3 m) */
export function nest(b, M, P, seed = 21) {
  const rng = new Rng(seed);
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * TAU + rng.float(-0.2, 0.2);
    const r = 1.05 + rng.float(-0.1, 0.12);
    b.add(blob(rng.float(0.32, 0.42), { detail: 1, lump: 0.3, seed: seed + i, squash: 0.5 }), M.hay, A(P, Math.cos(a) * r, 0.08, Math.sin(a) * r, a));
  }
  b.add(blob(0.95, { detail: 1, lump: 0.18, seed: seed + 30, squash: 0.18 }), M.hay, A(P, 0, 0.04, 0));
  // blankets: two draped slabs, one wool, one faded red
  b.add(vary(blob(0.62, { detail: 1, lump: 0.22, seed: seed + 31, squash: 0.16 }).scale(1.25, 1, 0.8), -0.12), M.blanket, A(P, -0.2, 0.18, 0.1, 0.6));
  b.add(blob(0.5, { detail: 1, lump: 0.25, seed: seed + 32, squash: 0.15 }).scale(1.1, 1, 0.75), M.blanket, A(P, 0.35, 0.22, -0.25, -0.4));
}

/** a heap of turnips with their dark tops */
export function turnipHeap(b, M, P, seed = 33) {
  const rng = new Rng(seed);
  const at3 = [];
  for (let i = 0; i < 14; i++) {
    const layer = i < 8 ? 0 : i < 12 ? 1 : 2;
    const a = rng.float(0, TAU), r = [0.42, 0.25, 0.08][layer] * rng.float(0.5, 1.1);
    at3.push([Math.cos(a) * r, 0.09 + layer * 0.13, Math.sin(a) * r]);
  }
  for (const [x, y, z] of at3) {
    const s = rng.float(0.85, 1.15);
    b.add(vary(blob(0.11 * s, { detail: 0, seed: rng.int(0, 99) }), rng.float(-0.08, 0.08)), M.turnip, A(P, x, y, z, rng.float(0, 3), [1, 0.9, 1]));
    b.add(cone(0.035, 0.12, 4), M.leaf, A(P, x + rng.float(-0.02, 0.02), y + 0.09 * s, z, rng.float(0, 3), 1, rng.float(-0.4, 0.4), rng.float(-0.4, 0.4)));
  }
}

export { A, at, box, boxC, cyl, cone, blob, rock, tube, vary, lathe, beam, pole, litTop };
