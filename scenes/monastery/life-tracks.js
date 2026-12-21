import { buildPrints } from './terrain-prints.js';
import { Rng } from '../../engine/noise.js';
import { Track, TAU, clamp, smooth } from './life-kit.js';

// Morning tracks (look round 3, enrichment 2): the night's stories in the snow. While the creatures walk their night
// (the yeti's loop from the Hollow down the ledge to the tarn, along the Spur, over the bridge, through the courtyard
// and down to the Springs and home again; the hares' zigzags round the tarn; the yaks' lines out of the pines'
// edge; the leopard padding her ledge; the cat round the kitchen) their prints lie in the snow, and in the morning
// they are still there: from first light (they come in under the last of the dark, 4.6 to 6.2 h) until late morning,
// when they soften and go (the hares' first, from about 10 h; the yeti's last, by about 11.2 h). Fresh snow (any
// snowfall, sleet or blizzard) fills them in (a few seconds' dithered fade) and they stay gone until the next night
// has been walked. So a morning player can follow the yeti's line back up to his cave.
//
// The prints are the terrain's own (terrain-prints.js buildPrints, read only: the same dent, lip and rim, the same
// rules for which ground takes a print), in a second instance of their system that belongs to this file: its own
// buffer, a clock that never runs, and lives written per print. The fade is by the hour (deterministic: a still at
// 8 h shows them, the same every time), never by the frame. One instanced draw while visible (4.6 to 11.3 h), none
// otherwise.
//
// The yeti eating a turnip off his loop (life-turnips.js) adds that detour (his line out to it and back, the crouch
// where he sat to eat) for the coming morning; a new night lays the plain tracks again.

const LIFE = { yeti: 100, hare: 70, yak: 84, cat: 80, leopard: 82 };
const FADE_MAX = 132; // the fade clock's top: every print is gone by then

