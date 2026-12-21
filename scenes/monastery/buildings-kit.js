import * as THREE from 'three';
import { makeMaterial, makeVaryingMaterial, U } from '../../engine/material.js';
import { defineRamp } from '../../engine/palette.js';
import { Builder, at, boxC, vary, cyl, cone } from '../../engine/geo.js';
import { vnoise, clamp } from '../../engine/noise.js';
import * as L from './layout.js';

// The monastery's buildings kit: colour ramps (all `mbld.`), materials and the modelling helpers every building file
// shares: a transform-stack Part (copied from Homestead's kit), Himalayan windows and doors with painted frames,
// rows of carved eave corbels, slate roofs (gable, hip, pyramid) with a thick snow cap, icicles, gold finials, snow
// beads on sills and copings, and snow drifts against the walls.
//
// Frames: every helper draws in the Part's current frame. A wall frame has the wall surface at z = 0, outward +z,
// u (x) along the wall, y up from the building's floor. A roof is built in a frame whose ridge runs along x.

// ---------------------------------------------------------------------------------------------
// colour ramps

const R = (name, def) => defineRamp(`mbld.${name}`, def);

// warm grey granite in chunky blocks (dark tones warm, so shaded walls stay warm against the blue snow)
R('stone', ['#28242a', '#34302f', '#433d3a', '#544d47', '#675f57', '#7c7369', '#91877b', '#a39888']);
// whitewash: an off-white with warm low tones; never brighter than lit snow (#d4d9e4)
R('wash', ['#4a4247', '#5c5455', '#766e6a', '#918982', '#aaa298', '#bfb8ab', '#ccc5b8']);
// dark red-brown timber (the upper storeys, posts, corbels)
R('timber', ['#22161a', '#2d1b1d', '#3b2220', '#4a2a24', '#5a3229', '#6c3c2e', '#7e4734']);
// the three paints of the frames, kept a little dusty
R('red', ['#2c1216', '#41171b', '#571e20', '#6e2726', '#85312c', '#9a3d33']);
R('ochre', ['#3a2814', '#523719', '#6c4a1f', '#886027', '#a17631', '#b68b40']);
R('teal', ['#12282b', '#18383a', '#204c4b', '#2a605c', '#36766d', '#468a7d']);
// dark slate roofs (blue-grey)
R('slate', ['#191b23', '#20232d', '#292c38', '#333744', '#3e4351', '#4a505f', '#575e6e']);
// gold finials
R('gold', ['#3a2810', '#5e4014', '#875c1b', '#ac7d26', '#cb9c36', '#e2bb55']);
// roof and ledge snow: the ground's deep snow tones (terrain's mterrain.snow), so roofs and drifts match the ground
R('snow', ['#3d4664', '#4d5777', '#646e8f', '#7d87a8', '#8a94b4', '#a3adc8', '#c1c8dc', '#d4d9e4']);
R('ice', ['#2c4757', '#375768', '#466b7c', '#5a8191', '#7fa3b1', '#9ab9c4', '#b6cdd4']);
R('glass', ['#16171f', '#20212b', '#2c2e38', '#3c3e48']);
R('iron', ['#17181c', '#202127', '#2b2d34', '#3a3d45']);
R('bronze', ['#2e2216', '#47331e', '#664a28', '#866434', '#a68043', '#c09a55']);
// the dark red frieze band under the eaves (brushwood ends, a bristly streak)
R('frieze', ['#20121a', '#2a171d', '#371d21', '#462525', '#552c2a']);

// ---------------------------------------------------------------------------------------------
// materials (shared option objects come out of the material cache)

/** the snow material's steep-face lift (terrain-surface.js GROUND_SKY.comp): add SNOW_COMP * (1 - normal y) */
export const SNOW_COMP = 0.5 * (0.8 - 0.2);
/** a snow geometry's per-vertex light: the steep-face lift plus a little world noise */
export const snowLight = (x, y, z, nx, ny) => SNOW_COMP * (1 - Math.max(0, ny)) + (vnoise(x * 0.5 + 3, z * 0.5, 641) - 0.5) * 0.06;

