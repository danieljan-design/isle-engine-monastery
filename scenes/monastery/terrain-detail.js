import * as THREE from 'three';
import { instances } from '../../engine/geo.js';
import { makeVaryingMaterial } from '../../engine/material.js';
import { Rng, vnoise, hash2, fbm, clamp, smoothstep, lerp } from '../../engine/noise.js';
import * as L from './layout.js';
import { WIND, groundWeights, GROUND_SKY } from './terrain-surface.js';
import { rockShapes } from './terrain-rocks.js';
// the dry tufts are flora's own model and material (read only: the same options give flora's cached material, so
// they dim at night with flora's)
import './flora-ramps.js';
import { dryTuft } from './flora-models.js';

// Ground detail on the big snow fields (look round 3, R3-T2): the summit's dome over the Hollow, the Landing's open
// field, the middle of the rim path and the Spur's south slope were wide smooth white with a few tufts and stones.
// STYLE asks for something in every square metre; here that is wind shaping, quiet, never clutter:
//   - sastrugi: low wind ridges in loose parallel fields running with the wind, a lit crest over a blue lee side;
//   - tors: rocks breaking through the snow in twos and threes, half buried, capped and collared like the boulders
//     (they join terrain-rocks.js's boulder lists: no draw of their own), with a few dry tufts round them;
//   - lee drifts: a drift banked on the lee of every boulder (the small ones too), cairn, bench, woodpile and pylon;
//   - old snowed-over tracks: soft dents a tone down, in lines (a boot track, hare zigzags, a fox line) that the new
//     snow has half filled.
// Denser near the paths and the buildings and on the four fields, sparser out on the slopes.

const TAU = Math.PI * 2;
// the wind drifts' material options (terrain.js builds M.drift from these; the old dents take a copy of their own)
export const DRIFT_OPTS = { ramp: 'mterrain.snow', ramp2: 'mterrain.crust', grain: 0.28, mottle: 0.9, mottleScale: 0.28, ditherW: 1.0, ditherNoise: 1.0, speckle: 0.5, outline: 0.1, wrap: 0.25, sunK: 0.46, lampK: 1.1, skyK: GROUND_SKY.skyK, lift: GROUND_SKY.lift + 0.06, snow: 0 };
const WIND_RY = Math.atan2(WIND.x, WIND.z); // local +z downwind

// how much detail a spot of open snow takes (0..1)
function density(x, z) {
  let d = 0.28;
  const t = L.terraceAt(x, z);
  if (t === 'massif' || t === 'summit') d += 0.34;
  else if (t === 'landing') d += 0.4;
  else if (t === 'westSpur') d += 0.3;
  else if (t === 'pasture' || t === 'springs') d += 0.12;
  const p = L.pathAt(x, z);
  // beside the paths (never on them), most of all along the rim path's middle
  const side = 1 - smoothstep(p.w + 1.5, p.w + 6, p.d);
  d += side * (p.name === 'rim' ? 0.45 : 0.22);
  // round the buildings
  let near = 0;
  for (const k of ['liftLower', 'liftUpper', 'pavilion', 'hermitHut', 'bathhouse']) near = Math.max(near, 1 - smoothstep(2, 7, L.rectDist(L.SITES[k], x, z)));
  d += near * 0.18;
  return clamp(d) * (1 - smoothstep(17, 30, L.slopeAt(x, z)));
}

// open snow where detail may go (no paths, stairs, courtyard, pools, tarn, stream, runnel, cave)
const gw = {};
function openSnow(x, z, m = 0.3) {
  if (L.edgeDist(x, z) < 1.5 || L.reserved(x, z, m)) return false;
  groundWeights(x, z, gw);
  return gw.snow + gw.crust + gw.scoured * 0.6 > 0.82;
}

/** the ground's normal tilt for an instance whose local +z points along yaw ry (Euler YXZ, as the boulders' collars) */
function tiltTo(it, n) {
  const c = Math.cos(-it.ry), s = Math.sin(-it.ry);
  const nx = n[0] * c + n[2] * s, nz = -n[0] * s + n[2] * c;
  it.rx = Math.atan2(nz, n[1]);
  it.rz = -Math.asin(clamp(nx, -1, 1));
  return it;
}

