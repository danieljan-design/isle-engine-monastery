import * as THREE from 'three';
import { makeVaryingMaterial, U } from '../../engine/material.js';
import { Rng, clamp } from '../../engine/noise.js';
import { Particles } from '../../engine/particles.js';
import { hexToLinear } from '../../engine/palette.js';
import { groundFor } from '../../engine/ground.js';
import './flora-ramps.js';
import { snowPine, juniper, rhodo, dryTuft, snag, fallenLog, mossPatch } from './flora-models.js';
import { planFlora, Batch, baseHeight, WIND_DIR, compose } from './flora-place.js';
import { LAYER_SHADOW } from '../../engine/core.js';

// Plants of the Snow Monastery (flora module, DESIGN.md section 5): snow-laden pines in the two Pine Steps (dark
// blue-green serrated tiers, each under a thick cap of snow that overhangs a little; saplings to big old ones; a few
// wind-scoured with lighter caps), squat junipers and dwarf rhododendrons with dark leathery leaves through the snow,
// dry straw and grey-olive grass on the scoured pasture and the wind-swept slopes, a few dead snags and fallen logs
// under snow. Everything is instanced. Pines sway gently with the one wind (world.wind, the sky's), and shake their
// snow off (a puff, the caps thinning for a while) when the mountaineer or the yeti brushes past. Notes and the API:
// docs/monastery/flora.md.
//
// Returns (ctx.modules.flora):
//   pines: [{ x, y, z, r, h, top, col, trig, k }]   every pine: base, lowest tier radius, height, top y, collider and
//                                                    shake radii, the snow cap's standing share now (1 full)
//   trees: [{ x, y, z, top, r, kind }]               pines and snags (kind 'pine' | 'snag'), for cover and perches
//   junipers, rhodos: [{ x, y, z, r }]; snags: [{ x, y, z, h }]; logs: [{ x, y, z, ry, len }]
//   nearestPine(x, z, maxD) -> pine | null; coverFrom(x, z, fromX, fromZ, maxD) -> { x, z, pine } | null (a spot
//   behind the nearest pine as seen from (fromX, fromZ)); shake(pine | index, strength); clearGround(test)
//   window.__monasteryFlora: the same plus stats(), shakeNear(x, z), pineAt(i)

const TAU = Math.PI * 2;

// pine variants: saplings to big old ones (r = the lowest tier's radius)
const PINE_SPECS = [
  { h: 2.1, r: 0.92, tiers: 3, trunkR: 0.07, lobes: 6, droop: 0.2, jag: 0.28, tierH: 1.7, clear: 0.2, capTip: 0.86, capNotch: 0.6 },
  { h: 3.5, r: 1.3, tiers: 4, trunkR: 0.09, lobes: 7, droop: 0.2, jag: 0.28, tierH: 1.7, clear: 0.3, capTip: 0.88, capNotch: 0.62 },
  { h: 5.4, r: 1.85, tiers: 4, trunkR: 0.13, lobes: 8, droop: 0.22, jag: 0.28, tierH: 1.75, clear: 0.55, capTip: 0.9, capNotch: 0.63 },
  { h: 7.6, r: 2.45, tiers: 5, trunkR: 0.17, lobes: 9, droop: 0.22, jag: 0.28, tierH: 1.8, clear: 0.8, capTip: 0.9, capNotch: 0.64 },
  { h: 9.8, r: 3.05, tiers: 6, trunkR: 0.21, lobes: 10, droop: 0.22, jag: 0.28, tierH: 1.8, clear: 1.05, capTip: 0.9, capNotch: 0.64 },
  { h: 12.2, r: 3.6, tiers: 7, trunkR: 0.26, lobes: 10, droop: 0.24, jag: 0.3, tierH: 1.8, clear: 1.4, capTip: 0.88, capNotch: 0.62, ragged: 0.6, lean: 0.35 },
];

