import { makeFx } from './characters-fx.js';
import { buildMountaineer, KIND } from './characters-mountaineer.js';
import { makeControls, PLAY_PPU } from './characters-controls.js';

// characters: the mountaineer (the Snow Monastery's one hero) and the controls that drive him. app.js uses these
// controls instead of its plain free camera; the HUD reads controls.mode, setMode, player and nearest.
// Built on the Crypt's hero kit (scenes/crypt/hero-kit.js, read only). Notes: docs/monastery/mountaineer.md.
//
//   build(ctx) -> { controls, mountaineer, update, post }
//
// mountaineer (the hero object; world.actor while you play him):
//   pos, facing, mover, state, lights, light('lamp'), size     the kit's hero interface (hero-kit.js makeHero)
//   carry(fn | null)        carried (the cable lift): fn(out) returns { x, y, z, ry? } each step; input is ignored
//   sitAt({ x, y, z, ry, bath?, gear? } | null)   sit on a seat (a bench, a hot spring's ledge), or get up
//   pose(name, phase), release()   freeze for stills: 'idle' 'walk' 'run' 'slide' 'lamp' 'hop' 'sit' 'stamp' 'blow'
//                                  'check' 'view' 'interact' 'wave' 'pat' 'ring'
//   gesture(name)           play one of those (interactables: 'pat' a yak, 'ring' a bell, 'reach', 'wave')
//   raiseLamp(on), raised, sliding, sitting, carried, signature()
// World events: 'step' { kind, surface, x, z, run, side } (the kit's), 'land', 'lamp' { raised }, 'slide' { on },
// 'sit' { on, bath }, 'carry' { on }, 'clink' { k }, 'creak' { k }, 'hero' { action, phase }, 'interact' { id }.
// Every footfall also calls world.prints?.stamp({ x, z, ry, kind: 'boot', side }); the toboggan stamps 'slide'.
//
// Test hooks (window.__monastery, beside app.js's __isle): see installHooks below.

const DEG = Math.PI / 180;

/** where he starts: the plan's spawn (the Lift Landing), else its landing site, else the lab's origin */
function spawnPoint(L) {
  const S = L?.SITES || {};
  const s = S.spawn || S.landing || S.liftLanding || S.lift?.lower || null;
  if (s && Number.isFinite(s.x) && Number.isFinite(s.z)) return { x: s.x, z: s.z, ry: s.ry };
  return { x: 0, z: 0 };
}

export async function build(ctx) {
  const { rig, world } = ctx;
  const t0 = performance.now();
  const fx = makeFx(ctx);
  const hero = buildMountaineer(ctx, fx);
  const controls = makeControls(ctx, hero, { playPpu: ctx.playPpu ?? PLAY_PPU });
  ctx.controls = controls;

  // he starts at the spawn, facing the camera
  const sp = spawnPoint(ctx.layout);
  const az = (rig.goal.azimuth || 45) * DEG;
  hero.place(sp.x, sp.z, sp.ry ?? Math.atan2(Math.sin(az), Math.cos(az)));
  rig.goal.target.set(hero.pos.x, hero.pos.y + hero.size.focus, hero.pos.z);
  rig.goal.ppu = PLAY_PPU;
  rig.cut();
  installHooks(ctx, hero, controls);
  const tris = hero.rig.meshes.reduce((n, m) => n + (m.mesh.geometry.index ? m.mesh.geometry.index.count / 3 : 0), 0);
  console.info(`[monastery] mountaineer: ${Math.round(performance.now() - t0)} ms, ${tris} triangles, ${hero.rig.meshes.length} meshes`);

  // skin only what can be seen (or cast a shadow into view), as on the island
  const near = () => {
    const t = rig.target;
    const r = (ctx.engine.low.w / rig.ppu) * 0.75 + 12;
    return Math.hypot(hero.pos.x - t.x, hero.pos.z - t.z) < r;
  };
  return {
    controls,
    mountaineer: hero,
    hero,
    kind: KIND,
    // a stopgap HUD config (index.js uses it until the scene's own hud.js exists): the two modes, the moves, the place
    hud: hudConfig(ctx.layout),
    update() {},
    post() {
      if (near()) hero.draw();
      controls.eachFollower('draw');
    },
    /** triangles and draw calls (one skinned mesh per material) */
    stats: () => ({ triangles: tris, meshes: hero.rig.meshes.length }),
    world,
  };
}

