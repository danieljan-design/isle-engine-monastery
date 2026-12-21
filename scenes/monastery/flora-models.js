import * as THREE from 'three';
import { Rng, vnoise, clamp, lerp, smoothstep } from '../../engine/noise.js';
import { Geo, tube, smoothPath, cluster, crownHeights, blade, gem } from '../homestead/flora-geo.js';

// Plant models for the Snow Monastery (flora module). Every builder returns Geos modelled around (0, 0, 0) on the
// ground, built once per variant and instanced many times:
//
//   snowPine(spec, seed)  -> { bark, needles, snow, height, r, clear }   stacked serrated tiers, each wearing a thick
//                            cap of snow that follows the tips as rounded pads and overhangs the needles a little
//   juniper(seed, w, h)   -> { leaves }                                   a squat spreading mound of leaf clusters
//   rhodo(seed, w)        -> { leaves }                                   dwarf rhododendron: leathery leaf rosettes
//   dryTuft(seed, lean)   -> Geo (splat: straw, strawGrey, strawPale, strawRust)
//   snag(seed, h, r)      -> { wood }                                     a dead pine, broken top, drooping stubs
//   fallenLog(seed, len, r) -> { wood, ends, snow }                       a log on its side under a blanket of snow
//
// The geometry's colour attribute is the flora convention (flora-geo.js): x = tone shift + 0.5, y = ramp2 blend,
// z = crown height for the leaf cells.

const TAU = Math.PI * 2;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// ---------------------------------------------------------------------------------------------------------------
// the snow pine

/**
 * A snow-laden pine. spec: { h, r (lowest tier radius), tiers, trunkR, clear (trunk below the first tier), lobes,
 * droop, jag, tierH, snowT (cap thickness, metres), capTip / capNotch (how far the cap reaches along a tip / a notch,
 * share of the tier radius), ragged (0..1 broken, uneven branches for the old ones), lean }.
 * The needles, the trunk and the snow are separate Geos (three materials) that share the instance transform, so the
 * snow sways with the tree.
 */
export function snowPine(spec, seed = 1) {
  const rng = new Rng(seed * 104729 + 7);
  const bark = new Geo();
  const needles = new Geo();
  const snow = new Geo();
  const thin = new Geo();
  const h = spec.h;
  const clear = spec.clear ?? h * 0.13;
  const lean = spec.lean ?? 0;
  const la = rng.float(0, TAU);
  const lx = Math.cos(la) * lean, lz = Math.sin(la) * lean; // the stem's lean at the top (metres)
  const off = (y) => [lx * (y / h) ** 2, lz * (y / h) ** 2];
  // trunk and a few root bumps
  {
    const [ax, az] = off(h * 0.45), [bx, bz] = off(h * 0.8);
    const pts = [V(0, -0.35, 0), V(0, clear * 0.6, 0), V(ax, h * 0.45, az), V(bx, h * 0.8, bz)];
    tube(bark, pts, [spec.trunkR * 1.35, spec.trunkR, spec.trunkR * 0.7, spec.trunkR * 0.35], { sides: 6, light: -0.02, rough: 0.1, cap: true });
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU + rng.float(-0.4, 0.4);
      const ca = Math.cos(a), sa = Math.sin(a);
      tube(bark, [V(0, 0.22, 0), V(ca * spec.trunkR * 1.5, 0.04, sa * spec.trunkR * 1.5), V(ca * spec.trunkR * 2.5, -0.1, sa * spec.trunkR * 2.5)], [spec.trunkR * 0.5, spec.trunkR * 0.3, 0.03], { sides: 4, cap: true, light: -0.05 });
    }
  }
  const nT = spec.tiers;
  const span = h - clear;
  const tierInfo = [];
  for (let k = 0; k < nT; k++) {
    const t = nT > 1 ? k / (nT - 1) : 0;
    // tiers overlap: each tier's top sits above the next one's base
    const y0 = clear + span * Math.pow(t, 0.92) * 0.84;
    const R = spec.r * lerp(1, 0.17, Math.pow(t, 0.95)) * rng.float(0.94, 1.06);
    const th = Math.max((span / nT) * (spec.tierH ?? 1.7), R * 0.85);
    const [ox, oz] = off(y0);
    tier(needles, snow, thin, { y0, R, th, ox, oz, t, k }, spec, rng);
    tierInfo.push({ y0, R, th });
  }
  // the top spike and its snow hat
  {
    const yt = h - span * 0.1;
    const [ox, oz] = off(yt);
    tier(needles, snow, thin, { y0: yt, R: spec.r * 0.1, th: span * 0.13, ox, oz, t: 1, k: nT, spike: true }, { ...spec, lobes: 5, jag: 0.2, ragged: 0 }, rng);
  }
  crownHeights(needles);
  return { bark, needles, snow, thin, height: h + span * 0.03, r: spec.r, clear, tiers: tierInfo };
}

