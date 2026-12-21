// The Snow Monastery's HUD config (DESIGN.md sections 3, 7 and 8; the fields are ui/hud-config.js's,
// docs/ARCHITECTURE.md "Per-scene HUD config"). index.js loads it after the modules have built (hudConfig) and returns
// it as the scene's `hud`; ui/hud.js lays it over the island's, so whatever is left out reads as on the island. Plain
// data and small functions: nothing here imports the HUD.
//
//   monasteryHud(ctx)   ctx: the scene's build context (ctx.layout, ctx.modules, ctx.controls, ctx.rig, ctx.world, ctx.app)
//
// Modes: 1 the mountaineer, 2 the free camera (characters-controls.js owns the keys). The weathers keep env's ids under
// the mountain's names. The place card names the place from L.placeAt with "Winter · 24 m up" under it (the ground's
// height where you stand, the Landing at 0); after the finale, until you reach the Springs, its second line says where
// the yeti went instead (bells.js hint(), look round 3). The five bells beside the egg pill show how many you rang (bells.js),
// refreshed at once on the world event 'bells'. The sound button and M turn the soundtrack off and on (sound.js listens
// for 'mute'). More adds See the whole mountain (O) and Reset the bells.

const WHOLE = { x: -2, y: 14, z: -6, ppu: 5 }; // the whole peak, as bells.js LOOK.view

export function monasteryHud(ctx = {}) {
  const L = ctx.layout || null;
  const world = ctx.world || null;
  const app = ctx.app || null;
  const rig = ctx.rig || null;
  const controls = ctx.controls || ctx.modules?.characters?.controls || null;
  const bells = ctx.modules?.bells || null;
  const view = bells?.LOOK?.view || WHOLE;

  // a bell rung (or the bells reset): the pill follows at once, not at the HUD's next half-second read
  world?.on?.((type) => {
    if (type === 'bells') app?.hud?.vigils?.();
  });

  /** O: the free camera eases out to the whole peak (1 or Tab comes back to the mountaineer) */
  function wholeMountain() {
    if (!controls || !rig) return;
    controls.setMode('camera');
    rig.goal.target.set(view.x, view.y, view.z);
    rig.goal.ppu = view.ppu;
  }
  const more = [];
  if (controls && rig) more.push({ id: 'whole', label: 'See the whole mountain', icon: 'whole', key: 'O', code: 'KeyO', close: true, run: wholeMountain });
  if (bells?.reset) more.push({ id: 'bells', label: 'Reset the bells', icon: 'bell', close: true, run: () => bells.reset() });

  /** the ground's height where you stand, in whole metres (the bridge's deck on the bridge) */
  const up = (x, z) => {
    const h = world?.standHeight ? world.standHeight(x, z) : L?.height ? L.height(x, z) : 0;
    return Number.isFinite(h) ? Math.max(0, Math.round(h)) : 0;
  };

  return {
    modes: {
      tip: 'Explore as {1}{2}',
      foot: '{Tab} switches. {W}{A}{S}{D} to walk, {Shift} to run, {E} to ring a bell or use things.',
      // docs/monastery/mountaineer.md: Space the toboggan (or a hop on the flat), Q (held) raises the lamp
      list: [
        { id: 'mountaineer', label: 'Mountaineer', icon: 'mountaineer', key: '1', line: 'Lamp, pack and a long climb', moves: '{Space} Toboggan · {Q} Raise the lamp' },
        { id: 'camera', label: 'Free camera', icon: 'camera', key: '2', line: 'Fly anywhere', who: 'free camera', moves: 'Drag to pan, click to use things' },
      ],
    },
    // the six weathers under the mountain's names (env's ids kept: rain is sleet here, storm the blizzard, fog cloud),
    // and a seventh only the mountain has: whiteout, the heavy blizzard (env's mountain profile takes it; art: the Sky
    // panel's picture draws it as the storm). F steps through all seven, after the Blizzard
    weather: {
      list: [
        { id: 'clear', label: 'Clear', icon: 'sun' },
        { id: 'cloudy', label: 'Overcast', icon: 'cloud' },
        { id: 'rain', label: 'Sleet', icon: 'rain' },
        { id: 'storm', label: 'Blizzard', icon: 'storm' },
        { id: 'whiteout', label: 'Heavy blizzard', icon: 'blizzard', art: 'storm' },
        { id: 'fog', label: 'Cloud', icon: 'fog' },
        { id: 'snow', label: 'Snowfall', icon: 'snow' },
      ],
      // drifting on its own (the island's, plus the heavy blizzard: now and then the blizzard deepens into it, and it
      // always eases back through the blizzard)
      driftTo: {
        clear: [['clear', 2], ['cloudy', 3], ['fog', 1]],
        cloudy: [['clear', 3], ['rain', 3], ['fog', 1], ['cloudy', 1]],
        rain: [['cloudy', 3], ['storm', 1], ['clear', 1], ['rain', 1]],
        storm: [['rain', 3], ['cloudy', 1], ['whiteout', 1]],
        whiteout: [['storm', 1]],
        fog: [['clear', 2], ['cloudy', 2]],
        snow: [['cloudy', 2], ['clear', 1], ['snow', 2]],
      },
    },
    // the place card: the place, and "Winter · 24 m up" (the season and the time of day at the Landing, at 0 m)
    place: {
      at: L?.placeAt ? (x, z) => L.placeAt(x, z) : null,
      far: 'The Snow Monastery',
      line: (s) => {
        if (s.far) return `${s.seasonLabel} · ${s.timeWord}`;
        // after the finale, until you get there: where the yeti went (bells.js hint(), look round 3)
        const note = bells?.hint?.();
        if (note) return note;
        const m = up(s.x, s.z);
        return m >= 1 ? `${s.seasonLabel} · ${m} m up` : `${s.seasonLabel} · ${s.timeWord}`;
      },
    },
    eggs: { where: 'on the mountain', clue: 'Look around at different hours and in different weather.' },
    sound: true, // the soundtrack (sound.js): the bar's sound button and M
    glass: true, // bright snow, cloud and open sky behind it
    quiet: ['KeyQ'], // the lamp raised doesn't wake the bar
    help: {
      explore: [
        { keys: '{W}{A}{S}{D}', text: 'Walk or pan, arrows too' },
        { keys: '{Shift}', text: 'Run' },
        { keys: '{E}', text: 'Ring a bell or use things', modes: true },
        { keys: '{Space}', text: 'Toboggan, or hop', modes: true },
        { keys: '{Q}', text: 'Hold to raise the lamp', modes: true },
        { keys: '{1}{2}', text: 'Mountaineer, free camera', modes: true },
        { keys: '{Tab}', text: 'Switch', modes: true },
        { keys: '{[}{]}', text: 'Turn the view' },
        { keys: '{+}{&minus;}', text: 'Zoom, or the mouse wheel' },
        ...(more.some((m) => m.id === 'whole') ? [{ keys: '{O}', text: 'See the whole mountain' }] : []),
        { keys: '<em>drag</em><em>or</em><em>click</em>', text: 'Pan the camera, use things', modes: true },
      ],
    },
    more,
    // the five bells beside the egg pill: how many you rang (0 to 5; DESIGN.md 7). The HUD reads it twice a second and
    // on app.hud.vigils(), which the world event 'bells' calls above. Without the bells module it stays hidden.
    vigils: () => (bells?.count ? bells.count() : null),
    vigilsOf: bells?.of || 5,
    vigilsIcon: 'bell',
    vigilsLabel: (n, of) => `Bells rung: ${n} of ${of}`,
  };
}

export default monasteryHud;