/** the HUD's modes and help rows for the mountaineer (ui/hud-config.js lays them over the island's) */
function hudConfig(L) {
  return {
    modes: {
      tip: 'Explore as {1}{2}',
      foot: '{Tab} switches. {W}{A}{S}{D} to walk, {Shift} to run, {E} to use things.',
      list: [
        { id: 'mountaineer', label: 'Mountaineer', icon: 'farmer', key: '1', line: 'Lamp, pack and a long climb', moves: '{Space} Toboggan · {Q} Raise the lamp' },
        { id: 'camera', label: 'Free camera', icon: 'camera', key: '2', line: 'Fly anywhere', who: 'free camera', moves: 'Drag to pan, click to use things' },
      ],
    },
    help: {
      explore: [
        { keys: '{W}{A}{S}{D}', text: 'Walk or pan, arrows too' },
        { keys: '{Shift}', text: 'Run' },
        { keys: '{E}', text: 'Use what is in front of you', modes: true },
        { keys: '{Space}', text: 'Toboggan down a snowy slope, or hop', modes: true },
        { keys: '{Q}', text: 'Hold to raise the lamp', modes: true },
        { keys: '{1}{2}', text: 'Mountaineer, free camera', modes: true },
        { keys: '{Tab}', text: 'Switch', modes: true },
        { keys: '{[}{]}', text: 'Turn the view' },
        { keys: '{+}{&minus;}', text: 'Zoom, or the mouse wheel' },
        { keys: '<em>drag</em><em>or</em><em>click</em>', text: 'Pan the camera, use things', modes: true },
      ],
    },
    place: { at: (x, z) => L?.placeAt?.(x, z) ?? null, far: 'The Snow Monastery' },
    quiet: ['KeyQ'],
  };
}

// ---- test hooks --------------------------------------------------------------------------------------------------
//
//   __monastery.hero()                       the mountaineer (state, rig, mover, lights...)
//   __monastery.play('mountaineer' | 'camera')  who you control (as the 1 and 2 keys do)
//   __monastery.walk(dx, dz, seconds, run)   a scripted walk in a world direction (then __isle.advance(s))
//   __monastery.pose(name, phase)            freeze him for a still ('walk', 'run', 'slide', 'lamp', 'sit'...)
//   __monastery.release()                    back to live play
//   __monastery.lamp(raised)                 Q held (true) or let go (false)
//   __monastery.slide()                      Space as pressed: 'slide' on a snowy slope over 14 degrees, else 'hop'
//   __monastery.key(name, down)              E 'interact', Space 'signature', Q 'second', pressed or released
//   __monastery.cam({ ppu, az, dx, dz, dy, follow })  frame him (free camera unless follow: true)
//   __monastery.teleport(x, z, yawDeg)       put him somewhere (yaw in degrees, 0 faces +z)
//   __monastery.face(deg)                    turn him: 0 faces the camera, 90 shows his left side, 180 his back
//   __monastery.sit({ x, y, z, ry } | null), __monastery.carry(fn | null)
//   __monastery.stats()                      triangles and meshes

function installHooks(ctx, hero, controls) {
  const { rig, env } = ctx;
  const M = (window.__monastery = window.__monastery || {});
  const frame = (o) => {
    rig.goal.target.set(o.x, o.y, o.z);
    if (o.ppu !== undefined) rig.goal.ppu = o.ppu;
    if (o.az !== undefined) rig.goal.azimuth = o.az;
    rig.cut();
    env.settle();
  };
  Object.assign(M, {
    hero: () => hero,
    controls,
    play(mode = 'mountaineer') {
      controls.setMode(mode);
      return controls.mode;
    },
    walk(dx, dz, seconds = 1, run = false) {
      if (controls.mode !== 'mountaineer') {
        // keep the zoom a test set (setMode goes back to the play zoom)
        const ppu = rig.goal.ppu;
        controls.setMode('mountaineer');
        rig.goal.ppu = ppu;
      }
      return controls.debugWalk(dx, dz, seconds, run);
    },
    pose(name = 'idle', phase = 0, opts = {}) {
      return hero.pose(name, phase, opts);
    },
    release() {
      hero.release();
      return true;
    },
    lamp(raised = true) {
      controls.key('second', !!raised);
      return !!raised;
    },
    slide() {
      return hero.signature();
    },
    key(name, down = true) {
      return controls.key(name, down);
    },
    cam(o = {}) {
      controls.setMode(o.follow ? 'mountaineer' : 'camera');
      if (o.az !== undefined) rig.goal.azimuth = o.az;
      frame({ x: hero.pos.x + (o.dx ?? 0), y: hero.pos.y + hero.size.focus + (o.dy ?? 0), z: hero.pos.z + (o.dz ?? 0), ppu: o.ppu, az: o.az });
      return true;
    },
    teleport(x, z, yawDeg) {
      return controls.teleport(x, z, yawDeg === undefined ? undefined : yawDeg * DEG);
    },
    face(deg = 0) {
      hero.facing = (rig.goal.azimuth + deg) * DEG;
      return true;
    },
    sit: (o) => hero.sitAt(o || null),
    carry: (fn) => hero.carry(fn || null),
    stats() {
      const tris = hero.rig.meshes.reduce((n, m) => n + m.mesh.geometry.index.count / 3, 0);
      return { triangles: tris, meshes: hero.rig.meshes.length, bones: hero.rig.bones.length };
    },
  });
}