export function buildTracks(K, places) {
  const { world, cond } = K;
  // (register: false: world.prints, the live prints, stay the terrain's)
  const pr = buildPrints(K.ctx, { heightAt: K.modules.terrain?.heightAt || world.heightAt, register: false });
  const mesh = pr?.mesh;
  const uTime = mesh?.material?.uniforms?.uTime;
  const aPrint = mesh?.geometry?.attributes?.aPrint;
  if (!mesh || !uTime || !aPrint || typeof pr.stamp !== 'function') {
    if (mesh) mesh.visible = false;
    return null;
  }
  mesh.name = 'life:tracks';
  if (pr.trail) {
    pr.trail.visible = false;
    pr.trail.name = 'life:tracks:groove';
  }
  mesh.visible = false;
  const cap = pr.cap || 600;

  // ---- laying prints: each stamp fills the next slot of a fresh buffer, so slot = order; its life is ours
  let n = 0;
  const counts = {};
  function lay(x, z, ry, kind, side, life, scale = 1) {
    if (n >= cap) return false;
    if (!pr.stamp({ x, z, ry, kind, side, scale })) return false;
    aPrint.array[n * 4] = 0;
    aPrint.array[n * 4 + 1] = life;
    aPrint.needsUpdate = true;
    n++;
    counts[kind] = (counts[kind] || 0) + 1;
    if (kind !== 'yeti' && spots.length < 400) spots.push([kind, +x.toFixed(2), +z.toFixed(2)]);
    return true;
  }
  const spots = []; // (where the small ones went, for checks)

  // the yeti: the whole night loop once, out and home (each pass a little to the right of his way, so the two lines
  // lie side by side), a footfall every 0.85 m, alternate feet 0.31 m off his centre line (as his live stepFoot)
  function yetiPrints(rng) {
    const loop = new Track(places.yetiLoop, true);
    const o = {};
    let side = 1;
    for (let s = 0.6; s < loop.len - 0.6; s += 0.85) {
      loop.at(s, o);
      // (round a corner the heading eases: from just behind to just ahead)
      const a = loop.at(s - 0.5, {}), b = loop.at(s + 0.5, {});
      const h = Math.atan2(b.x - a.x, b.z - a.z);
      const c = Math.cos(h), sn = Math.sin(h);
      const off = 0.32 + 0.12 * Math.sin(s * 0.37 + 1.3) + 0.05 * Math.sin(s * 1.7);
      const lx = -off + side * 0.31; // (his right is -x in his frame)
      const x = o.x + lx * c + rng.float(-0.04, 0.04), z = o.z - lx * sn + rng.float(-0.04, 0.04);
      lay(x, z, h + rng.float(-0.12, 0.12), 'yeti', side, LIFE.yeti * rng.float(0.92, 1.15));
      side = -side;
    }
    // the crouch at the tarn: his feet set wide, knuckles in front, shuffled once
    const tarn = (places.yetiStops || []).find((q) => q.kind === 'tarn');
    if (tarn) {
      const f = tarn.face || places.tarn;
      const h = Math.atan2(f.x - tarn.x, f.z - tarn.z);
      crouch(tarn.x, tarn.z, h, rng);
    }
  }
  function crouch(x0, z0, h, rng) {
    const c = Math.cos(h), sn = Math.sin(h);
    const at = (lx, lz) => [x0 + lx * c + lz * sn, z0 - lx * sn + lz * c];
    for (const [dx, dz] of [[0, 0], [0.22, -0.18]]) {
      for (const sd of [1, -1]) {
        const [x, z] = at(sd * 0.4 + dx, dz);
        lay(x, z, h + sd * 0.25, 'yeti', sd, LIFE.yeti * rng.float(1.0, 1.15));
      }
    }
    for (const sd of [1, -1]) {
      const [x, z] = at(sd * 0.28, 0.62);
      lay(x, z, h, 'cat', sd, LIFE.yeti * 1.05, 2.4);
    }
  }

  // the hares: zigzags of bounds round the tarn (two long hind feet side by side in front, two small fore feet one
  // behind the other)
  function harePrints(rng) {
    const R = places.hareRange || { x: places.tarn.x, z: places.tarn.z, r: 8 };
    for (let k = 0; k < 3; k++) {
      let a = rng.float(0, TAU);
      let x = R.x + Math.cos(a) * R.r * rng.float(0.5, 0.95), z = R.z + Math.sin(a) * R.r * rng.float(0.5, 0.95);
      let h = Math.atan2(R.x - x, R.z - z) + rng.float(-1, 1);
      let turn = rng.int(2, 4);
      for (let b = 0; b < 9; b++) {
        const c = Math.cos(h), sn = Math.sin(h);
        const at = (lx, lz) => [x + lx * c + lz * sn, z - lx * sn + lz * c];
        const life = LIFE.hare * rng.float(0.85, 1.15);
        for (const sd of [1, -1]) {
          const [px, pz] = at(sd * 0.085, 0.16);
          lay(px, pz, h, 'hare', sd, life);
        }
        let [px, pz] = at(0.02, -0.12);
        lay(px, pz, h, 'hare', 1, life, 0.62);
        [px, pz] = at(-0.03, -0.3);
        lay(px, pz, h, 'hare', -1, life, 0.62);
        const len = rng.float(1.1, 1.8);
        x += Math.sin(h) * len;
        z += Math.cos(h) * len;
        if (--turn <= 0) {
          h += (rng.next() < 0.5 ? -1 : 1) * rng.float(0.5, 1.1);
          turn = rng.int(2, 4);
        }
        // back towards the range when it strays
        if (Math.hypot(x - R.x, z - R.z) > R.r * 1.1) h = Math.atan2(R.x - x, R.z - z) + rng.float(-0.5, 0.5);
      }
    }
  }

  // the yaks: from where each lay at the pines' edge (a trampled round) out to the morning's grazing, ambling
  function yakPrints(rng) {
    const past = places.pasture;
    const shelter = places.shelter || [];
    shelter.forEach((s, i) => {
      // the trampled round where it lay
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * TAU + rng.float(-0.3, 0.3), r = rng.float(0.8, 1.15);
        lay(s.x + Math.cos(a) * r, s.z + Math.sin(a) * r, a + Math.PI / 2, 'yak', k % 2 ? 1 : -1, LIFE.yak * rng.float(0.9, 1.1));
      }
      // its line out: a few metres, bending
      let x = s.x, z = s.z;
      let h = Math.atan2(past.x - s.x + rng.float(-4, 4), past.z - s.z + rng.float(-4, 4)) + (i - 1) * 0.9;
      let side = 1;
      for (let k = 0; k < 9; k++) {
        const c = Math.cos(h), sn = Math.sin(h);
        for (const lz of [0.6, -0.6]) {
          const lx = side * (lz > 0 ? 1 : -1) * 0.27;
          lay(x + lx * c + lz * sn, z - lx * sn + lz * c, h, 'yak', side, LIFE.yak * rng.float(0.9, 1.1));
        }
        side = -side;
        x += Math.sin(h) * 0.62;
        z += Math.cos(h) * 0.62;
        h += rng.float(-0.25, 0.25);
      }
    });
  }

  // the leopard: padding her ledge to and fro
  function leopardPrints(rng) {
    const lp = places.leopard?.path;
    if (!lp || lp.length < 2) return;
    const [a, b] = lp;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const h = Math.atan2(b[0] - a[0], b[1] - a[1]);
    for (const dir of [1, -1]) {
      let side = 1;
      for (let s = 0.2; s < len - 0.2; s += 0.42) {
        const t = dir > 0 ? s / len : 1 - s / len;
        const hh = dir > 0 ? h : h + Math.PI;
        const c = Math.cos(hh), sn = Math.sin(hh);
        const lx = side * 0.1 + dir * 0.12;
        lay(a[0] + (b[0] - a[0]) * t + lx * c, a[1] + (b[1] - a[1]) * t - lx * sn, hh, 'cat', side, LIFE.leopard * rng.float(0.9, 1.1), 1.7);
        side = -side;
      }
    }
  }

  // the cat: her way from the kitchen's doorstep round to the sill's lane (where the ground takes prints)
  function catPrints(rng) {
    const way = places.catSun?.way;
    const step = places.cat;
    if (!Array.isArray(way) || !way.length || !step) return;
    const pts = [[step.x, step.z], ...way.map((p) => [p.x, p.z])];
    const tr = new Track(pts, false);
    const o = {};
    let side = 1;
    for (let s = 0.3; s < tr.len - 0.3; s += 0.3) {
      tr.at(s, o);
      const c = Math.cos(o.h), sn = Math.sin(o.h);
      lay(o.x + side * 0.05 * c, o.z - side * 0.05 * sn, o.h, 'cat', side, LIFE.cat * rng.float(0.9, 1.1));
      side = -side;
    }
  }

  let base = 0;
  function layBase() {
    pr.clear();
    n = 0;
    spots.length = 0;
    for (const k of Object.keys(counts)) delete counts[k];
    const rng = new Rng(7717);
    const parts = [yetiPrints, harePrints, yakPrints, leopardPrints, catPrints];
    for (const f of parts) {
      try {
        f(rng);
      } catch (e) {
        console.warn('[life] tracks:', f.name, 'failed', e);
      }
    }
    base = n;
    detours = 0;
  }
  let detours = 0;
  layBase();

  // ---- when they show: by the hour, unless snow has filled them since the night was walked
  let filled = false;
  let fillK = 0; // the snow filling them now (0..1 over a few seconds)
  let quietT = 0; // seconds of a dry night (resets `filled`)
  let nightSeen = false;
  const fadeAt = (h) => {
    if (h >= 4.6 && h < 6.2) return FADE_MAX * (1 - smooth((h - 4.6) / 1.6));
    if (h >= 6.2 && h < 9.4) return 0;
    if (h >= 9.4 && h < 11.3) return FADE_MAX * ((h - 9.4) / 1.9);
    return FADE_MAX;
  };
  function update(dt) {
    const h = cond.hour;
    const night = h >= 17.4 || h < 4.6;
    const snowing = cond.snowy > 0.25;
    if (cond.jump) {
      // a still or a jump: as the clock and the weather say now (snow falling now means they are filled)
      filled = snowing;
      fillK = snowing ? 1 : 0;
      quietT = 0;
    }
    if (snowing && !filled) filled = true;
    fillK = filled ? Math.min(1, fillK + dt / 4) : Math.max(0, fillK - dt);
    // a new night: once it has been dry for a while the night's walking lays them again
    if (night && !snowing) {
      quietT += dt;
      if (quietT > 20) {
        filled = false;
        if (detours && !nightSeen) layBase();
        nightSeen = true;
      }
    } else {
      quietT = 0;
      if (!night) nightSeen = false;
    }
    const f = Math.max(fadeAt(h), filled ? FADE_MAX * fillK : 0);
    const show = f < FADE_MAX - 0.5 && cond.cold && n > 0;
    mesh.visible = show;
    if (show) uTime.value = f;
  }

  return {
    update,
    get count() {
      return n;
    },
    counts,
    mesh,
    get filled() {
      return filled;
    },
    /** the yeti's way off his loop to (x, z) and back, his crouch there (a turnip: life-turnips.js) */
    detour(from, to) {
      const rng = new Rng(Math.round(to.x * 131 + to.z * 17));
      const d = Math.hypot(to.x - from.x, to.z - from.z);
      const h = Math.atan2(to.x - from.x, to.z - from.z);
      for (const pass of [0, 1]) {
        const hh = pass ? h + Math.PI : h;
        const c = Math.cos(hh), sn = Math.sin(hh);
        let side = 1;
        for (let s = 0.5; s < d - 0.6; s += 0.85) {
          const t = pass ? 1 - s / d : s / d;
          const lx = -0.3 + side * 0.31;
          lay(from.x + (to.x - from.x) * t + lx * c, from.z + (to.z - from.z) * t - lx * sn, hh, 'yeti', side, LIFE.yeti * rng.float(0.95, 1.15));
          side = -side;
        }
      }
      crouch(to.x - Math.sin(h) * 0.5, to.z - Math.cos(h) * 0.5, h, rng);
      detours++;
    },
    relay: layBase,
    spots,
    stats: () => ({ prints: n, base, detours, visible: mesh.visible, fade: +uTime.value.toFixed(1), filled, counts: { ...counts } }),
  };
}
