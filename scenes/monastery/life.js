import * as THREE from 'three';
import { Rng } from '../../engine/noise.js';
import { defineMonasteryLifeRamps, SetBank, Conditions, PoolShadows, DeepPools, Puffs, PlayerWatch, makeTreeView } from './life-kit.js';
import { resolvePlaces } from './life-places.js';
import { buildYeti } from './life-yeti.js';

// Creatures of the Snow Monastery (DESIGN.md section 4): the yeti (the star), three yaks, four ibex, five snow hares,
// a flock of choughs, a snow leopard and the monastery's fat ginger cat. All seeded, calm, never busy; they follow the
// hour and the weather and react to the mountaineer and his lamp.
//
// The simulation runs in update() (fixed steps); the creatures are posed once per drawn frame in post(). The yeti,
// the leopard and the cat are skinned rigs (the Crypt's hero kit); the herds and flocks are instanced parts (the
// island's life kit), refilled each frame without allocations. Notes and the API: docs/monastery/life.md.
//
// World events sent (source 'life'): 'yeti' { what: 'stir' | 'pat' }, 'snore', 'step' { kind }, 'yak' { what: 'hum'
// | 'bell' }, 'chough', 'hare', 'cat' { what: 'meow' | 'purr' }. Listened for: 'lamp' { raised } (the mountaineer).

export async function build(ctx) {
  const t0 = performance.now();
  defineMonasteryLifeRamps();
  const { scene, world, env, rig } = ctx;
  const L = ctx.layout;
  const cond = new Conditions(env);
  const bank = new SetBank(scene);
  const K = {
    ctx,
    L,
    scene,
    world,
    env,
    rig,
    cond,
    bank,
    modules: ctx.modules || {},
    rng: new Rng(3141),
    shadows: new PoolShadows(ctx, 64),
    deep: new DeepPools(ctx, 8),
    // firm contact shadows for small white creatures on white snow (the hares, look round 3): a solid core, a short rim
    firm: new PoolShadows(ctx, 8, { strength: 1, lean: 0.04, solid: 0.7, depth: 1.05 }),
    puffs: new Puffs(scene),
    emit: (type, pos, extra) => world.emit(type, { x: pos.x, y: pos.y, z: pos.z, source: 'life', ...extra }),
  };
  K.player = new PlayerWatch(K);
  K.view = makeTreeView(K);
  const places = resolvePlaces(K);
  K.places = places;

  const systems = [];
  const add = async (name, load) => {
    try {
      const s = await load();
      if (!s) return null;
      s.name = name;
      systems.push(s);
      return s;
    } catch (e) {
      console.error(`[life] ${name} failed:`, e);
      return null;
    }
  };
  const yeti = await add('yeti', () => buildYeti(K, places));
  const yaks = await add('yaks', async () => (await import('./life-yaks.js')).buildYaks(K, places));
  const ibex = await add('ibex', async () => (await import('./life-ibex.js')).buildIbex(K, places));
  const hares = await add('hares', async () => (await import('./life-hares.js')).buildHares(K, places));
  const choughs = await add('choughs', async () => (await import('./life-choughs.js')).buildChoughs(K, places));
  const leopard = await add('leopard', async () => (await import('./life-leopard.js')).buildLeopard(K, places));
  const cat = await add('cat', async () => (await import('./life-cat.js')).buildCat(K, places));
  // look round 3, enrichment: snow finches, the night's tracks in the morning, the yeti's turnips, the hot-spring rest
  // (?enrich=0 leaves these four out, for measuring)
  const enrich = ctx.params?.get?.('enrich') !== '0';
  const finches = enrich ? await add('finches', async () => (await import('./life-finches.js')).buildFinches(K, places)) : null;
  const tracks = enrich ? await add('tracks', async () => (await import('./life-tracks.js')).buildTracks(K, places)) : null;
  K.tracks = tracks;
  const turnips = enrich ? await add('turnips', async () => (await import('./life-turnips.js')).buildTurnips(K, places)) : null;
  K.turnips = turnips;
  const rest = enrich ? await add('rest', async () => (await import('./life-rest.js')).buildRest(K, places, yaks)) : null;

  let time = 0;
  const timing = { update: 0, draw: 0, frames: 0, steps: 0 };
  console.info(`[life] built in ${Math.round(performance.now() - t0)} ms`);

  const creatures = () => {
    const out = [];
    if (yeti) out.push({ id: 'yeti', kind: 'yeti', pos: yeti.pos, state: yeti.state });
    for (const s of systems) if (s.creatures) out.push(...s.creatures());
    return out;
  };

  const api = {
    yeti,
    yaks,
    ibex,
    hares,
    choughs,
    leopard,
    cat,
    finches,
    tracks,
    turnips,
    rest,
    places,
    creatures,
    events: ['yeti', 'snore', 'step', 'yak', 'chough', 'hare', 'cat', 'finch'],
    update(dt) {
      const a = performance.now();
      time += dt;
      cond.update(dt);
      K.player.update(dt);
      K.puffs.update(dt);
      for (const s of systems) {
        try {
          s.update?.(dt, time);
        } catch (e) {
          console.error(`[life] ${s.name} update failed:`, e);
          s.update = null;
        }
      }
      timing.update += performance.now() - a;
      timing.steps++;
    },
    post() {
      const a = performance.now();
      bank.begin();
      K.shadows.far = K.firm.far = rig.ppu < 6;
      K.shadows.begin();
      K.deep.begin();
      K.firm.begin();
      for (const s of systems) {
        try {
          s.draw?.(time);
        } catch (e) {
          console.error(`[life] ${s.name} draw failed:`, e);
          s.draw = null;
        }
      }
      K.shadows.end();
      K.deep.end();
      K.firm.end();
      bank.end();
      timing.draw += performance.now() - a;
      timing.frames++;
    },
    /** cost: draw calls and triangles of the module's meshes (visible now), and its own CPU time */
    stats() {
      let meshes = 0, tris = 0, calls = 0;
      scene.traverse((o) => {
        if (!o.visible) return;
        const life = /^life[:]|^yeti|^leopard|^cat:|^lifecat|^life-/.test(o.name) || o.userData.monasteryLife;
        if (!life || !(o.isMesh || o.isPoints)) return;
        meshes++;
        calls++;
        const g = o.geometry;
        const n = g.index ? g.index.count / 3 : g.attributes.position.count / 3;
        tris += o.isInstancedMesh ? n * o.count : o.isPoints ? 0 : n;
      });
      return { meshes, calls, tris: Math.round(tris), ms: { step: +(timing.update / Math.max(1, timing.steps)).toFixed(3), frame: +(timing.draw / Math.max(1, timing.frames)).toFixed(3) } };
    },
    resetTiming() {
      timing.update = timing.draw = 0;
      timing.frames = timing.steps = 0;
    },
    debug: { systems, bank, cond, K },
  };
  // test hooks (docs/monastery/life.md)
  if (typeof window !== 'undefined') window.__monasteryLife = api;
  return api;
}
