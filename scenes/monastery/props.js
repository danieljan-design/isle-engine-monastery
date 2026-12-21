import * as THREE from 'three';
import { U } from '../../engine/material.js';
import { propMats, Regions, PBuilder } from './props-mat.js';
import { makeKit } from './props-kit.js';
import { FlagLines } from './props-flags.js';
import { Lanterns, buildBraziers, BEACON } from './props-lights.js';
import { buildBells } from './props-bells.js';
import { buildPlaces } from './props-places.js';
import { buildBridge } from './props-bridge.js';
import { buildKeeper } from './props-keeper.js';
import { buildChimes } from './props-chimes.js';
import { A, at, box, boxC, cyl, cone, blob, litTop } from './props-shapes.js';

// Props (the Snow Monastery, DESIGN section 5 and the bells of section 7; notes in docs/monastery/props.md):
// prayer-flag lines (instanced, posed in the wind every frame), stone cairns, the five small bells on their frames and
// brackets with a small lantern each (unlit until rung) and the great bell's body in the summit pavilion, standing and
// wall lanterns (night lights), two braziers in the courtyard, woodpiles, water barrels with ice lids, a hand cart,
// benches (E: sit), snow shovels, a rack of drying cloth, clay pots, the bell wheel (E: push it round), the yaks'
// hitching rail, a broken sled, the yeti's nest and turnips, flag poles on the stair landings. Snow on every upward
// face (the engine's cover) and small drifts at their feet. Sub-builders live in props-*.js.
//
// Returns (ctx.modules.props):
//   bells: [5] in L.BELLS order, greatBell: each { key, x, y, z, hang, mouth, group, swing(strength, opts),
//          lantern(on), lit, angle }
//   lanterns: every lantern { kind, name, x, y, z, glass, state ('auto' | true | false), light(on), auto(), lit }
//   braziers: [{ x, y, z, light(on), auto(), strength }]
//   lightAll(on = true): every lantern and brazier lit (the finale), or back to the night (on = 'auto')
//   flags: { puff(x, z, k, r), stats() }, seats: [{ x, y, z, ry, at }], wheel: { x, y, z, spin(k), speed }
//   anchors: { hitchingRail, rack, mast, nest, turnips, cairns, seats, wheel }
//   stats(): { triangles, draws, flags, lanterns, lights }
// Interactables: 'props.wheel' (push the bell wheel) and 'props.bench.N' (sit); they emit world events 'props'.
// Test hooks: window.__monasteryProps (see installHooks).

