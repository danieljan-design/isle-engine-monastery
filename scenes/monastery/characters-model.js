import * as THREE from 'three';
import { defineRamp } from '../../engine/palette.js';
import { makeMaterial } from '../../engine/material.js';
import { humanoid, heroMat, KIT_RAMPS, ellipsoid, capsule, cylinder, cube, lathe, ring, tubeThrough, flatBottom, warp, sstep, TAU } from '../crypt/hero-kit.js';

// The mountaineer's body (docs/monastery/DESIGN.md section 3): a rig of primitives on the crypt hero kit
// (scenes/crypt/hero-kit.js, read only), modelled in the bind pose (feet at y 0, facing +z, his left hand on +x) at
// about 1.5 m and shown at 1.08x. Notes: docs/monastery/mountaineer.md.
//
// A round, friendly silhouette: a puffy rust-orange down coat in quilted baffles, navy trousers, chunky brown boots
// with cream wool cuffs, a cream knitted hat with ear flaps and a red bobble, snow goggles pushed up on it, a striped
// cream and teal scarf with a long end, big red mittens. On his back a tall wooden frame pack (a brown bag, a
// camel bedroll on top, a coil of rope, a dented kettle and a tin mug that swing); in his right hand a crook staff about
// 1.9 m long with a brass lantern hanging from the hook on a short chain.

// ---- ramps (5 or 6 tones, dark and cool to light and warm) ----------------------------------------------------
export const RAMP = {
  coat: 'mon.hero.coat', // rust-orange down
  navy: 'mon.hero.navy', // trousers
  cream: 'mon.hero.cream', // the hat, the scarf's cream, the boot cuffs
  teal: 'mon.hero.teal', // the scarf's stripes, the hat's ties
  red: 'mon.hero.red', // the bobble, the mittens
  ink: KIT_RAMPS.ink, // eyes, lenses
  leather: 'mon.hero.leather', // boots, the pack bag, straps
  wood: 'mon.hero.wood', // the staff, the pack frame, the rope, the bedroll
  tin: 'mon.hero.tin', // the kettle, the mug, the chain
  brass: 'mon.hero.brass', // the lantern, the goggles' rims
  glass: 'mon.hero.glass', // the lantern's glass
};
defineRamp(RAMP.coat, ['#3a1912', '#62271a', '#8a391d', '#ad4f22', '#c9692e', '#de8746']);
defineRamp(RAMP.navy, ['#121828', '#1b2440', '#273457', '#34466d', '#475d85', '#5f779d']);
defineRamp(RAMP.cream, ['#4f4a46', '#7a7268', '#a39886', '#c6b9a1', '#ddd1b8', '#ebe2cc']);
defineRamp(RAMP.teal, ['#0f2b2c', '#174442', '#215e5a', '#2e7972', '#43958a', '#62ae9f']);
defineRamp(RAMP.red, ['#360f17', '#5c1820', '#862429', '#a93331', '#c74a3e', '#dc6a56']);
defineRamp(RAMP.leather, ['#1b1210', '#2d1c15', '#45291d', '#5e3b27', '#795033', '#936842']);
defineRamp(RAMP.wood, ['#2a1b11', '#45301d', '#654727', '#856036', '#a57c4b', '#c19a66']);
defineRamp(RAMP.tin, ['#23272f', '#3c424d', '#5d6470', '#808894', '#a5acb5', '#c6cacd']);
defineRamp(RAMP.brass, ['#38270e', '#64461a', '#916a28', '#b9913b', '#d6b35a', '#ead07f']);
defineRamp(RAMP.glass, ['#7a5a1e', '#b8892a', '#e8bd3e', '#fbe27a']);

// the body's joints (bind metres): the farmer's chibi frame, a little broader in the puffy coat
export const DIMS = { hipY: 0.5, hipX: 0.094, chestY: 0.62, neckY: 0.94, headY: 1.17, headTop: 1.4, shoulderX: 0.225, shoulderY: 0.868, elbowY: 0.7, wristY: 0.548, kneeY: 0.272, ankleY: 0.086 };
export const SCALE = 1.08;

