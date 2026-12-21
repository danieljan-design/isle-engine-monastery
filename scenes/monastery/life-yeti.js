import * as THREE from 'three';
import { SkinRig, Pose, ellipsoid, capsule, snapToPixels, keys, walkPose } from '../crypt/hero-kit.js';
import { Rng } from '../../engine/noise.js';
import { makeVaryingMaterial } from '../../engine/material.js';
import { ramp, rampTones } from '../../engine/palette.js';
import { RAMP, TAU, clamp, lerp, smooth, sstep, angDiff, turnTo, headingTo, lockGeometry, stamp, snowAt, movingPool, Track, inView } from './life-kit.js';
import { makeBlanket } from './life-yeti-blanket.js';

// The yeti (DESIGN.md section 4): about 2.6 m, broad and round-shouldered, long shaggy white-grey fur in clumps, a
// blue-grey face and hands, small dark eyes, a big soft nose. Shy and kind.
//
// He is a CPU-skinned rig (the Crypt's hero kit: scenes/crypt/hero-kit.js, read only) of about 300 fur locks over
// dark under-fur cores, so his outline is a ragged run of clumps, not a smooth blob; the locks carry their own tone
// (lit tips, darker roots) and the gaps between them show the deep under-fur. Two materials: fur (with its deep
// ramp) and skin (with the ink for eyes and mouth). Two draw calls plus the shadow pass.
//
// His day: asleep in the Yeti's Hollow (sitting slumped in his nest, snoring, his breath puffing), awake from dusk
// to walk his loop (the Hollow, the West Spur's tarn, the Springs where he sits in the top pool with his eyes closed,
// back up). Shy: inside about 8 m of the mountaineer he freezes, backs off behind a rock or a pine and peeks; if
// you stand still with the lamp lowered for a few seconds he comes up, sniffs, pats you on the head once and
// shuffles off. In a blizzard he walks the West Spur's south rim over the pines, with stops, a grey figure against
// the whiteout (look round 2). Every footfall stamps a 'yeti' print.

const H = 2.6; // shown height to the top of the head fur
const WALK = 0.85; // m/s, a slow heavy walk
const SHY = 8; // metres: he notices you inside this
const SOAK = 0.9; // metres his origin sits under a hot pool's surface when he sits in it (chest-deep)
const TRUST = 3.2; // seconds of you standing still, lamp down, before he comes over
// the held 'stir' pose (shot 5, look round 2): over its phase one eye opens at `open`, shuts at `shut`, and he sighs
// a breath at `sigh`
const STIR = { open: 0.14, shut: 0.72, sigh: 0.8 };

// ---- the model ----------------------------------------------------------------------------------

// Look round 1 (L1): he read as a pale heap (one light grey blob, the face lost). Now the fur's light falls off
// harder (less wrap, more sun, less sky, calmer speckle) so his shade side sits two tones under the lit side, he keeps
// some of that modelling in a cast shadow (shadowRecv: in the cave's mouth, under a roof), the face and hands are a
// clear slate blue under the fur with a dark eye pair and nose, and the fur darkens towards the hem where he meets the
// ground. FUR_LIFT and SKIN_LIFT are the materials' own lifts (the blizzard darkens from there).
const FUR_LIFT = 0.03, SKIN_LIFT = 0.04;
// the blizzard's darkening at its fullest (look round 2): the fur's and the skin's light level sinks this much. While
// the blizzard is over half in the fur is on its storm ramps (yetiFurStorm, yetiDeepStorm: the fur two tones down,
// with two darker roots under it) lifted STORM_UP (two tones of eight), so the swap itself shows nothing
const BLIZ_FUR = 0.75, BLIZ_SKIN = 0.3, STORM_UP = 0.25;
const FUR_RAMPS = {
  calm: [RAMP('yetiFur'), RAMP('yetiDeep')],
  storm: [RAMP('yetiFurStorm'), RAMP('yetiDeepStorm')],
};
function setFurRamps(m, pair) {
  const u = m.uniforms;
  u.uRamp.value = ramp(pair[0]);
  u.uTones.value = rampTones(pair[0]);
  u.uRamp2.value = ramp(pair[1]);
  u.uTones2.value = rampTones(pair[1]);
}
function materials() {
  return {
    fur: makeVaryingMaterial({ ramp: RAMP('yetiFur'), ramp2: RAMP('yetiDeep'), grain: 0.18, mottle: 0, speckle: 0.38, sunK: 0.62, skyK: 0.2, wrap: 0.1, ditherW: 0.18, outline: 0.8, shadowRecv: 0.6, snow: 0, wet: 0.3, lift: FUR_LIFT, lampK: 1.05 }),
    skin: makeVaryingMaterial({ ramp: RAMP('yetiSkin'), ramp2: RAMP('ink'), grain: 0.08, speckle: 0.15, sunK: 0.5, skyK: 0.24, wrap: 0.3, ditherW: 0.12, outline: 0.85, shadowRecv: 0.6, snow: 0, wet: 0.3, lift: SKIN_LIFT, lampK: 1.05 }),
  };
}

/**
 * the fur's own modelling in bind space (feet at y 0, facing +z): lighter over the shoulders and the crown, darker
 * down to the hem (where he sits on the ground: a contact band), in the pits between the arms and the body, on the
 * arms' inner sides and on every downward face, so the heap reads as a round figure even where the light is flat
 */
function furForm(x, y, z, nx, ny, nz) {
  const ax = Math.abs(x);
  let f = 0.05 * sstep(1.7, 2.35, y) - 0.1 * sstep(1.05, 0.55, y);
  // under the arms: the torso's sides between the shoulder and the hip
  f -= 0.06 * sstep(0.36, 0.52, ax) * sstep(0.95, 1.2, y) * sstep(2.0, 1.75, y) * (ax < 0.66 ? 1 : 0);
  // the arms' inner faces (their normal points back at the body)
  if (ax > 0.55 && y > 0.7 && y < 2.1 && nx * Math.sign(x) < -0.2) f -= 0.06;
  // downward faces (lock undersides, under the chin and the belly)
  f -= 0.06 * clamp(-ny * 1.6 - 0.2);
  // his back is a touch darker (it faces away from the camera's key light most of the time)
  f -= 0.025 * clamp(-z * 2);
  return f;
}

// the torso's surface: a pear (round belly, narrower round shoulders hunched forward)
const TORSO = { y: 1.5, rx: 0.6, ry: 0.76, rz: 0.52 };
function torsoWarp(v) {
  const y = v.y;
  const belly = sstep(1.8, 1.0, y); // wide low
  const top = sstep(1.7, 2.22, y); // narrow round shoulders
  const k = 1 + 0.07 * belly - 0.14 * top;
  v.x *= k;
  v.z *= k * (1 + 0.06 * belly);
  v.z += 0.1 * top + 0.05 * belly; // hunched shoulders, the belly forward
}
/** a point on the torso surface at height y and angle a (0 = +z front, +pi/2 = +x left) and its normal */
function torsoAt(y, a, out, nout) {
  const u = clamp((y - TORSO.y) / TORSO.ry, -0.999, 0.999);
  const r = Math.sqrt(1 - u * u);
  out.set(Math.sin(a) * r * TORSO.rx, y, Math.cos(a) * r * TORSO.rz);
  torsoWarp(out);
  // normal by finite differences of the warped surface
  const e = 0.01;
  const p1 = new THREE.Vector3(), p2 = new THREE.Vector3();
  const u2 = clamp((y + e - TORSO.y) / TORSO.ry, -0.999, 0.999), r2 = Math.sqrt(1 - u2 * u2);
  p1.set(Math.sin(a) * r2 * TORSO.rx, y + e, Math.cos(a) * r2 * TORSO.rz);
  torsoWarp(p1);
  p2.set(Math.sin(a + e) * r * TORSO.rx, y, Math.cos(a + e) * r * TORSO.rz);
  torsoWarp(p2);
  p1.sub(out);
  p2.sub(out);
  nout.crossVectors(p2, p1).normalize();
  if (nout.dot(new THREE.Vector3(out.x, 0, out.z)) < 0) nout.negate();
  return out;
}

const _ax = new THREE.Vector3(), _ay = new THREE.Vector3(), _az = new THREE.Vector3();
const _m4 = new THREE.Matrix4();
/**
 * a fur lock hanging from `root` (bind space) on a surface with normal n: length len, width w, thickness t; it
 * points down along the surface and a little out (droop 0..1: 0 straight down the surface, 1 straight out)
 */
function lockAt(root, n, len, w, t, droop, twist = 0, down = null) {
  // the lock's long axis (root to tip): gravity along the surface, tipped out by the droop
  const g = down || new THREE.Vector3(0, -1, 0);
  _ay.copy(g).addScaledVector(n, -g.dot(n));
  if (_ay.lengthSq() < 1e-4) _ay.set(0, 0, 1).addScaledVector(n, -n.z);
  _ay.normalize().multiplyScalar(1 - droop).addScaledVector(n, droop).normalize();
  // the lock's local +y is root-ward
  const yAxis = _ay.clone().negate();
  _az.copy(n).addScaledVector(yAxis, -n.dot(yAxis)).normalize();
  _ax.crossVectors(yAxis, _az).normalize();
  if (twist) _ax.applyAxisAngle(yAxis, twist), _az.crossVectors(_ax, yAxis).normalize();
  const g0 = lockGeometry(5);
  g0.scale(w, len / 2, t);
  _m4.makeBasis(_ax, yAxis, _az);
  g0.applyMatrix4(_m4);
  // centre: half a length down from the root, a touch out from the surface
  const c = root.clone().addScaledVector(_ay, len * 0.5).addScaledVector(n, t * 0.55);
  g0.translate(c.x, c.y, c.z);
  return { g: g0, c, axis: _ay.clone(), len };
}