export async function build(ctx) {
  const t0 = performance.now();
  const { scene, world, env } = ctx;
  const c0 = world.colliders?.length ?? 0;
  const M = propMats();
  const R = new Regions();
  const kit = makeKit(ctx, M, R);
  const lanterns = new Lanterns(ctx, M, R);
  const flags = new FlagLines(ctx, M);
  const run = (name, fn) => {
    try {
      return fn();
    } catch (e) {
      console.error(`[props] ${name} failed:`, e);
      return null;
    }
  };
  const B = run('bells', () => buildBells(ctx, M, R, kit, lanterns, flags));
  const places = run('places', () => buildPlaces(ctx, M, R, kit, lanterns, flags, B || { bells: [] })) || { seats: [], anchors: {} };
  const braz = run('braziers', () => buildBraziers(ctx, M, R, [{ x: -2.4, z: -4.6 }, { x: 2.4, z: -4.6 }], kit, lanterns));
  const wheel = run('wheel', () => buildWheel(ctx, M, R, kit, places.wheel || { x: 11, z: 2.4 }));
  // the rope bridge over the crevasse (its deck is the plan's walkable L.BRIDGE)
  const bridge = run('bridge', () => buildBridge(ctx, M, R, kit, lanterns, flags));
  // look round 3: the keeper you never see (each dawn's traces) and the wind chimes under the eaves
  const keeper = run('keeper', () => buildKeeper(ctx, M, R, kit, { rail: places.anchors?.hitchingRail || null }));
  const chimes = run('chimes', () => buildChimes(ctx, M, kit));

  // merge and draw: the flags' cords go into the regions first, then the regions, the glass, the drifts
  run('flags', () => flags.build(scene, (x, z) => R.get(R.at(x, z))));
  let regions = {};
  run('regions', () => (regions = R.build(scene)));
  run('lanterns', () => lanterns.build(scene));
  const drifts = run('drifts', () => kit.buildDrifts(scene));

  // flora planted its ground cover before we stood here: clear it inside our solid things
  run('clear', () => {
    const solid = world.colliders?.slice(c0).filter((c) => (c.r !== undefined ? c.r >= 0.2 : Math.min(c.hw, c.hd) >= 0.15)) || [];
    if (!solid.length || !ctx.modules?.flora?.clearGround) return;
    const inside = (c, x, z) => {
      if (c.r !== undefined) return (x - c.x) ** 2 + (z - c.z) ** 2 < c.r * c.r;
      const cs = Math.cos(-(c.ry || 0)), sn = Math.sin(-(c.ry || 0));
      const lx = (x - c.x) * cs - (z - c.z) * sn, lz = (x - c.x) * sn + (z - c.z) * cs;
      return Math.abs(lx) < c.hw && Math.abs(lz) < c.hd;
    };
    const reach = solid.map((c) => (c.r !== undefined ? c.r : Math.hypot(c.hw, c.hd)));
    ctx.modules.flora.clearGround((x, z) => solid.some((c, i) => Math.abs(x - c.x) < reach[i] && Math.abs(z - c.z) < reach[i] && inside(c, x, z)));
  });

  // ---- the wind: the sky's (world.wind, once it is built), else env's ----
  const windA = { x: env.wind.x, z: env.wind.y, strength: null };
  const envStrength = (y) => env.windStrength * (0.6 + 0.7 * Math.min(1, Math.max(0, (y + 4) / 40)));
  let skyStrength = null;
  const readWind = () => {
    const W = world.wind;
    if (W && W.dir && typeof W.strength === 'function') {
      if (!skyStrength) skyStrength = (y) => W.strength(y);
      windA.x = W.dir.x;
      windA.z = W.dir.z;
      windA.strength = skyStrength;
    } else {
      windA.x = env.wind.x;
      windA.z = env.wind.y;
      windA.strength = envStrength;
    }
    return windA;
  };

  const bells = B?.bells || [];
  const greatBell = B?.greatBell || null;
  const braziers = braz?.braziers || [];
  const lightAll = (on = true) => {
    for (const l of lanterns.list) {
      if (on === 'auto') l.auto();
      else l.light(on);
    }
    for (const b of braziers) {
      if (on === 'auto') b.auto();
      else b.light(on);
    }
    return on;
  };

  // the nest's hay and blankets take no snow, so the snow's own night drop never reaches them: lower their light by
  // the clock instead (about a tone and a half at night), so they sit under the moonlit snow's value
  const dryLift = M.pairs.dry.uniforms.uLift;
  const dryLift0 = dryLift.value;

  // small things vanish when zoomed far out (sub-pixel specks would only flicker)
  const detail = [...Object.values(regions), ...(lanterns.meshes || []), ...bells.map((b) => b.group), greatBell?.group, wheel?.group].filter(Boolean);
  let far = null;

  const anchors = {
    ...places.anchors,
    seats: places.seats,
    wheel: wheel ? { x: wheel.x, y: wheel.y, z: wheel.z } : null,
    bells: bells.map((b) => ({ key: b.key, x: b.x, y: b.y, z: b.z })),
    greatBell: greatBell ? { x: greatBell.x, y: greatBell.y, z: greatBell.z } : null,
  };
  const api = {
    anchors,
    ...anchors,
    bells,
    greatBell,
    lanterns: lanterns.list,
    braziers,
    lightAll,
    flags: { puff: (x, z, k, r) => flags.puff(x, z, k, r), stats: () => flags.stats(), near: (x, z, r) => flags.near(x, z, r) },
    seats: places.seats,
    wheel,
    bridge,
    keeper,
    chimes,
    stats: () => stats(ctx, { regions, flags, lanterns, drifts, bells, greatBell, wheel, braz, B, bridge, keeper, chimes }),
    update(dt, t) {
      const isFar = U.uPPU.value < 5;
      if (isFar !== far) {
        far = isFar;
        for (const o of detail) o.visible = !far;
        if (keeper) keeper.far = far;
        if (chimes) chimes.far = far;
      }
      dryLift.value = dryLift0 - 0.26 * U.uNight.value;
      const w = readWind();
      // the bridge first: its flags ride the same frame's sway
      bridge?.update(dt, env.time, w);
      flags.update(dt, env.time, w);
      lanterns.update(dt, env);
      braz?.update(dt, env, world.wind);
      B?.update(dt);
      wheel?.update(dt);
      keeper?.update(dt, world.wind);
      chimes?.update(dt, world.wind);
    },
  };
  installHooks(ctx, api);
  const st = api.stats();
  console.info(`[props] built in ${Math.round(performance.now() - t0)} ms: ${st.flags} flags on ${st.lines} lines, ${st.lanterns} lanterns (${st.lights} lights), ${st.draws} draws, ${Math.round(st.triangles / 1000)}k triangles`);
  return api;
}