const NIGHT_DROP = [];
// the roof caps' own snow material (roofSnow swaps a cap drawn in the plain snow for it), and its light by the sun
const ROOF = new Map();
const ROOF_LIFT = { m: null };
// the prevailing wind (env's mountain profile, towards the north-east): roof snow is rippled across it, the windward
// hip or gable end is scoured, the lee side of the ridge holds a drift
const WIND = { x: Math.cos(-0.62), z: Math.sin(-0.62) };
export function makeKit() {
  const M = {};
  const mk = (k, o) => (M[k] = makeMaterial(o));
  const mv = (k, o) => (M[k] = makeVaryingMaterial(o));
  mv('stone', { ramp: 'mbld.stone', grain: 0.42, mottle: 0.45, mottleScale: 1.3, pattern: 'stones', patternSize: [0.46, 0.46], patternAmt: 0.62, sunK: 0.55, skyK: 0.22, lift: 0.02 });
  // the same stone without the snow cover: the kitchen's warm doorstep and the cat's sill
  mv('stoneClear', { ramp: 'mbld.stone', grain: 0.42, mottle: 0.45, mottleScale: 1.3, pattern: 'stones', patternSize: [0.46, 0.46], patternAmt: 0.62, sunK: 0.55, skyK: 0.22, lift: 0.06, snow: 0 });
  mv('wash', { ramp: 'mbld.wash', grain: 0.45, mottle: 0.55, mottleScale: 1.8, sunK: 0.6, skyK: 0.18, lift: 0.0 });
  mv('timber', { ramp: 'mbld.timber', grain: 0.36, mottle: 0.3, mottleScale: 1.6, pattern: 'planks', patternSize: [2.0, 0.22], patternAmt: 0.5, lift: 0.05 });
  mv('beam', { ramp: 'mbld.timber', grain: 0.36, mottle: 0.3, mottleScale: 2.0, pattern: 'streaks', patternSize: [0.22, 1.2], patternAmt: 0.2, lift: 0.06 });
  // floors under the eaves: only a dusting of snow
  mv('deck', { ramp: 'mbld.timber', grain: 0.36, mottle: 0.3, mottleScale: 1.5, pattern: 'planks', patternSize: [1.8, 0.24], patternAmt: 0.5, lift: 0.06, snow: 0.3 });
  mv('red', { ramp: 'mbld.red', grain: 0.3, mottle: 0.3, mottleScale: 2.0, lift: 0.05 });
  mv('ochre', { ramp: 'mbld.ochre', grain: 0.3, mottle: 0.3, mottleScale: 2.0, lift: 0.04 });
  mv('teal', { ramp: 'mbld.teal', grain: 0.3, mottle: 0.3, mottleScale: 2.0, lift: 0.06 });
  mv('slate', { ramp: 'mbld.slate', grain: 0.4, mottle: 0.5, mottleScale: 1.6, pattern: 'tiles', patternSize: [0.34, 0.24], patternAmt: 0.45, sunK: 0.5, skyK: 0.22, lift: 0.02 });
  mk('gold', { ramp: 'mbld.gold', grain: 0.18, sunK: 0.75, skyK: 0.3, lift: 0.1, snow: 0, speckle: 0.6, outline: 0.9 });
  // snow caps, beads and drifts: the ground's light rules (terrain.js GROUND_OPTS and its drift material: a strong
  // sky term with a low lift, so slopes turned from the sun fall to the blue tones; SNOW_COMP lifts steep faces back,
  // as terrain-surface.js does), a soft outline so a cap reads against the snow behind it
  mv('snow', { ramp: 'mbld.snow', grain: 0.28, mottle: 0.7, mottleScale: 0.6, ditherW: 1.0, ditherNoise: 1.0, speckle: 0.5, outline: 0.45, wrap: 0.25, sunK: 0.46, lampK: 1.1, skyK: 0.8, lift: -0.4, snow: 0 });
  // the roofs' snow caps (look round 1, B1: they read as flat white slabs): the same ramp with a stronger sun term
  // and less wrap, so the pitch turned from the light sits about a tone and a half under the lit one instead of both
  // topping out on the ramp's last tone. Its lift follows the sun's strength (roofLight, every frame): with a strong
  // sun it sits lower, with the moon or a storm's weak sun it lands where the plain snow's caps did, so the night
  // and the blizzard keep their values exactly
  mv('roofSnow', { ramp: 'mbld.snow', ramp2: 'mbld.slate', grain: 0.28, mottle: 0.55, mottleScale: 0.6, ditherW: 1.0, ditherNoise: 1.0, speckle: 0.5, outline: 0.45, wrap: 0.1, sunK: 0.7, lampK: 1.1, skyK: 0.8, lift: -0.45, snow: 0 });
  ROOF.set(M.snow, M.roofSnow);
  ROOF_LIFT.m = M.roofSnow;
  mk('ice', { ramp: 'mbld.ice', grain: 0.2, outline: 0.4, sunK: 0.6, skyK: 0.35, lift: 0.12, snow: 0, speckle: 0, ditherW: 0.3 });
  // windows: dark glass by day, warm at night (the light on the walls and snow comes from engine.addLight)
  mk('glass', { ramp: 'mbld.glass', grain: 0.12, emissive: [1.05, 0.68, 0.32], emissiveDay: 0.05, emissiveNight: 1.0, glow: 0.14, snow: 0, wet: 0, sunK: 0.25, skyK: 0.3, speckle: 0, outline: 0.6 });
  // the same glass with no lamp behind it (a third or so of the windows stay dark at night)
  mk('glassDark', { ramp: 'mbld.glass', grain: 0.12, snow: 0, wet: 0, sunK: 0.25, skyK: 0.3, speckle: 0, outline: 0.6, lift: 0.02 });
  mk('iron', { ramp: 'mbld.iron', grain: 0.2, sunK: 0.55, skyK: 0.25, snow: 0.5 });
  mv('bronze', { ramp: 'mbld.bronze', grain: 0.25, mottle: 0.4, mottleScale: 3.0, sunK: 0.65, skyK: 0.35, lift: 0.12, snow: 0.6, doubleSide: true });
  mk('frieze', { ramp: 'mbld.frieze', grain: 0.5, pattern: 'streaks', patternSize: [0.1, 0.5], patternAmt: 0.8, lift: 0.02, snow: 0 });
  // whitewash falls about two tones at night onto its warm low tones (lamps still lift it in warm rings)
  NIGHT_DROP.length = 0;
  for (const [k, drop] of [['wash', 0.2]]) NIGHT_DROP.push({ m: M[k], lift: M[k].uniforms.uLift.value, drop });
  return M;
}

/** night shade for the pale materials (night 0..1); call once a frame */
export function nightShade(night) {
  for (const e of NIGHT_DROP) e.m.uniforms.uLift.value = e.lift - e.drop * night;
  // the roof snow by the sun's strength (U.uSunAmt: 1 a clear day, about 0.4 under the moon or in a blizzard): at
  // 0.38 it matches the plain snow's caps (the moonlit and stormy roofs as before), at 1 it sits 0.21 lower
  if (ROOF_LIFT.m) ROOF_LIFT.m.uniforms.uLift.value = -0.45 - 0.34 * Math.max(0, U.uSunAmt.value - 0.38);
}

/** 0 by day .. 1 at night, eased over dusk and dawn like the engine's light keys */
export function nightAmount(h) {
  const s = (a, b, x) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  return h >= 12 ? s(19.0, 20.4, h) : 1 - s(4.6, 5.8, h);
}

// ---------------------------------------------------------------------------------------------
// Part: a transform-stack wrapper around Builder (Homestead's, copied)

export class Part {
  constructor(name = 'part') {
    this.name = name;
    this.b = new Builder();
    this.m = new THREE.Matrix4();
    this.st = [];
  }
  push(x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, s = 1) {
    this.st.push(this.m.clone());
    this.m.multiply(at(x, y, z, ry, s, rx, rz));
    return this;
  }
  pop() {
    this.m = this.st.pop();
    return this;
  }
  add(g, mat, x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, s = 1) {
    this.b.add(g, mat, this.m.clone().multiply(at(x, y, z, ry, s, rx, rz)));
    return this;
  }
  /** geometry with per-vertex variation from its world position and normal: fn(x, y, z, nx, ny, nz) -> light */
  addVar(g, mat, fn, x = 0, y = 0, z = 0, ry = 0) {
    const n = g.index ? g.toNonIndexed() : g.clone();
    n.applyMatrix4(this.m.clone().multiply(at(x, y, z, ry)));
    const p = n.attributes.position, q = n.attributes.normal;
    const c = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) c[i * 3] = 0.5 + fn(p.getX(i), p.getY(i), p.getZ(i), q.getX(i), q.getY(i), q.getZ(i));
    n.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
    this.b.add(n, mat, null);
    return this;
  }
  /** axis-aligned box between two corners (current frame); light = tone shift for varying materials */
  cube(mat, x0, y0, z0, x1, y1, z1, light) {
    let g = boxC(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0));
    if (light !== undefined) g = vary(g, light);
    return this.add(g, mat, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  }
  /** square-section beam from a to b; w across, h up */
  beam(mat, a, b, w = 0.15, h = w, light, roll = 0) {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const len = Math.hypot(dx, dy, dz);
    const hor = Math.hypot(dx, dz);
    const yaw = hor < 1e-6 ? 0 : Math.atan2(dx, dz);
    const pitch = -Math.asin(Math.max(-1, Math.min(1, dy / len)));
    let g = boxC(w, h, len);
    if (light !== undefined) g = vary(g, light);
    return this.add(g, mat, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, yaw, pitch, roll);
  }
  /** the current frame's point in world space */
  world(x, y, z) {
    return new THREE.Vector3(x, y, z).applyMatrix4(this.m);
  }
  /** the current frame's direction in world space */
  dir(x, y, z) {
    return new THREE.Vector3(x, y, z).transformDirection(this.m);
  }
  /** ground height under the frame's local (x, z), in the frame's y */
  ground(x, z) {
    const w = this.world(x, 0, z);
    return L.height(w.x, w.z) - this.m.elements[13];
  }
  build(opts = {}) {
    return this.b.build({ name: this.name, ...opts });
  }
}

