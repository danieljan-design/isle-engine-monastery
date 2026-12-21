import * as THREE from 'three';
import * as L from './layout.js';
import { LAYER_SHADOW } from '../../engine/core.js';
import { U } from '../../engine/material.js';
import { groundFor } from '../../engine/ground.js';
import { Rng } from '../../engine/noise.js';
import { Smoke } from '../homestead/buildings-fx.js';
import { makeKit, Part, nightShade, nightAmount } from './buildings-kit.js';
import { buildHall } from './buildings-hall.js';
import { buildCourt, buildTower } from './buildings-court.js';
import { buildDorm, buildKitchen } from './buildings-houses.js';
import { buildBathhouse, buildHut, buildPavilion } from './buildings-small.js';

// Buildings (the Snow Monastery, DESIGN.md section 5): the walled courtyard with its east gate, south door and west
// gate; the main hall; the dormitory; the kitchen with its smoking chimney and warm doorstep; the bell tower with its
// bell; the bathhouse at the Springs; the hermit's hut on the West Spur; the summit pavilion over the great bell.
//
// Static parts are merged per material in four clusters (the monastery, the bathhouse, the hut, the pavilion), so
// each costs one draw call per material in view. The tower's bell hangs on its own pivot. Chimney smoke is ours
// (Homestead's smoke, tinted by the hour). Snow caps, drifts and icicles hide when the snow cover goes (other seasons).
//
// Returns { anchors, windows, update } and the anchors again at the top level (docs/monastery/buildings.md).

const SNOWY = /mbld\.(snow|ice)$/;