// ---- the bell wheel: a big painted drum on an axle in a little roofed frame; E pushes it round ------------------

function buildWheel(ctx, M, R, kit, at0) {
  const { scene, world } = ctx;
  const x = at0.x, z = at0.z;
  const y = kit.H(x, z);
  const b = kit.b(x, z);
  const ry = -0.35;
  const P = at(x, y, z, ry);
  // plinth, frame, roof
  b.add(box(1.15, 0.26, 1.15), M.stone, A(P, 0, -0.06, 0));
  b.add(box(1.25, 0.05, 1.25), M.slate, A(P, 0, 0.18, 0));
  for (const sx of [-1, 1]) {
    b.add(litTop(box(0.13, 2.25, 0.13), 0.1), M.timber, A(P, sx * 0.62, 0.2, 0));
  }
  b.add(litTop(boxC(1.5, 0.12, 0.16), 0.16), M.timber, A(P, 0, 2.36, 0));
  b.add(litTop(boxC(0.16, 0.12, 1.1), 0.16), M.timber, A(P, 0, 2.36, 0));
  // a little four-sided roof (a red hat with a gold knob), like the lanterns'
  b.add(box(1.18, 0.07, 1.18), M.timber, A(P, 0, 2.42, 0, Math.PI / 4 * 0));
  b.add(cone(1.02, 0.5, 4), M.red, A(P, 0, 2.47, 0, Math.PI / 4));
  b.add(blob(0.08, { detail: 0 }), M.gold, A(P, 0, 3.0, 0));
  // the axle's bearings
  b.add(cyl(0.07, 0.07, 0.12, 8), M.iron, A(P, 0, 0.2, 0));
  b.add(cyl(0.07, 0.07, 0.1, 8), M.iron, A(P, 0, 2.2, 0));

  // the drum (its own meshes, it turns): plain colour bands, gold rims, eight gold ribs so the turning shows
  const pb = new PBuilder();
  const r = 0.42, h0 = 0.48, h1 = 1.92;
  pb.add(new THREE.CylinderGeometry(0.035, 0.035, 2.0, 6).translate(0, 1.2, 0), M.iron);
  const band = (ya, yb, mat, rr = r) => pb.add(new THREE.CylinderGeometry(rr, rr, yb - ya, 16, 1, false).translate(0, (ya + yb) / 2, 0), mat);
  band(h0, h0 + 0.16, M.ochre);
  band(h0 + 0.16, h0 + 0.5, M.red);
  band(h0 + 0.5, h0 + 0.62, M.teal, r + 0.008);
  band(h0 + 0.62, h1 - 0.16, M.red);
  band(h1 - 0.16, h1, M.ochre);
  for (const yy of [h0, h1]) pb.add(new THREE.TorusGeometry(r + 0.01, 0.03, 4, 16).rotateX(Math.PI / 2).translate(0, yy, 0), M.gold);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    pb.add(boxC(0.05, h1 - h0 - 0.34, 0.035).translate(Math.cos(a) * (r + 0.012), (h0 + h1) / 2, Math.sin(a) * (r + 0.012)).rotateY(0), M.gold);
  }
  // a cap on top, and a little knob handle low on the drum (pushing it)
  pb.add(cone(r + 0.03, 0.14, 16).translate(0, h1, 0), M.teal);
  pb.add(blob(0.05, { detail: 0 }), M.gold, at(0, h1 + 0.16, 0));
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.4;
    pb.add(cyl(0.03, 0.03, 0.12, 5).rotateZ(Math.PI / 2).translate(r + 0.06, h0 + 0.08, 0).rotateY(a), M.timber);
  }
  const drum = pb.build({ name: 'mprops:wheel:drum' });
  const group = new THREE.Group();
  group.name = 'mprops:wheel';
  group.position.set(x, y, z);
  group.rotation.y = ry;
  group.add(drum);
  scene.add(group);
  kit.collide({ x, z, r: 0.66 });
  kit.pool({ x, z, rx: 0.7, rz: 0.7, ry, box: true, lean: 0.2, strength: 0.7 });
  kit.drift(x, z, 0.6, { k: 0.8 });

  const st = { w: 0, a: 0 };
  const wheel = {
    x, y, z, group,
    get speed() {
      return st.w;
    },
    /** push it round (k about 1): it spins up and runs down over several seconds */
    spin(k = 1) {
      st.w = Math.min(7, st.w + 3.4 * k);
      return st.w;
    },
    update(dt) {
      if (st.w === 0) return;
      st.w *= Math.exp(-dt * 0.42);
      if (st.w < 0.02) st.w = 0;
      st.a = (st.a + st.w * dt) % (Math.PI * 2);
      drum.rotation.y = st.a;
    },
  };
  world.addInteractable({
    id: 'props.wheel', pos: [x, y + 1.0, z], r: 1.35, label: 'Turn the wheel', icon: 'hand',
    onInteract(actor, w) {
      wheel.spin(1);
      actor?.gesture?.('reach');
      w.emit?.('props', { id: 'wheel', speed: st.w, actor });
    },
  });
  return wheel;
}