function buildModel(M, seed = 7) {
  const rng = new Rng(seed);
  const R = new SkinRig('yeti');
  // bones (bind pose: feet at y 0, facing +z, his left hand on +x)
  R.bone('hips', null, 0, 0.9, 0);
  R.bone('chest', 'hips', 0, 1.42, 0);
  R.bone('head', 'chest', 0, 2.12, 0.1);
  for (const [s, k] of [['L', 1], ['R', -1]]) {
    R.bone('arm' + s, 'chest', k * 0.6, 2.0, 0.06);
    R.bone('fore' + s, 'arm' + s, k * 0.74, 1.42, 0.1);
    R.bone('hand' + s, 'fore' + s, k * 0.78, 0.9, 0.14);
  }
  for (const [s, k] of [['L', 1], ['R', -1]]) {
    R.bone('thigh' + s, 'hips', k * 0.28, 0.88, 0.0);
    R.bone('shin' + s, 'thigh' + s, k * 0.29, 0.5, 0.03);
    R.bone('foot' + s, 'shin' + s, k * 0.29, 0.13, 0.04);
  }
  const P = new THREE.Vector3(), N = new THREE.Vector3();
  const addLock = (bone, L, o = {}) => {
    const jitter = rng.float(-0.045, 0.045) + (o.light || 0);
    const c = L.c, ax = L.axis, len = L.len;
    R.add(L.g, M.fur, bone, {
      bone2: o.bone2,
      weight: o.weight,
      // lit tips, darker roots (the gaps between clumps read as the deep under-fur); each lock its own tone, over the
      // body's own form (furForm)
      light: (x, y, z, nx, ny, nz) => {
        const along = ((x - c.x) * ax.x + (y - c.y) * ax.y + (z - c.z) * ax.z) / (len * 0.5); // -1 root .. 1 tip
        return jitter + 0.06 * along + furForm(x, y, z, nx, ny, nz);
      },
      blend: (x, y, z) => {
        const along = ((x - c.x) * ax.x + (y - c.y) * ax.y + (z - c.z) * ax.z) / (len * 0.5);
        return along < -0.72 ? 0.5 : 0;
      },
    });
  };
  const torsoW = (x, y) => sstep(1.15, 1.7, y); // share of 'chest' (the rest 'hips')

  // ---- torso: a dark under-fur core and rows of locks shingled down it
  const core = ellipsoid(TORSO.rx * 0.96, TORSO.ry * 0.97, TORSO.rz * 0.96, 0, TORSO.y, 0, 16, 12);
  {
    const p = core.attributes.position, v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      torsoWarp(v);
      p.setXYZ(i, v.x, v.y, v.z);
    }
    core.computeVertexNormals();
  }
  R.add(core, M.fur, 'chest', { bone2: 'hips', weight: torsoW, blend: 1, light: (x, y, z, nx, ny, nz) => -0.02 + furForm(x, y, z, nx, ny, nz) });
  // rows from the shoulders down to a shaggy hem over the hips
  let row = 0;
  for (let y = 2.16; y >= 0.8; y -= 0.24, row++) {
    const u = clamp((y - TORSO.y) / TORSO.ry, -0.98, 0.98);
    const circ = TAU * Math.sqrt(1 - u * u) * (TORSO.rx + TORSO.rz) * 0.5;
    const n = Math.max(7, Math.round(circ / 0.3));
    const off = (row % 2) * 0.5 + rng.float(-0.15, 0.15);
    for (let i = 0; i < n; i++) {
      const a = ((i + off) / n) * TAU + rng.float(-0.06, 0.06);
      // skip where the arms hang (under the shoulders the arms' own fur covers it)
      const side = Math.abs(Math.sin(a));
      if (y > 1.95 && Math.cos(a) > 0.7) continue; // the chin and the face stay clear
      torsoAt(y + rng.float(-0.03, 0.03), a, P, N);
      const hem = sstep(1.08, 0.8, y);
      const len = rng.float(0.52, 0.62) + 0.12 * hem + (side > 0.9 && y > 1.6 ? -0.06 : 0);
      const w = rng.float(0.22, 0.27) * (1 + 0.12 * hem);
      const droop = 0.05 + 0.08 * sstep(1.5, 2.15, y) + rng.float(-0.03, 0.04);
      const L = lockAt(P, N, len, w, 0.12, droop, rng.float(-0.4, 0.4));
      addLock('chest', L, { bone2: 'hips', weight: torsoW, light: 0.03 * sstep(1.3, 2.15, y) - 0.03 * hem });
    }
  }
  // a ruff over the shoulders and round the back of the neck (the head sits sunk in it)
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * TAU + rng.float(-0.08, 0.08);
    if (Math.cos(a) > 0.55) continue; // not over the face
    torsoAt(2.2, a, P, N);
    P.y += 0.04;
    const L = lockAt(P, N.clone().lerp(new THREE.Vector3(0, 1, 0), 0.35).normalize(), rng.float(0.34, 0.44), rng.float(0.15, 0.19), 0.08, 0.3, rng.float(-0.3, 0.3));
    addLock('chest', L, { light: 0.05 });
  }

  // ---- head: a round dome sunk into the shoulders, a peak of fur on top, the blue-grey face in front
  const HC = { x: 0, y: 2.36, z: 0.2, r: 0.36 };
  R.add(ellipsoid(0.36, 0.36, 0.35, HC.x, HC.y, HC.z, 14, 10), M.fur, 'head', { blend: 1, light: 0 });
  // face plate: lit across the brow and cheeks, deep sockets round the eyes under the brow (so the eye pair reads as
  // two dark spots at play zoom, open or shut), darker towards the chin
  const FACE = { y: HC.y - 0.06, z: HC.z + 0.25 };
  const EYE = { x: 0.13, y: HC.y + 0.025 };
  R.add(ellipsoid(0.3, 0.29, 0.15, 0, FACE.y, FACE.z, 14, 10), M.skin, 'head', {
    light: (x, y) => {
      const sock = Math.exp(-((Math.abs(x) - EYE.x) ** 2) / 0.003 - ((y - EYE.y - 0.01) ** 2) / 0.0025);
      return 0.08 + 0.1 * sstep(FACE.y - 0.12, FACE.y + 0.15, y) - 0.14 * sock;
    },
  });
  // muzzle (the lower face pushed forward, a light blue round the nose, so the nose and the eyes sit on light ground at
  // play zoom) and the big soft nose: a dark slate pad with a lit top, a step lighter than the eyes so the eye pair
  // stays the darkest thing on him
  R.add(ellipsoid(0.18, 0.12, 0.12, 0, HC.y - 0.19, HC.z + 0.33, 12, 8), M.skin, 'head', { light: 0.16 });
  R.add(ellipsoid(0.11, 0.075, 0.09, 0, HC.y - 0.125, HC.z + 0.42, 12, 8), M.skin, 'head', { light: (x, y) => -0.3 + 0.18 * sstep(HC.y - 0.11, HC.y - 0.06, y) });
  // eyes: dark and a size that reads at ppu 13 (about one art pixel each, two apart), open or shut (each side on its
  // own, so he can open one); shut, a dark crescent in the socket
  for (const [s, k] of [['L', 1], ['R', -1]]) {
    R.add(ellipsoid(0.052, 0.062, 0.028, k * EYE.x, EYE.y, HC.z + 0.385, 8, 6), M.skin, 'head', { blend: 1, light: -0.1, tag: 'eye' + s });
    R.add(ellipsoid(0.062, 0.024, 0.026, k * EYE.x, EYE.y - 0.016, HC.z + 0.383, 8, 4), M.skin, 'head', { blend: 1, light: -0.05, tag: 'shut' + s });
  }
  // mouth: a small line, or open (a yawn, a huff)
  R.add(ellipsoid(0.075, 0.016, 0.02, 0, HC.y - 0.235, HC.z + 0.44, 8, 4), M.skin, 'head', { blend: 1, light: 0.05, tag: 'mouth' });
  R.add(ellipsoid(0.07, 0.05, 0.035, 0, HC.y - 0.25, HC.z + 0.43, 8, 6), M.skin, 'head', { blend: 1, tag: 'yawn' });
  // fur over the dome, longest at the peak and the back, framing the face (a heavy brow over the eyes)
  {
    const hd = new THREE.Vector3();
    const tip = (a, b) => hd.set(Math.sin(a) * Math.cos(b), Math.sin(b), Math.cos(a) * Math.cos(b));
    // the peak: a few long locks swept back from the crown
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU + 0.3;
      tip(a, 1.15);
      P.set(HC.x + hd.x * 0.3, HC.y + hd.y * 0.33, HC.z + hd.z * 0.3);
      N.copy(hd);
      const L = lockAt(P, N, rng.float(0.3, 0.38), 0.14, 0.08, 0.35, 0, new THREE.Vector3(0, -0.2, -1).normalize());
      addLock('head', L, { light: 0.08 });
    }
    // a crown tuft standing up
    P.set(0, HC.y + 0.34, HC.z - 0.02);
    addLock('head', lockAt(P, new THREE.Vector3(0, 0.4, -1).normalize(), 0.3, 0.12, 0.08, 0.1, 0, new THREE.Vector3(0, 1, 0.2).normalize()), { light: 0.1 });
    // rings round the dome
    for (const [b, n, len] of [[0.75, 9, 0.34], [0.38, 12, 0.36], [0.02, 14, 0.34]]) {
      for (let i = 0; i < n; i++) {
        const a = ((i + (b > 0.5 ? 0.5 : 0)) / n) * TAU + rng.float(-0.08, 0.08);
        // keep the face clear (front, below the brow)
        const front = Math.cos(a);
        if (b < 0.5 && front > 0.62) continue;
        tip(a, b + rng.float(-0.06, 0.06));
        P.set(HC.x + hd.x * 0.34, HC.y + hd.y * 0.33, HC.z + hd.z * 0.32);
        N.copy(hd);
        const L = lockAt(P, N, len * rng.float(0.9, 1.15), rng.float(0.16, 0.2), 0.09, 0.1 + (b > 0.5 ? 0.15 : 0), rng.float(-0.3, 0.3));
        addLock('head', L, { light: 0.06 });
      }
    }
    // the brow: short locks over the eyes, hanging just past them
    for (let i = 0; i < 5; i++) {
      const x = (i - 2) * 0.1;
      P.set(x, HC.y + 0.17 - Math.abs(x) * 0.2, HC.z + 0.28 - Math.abs(x) * 0.25);
      N.set(x * 1.2, 0.35, 1).normalize();
      const L = lockAt(P, N, 0.15, 0.09, 0.06, 0.4, 0, new THREE.Vector3(0, -1, 0.5).normalize());
      addLock('head', L, { light: 0.1 });
    }
    // cheek fur and a short beard round the muzzle
    for (const k of [1, -1]) {
      for (let j = 0; j < 3; j++) {
        P.set(k * (0.25 + j * 0.03), HC.y - 0.06 - j * 0.1, HC.z + 0.22 - j * 0.04);
        N.set(k, 0, 0.6).normalize();
        addLock('head', lockAt(P, N, 0.24, 0.1, 0.065, 0.3), { light: 0.06 });
      }
    }
    for (let i = 0; i < 4; i++) {
      const x = (i - 1.5) * 0.09;
      P.set(x, HC.y - 0.27, HC.z + 0.34 - Math.abs(x) * 0.3);
      N.set(x * 2, -0.2, 1).normalize();
      addLock('head', lockAt(P, N, 0.2, 0.08, 0.06, 0.2), { light: 0.04 });
    }
  }

  // ---- arms: thick fur cores with locks hanging from them, blue-grey hands
  for (const [s, k] of [['L', 1], ['R', -1]]) {
    const sh = [k * 0.6, 2.0, 0.06], el = [k * 0.74, 1.42, 0.1], wr = [k * 0.78, 0.9, 0.14];
    R.add(capsule(sh, el, 0.18, 9, 2), M.fur, 'arm' + s, { blend: 1 });
    R.add(capsule(el, wr, 0.16, 9, 2), M.fur, 'fore' + s, { blend: 1 });
    // a shoulder cap of fur
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * TAU;
      P.set(sh[0] + Math.sin(a) * 0.16 + k * 0.05, sh[1] + 0.12, sh[2] + Math.cos(a) * 0.16);
      N.set(Math.sin(a) + k * 0.6, 0.8, Math.cos(a)).normalize();
      addLock('arm' + s, lockAt(P, N, rng.float(0.4, 0.48), 0.2, 0.1, 0.1, rng.float(-0.3, 0.3)), { light: 0.04 });
    }
    for (const [bone, a0, a1, r, n0] of [['arm' + s, sh, el, 0.18, 3], ['fore' + s, el, wr, 0.16, 3]]) {
      const A = new THREE.Vector3(...a0), B = new THREE.Vector3(...a1);
      const dir = B.clone().sub(A).normalize();
      for (let j = 0; j < n0; j++) {
        const t = (j + 0.4) / n0;
        const c = A.clone().lerp(B, t);
        const n = 7;
        for (let i = 0; i < n; i++) {
          const a = ((i + j * 0.5) / n) * TAU + rng.float(-0.1, 0.1);
          N.set(Math.sin(a), 0, Math.cos(a));
          N.addScaledVector(dir, -N.dot(dir)).normalize();
          P.copy(c).addScaledVector(N, r * 0.95);
          // shaggier on the outside and the back of the arm
          const outer = clamp(N.x * k * 0.7 - N.z * 0.5 + 0.4);
          const L = lockAt(P, N, rng.float(0.3, 0.38) + 0.1 * outer, rng.float(0.15, 0.18), 0.09, 0.08 + 0.1 * outer, rng.float(-0.3, 0.3), dir);
          addLock(bone, L, { light: 0.02 });
        }
      }
    }
    // the hand: a broad blue-grey mitt with three fat fingers and a thumb, a cuff of fur at the wrist
    const hx = k * 0.79, hy = 0.76, hz = 0.15;
    R.add(ellipsoid(0.12, 0.15, 0.09, hx, hy, hz, 10, 8), M.skin, 'hand' + s, { light: 0.0 });
    for (let f = 0; f < 3; f++) {
      R.add(ellipsoid(0.042, 0.07, 0.05, hx + k * (f - 1) * -0.0 + (f - 1) * 0.075, hy - 0.14, hz + 0.03 - Math.abs(f - 1) * 0.01, 8, 6), M.skin, 'hand' + s, { light: -0.02 });
    }
    R.add(ellipsoid(0.04, 0.07, 0.045, hx - k * 0.1, hy - 0.04, hz + 0.07, 8, 6), M.skin, 'hand' + s, { light: 0.02 });
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU;
      P.set(wr[0] + Math.sin(a) * 0.15, wr[1] + 0.04, wr[2] + Math.cos(a) * 0.15);
      N.set(Math.sin(a), 0, Math.cos(a));
      addLock('fore' + s, lockAt(P, N, 0.2, 0.1, 0.06, 0.25), { light: 0.05 });
    }
  }

  // ---- legs: short thick columns of fur over big blue-grey feet
  for (const [s, k] of [['L', 1], ['R', -1]]) {
    const hp = [k * 0.28, 0.92, 0.0], kn = [k * 0.29, 0.5, 0.03], an = [k * 0.29, 0.15, 0.04];
    R.add(capsule(hp, kn, 0.23, 9, 2), M.fur, 'thigh' + s, { blend: 1 });
    R.add(capsule(kn, an, 0.2, 9, 2), M.fur, 'shin' + s, { blend: 1 });
    for (const [bone, a0, a1, r, rows] of [['thigh' + s, hp, kn, 0.23, 2], ['shin' + s, kn, an, 0.2, 2]]) {
      const A = new THREE.Vector3(...a0), B = new THREE.Vector3(...a1);
      for (let j = 0; j < rows; j++) {
        const c = A.clone().lerp(B, (j + 0.3) / rows);
        const n = 9;
        for (let i = 0; i < n; i++) {
          const a = ((i + j * 0.5) / n) * TAU + rng.float(-0.1, 0.1);
          N.set(Math.sin(a), 0, Math.cos(a));
          P.copy(c).addScaledVector(N, r * 0.95);
          const L = lockAt(P, N, rng.float(0.3, 0.36) + (bone.startsWith('shin') ? 0.04 : 0), rng.float(0.16, 0.2), 0.09, 0.08, rng.float(-0.3, 0.3));
          addLock(bone, L, { light: -0.01 });
        }
      }
    }
    // the foot: a big flat blue-grey sole and toes in front, fur over its top
    const fx = k * 0.29;
    R.add(ellipsoid(0.17, 0.085, 0.27, fx, 0.075, 0.11, 12, 8), M.skin, 'foot' + s, { light: (x, y) => -0.06 + 0.06 * sstep(0.06, 0.15, y) });
    for (let t = 0; t < 4; t++) {
      R.add(ellipsoid(0.045, 0.04, 0.05, fx + (t - 1.5) * 0.075 * k * -1, 0.05, 0.36 - Math.abs(t - 1.5) * 0.025, 8, 5), M.skin, 'foot' + s, { light: -0.04 });
    }
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU;
      P.set(fx + Math.sin(a) * 0.17, 0.24, 0.05 + Math.cos(a) * 0.17);
      N.set(Math.sin(a), 0.1, Math.cos(a)).normalize();
      addLock('foot' + s, lockAt(P, N, 0.2, 0.12, 0.065, 0.2), { light: 0.0 });
    }
  }

  R.build({ center: [0, 1.35, 0.1], radius: 1.9 });
  return R;
}