// ---------------------------------------------------------------------------------------------
// raw geometry

/** fan a planar polygon into tris (flat list of [x, y, z]), each turned to face `out` */
export function polyTo(tris, pts, out) {
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[0], b = pts[i], c = pts[i + 1];
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (Math.hypot(nx, ny, nz) < 1e-7) continue;
    if (nx * out[0] + ny * out[1] + nz * out[2] < 0) tris.push(a, c, b);
    else tris.push(a, b, c);
  }
}
/** a flat-shaded geometry from a list of triangle corners */
export function triGeom(tris) {
  const pos = new Float32Array(tris.length * 3);
  tris.forEach((p, i) => pos.set(p, i * 3));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}
/** an indexed heightfield-like grid: fn(i, j) -> [x, y, z] for i 0..nx, j 0..nz; smooth normals, facing +y */
export function gridGeom(nx, nz, fn) {
  const pos = new Float32Array((nx + 1) * (nz + 1) * 3);
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) pos.set(fn(i, j), (j * (nx + 1) + i) * 3);
  const idx = [];
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
/** a box whose top is smaller than its base (battered walls): bottom half sizes hw0, hd0, top hw1, hd1 */
export function batterGeom(hw0, hd0, hw1, hd1, y0, y1) {
  const tris = [];
  const b = [[-hw0, y0, -hd0], [hw0, y0, -hd0], [hw0, y0, hd0], [-hw0, y0, hd0]];
  const t = [[-hw1, y1, -hd1], [hw1, y1, -hd1], [hw1, y1, hd1], [-hw1, y1, hd1]];
  polyTo(tris, t, [0, 1, 0]);
  polyTo(tris, b, [0, -1, 0]);
  const outs = [[0, 0, -1], [1, 0, 0], [0, 0, 1], [-1, 0, 0]];
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    polyTo(tris, [b[i], b[j], t[j], t[i]], outs[i]);
  }
  return triGeom(tris);
}
/** a gable-end infill wall in the x-y plane (depth along z): base from -w/2..w/2 at y0, eaves at yE, apex at yA */
export function gableInfill(w, y0, yE, yA, depth) {
  const s = new THREE.Shape();
  s.moveTo(-w / 2, y0);
  s.lineTo(w / 2, y0);
  s.lineTo(w / 2, yE);
  s.lineTo(0, yA);
  s.lineTo(-w / 2, yE);
  s.lineTo(-w / 2, y0);
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false });
  g.translate(0, 0, -depth / 2);
  return g;
}
/** a trapezoid plate in the x-y plane (wider at the bottom), front face at z = depth */
function trapezoid(wb, wt, y0, y1, depth) {
  const s = new THREE.Shape();
  s.moveTo(-wb / 2, y0);
  s.lineTo(wb / 2, y0);
  s.lineTo(wt / 2, y1);
  s.lineTo(-wt / 2, y1);
  s.lineTo(-wb / 2, y0);
  return new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false });
}

// ---------------------------------------------------------------------------------------------
// snow beads, drifts, icicles

/**
 * A rounded snow bead along x (current frame): from x0 to x1 at height y (its foot), centred on z, width w and
 * height h, lumpy along its length, the ends rounded down. On sills, copings, rails and ridges.
 */
export function snowBead(p, mat, { x0, x1, y, z = 0, w = 0.3, h = 0.12, seed = 1, step = 0.22, light = 0 }) {
  const len = x1 - x0;
  const nx = Math.max(2, Math.ceil(len / step)), nz = 4;
  const g = gridGeom(nx, nz, (i, j) => {
    const x = x0 + (len * i) / nx;
    const v = j / nz - 0.5; // -0.5 .. 0.5 across
    const endK = Math.min(1, Math.min(x - x0, x1 - x) / Math.min(0.18, len * 0.3));
    const lump = 0.8 + 0.4 * vnoise(x * 2.1 + seed * 3.3, seed * 1.7, 611);
    const prof = Math.pow(Math.max(0, 1 - (2 * v) ** 2), 0.55);
    const hh = h * lump * prof * Math.sqrt(Math.max(0, endK));
    return [x, y + hh - (Math.abs(v) > 0.45 ? 0.03 : 0), z + v * w * (1 + 0.1 * (1 - prof))];
  });
  p.addVar(g, mat, (x, yy, zz, nx, ny, nz) => light + snowLight(x, yy, zz, nx, ny, nz));
}

/**
 * A snow drift piled against a wall (wall frame: wall at z = 0, outward +z) from u0 to u1: up to h high against
 * the wall, running out over `depth`, lumpy, ends tapered; its foot follows the ground (Part.ground).
 */
export function drift(p, mat, { u0, u1, depth = 0.9, h = 0.45, seed = 1, step = 0.3 }) {
  const len = u1 - u0;
  const nx = Math.max(2, Math.ceil(len / step)), nz = 4;
  const g = gridGeom(nx, nz, (i, j) => {
    const u = u0 + (len * i) / nx;
    const v = (j / nz) * depth * (0.85 + 0.3 * vnoise(u * 0.9 + seed, 3.1, 613));
    const t = Math.min(1, Math.min(u - u0, u1 - u) / Math.min(0.9, len * 0.35));
    const hh = h * (0.55 + 0.7 * vnoise(u * 0.7 + seed * 2.3, seed, 617)) * Math.pow(Math.max(0, 1 - j / nz), 1.6) * Math.sqrt(Math.max(0, t));
    const gy = p.ground(u, v);
    return [u, gy + hh - (j === nz ? 0.06 : 0) + (j === 0 ? 0.0 : 0.01), v + 0.02];
  });
  p.addVar(g, mat, snowLight);
}