// the staff: its axis through the right fist (x, z); the fist holds it GRIP metres over its foot when he walks
// (the forearm raised); it is LEN long from the foot to the top of the crook (1.76 bind, 1.9 m shown)
export const STAFF = { x: -0.246, z: 0.04, grip: 0.71, len: 1.76 };
const HAND_Y = DIMS.wristY - 0.03; // the fist's centre in the bind pose
const FOOT_Y = HAND_Y - STAFF.grip; // the staff's foot in the bind pose (below the soles: the arm lifts it)
const TOP_Y = FOOT_Y + STAFF.len;
// the crook's tip (where the lantern hangs), forward of the staff
export const HOOK = { x: STAFF.x, y: TOP_Y - 0.1, z: STAFF.z + 0.15 };
// the lantern under the hook: the chain, the cap, the glass (the light sits in it), the base
export const LANTERN = { chain: 0.065, cap: 0.045, glass: 0.13, base: 0.024, w: 0.112 };
const L_TOP = HOOK.y - LANTERN.chain;
const L_GLASS = L_TOP - LANTERN.cap - LANTERN.glass / 2;
export const LAMP_AT = [HOOK.x, L_GLASS, HOOK.z];
// the pack: its bone sits at the chest's joint so it can copy the chest (on his back) or be set down (sitting)
export const PACK = { y: DIMS.chestY, z: -0.285, top: 1.8, bottom: 0.42 };
// the bedroll strapped on top of the bag (on its flap, under the frame's top crossbar), and its half length
export const BEDROLL = { y: 1.362, r: 0.09, half: 0.2 };
// the frame's top over the bag: it rides its own bone, telescoped down to the bag for the toboggan
export const FRAME_TOP = 1.31;
// where the kettle and the mug hang from the frame (their bones), side by side off its right pole so they clink;
// HANG: how far below its hook each one's middle is (their pendulums), and their half depths
export const KETTLE = [-0.252, 0.655, PACK.z + 0.075];
export const MUG = [-0.252, 0.665, PACK.z - 0.07];
export const HANG = { kettle: 0.17, mug: 0.105, kettleR: 0.072, mugR: 0.043 };
export const MOUTH = [0, 1.075, 0.215];

/** an ellipsoid (rx, ry, rz) at (x, y, z), turned (ax, ay, az) about its own centre */
function ell(rx, ry, rz, x, y, z, ax = 0, ay = 0, az = 0, ws = 8, hs = 6) {
  const g = new THREE.SphereGeometry(1, ws, hs);
  g.scale(rx, ry, rz);
  if (ax || ay || az) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(ax, ay, az, 'YXZ')));
  g.translate(x, y, z);
  return g;
}

/** a rounded box (a squashed sphere pushed out towards its corners): the pack bag, the pocket */
function boxy(rx, ry, rz, x, y, z, p = 0.55, ws = 10, hs = 8) {
  const g = new THREE.SphereGeometry(1, ws, hs);
  const a = g.attributes.position;
  for (let i = 0; i < a.count; i++) {
    const f = (v) => Math.sign(v) * Math.pow(Math.abs(v), p);
    a.setXYZ(i, f(a.getX(i)) * rx + x, f(a.getY(i)) * ry + y, f(a.getZ(i)) * rz + z);
  }
  g.computeVertexNormals();
  return g;
}

/** a piece of a torus lying flat (round the y axis) from angle a0 to a1, squashed in depth by zs, at height y */
function arc(R, r, a0, a1, y, zs = 1, seg = 4, tube = 5) {
  const g = new THREE.TorusGeometry(R, r, tube, seg, a1 - a0);
  g.rotateZ(a0);
  g.rotateX(Math.PI / 2);
  g.scale(1, 1, zs);
  g.translate(0, y, 0);
  return g;
}