// ---- poses --------------------------------------------------------------------------------------

// action defs: dur, in, out (envelope), freeze (stand still), pose(P, B, a, st)
const ACTS = {
  freeze: { dur: 1.5, in: 0.12, out: 0.4 },
  sniff: { dur: 2.0, in: 0.35, out: 0.35 },
  pat: { dur: 2.3, in: 0.3, out: 0.45 },
  stretch: { dur: 3.6, in: 0.8, out: 0.9 },
  yawn: { dur: 2.4, in: 0.5, out: 0.6 },
  rub: { dur: 1.8, in: 0.4, out: 0.4 },
  huff: { dur: 0.9, in: 0.15, out: 0.4 },
  poke: { dur: 2.6, in: 0.6, out: 0.6 },
  wave: { dur: 2.2, in: 0.4, out: 0.5 },
  look: { dur: 2.8, in: 0.6, out: 0.7 },
  // look round 3, enrichment 3: dragging the blanket over his head asleep (his left hand down to it in the nest, both
  // up over the crown, then back down to his chest holding its edge), and eating a turnip sat down (four bites)
  cover: { dur: 2.6, in: 0.3, out: 0.7 },
  munch: { dur: 8.4, in: 0.6, out: 0.8 },
};
// the grumble's beats (seconds from the bell): one eye open, the huff (and the snow off the brow), the blanket pulled
const GRUMBLE = { eye: 0.35, huff: 1.45, shut: 2.0, cover: 2.15, done: 5.0 };
const COVERED = 70; // seconds under the blanket after the last disturbance, then it slips off
const BITES = [1.5, 3.2, 4.9, 6.6]; // seconds into the munch
const PULL = { from: 0.7, to: 1.9 }; // the cover act's seconds over which the blanket travels

function envelope(a, d) {
  return sstep(0, d.in, a.t) * (1 - sstep(a.dur - d.out, a.dur, a.t));
}

