import * as THREE from 'three';
import { U } from '../../engine/material.js';
import { smoothstep, clamp, lerp } from '../../engine/noise.js';
import { planPools, buildSurface, buildLips, makeSurfaceMaterial, MAX_RIPS, MAX_VENTS } from './water-pools.js';
import { ramp } from '../../engine/palette.js';
import { Steam } from './water-steam.js';

// Water and ice of the Snow Monastery (docs/monastery/DESIGN.md section 5; notes: docs/monastery/water.md):
//   water-pools.js   the three hot pools (milky turquoise, dithered, rings, bubbles, slush at the waterline), their
//                    ice and slush crust and sinter lips, the overflow trickles, the stream to the south rim
//   water-steam.js   steam puffs off the pools, the stream and its spill, drifting with the wind
//   water-fall.js    the Frozen Fall on the east rim (a curtain of ice columns, the live trickle, drips, frozen
//                    spray), the stream's small spill off the south rim
//   water-tarn.js    the frozen tarn on the West Spur (cracks, wind-polished clear patches, snow dusted at the edges)
//   water-ice.js     icicles: the Frozen Fall's fringe, round the spill (the rim's own are terrain's: terrain-rocks.js)
//
// The API (ctx.modules.water, also window.__monasteryWater.api):
//   pools: [{ name, x, y, z, r, depth, heat, seat?, exit? }]   (top first; the top pool's seat is the one E uses)
//   ripple(x, z, strength = 1) -> bool    slow rings on the water there (false if (x, z) is dry)
//   steamAt(x, z) -> 0..1                  how much steam rises there now
//   addSteam({ x, y, z, r, rate, size, life, tint, cov }) -> { set(o), remove(), rate, on }   a steam source of your own
//   levelAt(x, z) -> y | null, isWater(x, z), fall, tarn, stream
// Every frame is quiet: nothing is emitted per frame (rings come from 'step' events and from what sits in a pool).

const TAU = Math.PI * 2;