// ---- the coat: a quilted lathe, baffles every 8 cm ----------------------------------------------------------------
const COAT_BASE = [
  [0.205, 0.372], [0.222, 0.4], [0.226, 0.45], [0.229, 0.52], [0.232, 0.6], [0.229, 0.68], [0.218, 0.76],
  [0.199, 0.83], [0.17, 0.884], [0.132, 0.922], [0.085, 0.948], [0.0, 0.958],
];
const COAT_Z = 0.86;
const SEAMS = [0.46, 0.54, 0.62, 0.7, 0.78, 0.86];
function coatR(y) {
  for (let i = 0; i < COAT_BASE.length - 1; i++) {
    const [r0, y0] = COAT_BASE[i], [r1, y1] = COAT_BASE[i + 1];
    if (y >= y0 && y <= y1) return r0 + ((r1 - r0) * (y - y0)) / (y1 - y0);
  }
  return 0;
}
/** how close y is to a baffle seam (1 on it, 0 a few cm away) */
function seamK(y) {
  let k = 0;
  for (const s of SEAMS) k = Math.max(k, 1 - Math.abs(y - s) / 0.013);
  return Math.max(0, k);
}
function coatProfile(lo, hi) {
  const pts = [];
  for (let y = lo; y <= hi + 1e-6; y += 0.0135) {
    const r = coatR(y);
    const puff = y > 0.42 && y < 0.9 ? -0.011 * seamK(y) + 0.005 : 0;
    pts.push([Math.max(0, r + puff * (r / 0.23)), y]);
  }
  if (hi >= 0.958) pts.push([0, 0.958]);
  if (lo <= 0.372) pts.unshift([0.0, 0.37]);
  return pts;
}
/** the coat's tones: darker in the seams and at the hem, the shoulders a touch lighter */
const coatLight = (x, y) => -0.13 * seamK(y) - 0.05 * (1 - sstep(0.38, 0.44, y)) + 0.03 * sstep(0.8, 0.9, y);
export const coatFront = (y) => coatR(y) * COAT_Z;
/** z of the coat's surface at (x, y), front (side 1) or back (-1), pushed out by off */
const coatZ = (x, y, side = 1, off = 0) => side * (COAT_Z * Math.sqrt(Math.max(0, coatR(y) ** 2 - x * x)) + off);

// ---- the hat -------------------------------------------------------------------------------------------------------
const HAT_DOME = [[0.214, 1.285], [0.21, 1.335], [0.197, 1.385], [0.175, 1.432], [0.142, 1.475], [0.098, 1.508], [0.05, 1.526], [0, 1.531]];
const ribs = (k) => (x, y, z) => k * Math.sin(Math.atan2(x, z) * 18);

/**
 * Build the materials (one skinned mesh and one draw call each) and the rig with every part added.
 * Returns { R, M, bounds } (bounds: the hero's culling sphere in bind metres, the raised lamp included).
 */
