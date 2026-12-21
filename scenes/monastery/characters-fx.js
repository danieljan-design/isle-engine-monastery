import { Particles } from '../../engine/particles.js';
import { hexToLinear } from '../../engine/palette.js';
import { U } from '../../engine/material.js';

// The mountaineer's little effects: snow kicked up by his boots, the toboggan's spray, his breath in the cold.
// It is the crypt hero kit's shared effects object (hero-kit.js heroFx) with the same fields, made with snowy
// colours and installed on the scene before the hero is built, so the kit's own footstep puff (fx.step) throws
// powder here instead of crypt dust. Nothing is allocated per particle: every emit reuses one record.
//
//   fx.step(surface, x, y, z, run, vel)   a footfall (the kit calls it), more on deep snow
//   fx.snow(x, y, z, n, o)                a puff of powder (a stamp, a landing, the slide's spray)
//   fx.breath(x, y, z, fx, fz, n, k)      a breath cloud from the mouth, drifting with the wind
//   fx.dust / fx.sparks / fx.lit / fx.glow  as the kit's (other code may call them)
//
// Lit particles take the world's light like the snow they come off, so on bright snow they vanish: the shaded bits
// are lit (blue-grey, a touch darker than the snow), the bright bits and the breath are unlit (fx.air) in a tone a
// little over the snow's own, eased from day to moonlight by the clock (U.uNight) and warmed by his lamp at night.

const C = {
  snowMid: hexToLinear('#c4ccd8'),
  snowShade: hexToLinear('#9ba6bb'),
  // the toboggan's spray and wake: powder in its own shade, blue-grey a tone or two under sunlit snow
  sprayShade: hexToLinear('#8590a8'),
  sprayDeep: hexToLinear('#717c96'),
  spark: hexToLinear('#ffd27a'),
  // unlit tones, day and night (the night ones warmed a little by the lamp beside him)
  powderDay: hexToLinear('#f1f4f8'),
  powderNight: hexToLinear('#8d93a6'),
  breathDay: hexToLinear('#f5f7f9'),
  breathNight: hexToLinear('#a7a19c'),
};
const T = [0, 0, 0]; // this emit's unlit tone (Particles.emit copies it)
function tone(day, night, k = 1) {
  const n = U.uNight.value;
  for (let i = 0; i < 3; i++) T[i] = (day[i] + (night[i] - day[i]) * n) * k;
  return T;
}
const rnd = (a, b) => a + Math.random() * (b - a);
// a clump's size in art pixels at the zoom now: 2 at play zoom (ppu 13 to 20), 3 from about ppu 21 (about 0.12 m)
const zoomPx = () => Math.max(1, Math.min(3, Math.round((U.uPPU?.value || 13) * 0.12)));
// the one emit record (Particles.emit copies what it needs)
const E = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 1, size: 1, color: C.snowMid, glow: 0, gravity: 0, drag: 0, shape: 0 };

