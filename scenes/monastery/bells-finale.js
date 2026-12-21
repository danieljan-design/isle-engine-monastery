// The bells' finale (docs/monastery/DESIGN.md section 7, docs/monastery/bells.md): its timeline, the pendulum maths
// the great bell and the tower bell swing by when the finale is scrubbed (a pure function of time), and the yeti's way
// down from his nest to the top hot pool. bells.js plays it; nothing here touches the scene.

export const TAU = Math.PI * 2;
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const sstep = (a, b, v) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** live tunables (window.__monasteryBells.LOOK) */
export const LOOK = {
  pull: 0.42, // E: the mountaineer reaches up and pulls (his 'ring' gesture); the bell swings this much later (s)
  lamp: 0.55, // ...and its lantern lights this much after the note (s)
  reach: 0.62, // the bells' E reach round the bell's hang point (m, the interactable's r)
  // look round 3 (R3-B1): the E pill is gone from the press until the swing has played (s after the pull)...
  quiet: 2.6,
  // ...and after that until he has walked this far past the reach (m), so it never sits over a bell he just rang
  leave: 2.2,
  // the whole peak (the HUD's See the whole mountain, O). In play, as the great bell starts, the camera eases out to
  // finaleView below, holds through the aurora's opening and the lanterns' wave, then eases back to the mountaineer
  // (?bell-glide=0: never)
  view: { x: -2, y: 14, z: -6, ppu: 5 },
  glide: { ease: 0.9, back: 1.8 },
  // the view the finale eases out to. Look round 3 (R3-B2): the aurora's curtains hang in the top fifth of the frame
  // (their hems are the screen's height, engine/shaders.js mtAurora), and at ppu 5 with the target at y 20 the summit
  // rose into them; now the target sits 10 m higher and the zoom a touch out, so the whole peak sits under the
  // curtains (the summit's top just under their lowest hem at az 45) and the aurora runs unbroken across the top
  finaleView: { x: -3, y: 30, z: -10, ppu: 4.5 },
  // look round 3 (R3-B3): on the way back from the whole peak the view passes the yeti as he sets off for the Springs
  // (glides down to him at ppu, `lift` m over his feet, follows him), holds while he turns round and waves once
  // (lookBack: `after` m along his way, `dur` s) and `min` s after, at most `max` s, then goes on to the mountaineer.
  // No beat when the yeti is within `skip` m of you
  // (`more`: his look back, if still to come, is moved to that many metres on from where he is as the beat starts, so
  // the view is down with him first; without a beat it comes `lookBack.after` m along his way)
  beat: { ppu: 12, lift: 1.4, ease: 1.3, skip: 18, min: 2.0, max: 12, more: 1.6 },
  lookBack: { after: 5, dur: 2.6 },
  // ...and the place card's second line says where he went (hud.js, bells hint()) until you reach the Springs or
  // sit in a pool, or `max` s after the finale
  hint: { max: 240 },
  // the lanterns light in a wave out from the great bell (look round 2: 11 m/s, so the wave takes about 7 s to reach
  // the Landing and reads as a wave at the whole-peak zoom; it was 14, about 5.5 s)
  wave: { delay: 0.5, speed: 11 },
  // the tower bell in the monastery's bell tower answers each stroke (buildings' towerBell.pivot, about x)
  tower: { period: 1.8, zeta: 0.05, kick: 0.9, max: 0.45, lag: 0.15 },
  // the great bell's pendulum as props-bells.js makes it (period 2.9 s, zeta 0.035, kick 0.55, max 0.3)
  great: { period: 2.9, zeta: 0.035, kick: 0.55, max: 0.3 },
};

/**
 * The finale's timeline, seconds from the moment the fifth bell rings (its note). In play the yeti walks at his own
 * pace from here on (life-yeti.js); finale(t) scrubs all of it, the yeti's way down included, over FIN.dur (set when
 * the route is known: about 150 s).
 */