/**
 * One tier: a skirt of needles (a bent cone with a lobed, drooping, serrated rim, a lip under the rim so the edge has
 * thickness, and a dark underside) and its snow cap (a shell over the upper part that reaches out along each tip as a
 * rounded pad, thick on top, with a rounded lip that hangs a little over the needles).
 */
function tier(geo, snowGeo, thinGeo, { y0, R, th, ox, oz, t, k, spike = false }, spec, rng) {
  const lobes = Math.max(5, Math.round((spec.lobes ?? 9) * lerp(1, 0.55, t)));
  const n = lobes * 2;
  const droop = (spec.droop ?? 0.22) * th;
  const jag = spec.jag ?? 0.26;
  const rot = rng.float(0, TAU);
  const lv = rng.float(-0.03, 0.03);
  const apexY = y0 + th;
  const midY = y0 + th * 0.47;
  const slope = th / R;
  // look round 4 (R4-F1): the low tiers are wide, flat cones, so their needles faced the sky and in sun washed out to
  // a pale grey-green skirt with none of the needle ramp's darks; they now shade as steeply as the upper tiers (a
  // side-lit cone: a sunny side and a shade side, the gaps under the caps dark), and their rims sit a step lower
  const nSlope = Math.max(slope, 1.9);
  const lowK = spike ? 0 : 0.07 * (1 - t);
  const nrm = (a, up) => {
    const x = Math.cos(a) * nSlope, z = Math.sin(a) * nSlope;
    const l = Math.hypot(x, up, z);
    return [x / l, up / l, z / l];
  };
  // the samples round the rim: tips (even) and notches (odd)
  const S = [];
  for (let i = 0; i < n; i++) {
    const tip = i % 2 === 0;
    const a = rot + (i / n) * TAU + (tip ? rng.float(-0.07, 0.07) : 0);
    let rr = R * (tip ? rng.float(0.92, 1.08) : 1 - jag * rng.float(0.7, 1.2));
    // the old pines: now and then a short or broken branch
    if (tip && spec.ragged && rng.chance(spec.ragged * 0.35)) rr *= rng.float(0.62, 0.82);
    const yr = y0 + (tip ? -droop * rng.float(0.6, 1.3) : droop * 0.3);
    S.push({ a, rr, yr, tip });
  }
  // needles
  const apex = geo.v(ox, apexY, oz, 0, 1, 0, lv + 0.03, 0);
  const mid = [], rim = [], low = [];
  for (const s of S) {
    const ca = Math.cos(s.a), sa = Math.sin(s.a);
    mid.push(geo.v(ox + ca * s.rr * 0.55, midY, oz + sa * s.rr * 0.55, ...nrm(s.a, 1.15), lv - lowK * 0.5, 0));
    rim.push(geo.v(ox + ca * s.rr, s.yr, oz + sa * s.rr, ...nrm(s.a, s.tip ? 0.85 : 1.1), lv - 0.02 - lowK, 0));
    // the lip under the rim, in the deep blue shade (ramp2)
    low.push(geo.v(ox + ca * s.rr * 0.9, s.yr - th * 0.12, oz + sa * s.rr * 0.9, ca * 0.6, -0.8, sa * 0.6, lv - 0.22, 1));
  }
  const under = geo.v(ox, y0 + th * 0.05, oz, 0, -1, 0, lv - 0.34, 1);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    geo.tri(apex, mid[j], mid[i]);
    geo.tri(mid[i], mid[j], rim[j]);
    geo.tri(mid[i], rim[j], rim[i]);
    geo.tri(rim[i], rim[j], low[j]);
    geo.tri(rim[i], low[j], low[i]);
    geo.tri(low[i], low[j], under);
  }

  // ---- the snow cap ----
  if (!snowGeo) return;
  // needle surface height along sample s at a share f of its radius (the same bent cone as above)
  const yN = (s, f) => (f <= 0.55 ? lerp(apexY, midY, f / 0.55) : lerp(midY, s.yr, (f - 0.55) / 0.45));
  // twice as many samples as the rim (each tip a rounded pad): tip, shoulder, notch, shoulder
  const m = n * 2;
  const T0 = spike ? clamp(0.08 + R * 0.5, 0.08, 0.16) : (spec.snowT ?? clamp(0.1 + R * 0.05, 0.12, 0.3));
  const capTip = (spec.capTip ?? 0.9) * (spike ? 1.05 : 1);
  const capNotch = (spec.capNotch ?? 0.64) * (spike ? 1.1 : 1);
  const seedN = rng.float(0, 100);
  // Look round 1 (F2): every pad was the same full lozenge, so a stand read as an argyle. Now each pad (one per tip)
  // has its own fill: most full but of mixed length and thickness, some short, some gone (pulled back under the
  // tier above, so the dark needles show between the pads), and now and then two full pads merge into one long
  // drift across their notch. The wind comes from the model's -x (flora-place.js turns every pine so that side faces
  // the north-west wind): pads on that side are thinner, shorter or gone more often. Each tier has its own cover too.
  const nP = n / 2;
  const cover = spike ? 1 : clamp(rng.float(0.78, 1.14) - (spec.ragged ? 0.1 : 0), 0, 1);
  const padF = [], padT = [];
  for (let q = 0; q < nP; q++) {
    const wind = spike ? 0 : Math.max(0, -Math.cos(S[q * 2].a)); // 1 facing the wind
    const pGone = spike ? 0 : 0.04 + 0.28 * wind + 0.32 * (1 - cover);
    const pShort = spike ? 0 : 0.16 + 0.2 * wind;
    const r = rng.next();
    padF[q] = r < pGone ? rng.float(0.34, 0.46) : r < pGone + pShort ? rng.float(0.62, 0.8) : rng.float(0.93, 1.06);
    padT[q] = rng.float(0.8, 1.28) * (1 - 0.3 * wind) * (padF[q] < 0.5 ? 0.75 : 1);
  }
  // the notch after pad q: a dip between the pads (deeper beside a short or gone pad, so the needles show), or a merge
  const notchF = [];
  for (let q = 0; q < nP; q++) {
    const a = padF[q], b = padF[(q + 1) % nP];
    const merge = !spike && a > 0.87 && b > 0.87 && rng.chance(0.28);
    notchF[q] = merge ? (capTip / capNotch) * rng.float(0.78, 0.9) : Math.min(rng.float(0.94, 1.1), (a + b) * 0.5 + 0.12);
  }
  const C = [];
  for (let j = 0; j < m; j++) {
    const i0 = Math.floor(j / 2) % n, i1 = (i0 + 1) % n;
    const s0 = S[i0], s1 = S[i1];
    const half = j % 2 === 1;
    // the angle and the needle line here (between two rim samples: their mean)
    let a1 = s1.a;
    if (a1 < s0.a) a1 += TAU;
    const a = half ? (s0.a + a1) / 2 : s0.a;
    const s = half ? { rr: (s0.rr + s1.rr) / 2, yr: (s0.yr + s1.yr) / 2 } : s0;
    // how far the cap reaches: out to the tip's end on a tip, back on a notch, between on the shoulders
    const kind = j % 4; // 0 tip, 1 shoulder, 2 notch, 3 shoulder (sample 0 is always a tip)
    const q0 = Math.floor(j / 4) % nP; // the pad of the tip at j - kind
    const pad = kind === 3 ? (q0 + 1) % nP : q0; // the pad this sample belongs to (a notch: the one before it)
    // (the shoulders reach nearly as far as the tip, so a full pad has a blunt, rounded front, not a point)
    const reach = kind === 0 ? capTip * padF[pad] * rng.float(0.96, 1.03)
      : kind === 2 ? capNotch * notchF[pad] * rng.float(0.94, 1.06)
      : capTip * padF[pad] * rng.float(0.95, 1.0);
    const lump = 0.72 + 0.56 * vnoise(Math.cos(a) * 2.3 + seedN, Math.sin(a) * 2.3 + k * 1.7, 41);
    const pt = kind === 2 ? (padT[pad] + padT[(pad + 1) % nP]) * 0.5 : padT[pad];
    const T = T0 * lump * pt * (kind === 0 ? 1.08 : kind === 2 ? 0.85 : 1);
    C.push({ a, s, f: clamp(reach, 0.3, 1.0), T });
  }
  // the full cap, and the thin one a pine wears after it has shaken its snow off (or on the wind-scoured ones): the
  // same lumps from the same samples, thinner, and about half the pads gone (pulled back under the tier above, so
  // the dark needles show where they were)
  const keep = [];
  // (every other pad, so about half of them face the camera whichever way the pine is turned, and a few more)
  for (let q = 0; q < n / 2; q++) keep.push(spike || (q + k) % 2 === 0 || rng.chance(0.2));
  shell(snowGeo, false);
  if (thinGeo) shell(thinGeo, true);

  function shell(g, thin) {
    const thickK = thin ? 0.75 : 1;
    const cTop = g.v(ox, apexY + T0 * 0.75 * thickK, oz, 0, 1, 0, 0.03, 0);
    const r1 = [], r2 = [], r3 = [];
    C.forEach((c, j) => {
      const ca = Math.cos(c.a), sa = Math.sin(c.a);
      // the pad this sample belongs to (each tip's pad spans its two shoulders)
      const q = Math.round(j / 4) % (n / 2);
      const fk = !thin ? 1 : keep[q] ? 0.95 : 0.48;
      const f2 = Math.max(0.28, c.f * fk), f1 = f2 * 0.5;
      const T = c.T * thickK;
      const R1 = f1 * c.s.rr, R2 = f2 * c.s.rr;
      // the upper shell: the needle line plus the thickness, a little bumpy
      const up1 = nrm(c.a, 2.2);
      r1.push(g.v(ox + ca * R1, yN(c.s, f1) + T, oz + sa * R1, ...up1, 0.02, 0));
      // the rounded edge, a touch outside the needles (the overhang)
      const e = nrm(c.a, 1.0);
      r2.push(g.v(ox + ca * R2 * 1.04, yN(c.s, f2) + T * 0.72, oz + sa * R2 * 1.04, e[0] * 1.2, e[1] * 0.8, e[2] * 1.2, 0, 0));
      // the lip hanging over the needles below it (it tucks back in under the edge)
      r3.push(g.v(ox + ca * R2 * 1.02, yN(c.s, Math.min(1, f2 * 1.02)) - T * 0.45, oz + sa * R2 * 1.02, ca * 0.85, -0.35, sa * 0.85, -0.06, 0));
    });
    for (let i = 0; i < m; i++) {
      const j = (i + 1) % m;
      g.tri(cTop, r1[j], r1[i]);
      g.quad(r1[i], r1[j], r2[j], r2[i]);
      g.quad(r2[i], r2[j], r3[j], r3[i]);
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// shrubs

/** the normal of an ellipsoid mound (leans up a little so the sky lights the top) */
const moundN = (crown) => (x, y, z, out) => {
  out.set(x / (crown.rx * crown.rx), (y - crown.cy) / (crown.ry * crown.ry) + 0.08 / crown.ry, z / (crown.rz * crown.rz));
  return out.normalize();
};

/**
 * A squat juniper: a low spreading mound of overlapping leaf clusters (one on top, a ring round the sides, a few low
 * ones reaching out along the ground), lit as one mass. w = half width, h = height.
 */
export function juniper(seed, w = 1.0, h = 0.6) {
  const rng = new Rng(seed * 7919 + 31);
  const leaves = new Geo();
  const crown = { cy: h * 0.38, rx: w, rz: w * rng.float(0.75, 0.92), ry: h * 0.62 };
  const cn = moundN(crown);
  const r = Math.min(0.36, w * 0.32);
  // a couple of humps on top (off centre, so the mound is lopsided)
  const nt = rng.int(1, 2);
  for (let i = 0; i < nt; i++) {
    const p = V(rng.float(-0.3, 0.3) * w, h - r * rng.float(0.7, 0.95), rng.float(-0.25, 0.25) * w);
    cluster(leaves, p, r * rng.float(1.1, 1.3), { axis: V(0, 1, 0), squash: 0.55, lump: 0.26, seed: rng.float(0, 100), canopyN: cn, k: 0.55, light: 0.02, blend: rng.chance(0.35) ? 1 : 0 });
  }
  // the sides, uneven
  const n = rng.int(6, 8);
  const a0 = rng.float(0, TAU);
  for (let i = 0; i < n; i++) {
    const a = a0 + (i / n) * TAU + rng.float(-0.35, 0.35);
    const d = rng.float(0.45, 0.78);
    const p = V(Math.cos(a) * w * d, h * rng.float(0.25, 0.55), Math.sin(a) * crown.rz * d);
    cluster(leaves, p, r * rng.float(0.9, 1.25), { axis: cn(p.x, p.y, p.z, V()), squash: 0.55, lump: 0.26, seed: rng.float(0, 100), canopyN: cn, k: 0.5, light: rng.float(-0.06, 0.03), blend: rng.chance(0.35) ? 1 : 0 });
  }
  // low branches creeping out over the snow
  const nl = rng.int(3, 4);
  for (let i = 0; i < nl; i++) {
    const a = a0 + rng.float(0, TAU);
    const p = V(Math.cos(a) * w * rng.float(0.85, 1.1), h * 0.14, Math.sin(a) * crown.rz * rng.float(0.85, 1.1));
    cluster(leaves, p, r * rng.float(0.6, 0.85), { axis: V(0, 1, 0), squash: 0.45, lump: 0.22, seed: rng.float(0, 100), canopyN: cn, k: 0.45, light: -0.06, blend: 0, low: true });
  }
  crownHeights(leaves);
  return { leaves, h, w };
}

/**
 * A dwarf rhododendron poking out of the snow: a few woody stems, each ending in a rosette of long leathery leaves
 * that droop in the cold (a dark leaf mound at the heart, leaves splayed round it; a share bronze, ramp2), with the
 * stems on ramp2 too (dark and warm). w = spread (metres from the middle).
 */
export function rhodo(seed, w = 0.7) {
  const rng = new Rng(seed * 6007 + 3);
  const g = new Geo();
  const n = rng.int(3, 5);
  for (let i = 0; i < n; i++) {
    const a = rng.float(0, TAU);
    const d = i === 0 ? rng.float(0, 0.08) : w * rng.float(0.45, 1.0);
    const hx = Math.cos(a) * d, hz = Math.sin(a) * d;
    const hy = rng.float(0.4, 0.7) * (i === 0 ? 1.1 : 1);
    // the stem
    tube(g, [V(hx * 0.3, -0.1, hz * 0.3), V(hx * 0.8, hy * 0.6, hz * 0.8), V(hx, hy - 0.04, hz)], [0.05, 0.035, 0.028], { sides: 3, cap: false, light: -0.12, blend: 1 });
    // the rosette's dark heart
    cluster(g, V(hx, hy, hz), rng.float(0.15, 0.2), { squash: 0.55, lump: 0.15, seed: rng.float(0, 100), low: true, light: -0.04, blend: 0 });
    // the leaves: long and narrow, splayed and drooping (each a pointed strip of two faces, normals up and out)
    const nl = rng.int(7, 9);
    const la = rng.float(0, TAU);
    for (let k = 0; k < nl; k++) {
      const b = la + (k / nl) * TAU + rng.float(-0.25, 0.25);
      const cb = Math.cos(b), sb = Math.sin(b);
      const L = rng.float(0.32, 0.44);
      const wd = L * 0.22;
      const droop = rng.float(0.1, 0.2);
      const bronze = rng.chance(0.22) ? 1 : 0;
      const lt = rng.float(-0.04, 0.05);
      const nx = cb * 0.45, nz = sb * 0.45, ny = 0.9;
      const base = g.v(hx + cb * 0.04, hy + 0.02, hz + sb * 0.04, nx, ny, nz, lt - 0.03, bronze);
      const l1 = g.v(hx + cb * L * 0.5 - sb * wd, hy + 0.02 - droop * 0.3, hz + sb * L * 0.5 + cb * wd, nx, ny, nz, lt, bronze);
      const r1 = g.v(hx + cb * L * 0.5 + sb * wd, hy + 0.02 - droop * 0.3, hz + sb * L * 0.5 - cb * wd, nx, ny, nz, lt, bronze);
      const tip = g.v(hx + cb * L, hy - droop, hz + sb * L, cb * 0.7, 0.6, sb * 0.7, lt + 0.03, bronze);
      g.quad(base, r1, tip, l1);
    }
  }
  crownHeights(g);
  return { leaves: g };
}

/**
 * Moss and lichen crusts for the foot of a boulder: three to five flat, lumpy cushions in a loose patch (ramp:
 * lichen, the lit tops greyer and paler), lying low so the snow round them half covers them.
 */
export function mossPatch(seed, w = 0.45) {
  const rng = new Rng(seed * 5153 + 17);
  const g = new Geo();
  const n = rng.int(3, 5);
  for (let i = 0; i < n; i++) {
    const a = rng.float(0, TAU), d = i === 0 ? 0 : w * rng.float(0.4, 1.0);
    const r = rng.float(0.1, 0.17) * (i === 0 ? 1.3 : 1);
    cluster(g, V(Math.cos(a) * d, r * 0.3, Math.sin(a) * d), r, { squash: 0.6, lump: 0.3, seed: rng.float(0, 100), low: true, light: rng.float(-0.05, 0.05), blend: rng.chance(0.4) ? 1 : 0 });
  }
  return g;
}

// ---------------------------------------------------------------------------------------------------------------
// dry grass

/**
 * A tuft of dry winter grass through the snow: 7 to 12 straw and grey-olive blades leaning downwind (towards angle
 * lean in the model's own frame; instance these without rotation so every tuft leans the same way), now and then a
 * pale seed stalk. Splat ramps: 0 straw, 1 strawGrey, 2 strawPale, 3 strawRust.
 */
export function dryTuft(seed, lean = 0) {
  const rng = new Rng(seed * 4099 + 11);
  const g = new Geo();
  const n = rng.int(10, 15);
  for (let i = 0; i < n; i++) {
    const a = rng.float(0, TAU);
    const d = rng.float(0.0, 0.18);
    const r = rng.next();
    g.ramp(r < 0.5 ? 0 : r < 0.85 ? 1 : r < 0.93 ? 2 : 3);
    const ang = lean + rng.float(-0.9, 0.9);
    blade(g, Math.cos(a) * d, Math.sin(a) * d, rng.float(0.3, 0.62), 0.09, rng.float(0.1, 0.28), ang, rng.float(-0.05, 0.05));
  }
  const ns = rng.chance(0.55) ? rng.int(1, 2) : 0;
  for (let i = 0; i < ns; i++) {
    g.ramp(2);
    const ang = lean + rng.float(-0.5, 0.5);
    const h = rng.float(0.5, 0.66);
    const lx = Math.cos(ang) * 0.12, lz = Math.sin(ang) * 0.12;
    blade(g, 0, 0, h, 0.07, 0.12, ang, 0.04);
    gem(g, lx, h - 0.03, lz, 0.028, 0.07, 0.08);
  }
  return g;
}

// ---------------------------------------------------------------------------------------------------------------
// dead wood

/** A snag: a dead pine, silver-grey, a broken jagged top, short drooping branch stubs (snow lands on them). */
export function snag(seed, h = 4.5, r = 0.2) {
  const rng = new Rng(seed * 3301 + 5);
  const wood = new Geo();
  const la = rng.float(0, TAU), lean = rng.float(0.05, 0.25);
  const top = V(Math.cos(la) * lean, h, Math.sin(la) * lean);
  const pts = smoothPath([V(0, -0.35, 0), V(0, h * 0.3, 0), V(top.x * 0.45, h * 0.65, top.z * 0.45), top], 2);
  // the warm cracks (ramp2) run up the trunk in a few streaks
  tube(wood, pts, pts.map((p, i) => r * lerp(1.15, 0.55, i / (pts.length - 1))), { sides: 7, rough: 0.14, light: -0.02, blend: (t, j) => (j % 3 === 0 ? 0.8 : 0), cap: false });
  // the broken top: a few splinters
  for (let i = 0; i < 3; i++) {
    const a = rng.float(0, TAU);
    const b = V(top.x + Math.cos(a) * r * 0.3, h - 0.02, top.z + Math.sin(a) * r * 0.3);
    tube(wood, [b, V(b.x + Math.cos(a) * 0.04, h + rng.float(0.15, 0.4), b.z + Math.sin(a) * 0.04)], [r * 0.28, 0.015], { sides: 3, cap: true, light: 0.04 });
  }
  // root flare
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + rng.float(-0.3, 0.3);
    const ca = Math.cos(a), sa = Math.sin(a);
    tube(wood, [V(0, 0.3, 0), V(ca * r * 1.5, 0.05, sa * r * 1.5), V(ca * r * 2.6, -0.1, sa * r * 2.6)], [r * 0.55, r * 0.35, 0.03], { sides: 4, cap: true, light: -0.04 });
  }
  // branch stubs: whorls up the trunk, drooping, shorter towards the top
  const nw = Math.max(4, Math.round(h / 0.7));
  for (let k = 1; k < nw; k++) {
    const y = h * (0.25 + 0.7 * (k / nw));
    const f = y / h;
    const nb = rng.int(2, 3);
    for (let b = 0; b < nb; b++) {
      if (rng.chance(0.2)) continue;
      const a = rng.float(0, TAU);
      const len = rng.float(0.45, 1.2) * (1.15 - f * 0.65);
      const cx = top.x * f * f, cz = top.z * f * f;
      const p0 = V(cx + Math.cos(a) * r * 0.5, y, cz + Math.sin(a) * r * 0.5);
      const p1 = V(cx + Math.cos(a) * (r + len), y - len * rng.float(0.1, 0.5), cz + Math.sin(a) * (r + len));
      tube(wood, [p0, p1], [r * 0.3, 0.025], { sides: 4, cap: true, light: 0.05 });
    }
  }
  return { wood, h };
}

/**
 * A fallen pine lying along x: a weathered trunk with a few broken stubs and a torn root plate at one end, and a
 * blanket of snow along its top (an explicit shell, thick, with a rounded rim that hangs down the sides a little).
 */
export function fallenLog(seed, len = 4, r = 0.3) {
  const rng = new Rng(seed * 2203 + 9);
  const wood = new Geo();
  const ends = new Geo();
  const snow = new Geo();
  const pts = [];
  const n = 8;
  for (let i = 0; i <= n; i++) pts.push(V(-len / 2 + (len * i) / n, r * 0.85 + rng.float(-0.02, 0.02), rng.float(-0.03, 0.03)));
  const radii = pts.map((_, i) => r * (1.05 - (i / n) * 0.3));
  tube(wood, pts, radii, { sides: 9, cap: false, rough: 0.1, blend: (t, j) => (j % 4 === 1 ? 0.7 : 0) });
  // broken stubs
  for (let i = 0; i < 3; i++) {
    const x = rng.float(-0.3, 0.4) * len;
    const a = rng.float(-0.6, 0.6) + (rng.chance(0.5) ? 0 : Math.PI);
    const y = r * 0.85;
    tube(wood, [V(x, y + Math.cos(a) * r * 0.6, Math.sin(a) * r * 0.9), V(x + 0.12, y + Math.cos(a) * (r + 0.35), Math.sin(a) * (r + 0.45))], [r * 0.22, 0.03], { sides: 3, cap: true });
  }
  // the root plate at the -x end: a ragged disc standing up, with a few root ends sticking out
  {
    const c = V(-len / 2 - 0.05, r * 0.95, 0);
    const R = r * 2.4;
    const ring = [];
    const mid = ends.v(c.x - 0.06, c.y, c.z, -1, 0, 0, 0.06, 1);
    const k = 11;
    for (let j = 0; j < k; j++) {
      const a = (j / k) * TAU;
      const rr = R * rng.float(0.75, 1.05);
      ring.push(ends.v(c.x, Math.max(-0.05, c.y + Math.cos(a) * rr), c.z + Math.sin(a) * rr, -0.8, Math.cos(a) * 0.3, Math.sin(a) * 0.5, -0.06, 1));
    }
    for (let j = 0; j < k; j++) ends.tri(mid, ring[(j + 1) % k], ring[j]);
    // the back of the plate (towards the trunk), dark
    const back = ends.v(c.x + 0.12, c.y, c.z, 1, 0, 0, -0.2, 1);
    for (let j = 0; j < k; j++) ends.tri(back, ring[j], ring[(j + 1) % k]);
    for (let j = 0; j < 5; j++) {
      const a = rng.float(0, TAU);
      const p0 = V(c.x, c.y + Math.cos(a) * R * 0.7, c.z + Math.sin(a) * R * 0.7);
      tube(wood, [p0, V(p0.x - rng.float(0.1, 0.3), p0.y + Math.cos(a) * 0.35, p0.z + Math.sin(a) * 0.35)], [0.05, 0.015], { sides: 3, cap: true, light: -0.05, blend: 1 });
    }
  }
  // the cut end at +x: a pale disc of weathered wood
  {
    const e = pts[n], rr = radii[n];
    const c = ends.v(e.x + 0.01, e.y, e.z, 1, 0, 0, 0.1, 0);
    const ring = [];
    for (let j = 0; j < 9; j++) {
      const a = (j / 9) * TAU;
      ring.push(ends.v(e.x + 0.01, e.y + Math.cos(a) * rr * 0.97, e.z + Math.sin(a) * rr * 0.97, 1, 0, 0, -0.1, 0));
    }
    for (let j = 0; j < 9; j++) ends.tri(c, ring[j], ring[(j + 1) % 9]);
  }
  // the snow blanket: a shell over the top half, thickest along the crown, with a rounded rim down the sides
  {
    const segs = 10, arc = 7;
    const rows = [];
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const x = lerp(-len / 2 + 0.05, len / 2 - 0.05, t);
      const k = Math.min(n, Math.floor(t * n));
      const p = pts[k], rr = lerp(radii[0], radii[n], t);
      const end = smoothstep(0, 0.08, t) * smoothstep(1, 0.92, t); // thins out at the ends
      const T = (0.12 + 0.06 * vnoise(x * 1.7 + seed, 3, 43)) * (0.4 + 0.6 * end);
      const row = [];
      for (let j = 0; j <= arc; j++) {
        const u = j / arc;
        const a = lerp(-1.0, 1.0, u); // from one side over the top to the other (0 = straight up)
        const thick = T * Math.cos(a * 0.9) + 0.015;
        const y = p.y + Math.cos(a) * (rr + thick) - (Math.abs(a) > 0.9 ? 0.04 : 0);
        const z = p.z + Math.sin(a) * (rr + thick * 0.8);
        row.push(snow.v(x, y, z, 0, Math.cos(a), Math.sin(a), Math.abs(a) > 0.8 ? -0.05 : 0.02, 0));
      }
      rows.push(row);
    }
    for (let i = 0; i < segs; i++) for (let j = 0; j < arc; j++) snow.quad(rows[i][j], rows[i + 1][j], rows[i + 1][j + 1], rows[i][j + 1]);
    // rounded snow ends (a cap fan each way)
    for (const [i, sx] of [[0, -1], [segs, 1]]) {
      const row = rows[i];
      const cx = snow.p[row[Math.floor(arc / 2)] * 3] + sx * 0.06;
      const c = snow.v(cx, pts[i === 0 ? 0 : n].y + 0.05, 0, sx, 0.5, 0, -0.02, 0);
      for (let j = 0; j < arc; j++) {
        if (sx < 0) snow.tri(c, row[j], row[j + 1]);
        else snow.tri(c, row[j + 1], row[j]);
      }
    }
  }
  return { wood, ends, snow, len, r };
}