export async function build(ctx) {
  const { scene, layout: L, env, world, engine } = ctx;
  const t0 = performance.now();
  if (!L?.POOLS) throw new Error('[water] needs the plan (ctx.layout with POOLS)');
  const T = ctx.modules?.terrain;
  const H = T?.heightAt || L.height;

  // ---- the springs: surfaces, crust, vents ----
  const plan = planPools(L, H);
  const mat = makeSurfaceMaterial();
  const surf = buildSurface(plan, H);
  const surfMesh = new THREE.Mesh(surf.geometry, mat);
  surfMesh.name = 'water:springs';
  scene.add(surfMesh);
  const lips = buildLips(plan, H);
  scene.add(lips.mesh);
  // (look round 1) the sinter's day and night ramps (the splat's 2nd and 4th slots): swapped at dusk and dawn
  const lipRamps = lips.mesh.material.uniforms.uSplatRamps?.value;
  const LIP_DAY = lipRamps ? [lipRamps.y, lipRamps.w] : null;
  const LIP_NIGHT = [ramp('mwater.sinterN'), ramp('mwater.ochreN')];
  const UN = mat.uniforms;
  plan.vents.slice(0, MAX_VENTS).forEach((v, i) => UN.uVents.value[i].set(v.x, v.z, v.r, v.kind));
  UN.uVentCount.value = Math.min(MAX_VENTS, plan.vents.length);
  const tSprings = performance.now();

  // ---- queries ----
  const streamPts = plan.stream.st.map((q) => [q.x, q.z]);
  /** the water surface at (x, z): a pool's level, the stream's, or null */
  function levelAt(x, z) {
    const q = L.poolAt(x, z);
    if (q.d < 0.985 && q.pool) return q.pool.y;
    if (streamPts.length > 1) {
      const n = L.nearestOnPolyline(streamPts, x, z);
      const a = plan.stream.st[n.i], b = plan.stream.st[n.i + 1];
      const hw = lerp(Math.min(a.hwL, a.hwR), Math.min(b.hwL, b.hwR), n.t);
      if (n.d < hw) {
        const lv = lerp(a.level, b.level, n.t);
        if (lv > H(x, z) + 0.01) return lv;
      }
    }
    return null;
  }

  // ---- ripples: a ring buffer of slow rings ----
  let ripN = 0;
  let now = 0;
  function ripple(x, z, strength = 1) {
    if (levelAt(x, z) === null) return false;
    UN.uRip.value[ripN % MAX_RIPS].set(x, z, now, clamp(strength, 0.1, 1.5));
    ripN++;
    UN.uRipCount.value = Math.min(MAX_RIPS, ripN);
    return true;
  }

  // ---- steam ----
  const stFall = [];
  const streamLine = plan.stream.st.filter((_, i) => i % 3 === 0).map((q) => [q.x, q.level, q.z]);
  const sources = [
    // a low veil of small wisps over the whole of each pool, and a plume or two off the vents that lean downwind
    // (look round 1: fuller, so a plume reads by day; the veil a 75 % dither instead of a half one)
    ...plan.pools.map((p) => ({ kind: 'pool', x: p.x, y: p.y, z: p.z, r: p.r, rate: 1.6 * p.heat * p.r * p.r * 0.45, size: 0.25 + 0.06 * p.heat, life: 0.65, tint: 1, cov: 0.75 })),
    ...plan.vents.filter((v) => v.kind === 0).map((v) => ({ kind: 'point', x: v.x, y: L.poolAt(v.x, v.z).pool.y + 0.05, z: v.z, spread: 0.3, rate: 3.8, size: 0.52, life: 1.4, tint: 1, cov: 1 })),
    { kind: 'line', pts: streamLine.slice(0, Math.ceil(streamLine.length * 0.5)), rate: 2.2, size: 0.2, life: 0.8, tint: 0.7 },
    { kind: 'line', pts: streamLine.slice(Math.ceil(streamLine.length * 0.5)), rate: 1.2, size: 0.18, life: 0.7, tint: 0.5 },
    ...plan.trickles.map((tr) => ({ kind: 'point', x: tr.land.x, y: plan.pools[tr.dn].y + 0.1, z: tr.land.z, rate: 1.4, size: 0.2, life: 0.8, tint: 1 })),
  ];
  const steam = new Steam(scene, sources);
  steam.strength = 0.9;
  /**
   * One more point of the springs' own steam for another module (the hot-spring rest's plume round the mountaineer,
   * life-rest.js): puffs rise from a square `r` m round (x, y, z), `rate` puffs a second (scaled like every source by
   * the steam's strength now: more in the cold, at night and in falling snow), each `size` m, living `life` times the
   * usual 3.4 to 5.6 s, carrying `tint` (0..1) of the water's colour, its body at `cov` (0..1) dither coverage.
   * Returns a handle: set({ any of those }) moves or changes it (no allocation: pass the same object every frame if
   * you like), remove() takes it out (its puffs already in the air live on), rate, on. Not counted in steamAt.
   */
  function addSteam(o = {}) {
    const src = { kind: 'point', x: 0, y: 0, z: 0, spread: 0.15, rate: 1, size: 0.26, life: 1, tint: 1, cov: 1 };
    let on = true;
    const handle = {
      set(p) {
        if (!p) return handle;
        if (Number.isFinite(p.x)) src.x = p.x;
        if (Number.isFinite(p.y)) src.y = p.y;
        if (Number.isFinite(p.z)) src.z = p.z;
        if (Number.isFinite(p.r)) src.spread = Math.max(0, p.r);
        if (Number.isFinite(p.rate)) src.rate = Math.max(0, p.rate);
        if (Number.isFinite(p.size)) src.size = p.size;
        if (Number.isFinite(p.life)) src.life = p.life;
        if (Number.isFinite(p.tint)) src.tint = clamp(p.tint);
        if (Number.isFinite(p.cov)) src.cov = clamp(p.cov);
        return handle;
      },
      remove() {
        if (on) steam.remove(src);
        on = false;
        return handle;
      },
      get rate() {
        return src.rate;
      },
      get on() {
        return on;
      },
    };
    handle.set(o);
    steam.add(src);
    return handle;
  }
  const springsC = { x: plan.pools.reduce((a, p) => a + p.x, 0) / plan.pools.length, y: plan.pools[0].y, z: plan.pools.reduce((a, p) => a + p.z, 0) / plan.pools.length };
  const windNow = { x: 0.8, z: 0.5, strength: 0.3 };
  const _w = new THREE.Vector3();
  const readWind = (x, y, z, out) => {
    const W = world.wind || ctx.modules?.sky?.wind;
    if (W?.at) {
      W.at(x, y, z, _w);
      const s = Math.hypot(_w.x, _w.z);
      out.strength = s;
      out.x = s > 1e-4 ? _w.x / s : env.wind.x;
      out.z = s > 1e-4 ? _w.z / s : env.wind.y;
    } else {
      out.x = env.wind.x;
      out.z = env.wind.y;
      out.strength = env.windStrength;
    }
    return out;
  };

  /** how much steam rises at (x, z) now, 0..1 */
  let steamK = 1;
  function steamAt(x, z) {
    let v = 0;
    for (const p of plan.pools) {
      const d = Math.hypot(x - p.x, z - p.z);
      v = Math.max(v, p.heat * (1 - smoothstep(p.r * 0.85, p.r + 1.4, d)));
    }
    if (streamPts.length > 1) {
      const n = L.nearestOnPolyline(streamPts, x, z);
      const k = 1 - n.s / Math.max(1, plan.stream.len);
      v = Math.max(v, (0.25 + 0.3 * k) * (1 - smoothstep(0.4, 1.4, n.d)));
    }
    for (const s of stFall) v = Math.max(v, s.k * (1 - smoothstep(0.4, 2.2, Math.hypot(x - s.x, z - s.z))));
    return clamp(v * steamK);
  }

  // ---- the parts in their own files (each one optional: one that fails is logged and left out) ----
  const parts = {};
  const part = async (name, file, fn) => {
    try {
      const m = await import(file);
      parts[name] = await fn(m);
    } catch (e) {
      console.error(`[water] ${name} failed:`, e);
    }
  };
  const shared = { ctx, L, H, plan, scene, world, env, engine, T, steam, stFall };
  await part('fall', './water-fall.js', (m) => m.buildFalls(shared));
  await part('tarn', './water-tarn.js', (m) => m.buildTarn(shared));
  await part('ice', './water-ice.js', (m) => m.buildIce({ ...shared, fall: parts.fall }));
  const tParts = performance.now();
  // the steam is already up when the world opens
  steam.warm(env, readWind(springsC.x, springsC.y + 1, springsC.z, windNow), 6);

  // ---- night glow: a faint teal light over each pool ----
  const glows = engine?.addLight
    ? plan.pools.map((p, i) => engine.addLight({ pos: new THREE.Vector3(p.x, p.y + 0.55, p.z), radius: 2.6 + p.r * 0.45, color: '#62c7b8', intensity: 0.55 + 0.25 * p.heat, flicker: 0, night: true, seed: 11 + i }))
    : [];

  // ---- sound zones (static): the springs' bubbling, the stream, the spill and the fall's trickle ----
  const zones = [];
  const zone = (kind, x, y, z, r, gain) => zones.push(world.addZone({ kind, pos: new THREE.Vector3(x, y, z), r, gain }));
  zone('springs', springsC.x, springsC.y, springsC.z, 9, 0.6);
  for (let i = 0; i < plan.stream.st.length; i += 25) {
    const q = plan.stream.st[i];
    zone('river', q.x, q.level, q.z, 5, 0.3);
  }
  for (const f of parts.fall?.zones || []) zone(f.kind, f.x, f.y, f.z, f.r, f.gain);

  // ---- the top pool's seat (E): beside where the yeti soaks (he sits at the middle), facing the view ----
  const top = plan.pools[0];
  const seatAt = (p, dirA) => {
    const ca = Math.cos(dirA), sa = Math.sin(dirA);
    const k = Math.round((((dirA / TAU) % 1) + 1) % 1 * p.N) % p.N;
    let r = p.r * 0.4;
    for (let rr = p.r * 0.4; rr < p.rin[k] - 0.2; rr += 0.04) {
      if (p.y - H(p.x + ca * rr, p.z + sa * rr) >= 0.6) r = rr;
    }
    const x = p.x + ca * r, z = p.z + sa * r;
    const gr = p.rs[k] + p.w[k] + 0.45;
    const gx = p.x + ca * gr, gz = p.z + sa * gr;
    // out onto the bank: the nearest walkable point round the seat's side
    let exit = null;
    for (let ring = 0; ring < 6 && !exit; ring++) {
      for (const da of [0, 0.25, -0.25, 0.5, -0.5, 0.8, -0.8]) {
        const a = dirA + da, rr = p.rs[k] + p.w[k] + 0.4 + ring * 0.25;
        const ex = p.x + Math.cos(a) * rr, ez = p.z + Math.sin(a) * rr;
        if ((world.walkable ? world.walkable(ex, ez) : L.walkable(ex, ez)) && L.poolAt(ex, ez).d > 1.05) {
          exit = { x: ex, z: ez, y: H(ex, ez) };
          break;
        }
      }
    }
    return { x, y: H(x, z), z, ry: Math.PI / 4, bath: true, gear: { x: gx, y: H(gx, gz), z: gz, ry: dirA + Math.PI }, exit: exit || { x: gx, z: gz, y: H(gx, gz) } };
  };
  if (top) top.seat = seatAt(top, -Math.PI / 4);
  const hero = () => ctx.modules?.characters?.mountaineer || null;
  const glide = { on: false, t: 0, dur: 0.6, a: new THREE.Vector3(), b: new THREE.Vector3(), ry: 0, then: null, fn: null };
  glide.fn = (out) => {
    const k = smoothstep(0, 1, glide.t / glide.dur);
    out.x = lerp(glide.a.x, glide.b.x, k);
    out.z = lerp(glide.a.z, glide.b.z, k);
    out.y = lerp(glide.a.y, glide.b.y, k) + Math.sin(k * Math.PI) * 0.22;
    out.ry = glide.ry;
    return out;
  };
  const startGlide = (h, to, ry, then) => {
    if (typeof h.carry !== 'function') {
      then?.();
      return;
    }
    glide.a.set(h.pos.x, h.pos.y, h.pos.z);
    glide.b.set(to.x, to.y, to.z);
    glide.ry = ry;
    glide.t = 0;
    glide.dur = clamp(Math.hypot(to.x - h.pos.x, to.z - h.pos.z) * 0.32, 0.35, 0.8);
    glide.then = then;
    glide.on = true;
    h.carry(glide.fn);
  };
  const sitIn = (p = top) => {
    const h = hero();
    if (!h?.sitAt || !p?.seat) return false;
    const s = p.seat;
    startGlide(h, s, s.ry, () => h.sitAt({ x: s.x, y: s.y, z: s.z, ry: s.ry, bath: true, gear: s.gear }));
    return true;
  };
  let pendingExit = false;
  const spring = top
    ? world.addInteractable({
        id: 'water:spring',
        pos: [top.x, top.y, top.z],
        r: top.r + 0.15,
        label: 'Sit in the hot spring',
        icon: 'hand',
        selfGesture: true,
        onInteract() {
          const h = hero();
          if (!h?.sitAt) return;
          if (h.sitting) h.sitAt(null);
          else sitIn(top);
        },
      })
    : null;
  // footfalls in the water ring it; getting up out of a pool walks him out onto the bank
  world.on?.((type, d) => {
    if (!d) return;
    if (type === 'step' && Number.isFinite(d.x) && (d.surface === 'water' || d.kind === 'yeti')) ripple(d.x, d.z, d.kind === 'yeti' ? 1.2 : 0.7);
    if (type === 'sit' && d.on === false && d.bath) pendingExit = true;
  });

  const K = { night: 0, cold: 1, winter: 1, steamK: 1, snowing: 0 };
  // ---- what sits in a pool gets slow rings round it ----
  const sitters = { hero: 0, yeti: 0 };

  console.info(
    `[water] springs ${Math.round(tSprings - t0)} ms, parts ${Math.round(tParts - tSprings)} ms; ${surf.tris} water tris, ${lips.tris} crust tris; ` +
      `${plan.pools.length} pools, stream ${plan.stream.len.toFixed(1)} m, ${plan.trickles.length} trickles; ${Object.keys(parts).join(', ')}`,
  );

  const api = {
    pools: plan.pools.map((p) => ({ name: p.name, x: p.x, y: p.y, z: p.z, r: p.r, depth: p.depth, heat: p.heat, seat: p.seat ? { x: p.seat.x, y: p.seat.y, z: p.seat.z, ry: p.seat.ry } : null, exit: p.seat?.exit || null })),
    stream: { pts: plan.stream.st.map((q) => [q.x, q.level, q.z]), lip: plan.stream.lip },
    fall: parts.fall?.anchor || null,
    tarn: parts.tarn?.anchor || null,
    ripple,
    steamAt,
    addSteam,
    levelAt,
    isWater: (x, z) => levelAt(x, z) !== null,
    /** sit the mountaineer in the top pool (as E does), or get him out */
    sitIn,
    zones,
    meshes: () => {
      const out = [];
      scene.traverse((o) => {
        if ((o.isMesh || o.isPoints) && /^water:/.test(o.name)) out.push(o);
      });
      return out;
    },
    stats() {
      let tris = 0, calls = 0;
      for (const o of api.meshes()) {
        if (!o.visible) continue;
        let par = o.parent, vis = true;
        while (par) {
          if (!par.visible) vis = false;
          par = par.parent;
        }
        if (!vis) continue;
        calls++;
        if (o.isPoints) continue;
        const g = o.geometry;
        const n = (g.index ? g.index.count : g.attributes.position.count) / 3;
        tris += o.isInstancedMesh ? n * o.count : n;
      }
      return { calls, tris: Math.round(tris), steam: steam.ps.count, parts: Object.keys(parts) };
    },
    update(dt, t) {
      now = t;
      // night by the clock (as Homestead's water), the grey weathers a tone down, slush in the cold
      const h = env.hour;
      const night = clamp(1 - smoothstep(4.9, 6.4, h) + smoothstep(19.0, 20.5, h));
      UN.uNightK.value = night;
      if (LIP_DAY) {
        const n = night > 0.55 ? LIP_NIGHT : LIP_DAY;
        lipRamps.y = n[0];
        lipRamps.w = n[1];
      }
      const w = env.weights;
      UN.uWeatherShift.value = 1 * w.rain + 1 * (env.stormy ?? w.storm);
      const winter = env.seasonWeight(3);
      const cold = clamp(winter + 0.55 * (env.seasonWeight(0) + env.seasonWeight(2)));
      UN.uSlush.value = cold;
      UN.uFlakes.value = (w.snow + (env.stormy ?? w.storm) + w.rain * 0.6) * smoothstep(8, 12, U.uPPU.value);
      UN.uGlowK.value = 0.0;
      // steam: more in the cold, at night and in falling snow; the wind at the springs drifts it
      steamK = clamp(0.45 + 0.4 * cold + 0.2 * night + 0.25 * (w.snow + (env.stormy ?? w.storm)) - 0.25 * env.seasonWeight(1), 0.25, 1.25);
      steam.strength = steamK;
      steam.update(dt, env, readWind(springsC.x, springsC.y + 1, springsC.z, windNow));
      // the glow lights: by the clock (a faint teal over the warm water)
      for (const g of glows) g.on = night > 0.3;

      // the mountaineer and the yeti in a pool: slow rings round them
      const hh = hero();
      if (hh?.pos) {
        const q = L.poolAt(hh.pos.x, hh.pos.z);
        const inPool = q.d < 1 && hh.pos.y < (q.pool?.y ?? 0) - 0.15;
        if (inPool) {
          sitters.hero -= dt;
          if (sitters.hero <= 0) {
            ripple(hh.pos.x + Math.sin(t * 1.7) * 0.15, hh.pos.z + Math.cos(t * 1.3) * 0.15, hh.sitting ? 0.8 : 1.1);
            sitters.hero = hh.sitting ? 2.1 + (Math.sin(t * 0.7) + 1) * 0.5 : 0.6;
          }
        }
      }
      const y = ctx.modules?.life?.yeti?.st;
      if (y && y.soakY > 0.15) {
        sitters.yeti -= dt;
        if (sitters.yeti <= 0) {
          ripple(y.x + Math.cos(t * 0.9) * 0.3, y.z + Math.sin(t * 1.1) * 0.3, 1.25);
          sitters.yeti = 1.7 + (Math.cos(t * 0.6) + 1) * 0.45;
        }
      }
      // E: sit in, or out (enabled only while he is out, so E while sitting is his own: get up)
      if (spring) spring.enabled = !(hh?.sitting);
      if (glide.on && hh) {
        glide.t += dt;
        if (glide.t >= glide.dur) {
          glide.on = false;
          hh.carry?.(null);
          const then = glide.then;
          glide.then = null;
          then?.();
        }
      }
      if (pendingExit) {
        pendingExit = false;
        const p = top;
        if (hh && p?.seat && L.poolAt(hh.pos.x, hh.pos.z).d < 1.02) {
          const e = p.seat.exit;
          startGlide(hh, e, Math.atan2(e.x - hh.pos.x, e.z - hh.pos.z), null);
        }
      }
      K.night = night; K.cold = cold; K.winter = winter; K.steamK = steamK; K.snowing = clamp(w.snow + (env.stormy ?? w.storm) + 0.5 * w.rain);
      for (const k in parts) parts[k]?.update?.(dt, t, K);
    },
  };
  if (typeof window !== 'undefined') {
    window.__monasteryWater = {
      api,
      sit: () => sitIn(top),
      stand: () => hero()?.sitAt?.(null),
      ripple,
      steamAt,
      stats: () => api.stats(),
      plan,
      parts,
      steam,
      material: mat,
    };
  }
  return api;
}