/** a row of icicles hanging below y along x (current frame), at z; clusters and gaps from noise */
export function icicles(p, mat, { x0, x1, y, z = 0, rng, seed = 0, density = 2.4, max = 0.75, min = 0.14 }) {
  const n = Math.max(1, Math.floor((x1 - x0) * density));
  let count = 0;
  for (let i = 0; i < n; i++) {
    const x = x0 + ((i + rng.float(0.2, 0.8)) * (x1 - x0)) / n;
    const cl = vnoise(x * 0.75 + seed * 5.3, seed * 2.1 + 7, 621);
    const len = (min + (max - min) * Math.pow(rng.next(), 1.7)) * (0.15 + 1.25 * cl);
    if (len < min) continue;
    const r = 0.045 + len * 0.075;
    const g = new THREE.ConeGeometry(r, len, 4, 1).rotateX(Math.PI).translate(0, -len / 2, 0);
    p.add(g, mat, x, y + 0.02, z + rng.float(-0.03, 0.03), rng.float(0, Math.PI / 2));
    count++;
  }
  return count;
}

// ---------------------------------------------------------------------------------------------
// roofs

/**
 * A roof's shape in its frame (ridge along x): kind 'gable' | 'hip' | 'pyramid' (hip with hw = hd), the eave
 * outline's half sizes hw x hd, the top surface's height at the eave yE, pitch (radians). f(x, z) is the top
 * surface's height (it keeps falling past the outline). Hip roofs need hw >= hd.
 */
export function roofShape({ kind = 'hip', hw, hd, yE, pitch }) {
  const t = Math.tan(pitch);
  const yR = yE + t * hd;
  const rl = kind === 'gable' ? hw : Math.max(0, hw - hd);
  const f = (x, z) => yE + t * (kind === 'gable' ? hd - Math.abs(z) : Math.min(hw - Math.abs(x), hd - Math.abs(z)));
  return { kind, hw, hd, yE, yR, rl, t, f, pitch };
}

/** the roof slab (slate): exact planar faces, a fascia of `thick` round the outline and the soffit under it */
export function roofSlab(p, mat, R, { thick = 0.22, light = 0 } = {}) {
  const { hw, hd, yE, yR, rl, kind } = R;
  const tris = [];
  const A = [-hw, yE, hd], B = [hw, yE, hd], A2 = [-hw, yE, -hd], B2 = [hw, yE, -hd];
  const R1 = [-rl, yR, 0], R2 = [rl, yR, 0];
  const dn = (q) => [q[0], q[1] - thick, q[2]];
  const tops = [[[A, B, R2, R1], [0, 1, 1]], [[B2, A2, R1, R2], [0, 1, -1]]];
  if (kind !== 'gable') tops.push([[B, B2, R2], [1, 1, 0]], [[A2, A, R1], [-1, 1, 0]]);
  for (const [pts, o] of tops) {
    polyTo(tris, pts, o);
    polyTo(tris, pts.map(dn), [-o[0], -o[1], -o[2]]);
  }
  const side = (a, b, o) => polyTo(tris, [a, b, dn(b), dn(a)], o);
  side(A, B, [0, 0, 1]);
  side(B2, A2, [0, 0, -1]);
  if (kind === 'gable') {
    side(A, R1, [-1, 0, 0]);
    side(R1, A2, [-1, 0, 0]);
    side(B, R2, [1, 0, 0]);
    side(R2, B2, [1, 0, 0]);
  } else {
    side(B, B2, [1, 0, 0]);
    side(A2, A, [-1, 0, 0]);
  }
  p.add(vary(triGeom(tris), light), mat);
}

/**
 * The thick snow cap over a roof: a lumpy heightfield over the outline (plus `over` past it), `depth` thick, its
 * edge rounded down into a lip that hangs a little past the fascia, ridges and hips softly rounded. A skirt closes
 * the lip's face. Returns the snow's top at the ridge (y) for finials.
 */