export function makeFx(ctx) {
  const sc = ctx.scene;
  if (sc.userData.wickHeroFx?.mountaineer) return sc.userData.wickHeroFx;
  const lit = new Particles({ capacity: 700, lit: 1, name: 'mon:hero:lit' });
  const glow = new Particles({ capacity: 160, lit: 0, name: 'mon:hero:glow' });
  const air = new Particles({ capacity: 500, lit: 0, name: 'mon:hero:air' });
  sc.add(lit.points, glow.points, air.points);
  const env = ctx.env;

  /** one bit of powder: shaded ones lit (they take the light), bright ones unlit in the hour's tone */
  function puff(x, y, z, vx, vy, vz, life, color, gravity, drag, size = 1, bright = false) {
    E.x = x; E.y = y; E.z = z;
    E.vx = vx; E.vy = vy; E.vz = vz;
    E.life = life; E.size = size; E.glow = 0; E.gravity = gravity; E.drag = drag; E.shape = 0;
    if (bright) {
      E.color = tone(C.powderDay, C.powderNight);
      air.emit(E);
    } else {
      E.color = color;
      lit.emit(E);
    }
  }

  const fx = {
    mountaineer: true,
    lit,
    glow,
    air,
    /** a footfall on `surface`: powder on snow (a puff now and then walking, every step running), none on stone */
    step(surface, x, y, z, run = 0, vel = null, deep = 0) {
      if (surface === 'water' || surface === 'stone' || surface === 'wood' || surface === 'rock') return;
      const soft = surface === 'snow' ? 1 : surface === 'packed' ? 0.45 : surface === 'ice' ? 0.2 : 0.6;
      const p = (run > 0.5 ? 0.9 : 0.3 + deep * 1.2) * soft;
      let n = Math.random() < p ? 1 + (Math.random() < 0.5 * soft + deep ? 1 : 0) : 0;
      if (run > 0.5 && soft > 0.5) n += 1;
      const vx = vel ? vel.x : 0, vz = vel ? vel.z : 0;
      for (let i = 0; i < n; i++) {
        puff(x + rnd(-0.08, 0.08), y + 0.04, z + rnd(-0.08, 0.08), rnd(-0.35, 0.35) - vx * 0.14, rnd(0.35, 0.8), rnd(-0.35, 0.35) - vz * 0.14, rnd(0.3, 0.55), C.snowShade, 3.2, 2.5, i % 2 ? 1 : 2, i % 2 === 0);
      }
    },
    /** a puff of powder: n bits spread s metres, thrown up at `up` m/s (o: { spread, up, out, vx, vz, life }) */
    snow(x, y, z, n = 4, o = null) {
      const s = o?.spread ?? 0.12, up = o?.up ?? 0.9, out = o?.out ?? 0.6;
      const bx = o?.vx ?? 0, bz = o?.vz ?? 0, life = o?.life ?? 0.5;
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2, r = out * (0.3 + Math.random() * 0.7);
        const col = i % 2 === 0 ? C.snowShade : C.snowMid;
        puff(x + rnd(-s, s), y + 0.03, z + rnd(-s, s), Math.cos(a) * r + bx, up * (0.5 + Math.random() * 0.7), Math.sin(a) * r + bz, life * (0.6 + Math.random() * 0.7), col, 3.4, 2.2, i % 3 === 0 ? 2 : 1, i % 3 === 1);
      }
    },
    /**
     * the toboggan's spray: one bit of snow thrown from (x, y, z) at (vx, vy, vz), now and then a bigger clump.
     * Look round 1 (no spray showed at ppu 20 to 26): the lit bits are a shaded blue-grey a clear tone under sunlit
     * snow, the rest unlit white over its top tone, in 2 and 3 px clumps that hang a little longer, so the fan off
     * each front corner reads against the snow it comes off
     */
    spray(x, y, z, vx, vy, vz, i = 0) {
      // look round 2 (R2-C1): clumps sized by the zoom (2 and 3 px at play zoom, 3 and 4 at ppu 26 and in), so the fan
      // reads at the toboggan shot's ppu 20 to 30 instead of a few pale dots
      const k = i % 10;
      const px = zoomPx();
      const size = k < 6 ? px : k > 7 ? px + 1 : Math.max(1, px - 1);
      const lit = k % 3 !== 0;
      puff(x, y, z, vx, vy, vz, 0.55 + Math.random() * 0.5, k % 2 ? C.sprayShade : C.sprayDeep, 3.6, 1.6, size, !lit);
    },
    /**
     * the toboggan's trail (R2-C1): a puff kicked up off the sled's tail that rides on after it a moment, slower than
     * the sled, so a short dense run of powder (1 to 2 m, longer and wider with speed) hangs right behind him
     */
    trail(x, y, z, vx, vz, i = 0) {
      const px = zoomPx();
      const lit = i % 3 !== 1;
      puff(x, y + 0.04, z, vx, 0.35 + Math.random() * 0.4, vz, 0.28 + Math.random() * 0.22, i % 2 ? C.sprayShade : C.snowShade, 1.2, 2.2, px + (i % 4 === 0 ? 1 : 0), !lit);
    },
    /** a lingering puff of powder (the toboggan's wake): drifts up a little and hangs, a shaded underside to it */
    wake(x, y, z, i = 0) {
      const lit = i % 3 !== 0;
      puff(x + rnd(-0.14, 0.14), y + 0.05, z + rnd(-0.14, 0.14), rnd(-0.18, 0.18), 0.22 + Math.random() * 0.3, rnd(-0.18, 0.18), 0.9 + Math.random() * 0.6, i % 2 ? C.sprayShade : C.snowShade, 0.25, 2.6, i % 4 === 0 ? 2 : 3, !lit);
    },
    /** a breath cloud at the mouth (x, y, z) blowing forward (fx, fz): n puffs, k how hard (running, blowing) */
    breath(x, y, z, dx, dz, n = 3, k = 1) {
      const w = env?.wind, ws = (env?.windStrength ?? 0.3) * 0.9;
      const wx = w ? w.x * ws : 0, wz = w ? w.y * ws : 0;
      for (let i = 0; i < n; i++) {
        const f = (0.25 + 0.2 * Math.random()) * k;
        E.x = x + dx * 0.02 * i;
        E.y = y - 0.01 * i;
        E.z = z + dz * 0.02 * i;
        E.vx = dx * f + wx + rnd(-0.05, 0.05);
        E.vy = 0.1 + Math.random() * 0.12;
        E.vz = dz * f + wz + rnd(-0.05, 0.05);
        E.life = 0.8 + Math.random() * 0.55;
        E.size = i === 0 ? 3 : i === 1 ? 2 : 1;
        E.color = tone(C.breathDay, C.breathNight, i % 2 ? 0.9 : 1);
        E.glow = 0;
        E.gravity = -0.12;
        E.drag = 1.6;
        E.shape = i === 0 ? 3 : 0;
        air.emit(E);
      }
    },
    dust(x, y, z, n = 4, spread = 0.12) {
      fx.snow(x, y, z, n, { spread, up: 0.6, out: 0.5 });
    },
    sparks(x, y, z, o = {}) {
      const n = o.n ?? 8;
      const c1 = Array.isArray(o.color) ? o.color : typeof o.color === 'string' ? hexToLinear(o.color) : C.spark;
      const c2 = Array.isArray(o.color2) ? o.color2 : typeof o.color2 === 'string' ? hexToLinear(o.color2) : c1;
      const sp = o.speed ?? 0.8, up = o.up ?? 0.8;
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2, r = sp * (0.4 + Math.random() * 0.6);
        E.x = x; E.y = y; E.z = z;
        E.vx = Math.cos(a) * r; E.vy = up * (0.5 + Math.random()); E.vz = Math.sin(a) * r;
        E.gravity = o.gravity ?? 1.2; E.drag = o.drag ?? 1.5;
        E.life = (o.life ?? 0.7) * (0.6 + Math.random() * 0.6);
        E.size = o.size ?? 1; E.color = i % 2 ? c2 : c1; E.glow = o.glow ?? 1.6; E.shape = o.shape ?? 0;
        glow.emit(E);
      }
    },
    update(dt) {
      lit.update(dt);
      glow.update(dt);
      air.update(dt);
    },
  };
  ctx.world.onUpdate((dt) => fx.update(dt));
  // the kit's makeHero takes the scene's hero effects from here (hero-kit.js heroFx), so its footfall puffs are ours
  sc.userData.wickHeroFx = fx;
  return fx;
}