// ---- stats and hooks -----------------------------------------------------------------------------------------------

function triCount(o) {
  let n = 0, d = 0;
  o?.traverse?.((m) => {
    if (!m.isMesh || !m.geometry) return;
    const g = m.geometry;
    const t = (g.index ? g.index.count : g.attributes.position.count) / 3;
    n += t * (m.isInstancedMesh ? m.count : 1);
    d++;
  });
  return { n, d };
}

function stats(ctx, P) {
  let tris = 0, draws = 0;
  const add = (o) => {
    if (!o) return;
    const s = triCount(o);
    tris += s.n;
    draws += s.d;
  };
  for (const g of Object.values(P.regions)) add(g);
  for (const m of P.flags.meshes) add(m);
  for (const m of P.lanterns.meshes || []) add(m);
  add(P.drifts);
  for (const b of P.bells) add(b.group);
  add(P.greatBell?.group);
  add(P.wheel?.group);
  for (const m of P.bridge?.meshes || []) add(m);
  for (const m of P.keeper?.meshes || []) if (!m.isPoints) add(m);
  for (const m of P.chimes?.meshes || []) add(m);
  // particles: braziers (2), bells' snow (1)
  draws += (P.braz?.meshes?.length || 0) + (P.B?.meshes?.length || 0) + (P.keeper ? 1 : 0);
  const fs = P.flags.stats();
  return { triangles: Math.round(tris), draws, flags: fs.flags, lines: fs.lines, lanterns: P.lanterns.list.length, lights: P.lanterns.lamps.length + (P.braz?.braziers?.length || 0) };
}

// window.__monasteryProps (beside __isle and __monastery):
//   .api                     the module's return value
//   .ring(i, k)              swing bell i (0..4, or 'great') with strength k (no notes: bells.js plays those)
//   .lantern(i, on)          light (true), put out (false) or give back to the night ('auto') lantern i
//   .bellLantern(i, on)      bell i's lantern
//   .lightAll(on)            every lantern and brazier (true, false or 'auto')
//   .spin(k)                 push the bell wheel
//   .puff(x, z, k, r)        lift the flags near (x, z)
//   .stats()                 triangles, draws, flags, lanterns, lights
//   .keeper() / .keeperAt(h) the keeper's traces now / what the clock says at hour h (look round 3)
//   .chimes() / .chimeStrikes()  the wind chimes' swing and their last strikes (look round 3)
function installHooks(ctx, api) {
  if (typeof window === 'undefined') return;
  window.__monasteryProps = {
    api,
    ring(i = 0, k = 1) {
      const b = i === 'great' ? api.greatBell : api.bells[i];
      b?.swing(k);
      return !!b;
    },
    lantern(i, on = true) {
      const l = api.lanterns[i];
      if (!l) return null;
      return on === 'auto' ? l.auto() : l.light(on);
    },
    bellLantern(i, on = true) {
      const b = i === 'great' ? api.greatBell : api.bells[i];
      return b ? b.lantern(on) : null;
    },
    lightAll: (on = true) => api.lightAll(on),
    beacon: BEACON, // the lanterns' and braziers' zoomed-out beacons (props-lights.js), live
    spin: (k = 1) => api.wheel?.spin(k),
    puff: (x, z, k = 1, r = 7) => api.flags.puff(x, z, k, r),
    stats: () => api.stats(),
    /** the keeper's traces now: { morning, prints, strip, cover, broom, heap, kettle, steam, heat, feed, scuffed } */
    keeper: () => api.keeper?.state() || null,
    /** what the clock alone says at hour h */
    keeperAt: (h) => api.keeper?.at(h) || null,
    /** the chimes' swing and strike counts; chimeStrikes: the last strikes [{ t, c, i, k }] */
    chimes: () => api.chimes?.state() || null,
    chimeStrikes: () => api.chimes?.strikes.slice() || [],
  };
}