export function roofSnow(p, mat0, R, { depth = 0.4, over = 0.14, step = 0.3, seed = 1, lipL = 0.42, skip = null, lip = 0.45, scour = 1 } = {}) {
  // (look round 1, B1) a cap drawn in the plain snow takes the roofs' own snow material (a clear tone between the
  // lit and the shaded pitch); the cap is shaped by the wind: a thick rounded lip over the eaves with a shaded
  // underside, low ripples across the prevailing wind, long soft lumps along it, a drift on the lee side of the
  // ridge, and the windward hip (or gable end) scoured thin so a little slate shows
  const mat = ROOF.get(mat0) || mat0;
  const { hw, hd, t, kind, yE } = R;
  const X = hw + over, Z = hd + over;
  const st = Math.min(hw, hd) > 1.2 ? Math.min(step, 0.25) : step;
  const nx = Math.max(4, 2 * Math.ceil(X / st)), nz = Math.max(4, 2 * Math.ceil(Z / st));
  // the wind in this frame: world positions for the ripples and lumps (they line up across the whole monastery),
  // the wind's direction in local x / z for the scour and the lee drift
  const O = p.world(0, 0, 0), DX = p.dir(1, 0, 0), DZ = p.dir(0, 0, 1);
  let lwx = WIND.x * DX.x + WIND.z * DX.z, lwz = WIND.x * DZ.x + WIND.z * DZ.z;
  const lwl = Math.hypot(lwx, lwz) || 1;
  lwx /= lwl;
  lwz /= lwl;
  const wa = (x, z) => {
    // along-wind and across-wind world coordinates of local (x, z)
    const X0 = O.x + DX.x * x + DZ.x * z, Z0 = O.z + DX.z * x + DZ.z * z;
    return [X0 * WIND.x + Z0 * WIND.z, -X0 * WIND.z + Z0 * WIND.x];
  };
  const big = Math.min(hw, hd) > 1.2; // ripples, lumps and the scour only on the real roofs (not hoods and pier caps)
  // the windward end: the gable end facing the wind, or the hip running to the windward corner
  const gx = -Math.sign(lwx) || 1, gz = -Math.sign(lwz) || 1;
  const scourAt = (x, z, e, ex, ez) => {
    if (!big) return 0;
    let s = 0;
    if (kind === 'gable') {
      // the windward gable's top: a ragged patch round the ridge end
      const d = Math.hypot((x - gx * hw) * 0.85, z * 1.1);
      s = 1 - d / (0.85 + 0.35 * vnoise(x * 2.1 + seed * 1.7, z * 2.1, 655));
    } else if (e > 0.15) {
      // along the windward hip, from near the eave to about two thirds of the way up, in ragged bits
      if (Math.sign(x) === gx && Math.sign(z) === gz) {
        const along = Math.min(1, e / Math.max(0.5, Math.min(hw, hd)));
        const band = 1 - Math.abs(ex - ez) / 0.7;
        const brk = vnoise(e * 1.6 + seed, seed * 0.7, 657);
        s = band * (along < 0.62 ? 1 : Math.max(0, 1 - (along - 0.62) / 0.12)) * (brk > 0.4 ? 1 : 0.2) * Math.min(1, (e - 0.15) / 0.3);
      }
    }
    // (scour < 1: only thinned, no slate showing and no gap in the lip; the pavilion's, look round 2 leftovers)
    return clamp(s * 2.3, 0, 1) * scour;
  };
  const thick = (x, z) => {
    const ex = hw - Math.abs(x), ez = hd - Math.abs(z);
    const e = Math.min(ex, ez);
    const n = vnoise(x * 0.65 + seed * 3.1, z * 0.65 - seed, 631 + seed);
    let s = depth * (0.8 + 0.4 * n);
    const u = clamp((lipL - e) / (lipL + over), 0, 1);
    // the lip: rounded down, but still `lip` of the snow's depth thick at the very edge (a cornice over the eaves)
    const k = lip + (1 - lip) * Math.sqrt(Math.max(0, 1 - u * u));
    // a little extra on the ridge and down the hips (wind-packed), so the roof's lines show under the snow
    let ridge = kind === 'gable' ? Math.max(0, 1 - Math.abs(z) / 0.6) * 0.1 : 0;
    if (kind !== 'gable' && e > 0) {
      const hip = Math.max(0, 1 - Math.abs(ex - ez) / 0.5) * Math.min(1, e / 0.8);
      const rid = Math.abs(x) <= R.rl ? Math.max(0, 1 - Math.abs(z) / 0.5) : 0;
      ridge = Math.max(hip * 0.12, rid * 0.1);
    }
    if (big) {
      const [a, c] = wa(x, z);
      // ripples across the wind (about a metre apart, wandering), in patches: a gentle windward rise and a steeper
      // lee face, so they catch the light in line pairs
      const patch = clamp((vnoise(a * 0.22 + seed, c * 0.3, 659) - 0.3) * 2.2, 0, 1);
      const ph = a * 0.68 + vnoise(c * 0.7, a * 0.2 + seed, 661) * 0.9;
      const fr = ph - Math.floor(ph);
      const saw = fr < 0.7 ? fr / 0.7 : 1 - (fr - 0.7) / 0.3;
      s += (saw - 0.5) * 0.15 * patch * Math.min(1, e / 0.5);
      // long soft lumps lying along the wind
      s += (vnoise(a * 0.42 + seed * 1.3, c * 1.25, 663) - 0.5) * 0.14 * Math.min(1, Math.max(0, e) / 0.6);
      // the lee drift: deeper snow just past the ridge on the side the wind blows towards
      const lee = kind === 'gable' ? (Math.sign(z) === Math.sign(lwz) ? 1 : 0) * Math.max(0, 1 - Math.abs(Math.abs(z) - 0.55) / 0.9)
        : (Math.sign(x) === Math.sign(lwx) || Math.sign(z) === Math.sign(lwz) ? 1 : 0) * Math.max(0, 1 - Math.abs(e - (Math.min(hw, hd) - 0.7)) / 0.9);
      s += lee * 0.09;
    }
    const sc = scourAt(x, z, e, ex, ez);
    return { v: (Math.max(0.02, s) + ridge) * k * (1 + 0.16 * Math.sin(u * Math.PI)) * (1 - sc) - 0.05 * sc, e, u, sc };
  };
  const slab = (x, z) => {
    const ex = hw - Math.abs(x), ez = hd - Math.abs(z);
    return yE + t * (kind === 'gable' ? ez : Math.min(ex, ez));
  };
  const hAt = (x, z) => slab(x, z) + thick(x, z).v;
  const g = gridGeom(nx, nz, (i, j) => {
    const x = -X + (2 * X * i) / nx, z = -Z + (2 * Z * j) / nz;
    return [x, hAt(x, z), z];
  });
  const bare = [];
  {
    // cut holes (chimneys: skip(x, z)), and drop the triangles where the wind scoured the snow below the slate; where
    // any corner of a triangle went under, the bare slate shows (a patch laid on the slab, in the roof snow's second
    // ramp, the slate: no snow cover takes on it)
    const ix = g.index.array, ps = g.attributes.position.array, keep = [];
    const under = (k) => {
      const x = ps[k * 3], z = ps[k * 3 + 2];
      return ps[k * 3 + 1] < slab(x, z) + 0.012;
    };
    for (let i = 0; i < ix.length; i += 3) {
      const cx = (ps[ix[i] * 3] + ps[ix[i + 1] * 3] + ps[ix[i + 2] * 3]) / 3;
      const cz = (ps[ix[i] * 3 + 2] + ps[ix[i + 1] * 3 + 2] + ps[ix[i + 2] * 3 + 2]) / 3;
      if (skip && skip(cx, cz)) continue;
      const u0 = big && under(ix[i]), u1 = big && under(ix[i + 1]), u2 = big && under(ix[i + 2]);
      if ((u0 || u1 || u2) && Math.abs(cx) < hw - 0.02 && Math.abs(cz) < hd - 0.02) {
        for (const k of [ix[i], ix[i + 1], ix[i + 2]]) bare.push([ps[k * 3], slab(ps[k * 3], ps[k * 3 + 2]) + 0.006, ps[k * 3 + 2]]);
      }
      if (u0 && u1 && u2) continue;
      keep.push(ix[i], ix[i + 1], ix[i + 2]);
    }
    g.setIndex(keep);
  }
  p.addVar(g, mat, snowLight);
  if (bare.length && mat !== mat0) {
    // the bare slate: blend 1 (the roof snow's second ramp), a little lower in light than the snow's rules give it
    const bg = triGeom(bare);
    bg.applyMatrix4(p.m);
    const n = bg.attributes.position.count;
    const c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      c[i * 3] = 0.5 - 0.42 + (vnoise(bare[i][0] * 3.1, bare[i][2] * 3.1, 667) - 0.5) * 0.12;
      c[i * 3 + 1] = 1;
    }
    bg.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
    p.b.add(bg, mat, null);
  }
  // the lip's face, a rounded bull-nose in three bands from the outline's edge: bulging out, straight down, then
  // curling back under (still turned to a camera above it, so its shaded underside shows as a dark line), all
  // thinning to nothing where the snow was scoured off
  const tris = [], face = [], under = [];
  const ring = [];
  for (let i = 0; i <= nx; i++) ring.push([-X + (2 * X * i) / nx, Z]);
  for (let j = nz; j >= 0; j--) ring.push([X, -Z + (2 * Z * j) / nz]);
  for (let i = nx; i >= 0; i--) ring.push([-X + (2 * X * i) / nx, -Z]);
  for (let j = 0; j <= nz; j++) ring.push([-X, -Z + (2 * Z * j) / nz]);
  const ext = (x, z) => [Math.abs(Math.abs(x) - X) < 1e-6 ? Math.sign(x) : 0, Math.abs(Math.abs(z) - Z) < 1e-6 ? Math.sign(z) : 0];
  const k1 = Math.min(0.13, depth * 0.32), k2 = Math.min(0.09, depth * 0.22);
  for (let k = 0; k < ring.length - 1; k++) {
    const [ax, az] = ring[k], [bx, bz] = ring[k + 1];
    if (ax === bx && az === bz) continue;
    const ta = thick(ax, az), tb = thick(bx, bz);
    const fa = 1 - ta.sc, fb = 1 - tb.sc;
    if (fa < 0.05 && fb < 0.05) continue;
    const ay = slab(ax, az) + ta.v, by = slab(bx, bz) + tb.v;
    const [oax, oaz] = ext(ax, az), [obx, obz] = ext(bx, bz);
    const mx = (ax + bx) / 2, mz = (az + bz) / 2;
    const o = Math.abs(Math.abs(mx) - X) < 1e-6 ? [Math.sign(mx), 0, 0] : [0, 0, Math.sign(mz)];
    // the profile out from the edge (out, down): (0, 0), (0.06, 0.45 k1), (0.055, k1), (-0.01, k1 + k2)
    const P = (x0, y0, z0, ox, oz, f, out, down) => [x0 + ox * out * f, y0 - down * f, z0 + oz * out * f];
    const a1 = P(ax, ay, az, oax, oaz, fa, 0.06, 0.45 * k1), b1 = P(bx, by, bz, obx, obz, fb, 0.06, 0.45 * k1);
    const a2 = P(ax, ay, az, oax, oaz, fa, 0.055, k1), b2 = P(bx, by, bz, obx, obz, fb, 0.055, k1);
    const a3 = P(ax, ay, az, oax, oaz, fa, -0.01, k1 + k2), b3 = P(bx, by, bz, obx, obz, fb, -0.01, k1 + k2);
    polyTo(tris, [[ax, ay, az], [bx, by, bz], b1, a1], [o[0], 0.5, o[2]]);
    polyTo(face, [a1, b1, b2, a2], [o[0], 0, o[2]]);
    polyTo(under, [a2, b2, b3, a3], [o[0], -0.7, o[2]]);
  }
  p.addVar(triGeom(tris), mat, (x, y, z, nx, ny, nz) => snowLight(x, y, z, nx, ny, nz) - 0.03);
  p.addVar(triGeom(face), mat, (x, y, z, nx, ny, nz) => snowLight(x, y, z, nx, ny, nz) - 0.08);
  p.addVar(triGeom(under), mat, (x, y, z, nx, ny, nz) => snowLight(x, y, z, nx, ny, nz) - 0.2);
  return { top: hAt(0, 0), at: (x, z) => Math.max(hAt(x, z), slab(x, z) + 0.02) };
}

