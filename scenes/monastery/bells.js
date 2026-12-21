import { BELL_NOTES_HZ, GREAT_BELL_HZ } from './sound-notes.js';
import { FIN, LOOK, TAU, clamp, isDay, pendAt, yetiRoute, routeAt } from './bells-finale.js';

// The five bells and the finale (docs/monastery/DESIGN.md section 7; notes in docs/monastery/bells.md). Builds after
// characters and before sound (index.js MODULES). The bells' bodies, lanterns and pendulums are props' (props-bells.js);
// this module rings them, keeps what you rang, and plays the finale.
//
// E at one of the five small bells (props.bells[i], in L.BELLS order) rings it: the mountaineer reaches up and pulls
// (gesture 'ring'), the bell swings with a puff of snow and a lift of the flags near it, the world event 'bell' { i, x,
// z, f } plays its note (sound.js, sound-notes.js), and its lantern lights and stays lit. What you rang is saved
// (localStorage 'monastery.bells'; ?save=0 neither reads nor writes). 'bells' { rung, count } goes out on any change.
//
// With all five rung, after a short pause the great bell on the summit rings by itself, three slow strokes ('greatBell'
// { stroke, of, x, y, z } on each; the tower bell in the monastery swings with them). From the first stroke a day fades
// to a long dusk (the lamps the hour would light held dark). On the third ('finale' { phase: 'start' }): the aurora
// opens, every lantern and brazier lights in a wave out from the summit, the choughs lift off, and the yeti wakes and
// walks down to sit in the top hot pool, where the mountaineer
// can sit beside him (the water module's E). In play the view eases out to the whole peak for the strokes and the
// opening, then back (?bell-glide=0: never). Reset the bells (the HUD's More menu) puts it all back.
//
// Hooks: window.__monasteryBells (and ctx.modules.bells):
//   ring(i)           ring bell i (0..4) now, as E does (no reach): its note, its lantern, saved; returns the count
//   ringAll()         ring all five now (the finale follows in play)
//   finale(t, o)      the whole finale as a pure function of t, 0..1 over FIN.dur (the strokes, the sky, the lanterns'
//                     wave, the yeti's way down and his sit; o.yeti false leaves him, o.sky false the hour and aurora,
//                     o.sit true sits the mountaineer in the pool beside him once he is down); finale(null) ends it
//   at(T)             the same in seconds of the timeline (FIN: strokes 3, 6.6, 10.2; the yeti sits at FIN.sat)
//   reset(o)          the bells unrung, the lanterns back, the aurora closed, the yeti home (o.instant: at once)
//   state()           { rung, count, done, finale, scrub, glide }
// All of it is deterministic on tools/capture.mjs's virtual clock.

const KEY = 'monastery.bells'; // localStorage: { v: 1, rung: [0 | 1 x 5], done: 0 | 1 }