export async function build(ctx) {
  const { engine, scene, world, env } = ctx;
  const t0 = performance.now();
  const S = L.SITES;
  const M = makeKit();
  const pools = groundFor(ctx);
  const rng = new Rng(9137);

  // ---- the collector: builders report windows, lights, doors, eaves... in their own frames --------
  const yawOf = (p) => {
    const n = p.dir(0, 0, 1);
    return Math.atan2(n.x, n.z);
  };
  const v3 = (q) => [+q.x.toFixed(3), +q.y.toFixed(3), +q.z.toFixed(3)];
  const D = { windows: [], lights: [], doors: {}, sills: [], rails: [], eaves: [], ridges: [], perches: [], footprints: {}, colliders: [], pools: [], surfaces: [], hooks: {}, bell: null, court: null };
  const C = {
    D,
    win(p, r, { building, light = false, sill = false }) {
      const pos = p.world(r.u, r.y, r.z);
      const n = p.dir(0, 0, 1);
      D.windows.push({ building, pos, normal: n, w: r.w, h: r.h, light });
      if (sill && r.sill) {
        const s = p.world(r.sill.u, r.sill.y, r.sill.z);
        D.sills.push({ building, x: s.x, y: s.y, z: s.z, ry: Math.atan2(n.x, n.z), w: r.sill.w, snow: true });
      }
    },
    light(p, x, y, z, o = {}) {
      D.lights.push({ pos: p.world(x, y, z), ...o });
    },
    door(p, key, u, y, z, o = {}) {
      const q = p.world(u, y, z);
      D.doors[key] = { x: q.x, y: q.y, z: q.z, ry: yawOf(p), ...o };
    },
    eaves(p, lines, building) {
      for (const l of lines) D.eaves.push({ building, side: l.side, a: v3(p.world(...l.a)), b: v3(p.world(...l.b)) });
    },
    ridge(p, a, b, building) {
      D.ridges.push({ building, a: v3(p.world(...a)), b: v3(p.world(...b)) });
    },
    perch(p, ...pts) {
      for (const q of pts) D.perches.push(v3(p.world(...q)));
    },
    sillLine(p, { building, kind, a, b }) {
      D.rails.push({ building, kind, a: v3(p.world(...a)), b: v3(p.world(...b)) });
    },
    hook(p, key, x, y, z, o = {}) {
      const q = p.world(x, y, z);
      D.hooks[key] = { x: q.x, y: q.y, z: q.z, ...o };
    },
    footprint(p, name, o) {
      const c = p.world(0, 0, 0);
      const f = { x: c.x, z: c.z, ry: yawOf(p), w: o.w, d: o.d };
      for (const k of ['floorY', 'eaveY', 'roofTop', 'ridgeY']) if (o[k] !== undefined) f[k] = +(c.y + o[k]).toFixed(3);
      D.footprints[name] = f;
    },
    collider(p, c) {
      const w = p.world(c.x, 0, c.z);
      if (c.r !== undefined) D.colliders.push({ x: w.x, z: w.z, r: c.r });
      else D.colliders.push({ x: w.x, z: w.z, hw: c.hw, hd: c.hd, ry: -yawOf(p) });
    },
    pool(p, o) {
      const w = p.world(o.x, 0, o.z);
      D.pools.push({ ...o, x: w.x, z: w.z, ry: yawOf(p) + (o.ry || 0) });
    },
    /** a walkable deck (a porch) with steps, in the frame: rect x0..x1, z0..z1 at y; steps run along z */
    surface(p, { x0, x1, z0, z1, y, steps }) {
      const inv = p.m.clone().invert();
      const y0 = p.m.elements[13];
      const v = new THREE.Vector3();
      const fn = (x, z) => {
        v.set(x, 0, z).applyMatrix4(inv);
        if (v.x > x0 && v.x < x1 && v.z > z0 && v.z < z1) return y0 + y;
        if (steps && v.x > steps.x0 && v.x < steps.x1) for (const [ty, a, b] of steps.treads) if (v.z >= a && v.z < b + 0.02) return y0 + ty;
        return null;
      };
      D.surfaces.push(fn);
    },
  };

  // ---- the clusters ------------------------------------------------------------------------------
  const parts = [];
  const site = (p, s, y = L.height(s.x, s.z)) => p.push(s.x, y, s.z, s.ry || 0);

  // the monastery (world frame, so the stone and plank patterns run true on its axis-aligned walls)
  const pm = new Part('buildings:monastery');
  site(pm, S.mainHall);
  buildHall(pm, M, C, rng);
  pm.pop();
  if (buildCourt) buildCourt(pm, M, C, rng);
  if (buildTower) { site(pm, S.bellTower); buildTower(pm, M, C, rng); pm.pop(); }
  if (buildDorm) { site(pm, S.dormitory); buildDorm(pm, M, C, rng); pm.pop(); }
  if (buildKitchen) { site(pm, S.kitchen); buildKitchen(pm, M, C, rng); pm.pop(); }
  parts.push(pm);
  // the bathhouse (turned 0.7: its own frame so its patterns follow its walls)
  if (buildBathhouse) {
    const pb = new Part('buildings:bathhouse');
    site(pb, S.bathhouse, padY(S.bathhouse));
    buildBathhouse(pb, M, C, rng);
    pb.pop();
    parts.push(pb);
  }
  if (buildHut) {
    const ph = new Part('buildings:hermit');
    site(ph, S.hermitHut, padY(S.hermitHut));
    buildHut(ph, M, C, rng);
    ph.pop();
    parts.push(ph);
  }
  if (buildPavilion) {
    const pp = new Part('buildings:pavilion');
    site(pp, S.pavilion, padY(S.pavilion));
    buildPavilion(pp, M, C, rng);
    pp.pop();
    parts.push(pp);
  }

  // build: see-through and glowing parts never cast shadows; snow and ice are kept for the season toggle
  const snowMeshes = [];
  const NO_SHADOW = /glass|ice/;
  let tris = 0, draws = 0;
  for (const p of parts) {
    const grp = p.build({ name: p.name });
    grp.traverse((o) => {
      if (!o.isMesh) return;
      const r = o.material?.userData?.isle?.ramp || '';
      if (NO_SHADOW.test(r)) o.layers.disable(LAYER_SHADOW);
      if (SNOWY.test(r)) snowMeshes.push(o);
      tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3;
      draws++;
    });
    scene.add(grp);
  }

  // the tower's bell on its own pivot (other modules may swing it: anchors.towerBell.pivot.rotation.x)
  if (D.bell) {
    scene.add(D.bell.pivot);
    D.bell.pivot.traverse((o) => {
      if (o.isMesh) {
        tris += o.geometry.attributes.position.count / 3;
        draws++;
      }
    });
  }

  // ---- colliders, pools, surfaces ----------------------------------------------------------------
  for (const c of D.colliders) world.addCollider(c);
  for (const o of D.pools) pools.add(o);
  for (const fn of D.surfaces) world.addSurface(fn);

  // ---- night lights: warm windows (and the kitchen's doorstep) -----------------------------------
  const lights = [];
  let seed = 3;
  for (const q of D.lights) {
    const { pos, radius = 3.6, intensity = 1.2, color = '#ffc978', flicker = 0.03 } = q;
    const l = engine.addLight({ pos, radius, color, intensity, flicker, night: true, seed: seed++ * 7.31 });
    lights.push({ l, I: intensity, R: radius });
  }

  // ---- chimney smoke ---------------------------------------------------------------------------------
  const chimneys = [D.hooks.kitchenChimney, D.hooks.hermitChimney].filter(Boolean).map((h) => new THREE.Vector3(h.x, h.y, h.z));
  const smoke = chimneys.length ? new Smoke(scene, chimneys) : null;
  if (smoke) smoke.warm(env, 7);

  // ---- anchors ---------------------------------------------------------------------------------------
  const anchors = {
    doors: D.doors,
    sills: D.sills,
    rails: D.rails,
    eaves: D.eaves,
    ridges: D.ridges,
    perches: D.perches,
    footprints: D.footprints,
    hooks: D.hooks,
    catSill: D.hooks.catSill || null,
    kitchenStep: D.hooks.kitchenStep || null,
    kitchenChimney: D.hooks.kitchenChimney || null,
    towerBell: D.bell ? { ...D.bell.at, pivot: D.bell.pivot } : null,
    pavilion: D.hooks.pavilionBell ? { hook: D.hooks.pavilionBell, floorY: D.footprints.pavilion?.floorY, ...D.footprints.pavilion } : null,
    courtyard: D.court || null,
  };

  let lastSnow = -1;
  const ms = Math.round(performance.now() - t0);
  console.info(`[buildings] ${ms} ms; ${draws} meshes, about ${Math.round(tris / 1000)}k triangles; ${lights.length} night lights, ${D.windows.length} windows`);

  return {
    anchors,
    windows: D.windows,
    ...anchors,
    stats: { tris: Math.round(tris), meshes: draws, lights: lights.length },
    update(dt) {
      nightShade(nightAmount(env.hour));
      // the snow caps, drifts and icicles go with the snow cover (winter is the default here)
      const snow = env.snowCover || 0;
      if (Math.abs(snow - lastSnow) > 0.01) {
        lastSnow = snow;
        for (const m of snowMeshes) m.visible = snow > 0.45;
        // on snow a warm pool reads as a big pale disc: ease the lights down a little
        for (const q of lights) {
          q.l.intensity = q.I * (1 - 0.1 * Math.min(1, snow));
          q.l.radius = q.R * (1 - 0.05 * Math.min(1, snow));
        }
      }
      if (smoke) smoke.update(dt, env);
      if (D.bell?.update) D.bell.update(dt, env);
    },
  };
}

/** a pad's level (the plan flattens one under the bathhouse, the hut and the pavilion) */
function padY(s) {
  return L.height(s.x, s.z);
}