/**
 * Icicles along a roof's eaves (gable: front and back; hip and pyramid: all four), hanging from under the fascia.
 * Returns the eave lines [{ side, a: [x, y, z], b: [x, y, z] }] in the roof's frame (y under the fascia).
 */
export function roofEaves(p, mat, R, { thick = 0.22, rng, seed = 0, density = 2.3, max = 0.7, sides = null } = {}) {
  const { hw, hd, yE, kind } = R;
  const y = yE - thick;
  const lines = [];
  const all = kind === 'gable' ? ['front', 'back'] : ['front', 'back', 'right', 'left'];
  for (const side of all) {
    const a = side === 'front' ? [-hw, y, hd] : side === 'back' ? [hw, y, -hd] : side === 'right' ? [hw, y, hd] : [-hw, y, -hd];
    const b = side === 'front' ? [hw, y, hd] : side === 'back' ? [-hw, y, -hd] : side === 'right' ? [hw, y, -hd] : [-hw, y, hd];
    lines.push({ side, a, b });
    if (sides && !sides.includes(side)) continue;
    if (!mat) continue;
    const ry = side === 'front' ? 0 : side === 'back' ? Math.PI : side === 'right' ? Math.PI / 2 : -Math.PI / 2;
    const half = side === 'front' || side === 'back' ? hw : hd;
    p.push(0, 0, 0, ry);
    icicles(p, mat, { x0: -half + 0.15, x1: half - 0.15, y, z: (side === 'front' || side === 'back' ? hd : hw) + 0.03, rng, seed: seed + lines.length * 3.7, density, max });
    p.pop();
  }
  return lines;
}

/** a gold finial standing at (x, y, z): drum, bulb, neck, small bulb, spike; returns its top */
export function finial(p, M, x, y, z, s = 1) {
  p.add(cyl(0.2 * s, 0.25 * s, 0.16 * s, 8), M.gold, x, y - 0.04 * s, z);
  p.add(new THREE.SphereGeometry(0.23 * s, 8, 6).scale(1, 1.1, 1), M.gold, x, y + 0.34 * s, z);
  p.add(cyl(0.07 * s, 0.1 * s, 0.16 * s, 6), M.gold, x, y + 0.56 * s, z);
  p.add(new THREE.SphereGeometry(0.13 * s, 8, 5), M.gold, x, y + 0.8 * s, z);
  p.add(cone(0.07 * s, 0.44 * s, 6), M.gold, x, y + 0.88 * s, z);
  return y + 1.32 * s;
}

// ---------------------------------------------------------------------------------------------
// eaves, windows, doors (wall frames: wall surface at z = 0, outward +z)

export const DEG = Math.PI / 180;
const PAINTS = ['red', 'ochre', 'teal'];

/**
 * Carved eave corbels along a wall top (wall frame) from u0 to u1 at height y: a wall plate, a row of short dark
 * block ends, a painted board, a row of long painted block ends staggered over them, and a fascia beam at their
 * tips. `out` is how far the long blocks reach. Returns the top of the stack.
 */
