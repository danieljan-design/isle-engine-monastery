import * as L from './layout.js';

// The Snow Monastery, world three (docs/monastery/DESIGN.md): a small mountain monastery on a floating peak above
// the cloud sea, on the main engine's island profile (sun, moon, snow cover, weather, the cloud sea). This file only
// wires the modules together; the plan is layout.js.
//
// Each module exports build(ctx) and may return { update(dt, t), post(post, env), ... }. Modules build in MODULES'
// order; a later one reads an earlier one's return value from ctx.modules.<name> (check it exists). Only modules
// whose file exists are loaded (the dev server lists the folder, so a module not written yet costs no 404), and one
// that throws is logged and skipped, so one broken part never takes the peak down.
//
//   ?only=terrain,sky     build only those modules        ?skip=life     build all but those
//   ?season=2             start in that season (winter, 3, is the default here)
//
// Characters (characters.js, the mountaineer) returns { controls, hud? }; app.js uses the controls instead of its
// free camera. The HUD config (the mountain's wording, place card, bells) comes later as hud.js: the hook is
// hudConfig() below, which loads it when the file exists, else the characters module's or none.

export const MODULES = ['terrain', 'water', 'flora', 'buildings', 'lift', 'props', 'life', 'sky', 'characters', 'bells', 'sound'];

const PLAY_PPU = 13;

/** which files exist in this folder: the dev server's folder listing (no 404s); elsewhere null (try them all) */
async function listing() {
  if (typeof location === 'undefined' || !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) return null;
  try {
    const r = await fetch(new URL('./', import.meta.url), { cache: 'no-store' });
    if (!r.ok) return null;
    const html = await r.text();
    if (!/href="index\.js"/.test(html)) return null;
    return new Set([...html.matchAll(/href="([^"?#/]+\.js)"/g)].map((m) => m[1]));
  } catch {
    return null;
  }
}

export async function build(ctx) {
  const { world, params, rig, env, engine } = ctx;
  const t0 = performance.now();

  // the island profile (the default; set explicitly so nothing left over from a lab carries in), winter by default
  env.setProfile?.('island', { engine });
  if (!params?.has('season')) env.setSeason(3, true);

  ctx.layout = L;
  world.bounds = L.BOUNDS;
  world.heightAt = L.height;
  // surfaces first (the bridge, stairs, decks a module adds), then the plan's ground
  world.surfaceAt = (x, z) => {
    if (L.BRIDGE.heightAt(x, z) !== null) return 'wood';
    if (L.stairAt(x, z) !== null) return 'stone';
    if (world.onSurface(x, z)) return 'wood';
    return L.surfaceAt(x, z);
  };
  world.walkable = (x, z) => world.onSurface(x, z) || L.walkable(x, z);
  // the rope bridge's deck is walkable from the start (the bridge mesh is another module's; this is its surface)
  world.addSurface(L.BRIDGE.heightAt);

  const files = await listing();
  const only = params?.get('only')?.split(',').map((s) => s.trim()).filter(Boolean);
  const skip = params?.get('skip')?.split(',').map((s) => s.trim()) || [];
  const apis = [];
  ctx.modules = {};
  for (const name of MODULES) {
    if ((only && !only.includes(name)) || skip.includes(name)) continue;
    if (files && !files.has(`${name}.js`)) continue; // not written yet
    const t1 = performance.now();
    try {
      const mod = await import(`./${name}.js`);
      if (typeof mod.build !== 'function') throw new Error(`${name}.js has no build(ctx) export`);
      const api = (await mod.build(ctx)) || {};
      api.name = name;
      apis.push(api);
      ctx.modules[name] = api;
      console.info(`[monastery] ${name}: ${Math.round(performance.now() - t1)} ms`);
    } catch (e) {
      console.error(`[monastery] module "${name}" failed:`, e);
    }
  }

  // the camera at the spawn, at the play zoom, from the south-east
  const s = L.SITES.spawn;
  rig.goal.target.set(s.x, L.height(s.x, s.z) + 0.9, s.z);
  rig.goal.ppu = PLAY_PPU;
  rig.goal.azimuth = 45;
  rig.cut();

  const hud = await hudConfig(ctx, files);
  console.info(`[monastery] built in ${Math.round(performance.now() - t0)} ms (${apis.map((a) => a.name).join(', ') || 'no modules'})`);

  return {
    modules: apis,
    layout: L, // the plan, read only (the HUD's place card can name the areas from L.placeAt)
    controls: ctx.modules.characters?.controls || null,
    hud,
    update(dt, t) {
      for (const a of apis) {
        try {
          a.update?.(dt, t);
        } catch (e) {
          if (!a._failed) console.error(`[monastery] module "${a.name}" update failed:`, e);
          a._failed = true;
        }
      }
    },
    post(post, envr) {
      for (const a of apis) a.post?.(post, envr);
    },
  };
}

/**
 * The scene's HUD config (ui/hud-config.js lays it over the island's). Hook: hud.js in this folder exporting
 * monasteryHud(ctx) (or a default export / `hud` object) wins when it exists; else the characters module's `hud`;
 * else the place card from the plan only.
 */
async function hudConfig(ctx, files) {
  if (!files || files.has('hud.js')) {
    try {
      const m = await import('./hud.js');
      const f = m.monasteryHud || m.default || m.hud;
      const cfg = typeof f === 'function' ? f(ctx) : f;
      if (cfg) return cfg;
    } catch (e) {
      if (files) console.error('[monastery] hud.js failed:', e);
    }
  }
  if (ctx.modules.characters?.hud) return ctx.modules.characters.hud;
  if (ctx.hud) return ctx.hud;
  return { place: { at: (x, z) => L.placeAt(x, z), far: 'The Snow Monastery' } };
}