export async function build(ctx) {
  const { scene, world, env, layout: L, rig } = ctx;
  const t0 = performance.now();
  const T = ctx.modules?.terrain || null;
  const H = T?.heightAt || L.height;

  // ---- materials ----
  // the pines' needles, their snow caps and their trunks share one sway (same wind and windHeight), so the caps stay on
  const sway = { wind: 0.2, windHeight: 10 };
  const M = {
    // dark blue-green tiers, lit as shingled clumps (leaf cells), lighter on the sun side; no engine snow (the caps
    // carry it)
    needles: makeVaryingMaterial({ ramp: 'mflora.pine', ramp2: 'mflora.pineDeep', grain: 0.5, mottle: 0.2, mottleScale: 1.4, wrap: 0.3, sunK: 0.7, skyK: 0.22, lift: -0.02, leafCut: 0.14, ditherW: 0.12, outline: 0.7, shadowRecv: 0.6, snow: 0, ...sway, leafCells: { size: 0.62, tilt: 1.1, line: 0.3, var: 0.12, mix: 0.22 } }),
    // the caps: their upward faces take the engine's snow cover (as the roofs and rocks do), their lips and sides
    // the blue-lilac snow shade ramp
    cap: makeVaryingMaterial({ ramp: 'mflora.snowCap', grain: 0.3, mottle: 0.3, mottleScale: 1.1, wrap: 0.3, sunK: 0.55, skyK: 0.25, outline: 0.55, snow: 1, ditherW: 0.25, ...sway }),
    bark: makeVaryingMaterial({ ramp: 'mflora.pineBark', grain: 0.4, pattern: 'streaks', patternSize: [0.25, 0.7], patternAmt: 0.4, sunK: 0.5, skyK: 0.2, snow: 0, outline: 0.7, ...sway }),
    juniper: makeVaryingMaterial({ ramp: 'mflora.juniper', ramp2: 'mflora.juniperFrost', grain: 0.35, mottle: 0.2, mottleScale: 1.2, wrap: 0.45, leafCut: 0.18, wind: 0.04, windHeight: 1.2, sunK: 0.55, skyK: 0.28, ditherW: 0.12, outline: 0.65, shadowRecv: 0.6, snow: 0.4, leafCells: { size: 0.34, tilt: 0.8, line: 0.32, var: 0.12, mix: 0.3, capLift: 0.1 } }),
    rhodo: makeVaryingMaterial({ ramp: 'mflora.rhodo', ramp2: 'mflora.rhodoUnder', grain: 0.3, mottle: 0.15, wrap: 0.4, wind: 0.06, windHeight: 0.8, sunK: 0.55, skyK: 0.25, outline: 0.55, doubleSide: true, snow: 0.2 }),
    // moss and lichen crusts at the boulders' feet, half under the snow
    moss: makeVaryingMaterial({ ramp: 'mflora.lichen', ramp2: 'mflora.juniper', grain: 0.45, mottle: 0.3, wrap: 0.4, sunK: 0.5, skyK: 0.28, outline: 0.35, snow: 0.3 }),
    // dry grass: straw and grey-olive blades (no snow on them: they stand out of it). The straw ramps carry two night
    // tones under their day ones (flora-ramps.js): sunK, skyK and lift are the day's 0.45, 0.28 and 0 mapped onto the
    // longer ramps (x 5/7, plus 2/7 - 0.16 x 2/7), so by day every tuft lands on the tone it did before
    grass: makeVaryingMaterial({ splat: ['mflora.straw', 'mflora.strawGrey', 'mflora.strawPale', 'mflora.strawRust'], doubleSide: true, outline: 0, wind: 0.2, windHeight: 0.55, grain: 0.3, lift: 0.2857 - 0.16 * (2 / 7), sunK: 0.45 * (5 / 7), skyK: 0.28 * (5 / 7), snow: 0 }),
    dead: makeVaryingMaterial({ ramp: 'mflora.deadwood', ramp2: 'mflora.deadwoodWarm', grain: 0.4, pattern: 'streaks', patternSize: [0.18, 0.9], patternAmt: 0.3, sunK: 0.55, skyK: 0.3, lift: 0.04, outline: 0.6, snow: 0.8 }),
    logEnd: makeVaryingMaterial({ ramp: 'mflora.logEnd', ramp2: 'mflora.deadwoodWarm', grain: 0.4, sunK: 0.45, skyK: 0.25, outline: 0.7, snow: 0.6 }),
    logSnow: makeVaryingMaterial({ ramp: 'mflora.snowCap', grain: 0.3, mottle: 0.3, mottleScale: 1.1, wrap: 0.3, sunK: 0.55, skyK: 0.25, outline: 0.5, snow: 1, ditherW: 0.25 }),
  };
  const swayMats = [M.needles, M.cap, M.bark];
  const shrubMats = [M.juniper, M.rhodo, M.grass];
  const grassSunK = M.grass.uniforms.uSunK?.value ?? 0.45, grassLift = M.grass.uniforms.uLift?.value ?? 0;
  const grassSkyK = M.grass.uniforms.uSkyK?.value ?? 0.2, grassSpeckle = M.grass.uniforms.uSpeckle?.value ?? 1;
  const windBase = new Map([...swayMats, ...shrubMats].map((m) => [m, m.uniforms.uWindAmt?.value ?? 0]));

  // ---- models ----
  const pineModels = PINE_SPECS.map((spec, v) => {
    const m = snowPine(spec, 11 + v * 7);
    return { m, bark: m.bark.build(), needles: m.needles.build(), snow: m.snow.build(), thin: m.thin.build(), r: spec.r, h: m.height, tris: m.bark.tris + m.needles.tris + m.snow.tris };
  });
  const junModels = [0, 1, 2].map((v) => juniper(300 + v, [0.8, 1.05, 1.3][v], [0.5, 0.62, 0.72][v]).leaves.build());
  const rhoModels = [0, 1, 2].map((v) => rhodo(400 + v, 0.55 + v * 0.12).leaves.build());
  const tuftLean = Math.atan2(WIND_DIR.z, WIND_DIR.x);
  const tuftModels = [0, 1, 2, 3].map((v) => dryTuft(500 + v, tuftLean).build());
  const mossModels = [0, 1].map((v) => mossPatch(800 + v, 0.4 + v * 0.15).build());
  const snagModels = [0, 1].map((v) => snag(600 + v, 4.2 + v * 1.6, 0.18 + v * 0.05).wood.build());
  const logModel = (() => {
    const l = fallenLog(700, 4.2, 0.3);
    return { wood: l.wood.build(), ends: l.ends.build(), snow: l.snow.build(), len: l.len };
  })();

  // ---- the layout ----
  const plan = ctx.params?.get('flora') === 'lab' ? labPlan(pineModels, Number(ctx.params?.get('labry') ?? 0.3)) : planFlora(L, T, H, { pine: pineModels.map((p) => ({ r: p.r, h: p.h })) });
  const tPlan = performance.now();

  // one mesh per model and material (the whole flora is small: culling by region would only add draw calls)
  const treesB = new Batch('trees', 0);
  const smallB = new Batch('small', 0);
  const groundB = new Batch('ground', 0);
  const ground = groundFor(ctx);
  const out = { pines: [], trees: [], junipers: [], rhodos: [], snags: [], logs: [] };

  // pines
  for (const p of plan.pines) {
    const md = pineModels[p.v];
    const y = baseHeight(H, p.x, p.z, Math.min(1.2, p.r * 0.25)) - 0.15;
    const item = { x: p.x, y, z: p.z, ry: p.ry, s: p.s, light: p.light };
    treesB.add(md.bark, M.bark, item, { tag: 'bark' });
    treesB.add(md.needles, M.needles, item, { tag: 'needles' });
    // the full cap is instanced for every pine (at zero scale while it wears the thin one); the thin caps are drawn
    // only for the pines wearing them (thinMeshes, below)
    const full = p.k > 0;
    const cap = treesB.add(md.snow, M.cap, { ...item, light: 0, sx: full ? 1 : 0, sy: full ? 1 : 0, sz: full ? 1 : 0 }, { tag: 'caps' });
    const thin = { ...item, light: 0 };
    const col = clamp(p.r * 0.4, 0.3, 1.5);
    world.addCollider({ x: p.x, z: p.z, r: col });
    ground.add({ x: p.x, z: p.z, rx: p.r * 0.55, rz: p.r * 0.5, strength: 0.45, lean: 0.3 });
    const top = y + md.h * p.s;
    out.pines.push({ x: p.x, y, z: p.z, r: p.r, h: md.h * p.s, top, col, trig: p.r * 0.55 + 0.9, k: p.k, k0: p.k, v: p.v, s: p.s, cap, thin, coolT: 0, backT: 0, dirty: false });
    out.trees.push({ x: p.x, y, z: p.z, top, r: p.r, kind: 'pine' });
  }
  // snags
  for (const p of plan.snags) {
    const y = baseHeight(H, p.x, p.z, 0.3) - 0.12;
    smallB.add(snagModels[p.v], M.dead, { x: p.x, y, z: p.z, ry: p.ry, s: p.s }, { tag: 'snag' });
    world.addCollider({ x: p.x, z: p.z, r: 0.3 });
    const h = (4.2 + p.v * 1.6) * p.s;
    out.snags.push({ x: p.x, y, z: p.z, h });
    out.trees.push({ x: p.x, y, z: p.z, top: y + h, r: 0.6, kind: 'snag' });
  }
  // fallen logs
  for (const p of plan.logs) {
    const y = Math.min(p.y ?? H(p.x, p.z), H(p.x, p.z)) - 0.14;
    const item = { x: p.x, y, z: p.z, ry: p.ry, rz: p.rx };
    smallB.add(logModel.wood, M.dead, item, { tag: 'log' });
    smallB.add(logModel.ends, M.logEnd, item, { tag: 'log' });
    smallB.add(logModel.snow, M.logSnow, item, { tag: 'logSnow' });
    world.addCollider({ x: p.x, z: p.z, hw: logModel.len / 2, hd: 0.35, ry: -p.ry });
    ground.add({ x: p.x, z: p.z, rx: logModel.len / 2 + 0.2, rz: 0.55, ry: p.ry, box: true, strength: 0.5 });
    out.logs.push({ x: p.x, y, z: p.z, ry: p.ry, len: logModel.len });
  }
  // junipers and rhododendrons
  for (const p of plan.junipers) {
    const y = baseHeight(H, p.x, p.z, 0.6 * p.s) - 0.1;
    smallB.add(junModels[p.v], M.juniper, { x: p.x, y, z: p.z, ry: p.ry, s: p.s, light: p.light }, { tag: 'juniper' });
    world.addCollider({ x: p.x, z: p.z, r: 0.45 * p.s });
    out.junipers.push({ x: p.x, y, z: p.z, r: (0.85 + (p.v % 2) * 0.3) * p.s });
  }
  for (const p of plan.rhodos) {
    const y = H(p.x, p.z) - 0.12;
    smallB.add(rhoModels[p.v], M.rhodo, { x: p.x, y, z: p.z, ry: p.ry, s: p.s, light: p.light }, { tag: 'rhodo', castShadow: false });
    out.rhodos.push({ x: p.x, y, z: p.z, r: 0.5 * p.s });
  }
  for (const p of plan.moss) {
    smallB.add(mossModels[p.v], M.moss, { x: p.x, y: H(p.x, p.z) - 0.06, z: p.z, ry: p.ry, s: p.s, light: p.light }, { tag: 'moss', castShadow: false });
  }
  // dry grass (no rotation: every tuft leans downwind)
  for (const p of plan.tufts) {
    groundB.add(tuftModels[p.v], M.grass, { x: p.x, y: H(p.x, p.z) - 0.04, z: p.z, ry: 0, s: p.s, light: p.light }, { tag: 'grass', castShadow: false });
  }

  treesB.build(scene);
  smallB.build(scene);
  groundB.build(scene);
  // the thin caps: one mesh per pine variant, holding only the pines that wear one now (count changes at run time)
  const thinOf = pineModels.map(() => []);
  const thinMeshes = pineModels.map((md, v) => {
    const n = Math.max(1, out.pines.filter((p) => p.v === v).length);
    const m = new THREE.InstancedMesh(md.thin, M.cap, n);
    m.name = 'flora:trees:thinCaps';
    m.count = 0;
    m.frustumCulled = false;
    m.layers.enable(LAYER_SHADOW);
    m.userData.floraTag = 'caps';
    scene.add(m);
    return m;
  });
  const refillThin = (v) => {
    const m = thinMeshes[v], list = thinOf[v];
    for (let i = 0; i < list.length; i++) m.setMatrixAt(i, compose(list[i].thin));
    m.count = list.length;
    m.instanceMatrix.needsUpdate = true;
  };
  for (const p of out.pines) if (p.k <= 0) thinOf[p.v].push(p);
  pineModels.forEach((_, v) => refillThin(v));
  const capMeshes = [...treesB.byTag('caps'), ...thinMeshes];
  // a cap mesh's bounds were measured with its hidden instances at zero scale: the caps swap at run time, so they
  // are never culled by those bounds (a handful of meshes)
  for (const m of capMeshes) m.frustumCulled = false;
  const logSnow = smallB.byTag('logSnow');
  const grassMeshes = groundB.byTag('grass');
  const rhodoMeshes = smallB.byTag('rhodo');

  // ---- the snow puffs ----
  const puffs = new Particles({ capacity: 600, lit: 1, name: 'flora:puffs' });
  puffs.points.renderOrder = 2;
  scene.add(puffs.points);
  const SNOW = [hexToLinear('#dfe4ea'), hexToLinear('#c4ccd8'), hexToLinear('#a7b1c4')];
  const E = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 1, size: 1, color: SNOW[0], glow: 0, gravity: 3.2, drag: 1.6, shape: 0 };
  const prng = new Rng(9091); // the puffs' own stream (the layout never draws from it)
  const windNow = () => world.wind || ctx.modules?.sky?.wind || null;
  const _w = new THREE.Vector3();

  /** a clump of n bits of powder falling off a tier of pine p (strength 0..1 spreads it) */
  function dropFrom(p, n, spread = 1) {
    const md = pineModels[p.v];
    const tiers = md.m.tiers;
    const w = windNow();
    const wx = w ? w.dir.x * w.strength(p.y + 4) : 0.2, wz = w ? w.dir.z * w.strength(p.y + 4) : 0.1;
    for (let i = 0; i < n; i++) {
      const t = tiers[Math.min(tiers.length - 1, Math.floor(prng.next() * prng.next() * tiers.length * 1.4))];
      const a = prng.float(0, TAU);
      const rr = t.R * p.s * prng.float(0.55, 1.0);
      E.x = p.x + Math.cos(a) * rr;
      E.z = p.z + Math.sin(a) * rr;
      E.y = p.y + (t.y0 + t.th * prng.float(0.05, 0.35)) * p.s;
      const out = prng.float(0.1, 0.7) * spread;
      E.vx = Math.cos(a) * out + wx * prng.float(0.4, 1.2);
      E.vz = Math.sin(a) * out + wz * prng.float(0.4, 1.2);
      E.vy = prng.float(-0.4, 0.6) * spread;
      E.life = prng.float(0.9, 1.9);
      E.size = prng.chance(0.25) ? 2 : 1;
      E.color = SNOW[prng.int(0, 2)];
      E.gravity = prng.float(2.2, 4.2);
      E.drag = prng.float(1.2, 2.4);
      puffs.emit(E);
    }
  }

  /** wear the full cap (k 1) or the thin one (k 0) */
  function setCap(p, k) {
    const f = k > 0 ? 1 : 0;
    if ((p.k > 0 ? 1 : 0) === f && p.k === k) return;
    p.k = k;
    treesB.setMatrix(p.cap, f, f, f, 0);
    const list = thinOf[p.v], i = list.indexOf(p);
    if (f === 0 && i < 0) list.push(p);
    if (f === 1 && i >= 0) list.splice(i, 1);
    refillThin(p.v);
  }

  /** shake pine p (or its index): a puff of snow, and the full cap gives way to the thin one for a while */
  function shake(p, strength = 1) {
    if (typeof p === 'number') p = out.pines[p];
    if (!p) return false;
    const full = p.k > 0;
    dropFrom(p, Math.round((14 + p.r * 12) * (0.4 + 0.6 * strength) * (full ? 1 : 0.35)), 0.6 + 0.6 * strength);
    if (full) setCap(p, 0);
    p.coolT = 2.5;
    // the snow builds back after a while (see update: never while you watch, unless it is snowing)
    p.backT = 50 + prng.float(0, 30);
    world.emit?.('flora', { what: 'shake', x: p.x, y: p.y + p.h * 0.4, z: p.z, size: p.r, full, source: 'flora' });
    return true;
  }

  const nearestPine = (x, z, maxD = Infinity) => {
    let best = null, bd = maxD;
    for (const p of out.pines) {
      const d = Math.hypot(p.x - x, p.z - z) - p.col;
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  };
  /** a spot behind the nearest pine as seen from (fromX, fromZ): for a creature hiding from someone */
  const coverFrom = (x, z, fromX, fromZ, maxD = 10) => {
    let best = null, bd = Infinity;
    for (const p of out.pines) {
      if (p.r < 1.2) continue; // saplings hide nothing
      const d = Math.hypot(p.x - x, p.z - z);
      if (d > maxD || d >= bd) continue;
      bd = d;
      best = p;
    }
    if (!best) return null;
    const dx = best.x - fromX, dz = best.z - fromZ, l = Math.hypot(dx, dz) || 1;
    const back = best.col + 0.9;
    return { x: best.x + (dx / l) * back, z: best.z + (dz / l) * back, pine: best };
  };

  /** hide the ground cover (grass, rhododendrons) where test(x, z) is true (a prop built later stands there) */
  const clearGround = (test) => {
    let hidden = 0;
    for (const m of [...grassMeshes, ...rhodoMeshes]) {
      const a = m.instanceMatrix.array;
      let hit = false;
      for (let i = 0, o = 0; i < m.count; i++, o += 16) {
        if (a[o] === 0 && a[o + 5] === 0 && a[o + 10] === 0) continue;
        if (!test(a[o + 12], a[o + 14])) continue;
        for (let k = 0; k < 11; k++) a[o + k] = 0;
        hit = true;
        hidden++;
      }
      if (hit) m.instanceMatrix.needsUpdate = true;
    }
    return hidden;
  };

  // ---- per frame ----
  let shown = '';
  let matT = 0;
  let clumpT = 6;
  let gustDrop = 0;
  const actors = [{ x: 0, z: 0, on: false, pad: 0 }, { x: 0, z: 0, on: false, pad: 0.6 }];
  world.on?.((type, data) => {
    if (type === 'gust' && (data ?? 0) > 0.6) gustDrop = 2 + Math.round((data ?? 0.6) * 2);
  });
  const timing = { ms: 0, n: 0 };

  function readActors() {
    const pl = ctx.controls?.player || ctx.modules?.characters?.controls?.player || null;
    const a0 = actors[0];
    a0.on = !!pl?.pos;
    if (a0.on) { a0.x = pl.pos.x; a0.z = pl.pos.z; }
    const yeti = ctx.modules?.life?.yeti;
    const a1 = actors[1];
    const st = yeti?.st;
    a1.on = !!st && Number.isFinite(st.x);
    if (a1.on) { a1.x = st.x; a1.z = st.z; }
  }

  function update(dt) {
    const tA = performance.now();
    dt = Math.min(dt, 0.1);
    const snow = env.snowCover ?? 1;
    const ppu = U.uPPU.value;
    // visibility (only when something changes)
    const key = `${snow > 0.3}|${ppu >= 6.5}|${ppu >= 4.5}`;
    if (key !== shown) {
      shown = key;
      for (const m of capMeshes) m.visible = snow > 0.3;
      for (const m of logSnow) m.visible = snow > 0.3;
      for (const m of grassMeshes) m.visible = ppu >= 6.5;
      for (const m of rhodoMeshes) m.visible = ppu >= 4.5;
    }
    // the sway: the shared wind's gusts and the blizzard on top of the engine's wind (U.uWind)
    const w = windNow();
    // (the engine's wind already grows with the weather's strength: the gusts add a little on top, more for the tall
    // pines than for the grass, which would lie flat)
    const gk = 1 + 0.6 * (w?.gust ?? 0) + 0.4 * (w?.storm ?? 0);
    const gs = 1 + 0.35 * (w?.gust ?? 0);
    for (const [m, base] of windBase) if (m.uniforms.uWindAmt) m.uniforms.uWindAmt.value = base * (swayMats.includes(m) ? gk : gs);
    // at night the straw would glow lime against the moonlit snow (the snow drops tones at night, uSnowNight; the
    // straw kept its day level under the teal night tint): it sinks with the snow, on the engine's own night curve,
    // to its dark grey-olive tones, a tone or two under the moonlit snow. Lamp pools still warm it (they add tones)
    const night = U.uNight?.value ?? 0;
    if (M.grass.uniforms.uSunK) M.grass.uniforms.uSunK.value = grassSunK * (1 - 0.6 * night);
    if (M.grass.uniforms.uSkyK) M.grass.uniforms.uSkyK.value = grassSkyK * (1 - 0.35 * night);
    if (M.grass.uniforms.uLift) M.grass.uniforms.uLift.value = grassLift - 0.2 * night;
    // (and the speckle's warm khaki siblings, which read as yellow-green flecks under the teal night tint, fade out)
    if (M.grass.uniforms.uSpeckle) M.grass.uniforms.uSpeckle.value = grassSpeckle * (1 - 0.8 * night);

    // brushing past: the mountaineer and the yeti shake the pines they come close to
    readActors();
    for (const p of out.pines) {
      if (p.coolT > 0) p.coolT -= dt;
      for (const a of actors) {
        if (!a.on) continue;
        const dx = a.x - p.x, dz = a.z - p.z, r = p.trig + a.pad;
        if (dx * dx + dz * dz > r * r) continue;
        // a pine still in full snow shakes it off; a thin one lets fall a last few bits (once per brush)
        if (p.coolT <= 0) shake(p, a.pad > 0 ? 1 : 0.85);
        p.coolT = Math.max(p.coolT, 1.5); // nothing more while he stands in it
      }
      if (p.backT > 0) p.backT -= dt;
    }
    // the snow comes back on a shaken pine after a while: when it is off the screen, or under falling snow
    matT -= dt;
    if (matT <= 0) {
      matT = 0.5;
      const falling = env.weather === 'snow' || env.weather === 'storm' || env.weather === 'whiteout';
      const tx = rig?.target?.x ?? 0, tz = rig?.target?.z ?? 0;
      const far = 520 / Math.max(2, ppu) + 6;
      for (const p of out.pines) {
        if (p.k > 0 || p.k0 === 0 || p.backT > 0) continue;
        const off = Math.abs(p.x - tx) > far || Math.abs(p.z - tz) > far;
        if (off || falling) setCap(p, 1);
      }
    }
    // now and then a clump falls off a pine near the view on its own (more in the wind, a few at a blizzard's gust)
    clumpT -= dt * (0.6 + 1.4 * (w ? w.strength(10) : 0.3));
    if ((clumpT <= 0 || gustDrop > 0) && rig?.target && snow > 0.3) {
      clumpT = prng.float(7, 16);
      const tx = rig.target.x, tz = rig.target.z;
      const R = 22 / Math.max(0.5, ppu / 13);
      let pick = null, seen = 0;
      for (const p of out.pines) {
        if (Math.abs(p.x - tx) > R || Math.abs(p.z - tz) > R) continue;
        seen++;
        if (prng.next() * seen < 1) pick = p;
      }
      if (pick) dropFrom(pick, prng.int(5, 10), 0.35);
      if (gustDrop > 0) gustDrop--;
    }
    puffs.update(dt);
    timing.ms += performance.now() - tA;
    timing.n++;
  }

  const stats = () => {
    let tris = 0, inst = 0;
    const meshes = [...treesB.meshes, ...smallB.meshes, ...groundB.meshes, ...thinMeshes];
    for (const m of meshes) {
      const n = m.geometry.index ? m.geometry.index.count / 3 : m.geometry.attributes.position.count / 3;
      tris += n * m.count;
      inst += m.count;
    }
    return {
      pines: out.pines.length,
      byVariant: PINE_SPECS.map((_, v) => out.pines.filter((p) => p.v === v).length),
      junipers: out.junipers.length,
      rhodos: out.rhodos.length,
      tufts: plan.tufts.length,
      snags: out.snags.length,
      logs: out.logs.length,
      moss: plan.moss.length,
      instances: inst,
      meshes: meshes.length,
      drawCalls: meshes.filter((m) => m.visible && m.count > 0).length + 1,
      tris: Math.round(tris),
      pineTris: pineModels.map((p) => p.tris),
      updateMs: +(timing.ms / Math.max(1, timing.n)).toFixed(3),
    };
  };
  const st0 = stats();
  console.info(`[flora] ${st0.pines} pines ${JSON.stringify(st0.byVariant)}, ${st0.junipers} junipers, ${st0.rhodos} rhododendrons, ${st0.tufts} tufts, ${st0.snags} snags, ${st0.logs} logs, ${st0.moss} moss; ${st0.instances} instances, ${st0.meshes} meshes, ${Math.round(st0.tris / 1000)}k tris; plan ${Math.round(tPlan - t0)} ms, total ${Math.round(performance.now() - t0)} ms`);

  const api = {
    ...out,
    nearestPine,
    coverFrom,
    shake,
    clearGround,
    stats,
    update,
  };
  if (typeof window !== 'undefined') {
    window.__monasteryFlora = {
      api,
      pines: out.pines,
      stats,
      shake,
      pineAt: (i) => out.pines[i],
      /** shake the pine nearest (x, z) */
      shakeNear: (x, z) => shake(nearestPine(x, z)),
      /** the pine nearest (x, z) within maxD metres of its collider */
      nearestPine,
      coverFrom,
      /** every pine in its full cap (k 1), its thin one (k 0), or back as built (null) */
      setCaps: (k = null) => {
        for (const p of out.pines) {
          setCap(p, k === null ? p.k0 : k > 0 ? 1 : 0);
          p.backT = k === 0 ? 1e9 : 0;
        }
      },
      materials: M,
      thinMeshes,
    };
  }
  return api;
}