export function corbels(p, M, { u0, u1, y, out = 0.7, s = 0.36, rng, paint = 0 }) {
  p.cube(M.beam, u0 - 0.06, y, -0.06, u1 + 0.06, y + 0.18, 0.14, -0.04);
  const n = Math.max(1, Math.round((u1 - u0) / s));
  const ss = (u1 - u0) / n;
  for (let i = 0; i <= n; i++) {
    const u = u0 + ss * i;
    p.cube(M.beam, u - 0.08, y + 0.18, 0, u + 0.08, y + 0.34, out * 0.5, rng ? rng.float(-0.06, 0.04) : 0);
  }
  p.cube(M[PAINTS[(paint + 1) % 3]], u0 - 0.06, y + 0.34, 0.0, u1 + 0.06, y + 0.42, out * 0.5 + 0.04, 0.02);
  for (let i = 0; i < n; i++) {
    const u = u0 + ss * (i + 0.5);
    const k = PAINTS[(paint + i) % 3];
    p.cube(M[k], u - 0.09, y + 0.42, 0, u + 0.09, y + 0.6, out, rng ? rng.float(-0.04, 0.05) : 0);
  }
  p.cube(M.beam, u0 - 0.2, y + 0.6, out - 0.14, u1 + 0.2, y + 0.72, out + 0.02, 0.0);
  return y + 0.72;
}

/**
 * A Himalayan window: a painted trapezoid surround, a frame, a lattice over warm glass, a lintel of small painted
 * blocks and (optionally) a little slate hood with snow, a sill with snow. Returns { u, y (glass centre), z,
 * w, h, sill: { u, y (top, under any snow), z, w } } in the frame.
 */
export function himWindow(p, M, { u, y0, w = 0.9, h = 1.05, out = 0, rng, paint = 0, panes = [2, 3], hood = true, sill = true, sillSnow = true, lintel = true, snowMat = null, iceMat = null, lit = true }) {
  const sur = M[PAINTS[paint % 3]], frm = M[PAINTS[(paint + 1) % 3]], lat = M[PAINTS[(paint + 2) % 3]];
  const z0 = out;
  // surround: a trapezoid wider at the foot
  const wb = w + 0.62, wt = w + 0.36;
  p.add(vary(trapezoid(wb, wt, y0 - 0.2, y0 + h + 0.14, 0.04), 0.0), sur, u, 0, z0);
  // glass, frame, lattice
  p.cube(lit ? M.glass : M.glassDark, u - w / 2, y0, z0 + 0.02, u + w / 2, y0 + h, z0 + 0.06);
  const fw = 0.08, fz = z0 + 0.1;
  p.cube(frm, u - w / 2 - fw, y0 - fw, z0 + 0.04, u - w / 2, y0 + h + fw, fz, 0.02);
  p.cube(frm, u + w / 2, y0 - fw, z0 + 0.04, u + w / 2 + fw, y0 + h + fw, fz, -0.02);
  p.cube(frm, u - w / 2, y0 + h, z0 + 0.04, u + w / 2, y0 + h + fw, fz, 0.06);
  p.cube(frm, u - w / 2, y0 - fw, z0 + 0.04, u + w / 2, y0, fz, -0.04);
  const [nx, ny] = panes;
  for (let i = 1; i < nx; i++) p.cube(lat, u - w / 2 + (w * i) / nx - 0.04, y0, z0 + 0.05, u - w / 2 + (w * i) / nx + 0.04, y0 + h, z0 + 0.08, 0.04);
  for (let j = 1; j < ny; j++) p.cube(lat, u - w / 2, y0 + (h * j) / ny - 0.035, z0 + 0.05, u + w / 2, y0 + (h * j) / ny + 0.035, z0 + 0.08, 0.04);
  let top = y0 + h + 0.14;
  if (lintel) {
    // a beam, then a row of small painted block ends
    const lw = wt / 2 + 0.14;
    p.cube(M.beam, u - lw, top, z0, u + lw, top + 0.12, z0 + 0.14, -0.02);
    const n = Math.max(3, Math.round((2 * lw) / 0.28));
    for (let i = 0; i < n; i++) {
      const bu = u - lw + ((i + 0.5) * 2 * lw) / n;
      p.cube(M[PAINTS[(paint + i) % 3]], bu - 0.07, top + 0.12, z0, bu + 0.07, top + 0.25, z0 + 0.2, rng ? rng.float(-0.04, 0.04) : 0);
    }
    top += 0.25;
    if (hood) {
      p.cube(M.slate, u - lw - 0.1, top, z0, u + lw + 0.1, top + 0.08, z0 + 0.36, -0.02);
      if (snowMat) snowBead(p, snowMat, { x0: u - lw - 0.08, x1: u + lw + 0.08, y: top + 0.07, z: z0 + 0.2, w: 0.38, h: 0.13, seed: u * 3.1 + y0 });
      if (iceMat && rng) icicles(p, iceMat, { x0: u - lw, x1: u + lw, y: top, z: z0 + 0.34, rng, seed: u + y0, density: 2.6, max: 0.32, min: 0.1 });
      top += 0.08;
    }
  }
  let sillOut = null;
  if (sill) {
    const sw = w / 2 + 0.2;
    p.cube(M.beam, u - sw, y0 - 0.32, z0, u + sw, y0 - 0.2, z0 + 0.2, 0.08);
    if (sillSnow && snowMat) snowBead(p, snowMat, { x0: u - sw + 0.02, x1: u + sw - 0.02, y: y0 - 0.21, z: z0 + 0.1, w: 0.22, h: 0.1, seed: u * 1.7 + y0 * 2 });
    sillOut = { u, y: y0 - 0.2, z: z0 + 0.1, w: 2 * sw };
  }
  return { u, y: y0 + h / 2, z: z0 + 0.06, w, h, top, sill: sillOut, lit };
}

/**
 * A Himalayan door: a painted outer band, a frame, two leaves (or one) of red boards with rows of gold studs and
 * ring pulls, a threshold stone and a lintel of painted blocks. Closed. Returns { u, y0, w, h, top } in the frame.
 */