export function buildModel(owner = 'mountaineer') {
  const M = {
    coat: heroMat(RAMP.coat, RAMP.navy, { lift: 0.06 }),
    knit: heroMat(RAMP.cream, RAMP.teal, { outline: 0.75, lift: 0.04 }),
    red: heroMat(RAMP.red, RAMP.ink, { outline: 0.8, lift: 0.04 }),
    skin: heroMat(KIT_RAMPS.skin, KIT_RAMPS.blush, { lift: 0.05 }),
    gear: heroMat(RAMP.leather, RAMP.wood, { lift: 0.05 }),
    metal: heroMat(RAMP.tin, RAMP.brass, { lift: 0.05 }),
    // the lantern's glass: a small warm glow by day, the full glow at night (the owner key makes it ours, so the
    // raised lamp can brighten it)
    glass: makeMaterial({ ramp: RAMP.glass, grain: 0.05, mottle: 0, speckle: 0, ditherW: 0.12, sunK: 0.3, skyK: 0.2, emissive: [1.7, 1.02, 0.42], emissiveDay: 0.34, emissiveNight: 1, glow: 1.5, outline: 0.35, snow: 0, wet: 0, lift: 0.1, owner }),
  };
  const R = humanoid(owner, DIMS);
  const D = R.dims;
  // bones of his own, after the standard ones
  R.bone('pack', 'hips', 0, PACK.y, 0); // copies the chest on his back; set down when he sits
  R.bone('kettle', 'pack', ...KETTLE);
  R.bone('mug', 'pack', ...MUG);
  R.bone('frameTop', 'pack', 0, FRAME_TOP, PACK.z); // the frame's top (telescoped down for the toboggan)
  R.bone('scarf1', 'chest', 0.088, 0.905, 0.2);
  R.bone('scarf2', 'scarf1', 0.088, 0.8, 0.215);
  R.bone('scarf3', 'scarf2', 0.088, 0.7, 0.222);
  R.bone('bobble', 'head', 0, 1.52, 0);
  R.bone('staff', 'handR', STAFF.x, HAND_Y, STAFF.z);
  R.bone('lantern', 'staff', HOOK.x, HOOK.y, HOOK.z);

  const NAVY = { blend: 1 };
  const TEAL = { blend: 1 };
  const WOOD = { blend: 1 };
  const BRASS = { blend: 1 };

  // ---- the coat: quilted body, the skirt on the hips, a placket and toggles down the front ----
  const upperW = (x, y) => sstep(0.5, 0.66, y);
  R.add(lathe(coatProfile(0.55, 0.958), 16, COAT_Z), M.coat, 'chest', { bone2: 'hips', weight: upperW, light: coatLight });
  R.add(lathe(coatProfile(0.37, 0.565), 16, COAT_Z), M.coat, 'chest', { bone2: 'hips', weight: upperW, light: coatLight });
  const placket = [];
  for (let y = 0.385; y <= 0.881; y += 0.062) placket.push([0, y, coatZ(0, y, 1, 0.004)]);
  R.add(tubeThrough(placket, 0.012, 4, 16), M.coat, 'chest', { bone2: 'hips', weight: upperW, light: -0.1 });
  for (const ty of [0.5, 0.66, 0.82]) R.add(ell(0.022, 0.014, 0.012, 0, ty, coatZ(0, ty, 1, 0.016), 0, 0, 0, 6, 4), M.gear, 'chest', { bone2: 'hips', weight: upperW, ...WOOD, light: 0.1 });
  // the hem's rim, a little darker
  R.add(cylinder([0, 0.372, 0], [0, 0.392, 0], 0.212, 0.222, 16, true).scale(1, 1, COAT_Z), M.coat, 'hips', { light: -0.06 });
  // the hips under the coat (navy), seen when he sits and slides
  R.add(ell(0.17, 0.1, 0.14, 0, 0.47, 0, 0, 0, 0, 10, 6), M.coat, 'hips', NAVY);

  // ---- arms: puffy sleeves in two baffles each, big red mittens with a thumb ----
  for (const [S, sd] of [['L', 1], ['R', -1]]) {
    const x = sd * D.shoulderX;
    R.add(ell(0.088, 0.082, 0.086, x * 0.93, 0.85, 0, 0, 0, 0, 9, 7), M.coat, 'arm' + S, { light: 0.03 });
    R.add(ell(0.078, 0.07, 0.078, x * 1.0, 0.765, 0, 0, 0, sd * 0.06, 8, 6), M.coat, 'arm' + S, { light: (px, py) => -0.07 * sstep(0.79, 0.74, py) });
    R.add(ell(0.074, 0.066, 0.074, x * 1.045, 0.682, 0.002, 0, 0, 0, 8, 6), M.coat, 'fore' + S, { light: -0.02 });
    R.add(ell(0.068, 0.06, 0.068, x * 1.07, 0.608, 0.004, 0, 0, 0, 8, 6), M.coat, 'fore' + S, { light: (px, py) => -0.05 * sstep(0.63, 0.59, py) });
    // the cuff, darker
    R.add(cylinder([x * 1.075, 0.575, 0.005], [x * 1.078, 0.555, 0.005], 0.06, 0.058, 9), M.coat, 'fore' + S, { light: -0.1 });
    // mitten and thumb
    const hx = x * 1.09;
    R.add(ell(0.064, 0.074, 0.062, hx, HAND_Y, 0.012, 0, 0, 0, 9, 7), M.red, 'hand' + S, { light: (px, py) => 0.04 * sstep(HAND_Y - 0.02, HAND_Y + 0.06, py) });
    R.add(ell(0.026, 0.038, 0.026, hx - sd * 0.035, HAND_Y + 0.02, 0.052, 0.3, 0, -sd * 0.45, 6, 5), M.red, 'hand' + S, { light: 0.02 });
    R.add(cylinder([hx, HAND_Y + 0.06, 0.01], [hx, HAND_Y + 0.08, 0.008], 0.052, 0.05, 9, true), M.red, 'hand' + S, { light: -0.06 });
  }

  // ---- legs: navy trousers, chunky brown boots with cream wool cuffs ----
  for (const [S, sd] of [['L', 1], ['R', -1]]) {
    const x = sd * D.hipX;
    R.add(capsule([x, 0.45, 0], [x, 0.3, 0], 0.074, 8), M.coat, 'thigh' + S, NAVY);
    R.add(capsule([x, 0.29, 0], [x, 0.16, 0.004], 0.064, 8), M.coat, 'shin' + S, { ...NAVY, light: (px, py) => -0.04 * sstep(0.2, 0.16, py) });
    R.add(cylinder([x, 0.075, 0.012], [x, 0.17, 0.006], 0.076, 0.072, 10), M.gear, 'shin' + S, { light: 0.02 });
    R.add(ring(0.071, 0.024, x, 0.172, 0.006, Math.PI / 2, 0, 12, 5), M.knit, 'shin' + S, { light: ribs(0.05) });
    R.add(flatBottom(ell(0.082, 0.072, 0.132, x, 0.062, 0.04, 0, 0, 0, 10, 7), 0.02), M.gear, 'foot' + S, { light: (px, py, pz) => 0.04 * sstep(0.06, 0.12, py) + 0.03 * sstep(0.1, 0.16, pz) });
    R.add(cube(0.15, 0.032, 0.26, x, 0.018, 0.042), M.gear, 'foot' + S, { light: -0.2 });
  }

  // ---- head: a big round face, rosy cheeks and nose, dark dot eyes, a little smile ----
  R.add(ell(0.205, 0.192, 0.198, 0, 1.152, 0.008, 0, 0, 0, 16, 11), M.skin, 'head', { light: (x, y) => 0.02 * sstep(1.05, 1.2, y) - 0.03 * (1 - sstep(0.98, 1.05, y)) });
  for (const sd of [1, -1]) {
    R.add(ell(0.026, 0.037, 0.013, sd * 0.074, 1.165, 0.191, 0, 0, 0, 6, 5), M.red, 'head', { tag: 'eyes', blend: 1 });
    R.add(ell(0.038, 0.024, 0.014, sd * 0.126, 1.095, 0.162, 0, sd * 0.5, 0, 6, 4), M.skin, 'head', { blend: 1, light: 0.03 });
  }
  R.add(ell(0.042, 0.036, 0.036, 0, 1.112, 0.212, 0, 0, 0, 7, 5), M.skin, 'head', { blend: 0.62, light: 0.06 });
  R.add(ell(0.026, 0.009, 0.012, 0, 1.06, 0.196, -0.2, 0, 0, 6, 3), M.skin, 'head', { blend: 1, light: -0.12 });
  // a tuft of hair at the temples, under the cuff
  for (const sd of [1, -1]) R.add(ell(0.05, 0.03, 0.04, sd * 0.15, 1.2, 0.12, 0, sd * 0.6, -sd * 0.3, 6, 4), M.gear, 'head', { light: 0.02 });

  // ---- the knitted hat: a ribbed cuff, a dome, ear flaps with ties, the red bobble, the goggles pushed up ----
  R.add(lathe([[0.222, 1.222], [0.229, 1.24], [0.231, 1.265], [0.227, 1.292], [0.215, 1.298]], 20, 1), M.knit, 'head', { light: (x, y, z) => 0.05 * Math.sin(Math.atan2(x, z) * 20) + 0.03 });
  R.add(lathe(HAT_DOME, 18, 1), M.knit, 'head', { light: (x, y, z) => 0.035 * Math.sin(Math.atan2(x, z) * 12) + 0.04 * sstep(1.4, 1.52, y) - 0.04 * (1 - sstep(1.29, 1.34, y)) });
  for (const sd of [1, -1]) {
    R.add(ell(0.048, 0.095, 0.082, sd * 0.2, 1.115, -0.012, 0, 0, sd * 0.12, 8, 7), M.knit, 'head', { light: (x, y) => -0.03 + 0.03 * Math.sin(y * 120) });
    R.add(tubeThrough([[sd * 0.205, 1.03, 0.0], [sd * 0.2, 0.99, 0.02], [sd * 0.19, 0.965, 0.04]], 0.011, 4, 6), M.knit, 'head', { ...TEAL, light: 0.02 });
    R.add(ell(0.02, 0.022, 0.02, sd * 0.19, 0.958, 0.045, 0, 0, 0, 6, 4), M.knit, 'head', TEAL);
  }
  R.add(ell(0.062, 0.058, 0.062, 0, 1.566, 0, 0, 0, 0, 9, 7), M.red, 'bobble', { light: (x, y, z) => 0.05 * Math.sin(x * 90) * Math.sin(z * 80) + 0.04 * sstep(1.55, 1.62, y) });
  // goggles: a leather strap round the hat, two brass-rimmed lenses on its front, tipped back on the slope
  R.add(ring(0.207, 0.013, 0, 1.342, -0.004, Math.PI / 2, 0, 22, 4).scale(1, 1, 1), M.gear, 'head', { light: -0.04 });
  for (const sd of [1, -1]) {
    const gx = sd * 0.07, gy = 1.345, gz = 0.194;
    R.add(new THREE.CylinderGeometry(0.046, 0.046, 0.03, 10).rotateX(Math.PI / 2 - 0.42).translate(gx, gy, gz), M.metal, 'head', { ...BRASS, light: 0.02 });
    R.add(new THREE.CylinderGeometry(0.034, 0.034, 0.012, 10).rotateX(Math.PI / 2 - 0.42).translate(gx, gy + 0.006, gz + 0.016), M.red, 'head', { blend: 1, light: (x, y) => 0.12 * sstep(gy, gy + 0.03, y) });
  }
  R.add(cube(0.04, 0.016, 0.02, 0, 1.345, 0.201, -0.42), M.metal, 'head', BRASS);

  // ---- the scarf: a chunky wrap in cream and teal stripes, a knot, a long striped end with a fringe ----
  const N = 10;
  for (let i = 0; i < N; i++) {
    const a0 = (i / N) * TAU, a1 = ((i + 1) / N) * TAU;
    R.add(arc(0.128, 0.056, a0, a1, 0.952, 0.94, 3, 6), M.knit, 'chest', { blend: i % 2, light: (x, y) => 0.04 * sstep(0.95, 1.0, y) });
  }
  R.add(arc(0.152, 0.04, 0, TAU, 0.902, 0.95, 16, 5), M.knit, 'chest', { blend: 1, light: -0.04 });
  R.add(ell(0.058, 0.05, 0.04, 0.088, 0.915, 0.18, 0, 0, 0.2, 8, 6), M.knit, 'chest', { light: 0.03 });
  // the end: three hanging pieces, each a cream and a teal stripe (bone scarf1 > scarf2 > scarf3)
  const tail = [['scarf1', 0.905], ['scarf2', 0.8], ['scarf3', 0.7]];
  tail.forEach(([bone, y0], i) => {
    const z = 0.2 + i * 0.012;
    R.add(cube(0.092, 0.052, 0.026, 0.088, y0 - 0.026, z), M.knit, bone, { light: 0.02 });
    R.add(cube(0.092, 0.05, 0.026, 0.088, y0 - 0.077, z), M.knit, bone, TEAL);
  });
  for (const fx of [-0.03, 0, 0.03]) R.add(cube(0.016, 0.04, 0.016, 0.088 + fx, 0.582, 0.226), M.knit, 'scarf3', { light: -0.03 });

  // ---- the pack: a wooden frame taller than his head, a brown bag with a pocket, a bedroll, rope, kettle, mug ----
  const pz = PACK.z;
  // (the frame's top, over the bag, rides the 'frameTop' bone: for the toboggan it telescopes down to the bag, so
  // the sled's nose is the bedroll with two knob tips, not a ladder of poles and rungs)
  const poleZ = (y) => pz - 0.02 + (0.02 * (y - PACK.bottom)) / (PACK.top - PACK.bottom);
  const poleR = (y) => 0.021 - (0.002 * (y - PACK.bottom)) / (PACK.top - PACK.bottom);
  const SPLIT = FRAME_TOP;
  for (const sx of [1, -1]) {
    R.add(cylinder([sx * 0.165, PACK.bottom, poleZ(PACK.bottom)], [sx * 0.165, SPLIT + 0.01, poleZ(SPLIT + 0.01)], poleR(PACK.bottom), poleR(SPLIT + 0.01), 5), M.gear, 'pack', WOOD);
    R.add(cylinder([sx * 0.165, SPLIT - 0.01, poleZ(SPLIT - 0.01)], [sx * 0.165, PACK.top, pz], poleR(SPLIT - 0.01), poleR(PACK.top), 5), M.gear, 'frameTop', { ...WOOD, light: (x, y) => 0.04 * sstep(1.6, 1.8, y) });
    R.add(ell(0.026, 0.02, 0.026, sx * 0.165, PACK.top, pz, 0, 0, 0, 5, 3), M.gear, 'frameTop', { ...WOOD, light: 0.08 });
  }
  for (const [by, bz] of [[0.47, -0.31], [1.08, -0.31], [1.53, -0.3]]) R.add(cylinder([-0.17, by, bz], [0.17, by, bz], 0.016, 0.016, 5), M.gear, by > SPLIT ? 'frameTop' : 'pack', { ...WOOD, light: -0.03 });
  // the bag, its flap and pocket, two buckle straps
  R.add(boxy(0.172, 0.33, 0.12, 0, 0.9, pz - 0.015), M.gear, 'pack', { light: (x, y, z) => -0.04 * (1 - sstep(0.6, 0.75, y)) + 0.025 * Math.sin(y * 40) });
  R.add(boxy(0.178, 0.07, 0.13, 0, 1.2, pz - 0.02, 0.6, 10, 6), M.gear, 'pack', { light: 0.07 });
  R.add(boxy(0.118, 0.11, 0.05, 0, 0.78, pz - 0.14, 0.6, 8, 6), M.gear, 'pack', { light: 0.04 });
  for (const sx of [1, -1]) R.add(cube(0.022, 0.2, 0.012, sx * 0.07, 0.86, pz - 0.188), M.gear, 'pack', { light: -0.12 });
  for (const sx of [1, -1]) R.add(cube(0.03, 0.02, 0.014, sx * 0.07, 0.8, pz - 0.196), M.metal, 'pack', BRASS);
  // shoulder straps over the coat (tagged: hidden while the pack is set down)
  for (const sx of [1, -1]) {
    const x = sx * 0.112;
    R.add(tubeThrough([[x, 0.76, coatZ(x, 0.76, -1, 0.012)], [x * 1.04, 0.88, coatZ(x * 1.04, 0.88, -1, 0.016)], [x * 1.08, 0.95, -0.03], [x * 1.08, 0.88, coatZ(x * 1.08, 0.88, 1, 0.016)], [x * 1.04, 0.76, coatZ(x * 1.04, 0.76, 1, 0.012)], [x, 0.63, coatZ(x, 0.63, 1, 0.012)]], 0.017, 4, 18), M.gear, 'pack', { tag: 'straps', light: -0.08 });
  }
  // the bedroll (look round 1: a teal roll on the frame's top read as a big teal hat at play zoom): a camel wool
  // roll strapped on the bag's flap, under the frame's top crossbar, so the cream hat and red bobble top the
  // silhouette; two dark leather ties, its rolled ends a little lighter
  const BR = BEDROLL;
  R.add(cylinder([-BR.half, BR.y, pz], [BR.half, BR.y, pz], BR.r, BR.r, 12), M.gear, 'pack', { ...WOOD, light: (x, y) => -0.05 + 0.05 * sstep(BR.y, BR.y + BR.r, y) - 0.05 * (1 - sstep(BR.y - BR.r, BR.y - 0.02, y)) + 0.07 * sstep(BR.half - 0.016, BR.half, Math.abs(x)) });
  for (const tx of [-0.12, 0.12]) R.add(ring(BR.r + 0.005, 0.012, tx, BR.y, pz, 0, Math.PI / 2, 12, 4), M.gear, 'pack', { light: -0.1 });
  // a coil of rope on the left side of the bag
  R.add(ring(0.088, 0.024, 0.2, 0.98, pz - 0.01, 0, Math.PI / 2, 14, 5), M.gear, 'pack', { ...WOOD, light: (x, y, z) => 0.1 + 0.05 * Math.sin(Math.atan2(y - 0.98, z - pz) * 9) });
  R.add(ring(0.062, 0.02, 0.215, 0.98, pz - 0.01, 0, Math.PI / 2, 12, 4), M.gear, 'pack', { ...WOOD, light: 0.06 });
  // the kettle hangs by its bail off the right of the frame (bone kettle), the mug by a loop off the left (bone mug)
  const [kx, ky, kz] = KETTLE;
  const kettle = warp(lathe([[0, 0.5], [0.052, 0.503], [0.068, 0.52], [0.072, 0.545], [0.066, 0.568], [0.045, 0.585], [0.02, 0.59], [0, 0.592]], 12, 1), (v) => {
    v.y += 0.006 * Math.sin(v.x * 70) * Math.max(0, v.z); // a dent or two
  });
  R.add(kettle.translate(kx, -0.06, kz), M.metal, 'kettle', { light: (x, y) => -0.11 * (1 - sstep(0.445, 0.475, y)) + 0.03 });
  R.add(tubeThrough([[kx, 0.47, kz - 0.062], [kx, 0.494, kz - 0.1], [kx, 0.51, kz - 0.125]], 0.012, 4, 6), M.metal, 'kettle', { light: -0.02 });
  R.add(ell(0.016, 0.014, 0.016, kx, 0.536, kz, 0, 0, 0, 6, 4), M.metal, 'kettle', BRASS);
  R.add(tubeThrough([[kx, 0.505, kz + 0.066], [kx, 0.6, kz + 0.04], [kx, ky, kz], [kx, 0.6, kz - 0.04], [kx, 0.505, kz - 0.066]], 0.006, 3, 14), M.metal, 'kettle', { light: -0.08 });
  const [mx, my, mz] = MUG;
  const m0 = my - 0.14, m1 = my - 0.07;
  R.add(cylinder([mx, m0, mz], [mx, m1, mz], 0.04, 0.043, 10), M.metal, 'mug', { light: (x, y) => 0.08 * sstep(m1 - 0.02, m1, y) + 0.02 });
  R.add(ring(0.024, 0.008, mx - 0.04, (m0 + m1) / 2, mz, 0, 0, 8, 3), M.metal, 'mug', { light: 0.02 });
  R.add(cylinder([mx, m1, mz], [mx, my, mz], 0.005, 0.005, 3), M.gear, 'mug', { light: -0.05 });

  // ---- the staff: a straight pole with a shepherd's crook at the top, and the brass lantern on its hook ----
  const sx = STAFF.x, sz = STAFF.z;
  const staffPts = [
    [sx, FOOT_Y, sz], [sx, FOOT_Y + 0.55, sz + 0.004], [sx, FOOT_Y + 1.1, sz - 0.004], [sx, TOP_Y - 0.17, sz],
    [sx, TOP_Y - 0.07, sz + 0.012], [sx, TOP_Y - 0.01, sz + 0.05], [sx, TOP_Y, sz + 0.1], [sx, TOP_Y - 0.03, sz + 0.145],
    [HOOK.x, HOOK.y + 0.02, HOOK.z + 0.012], [HOOK.x, HOOK.y, HOOK.z],
  ];
  R.add(tubeThrough(staffPts, (t) => 0.026 - 0.006 * sstep(0.85, 1, t), 5, 40), M.gear, 'staff', { ...WOOD, light: (x, y) => -0.04 + 0.07 * sstep(TOP_Y - 0.2, TOP_Y, y) - 0.06 * (1 - sstep(FOOT_Y, FOOT_Y + 0.08, y)) });
  // an iron ferrule at the foot
  R.add(cylinder([sx, FOOT_Y, sz], [sx, FOOT_Y + 0.06, sz], 0.022, 0.026, 6), M.metal, 'staff', { light: -0.12 });
  // the lantern (bone lantern, kept hanging straight down): a chain, a ring, a brass cap, warm glass, a brass base
  const lx = HOOK.x, lz = HOOK.z, w = LANTERN.w;
  R.add(cylinder([lx, HOOK.y, lz], [lx, L_TOP + 0.012, lz], 0.006, 0.006, 3), M.metal, 'lantern', { light: -0.1 });
  R.add(ring(0.016, 0.006, lx, L_TOP + 0.01, lz, 0, 0, 8, 3), M.metal, 'lantern', BRASS);
  R.add(new THREE.ConeGeometry(w * 0.68, LANTERN.cap, 4).rotateY(Math.PI / 4).translate(lx, L_TOP - LANTERN.cap / 2, lz), M.metal, 'lantern', { ...BRASS, light: 0.08 });
  R.add(cube(w * 0.82, LANTERN.glass, w * 0.82, lx, L_GLASS, lz), M.glass, 'lantern');
  for (const [ox, oz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) R.add(cube(0.016, LANTERN.glass, 0.016, lx + ox * w * 0.42, L_GLASS, lz + oz * w * 0.42), M.metal, 'lantern', BRASS);
  R.add(cube(w, LANTERN.base, w, lx, L_GLASS - LANTERN.glass / 2 - LANTERN.base / 2, lz), M.metal, 'lantern', { ...BRASS, light: -0.04 });

  // the culling sphere (bind metres): the pack's top, the staff, the raised lamp and the pack laid out behind him
  const bounds = { center: [0, 1.05, -0.15], radius: 1.75 };
  R.build(bounds);
  return { R, M, bounds };
}