/**
 * The look-development row (?flora=lab): one of every model in the empty courtyard (y 15; load with
 * only=terrain,flora): the six pines in full snow, four in their thin caps behind them, and the small things in front
 * (junipers, rhododendrons, grass tufts, the two snags, a log, moss). &labry=N turns the pines (radians).
 */
function labPlan(pineModels, ry0 = 0.3) {
  const P = (x, z, v, k = 1) => ({ x, z, v, k, ry: ry0, s: 1, light: 0, r: pineModels[v].r, h: pineModels[v].h });
  return {
    pines: [P(-12.5, -6, 0), P(-10, -6, 1), P(-6, -6, 2), P(-0.5, -6, 3), P(5.5, -6, 4), P(11.5, -6, 5), P(-9, -14, 2, 0), P(-3, -14, 3, 0), P(3.5, -14, 4, 0), P(10.5, -14, 5, 0)],
    junipers: [0, 1, 2].map((v) => ({ x: -12.5 + v * 2.4, z: 3, v, ry: 0.4, s: 1, light: 0 })),
    rhodos: [0, 1, 2].map((v) => ({ x: -5 + v * 1.5, z: 3, v, ry: 0.4, s: 1, light: 0 })),
    tufts: [0, 1, 2, 3].map((v) => ({ x: 0 + v * 0.9, z: 3, v, s: 1, light: 0 })),
    snags: [0, 1].map((v) => ({ x: 5 + v * 2, z: 3, v, ry: 0.4, s: 1 })),
    logs: [{ x: 10.5, z: 3, ry: 0, rx: 0, len: 4.2 }],
    moss: [0, 1].map((v) => ({ x: -12 + v * 1.5, z: 5.5, v, ry: 0, s: 1, light: 0 })),
  };
}