export function himDoor(p, M, { u, y0, w = 1.6, h = 2.3, out = 0, rng, paint = 2, leaves = 2, studs = true, lintel = true, threshold = true }) {
  const band = M[PAINTS[paint % 3]], frm = M[PAINTS[(paint + 1) % 3]];
  const z0 = out;
  const bw = 0.16, fw = 0.11;
  // outer band (behind the frame) and the dark reveal
  p.cube(band, u - w / 2 - fw - bw, y0, z0, u + w / 2 + fw + bw, y0 + h + fw + bw, z0 + 0.04, 0.0);
  p.cube(frm, u - w / 2 - fw, y0, z0 + 0.03, u - w / 2, y0 + h + fw, z0 + 0.1, 0.03);
  p.cube(frm, u + w / 2, y0, z0 + 0.03, u + w / 2 + fw, y0 + h + fw, z0 + 0.1, -0.02);
  p.cube(frm, u - w / 2, y0 + h, z0 + 0.03, u + w / 2, y0 + h + fw, z0 + 0.1, 0.06);
  // leaves: vertical boards, a little tone each
  const lw = w / leaves;
  for (let k = 0; k < leaves; k++) {
    const a = u - w / 2 + lw * k;
    const nb = 3;
    for (let i = 0; i < nb; i++) {
      const b0 = a + (lw * i) / nb, b1 = a + (lw * (i + 1)) / nb;
      p.cube(M.red, b0 + 0.005, y0 + 0.02, z0 + 0.03, b1 - 0.005, y0 + h, z0 + 0.08, (rng ? rng.float(-0.05, 0.05) : 0) + (i % 2 ? -0.03 : 0.02));
    }
    // a rail across, studs in rows, a ring pull by the meeting edge
    p.cube(M.beam, a + 0.04, y0 + h * 0.48, z0 + 0.07, a + lw - 0.04, y0 + h * 0.48 + 0.1, z0 + 0.1, -0.02);
    if (studs) {
      for (const fy of [0.2, 0.78]) {
        const ns = Math.max(2, Math.round(lw / 0.22));
        for (let i = 0; i < ns; i++) {
          const su = a + ((i + 0.5) * lw) / ns;
          p.cube(M.gold, su - 0.035, y0 + h * fy - 0.035, z0 + 0.07, su + 0.035, y0 + h * fy + 0.035, z0 + 0.11);
        }
      }
    }
    const ru = leaves === 2 ? (k === 0 ? a + lw - 0.16 : a + 0.16) : a + lw - 0.18;
    p.add(new THREE.TorusGeometry(0.075, 0.02, 4, 8), M.gold, ru, y0 + h * 0.5, z0 + 0.11);
  }
  if (threshold) p.cube(M.stone, u - w / 2 - 0.2, -0.06, z0 - 0.02, u + w / 2 + 0.2, y0 + 0.02, z0 + 0.36, 0.06);
  let top = y0 + h + fw + bw;
  if (lintel) {
    const lw2 = w / 2 + fw + bw + 0.14;
    p.cube(M.beam, u - lw2, top, z0, u + lw2, top + 0.13, z0 + 0.16, -0.02);
    const n = Math.max(4, Math.round((2 * lw2) / 0.28));
    for (let i = 0; i < n; i++) {
      const bu = u - lw2 + ((i + 0.5) * 2 * lw2) / n;
      p.cube(M[PAINTS[(paint + i) % 3]], bu - 0.075, top + 0.13, z0, bu + 0.075, top + 0.27, z0 + 0.22, rng ? rng.float(-0.04, 0.04) : 0);
    }
    top += 0.27;
  }
  return { u, y0, w, h, top };
}

/**
 * A small slate hood over a door or window (wall frame): a gable roof whose ridge runs along the wall, on two
 * brackets, with a snow cap, icicles along its front. Returns the front eave line in the frame.
 */
export function hood(p, M, { u, y, w = 1.8, d = 0.8, pitch = 0.5, rng, seed = 0 }) {
  // brackets
  for (const s of [-1, 1]) {
    p.beam(M.beam, [u + s * (w / 2 - 0.15), y - 0.55, 0.05], [u + s * (w / 2 - 0.15), y - 0.02, d * 0.7], 0.12, 0.12, -0.03);
  }
  p.cube(M.beam, u - w / 2, y - 0.16, 0, u + w / 2, y, d * 0.8, -0.02);
  // a lean-to (single slope away from the wall), built as half a gable roof shape
  const t = Math.tan(pitch);
  const tris = [];
  const yb = y + 0.04, ya = yb + d * t;
  const A = [u - w / 2 - 0.1, ya, 0], B = [u + w / 2 + 0.1, ya, 0], C = [u + w / 2 + 0.1, yb, d + 0.08], D = [u - w / 2 - 0.1, yb, d + 0.08];
  const dn = (q) => [q[0], q[1] - 0.09, q[2]];
  polyTo(tris, [A, B, C, D], [0, 1, 1]);
  polyTo(tris, [A, B, C, D].map(dn), [0, -1, -1]);
  polyTo(tris, [D, C, dn(C), dn(D)], [0, 0, 1]);
  polyTo(tris, [A, D, dn(D), dn(A)], [-1, 0, 0]);
  polyTo(tris, [C, B, dn(B), dn(C)], [1, 0, 0]);
  p.add(vary(triGeom(tris), -0.02), M.slate);
  // snow on it: a bead along the slope's middle, and icicles along the front
  p.push(0, 0, 0);
  const g = gridGeom(Math.max(3, Math.ceil(w / 0.25)), 3, (i, j) => {
    const x = u - w / 2 - 0.06 + ((w + 0.12) * i) / Math.max(3, Math.ceil(w / 0.25));
    const v = j / 3;
    const zz = v * (d + 0.1);
    const endK = Math.min(1, Math.min(x - (u - w / 2 - 0.06), u + w / 2 + 0.06 - x) / 0.15);
    const hh = 0.16 * (0.75 + 0.5 * vnoise(x * 2 + seed, seed, 651)) * Math.sqrt(Math.max(0, endK)) * (j === 3 ? 0.45 : 1);
    return [x, ya - zz * t + hh - (j === 0 ? 0.04 : 0), zz];
  });
  p.addVar(g, M.snow, snowLight);
  p.pop();
  if (rng) icicles(p, M.ice, { x0: u - w / 2, x1: u + w / 2, y: yb - 0.09, z: d + 0.06, rng, seed: seed + 11, density: 2.6, max: 0.4, min: 0.1 });
  return { a: [u - w / 2 - 0.1, yb - 0.09, d + 0.08], b: [u + w / 2 + 0.1, yb - 0.09, d + 0.08] };
}

/**
 * Stone corner quoins up a vertical corner of a box: the corner at (x, z), sx and sz the signs of its faces'
 * normals (+1 / -1); blocks alternate long and short on the two faces, a little proud and lighter.
 */
export function quoins(p, mat, { x, z, sx, sz, y0, y1, step = 0.42, rng, proud = 0.035 }) {
  let k = 0;
  for (let y = y0; y < y1 - 0.1; y += step, k++) {
    const yy = Math.min(y1, y + step - 0.05);
    const l1 = k % 2 ? 0.58 : 0.34, l2 = k % 2 ? 0.34 : 0.58;
    const l = rng ? rng.float(0.06, 0.13) : 0.09;
    // on the x face (normal sx), reaching back along z; on the z face (normal sz), reaching back along x
    p.cube(mat, x - sx * 0.02, y, z - sz * l1, x + sx * proud, yy, z + sz * proud, l);
    p.cube(mat, x - sx * l2, y, z - sz * 0.02, x + sx * proud, yy, z + sz * proud, l);
  }
}