export function buildYeti(K, places) {
  const { ctx, world, rig, cond, puffs, player } = K;
  const M = materials();
  const R = buildModel(M, 77);
  K.scene.add(R.group);
  const B = R.index;
  const pose = new Pose(R.bones.length);
  const pool = movingPool(ctx, 0.95, 0.8, { lean: 0.18, solid: 0.55, depth: 1.05 });
  const snapped = new THREE.Vector3();
  const rng = new Rng(9091);
  const tmp = new THREE.Vector3();
  const _o = {};

  const P0 = places.hollow;
  // the loop he walks from dusk: the Hollow, the tarn, the Springs, back up (closed)
  const loop = new Track(places.yetiLoop, true);
  const stops = places.yetiStops; // [{ s (arc length on the loop), kind: 'tarn' | 'soak' | 'home', dur }]
  const ridge = places.ridge && places.ridge.length > 1 ? new Track(places.ridge, false) : null;
  const ridgeWay = places.ridgeWay && places.ridgeWay.length > 1 ? new Track(places.ridgeWay, false) : null;
  // where his blizzard way leaves the loop (look round 2): the loop passes it twice (out and home), so both arc lengths
  const join = places.ridgeJoin && ridgeWay ? places.ridgeJoin : null;
  const joinS = [];
  if (join) {
    loop.pts.forEach((p, i) => {
      if (i < loop.pts.length - 1 && Math.hypot(p.x - join.x, p.z - join.z) < 0.35) joinS.push(loop.cum[i]);
    });
    if (!joinS.length) joinS.push(loop.nearest(join.x, join.z));
  }
  // the way the rim looks out (towards the yaks' huddle, else the pasture): where he turns at a stop
  const outTo = places.huddle || places.pasture || null;

  const st = {
    // where he is and how he moves
    x: P0.nest.x, z: P0.nest.z, y: 0, h: P0.ry ?? 0.8, speed: 0, turn: 0,
    phase: 0, phaseAcc: 0, moveK: 0, runK: 0, time: 0,
    // the posture mix and what he is doing
    w: { stand: 0, sit: 0, sleep: 1, crouch: 0 },
    posture: 'sleep',
    state: 'sleep', t: 0,
    act: null,
    look: { yaw: 0, pitch: 0 }, lookGoal: { yaw: 0, pitch: 0 },
    peek: 0, peekSide: 1, peekGoal: 0,
    eyeOpenL: 0, eyeOpenR: 0, blinkT: 3, blink: 0,
    stir: 0, stirGoal: 0, stirred: false, // asleep: how far he has lifted his head to look with one eye
    soakY: 0, // how far he sits down into a pool
    breathT: 2, snoreT: 0,
    // the route
    s: 0, stop: -1, stopT: 0,
    // the shy dance
    trust: 0, friendT: 0, hide: null, home: false,
    // scripted moves (the finale, shots)
    goal: null, // { x, z, then: 'stand' | 'sit', sit: { x, y, z, ry } }
    forcedAwakeT: 0,
    held: null, // pose() for shots: { name, phase }
    // the blizzard's rim walk: where he is on it, which way, the next stop and the one he is at; his way up (rw)
    ridgeS: 0, ridgeDir: 1, ridgeNext: 0, ridgeStopT: 0, ridgeStopDur: 0, ridgeFace: 0, ridgeLook: 0, rw: null,
    // look round 3, enrichment 3: woken by his bell (a grumble, then the blanket over his head: covered, coverK its
    // weight in the pose, coverT how long), a turnip he has found on his walk (turnip: { t, leave, phase, pt }), and
    // a turnip eaten tonight (friendNight: he won't hide from you till he sleeps)
    grumble: null, covered: false, coverK: 0, coverT: 0, grumbleCool: 0,
    turnip: null, friendNight: false, offerT: 0,
  };
  st.y = world.standHeight(st.x, st.z);
  const blanket = makeBlanket(K, R, B, P0);
  const turnips = () => K.turnips || null;

  // his bell (the Hollow's, the fifth: bells.js 'bell' { key: 'bellHollow' }) rung while he sleeps beside it
  world.on?.((type, d) => {
    if (type !== 'bell' || !d) return;
    if (d.key !== 'bellHollow' && d.i !== 4) return;
    if (Math.hypot((d.x ?? P0.nest.x) - st.x, (d.z ?? P0.nest.z) - st.z) > 9) return;
    disturb(d.x ?? P0.mouth.x, d.z ?? P0.mouth.z);
  });
  /** something wakes him a little (his bell, a lamp held up over him): a grumble, the blanket over his head */
  function disturb(x, z) {
    if (st.held || st.state !== 'sleep' || st.w.sleep < 0.6) return false;
    if (st.grumble) return false;
    st.grumble = { t: 0, x, z, muffled: st.covered };
    return true;
  }

  // ---- helpers
  const groundY = (x, z) => world.standHeight(x, z);
  const play = (name, data = {}) => {
    const d = ACTS[name];
    if (!d) return;
    st.act = { name, t: 0, dur: data.dur || d.dur, d, data };
  };
  const setState = (s) => {
    if (st.state !== s) {
      if (s === 'walk' && st.state !== 'wake') st.resync = true;
      st.state = s;
      st.t = 0;
    }
  };
  const posture = (p) => (st.posture = p);
  const footY = (x, z) => groundY(x, z);

  // the pools at the Springs: if (x, z) is in one, the depth he can sit down by
  const poolAt = (x, z) => {
    for (const p of places.pools || []) if (Math.hypot(x - p.x, z - p.z) < p.r * 0.9) return p;
    return null;
  };
  // a pool's water surface there (the water module's own level when it gives one, else the plan's)
  const poolLevel = (p, x, z) => {
    const lv = K.modules.water?.levelAt?.(x, z);
    return typeof lv === 'number' ? lv : p.y;
  };

  /** a long sighing breath from his nose, asleep (after a look with one eye) */
  function sigh() {
    if (!inView(rig, st.x, st.z)) return;
    headPoint(tmp, 0, 2.17, 0.62);
    const f = st.h + st.look.yaw;
    puffs.sigh(tmp.x, tmp.y, tmp.z, Math.sin(f) * 0.38, Math.cos(f) * 0.38, rig.ppu, [cond.windX * cond.windK, cond.windZ * cond.windK]);
  }

  function stepFoot(side) {
    // a footfall: a 'yeti' print under the foot, snow puffs
    const f = side > 0 ? 1 : -1;
    const c = Math.cos(st.h), s = Math.sin(st.h);
    const lx = f * 0.31, lz = 0.12;
    const x = st.x + lx * c + lz * s, z = st.z - lx * s + lz * c;
    stamp(K, x, z, st.h, 'yeti', f);
    if (snowAt(K, x, z) && !poolAt(x, z)) puffs.snow(x, groundY(x, z), z, 3, 0.18, 0.8);
    world.emit('step', { kind: 'yeti', x, z, side: f, surface: world.surfaceAt?.(x, z), source: 'life' });
  }

  /** walk towards (tx, tz) at speed v: turn first, then go; returns the distance left */
  function walkTo(tx, tz, v, dt, free = false) {
    const dx = tx - st.x, dz = tz - st.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.05) {
      st.speed = 0;
      return d;
    }
    const want = headingTo(dx, dz);
    const h0 = st.h;
    st.h = turnTo(st.h, want, dt * 1.9);
    st.turn = angDiff(h0, st.h) / Math.max(dt, 1e-4);
    const face = Math.cos(angDiff(st.h, want));
    const sp = v * clamp(face * 1.6 - 0.4) * clamp(d / 0.8, 0.25, 1);
    const nx = st.x + Math.sin(st.h) * sp * dt, nz = st.z + Math.cos(st.h) * sp * dt;
    // the yeti keeps to his own ground (no colliders on his loop); he stays off the cliffs by the plan's walkable
    // on his own paths he goes where they go (banks, steps, the bridge); off them the plan's walkable ground holds him
    if (free || st.stuckT > 1.2 || !world.walkable || world.walkable(nx, nz) || poolAt(nx, nz) || !world.walkable(st.x, st.z)) {
      st.stuckT = 0;
      st.speed = Math.hypot(nx - st.x, nz - st.z) / Math.max(dt, 1e-4);
      st.x = nx;
      st.z = nz;
    } else {
      st.speed = 0;
      st.stuckT = (st.stuckT || 0) + dt;
    }
    return d;
  }

  /**
   * walk along his loop one way (dir 1 forward, -1 back) at speed v: his place on the loop follows where he
   * stands, projected a little way on (never back), so cutting a corner never leaves him chasing a point under his feet
   */
  const modS = (v) => ((v % loop.len) + loop.len) % loop.len;
  function followLoop(dir, v, dt) {
    const sm0 = modS(st.s);
    const ps = loop.nearest(st.x, st.z, sm0, dir > 0 ? 0.3 : 2.5, dir > 0 ? 2.5 : 0.3);
    let ds = ps - sm0;
    if (ds < -loop.len / 2) ds += loop.len;
    if (ds > loop.len / 2) ds -= loop.len;
    if (ds * dir > 0 && Math.abs(ds) < 2.5) st.s += ds;
    loop.at(st.s + dir * 1.2, _o);
    if (Math.hypot(_o.x - st.x, _o.z - st.z) < 0.4) {
      st.s += dir * 0.6;
      loop.at(st.s + dir * 1.2, _o);
    }
    return walkTo(_o.x, _o.z, v, dt, true);
  }

  // ---- hiding: a rock, a pine or a wall corner between him and you
  const flora = K.modules.flora || null;
  function findHide(px, pz) {
    // a rock, a pine or a corner near him (within 9 m), 6 to 15 m from you, with it between you and him
    let best = null, bs = Infinity;
    // the flora's own spot behind its nearest big pine as seen from you (flora.coverFrom: a pine with a crown that
    // hides him), weighed like any other cover
    const fc = typeof flora?.coverFrom === 'function' ? flora.coverFrom(st.x, st.z, px, pz, 9) : null;
    if (fc && Number.isFinite(fc.x)) {
      const dp = Math.hypot(fc.x - px, fc.z - pz);
      if (dp >= 6 && dp <= 15 && (!world.walkable || world.walkable(fc.x, fc.z))) {
        // a big pine is the better hide (its crown really hides him, and he peeks round its trunk under the snow
        // caps; a rock of a hiding size only half does), so it scores well ahead of a rock a few metres nearer
        bs = Math.hypot(fc.x - st.x, fc.z - st.z) + Math.abs(dp - 10) * 0.5 - 4;
        const pn = fc.pine || {};
        best = { x: fc.x, z: fc.z, cx: pn.x ?? null, cz: pn.z ?? null, r: pn.col ?? 0.8, pine: true };
      }
    }
    for (const c of places.cover || []) {
      if (Math.hypot(c.x - st.x, c.z - st.z) > 9) continue;
      const ax = c.x - px, az = c.z - pz, al = Math.hypot(ax, az) || 1;
      const hx = c.x + (ax / al) * (c.r + 0.85), hz = c.z + (az / al) * (c.r + 0.85);
      const dp = Math.hypot(hx - px, hz - pz);
      if (dp < 6 || dp > 15) continue;
      if (world.walkable && !world.walkable(hx, hz)) continue;
      const score = Math.hypot(hx - st.x, hz - st.z) + Math.abs(dp - 10) * 0.5;
      if (score < bs) {
        bs = score;
        best = { x: hx, z: hz, cx: c.x, cz: c.z, r: c.r };
      }
    }
    if (!best) {
      // nothing to hide behind: back off a few metres along his own path, the way that takes him from you
      const a = loop.at(st.s - 4.5, {}), b = loop.at(st.s + 4.5, {});
      const da = Math.hypot(a.x - px, a.z - pz), db = Math.hypot(b.x - px, b.z - pz);
      const q = da > db ? a : b;
      best = { x: q.x, z: q.z, cx: null, cz: null, r: 0, s: da > db ? st.s - 4.5 : st.s + 4.5 };
    }
    return best;
  }

  // ---- placing him where the hour says (hour jumps, shots)
  function snap() {
    st.act = null;
    st.goal = null;
    st.trust = 0;
    st.hide = null;
    // (look round 3: a jump settles his bell and his turnips too)
    st.grumble = null;
    uncover();
    blanket.st.k = 0;
    st.coverK = 0;
    if (st.turnip?.t?.claimed) turnips()?.eaten(st.turnip.t, st.turnip.leave);
    st.turnip = null;
    if (cond.blizzard > 0.5 && ridge) {
      // up on the rim already, walking it east a little west of its middle
      onRidge(ridge.len * 0.35, 1);
      posture('stand');
      setW('stand');
    } else if (!cond.yetiAwake && st.forcedAwakeT <= 0) {
      st.x = P0.nest.x;
      st.z = P0.nest.z;
      st.h = P0.ry ?? 0.8;
      setState('sleep');
      posture('sleep');
      setW('sleep');
    } else {
      // somewhere on his night by the hour: waking at dusk, the tarn in the evening, the springs late, home by dawn
      const h = cond.hour;
      const night = h >= 17.4 ? h - 17.4 : h + 6.6; // 0 at dusk .. 13 at dawn
      if (night < 0.5) {
        st.x = P0.nest.x;
        st.z = P0.nest.z;
        st.h = P0.ry ?? 0.8;
        setState('wake');
        posture('sit');
        setW('sit');
      } else {
        const stopAt = (k) => stops.find((s) => s.kind === k);
        const tarn = stopAt('tarn'), soak = stopAt('soak');
        let s;
        if (night < 2.5) s = lerp(0, tarn ? tarn.s : loop.len * 0.3, (night - 0.5) / 2);
        else if (night < 3.2 && tarn) s = tarn.s;
        else if (night < 5.5) s = lerp(tarn ? tarn.s : loop.len * 0.3, soak ? soak.s : loop.len * 0.6, (night - 3.2) / 2.3);
        else if (night < 8 && soak) s = soak.s;
        else s = lerp(soak ? soak.s : loop.len * 0.6, loop.len, clamp((night - 8) / 5));
        st.s = s;
        loop.at(s, _o);
        st.x = _o.x;
        st.z = _o.z;
        st.h = _o.h;
        const at = stops.findIndex((q) => Math.abs(q.s - s) < 0.01);
        if (at >= 0 && stops[at].kind === 'soak') {
          beginStop(at, true);
        } else if (at >= 0 && stops[at].kind === 'tarn') {
          beginStop(at, true);
        } else {
          setState('walk');
          posture('stand');
          setW('stand');
        }
      }
    }
    st.y = groundY(st.x, st.z);
  }
  function setW(p) {
    for (const k of Object.keys(st.w)) st.w[k] = k === p ? 1 : 0;
    st.posture = p;
  }

  // ---- the blizzard's rim walk (look round 2, R2-L1)
  /** put him on the rim at s, walking dir, his next stop a little way on */
  function onRidge(s, dir) {
    st.ridgeS = clamp(s, 0.5, ridge.len - 0.5);
    st.ridgeDir = dir;
    st.ridgeStopT = 0;
    st.ridgeNext = st.ridgeS + dir * rng.float(1.5, 3);
    ridge.at(st.ridgeS, _o);
    st.x = _o.x;
    st.z = _o.z;
    st.h = dir > 0 ? _o.h : _o.h + Math.PI;
    st.rw = null;
    setState('ridge');
  }
  /** off his loop for the rim: along the loop to where his way up leaves it (the nearer of its two passes), then up */
  function beginToRidge() {
    st.rw = null;
    const ex = places.ridgeWay?.[places.ridgeWay.length - 1];
    const entry = ex ? { x: ex[0], z: ex[1] } : ridge.at(ridge.len * 0.5, {});
    // far off and out of sight: he is already up there when you look (the storm hides the climb)
    if (Math.hypot(entry.x - st.x, entry.z - st.z) > 25 && !inView(rig, st.x, st.z, 10)) {
      onRidge(ridge.nearest(entry.x, entry.z), rng.next() < 0.5 ? 1 : -1);
      return;
    }
    if (!join) {
      st.rw = { way: true };
      st.wayS = ridgeWay ? ridgeWay.nearest(st.x, st.z) : 0;
      return;
    }
    // already on the Spur near his way: straight onto it
    const ws = ridgeWay.nearest(st.x, st.z);
    ridgeWay.at(ws, _o);
    if (Math.hypot(_o.x - st.x, _o.z - st.z) < 2.5) {
      st.rw = { way: true };
      st.wayS = ws;
      return;
    }
    // along the loop: from where he is, the shorter way to either pass over the join
    st.s = loop.nearest(st.x, st.z);
    const L = loop.len;
    let best = null;
    for (const sj of joinS) {
      const f = (((sj - st.s) % L) + L) % L; // forward
      if (!best || f < Math.abs(best)) best = f;
      if (L - f < Math.abs(best)) best = -(L - f); // back
    }
    st.rw = { to: st.s + (best ?? 0) };
  }
  /** down off the rim and back onto his loop at the join: on with his night, or home to sleep by day */
  function leaveRidge() {
    const awake = cond.yetiAwake || st.forcedAwakeT > 0;
    st.rw = null;
    st.ridgeStopT = 0;
    // his place on the loop: at the join, its outward pass (home is back up the ledge, on is down to the bridge); else
    // the nearest (the storm passed while he was still on his way)
    st.s = join && joinS.length && Math.hypot(st.x - join.x, st.z - join.z) < 2 ? joinS[0] : loop.nearest(st.x, st.z);
    if (awake) {
      setState('walk');
      st.stop = -1;
    } else {
      // home: the nest is both ends of the loop; the nearer way round
      st.goal = { x: P0.nest.x, z: P0.nest.z, then: 'sleep', ry: P0.ry ?? 0.8, via: { s1: modS(st.s) > loop.len / 2 ? st.s - modS(st.s) + loop.len : st.s - modS(st.s) } };
      setState('script');
    }
  }

  function beginStop(i, instant = false) {
    const q = stops[i];
    st.stop = i;
    st.stopT = 0;
    if (q.kind === 'soak') {
      // into the top pool: sit, eyes closed
      const p = q.at || places.pools?.[0];
      if (p) {
        if (instant) {
          st.x = p.x;
          st.z = p.z;
        }
        st.goal = { x: p.x, z: p.z, then: 'soak', ry: q.ry ?? places.soakRy ?? 0.8 };
      }
      setState('soak');
    } else if (q.kind === 'tarn') {
      setState('tarn');
      if (instant) {
        posture('crouch');
        setW('crouch');
      }
    } else setState('walk');
  }

  // ---- look round 3: his bell, his blanket, his turnips
  /** after a detour (a turnip): on with his walk at the nearest place on his loop, or home by day */
  function backToWalk(awake) {
    st.s = loop.nearest(st.x, st.z, st.s, 30);
    if (awake) setState('walk');
    else {
      st.goal = { x: P0.nest.x, z: P0.nest.z, then: 'sleep', ry: P0.ry ?? 0.8 };
      setState('script');
    }
  }
  /** the grumble (one eye at the noise, a huff, the blanket over his head), then sleeping on under it */
  function grumbleStep(dt) {
    const g = st.grumble;
    if (g) {
      g.t += dt;
      st.coverT = 0;
      if (!g.muffled) {
        // one eye opens and he lifts his head towards the noise, cross; shuts it again
        const look = g.t > GRUMBLE.eye && g.t < GRUMBLE.shut;
        st.eyeOpenL = look ? 1 : 0;
        st.stirGoal = look ? 1 : 0;
        if (look) {
          st.lookGoal.yaw = clamp(angDiff(st.h, headingTo(g.x - st.x, g.z - st.z)), -1.1, 1.1) * 0.4;
          st.lookGoal.pitch = 0.05;
        }
      }
      if (!g.huffed && g.t > (g.muffled ? 0.45 : GRUMBLE.huff)) {
        g.huffed = true;
        play('huff', g.muffled ? { dur: 0.7 } : {});
        world.emit('yeti', { x: st.x, y: st.y + 1.8, z: st.z, what: 'grumble', muffled: !!g.muffled, source: 'life' });
        if (inView(rig, st.x, st.z)) {
          headPoint(tmp, 0, 2.17, 0.62);
          const f = st.h + st.look.yaw;
          puffs.breath(tmp.x, tmp.y, tmp.z, Math.sin(f) * 0.5, Math.cos(f) * 0.5, g.muffled ? 1.0 : 1.8, [cond.windX * cond.windK, cond.windZ * cond.windK]);
          if (!g.muffled) slump();
        }
      }
      if (!g.muffled && !g.covering && g.t > GRUMBLE.cover) {
        g.covering = true;
        play('cover');
      }
      if (g.t > (g.muffled ? 1.6 : GRUMBLE.done)) {
        st.grumble = null;
        st.covered = true;
      }
      return;
    }
    // under the blanket: snoring on; a minute or so after the last disturbance it slips off
    if (st.covered) {
      st.coverT += dt;
      if (st.coverT > COVERED) uncover();
    }
  }
  function uncover() {
    st.covered = false;
    st.coverT = 0;
  }
  /** a slump of snow off the cave's brow over the mouth (the huff shakes it loose) */
  const brow = (() => {
    const c = K.L?.CAVE;
    if (!c?.mouth) return null;
    const x = c.mouth.x - (c.dir?.[0] ?? 0) * 0.2, z = c.mouth.z - (c.dir?.[1] ?? 0) * 0.2;
    return { x, z, y: world.heightAt(x, z) + 3.1 };
  })();
  function slump() {
    if (!brow) return;
    puffs.snow(brow.x, brow.y, brow.z, 12, 0.55, 0.15);
    puffs.snow(brow.x, brow.y - 0.4, brow.z, 6, 0.4, 0.1);
  }

  // ---- the simulation step
  function update(dt) {
    st.time += dt;
    st.t += dt;
    if (cond.jump) snap();
    // (a turnip he had in hand when something else took him away is eaten all the same; one not reached yet waits)
    if (st.turnip && st.state !== 'turnip') {
      if (st.turnip.t.claimed) turnips()?.eaten(st.turnip.t, st.turnip.leave);
      st.turnip = null;
    }
    if (st.forcedAwakeT > 0) st.forcedAwakeT -= dt;
    if (st.friendT > 0) st.friendT -= dt;
    if (st.held) {
      const hd = st.held;
      const pl = poolAt(st.x, st.z), g0 = groundY(st.x, st.z);
      const sit = ['sit', 'soak'].includes(hd.name);
      st.soakY = pl && sit ? g0 - (poolLevel(pl, st.x, st.z) - SOAK) : 0;
      st.y = g0 - st.soakY;
      st.soaking = !!pl && sit;
      // the 'stir' still: his sighing breath as the phase passes STIR.sigh going forward (a capture does), not when
      // scrubbed back
      if (hd.name === 'stir' && hd.prev >= 0 && hd.prev < STIR.sigh && hd.phase >= STIR.sigh) sigh();
      hd.prev = hd.phase;
      return;
    }
    st.stir += (st.stirGoal - st.stir) * (1 - Math.exp(-dt * 2.2));
    if (st.act) {
      st.act.t += dt;
      if (st.act.t >= st.act.dur) st.act = null;
    }
    const near = player.has ? player.dist(st.x, st.z) : Infinity;
    const px = player.pos.x, pz = player.pos.z;
    let moving = false;
    const awake = cond.yetiAwake || st.forcedAwakeT > 0;
    st.lookGoal.yaw = 0;
    st.lookGoal.pitch = 0;
    st.stirGoal = 0;
    const lookAt = (x, z, k = 1) => {
      const yaw = angDiff(st.h, headingTo(x - st.x, z - st.z));
      st.lookGoal.yaw = clamp(yaw, -1.1, 1.1) * k;
      st.lookGoal.pitch = 0.12 * k;
    };

    // the blizzard sends him up to the ridge (unless he is scripted)
    if (!st.goal && cond.blizzard > 0.5 && ridge && !['ridge', 'freeze', 'retreat', 'hide', 'approach', 'sniff', 'pat'].includes(st.state)) {
      setState('toRidge');
      st.act = null;
    }

    switch (st.state) {
      case 'sleep': {
        posture('sleep');
        st.friendNight = false;
        // look round 3: a raised lamp held right over him is a disturbance too (now and then)
        st.grumbleCool = Math.max(0, st.grumbleCool - dt);
        if (player.has && player.raised && near < 4.2 && st.grumbleCool <= 0 && disturb(px, pz)) st.grumbleCool = 35;
        if (st.grumble || st.covered) {
          grumbleStep(dt, awake);
          if (awake && cond.blizzard < 0.5) {
            uncover();
            st.grumble = null;
            setState('wake');
            st.eyeOpenL = 0;
          }
          break;
        }
        // you come close: he stirs, lifts his lolled head a little and opens one eye, looks at you a while, shuts it
        // and lets out a sighing breath, then sleeps on (shot 5's beat; look round 2: a while before he looks again)
        if (near < SHY && st.eyeOpenL < 0.5 && st.t > (st.stirred ? 9 : 2)) {
          st.eyeOpenL = 1;
          st.t = 0;
          st.stirred = true;
          world.emit('yeti', { x: st.x, y: st.y + 2, z: st.z, what: 'stir', source: 'life' });
        }
        if (st.eyeOpenL > 0 && (near > SHY + 2 || st.t > 6)) {
          st.eyeOpenL = 0;
          st.t = 0;
          sigh();
        }
        if (near > SHY + 6) st.stirred = false;
        st.stirGoal = st.eyeOpenL > 0 ? 1 : 0;
        if (st.eyeOpenL > 0) lookAt(px, pz, 0.35);
        if (awake && cond.blizzard < 0.5) {
          setState('wake');
          st.eyeOpenL = 0;
        }
        break;
      }
      case 'wake': {
        // sit up, rub his eyes, stretch, yawn, get up
        if (st.t < 0.2) posture('sit');
        if (st.t > 1.2 && st.t < 1.3 && !st.act) play('rub');
        if (st.t > 3.4 && st.t < 3.5 && !st.act) play('yawn');
        if (st.t > 6.2) posture('stand');
        if (st.t > 7.0 && st.t < 7.1 && !st.act) play('stretch');
        if (st.t > 11) {
          st.s = 0;
          st.stop = -1;
          setState('walk');
        }
        if (!awake) setState('sleep');
        break;
      }
      case 'walk': {
        posture('stand');
        if (!awake) {
          // dawn: home along the loop, then the nest
          const left = loop.len - (st.s % loop.len);
          if (left < 1.5 || Math.hypot(st.x - P0.nest.x, st.z - P0.nest.z) < 2.5) {
            st.goal = { x: P0.nest.x, z: P0.nest.z, then: 'sleep', ry: P0.ry ?? 0.8 };
            setState('script');
            break;
          }
        }
        // look round 3: a turnip set down by his way (life-turnips.js): on his own night walk he turns off to it
        st.offerT -= dt;
        if (st.offerT <= 0 && cond.yetiAwake && turnips()) {
          st.offerT = 0.3;
          const o = turnips().offerAt(st.x, st.z);
          if (o) {
            st.turnip = { t: o.t, leave: o.leave, phase: 'go', pt: 0, bite: 0 };
            setState('turnip');
            break;
          }
        }
        // follow the loop a little ahead of where he is
        followLoop(1, WALK, dt);
        moving = true;
        // back on the loop after a detour (a hide, a goal): pick up his place near where he left it (the loop
        // doubles back on itself, so never search all of it)
        if (st.resync) {
          st.s = loop.nearest(st.x, st.z, st.s, 10);
          st.resync = false;
        }
        // reached a stop
        const sm = ((st.s % loop.len) + loop.len) % loop.len;
        for (let i = 0; i < stops.length; i++) {
          if (i === st.stop) continue;
          if (Math.abs(sm - stops[i].s) < 0.6) {
            if (stops[i].kind === 'home') {
              st.stop = i;
              if (!awake) {
                st.goal = { x: P0.nest.x, z: P0.nest.z, then: 'sleep', ry: P0.ry ?? 0.8 };
                setState('script');
              }
            } else beginStop(i);
            break;
          }
        }
        if (sm > loop.len - 0.8) st.stop = -1;
        // now and then a glance about
        if (!st.act && rng.next() < dt / 9) play('look', { yaw: rng.float(-0.9, 0.9) });
        break;
      }
      case 'tarn': {
        // at the frozen tarn: crouch at the edge, poke the ice, look across it
        st.stopT += dt;
        posture('crouch');
        const fc = stops[st.stop]?.face;
        if (fc) st.h = turnTo(st.h, headingTo(fc.x - st.x, fc.z - st.z), dt * 1.2);
        if (st.stopT > 1.5 && st.stopT < 1.6 && !st.act) play('poke');
        if (st.stopT > 6 && st.stopT < 6.1 && !st.act) play('look', { yaw: 0.8 });
        if (st.stopT > (stops[st.stop]?.dur ?? 14)) {
          posture('stand');
          setState('walk');
          st.s = stops[st.stop].s + 0.7;
        }
        break;
      }
      case 'soak': {
        // walk into the pool, sit down in it, eyes closed, a long warm soak
        const g = st.goal;
        if (g && g.then === 'soak') {
          const d = Math.hypot(g.x - st.x, g.z - st.z);
          if (d > 0.25 && st.w.sit < 0.5) {
            posture('stand');
            walkTo(g.x, g.z, WALK * 0.8, dt, true);
            moving = true;
            break;
          }
          st.h = turnTo(st.h, g.ry, dt * 0.9);
          posture('sit');
        }
        st.stopT += dt;
        if (st.stopT > (stops[st.stop]?.dur ?? 80) || (!awake && st.stopT > 10)) {
          st.goal = null;
          posture('stand');
          if (st.w.sit < 0.3) {
            setState('walk');
            st.s = stops[st.stop].s + 0.7;
          }
        }
        // you come close: he opens his eyes and watches, a little shy, but stays in the warm
        if (near < SHY) {
          st.eyeOpenL = st.eyeOpenR = 1;
          lookAt(px, pz, 0.6);
        } else st.eyeOpenL = st.eyeOpenR = 0;
        break;
      }
      case 'toRidge': {
        // off to the rim: along his loop to the ledge's foot on the Spur, across the Spur's top, onto the rim
        posture('stand');
        if (cond.blizzard < 0.4) {
          leaveRidge();
          break;
        }
        if (st.t < dt * 1.5 || !st.rw) beginToRidge();
        if (st.state !== 'toRidge') break;
        const rw = st.rw;
        if (rw && rw.to !== undefined) {
          const dS = rw.to - st.s;
          if (Math.abs(dS) > 0.8) {
            followLoop(Math.sign(dS), WALK, dt);
            moving = true;
            break;
          }
          rw.way = true;
          rw.to = undefined;
          st.wayS = 0;
        }
        if (ridgeWay && st.wayS < ridgeWay.len - 0.6) {
          st.wayS = Math.max(st.wayS, ridgeWay.nearest(st.x, st.z, st.wayS, 0.5, 2));
          ridgeWay.at(st.wayS + 1.2, _o);
          walkTo(_o.x, _o.z, WALK, dt, true);
          moving = true;
        } else {
          // onto the rim where the way meets it, then along it (the way east first)
          const s = ridge.nearest(st.x, st.z);
          ridge.at(s, _o);
          const d = walkTo(_o.x, _o.z, WALK, dt, true);
          moving = true;
          if (d < 0.6) {
            onRidge(s, rng.next() < 0.6 ? 1 : -1);
            st.x = _o.x;
            st.z = _o.z;
          }
        }
        // a walk that never gets there (blocked, a long way round): up there next time you look away
        if (st.t > 240 && !inView(rig, st.x, st.z, 10)) onRidge(ridge.len * 0.5, 1);
        break;
      }
      case 'ridge': {
        // the rim, slowly to and fro and hunched into the wind, with stops: he turns half out over the pines, looks out
        // at the yaks and along the rim, then walks on
        posture('stand');
        if (cond.blizzard < 0.4) {
          setState('fromRidge');
          break;
        }
        if (st.ridgeStopT > 0) {
          st.ridgeStopT -= dt;
          st.h = turnTo(st.h, st.ridgeFace, dt * 0.9);
          const into = st.ridgeStopDur - st.ridgeStopT;
          if (!st.act && into > 0.9 && st.ridgeLook === 0) {
            st.ridgeLook = 1;
            play('look', { yaw: clamp(outTo ? angDiff(st.h, headingTo(outTo.x - st.x, outTo.z - st.z)) : 0.6, -1, 1) * 0.8, dur: Math.min(3.4, st.ridgeStopDur - 1.2) });
          } else if (!st.act && into > 3.6 && st.ridgeLook === 1 && st.ridgeStopT > 1.6) {
            st.ridgeLook = 2;
            play('look', { yaw: -st.ridgeDir * 0.7, dur: Math.min(2.4, st.ridgeStopT - 0.4) });
          }
          if (st.ridgeStopT <= 0) st.ridgeNext = st.ridgeS + st.ridgeDir * rng.float(2.5, 4.5);
          break;
        }
        st.ridgeS += st.ridgeDir * Math.max(0.1, st.speed) * dt;
        if (st.ridgeS > ridge.len - 0.5) {
          st.ridgeDir = -1;
          st.ridgeNext = Math.min(st.ridgeNext, st.ridgeS - 1);
        }
        if (st.ridgeS < 0.5) {
          st.ridgeDir = 1;
          st.ridgeNext = Math.max(st.ridgeNext, st.ridgeS + 1);
        }
        ridge.at(st.ridgeS + st.ridgeDir * 1.0, _o);
        walkTo(_o.x, _o.z, WALK * 0.6, dt, true);
        moving = true;
        if (st.ridgeDir > 0 ? st.ridgeS >= st.ridgeNext : st.ridgeS <= st.ridgeNext) {
          // a stop: half turned from the way he walks towards the view out over the pines
          st.ridgeStopDur = st.ridgeStopT = rng.float(4.5, 7.5);
          st.ridgeLook = 0;
          const out = outTo ? headingTo(outTo.x - st.x, outTo.z - st.z) : st.h;
          st.ridgeFace = st.h + angDiff(st.h, out) * 0.55;
          st.speed = 0;
          moving = false;
        }
        break;
      }
      case 'fromRidge': {
        // the storm has passed: off the rim the way he came, to his loop at the ledge's foot
        posture('stand');
        if (cond.blizzard > 0.5) {
          setState('toRidge');
          break;
        }
        if (!ridgeWay || !join) {
          leaveRidge();
          break;
        }
        if (st.t < dt * 1.5) st.wayS = ridgeWay.len;
        st.wayS = Math.min(st.wayS, ridgeWay.nearest(st.x, st.z, st.wayS, 2, 0.5));
        ridgeWay.at(st.wayS - 1.2, _o);
        walkTo(_o.x, _o.z, WALK, dt, true);
        moving = true;
        if ((st.wayS < 1.0 && Math.hypot(st.x - join.x, st.z - join.z) < 1.0) || st.t > 60) leaveRidge();
        break;
      }
      case 'freeze': {
        // he has seen you: stops dead, hands up, then backs off
        posture('stand');
        lookAt(px, pz);
        st.h = turnTo(st.h, headingTo(px - st.x, pz - st.z), dt * 1.2);
        if (st.t > 1.4) {
          st.hide = findHide(px, pz);
          setState('retreat');
        }
        break;
      }
      case 'retreat': {
        const hd = st.hide;
        const d = walkTo(hd.x, hd.z, WALK * 1.6, dt, hd.s !== undefined);
        moving = true;
        posture(d < 1.5 ? 'crouch' : 'stand');
        if (d < 0.35 || st.t > 12) {
          if (hd.s !== undefined) st.s = hd.s;
          setState('hide');
          st.peekGoal = 0;
        }
        break;
      }
      case 'hide': {
        // crouched behind the cover; peeks out at you now and then; warms to you if you wait
        posture('crouch');
        const hd = st.hide;
        // face the cover (you), peeking round its side
        st.h = turnTo(st.h, headingTo(px - st.x, pz - st.z), dt * 1.5);
        const cyc = (st.t % 4.2) / 4.2;
        st.peekGoal = player.raised ? 0 : cyc > 0.35 ? 1 : 0.15;
        if (st.peekGoal > 0.5) lookAt(px, pz);
        // the side he peeks from: the one nearer his loop
        if (st.t < dt * 2) st.peekSide = rng.next() < 0.5 ? 1 : -1;
        if (player.still > 0.3 && !player.raised && near < 18) st.trust += dt;
        else st.trust = Math.max(0, st.trust - dt * 2);
        if (st.trust > TRUST) {
          setState('approach');
          st.trust = 0;
        }
        // you walked off: back to his walk
        if (near > 20 && st.t > 6) {
          st.s = loop.nearest(st.x, st.z, st.s, 12);
          st.hide = null;
          setState(awake ? 'walk' : 'script');
          if (!awake) st.goal = { x: P0.nest.x, z: P0.nest.z, then: 'sleep', ry: P0.ry ?? 0.8 };
        }
        break;
      }
      case 'approach': {
        // slowly up to you, a careful step at a time
        posture('stand');
        st.peekGoal = 0;
        const ax = st.x - px, az = st.z - pz, al = Math.hypot(ax, az) || 1;
        const tx = px + (ax / al) * 1.05, tz = pz + (az / al) * 1.05;
        const d = walkTo(tx, tz, WALK * 0.65, dt);
        moving = d > 0.1;
        lookAt(px, pz);
        if (player.speed > 0.35 || player.raised) {
          // you moved: too much, back he goes
          st.hide = findHide(px, pz);
          setState('retreat');
        } else if (d < 0.15) {
          st.h = turnTo(st.h, headingTo(px - st.x, pz - st.z), dt * 3);
          setState('sniff');
          play('sniff');
        }
        break;
      }
      case 'sniff': {
        posture('stand');
        st.h = turnTo(st.h, headingTo(px - st.x, pz - st.z), dt * 2);
        if (st.t > 0.4 && st.t < 1.9 && Math.floor(st.t * 3) !== Math.floor((st.t - dt) * 3)) {
          // little sniffs: breath at the nose
          headPoint(tmp, 0, 2.19, 0.62);
          puffs.breath(tmp.x, tmp.y, tmp.z, Math.sin(st.h) * 0.3, Math.cos(st.h) * 0.3, 0.8);
        }
        if (st.t > 2.0) {
          setState('pat');
          play('pat');
        }
        break;
      }
      case 'pat': {
        posture('stand');
        if (st.t > 1.05 && st.t - dt <= 1.05) world.emit('yeti', { x: px, y: player.pos.y + 1.7, z: pz, what: 'pat', source: 'life' });
        if (st.t > 2.4) {
          st.friendT = 90;
          setState('leave');
          st.s = loop.nearest(st.x, st.z, st.s, 12);
          play('huff');
        }
        break;
      }
      case 'leave': {
        // shuffles off back to his walk (and won't hide from you for a while)
        posture('stand');
        loop.at(st.s + 3, _o);
        const d = walkTo(_o.x, _o.z, WALK * 0.9, dt);
        moving = true;
        st.s = loop.nearest(st.x, st.z, st.s, 8);
        if (d < 1.5 || st.t > 8) setState(awake ? 'walk' : 'script');
        if (!awake && st.state === 'script') st.goal = { x: P0.nest.x, z: P0.nest.z, then: 'sleep', ry: P0.ry ?? 0.8 };
        break;
      }
      case 'turnip': {
        // look round 3: to the turnip, a sniff, sat down to eat it (four bites), a happy huff, back to his way
        const tp = st.turnip;
        const T = turnips();
        if (!tp || !T || (!tp.t.claimed && !T.ground.includes(tp.t))) {
          // (picked up again before he got there)
          st.turnip = null;
          posture('stand');
          backToWalk(awake);
          break;
        }
        tp.pt += dt;
        const t = tp.t;
        if (tp.phase === 'go') {
          posture('stand');
          // to just short of it, on the side he comes from
          const ax = st.x - t.x, az = st.z - t.z, al = Math.hypot(ax, az) || 1;
          const gx = t.x + (ax / al) * 0.72, gz = t.z + (az / al) * 0.72;
          const d = walkTo(gx, gz, WALK * 0.9, dt, Math.hypot(gx - st.x, gz - st.z) < 1.6);
          moving = d > 0.05;
          lookAt(t.x, t.z, 0.6);
          // you rush about near him: he is shy after all (he finds it again on his way round)
          if (player.has && near < 6 && player.speed > 0.6 && st.friendT <= 0 && !st.friendNight) {
            st.turnip = null;
            setState('freeze');
            play('freeze');
            st.trust = 0;
            break;
          }
          if (d < 0.25 || tp.pt > 40) {
            tp.phase = 'sniff';
            tp.pt = 0;
            play('sniff');
            world.emit('yeti', { x: t.x, y: t.y, z: t.z, what: 'sniff', source: 'life' });
          }
        } else if (tp.phase === 'sniff') {
          posture('crouch');
          st.h = turnTo(st.h, headingTo(t.x - st.x, t.z - st.z), dt * 2);
          if (tp.pt > 0.4 && tp.pt < 1.8 && Math.floor(tp.pt * 3) !== Math.floor((tp.pt - dt) * 3) && inView(rig, st.x, st.z)) {
            headPoint(tmp, 0, 2.19, 0.62);
            puffs.breath(tmp.x, tmp.y, tmp.z, Math.sin(st.h) * 0.3, Math.cos(st.h) * 0.3, 0.8);
          }
          if (tp.pt > 2.0) {
            tp.phase = 'munch';
            tp.pt = 0;
            tp.bite = 0;
            T.claim(t);
            play('munch');
          }
        } else if (tp.phase === 'munch') {
          posture('sit');
          // sat with it, he shuffles round to face you (else the view) as he eats, so the munch is seen
          const az = (rig.azimuth * Math.PI) / 180;
          const fx = player.has && near < 14 ? px : st.x + Math.sin(az) * 10, fz = player.has && near < 14 ? pz : st.z + Math.cos(az) * 10;
          st.h = turnTo(st.h, headingTo(fx - st.x, fz - st.z), dt * 0.7);
          while (tp.bite < BITES.length && tp.pt >= BITES[tp.bite]) {
            tp.bite++;
            world.emit('yeti', { x: st.x, y: st.y + 1.6, z: st.z, what: 'munch', bite: tp.bite, of: BITES.length, source: 'life' });
          }
          if (tp.pt > ACTS.munch.dur) {
            tp.phase = 'happy';
            tp.pt = 0;
            play('huff');
            world.emit('yeti', { x: st.x, y: st.y + 1.6, z: st.z, what: 'huff', happy: true, source: 'life' });
            T.eaten(t, tp.leave);
            st.friendNight = true;
            st.friendT = Math.max(st.friendT, 90);
            if (inView(rig, st.x, st.z)) {
              headPoint(tmp, 0, 2.17, 0.62);
              puffs.breath(tmp.x, tmp.y, tmp.z, Math.sin(st.h) * 0.45, Math.cos(st.h) * 0.45, 1.8, [cond.windX * cond.windK, cond.windZ * cond.windK]);
            }
          }
        } else if (tp.phase === 'happy') {
          posture('sit');
          if (tp.pt > 1.8) {
            tp.phase = 'back';
            tp.pt = 0;
          }
        } else {
          // back to his way where he left it
          posture('stand');
          const d = walkTo(tp.leave.x, tp.leave.z, WALK, dt, true);
          moving = true;
          if (d < 0.6 || tp.pt > 30) {
            st.turnip = null;
            backToWalk(awake);
          }
        }
        break;
      }
      case 'script': {
        // goTo / sitAt / home: walk there (along his loop when both ends are near it), then stand, sit or sleep
        const g = st.goal;
        if (!g) {
          setState(awake ? 'walk' : 'sleep');
          break;
        }
        // the look back (lookBack(), the finale: look round 3, R3-B3): a few metres on his way he stops, turns round
        // to the mountaineer (else to the view), waves once and goes on
        const lb = st.lookBack;
        if (lb && !lb.done && lb.walked >= lb.after) {
          lb.t += dt;
          posture('stand');
          const az = (rig.azimuth * Math.PI) / 180;
          const tx = player.has ? px : st.x + Math.sin(az) * 10, tz = player.has ? pz : st.z + Math.cos(az) * 10;
          st.h = turnTo(st.h, headingTo(tx - st.x, tz - st.z), dt * 2.4);
          lookAt(tx, tz);
          if (!lb.waved && lb.t > 0.7) {
            lb.waved = true;
            play('wave', { dur: Math.max(1.4, lb.dur - 1.0) });
            world.emit('yeti', { x: st.x, y: st.y + 2, z: st.z, what: 'wave', source: 'life' });
          }
          if (lb.t >= lb.dur) lb.done = true;
          break;
        }
        if (g.via) {
          // along his loop first (the shorter way round), then straight to the spot
          const dS = g.via.s1 - st.s;
          if (Math.abs(dS) > 1.0) {
            posture('stand');
            followLoop(Math.sign(dS), (g.speed || 1) * WALK, dt);
            moving = true;
            break;
          }
          g.via = null;
        }
        const d = Math.hypot(g.x - st.x, g.z - st.z);
        if (d > 0.22) {
          posture('stand');
          walkTo(g.x, g.z, (g.speed || 1) * WALK, dt, d < 3 || !!poolAt(g.x, g.z));
          moving = true;
        } else {
          st.lookBack = null; // (there: a look back still waiting is dropped)
          st.h = turnTo(st.h, g.ry ?? st.h, dt * 1.2);
          if (g.then === 'sleep') {
            posture('sleep');
            if (st.w.sleep > 0.9) {
              st.goal = null;
              setState('sleep');
            }
          } else if (g.then === 'sit' || g.then === 'soak') posture('sit');
          else posture('stand');
        }
        break;
      }
      default:
        setState('walk');
    }

    // the shy check: anywhere on his walk, you inside 8 m (not while he is your friend, asleep or in a pool; never on a
    // night he has eaten your turnip)
    if (player.has && near < SHY && st.friendT <= 0 && !st.friendNight && ['walk', 'tarn', 'leave', 'toRidge'].includes(st.state) && !st.goal) {
      setState('freeze');
      play('freeze');
      st.trust = 0;
    }
    // a raised lamp makes him stop and look (on his walk)
    if (player.has && player.raised && near < 16 && st.state === 'walk') {
      lookAt(px, pz);
      st.speed = 0;
      moving = false;
    }

    // the blanket (look round 3): dragged up with his arms in the cover act, over his head while he is covered, slipping
    // back off into the nest otherwise
    const bs = blanket.st;
    // (woken some other way, the finale's wake() say: it slips off as he sits up)
    if (st.state !== 'sleep' && (st.covered || st.grumble)) {
      uncover();
      st.grumble = null;
    }
    if (st.act && st.act.name === 'cover') bs.k = Math.max(bs.k, sstep(PULL.from, PULL.to, st.act.t));
    else if (st.covered || st.grumble?.covering) bs.k = Math.min(1, bs.k + dt * 2);
    else if (bs.k > 0) bs.k = Math.max(0, bs.k - dt / 2.2);
    st.coverK += ((st.covered || st.grumble?.covering ? 1 : 0) - st.coverK) * (1 - Math.exp(-dt * 1.4));
    // an idle glance (the look action) on top of whatever he watches
    if (st.act && st.act.name === 'look') st.lookGoal.yaw += (st.act.data.yaw || 0) * envelope(st.act, st.act.d);
    // (the look back counts the metres he has walked on his scripted way)
    if (st.lookBack && moving && st.state === 'script') st.lookBack.walked += st.speed * dt;
    // gait
    if (!moving) st.speed = 0;
    const mg = clamp((st.speed - 0.05) / 0.3);
    st.moveK += (mg - st.moveK) * (1 - Math.exp(-dt * (mg > st.moveK ? 6 : 5)));
    const before = st.phaseAcc;
    if (st.moveK > 0.02) st.phaseAcc += (st.speed * dt) / 1.7; // metres per full cycle (two steps)
    st.phase = st.phaseAcc % 1;
    if (st.moveK > 0.3 && Math.floor(st.phaseAcc * 2) > Math.floor(before * 2)) stepFoot(Math.floor(st.phaseAcc * 2) % 2 ? 1 : -1);
    // posture weights
    const rate = st.posture === 'sleep' ? 0.9 : st.posture === 'stand' ? 2.6 : 2.0;
    for (const k of Object.keys(st.w)) st.w[k] += ((st.posture === k ? 1 : 0) - st.w[k]) * (1 - Math.exp(-dt * rate));
    // the look
    const kl = 1 - Math.exp(-dt * 3);
    st.look.yaw += (st.lookGoal.yaw - st.look.yaw) * kl;
    st.look.pitch += (st.lookGoal.pitch - st.look.pitch) * kl;
    st.peek += (st.peekGoal - st.peek) * (1 - Math.exp(-dt * 3));
    // height: on the ground, or sat down into a pool
    // sat in a pool his feet (the rig's origin) rest SOAK under its surface, so the water comes up over his belly to
    // his chest, whatever the floor's height is there (look round 1: the pools are about a metre deep now; sat on the
    // floor itself he sat lower than meant, and inPool never read true)
    const pl = poolAt(st.x, st.z);
    const g0 = groundY(st.x, st.z);
    const sinkGoal = pl ? (g0 - (poolLevel(pl, st.x, st.z) - SOAK)) * smooth(st.w.sit) : 0;
    st.soakY += (sinkGoal - st.soakY) * Math.min(1, dt * 2);
    st.y = g0 - st.soakY;
    st.soaking = !!pl && st.w.sit > 0.5;
    // blinks
    st.blinkT -= dt;
    if (st.blinkT < 0) {
      st.blink = 0.16;
      st.blinkT = rng.float(2.5, 6);
    }
    st.blink = Math.max(0, st.blink - dt);
    // breath: puffs from the nose in the cold, a snore on every out-breath asleep
    if (cond.cold || cond.snowy > 0.2) {
      st.breathT -= dt;
      const sleeping = st.w.sleep > 0.6;
      if (st.breathT <= 0) {
        st.breathT = sleeping ? 4.2 : st.moveK > 0.5 ? 2.2 : 3.4;
        if (inView(rig, st.x, st.z)) {
          headPoint(tmp, 0, 2.17, 0.62);
          const f = st.h + st.look.yaw;
          puffs.breath(tmp.x, tmp.y, tmp.z, Math.sin(f) * 0.25, Math.cos(f) * 0.25, sleeping ? 1.5 : 1.2, [cond.windX * cond.windK, cond.windZ * cond.windK]);
        }
        if (sleeping) world.emit('snore', { x: st.x, y: st.y + 1.4, z: st.z, source: 'life' });
      }
    }
  }

  // a bind-space point on the head (after the last draw) in the world
  function headPoint(out, x, y, z) {
    R.worldPoint(B.head, x, y, z, out);
    return out;
  }

  // ---- the pose
  function buildPose(T) {
    const Pz = pose.clear();
    const w = st.w;
    const t = T ?? st.time;
    const br = Math.sin((t * TAU) / (w.sleep > 0.5 ? 4.2 : 3.4));
    // standing: a round hunch, arms hanging out past the belly, the head pushed forward
    if (w.stand > 1e-3) {
      const k = w.stand * (1 - st.moveK * 0.4);
      Pz.r(B.chest, 0.1, 0, 0, w.stand);
      Pz.r(B.head, -0.12, 0, 0, w.stand);
      Pz.r(B.armL, 0.04, 0, 0.2 + 0.02 * br, k);
      Pz.r(B.armR, 0.04, 0, -0.2 - 0.02 * br, k);
      Pz.r(B.foreL, -0.2, 0, -0.05, k);
      Pz.r(B.foreR, -0.2, 0, 0.05, k);
      Pz.s(B.chest, 1 + 0.012 * br, 1 + 0.016 * br, 1 + 0.014 * br, w.stand * (1 - st.moveK));
      Pz.r(B.hips, 0, 0, 0.02 * Math.sin(t * 0.6), w.stand * (1 - st.moveK));
      // standing in a blizzard: hunched into the wind, head down, arms in to the belly (look round 2: a stop on the rim
      // reads as a figure bracing against the storm, not a post)
      const hb = cond.blizzard * w.stand * (1 - st.moveK);
      if (hb > 1e-3) {
        Pz.r(B.chest, 0.17, 0, 0, hb);
        Pz.r(B.head, 0.1, 0, 0, hb);
        Pz.r(B.armL, -0.45, 0, -0.1, hb);
        Pz.r(B.armR, -0.45, 0, 0.1, hb);
        Pz.r(B.foreL, -0.9, 0, -0.25, hb);
        Pz.r(B.foreR, -0.9, 0, 0.25, hb);
      }
    }
    // sitting (in a pool, at the hollow's mouth): bottom on the ground, knees up, hands on his knees
    if (w.sit > 1e-3) {
      const k = w.sit;
      Pz.t(B.hips, 0, -0.6, -0.08, k);
      Pz.r(B.hips, -0.12, 0, 0, k);
      Pz.r(B.thighL, -1.42, 0, 0.2, k);
      Pz.r(B.thighR, -1.42, 0, -0.2, k);
      Pz.r(B.shinL, 1.05, 0, -0.12, k);
      Pz.r(B.shinR, 1.05, 0, 0.12, k);
      Pz.r(B.footL, 0.3, 0, 0, k);
      Pz.r(B.footR, 0.3, 0, 0, k);
      Pz.r(B.chest, 0.14, 0, 0, k);
      Pz.r(B.head, -0.04, 0, 0, k);
      Pz.r(B.armL, -0.55, 0, 0.12, k);
      Pz.r(B.armR, -0.55, 0, -0.12, k);
      Pz.r(B.foreL, -0.75, 0, -0.1, k);
      Pz.r(B.foreR, -0.75, 0, 0.1, k);
      Pz.s(B.chest, 1 + 0.014 * br, 1 + 0.02 * br, 1 + 0.016 * br, k);
    }
    // asleep: slumped back in his nest, his head lolled to one side, hands folded on his belly, legs out; a big
    // slow breath (his mouth drops open on the in-breath: the snore)
    if (w.sleep > 1e-3) {
      const k = w.sleep;
      Pz.t(B.hips, 0, -0.68, -0.16, k);
      Pz.r(B.hips, -0.34, 0, 0.04, k);
      Pz.r(B.thighL, -1.18, -0.12, 0.34, k);
      Pz.r(B.thighR, -1.18, 0.12, -0.34, k);
      Pz.r(B.shinL, 0.4, 0, -0.2, k);
      Pz.r(B.shinR, 0.4, 0, 0.2, k);
      Pz.r(B.footL, -0.25, 0.35, 0, k);
      Pz.r(B.footR, -0.25, -0.35, 0, k);
      Pz.r(B.chest, 0.06, 0, -0.03, k);
      Pz.r(B.head, 0.06 + 0.05 * br, 0.18, 0.3, k);
      Pz.r(B.armL, -0.28, 0, 0.06, k);
      Pz.r(B.armR, -0.28, 0, -0.06, k);
      Pz.r(B.foreL, -1.2, 0.2, -0.34, k);
      Pz.r(B.foreR, -1.2, -0.2, 0.34, k);
      Pz.s(B.chest, 1 + 0.03 * br, 1 + 0.03 * br, 1 + 0.045 * br, k);
      // stirring (look round 2, shot 5): the lolled head comes half upright and lifts a little to look out of the cave
      const sk = st.stir * k;
      if (sk > 1e-3) Pz.r(B.head, -0.1, -0.1, -0.17, sk);
      // under his blanket (look round 3): rolled over a little, his head lolled the other way, burrowed down
      const ck = st.coverK * k;
      if (ck > 1e-3) {
        Pz.r(B.head, 0.1, -0.34, -0.58, ck);
        Pz.r(B.chest, 0.06, -0.1, 0.07, ck);
        Pz.r(B.hips, 0, 0, -0.05, ck);
        Pz.t(B.hips, 0, -0.04, 0, ck);
      }
    }
    // crouched (hiding, at the tarn): low on his haunches, leaning forward, hands near the ground
    if (w.crouch > 1e-3) {
      const k = w.crouch;
      Pz.t(B.hips, 0, -0.34, -0.12, k);
      Pz.r(B.hips, 0.32, 0, 0, k);
      Pz.r(B.thighL, -1.2, 0, 0.18, k);
      Pz.r(B.thighR, -1.2, 0, -0.18, k);
      Pz.r(B.shinL, 1.35, 0, 0, k);
      Pz.r(B.shinR, 1.35, 0, 0, k);
      Pz.r(B.footL, -0.45, 0, 0, k);
      Pz.r(B.footR, -0.45, 0, 0, k);
      Pz.r(B.chest, 0.3, 0, 0, k);
      Pz.r(B.head, -0.45, 0, 0, k);
      Pz.r(B.armL, -0.75, 0, 0.12, k);
      Pz.r(B.armR, -0.75, 0, -0.12, k);
      Pz.r(B.foreL, -0.4, 0, 0, k);
      Pz.r(B.foreR, -0.4, 0, 0, k);
      // peeking: lean out to one side round the cover, the head out further
      const pk = st.peek * k;
      const sd = st.peekSide;
      Pz.t(B.hips, sd * 0.22 * pk, 0.08 * pk, 0, 1);
      Pz.r(B.chest, -0.12 * pk, 0, -sd * 0.38 * pk);
      Pz.r(B.head, 0.1 * pk, 0, sd * 0.3 * pk);
      Pz.r(sd > 0 ? B.armL : B.armR, -0.5 * pk, 0, 0);
    }
    // walking: the island's gait, heavy and rolling (short legs, long low arm swing, a big bob)
    walkPose(Pz, B, st, { stride: 0.75, knee: 0.55, bob: 1.6, twist: 1.5, lean: 1, arms: 0.75, elbows: 0.4, head: 0.5 });
    if (st.moveK > 1e-3) {
      const m = st.moveK, ph = st.phase * TAU;
      // a side-to-side waddle
      Pz.r(B.hips, 0, 0, 0.06 * Math.sin(ph) * m);
      Pz.r(B.chest, 0.08 * m, 0, -0.05 * Math.sin(ph) * m);
      Pz.r(B.armL, 0, 0, 0.1 * m);
      Pz.r(B.armR, 0, 0, -0.1 * m);
      // into the wind in the blizzard
      Pz.r(B.chest, 0.16 * m * cond.blizzard, 0, 0);
    }
    // actions
    const a = st.act;
    if (a) {
      const e = envelope(a, a.d);
      const n = a.name;
      if (n === 'freeze') {
        Pz.r(B.armL, -1.0 * e, 0, -0.25 * e);
        Pz.r(B.armR, -1.0 * e, 0, 0.25 * e);
        Pz.r(B.foreL, -1.35 * e, 0, 0);
        Pz.r(B.foreR, -1.35 * e, 0, 0);
        Pz.r(B.chest, -0.12 * e, 0, 0);
        Pz.r(B.head, -0.12 * e, 0, 0);
        Pz.t(B.hips, 0, 0.03 * e, -0.05 * e);
      } else if (n === 'sniff') {
        const tw = Math.sin(a.t * 15) * 0.035 * sstep(0.4, 0.6, a.t) * (1 - sstep(1.6, 1.8, a.t));
        Pz.r(B.chest, 0.32 * e, 0, 0);
        Pz.r(B.head, (0.25 + tw) * e, 0, 0);
        Pz.t(B.head, 0, 0, 0.06 * e);
      } else if (n === 'pat') {
        // one pat: reach out over your head, lift, down once, a little rub, back
        const reach = keys(a.t, [0, 0, 0.55, 1, 1.8, 1, 2.3, 0]);
        const lift = keys(a.t, [0, 0, 0.6, 0, 0.85, 1, 1.05, 0, 1.4, 0.2, 1.6, 0]);
        Pz.r(B.armR, (-1.32 - 0.25 * lift) * reach, 0.1 * reach, 0.12 * reach);
        Pz.r(B.foreR, -0.35 * reach, 0, 0);
        Pz.r(B.handR, 0.55 * reach, 0, 0);
        Pz.r(B.chest, 0.22 * reach, -0.12 * reach, 0);
        Pz.r(B.head, 0.22 * reach, 0, 0.08 * reach);
        Pz.r(B.armL, -0.25 * reach, 0, 0.2 * reach);
      } else if (n === 'stretch') {
        Pz.r(B.armL, -2.75 * e, 0, 0.35 * e);
        Pz.r(B.armR, -2.75 * e, 0, -0.35 * e);
        Pz.r(B.foreL, -0.3 * e, 0, 0);
        Pz.r(B.foreR, -0.3 * e, 0, 0);
        Pz.r(B.chest, -0.25 * e, 0, 0);
        Pz.r(B.head, -0.35 * e, 0, 0);
        Pz.t(B.hips, 0, 0.05 * e, 0);
      } else if (n === 'yawn') {
        Pz.r(B.head, -0.45 * e, 0, 0.05 * e);
        Pz.r(B.chest, -0.1 * e, 0, 0);
        Pz.r(B.armR, -1.5 * e, 0, 0.3 * e);
        Pz.r(B.foreR, -1.4 * e, 0, 0);
      } else if (n === 'rub') {
        const rb = Math.sin(a.t * 9) * 0.12 * e;
        Pz.r(B.armL, -1.65 * e, 0, -0.35 * e);
        Pz.r(B.armR, -1.65 * e, 0, 0.35 * e);
        Pz.r(B.foreL, (-1.5 + rb) * e, 0, 0);
        Pz.r(B.foreR, (-1.5 - rb) * e, 0, 0);
        Pz.r(B.head, 0.15 * e, 0, 0);
      } else if (n === 'huff') {
        Pz.s(B.chest, 1 + 0.05 * e, 1 + 0.04 * e, 1 + 0.06 * e);
        Pz.r(B.head, -0.1 * e, 0, 0);
      } else if (n === 'poke') {
        const pk = keys(a.t, [0, 0, 0.7, 1, 1.2, 0.7, 1.5, 1, 1.9, 0.6, 2.6, 0]);
        Pz.r(B.armR, -1.15 * pk, 0, 0.1 * pk);
        Pz.r(B.foreR, -0.2 * pk, 0, 0);
        Pz.r(B.head, 0.3 * pk, 0, 0);
      } else if (n === 'wave') {
        const wv = Math.sin(a.t * 7) * sstep(0.4, 0.6, a.t);
        Pz.r(B.armR, -0.4 * e, 0.2 * e, -2.2 * e);
        Pz.r(B.foreR, -0.5 * e, 0, wv * 0.35 * e);
        Pz.r(B.head, 0, -0.15 * e, 0.1 * e);
      } else if (n === 'cover') {
        // asleep, his left hand down to the blanket by his hip, then both up over his crown dragging it, and back
        // down to his chest holding its edge
        const reach = keys(a.t, [0, 0, 0.45, 1, 0.75, 0.6, 1.0, 0]);
        const up = keys(a.t, [0.55, 0, 1.1, 1, 1.75, 1, 2.2, 0.15]);
        Pz.r(B.armL, (-0.15 * reach - 2.1 * up) * e, 0, (0.75 * reach - 0.35 * up) * e);
        Pz.r(B.foreL, (0.6 * reach - 0.7 * up) * e, 0, 0);
        Pz.r(B.armR, -2.1 * up * e, 0, 0.35 * up * e);
        Pz.r(B.foreR, -0.7 * up * e, 0, 0);
        Pz.r(B.chest, 0.08 * up * e, 0, 0.05 * reach * e);
        Pz.r(B.head, 0.12 * up * e, 0, 0);
      } else if (n === 'munch') {
        // sat down, the turnip in his right hand up to his mouth for each bite, both hands near his chest between
        let up = 0;
        for (const b of BITES) up = Math.max(up, sstep(b - 0.7, b - 0.15, a.t) * (1 - sstep(b + 0.35, b + 0.9, a.t)));
        const chew = Math.max(0, Math.sin(a.t * 11)) * sstep(BITES[0] - 0.2, BITES[0], a.t) * (1 - sstep(BITES[3] + 0.9, BITES[3] + 1.4, a.t));
        Pz.r(B.armR, (-0.95 - 0.55 * up) * e, 0.15 * e, (0.25 + 0.4 * up) * e);
        Pz.r(B.foreR, (-1.15 - 0.85 * up) * e, 0, 0);
        Pz.r(B.armL, -0.75 * e, 0, -0.25 * e);
        Pz.r(B.foreL, -1.25 * e, 0, 0);
        Pz.r(B.head, (0.18 - 0.1 * up + 0.04 * chew) * e, 0, 0);
        Pz.r(B.chest, 0.08 * e, 0, 0);
      }
    }
    // the head's look
    const awakeK = 1 - st.w.sleep;
    Pz.r(B.head, -st.look.pitch * awakeK, st.look.yaw * Math.max(awakeK, 0.35), 0);
    Pz.r(B.chest, 0, st.look.yaw * 0.2 * awakeK, 0);
  }

  // ---- drawing (once per frame, in post)
  let drawn = false;
  let furStorm = false; // the fur on its storm ramps
  function draw() {
    const vis = inView(rig, st.x, st.z, 10);
    R.group.visible = vis;
    if (!vis) {
      pool.move(st.x, st.z, st.h, undefined, 0);
      blanket.draw(false);
      return;
    }
    const held = st.held;
    if (held) applyHeld(held);
    // eyes: shut asleep (one may open), shut while soaking, a blink now and then
    const a = st.act;
    const sleeping = st.w.sleep > 0.5 || (st.state === 'soak' && st.w.sit > 0.5);
    const eyeL = sleeping ? st.eyeOpenL > 0.5 : st.blink <= 0 && !(a && a.name === 'rub');
    const eyeR = sleeping ? st.eyeOpenR > 0.5 : st.blink <= 0 && !(a && a.name === 'rub');
    R.show('eyeL', eyeL);
    R.show('shutL', !eyeL);
    R.show('eyeR', eyeR);
    R.show('shutR', !eyeR);
    const yawn = (a && a.name === 'yawn' && a.t > 0.5 && a.t < a.dur - 0.5) || (a && a.name === 'munch' && BITES.some((b) => Math.abs(a.t - b) < 0.16));
    const huff = a && a.name === 'huff' && a.t < 0.6;
    // (no snore while he looks with one eye: quiet, watching)
    const snore = st.w.sleep > 0.6 && st.stir < 0.05 && st.eyeOpenL < 0.5 && Math.sin((st.time * TAU) / 4.2) > 0.35;
    R.show('yawn', !!(yawn || huff || snore));
    R.show('mouth', !(yawn || huff || snore));
    if (!held) buildPose();
    R.apply(pose);
    // in a blizzard his shape darkens against the whiteout: a grey figure on the rim, not a ghost (look round 2,
    // R2-L1: round 1's -0.24 at most left him a pale tombstone two tones from the veil at the default view's 20 m).
    // The sky's whiteout grows with distance from the camera's target (a metre behind it counting more), so does his
    // darkening: a little close to the view's middle (his fur still shows), down to the ramp's dark grey-violet roots
    // out in the veil and at the whole-peak zoom; a little more in the Heavy blizzard
    const fl = Math.hypot(rig.forward.x, rig.forward.z) || 1;
    const ddx = st.x - rig.target.x, ddz = st.z - rig.target.z;
    const dEff = Math.hypot(ddx, ddz) + Math.max(0, (ddx * rig.forward.x + ddz * rig.forward.z) / fl) * 0.3;
    const veil = Math.max(sstep(5, 22, dEff), clamp((13 - rig.ppu) / 7));
    const bz = cond.blizzard * (0.12 + 0.88 * veil) * (1 + 0.15 * (cond.heavy || 0));
    const stormy = cond.blizzard > 0.5;
    if (stormy !== furStorm) {
      furStorm = stormy;
      setFurRamps(M.fur, stormy ? FUR_RAMPS.storm : FUR_RAMPS.calm);
    }
    M.fur.uniforms.uLift.value = FUR_LIFT + (stormy ? STORM_UP : 0) - BLIZ_FUR * bz;
    M.skin.uniforms.uLift.value = SKIN_LIFT - BLIZ_SKIN * bz;
    tmp.set(st.x, st.y, st.z);
    snapToPixels(rig, tmp, snapped);
    R.group.position.copy(snapped);
    R.group.rotation.y = st.h;
    R.group.updateMatrixWorld(true);
    // the pool: wider sitting and asleep, none sat in water; sat on the ground (the nest) it is a deeper, more solid
    // contact band round his seat, so he sits in his hay instead of floating over it
    const sitK = Math.max(st.w.sit, st.w.sleep);
    const inPool = !!st.soaking;
    pool.rx = 0.95 + 0.3 * sitK;
    pool.rz = 0.8 + 0.4 * sitK;
    pool.solid = 0.55 + 0.25 * sitK;
    pool.depth = 1.05 + 0.4 * sitK;
    pool.move(st.x, st.z, st.h, undefined, inPool ? 0 : 1);
    drawn = true;
    // look round 3: his blanket, and the turnip in his right hand while he eats it
    blanket.draw(true);
    const tp = st.turnip;
    if (tp && tp.phase === 'munch' && turnips()) {
      handM.fromArray(R.K, B.handR * 16).premultiply(R.group.matrixWorld);
      handM.multiply(handOff);
      const left = 1 - smooth(clamp((tp.pt - BITES[0] + 0.15) / (BITES[3] - BITES[0] + 0.3))) * 0.92;
      turnips().inHand(handM, tp.pt < BITES[3] + 0.4 ? left : 0);
    } else turnips()?.inHand(handM, 0);
  }
  const handM = new THREE.Matrix4();
  // the turnip in his palm (bind metres: the right hand's mitt, the leaves out between thumb and fingers)
  // (a turnip is small in his big mitt: held out on his palm and drawn half as big again, so it reads)
  const handOff = new THREE.Matrix4().makeTranslation(-0.79, 0.56, 0.36).multiply(new THREE.Matrix4().makeRotationX(-0.6)).multiply(new THREE.Matrix4().makeScale(1.5, 1.5, 1.5));

  // ---- held poses for shots and tests: pose(name, phase 0..1)
  const HELD = ['stand', 'walk', 'sleep', 'snore', 'stir', 'wake', 'stretch', 'yawn', 'rub', 'sit', 'soak', 'crouch', 'hide', 'peek', 'freeze', 'sniff', 'pat', 'poke', 'wave', 'huff', 'ridge', 'cover', 'covered', 'munch'];
  function applyHeld(h) {
    const n = h.name, ph = clamp(h.phase ?? 0.5);
    const base = { sleep: 'sleep', snore: 'sleep', stir: 'sleep', cover: 'sleep', covered: 'sleep', wake: 'sit', rub: 'sit', sit: 'sit', soak: 'sit', munch: 'sit', crouch: 'crouch', hide: 'crouch', peek: 'crouch', poke: 'crouch' }[n] || 'stand';
    // (the blanket: dragged up over the cover's phase, over his head 'covered', in the nest otherwise)
    blanket.st.k = n === 'cover' ? sstep(PULL.from, PULL.to, ph * ACTS.cover.dur) : n === 'covered' ? 1 : 0;
    st.coverK = n === 'covered' ? 1 : n === 'cover' ? sstep(0.6, 1, ph) : 0;
    setW(base);
    st.moveK = n === 'walk' || n === 'ridge' ? 1 : 0;
    st.speed = st.moveK * WALK;
    st.phase = ph;
    st.peek = n === 'peek' ? 1 : 0;
    st.act = null;
    if (ACTS[n]) {
      const d = ACTS[n];
      st.act = { name: n, t: ph * d.dur, dur: d.dur, d, data: { yaw: 0.7 } };
    }
    st.eyeOpenL = n === 'wake' ? 1 : 0;
    st.eyeOpenR = 0;
    st.stir = 0;
    if (n === 'stir') {
      // shot 5's beat over the phase: asleep, his head comes half up and one eye opens, he looks out of the cave at
      // you, the eye shuts, the head settles back, a long sighing breath (STIR.sigh, in update), asleep again
      st.eyeOpenL = ph >= STIR.open && ph < STIR.shut ? 1 : 0;
      st.stir = sstep(STIR.open - 0.08, STIR.open + 0.1, ph) * (1 - sstep(STIR.shut - 0.06, STIR.shut + 0.1, ph));
      st.look.yaw = 0.3 * st.stir * Math.sin(clamp((ph - STIR.open) / (STIR.shut - STIR.open)) * Math.PI);
      st.look.pitch = 0;
    }
    buildPose(ph * 4.2);
  }

  // place him for the stills: by the hour unless a shot holds a pose
  snap();

  // ---- the API (life.yeti)
  const api = {
    get state() {
      return st.held ? `pose:${st.held.name}` : st.state;
    },
    get pos() {
      return new THREE.Vector3(st.x, st.y, st.z);
    },
    get facing() {
      return st.h;
    },
    /** the pool he is sitting in (for the water's ripples and steam), or null */
    get inPool() {
      return st.soaking ? poolAt(st.x, st.z) : null;
    },
    /** true while he sleeps (in the nest, snoring) */
    get asleep() {
      return st.w.sleep > 0.6;
    },
    /** look round 3: disturb him asleep as his bell does (a grumble, the blanket over his head); false if awake */
    grumble: () => disturb(P0.mouth.x, P0.mouth.z),
    /** under his blanket now; the blanket's travel (0 in the nest .. 1 over his head) */
    get covered() {
      return st.covered || !!st.grumble?.covering;
    },
    blanket,
    /** what he is doing with a turnip: 'go' | 'sniff' | 'munch' | 'happy' | 'back', or null */
    get turnip() {
      return st.turnip ? st.turnip.phase : null;
    },
    rig: R,
    st,
    poses: HELD,
    /** walk to (x, z) and stand there (along his loop when both ends are near it) */
    goTo(x, z, o = {}) {
      st.held = null;
      st.forcedAwakeT = Math.max(st.forcedAwakeT, o.awake ?? 600);
      planGoal({ x, z, then: o.then || 'stand', ry: o.ry, speed: o.speed });
      return api;
    },
    /** walk to { x, z } and sit down there facing ry (in a pool he sinks to the chest); y is ignored but kept */
    sitAt(p, o = {}) {
      st.held = null;
      st.forcedAwakeT = Math.max(st.forcedAwakeT, o.awake ?? 600);
      planGoal({ x: p.x, z: p.z, then: 'sit', ry: p.ry, speed: o.speed });
      return api;
    },
    /**
     * once, `after` metres along his next scripted way (goTo, sitAt; the finale's: look round 3, R3-B3): he stops,
     * turns round to the mountaineer (else to the view), waves and goes on, `dur` seconds in all. World event 'yeti'
     * { what: 'wave' }. lookBack(null) drops it.
     */
    lookBack(o = {}) {
      const lb = st.lookBack;
      // ({ more }: a look back still waiting comes `more` metres on from where he is now: the finale's view
      // retimes it to arrive first)
      if (o && o.more !== undefined && lb && !lb.done) {
        if (lb.walked < lb.after) lb.after = lb.walked + o.more;
        return api;
      }
      st.lookBack = o === null ? null : { after: o.after ?? 3, dur: o.dur ?? 2.6, walked: 0, t: 0, waved: false, done: false };
      return api;
    },
    /** true while he stands looking back (lookBack) */
    get lookingBack() {
      const lb = st.lookBack;
      return !!lb && !lb.done && lb.walked >= lb.after;
    },
    /** wake him now (by day too: he stays up for o.for seconds, 600 by default) */
    wake(o = {}) {
      st.held = null;
      st.forcedAwakeT = o.for ?? 600;
      if (st.state === 'sleep') setState('wake');
      return api;
    },
    /** back to sleep: home to the nest (o.instant: there at once) */
    sleep(o = {}) {
      st.held = null;
      st.forcedAwakeT = 0;
      st.lookBack = null;
      if (o.instant) {
        st.x = P0.nest.x;
        st.z = P0.nest.z;
        st.h = P0.ry ?? 0.8;
        st.goal = null;
        setState('sleep');
        setW('sleep');
      } else planGoal({ x: P0.nest.x, z: P0.nest.z, then: 'sleep', ry: P0.ry ?? 0.8 });
      return api;
    },
    /** hold a pose for a still: name (api.poses) and phase 0..1; pose(null) lets him go */
    pose(name, phase = 0.5) {
      if (!name) {
        st.held = null;
        return api;
      }
      if (!HELD.includes(name)) throw new Error(`yeti: no pose ${name} (${HELD.join(', ')})`);
      // (the phase it had, so a still that moves forward through 'stir' sighs once as it passes)
      const prev = st.held && st.held.name === name ? st.held.prev ?? st.held.phase : -1;
      st.held = { name, phase, prev };
      return api;
    },
    release() {
      st.held = null;
      return api;
    },
    /** put him at (x, z) facing ry (a still, a test) */
    place(x, z, ry = st.h) {
      st.x = x;
      st.z = z;
      st.h = ry;
      st.y = groundY(x, z);
      st.goal = null;
      return api;
    },
    /** the head (world) for cameras and the sound */
    headPos(out = new THREE.Vector3()) {
      return R.worldPoint(B.head, 0, 2.3, 0.3, out);
    },
    snap,
    update,
    draw,
  };
  function planGoal(g) {
    // along the loop when both he and the goal are near it
    const s0 = loop.nearest(st.x, st.z), s1 = loop.nearest(g.x, g.z);
    loop.at(s0, _o);
    const d0 = Math.hypot(_o.x - st.x, _o.z - st.z);
    loop.at(s1, _o);
    const d1 = Math.hypot(_o.x - g.x, _o.z - g.z);
    if (d0 < 6 && d1 < 6 && Math.abs(s1 - s0) > 3) {
      // the shorter way round
      let a = s1;
      if (a - s0 > loop.len / 2) a -= loop.len;
      if (s0 - a > loop.len / 2) a += loop.len;
      st.s = s0;
      g.via = { s1: a };
    }
    st.act = null;
    if (st.state === 'sleep' || st.state === 'wake') {
      // asleep: he wakes first (sits up, rubs his eyes, stretches), then sets off
      st.goal = null;
      st.pendingGoal = g;
      setState('wake');
      return;
    }
    st.goal = g;
    st.pendingGoal = null;
    setState('script');
  }
  // after waking from a scripted call, carry on to the goal
  const baseUpdate = update;
  api.update = (dt) => {
    baseUpdate(dt);
    if (st.pendingGoal && st.state === 'walk') {
      st.goal = st.pendingGoal;
      st.pendingGoal = null;
      setState('script');
    }
  };
  return api;
}