export async function build(ctx) {
  const t0 = performance.now();
  const { world, env, rig, params } = ctx;
  const P = (k) => params?.get?.(k) ?? null;
  const M = ctx.modules || {};
  const props = M.props || null;
  const bells = props?.bells || [];
  const great = props?.greatBell || null;
  if (!bells.length) {
    console.info('[bells] no bells to ring (props not built)');
    return {};
  }
  const sky = () => ctx.modules.sky || null;
  const life = () => ctx.modules.life || null;
  const water = () => ctx.modules.water || null;
  const hero = () => ctx.modules.characters?.mountaineer || null;
  const tower = M.buildings?.anchors?.towerBell || M.buildings?.towerBell || null;
  const glideOn = P('bell-glide') !== '0';
  const pool = () => water()?.pools?.[0] || ctx.layout?.POOLS?.[0] || null;
  const H = (x, z) => (world.standHeight ? world.standHeight(x, z) : world.heightAt(x, z));

  // ---- what you rang, saved ------------------------------------------------------------------------------------------
  const rung = bells.map(() => false);
  const fin = { done: false, play: null, aurora: false, wave: null, sat: false };
  let scrub = null;
  const store = {
    load() {
      if (P('save') === '0') return null;
      try {
        const s = JSON.parse(window.localStorage.getItem(KEY) || 'null');
        return s && s.v === 1 && Array.isArray(s.rung) ? s : null;
      } catch {
        return null;
      }
    },
    save() {
      if (P('save') === '0' || scrub) return;
      try {
        window.localStorage.setItem(KEY, JSON.stringify({ v: 1, rung: rung.map((r) => (r ? 1 : 0)), done: fin.done ? 1 : 0 }));
      } catch {
        /* storage blocked: the bells still ring, they just forget */
      }
    },
    clear() {
      if (P('save') === '0') return;
      try {
        window.localStorage.removeItem(KEY);
      } catch {
        /* nothing to clear */
      }
    },
  };
  const count = () => rung.reduce((n, r) => n + (r ? 1 : 0), 0);
  const changed = () => world.emit('bells', { rung: rung.slice(), count: count(), done: fin.done });

  // ---- ringing ---------------------------------------------------------------------------------------------------------
  let clock = 0; // seconds since build (update's)
  const pending = []; // rings waiting for the mountaineer's pull: { i, at }, lanterns waiting to light: { lamp, at }
  /** bell i swings and sounds now; its lantern lights a moment later and it counts as rung */
  function strike(i, o = {}) {
    const b = bells[i];
    if (!b) return false;
    b.swing(o.k ?? 1, { puff: true, flags: true });
    world.emit('bell', { i, key: b.key, x: b.x, y: b.y, z: b.z, f: BELL_NOTES_HZ[i] });
    if (o.lampNow) b.lantern(true);
    else pending.push({ lamp: i, at: clock + LOOK.lamp });
    if (!rung[i]) {
      rung[i] = true;
      store.save();
      changed();
      if (count() === bells.length && !fin.done && !fin.play) startFinale();
    }
    return true;
  }
  // the E prompt (look round 3, R3-B1): beside the bell, level with its body, on the side away from the screen's
  // middle (characters-controls.js promptSide), never over the bell, the cave mouth or the frame; and gone from the E
  // until the swing has played (LOOK.quiet) and after that for as long as he stays by the bell he rang (it comes back
  // once he has walked off, LOOK.leave). E still rings it again while the pill is away.
  const quiet = bells.map(() => ({ until: -1, stay: false }));
  const its = bells.map((b, i) => {
    const y = H(b.hang[0], b.hang[2]);
    return world.addInteractable({
      id: `bells.${i}`,
      pos: [b.hang[0], y, b.hang[2]],
      r: LOOK.reach,
      label: 'Ring the bell',
      icon: 'hand',
      selfGesture: true,
      promptY: b.hang[1] + 0.2,
      promptH: 0.2,
      promptSide: { at: [b.x, b.y, b.z], half: 0.28, gap: 12 },
      promptHidden: () => clock < quiet[i].until || quiet[i].stay || Math.abs(b.angle || 0) > 0.05,
      onInteract(actor) {
        if (scrub) return;
        // the mountaineer reaches up and pulls; the bell swings on the pull. The free camera's click rings it at once
        if (actor?.gesture && actor.kind !== 'camera') {
          actor.gesture('ring');
          pending.push({ ring: i, at: clock + LOOK.pull });
          quiet[i].until = clock + LOOK.pull + LOOK.quiet;
          quiet[i].stay = true;
        } else strike(i);
      },
    });
  });
  /** the rung bell's prompt comes back once he has walked away from it */
  function quietStep() {
    const h = hero();
    for (let i = 0; i < quiet.length; i++) {
      const q = quiet[i];
      if (!q.stay) continue;
      if (!h || Math.hypot(h.pos.x - bells[i].hang[0], h.pos.z - bells[i].hang[2]) > LOOK.reach + LOOK.leave) q.stay = false;
    }
  }

  // ---- the tower bell: it answers the great bell's strokes (on top of buildings' wind sway) --------------------------
  const towerKicks = []; // clock times
  let towerBase = 0;

  // ---- the finale in play --------------------------------------------------------------------------------------------
  function startFinale() {
    fin.play = { T: 0, opened: false, ended: false, dusk: false };
    fin.wave = null;
  }
  /** the lanterns and braziers in the order the wave reaches them (distance from the great bell), each with its time */
  function waveList(T3) {
    const g = great || { x: -4, z: -40 };
    const out = [];
    const skip = new Set(Array.isArray(great?.lanternObj) ? great.lanternObj : [great?.lanternObj]);
    for (const l of props.lanterns || []) {
      if (skip.has(l)) continue;
      const d = Math.hypot(l.x - g.x, l.z - g.z);
      out.push({ kind: 'lantern', o: l, t: T3 + LOOK.wave.delay + d / LOOK.wave.speed, was: l.state, lit: false });
    }
    for (const b of props.braziers || []) {
      const d = Math.hypot(b.x - g.x, b.z - g.z);
      out.push({ kind: 'brazier', o: b, t: T3 + LOOK.wave.delay + d / LOOK.wave.speed, lit: false });
    }
    return out.sort((a, b) => a.t - b.t);
  }
  /**
   * the dusk (play): a day starts fading at the first stroke, and every lantern the hour would light by itself (and
   * the braziers) is held dark until the wave reaches it, so the wave shows in the dusk instead of in daylight
   */
  function startDusk() {
    if (!isDay(env.hour)) return;
    env.goHour(FIN.hour, FIN.hourDur);
    if (!fin.wave) fin.wave = waveList(FIN.open);
    for (const w of fin.wave) {
      if (w.lit) continue;
      if (w.kind === 'brazier') w.o.light(false);
      else if (w.o.state === 'auto') w.o.light(false);
    }
  }
  /** the sky opens, the lanterns start their wave, the choughs lift, the yeti wakes and comes down */
  function openSky() {
    fin.done = true;
    store.save();
    world.emit('finale', { phase: 'start' });
    sky()?.aurora?.(1, FIN.aurora);
    fin.aurora = true;
    fin.auroraT = clock;
    life()?.choughs?.scatter?.();
    const y = life()?.yeti, p = pool();
    if (y && p) {
      y.wake();
      // (look round 3, R3-B3) a few metres on his way he turns round, waves once and goes on: the view passes him then
      y.lookBack?.({ after: LOOK.lookBack.after, dur: LOOK.lookBack.dur });
      y.sitAt({ x: p.x, y: p.y, z: p.z, ry: life()?.places?.soakRy ?? Math.PI / 4 });
      fin.yeti = true;
      fin.hintT = clock;
    }
  }
  function stroke(k) {
    if (!great) return;
    great.swing(1, { puff: k === 0, flags: true });
    if (k === 0) great.lantern(true);
    world.emit('greatBell', { stroke: k + 1, of: FIN.strokes.length, x: great.x, y: great.y, z: great.z, f: GREAT_BELL_HZ });
    towerKicks.push(clock + LOOK.tower.lag);
    if (towerKicks.length > 6) towerKicks.splice(0, towerKicks.length - 6);
  }
  function playStep(dt) {
    const fp = fin.play;
    if (!fp) return;
    const T0 = fp.T;
    const T = (fp.T += dt);
    FIN.strokes.forEach((s, k) => {
      if (T0 < s && T >= s) stroke(k);
    });
    if (glideOn && T0 < FIN.out && T >= FIN.out) glideStart();
    if (!fp.dusk && T >= FIN.dusk) {
      fp.dusk = true;
      startDusk();
    }
    if (!fp.opened && T >= FIN.open) {
      fp.opened = true;
      if (!fin.wave) fin.wave = waveList(FIN.open);
      openSky();
    }
    if (fin.wave) {
      let left = 0;
      for (const w of fin.wave) {
        if (w.lit) continue;
        if (T >= w.t) {
          w.lit = true;
          w.o.light(true, T - w.t); // (ago: its beacon's flare starts when the wave reached it)
        } else left++;
      }
      if (!left) {
        props.lightAll?.(true);
        fin.wave = null;
      }
    }
    // back to the mountaineer, by way of the yeti stepping out on his way down (the beat), unless he is near you
    if (cam.on && T0 < FIN.back && T >= FIN.back && !beatStart()) glideBack();
    if (!fp.ended && T >= FIN.end) {
      fp.ended = true;
      world.emit('finale', { phase: 'end' });
    }
    if (fp.ended && !fin.wave && !cam.on) fin.play = null;
  }

  // ---- the view in play: out to the whole peak for the strokes and the opening, then back ----------------------------
  const cam = { on: false, mode: null, ppu: 0, prevPpu: 13, prevEase: null, restoreAt: 0, goal: { x: 0, y: 0, z: 0 }, beat: null };
  const V = LOOK.finaleView;
  /** the view's goal target (kept, so a pan or a follow camera taking over shows as a move away from it) */
  function aim(x, y, z) {
    cam.goal.x = x;
    cam.goal.y = y;
    cam.goal.z = z;
    rig.goal.target.set(x, y, z);
  }
  function glideStart() {
    const c = ctx.controls;
    if (!c || cam.on) return;
    const h = c.player;
    // walking on (or riding the lift): leave the view to him
    if (h && (Math.hypot(h.vel?.x || 0, h.vel?.z || 0) > 0.5 || h.carried)) return;
    cam.on = true;
    cam.beat = null;
    cam.mode = c.mode;
    cam.prevPpu = rig.goal.ppu;
    cam.prevEase = { target: rig.ease.target, ppu: rig.ease.ppu };
    if (c.mode !== 'camera') c.camHold = true;
    aim(V.x, V.y, V.z);
    rig.goal.ppu = cam.ppu = V.ppu;
    rig.ease.target = LOOK.glide.ease;
    rig.ease.ppu = LOOK.glide.ease;
  }
  /**
   * The yeti beat (look round 3, R3-B3): from the whole peak the view first glides down to the yeti as he steps out
   * on his way to the Springs (he stops, turns round and waves once: life.yeti.lookBack), follows him a few seconds,
   * then goes back to the mountaineer. Only in play as the mountaineer, and not when the yeti is already near him
   * (LOOK.beat.skip m: he sees it anyway). False when there is no beat.
   */
  function beatStart() {
    const c = ctx.controls, y = life()?.yeti, h = c?.player;
    const B = LOOK.beat;
    if (!B || !cam.on || !y?.st || !c || c.mode === 'camera' || !fin.yeti) return false;
    const ys = y.st;
    if (h && Math.hypot(h.pos.x - ys.x, h.pos.z - ys.z) < B.skip) return false;
    cam.beat = { t: 0 };
    // his look back waits until the view has come down to him (a few metres on from where he is now)
    y.lookBack?.({ more: B.more });
    aim(ys.x, ys.y + B.lift, ys.z);
    rig.goal.ppu = cam.ppu = B.ppu;
    rig.ease.target = B.ease;
    rig.ease.ppu = B.ease;
    return true;
  }
  function beatStep(dt) {
    const bt = cam.beat;
    if (!bt || !cam.on) return;
    const y = life()?.yeti, B = LOOK.beat;
    bt.t += dt;
    if (y?.st) {
      // follow him softly (he walks on after his wave)
      const k = 1 - Math.exp(-dt * 1.6), ys = y.st;
      aim(cam.goal.x + (ys.x - cam.goal.x) * k, cam.goal.y + (ys.y + B.lift - cam.goal.y) * k, cam.goal.z + (ys.z - cam.goal.z) * k);
      if (y.lookingBack) bt.looked = true;
      else if (bt.looked) bt.post = (bt.post || 0) + dt;
    }
    // back once he has looked round and walked on a moment (B.min s), or at the latest after B.max
    if ((bt.post || 0) > B.min || bt.t > B.max) {
      cam.beat = null;
      glideBack();
    }
  }
  function glideBack(cancelled = false) {
    if (!cam.on) return;
    cam.on = false;
    cam.beat = null;
    const c = ctx.controls;
    if (c) c.camHold = false;
    if (c && c.mode !== 'camera') {
      // back to the mountaineer at the zoom you had (the follow camera takes over the target)
      if (!cancelled) rig.goal.ppu = cam.prevPpu;
      rig.ease.target = cancelled ? cam.prevEase.target : LOOK.glide.back;
      rig.ease.ppu = cancelled ? cam.prevEase.ppu : LOOK.glide.back;
      cam.restoreAt = clock + 3;
    } else {
      // the free camera stays where it is
      rig.ease.target = cam.prevEase.target;
      rig.ease.ppu = cam.prevEase.ppu;
    }
  }
  function camStep(dt) {
    if (cam.restoreAt && clock >= cam.restoreAt && !cam.on) {
      rig.ease.target = cam.prevEase?.target ?? 4.5;
      rig.ease.ppu = cam.prevEase?.ppu ?? 6;
      cam.restoreAt = 0;
    }
    if (!cam.on) return;
    const c = ctx.controls, h = c?.player;
    // the player took over: another mode, the wheel, walking off, or a pan in the free camera
    const moved = Math.hypot(rig.goal.target.x - cam.goal.x, rig.goal.target.z - cam.goal.z) > 0.05;
    if (!c || c.mode !== cam.mode || Math.abs(rig.goal.ppu - cam.ppu) > 1e-3 || moved || (h && Math.hypot(h.vel?.x || 0, h.vel?.z || 0) > 0.5)) glideBack(true);
    else beatStep(dt);
  }

  // ---- the pointer after the finale (look round 3, R3-B3): the place card says where the yeti went ---------------------
  // (from the moment the view is back with you until you reach the Springs, sit down, or LOOK.hint.max s go by)
  function hintStep() {
    if (!fin.hintT) return;
    const h = hero();
    const there = h && (h.sitting || /Springs/.test(ctx.layout?.placeAt?.(h.pos.x, h.pos.z) || ''));
    if (!fin.yeti || there || clock - fin.hintT > LOOK.hint.max) fin.hintT = 0;
  }
  function hint() {
    if (!fin.hintT || scrub || cam.on || (fin.play && !fin.play.ended)) return null;
    return life()?.yeti?.inPool ? 'The yeti is waiting in the hot springs' : 'The yeti is off to the hot springs';
  }

  // ---- the aurora after the finale: open until you move the clock back into the day ----------------------------------
  function auroraStep() {
    if (!fin.aurora || fin.play || scrub || env.hourTween) return;
    if (clock - (fin.auroraT || 0) < FIN.aurora + 1) return;
    if (env.hour >= 7 && env.hour <= 17) {
      sky()?.aurora?.(0, 8);
      fin.aurora = false;
    }
  }

  // ---- the finale as a pure function of time (capture hooks) ---------------------------------------------------------
  let route = null;
  function timeline() {
    const L = life(), p = pool();
    route = L && p ? yetiRoute(L.places, p) : null;
    FIN.route = route ? +route.len.toFixed(2) : 0;
    FIN.sat = FIN.open + FIN.wake + FIN.route / FIN.walk + LOOK.lookBack.dur + FIN.settle;
    FIN.dur = +(FIN.sat + FIN.hold).toFixed(2);
    // the view holds on the whole peak a few seconds after the wave's last lantern, then eases back
    const wl = waveList(FIN.open);
    const last = wl.length ? wl[wl.length - 1].t : FIN.open + 5;
    FIN.back = FIN.end = +Math.max(19, last + FIN.linger).toFixed(2);
  }
  timeline();
  function beginScrub(o) {
    if (scrub) endScrub();
    if (fin.play) fin.play = null;
    glideBack(true);
    const lanterns = props.lanterns || [];
    scrub = {
      T: 0,
      prevT: -1,
      o: { yeti: o.yeti !== false, sky: o.sky !== false, sit: !!o.sit },
      states: lanterns.map((l) => l.state),
      hour: env.hour,
      auroraGoal: sky()?.aurora?.() ?? 0,
      wave: waveList(FIN.open),
      brazier: (props.braziers || []).map(() => null),
      seated: false,
    };
    pending.length = 0;
    for (const it of its) it.enabled = false;
    // all five rung for the finale (shown, not saved)
    bells.forEach((b) => b.lantern(true));
    return scrub;
  }
  function endScrub() {
    const s = scrub;
    if (!s) return;
    scrub = null;
    // what the preview lit goes back to how it was (the hour and the yeti are left where it put them)
    (props.lanterns || []).forEach((l, i) => {
      if (l.state !== s.states[i]) s.states[i] === 'auto' ? l.auto() : l.light(s.states[i]);
    });
    (props.braziers || []).forEach((b) => b.auto());
    if (s.o.sky) sky()?.aurora?.(fin.aurora ? 1 : 0, 2);
    if (s.o.yeti) life()?.yeti?.release?.();
    if (s.seated) hero()?.sitAt?.(null);
    great?.group?.quaternion.identity();
    for (const it of its) it.enabled = true;
  }
  /** the finale's state at T (s): strokes, lanterns, sky, birds, the yeti */
  function applyScrub(T) {
    const s = scrub;
    const prev = s.prevT;
    s.T = T;
    s.prevT = T;
    const lanterns = props.lanterns || [];
    const gl = new Set(Array.isArray(great?.lanternObj) ? great.lanternObj : [great?.lanternObj]);
    // the five bells' lanterns lit; the great bell's on its first stroke; the rest in the wave. By day, from the dusk's
    // start, the lanterns the hour would light (and the braziers) are held dark until the wave reaches them
    const hold = isDay(s.hour) && T >= FIN.dusk && s.o.sky;
    lanterns.forEach((l, i) => {
      if (gl.has(l)) {
        const want = T >= FIN.strokes[0] ? true : s.states[i];
        if (l.state !== want) want === 'auto' ? l.auto() : l.light(want);
      }
    });
    for (const w of s.wave) {
      if (w.kind === 'lantern') {
        const i = lanterns.indexOf(w.o);
        const was = s.states[i];
        const want = T >= w.t ? true : bells.some((b) => b.lanternObj === w.o) ? true : hold && was === 'auto' ? false : was;
        if (w.o.state !== want) want === 'auto' ? w.o.auto() : w.o.light(want, T - w.t);
      } else {
        const k = (props.braziers || []).indexOf(w.o);
        const want = T >= w.t ? 'on' : hold ? 'off' : 'auto';
        if (s.brazier[k] !== want) {
          s.brazier[k] = want;
          want === 'auto' ? w.o.auto() : w.o.light(want === 'on', T - w.t);
        }
      }
    }
    // the sky: a day fades to dusk from the first stroke, the aurora opens on the third
    if (s.o.sky) {
      const u = clamp((T - FIN.dusk) / FIN.hourDur);
      if (isDay(s.hour)) {
        let d = (((FIN.hour - s.hour) % 24) + 24) % 24;
        if (d > 12) d -= 24;
        env.setHour(s.hour + d * u * u * (3 - 2 * u));
      } else env.setHour(s.hour);
      sky()?.aurora?.(clamp((T - FIN.open) / FIN.aurora), 0);
    }
    // the choughs lift on the third stroke (a flock simulation: going forward through it, not scrubbed)
    if (prev < FIN.open && T >= FIN.open && prev >= 0) life()?.choughs?.scatter?.();
    // the flags and the snow off the great bell on each stroke (the same: forward only)
    if (great && prev >= 0) FIN.strokes.forEach((st, k) => {
      if (prev < st && T >= st) props.flags?.puff?.(great.hang[0], great.hang[2], 1.1, 16);
    });
    if (s.o.yeti) yetiAt(T);
    // the mountaineer beside him once he has sat down (o.sit)
    if (s.o.sit) {
      const h = hero(), p = water()?.pools?.[0];
      if (h && p?.seat && T >= FIN.sat && !s.seated) {
        s.seated = true;
        const st = p.seat;
        h.carry?.(null);
        h.sitAt({ x: st.x, y: st.y, z: st.z, ry: st.ry, bath: true });
      } else if (h && T < FIN.sat && s.seated) {
        s.seated = false;
        h.sitAt(null);
      }
    }
  }
  /** the yeti for finale(t): asleep, waking, down his way, sat in the pool */
  const _r = {};
  function yetiAt(T) {
    const L = life(), y = L?.yeti;
    if (!y) return;
    // (his own step first: an hour the scrub jumped makes him snap to where that hour puts him, so place him after it;
    // the next step's held pose then settles his height, chest-deep in the pool)
    y.update?.(0);
    const nest = L.places?.hollow?.nest, ry0 = L.places?.hollow?.ry ?? 0.8;
    const w = T - FIN.open;
    if (w < 0 || !route) {
      if (nest) y.place(nest.x, nest.z, ry0);
      y.pose('snore', ((T / 4.2) % 1 + 1) % 1);
    } else if (w < FIN.wake) {
      if (nest) y.place(nest.x, nest.z, ry0);
      // sit up, rub his eyes, look about, stand, stretch (life-yeti.js 'wake')
      const seq = [[0, 1.2, 'wake'], [1.2, 3.0, 'rub'], [3.0, 6.2, 'wake'], [6.2, 7.0, 'stand'], [7.0, 10.6, 'stretch'], [10.6, FIN.wake, 'stand']];
      const [a, b, name] = seq.find((q) => w < q[1]) || seq[seq.length - 1];
      y.pose(name, clamp((w - a) / (b - a)) * 0.999);
    } else {
      // walking down, with his one look back (LOOK.lookBack: he stops `after` m on, turns round to the view and waves)
      const lb = LOOK.lookBack, wt = w - FIN.wake, tA = lb.after / FIN.walk;
      if (wt >= tA && wt < tA + lb.dur) {
        routeAt(route, lb.after, _r);
        const u = (wt - tA) / lb.dur;
        const face = (rig.azimuth * Math.PI) / 180; // towards the camera
        const d = (((face - _r.ry + Math.PI) % TAU) + TAU) % TAU - Math.PI;
        y.place(_r.x, _r.z, _r.ry + d * clamp(u / 0.3) * (1 - clamp((u - 0.85) / 0.15)));
        y.pose('wave', clamp((u - 0.25) / 0.75) * 0.999);
        return;
      }
      const sw = (wt >= tA + lb.dur ? wt - lb.dur : wt) * FIN.walk;
      if (sw < route.len) {
        routeAt(route, sw, _r);
        y.place(_r.x, _r.z, _r.ry);
        y.pose('walk', (sw / 1.7) % 1);
      } else {
        const sit = route.sit;
        y.place(sit.x, sit.z, sit.ry);
        y.pose(T >= FIN.sat - FIN.settle * 0.5 ? 'soak' : 'stand', 0.5);
      }
    }
  }
  function at(T) {
    if (T === null || T === undefined) return endScrub(), null;
    if (!scrub) beginScrub({});
    applyScrub(clamp(+T || 0, 0, FIN.dur));
    return +scrub.T.toFixed(3);
  }
  function finale(t, o = {}) {
    if (t === null || t === undefined) return endScrub(), null;
    if (!scrub) beginScrub(o);
    else if (o && Object.keys(o).length) Object.assign(scrub.o, { yeti: o.yeti !== false, sky: o.sky !== false, sit: !!o.sit });
    applyScrub(clamp(+t || 0) * FIN.dur);
    return +scrub.T.toFixed(3);
  }

  // ---- what was saved ------------------------------------------------------------------------------------------------
  const saved = store.load();
  if (saved) {
    saved.rung.forEach((r, i) => {
      if (r && bells[i]) {
        rung[i] = true;
        bells[i].lantern(true);
      }
    });
    // (a finale left part way counts as done: the great bell's lanterns stay lit)
    fin.done = !!saved.done || count() === bells.length;
    if (fin.done) great?.lantern?.(true);
  }

  // ---- update and post -----------------------------------------------------------------------------------------------
  function update(dt) {
    clock += dt;
    for (let i = pending.length - 1; i >= 0; i--) {
      const p = pending[i];
      if (clock < p.at) continue;
      pending.splice(i, 1);
      if (p.ring !== undefined) strike(p.ring);
      else if (p.lamp !== undefined) bells[p.lamp]?.lantern(true);
    }
    if (scrub) applyScrub(scrub.T);
    else playStep(dt);
    quietStep();
    camStep(dt);
    hintStep();
    auroraStep();
    // buildings wrote its wind sway into the tower bell this step; post adds the swing on top
    if (tower?.pivot) towerBase = tower.pivot.rotation.x;
  }
  function post() {
    // the tower bell answers the strokes (in play, or as the scrub has it)
    if (tower?.pivot) {
      let a = 0;
      if (scrub) a = pendAt(scrub.T, FIN.strokes.map((s) => s + LOOK.tower.lag), LOOK.tower);
      else if (towerKicks.length && clock - towerKicks[towerKicks.length - 1] < 45) a = pendAt(clock, towerKicks, LOOK.tower);
      if (a !== 0 || scrub) tower.pivot.rotation.x = towerBase + a;
    }
    // the great bell's swing as the scrub has it (props' pendulum swings it in play)
    if (scrub && great?.group) great.group.quaternion.setFromAxisAngle(great.axis, pendAt(scrub.T, FIN.strokes, LOOK.great));
  }

  // ---- the api -------------------------------------------------------------------------------------------------------
  const api = {
    LOOK,
    FIN,
    bells,
    great,
    get rung() {
      return rung.slice();
    },
    /** how many of the five are rung (the HUD's bell pill); all five while a finale preview runs */
    count: () => (scrub ? bells.length : count()),
    of: bells.length,
    get done() {
      return fin.done;
    },
    ring(i) {
      if (scrub) endScrub();
      return strike(i, { lampNow: true }) ? count() : false;
    },
    ringAll() {
      if (scrub) endScrub();
      bells.forEach((b, i) => strike(i, { lampNow: true }));
      return count();
    },
    finale,
    at,
    /** after the finale, the place card's second line: where the yeti went (null when there is nothing to say) */
    hint,
    get route() {
      return route;
    },
    /** back to the start: the bells unrung, their lanterns out, every lantern and brazier back to the night, the
     * aurora closed, the yeti home (walking, or o.instant: at once) */
    reset(o = {}) {
      endScrub();
      glideBack(true);
      fin.play = null;
      fin.wave = null;
      pending.length = 0;
      props.lightAll?.('auto');
      bells.forEach((b, i) => {
        b.lantern(false);
        rung[i] = false;
      });
      great?.lantern?.(false);
      if (fin.aurora || fin.done) sky()?.aurora?.(0, o.instant ? 0 : 4);
      fin.aurora = false;
      const y = life()?.yeti;
      if (y && (fin.yeti || o.instant)) {
        y.release?.();
        if (o.instant) y.sleep({ instant: true });
        else if (!(y.asleep && y.state === 'sleep')) y.sleep();
      }
      fin.yeti = false;
      fin.hintT = 0;
      fin.done = false;
      store.clear();
      changed();
      return count();
    },
    state: () => ({
      rung: rung.map((r) => (r ? 1 : 0)),
      count: count(),
      done: fin.done,
      finale: fin.play ? +fin.play.T.toFixed(2) : null,
      scrub: scrub ? +scrub.T.toFixed(2) : null,
      glide: cam.on,
      beat: !!cam.beat,
      hint: hint(),
      aurora: fin.aurora,
      pending: pending.length,
    }),
    update,
    post,
    stats: () => ({ interactables: its.length, towerKicks: towerKicks.length, scrub: !!scrub, play: !!fin.play }),
  };
  if (typeof window !== 'undefined') window.__monasteryBells = api;
  console.info(`[bells] built in ${Math.round(performance.now() - t0)} ms: ${bells.length} bells, ${count()} rung${fin.done ? ', the finale done' : ''}; finale(t) over ${FIN.dur} s (the yeti's way ${FIN.route} m)`);
  return api;
}
