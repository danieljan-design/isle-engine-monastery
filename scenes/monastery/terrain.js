import * as THREE from 'three';
import { makeMaterial, makeVaryingMaterial, U } from '../../engine/material.js';
import { Rng, fbm, ridged, smoothstep, clamp } from '../../engine/noise.js';
import './terrain-ramps.js';
import * as L from './layout.js';
import { buildSurface, GROUND_RAMPS, GROUND_SKY, groundWeights, groundKind } from './terrain-surface.js';
import { buildWall, buildSpikes, TIP_Y, TIP } from './terrain-edge.js';
import { planStairs, buildStairs } from './terrain-paths.js';
import { planRocks, buildRocks } from './terrain-rocks.js';
import { buildPrints } from './terrain-prints.js';
import { buildCave, caveDark } from './terrain-cave.js';
import { buildLedges } from './terrain-cliffs.js';
import { buildCourt } from './terrain-court.js';
import { buildRipples } from './terrain-snow.js';
import * as BE from './terrain-bridge.js';
import { buildSinter } from './terrain-springs.js';
import { planDetail, buildDetail, DRIFT_OPTS } from './terrain-detail.js';

// Terrain (the Snow Monastery): the peak's top surface (deep snow with wind ripples, packed paths, stone, granite
// cliffs, scree, ice, the scoured pasture), its rim (a snow cornice over the rock cross-section) and the tiered rock
// underside hanging into the cloud sea, the cut stone stairs with their low walls.
//
// Returns (ctx.modules.terrain):
//   rim: { cols: [{ a, x, y, z, nx, nz }], at(angle) -> column, offsetAt(angle, depth) }
//   underside: { tipY, tip: [x, y, z] }
//   stairs: [{ x, y, z, ry, hw, hd }] (the plan's treads), groundKind(x, z), groundWeights(x, z), heightAt (mesh)

export const GROUND_OPTS = {
  splat: GROUND_RAMPS.slice(0, 4),
  splat2: GROUND_RAMPS.slice(4, 8),
  splatDither: 0.36,
  splatRag: 0.6,
  splatRagScale: 2.4,
  grain: 0.28,
  mottle: 0.9,
  mottleScale: 0.28,
  ditherW: 1.0,
  ditherNoise: 1.0,
  // the speckle's warm sibling is khaki on everything but the engine's snow cover, so on this snow it stays light
  speckle: 0.5,
  outline: 0.16,
  wrap: 0.25,
  sunK: 0.46,
  lampK: 1.1,
  skyK: GROUND_SKY.skyK,
  lift: GROUND_SKY.lift,
  snow: 0, // the ground carries its own snow (the splat), so paths can be packed and the courtyard stone
};