export const FIN = {
  strokes: [3.0, 6.6, 10.2], // the great bell's three slow strokes
  open: 10.2, // on the third: the sky opens, the lanterns light, the choughs lift, the yeti wakes
  // look round 2 (R2-B1): the light drops first, then the wave. A day starts fading at the first stroke, through the
  // alpenglow, to this long dusk by the third (19.4 h by T 10, the lamps at about 0.85 of their night), and the
  // lanterns and braziers the hour would light by itself stay dark until the wave reaches them, so every one of them
  // visibly lights (they lit in daylight before, T 10.7 to 15.7 at 15 to 18 h, and no glow showed). A night keeps its
  // hour (its lamps are already lit).
  dusk: 3.0, // the day starts fading (the first stroke)...
  hour: 19.4, // ...to this long dusk over hourDur
  hourDur: 7,
  aurora: 6, // the aurora opens over this (s), from `open`
  out: 2.4, // play: the view eases out to the whole peak (just before the first stroke)...
  back: 19.0, // ...and back to the mountaineer (filled in: a few seconds after the last lantern of the wave, about 21)
  end: 19.0, // play: the world event 'finale' { phase: 'end' } (filled in with back)
  linger: 3.5, // the view holds this long after the last lantern lights
  // the yeti (finale(t) only; in play these are life-yeti.js's own): his wake, his pace, wading in, a held end
  wake: 11, // sit up, rub his eyes, yawn, stand, stretch (life-yeti.js 'wake', 11 s)
  walk: 0.85, // m/s (life-yeti.js WALK)
  settle: 2.0, // from the bank into the pool and down
  hold: 4, // finale(t) ends with him sitting this long
  route: 0, // metres, nest to pool (filled in by bells.js)
  sat: 0, // when he sits (filled in)
  dur: 0, // finale(t)'s length (filled in)
};

/** a day the finale fades to dusk (a night keeps its hour) */
export const isDay = (h) => h >= 5.6 && h < FIN.hour - 0.05;

/**
 * A linearised damped pendulum kicked at the times in `kicks` (each kick the way it is already going, as
 * props-bells.js swing() does): its angle at T. Closed form, so a scrub is a pure function of T.
 */
export function pendAt(T, kicks, P) {
  const w0 = TAU / P.period;
  const a = P.zeta * w0;
  const wd = w0 * Math.sqrt(1 - P.zeta * P.zeta);
  let th = 0;
  const A = [];
  for (let k = 0; k < kicks.length; k++) {
    const tk = kicks[k];
    if (tk > T) break;
    // its velocity just before this kick, from the kicks before it
    let om = 0;
    for (let j = 0; j < A.length; j++) {
      const tau = tk - kicks[j];
      om += A[j] * Math.exp(-a * tau) * (wd * Math.cos(wd * tau) - a * Math.sin(wd * tau));
    }
    A.push(((Math.abs(om) > 1e-4 ? Math.sign(om) : 1) * P.kick) / wd);
  }
  for (let j = 0; j < A.length; j++) {
    const tau = T - kicks[j];
    th += A[j] * Math.exp(-a * tau) * Math.sin(wd * tau);
  }
  return clamp(th, -P.max, P.max);
}

/**
 * The yeti's way down for finale(t): his own night walk (life.places.yetiLoop, out from the nest) as far as its soak
 * stop by the top pool, then into the pool's middle, where he sits. { pts: [[x, z]], cum, len, sit: { x, z, ry } }
 */
export function yetiRoute(places, pool) {
  const loop = places?.yetiLoop;
  if (!Array.isArray(loop) || loop.length < 2 || !pool) return null;
  const soak = (places.stopsAt || []).find((s) => s.kind === 'soak');
  const goal = soak || { x: pool.x, z: pool.z };
  // the first point of the loop's way out that reaches the soak stop
  let k = loop.length - 1, bd = Infinity;
  for (let i = 0; i < loop.length; i++) {
    const d = Math.hypot(loop[i][0] - goal.x, loop[i][1] - goal.z);
    if (d < bd - 1e-6) {
      bd = d;
      k = i;
    }
    if (d < 0.35) break;
  }
  const pts = loop.slice(0, k + 1).map((q) => [q[0], q[1]]);
  pts.push([pool.x, pool.z]);
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return { pts, cum, len: cum[cum.length - 1], sit: { x: pool.x, z: pool.z, ry: places.soakRy ?? Math.PI / 4 } };
}

/** the point s metres along the route (out.x, out.z) and the way he faces there (smoothed over a metre each side) */
export function routeAt(R, s, out = {}) {
  const at = (q, o) => {
    q = clamp(q, 0, R.len);
    let i = 1;
    while (i < R.cum.length - 1 && R.cum[i] < q) i++;
    const a = R.pts[i - 1], b = R.pts[i];
    const k = (q - R.cum[i - 1]) / Math.max(1e-6, R.cum[i] - R.cum[i - 1]);
    o.x = lerp(a[0], b[0], k);
    o.z = lerp(a[1], b[1], k);
    return o;
  };
  at(s, out);
  const p0 = at(s - 1, {}), p1 = at(s + 1, {});
  out.ry = Math.atan2(p1.x - p0.x, p1.z - p0.z);
  return out;
}