/**
 * A sastrugi ridge (its proportions baked in: instances scale it evenly): along local +z from a blunt upwind prow
 * (z 0) to a long tapering tail (z len), across x a sharp crest a little off the middle, a gentle lit side and a
 * steep lee side (vertex colour y: the crust's bluer ramp on the lee). Faceted, so the crest is a crisp line.
 */
function sastrugiGeo(len, wid, h, seed) {
  const U = [-0.5, -0.22, 0.1, 0.3, 0.5];
  const HU = [0, 0.55, 1, 0.42, 0];
  const NZ = 7;
  const P = [];
  for (let j = 0; j <= NZ; j++) {
    const t = j / NZ;
    const amp = smoothstep(0, 0.16, t) * Math.pow(1 - smoothstep(0.3, 1, t), 0.8) * (0.85 + 0.3 * vnoise(t * 4 + seed, seed, 941));
    const w = wid * (0.7 + 0.45 * (1 - t)) * (t < 0.08 ? 0.75 : 1);
    const bend = wid * 0.14 * Math.sin(t * 3.4 + seed * 1.7); // (look round 4: 0.35, the ridges curled)
    P.push(U.map((u, i) => [u * w + bend, i === 0 || i === U.length - 1 ? -0.025 : HU[i] * h * amp - 0.012, t * len]));
  }
  const pos = [], col = [];
  for (let j = 0; j < NZ; j++) {
    for (let i = 0; i < U.length - 1; i++) {
      const a = P[j][i], b = P[j][i + 1], c = P[j + 1][i], d = P[j + 1][i + 1];
      // face up: a b c, c b d wound so the normal points up
      pos.push(...a, ...c, ...b, ...b, ...c, ...d);
      const lee = i >= 2 ? 0.7 : 0;
      for (let k = 0; k < 6; k++) col.push(0.5 - (i >= 2 ? 0.02 : 0), lee, 0);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/** an old dent in the snow: a flat ellipse (half sizes 1 x 1.5), its rim tucked down, a little bowl */
function dentGeo() {
  const N = 10;
  const pos = [], col = [];
  for (let i = 0; i < N; i++) {
    const a0 = (i / N) * TAU, a1 = ((i + 1) / N) * TAU;
    const p0 = [Math.cos(a0), -0.01, Math.sin(a0) * 1.5], p1 = [Math.cos(a1), -0.01, Math.sin(a1) * 1.5];
    pos.push(0, -0.004, 0, ...p1, ...p0);
    col.push(0.5, 0, 0, 0.5, 0, 0, 0.5, 0, 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  // the bowl shades as the ground does: the normals straight up (the instance tilts them to the slope)
  const n = g.attributes.normal;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
  return g;
}

// the old tracks: [kind, [[x, z], ...]]; their dents only land on open snow
const TRACKS = [
  // the Landing: someone walked out from the station to look at the Frozen Fall, and back along the rim
  ['boot', [[38.6, 23.9], [41.4, 22.6], [43.6, 20.2], [45.2, 17.2]]],
  ['boot', [[44.8, 18.4], [43.4, 22.4], [41.0, 26.4], [37.6, 29.0]]],
  // a hare's zigzag across the Landing's field and on over the rim path's middle
  ['hare', [[26.8, 26.4], [28.4, 28.6], [27.2, 30.6], [29.6, 32.6]]],
  ['hare', [[6.2, 27.0], [8.4, 29.0], [7.6, 30.4], [10.4, 34.2], [12.6, 35.0]]],
  // a fox line along the rim path's slope
  ['fox', [[18.6, 34.0], [14.0, 34.6], [9.0, 34.8], [4.4, 33.6]]],
  // the dome over the Hollow: a hare's loop, an old boot line to the west cairn
  ['hare', [[-37.4, -48.6], [-33.6, -46.0], [-30.0, -47.8], [-26.0, -44.6], [-22.4, -46.4]]],
  ['boot', [[-11.0, -35.2], [-12.4, -38.8], [-13.2, -41.6]]],
  ['fox', [[-34.0, -41.2], [-29.4, -40.4], [-24.6, -41.6], [-20.6, -40.2]]],
  // the Spur's south slope: the leopard's line from her ledge, half drifted over
  ['fox', [[-44.0, 3.6], [-40.6, 6.0], [-36.4, 6.6], [-32.0, 5.0]]],
];

/**
 * Plan the detail. rockPlan: terrain-rocks.js's plan (tors, their collars and the lee drifts are added to its lists);
 * heightAt: the drawn ground. Returns { sastrugi: [items by shape], dents: [items], tufts: [items by model] }.
 */
export function planDetail(rockPlan, { heightAt = L.height, seed = 5150 } = {}) {
  const rng = new Rng(seed);
  const shapes = rockShapes();
  const out = { sastrugi: [[], [], []], dents: [], tufts: [[], [], [], []], tors: 0, drifts: 0, stones: 0 };
  // keep clear of the plan's own rocks
  const occ = [];
  for (const b of rockPlan.boulder) occ.push({ x: b.x, z: b.z, r: Math.max(b.s[0], b.s[2]) * 1.3 });
  for (const b of rockPlan.crest.concat(rockPlan.crag)) occ.push({ x: b.x, z: b.z, r: Math.max(b.s[0], b.s[2]) });
  const free = (x, z, r) => {
    for (const o of occ) if ((o.x - x) ** 2 + (o.z - z) ** 2 < (o.r + r) ** 2) return false;
    return true;
  };

  // ---- tors: rocks breaking through in twos and threes, a few tufts round them ----
  for (let z = L.BOUNDS.z0 + 2; z < L.BOUNDS.z1; z += 4.8) {
    for (let x = L.BOUNDS.x0 + 2; x < L.BOUNDS.x1; x += 4.8) {
      const cx = x + rng.float(-2.1, 2.1), cz = z + rng.float(-2.1, 2.1);
      const roll = rng.next();
      const n = rng.int(2, 3);
      const k0 = rng.int(0, 2);
      if (!openSnow(cx, cz, 0.6) || roll > density(cx, cz) * 0.7) continue;
      if (!free(cx, cz, 1.2)) continue;
      const a0 = rng.float(0, TAU);
      for (let i = 0; i < n; i++) {
        const r = i === 0 ? rng.float(0.36, 0.6) : rng.float(0.17, 0.33);
        const a = a0 + i * 2.2 + rng.float(-0.5, 0.5), d = i === 0 ? 0 : rng.float(0.55, 1.0);
        const px = cx + Math.cos(a) * d, pz = cz + Math.sin(a) * d;
        if (!openSnow(px, pz, 0.3) || !free(px, pz, r)) continue;
        // sunk well into the snow: only the top half shows (the shape's y 0 is the snow line)
        const it = { x: px, y: heightAt(px, pz) - r * 0.32, z: pz, ry: rng.float(0, TAU), s: [r * rng.float(1.05, 1.35), r * rng.float(0.7, 0.9), r * rng.float(0.95, 1.2)], light: rng.float(-0.04, 0.03), k: (k0 + i) % 3, tor: true };
        rockPlan.boulder.push(it);
        occ.push({ x: px, z: pz, r: r * 1.2 });
        // the bigger ones stop the walkers (they are well off every route: reserved() with a margin)
        if (r > 0.4) rockPlan.colliders.push({ x: px, z: pz, r: Math.max(it.s[0], it.s[2]) * 0.75 });
        const R = Math.max(it.s[0], it.s[2]) * 0.98;
        rockPlan.collar.push(tiltTo({ x: px, y: heightAt(px, pz) - 0.02, z: pz, ry: WIND_RY + rng.float(-0.25, 0.25), s: [R, Math.min(R, 1.1), R], light: rng.float(-0.02, 0.03) }, L.normalAt(px, pz, 0.6)));
        out.tors++;
        // a dry tuft or two in its lee and beside it
        for (let t = 0, nt = rng.int(0, 2); t < nt; t++) {
          const ta = WIND_RY + rng.float(-1.4, 1.4), td = r * rng.float(1.2, 2.2);
          const tx = px + Math.sin(ta) * td, tz = pz + Math.cos(ta) * td;
          if (!openSnow(tx, tz, 0.1) || !free(tx, tz, 0.1)) continue;
          out.tufts[rng.int(0, 3)].push({ x: tx, y: heightAt(tx, tz) - 0.05, z: tz, ry: 0, s: rng.float(0.7, 1.05), light: rng.float(-0.04, 0.04) });
        }
      }
    }
  }

  // ---- stones through the crust in twos and threes (with the scree's stones: shown from ppu 6) ----
  for (let z = L.BOUNDS.z0 + 1; z < L.BOUNDS.z1; z += 2.1) {
    for (let x = L.BOUNDS.x0 + 1; x < L.BOUNDS.x1; x += 2.1) {
      const cx = x + rng.float(0, 2.1), cz = z + rng.float(0, 2.1);
      const roll = rng.next();
      const n = rng.int(2, 3);
      if (roll > density(cx, cz) * 0.42 || !openSnow(cx, cz, 0.2) || !free(cx, cz, 0.3)) continue;
      for (let i = 0; i < n; i++) {
        const r = rng.float(0.06, 0.15) * (i === 0 ? 1.3 : 1);
        const px = cx + rng.float(-0.35, 0.35), pz = cz + rng.float(-0.35, 0.35);
        if (!openSnow(px, pz, 0.1)) continue;
        rockPlan.stone.push({ x: px, y: heightAt(px, pz) - r * 0.35, z: pz, ry: rng.float(0, TAU), s: [r * rng.float(1, 1.5), r, r * rng.float(0.9, 1.3)], light: rng.float(-0.08, 0.06), k: rng.int(0, 1) });
        out.stones++;
      }
    }
  }

  // ---- lee drifts: the boulders the plan left bare (all but the big ones), the tors, cairns, posts and pylons ----
  const lee = (x, z, r, k) => {
    const dx = x + WIND.x * (r * 0.9 + 0.15), dz = z + WIND.z * (r * 0.9 + 0.15);
    if (L.slopeAt(dx, dz) > 26 || L.edgeDist(dx, dz) < 1.6) return;
    const p = L.pathAt(dx, dz);
    if (p.d < p.w + 0.3 + k * 0.6) return;
    if (L.stairAt(dx, dz) !== null || L.poolAt(dx, dz).d < 1.4 || L.tarnDist(dx, dz) < 1.2) return;
    if (L.nearestOnPolyline(L.STREAM, dx, dz).d < 0.9 + k) return;
    rockPlan.drift.push({ x: dx, y: heightAt(dx, dz) - 0.07, z: dz, ry: WIND_RY + rng.float(-0.2, 0.2), s: [k * 0.8, k * rng.float(0.8, 1.0), k], light: rng.float(0.0, 0.03) });
    out.drifts++;
  };
  for (const b of rockPlan.boulder) {
    const r = Math.max(b.s[0], b.s[2]);
    if (r > 1.05 || r < 0.22 || b.ibex) continue;
    lee(b.x, b.z, r, clamp(r * rng.float(0.75, 0.95), 0.3, 0.9));
  }
  for (const k of ['cairnLanding', 'cairnWest', 'cairnNorth', 'cairnEast']) {
    const s = L.SITES[k];
    lee(s.x, s.z, s.r ?? 0.8, 0.85);
  }
  for (const k of ['benchLanding', 'woodpileLanding', 'bellHollow', 'bellHermit', 'hitchingRail']) {
    const s = L.SITES[k];
    if (s) lee(s.x, s.z, 0.6, 0.6);
  }
  for (const p of L.LIFT.pylons) lee(p.x, p.z, 1.2, 0.95);

  // ---- sastrugi: loose parallel fields of low ridges running with the wind ----
  for (let z = L.BOUNDS.z0 + 2; z < L.BOUNDS.z1; z += 4.3) {
    for (let x = L.BOUNDS.x0 + 2; x < L.BOUNDS.x1; x += 4.3) {
      const fx = x + rng.float(-1.9, 1.9), fz = z + rng.float(-1.9, 1.9);
      const roll = rng.next();
      const n = rng.int(4, 8);
      const fry = WIND_RY + rng.float(-0.07, 0.07); // (look round 4: +-0.18; near-parallel with the wind now)
      const ca = Math.cos(fry), sa = Math.sin(fry);
      // the field's own rhythm: the ridges a metre or so apart across the wind, staggered along it
      const gap = rng.float(0.9, 1.5);
      if (roll > density(fx, fz) * 1.15) continue;
      for (let i = 0; i < n; i++) {
        const across = (i - (n - 1) / 2) * gap + rng.float(-0.25, 0.25);
        const along = rng.float(-1.8, 1.8);
        // local x across, local +z along (downwind): world offset = R(ry) (across, along)
        const px = fx + across * ca + along * sa, pz = fz - across * sa + along * ca;
        const shape = rng.int(0, 2);
        const s = rng.float(0.8, 1.25);
        const ry = fry + rng.float(-0.04, 0.04);
        if (!openSnow(px, pz, 0.25) || !free(px, pz, 0.6) || L.slopeAt(px, pz) > 27) continue;
        // the tail end too
        const tx = px + Math.sin(ry) * 2.2 * s, tz = pz + Math.cos(ry) * 2.2 * s;
        if (!openSnow(tx, tz, 0.15)) continue;
        out.sastrugi[shape].push(tiltTo({ x: px, y: heightAt(px, pz), z: pz, ry, s, light: rng.float(-0.015, 0.02) }, L.normalAt(px, pz, 0.8)));
      }
    }
  }

  // ---- old snowed-over tracks ----
  const dent = (x, z, ry, s, light) => {
    if (!openSnow(x, z, 0.0)) return;
    if (L.stairAt(x, z) !== null) return;
    out.dents.push(tiltTo({ x, y: heightAt(x, z) + 0.018, z, ry, s, light, blend: 0.9 }, L.normalAt(x, z, 0.4)));
  };
  for (const [kind, pts] of TRACKS) {
    const rk = new Rng(Math.round(pts[0][0] * 37 + pts[0][1] * 101) + 7);
    // walk the line in stations; a print every `step` m, some long since filled in
    const step = kind === 'boot' ? 0.64 : kind === 'hare' ? 1.25 : 0.52;
    let carry = 0, side = 1;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      const dx = (bx - ax) / len, dz = (bz - az) / len;
      const ry = Math.atan2(dx, dz);
      for (let t = carry; t < len; t += step) {
        const wob = (vnoise((ax + dx * t) * 0.6, (az + dz * t) * 0.6, 951) - 0.5) * 0.5;
        const cx = ax + dx * t - dz * wob, cz = az + dz * t + dx * wob;
        if (rk.next() < 0.22) { side = -side; continue; } // filled in
        const fade = rk.float(-0.26, -0.17);
        if (kind === 'boot') {
          dent(cx - dz * 0.15 * side, cz + dx * 0.15 * side, ry, 0.16, fade);
        } else if (kind === 'fox') {
          dent(cx - dz * 0.05 * side, cz + dx * 0.05 * side, ry, 0.085, fade);
        } else {
          // a hare's set: two small fore prints, two long hind prints ahead of them
          for (const [o, f, sz] of [[-0.06, 0, 0.05], [0.06, 0.13, 0.05], [-0.09, 0.4, 0.08], [0.09, 0.4, 0.08]]) dent(cx - dz * o + dx * f, cz + dx * o + dz * f, ry, sz, fade);
        }
        side = -side;
      }
      carry = 0;
    }
  }

  // a few tufts out on the fields where the wind has scoured the crust (beside the tors' own)
  for (let z = L.BOUNDS.z0 + 1; z < L.BOUNDS.z1; z += 2.4) {
    for (let x = L.BOUNDS.x0 + 1; x < L.BOUNDS.x1; x += 2.4) {
      const px = x + rng.float(0, 2.4), pz = z + rng.float(0, 2.4);
      const roll = rng.next();
      const scour = smoothstep(0.62, 0.78, fbm(px * 0.16 + 3, pz * 0.16 - 8, 2, 957));
      if (roll > scour * density(px, pz) * 0.9) continue;
      if (!openSnow(px, pz, 0.15) || !free(px, pz, 0.15)) continue;
      for (let t = 0, nt = rng.int(1, 3); t < nt; t++) {
        const tx = px + rng.float(-0.45, 0.45), tz = pz + rng.float(-0.45, 0.45);
        if (!openSnow(tx, tz, 0.1)) continue;
        out.tufts[rng.int(0, 3)].push({ x: tx, y: heightAt(tx, tz) - 0.05, z: tz, ry: 0, s: rng.float(0.65, 1.0), light: rng.float(-0.05, 0.03) });
      }
    }
  }
  return out;
}

/** The detail's meshes: sastrugi (three shapes, M.drift), old dents (M.drift, a tone down), tufts (flora's). */
export function buildDetail(plan, M) {
  const g = new THREE.Group();
  g.name = 'terrain:detail';
  const S = [sastrugiGeo(2.6, 0.62, 0.08, 1), sastrugiGeo(3.6, 0.78, 0.1, 2), sastrugiGeo(1.8, 0.5, 0.065, 3)];
  let tris = 0;
  plan.sastrugi.forEach((items, k) => {
    if (!items.length) return;
    g.add(instances(S[k], M.drift, items, { name: `terrain:sastrugi${k}`, castShadow: false }));
    tris += items.length * (S[k].attributes.position.count / 3);
  });
  // (look round 4, R4-T4) falling snow fills them: the sastrugi sink into the snow and the dents' own copy of the
  // drift material lifts to the snow's value, with the weather's eased weights (so a still in the snow is filled)
  const sinkers = [];
  let dentMat = null;
  plan.sastrugi.forEach((items, k) => {
    const m = g.children.find((c) => c.name === `terrain:sastrugi${k}`);
    if (m) sinkers.push(m);
  });
  if (plan.dents.length) {
    const dg = dentGeo();
    // (the same options as M.drift but the lift a hair off, so makeMaterial's cache gives the dents a material of
    // their own to lift)
    dentMat = makeVaryingMaterial({ ...DRIFT_OPTS, lift: DRIFT_OPTS.lift + 1e-4 });
    g.add(instances(dg, dentMat, plan.dents, { name: 'terrain:oldTracks', castShadow: false }));
    tris += plan.dents.length * (dg.attributes.position.count / 3);
  }
  const nTufts = plan.tufts.reduce((a, l) => a + l.length, 0);
  if (nTufts) {
    // flora's grass material, by its exact options (makeMaterial shares it: flora dims it at night)
    const grass = makeVaryingMaterial({ splat: ['mflora.straw', 'mflora.strawGrey', 'mflora.strawPale', 'mflora.strawRust'], doubleSide: true, outline: 0, wind: 0.2, windHeight: 0.55, grain: 0.3, lift: 0.2857 - 0.16 * (2 / 7), sunK: 0.45 * (5 / 7), skyK: 0.28 * (5 / 7), snow: 0 });
    const lean = Math.atan2(WIND.z, WIND.x);
    plan.tufts.forEach((items, v) => {
      if (!items.length) return;
      const geo = dryTuft(500 + v, lean).build();
      g.add(instances(geo, grass, items, { name: `terrain:tufts${v}`, castShadow: false }));
      tris += items.length * ((geo.index ? geo.index.count : geo.attributes.position.count) / 3);
    });
  }
  const dentLift = dentMat ? dentMat.uniforms.uLift.value : 0;
  let fill = -1;
  return {
    group: g,
    tris,
    update(dt, env) {
      const w = env?.weights || {};
      const f = clamp((w.snow || 0) * 0.6 + (w.sleet || 0) * 0.35 + (w.storm || 0) * 0.85 + (w.whiteout || 0) * 1.0);
      if (Math.abs(f - fill) < 1e-3) return;
      fill = f;
      for (const m of sinkers) {
        m.position.y = -0.13 * f;
        m.visible = f < 0.97;
      }
      if (dentMat) {
        dentMat.uniforms.uLift.value = dentLift + 0.23 * f;
        const d = g.children.find((c) => c.name === 'terrain:oldTracks');
        if (d) d.visible = f < 0.95;
      }
    },
  };
}