export async function build(ctx) {
  const { scene, world } = ctx;
  const t0 = performance.now();
  const M = {
    ground: makeVaryingMaterial(GROUND_OPTS),
    wall: makeVaryingMaterial({
      // (look round 4, R4-T2) crisper course edges (less splat dither and rag), no engine snow (it lay on the proud
      // strata as free pale blobs), the boulders' speckle for grain
      splat: ['mterrain.firn', 'mterrain.granite', 'mterrain.granitePale', 'mterrain.iceSeam'], splatDither: 0.35, splatRag: 0.3, splatRagScale: 4.4,
      pattern: 'blocks', patternSize: [1.8, 0.9], patternAmt: 0.9, grain: 0.36, mottle: 0.4, mottleScale: 1.2, ditherW: 0.25,
      snow: 0, outline: 0.55, sunK: 0.5, skyK: 0.22, lift: 0.04, ditherNoise: 0.25, speckle: 0.6,
    }),
    under: makeMaterial({ ramp: 'mterrain.under', pattern: 'blocks', patternSize: [2.0, 1.3], patternAmt: 1.3, grain: 0.34, mottle: 0.5, mottleScale: 0.12, flat: true, snow: 0, outline: 0.55, sunK: 0.5, skyK: 0.3, lift: 0.08 }),
    // the treads take no engine snow (look round 1, T4): their snow is a pad mesh on the ground's own rules (M.pad)
    stair: makeVaryingMaterial({ ramp: 'mterrain.stair', grain: 0.3, mottle: 0.35, mottleScale: 1.6, outline: 0.7, sunK: 0.55, skyK: 0.22, ditherW: 0.3, speckle: 0.8, snow: 0 }),
    // the stair walls: rough blocks, grey faces, the engine's snow on their tops
    stairWall: makeVaryingMaterial({ ramp: 'mterrain.stair', grain: 0.4, mottle: 0.5, mottleScale: 1.3, outline: 0.75, sunK: 0.55, skyK: 0.22, lift: 0.04, ditherW: 0.3, ditherNoise: 0.5, speckle: 0.8 }),
    // the treads' snow pads: the ground's snow ramp and light rules, a step under the open snow, packed down the middle
    pad: makeVaryingMaterial({ ramp: 'mterrain.snow', ramp2: 'mterrain.packed', grain: 0.28, mottle: 0.5, mottleScale: 0.6, ditherW: 0.8, ditherNoise: 1.0, speckle: 0.5, outline: 0.3, wrap: 0.25, sunK: 0.46, lampK: 1.1, skyK: GROUND_SKY.skyK, lift: GROUND_SKY.lift - 0.1, snow: 0 }),
    crag: makeVaryingMaterial({ ramp: 'mterrain.crag', ramp2: 'mterrain.lichen', grain: 0.24, mottle: 0.45, mottleScale: 0.5, outline: 0.65, sunK: 0.55, skyK: 0.22, ditherW: 0.25, ditherNoise: 0.5, speckle: 0.5, snow: 0.75 }),
    // the boulders (T2): their snow is a cap mesh (terrain-rocks.js); the engine adds only a dusting in heavy snow
    boulder: makeVaryingMaterial({ ramp: 'mterrain.boulder', ramp2: 'mterrain.lichen', grain: 0.42, mottle: 0.6, mottleScale: 1.6, outline: 0.6, sunK: 0.55, skyK: 0.26, lift: 0.04, ditherW: 0.35, ditherNoise: 0.5, speckle: 0.7, snow: 0.12 }),
    // wind drifts: the ground's own snow (same ramp and light rules), a soft outline so they read against the snow
    drift: makeVaryingMaterial(DRIFT_OPTS),
    icicle: makeMaterial({ ramp: 'mterrain.ice', grain: 0.2, outline: 0.35, sunK: 0.6, skyK: 0.35, lift: 0.12, snow: 0, speckle: 0, ditherW: 0.3 }),
    // the Yeti's Hollow (T3): the arch's granite in strata (the 'blocks' rows), snow on its ledges and top; the inside
    // in the deep blue-violet cave ramp, lit only a little by the sky
    arch: makeVaryingMaterial({ ramp: 'mterrain.crag', pattern: 'blocks', patternSize: [1.3, 0.42], patternAmt: 0.9, grain: 0.3, mottle: 0.45, mottleScale: 0.7, outline: 0.6, sunK: 0.55, skyK: 0.3, lift: 0.06, ditherW: 0.25, ditherNoise: 0.4, speckle: 0.5, snow: 0.7 }),
    // the cliffs' jointed blocks (look round 3, R3-T1): the ground's granite ramp and light rules exactly (so the faces
    // keep their colour), the snow on the treads through ramp2; normals and the light per vertex are the block's own
    // (look round 4, R4-T1) the boulders' grain on the faces: finer mottle, more per-pixel grain and speckle
    ledge: makeVaryingMaterial({ ramp: 'mterrain.rock', ramp2: 'mterrain.snow', grain: 0.42, mottle: 0.55, mottleScale: 1.5, ditherW: 0.45, ditherNoise: 0.6, speckle: 0.7, outline: 0.45, wrap: 0.25, sunK: 0.46, lampK: 1.1, skyK: GROUND_SKY.skyK, lift: GROUND_SKY.lift, snow: 0 }),
    // the courtyard floor (T6): flagstones with one-pixel joints on the ground's light rules, snow through ramp2
    court: makeVaryingMaterial({ ramp: 'mterrain.stone', ramp2: 'mterrain.snow', pattern: 'flagstones', patternSize: [0.95, 0.62], patternAmt: 1.0, grain: 0.3, mottle: 0.5, mottleScale: 0.35, ditherW: 0.5, ditherNoise: 0.6, speckle: 0.6, outline: 0.12, wrap: 0.25, sunK: 0.46, lampK: 1.1, skyK: GROUND_SKY.skyK, lift: GROUND_SKY.lift, snow: 0 }),
    caveIn: makeVaryingMaterial({ ramp: 'mterrain.cave', grain: 0.35, mottle: 0.5, mottleScale: 0.9, outline: 0.35, sunK: 0.35, skyK: 0.35, lift: -0.02, ditherW: 0.3, speckle: 0.4, snow: 0 }),
  };

  // ---- ground ----
  const aoAt = (x, z, y, w) => {
    let ao = 0;
    // hollows a little darker, crests a touch lighter
    let avg = 0;
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      avg += L.height(x + Math.cos(a) * 1.6, z + Math.sin(a) * 1.6);
    }
    const cav = avg / 6 - y;
    ao -= clamp(cav * 0.16, 0, 0.1);
    ao += clamp(-cav * 0.04, 0, 0.03);
    // trodden path edges
    const p = L.pathAt(x, z);
    if (p.d < p.w + 0.6) ao -= 0.035 * (1 - smoothstep(0.15, 0.5, Math.abs(p.d - p.w)));
    // broad light and shade swathes across the snow
    ao += (fbm(x * 0.07 + 11, z * 0.07 - 4, 3, 371) - 0.5) * 0.1 * (1 - w.rock);
    ao = clamp(ao, -0.2, 0.04);
    // rock (look round 1, T1): gullies and crevices. On a steep face the (x, z) noise runs straight down the face, so
    // these come out as dark vertical gullies (broad, soft) and cracks (narrow ridged lines) through the granite
    const rk = clamp(w.rock * 1.25 + w.scree * 0.3);
    if (rk > 0.01) {
      const gully = smoothstep(0.5, 0.78, fbm(x * 0.2 + 2, z * 0.2 + 9, 2, 383));
      const crack = smoothstep(0.6, 0.86, ridged(x * 0.55 + 7, z * 0.55 - 3, 2, 381));
      // the foot of a face (ground falling away above it: the overhang's crevice) sits on the ramp's bottom
      ao += (-0.04 - gully * 0.14 - crack * 0.16 - clamp(cav * 0.05, 0, 0.08)) * rk;
    }
    // the Yeti's cave (T3): the floor and the pocket's walls go dark towards the back
    // (its walls inside the vault go to the ramp's floor: they stand in front of the vault, steep, lit by the sky)
    const cd = caveDark(x, z);
    if (cd > 0) ao -= cd * (0.42 + 0.45 * smoothstep(25, 55, L.slopeAt(x, z)));
    return ao;
  };
  // (look round 2) the rope bridge's ends: the crevasse's lip cut back in front of each abutment (terrain-bridge.js)
  const surf = buildSurface(M.ground, { aoAt, cut: BE.cutAt });
  scene.add(surf.group);
  // wind ripples on the open snow: a one-pixel line decal over the ground's open-snow triangles (terrain-snow.js)
  const ripples = buildRipples(surf.group, {
    openAt: (sn, cr, pk, st, rk, sc, ic, sco, ny) => clamp(sn + cr * 0.85 + sco * 0.35 - (pk + st + rk + ic) * 2) * smoothstep(0.86, 0.95, ny),
  });
  scene.add(ripples.group);
  const tSurf = performance.now();

  // ---- rim, underside ----
  const wall = buildWall(M, { columns: 900, meshHeight: surf.meshHeight });
  scene.add(wall.group);
  const rng = new Rng(4242);
  scene.add(buildSpikes(wall.under, M, rng));
  const tEdge = performance.now();

  // ---- stairs (and the bridge's two stone abutments, in the stair walls' blocks: no draw of their own) ----
  const stairPlan = planStairs(91);
  const abutments = BE.abutmentBlocks(77);
  for (const b of abutments) stairPlan.walls.push(b);
  scene.add(buildStairs(stairPlan, M));
  world.addSurface(L.stairAt);
  for (const s of stairPlan.wallSegs) {
    const cx = (s.a.x + s.b.x) / 2, cz = (s.a.z + s.b.z) / 2;
    const len = Math.hypot(s.b.x - s.a.x, s.b.z - s.a.z);
    // box colliders rotate the other way to three.js (see layout.js): the wall runs along the flight
    world.addCollider({ x: cx, z: cz, hw: len / 2 + 0.05, hd: 0.2, ry: -(s.a.ry) });
  }

  // ---- the Yeti's Hollow: the arch over the pocket (terrain-cave.js) ----
  const cave = buildCave(M);
  scene.add(cave.group);
  for (const c of cave.colliders) world.addCollider(c);

  // ---- the courtyard's floor: flagstones, snow banks, swept lanes (terrain-court.js) ----
  const court = buildCourt(M, { heightAt: surf.meshHeight });
  scene.add(court.group);

  // ---- rocks, drifts, icicles (planned first: the cliffs' blocks keep off the boulders and crags) ----
  const rockPlan = planRocks({ wall, seed: 1234 });
  // (look round 3, R3-T2) the snow fields' detail: tors and lee drifts join the rock plan, sastrugi, old tracks, tufts
  const detailPlan = planDetail(rockPlan, { heightAt: surf.meshHeight });

  // ---- the cliffs' jointed blocks (terrain-cliffs.js, look round 3) ----
  const avoid = [];
  for (const b of rockPlan.boulder) avoid.push({ x: b.x, z: b.z, r: Math.max(b.s[0], b.s[2]) * 1.05 });
  for (const b of rockPlan.crag.concat(rockPlan.crest)) avoid.push({ x: b.x, z: b.z, r: Math.max(b.s[0], b.s[2]) * 0.72 });
  const ledges = buildLedges(M, { heightAt: surf.meshHeight, avoid });
  scene.add(ledges.mesh);
  for (const it of cave.icicles) rockPlan.icicle.push(it);
  for (const it of ledges.icicles) rockPlan.icicle.push(it);
  const rocks = buildRocks(rockPlan, M);
  scene.add(rocks.group);
  const detail = buildDetail(detailPlan, M);
  scene.add(detail.group);
  for (const c of rockPlan.colliders) world.addCollider(c);
  // the ibex's boulder: its capped top is a surface (the big male stands on it: life-places reads standHeight there)
  {
    const ib = rockPlan.boulder.find((b) => b.ibex);
    if (ib && ib.top) world.addSurface((x, z) => (Math.hypot(x - ib.x, z - ib.z) < 0.8 ? ib.top : null));
  }
  const tRocks = performance.now();

  // ---- footprints: world.prints (terrain-prints.js) ----
  const prints = buildPrints(ctx, { heightAt: surf.meshHeight });

  // the walker's ground: the plan's, less the cut at the bridge's ends; the notch in front of each abutment is not
  // walkable (the deck over it is a surface), the abutments' tops beside the planks are
  world.heightAt = BE.heightAt;
  {
    const base = world.walkable;
    world.walkable = (x, z) => (BE.blocks(x, z) && !world.onSurface(x, z) ? false : base(x, z));
  }
  world.addSurface(BE.abutmentTop);

  // ---- the hot springs (look round 2): the steep ground between the stepped pools in sinter, not granite ----
  const sinter = buildSinter({ heightAt: surf.meshHeight });
  if (sinter.mesh) scene.add(sinter.mesh);

  const tris = surf.tris + wall.tris + L.TREADS.length * 64 + stairPlan.walls.length * 84 + rocks.tris + ledges.tris + cave.tris + court.tris + ripples.tris + sinter.tris + detail.tris;
  console.info(`[terrain] surface ${Math.round(tSurf - t0)} ms, edge ${Math.round(tEdge - tSurf)} ms, rocks ${Math.round(tRocks - tEdge)} ms, total ${Math.round(performance.now() - t0)} ms; ${L.TREADS.length} treads, ${stairPlan.walls.length} wall blocks, ${rockPlan.crag.length + rockPlan.crest.length} crags, ${rockPlan.boulder.length} boulders, ${rockPlan.stone.length} stones, ${rockPlan.drift.length + rockPlan.bank.length} drifts, ${rockPlan.icicle.length} icicles, ${ledges.segs} cliff blocks (${ledges.cornices} with a cornice, ${ledges.snowy} with snow, ${ledges.tall} two courses tall), ${detailPlan.tors} tors, ${detailPlan.stones} field stones, ${detailPlan.drifts} lee drifts, ${detailPlan.sastrugi.reduce((a, l) => a + l.length, 0)} sastrugi, ${detailPlan.dents.length} old dents, ${detailPlan.tufts.reduce((a, l) => a + l.length, 0)} tufts, about ${Math.round(tris / 1000)}k triangles`);

  return {
    rim: {
      cols: wall.cols.map((c) => ({ a: c.a, x: c.x, y: c.y, z: c.z, nx: c.nx, nz: c.nz })),
      at: (a) => wall.cols[((Math.round((a / (Math.PI * 2)) * wall.cols.length) % wall.cols.length) + wall.cols.length) % wall.cols.length],
      offsetAt: wall.offsetAt,
      ledges: wall.ledges,
    },
    underside: { tipY: TIP_Y, tip: [TIP.x, TIP_Y, TIP.z] },
    stairs: L.TREADS.map(({ x, y, z, ry, hw, hd }) => ({ x, y, z, ry, hw, hd })),
    groundKind,
    groundWeights: (x, z) => groundWeights(x, z),
    heightAt: surf.meshHeight,
    rocks: rockPlan.boulder.concat(rockPlan.crest).map((b) => ({ x: b.x, y: b.y, z: b.z, r: Math.max(b.s[0], b.s[2]) })),
    prints,
    update(dt) {
      // scree stones vanish when zoomed far out
      rocks.stones.visible = U.uPPU.value > 6;
      prints.update(dt);
      ripples.update(dt, ctx.env);
      detail.update(dt, ctx.env);
      sinter.update(ctx.env?.hour ?? 12);
    },
  };
}
