// The Snow Monastery's sound (docs/monastery/DESIGN.md section 8): the music, the wind and the sound effects.
//
// Music: audio/monastery-theme.m4a, 96 s, made by tools/audio (node tools/audio/monastery-music.mjs theme; the score is
// 'monastery-theme' in tools/audio/monastery-scores.mjs), looped with each pass laid four seconds over the last.
// Wind: a bed of filtered noise that follows the wind at the listener's height (world.wind from sky.js), louder and
// brighter in the blizzard, with the 'gust' event's whoosh on top. Springs: a soft bubbling near the hot pools.
// Effects: made on the spot with Web Audio, no files, answering the world's events (steps by surface, the lantern,
// the kettle, the toboggan, the bells, the lift, the creatures). Quieter with distance from the listener (the
// mountaineer, else the view's centre).
//
// The HUD owns the sound button and M (app.muted and the world event 'mute'). A browser only allows sound after a click
// or a key, so everything starts on the first one. Off in the tools (?shot) and with ?sound=0.
// window.__monasterySound (and ctx.modules.sound): level(0..1) music, fx(0..1), wind(0..1), play(type, event), state().
import { BELL_NOTES_HZ } from './sound-notes.js';

const FILE = new URL('./audio/monastery-theme.m4a', import.meta.url);
const OVERLAP = 4;

export async function build(ctx) {
  const { world, app, env } = ctx;
  const p = ctx.params || new URLSearchParams(location.search);
  const off = p.has('shot') || p.get('sound') === '0' || !(window.AudioContext || window.webkitAudioContext);
  const L = ctx.layout;
  const listen = () => ctx.modules.characters?.controls?.player?.pos || ctx.controls?.player?.pos || ctx.rig?.goal?.target || null;
  let ac = null, out = null, musicOut = null, buf = null, timer = 0, nextAt = 0, loading = false, gesture = false;
  let level = 0.6, fxLevel = 0.85, windLevel = 0.7, windHeavy = 0;
  const muted = () => !!app?.muted;

  // ---- the graph -------------------------------------------------------------------------------------------------
  let fxOut = null, fxWet = null, hiss = null, windG = null, windF = null, springG = null, slideG = null, slideF = null, liftG = null, liftF = null;
  function boot() {
    out = ac.createGain();
    out.gain.value = 0;
    out.connect(ac.destination);
    musicOut = ac.createGain();
    musicOut.gain.value = level;
    musicOut.connect(out);
    fxOut = ac.createGain();
    fxOut.gain.value = fxLevel;
    fxOut.connect(out);
    hiss = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
    const d = hiss.getChannelData(0);
    let seed = 20261114;
    const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) | 0) >>> 0) / 4294967296;
    for (let i = 0; i < d.length; i++) d[i] = rnd() * 2 - 1;
    // the open air: a short, bright, thin tail (not the Crypt's vault)
    const tail = ac.createBuffer(2, Math.round(ac.sampleRate * 1.4), ac.sampleRate);
    for (let c = 0; c < 2; c++) {
      const t = tail.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < t.length; i++) {
        lp += 0.5 * (rnd() * 2 - 1 - lp);
        t[i] = lp * Math.exp(-i / (ac.sampleRate * 0.32)) * (i < ac.sampleRate * 0.02 ? 0 : 1);
      }
    }
    const conv = ac.createConvolver();
    conv.buffer = tail;
    fxWet = ac.createGain();
    fxWet.gain.value = 0.6;
    fxWet.connect(conv);
    conv.connect(fxOut);
    // beds: wind, springs, the toboggan's hiss (gains driven in update)
    const bed = (f, q, type = 'bandpass') => {
      const src = ac.createBufferSource();
      src.buffer = hiss;
      src.loop = true;
      const fl = ac.createBiquadFilter();
      fl.type = type;
      fl.frequency.value = Math.min(f, ac.sampleRate / 2 - 100);
      fl.Q.value = q;
      const g = ac.createGain();
      g.gain.value = 0;
      src.connect(fl);
      fl.connect(g);
      g.connect(out);
      src.start(0, rnd() * 1.5);
      return [g, fl];
    };
    [windG, windF] = bed(500, 0.7);
    [springG] = bed(900, 2.2);
    [slideG, slideF] = bed(2200, 0.9);
    [liftG, liftF] = bed(140, 3, 'bandpass');
  }
  const live = () => ac && fxOut && ac.state === 'running' && !muted();
  const nyq = (f) => Math.min(f, ac.sampleRate / 2 - 100);
  function send(node, wet) {
    node.connect(fxOut);
    if (wet > 0) {
      const g = ac.createGain();
      g.gain.value = wet;
      node.connect(g);
      g.connect(fxWet);
    }
  }
  function burst(o) {
    const t = ac.currentTime + (o.at || 0), dur = o.dur || 0.1;
    const src = ac.createBufferSource();
    src.buffer = hiss;
    src.loop = true;
    const fl = ac.createBiquadFilter();
    fl.type = o.type || 'bandpass';
    fl.frequency.setValueAtTime(nyq(o.f || 1000), t);
    if (o.f1) fl.frequency.exponentialRampToValueAtTime(nyq(o.f1), t + dur);
    fl.Q.value = o.q ?? 1;
    const g = ac.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(o.gain ?? 0.3, t + (o.attack ?? 0.004));
    g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    src.connect(fl);
    fl.connect(g);
    send(g, o.wet ?? 0.15);
    src.start(t, Math.random() * 1.5);
    src.stop(t + dur + 0.05);
  }
  function tone(o) {
    const t = ac.currentTime + (o.at || 0), dur = o.dur || 0.2;
    const osc = ac.createOscillator();
    osc.type = o.wave || 'sine';
    osc.frequency.setValueAtTime(o.f, t);
    if (o.f1) osc.frequency.exponentialRampToValueAtTime(o.f1, t + (o.glide || dur));
    const g = ac.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(o.gain ?? 0.2, t + (o.attack ?? 0.004));
    if (o.hold) g.gain.setValueAtTime(o.gain ?? 0.2, t + o.hold);
    g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    osc.connect(g);
    send(g, o.wet ?? 0.25);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }
  /** a struck bell or bit of metal: partials that do not line up */
  const ring = (f, gain, dur, at = 0, ratios = [1, 2.76, 5.4, 8.9]) => ratios.forEach((r, i) => tone({ at, f: nyq(f * r), dur: dur / (1 + i * 0.7), gain: gain / (1 + i * 1.3), wet: 0.45 }));
  /** a temple bell, the five small ones and the great one */
  const BELL = [0.5, 1, 1.19, 1.5, 2, 2.5, 3];
  function near(e) {
    if (!(e && Number.isFinite(e.x) && Number.isFinite(e.z))) return 1;
    const q = listen();
    if (!q) return 1;
    const d = Math.hypot(e.x - q.x, e.z - q.z);
    return d > 50 ? 0 : 1 / (1 + (d / 11) ** 2);
  }
  const v = () => 0.9 + Math.random() * 0.2;
  let lastStep = 0;
  const FX = {
    step(e) {
      const k = near(e) * (e.run ? 1.1 : 1) * (e.kind === 'yeti' ? 1.6 : e.kind === 'hare' || e.kind === 'cat' ? 0.3 : 1);
      if (k < 0.03) return;
      const now = ac.currentTime;
      if (e.kind && e.kind !== 'mountaineer' && e.kind !== 'boot' && now - lastStep < 0.05) return;
      lastStep = now;
      const s = e.surface || 'snow';
      if (s === 'water') {
        burst({ f: 900 * v(), f1: 2600, q: 0.8, dur: 0.22, gain: 0.15 * k, attack: 0.015 });
        burst({ f: 320 * v(), q: 1.2, dur: 0.12, gain: 0.1 * k });
      } else if (s === 'stone' || s === 'rock') {
        burst({ f: 1900 * v(), q: 2.5, dur: 0.04, gain: 0.13 * k });
        burst({ at: 0.01, f: 420 * v(), q: 1.2, dur: 0.06, gain: 0.1 * k });
      } else if (s === 'wood') {
        tone({ f: 190 * v(), f1: 150, dur: 0.12, gain: 0.16 * k, wave: 'triangle', wet: 0.1 });
        burst({ f: 900 * v(), q: 2, dur: 0.05, gain: 0.08 * k });
      } else if (s === 'ice') {
        burst({ f: 3800 * v(), q: 4, dur: 0.035, gain: 0.08 * k });
        tone({ f: 1800 * v(), dur: 0.05, gain: 0.02 * k, wet: 0.3 });
      } else {
        // snow: a crunch, three or four quick grains of squeaky noise
        const n = 3 + (Math.random() < 0.5 ? 1 : 0);
        for (let i = 0; i < n; i++) burst({ at: i * 0.016 * v(), f: (1100 + 900 * Math.random()) * (e.kind === 'yeti' ? 0.5 : 1), q: 3, dur: 0.05, gain: 0.07 * k });
        burst({ f: 260 * v(), q: 0.8, dur: 0.09, gain: 0.06 * k });
      }
    },
    land(e) {
      const k = near(e);
      tone({ f: 100, f1: 50, dur: 0.18, gain: 0.25 * k, wet: 0.1 });
      burst({ f: 1200, q: 1, dur: 0.15, gain: 0.15 * k });
    },
    lamp(e) {
      // the lantern lifted or lowered: a creak of the chain and the flame breathing up
      burst({ f: 2400, f1: 1600, q: 6, dur: 0.12, gain: 0.05 });
      if (e.raised) burst({ at: 0.04, f: 500, f1: 1400, q: 0.7, dur: 0.3, gain: 0.08, attack: 0.05 });
    },
    clink(e) {
      const k = Math.min(1, e.k ?? 0.5);
      if (k < 0.15) return;
      ring(2100 * v(), 0.03 * k, 0.25, 0, [1, 2.4, 4.1]);
    },
    creak(e) {
      const k = Math.min(1, e.k ?? 0.5);
      if (k < 0.2) return;
      tone({ f: 420 * v(), f1: 360, dur: 0.18, gain: 0.02 * k, wave: 'sawtooth', attack: 0.05, wet: 0.05 });
    },
    slide(e) {
      if (!slideG) return;
      slideG.gain.setTargetAtTime(e.on ? 0.12 : 0, ac.currentTime, e.on ? 0.05 : 0.2);
    },
    sit(e) {
      if (e.on && e.bath) burst({ f: 600, f1: 1800, q: 0.7, dur: 0.6, gain: 0.2, attack: 0.03, wet: 0.2 });
      else if (e.on) burst({ f: 700, q: 1, dur: 0.15, gain: 0.08 });
    },
    interact() {
      burst({ f: 2400, q: 4, dur: 0.03, gain: 0.05, wet: 0.05 });
    },
    bell(e) {
      // the five small bells (bells.js): each its own note of the chord, a clear temple ring
      const f = e.f || BELL_NOTES_HZ[e.i ?? 0] || 587.33;
      const k = Math.max(0.35, near(e));
      ring(f, 0.16 * k, 4.5, 0, BELL);
      burst({ f: 5000, q: 2, dur: 0.03, gain: 0.08 * k });
    },
    greatBell(e) {
      // the great bell on the summit: heard everywhere, low and long
      ring(73.42, 0.34, 9, 0, BELL);
      ring(146.83, 0.12, 6, 0.02, [1, 1.5, 2.4]);
      tone({ f: 55, f1: 36.7, dur: 2.2, gain: 0.25, wet: 0.2 });
    },
    lift(e) {
      const k = Math.max(0.25, near(e));
      if (e.phase === 'depart') {
        tone({ f: 70, f1: 110, dur: 1.2, gain: 0.12 * k, wave: 'sawtooth', attack: 0.3, wet: 0.1 });
        ring(880, 0.06 * k, 1.5);
      } else {
        burst({ f: 300, q: 1, dur: 0.25, gain: 0.15 * k });
        ring(880, 0.06 * k, 1.5, 0.1);
      }
    },
    carry(e) {
      burst({ f: 500, q: 2, dur: 0.12, gain: 0.1 });
    },
    yeti(e) {
      const k = near(e);
      if (e.what === 'grumble') {
        // woken by his bell: a cross, low grumble (muffled under the blanket)
        const m = e.muffled ? 0.5 : 1;
        tone({ f: 85, f1: 70, dur: 0.9, gain: 0.14 * Math.max(0.3, k) * m, wave: 'sawtooth', attack: 0.12, wet: 0.2 });
        burst({ f: e.muffled ? 250 : 420, f1: 220, q: 1, dur: 0.7, gain: 0.08 * Math.max(0.3, k) * m, attack: 0.15 });
        return;
      }
      if (e.what === 'sniff') {
        for (let i = 0; i < 3; i++) burst({ at: i * 0.16, f: 1800, q: 2, dur: 0.08, gain: 0.05 * Math.max(0.3, k) });
        return;
      }
      if (e.what === 'munch') {
        burst({ f: 900 * v(), q: 2.5, dur: 0.07, gain: 0.09 * Math.max(0.3, k) });
        burst({ at: 0.09, f: 650 * v(), q: 2.5, dur: 0.06, gain: 0.06 * Math.max(0.3, k) });
        return;
      }
      if (e.what === 'huff' && e.happy) {
        tone({ f: 105, f1: 150, dur: 0.6, gain: 0.11 * Math.max(0.3, k), wave: 'triangle', attack: 0.08, wet: 0.2 });
        return;
      }
      if (e.what === 'wave') {
        // the finale: he turns, waves once and goes on, a soft happy huff rising at the end
        tone({ f: 110, f1: 165, dur: 0.7, gain: 0.12 * Math.max(0.4, k), wave: 'triangle', attack: 0.1, wet: 0.25 });
        burst({ at: 0.15, f: 500, f1: 900, q: 1, dur: 0.4, gain: 0.06 * Math.max(0.4, k), attack: 0.1 });
        return;
      }
      if (e.kind === 'pat' || e.what === 'pat' || e.phase === 'pat') {
        tone({ f: 140, f1: 90, dur: 0.6, gain: 0.18 * k, wave: 'triangle', attack: 0.08, wet: 0.2 }); // a soft hum
        burst({ at: 0.2, f: 700, q: 1, dur: 0.12, gain: 0.08 * k });
      } else {
        burst({ f: 380, f1: 220, q: 1, dur: 0.9, gain: 0.16 * k, attack: 0.25, wet: 0.2 }); // a huff
        tone({ f: 95, f1: 70, dur: 0.8, gain: 0.08 * k, wave: 'triangle', attack: 0.2 });
      }
    },
    snore(e) {
      const k = near(e);
      if (k < 0.05) return;
      tone({ f: 70, f1: 85, dur: 1.4, gain: 0.12 * k, wave: 'sawtooth', attack: 0.5, hold: 0.6, wet: 0.15 });
      burst({ f: 300, q: 1.5, dur: 1.4, gain: 0.05 * k, attack: 0.5 });
    },
    yak(e) {
      const k = near(e);
      if (k < 0.04) return;
      if ((e.kind || e.what) === 'bell' || e.bell) ring(1250 * v(), 0.07 * k, 1.1, 0, [1, 2.2, 3.9]);
      else tone({ f: 120 * v(), f1: 95, dur: 1.1, gain: 0.14 * k, wave: 'sawtooth', attack: 0.15, wet: 0.15 });
    },
    chough(e) {
      const k = near(e);
      if (k < 0.04) return;
      const f = 1600 * v();
      tone({ f, f1: f * 1.4, glide: 0.06, dur: 0.14, gain: 0.04 * k, wave: 'square', attack: 0.01, wet: 0.3 });
      tone({ at: 0.18, f: f * 1.1, f1: f * 1.5, glide: 0.06, dur: 0.12, gain: 0.03 * k, wave: 'square', attack: 0.01, wet: 0.3 });
    },
    hare(e) {
      const k = near(e);
      if (k < 0.1) return;
      burst({ f: 2000, q: 2, dur: 0.05, gain: 0.04 * k });
    },
    cat(e) {
      const k = near(e);
      if ((e.kind || e.what) === 'purr' || e.purr) {
        for (let i = 0; i < 10; i++) burst({ at: i * 0.07, f: 160, q: 2, dur: 0.06, gain: 0.08 * k, wet: 0 });
      } else tone({ f: 700, f1: 1100, glide: 0.18, dur: 0.45, gain: 0.05 * k, wave: 'triangle', attack: 0.05, wet: 0.2 });
    },
    props(e) {
      if (e.id === 'wheel') {
        // the bell wheel: a wooden rumble and a little bell on its frame
        tone({ f: 90, f1: 70, dur: 1.4, gain: 0.08, wave: 'triangle', attack: 0.1, wet: 0.1 });
        for (let i = 0; i < 6; i++) burst({ at: i * 0.18, f: 600 * v(), q: 3, dur: 0.06, gain: 0.04 });
        ring(1980, 0.04, 1.2, 0.3, [1, 2.4, 4.1]);
      } else if (e.id === 'bench') burst({ f: 700, q: 1, dur: 0.15, gain: 0.08 });
    },
    chime(e) {
      // the wind chimes (props-chimes.js): small tubes in the bells' chord, an octave or two up, soft and airy
      const k = Math.min(1, e.k ?? 0.5) * near(e);
      if (k < 0.04) return;
      // tube 0 is the shortest and highest; each chime (c) sits on its own step of the chord
      const n = e.n || 5, i = Math.min(n - 1, e.i ?? 0);
      const step = (n - 1 - i + (e.c ?? 0)) % BELL_NOTES_HZ.length;
      const oct = (n - 1 - i + (e.c ?? 0)) >= BELL_NOTES_HZ.length ? 4 : 2;
      ring(BELL_NOTES_HZ[step] * oct, 0.035 * k, 2.2, 0, [1, 2.76, 5.4]);
    },
    finch(e) {
      const k = near(e);
      if (k < 0.05) return;
      if (e.what === 'burst') {
        // a flock lifting: a flurry of small wings and a couple of peeps
        for (let i = 0; i < 6; i++) burst({ at: i * 0.03 * v(), f: 3500 * v(), q: 1.5, dur: 0.12, gain: 0.03 * k, attack: 0.01 });
        for (let i = 0; i < 2; i++) tone({ at: 0.05 + i * 0.12, f: 4200 * v(), f1: 3600, dur: 0.06, gain: 0.02 * k, wet: 0.2 });
      } else {
        const f = 3800 * v();
        tone({ f, f1: f * 1.25, glide: 0.04, dur: 0.07, gain: 0.018 * k, wet: 0.25 });
        tone({ at: 0.1, f: f * 1.1, f1: f * 0.9, glide: 0.05, dur: 0.06, gain: 0.014 * k, wet: 0.25 });
      }
    },
    sigh(e) {
      // settling into the hot spring: a long, contented breath out
      burst({ f: 700, f1: 300, q: 0.8, dur: 1.6, gain: 0.07, attack: 0.3, wet: 0.1 });
    },
    take() {
      burst({ f: 1200, q: 1.2, dur: 0.12, gain: 0.05 });
    },
    put() {
      burst({ f: 400, q: 1, dur: 0.12, gain: 0.06 });
    },
    flora(e) {
      // snow sliding off a pine: a soft slump
      const k = near(e) * (e.full ? 1 : 0.6);
      if (k < 0.05) return;
      burst({ f: 700, f1: 250, q: 0.7, dur: 0.6, gain: 0.12 * k, attack: 0.04, wet: 0.1 });
    },
    gust() {
      if (!windG) return;
      burst({ f: 500, f1: 1500, q: 0.6, dur: 2.2, gain: 0.08 * windLevel * (1 + windHeavy), attack: 0.7, wet: 0 });
      // the heavy blizzard's fronts: a deep roar rolling over
      if (windHeavy > 0.2) burst({ f: 160, f1: 420, q: 0.7, dur: 3, gain: 0.16 * windLevel * windHeavy, attack: 0.9, type: 'lowpass', wet: 0 });
    },
    finale() {
      // the aurora opening: a slow shimmer of high tones under the great bell
      [1174.7, 1480, 1760, 2217, 2637].forEach((f, i) => tone({ at: 1 + i * 0.6, f, dur: 5, gain: 0.025, attack: 1.5, wet: 0.6 }));
    },
  };
  function onWorld(type, e) {
    if (type === 'mute') return setMuted(!!e?.muted);
    if (!FX[type] || !live()) return;
    try {
      FX[type](e || {});
    } catch (err) {
      console.warn(`[monastery] the sound for "${type}" failed:`, err);
      delete FX[type];
    }
  }

  // ---- music -------------------------------------------------------------------------------------------------------
  function schedule() {
    if (!ac || !buf || ac.state !== 'running') return;
    if (nextAt < ac.currentTime) nextAt = ac.currentTime + 0.05;
    while (nextAt < ac.currentTime + 3) {
      const src = ac.createBufferSource();
      src.buffer = buf;
      src.connect(musicOut);
      src.start(nextAt);
      nextAt += buf.duration - OVERLAP;
    }
  }
  async function start() {
    if (off || ac || loading || muted() || !gesture) return;
    loading = true;
    try {
      ac = new (window.AudioContext || window.webkitAudioContext)();
      boot();
      if (ac.state === 'suspended') await ac.resume();
      setMuted(muted());
      const data = await (await fetch(FILE)).arrayBuffer();
      buf = await ac.decodeAudioData(data);
      schedule();
      timer = setInterval(schedule, 1000);
    } catch (e) {
      console.warn('[monastery] the sound did not start:', e);
    }
    loading = false;
  }
  function setMuted(m) {
    if (!ac) return void (m || start());
    out.gain.cancelScheduledValues(ac.currentTime);
    out.gain.setTargetAtTime(m ? 0 : 1, ac.currentTime, m ? 0.15 : 0.6);
    if (!m && ac.state === 'suspended') ac.resume().then(schedule);
  }
  const onGesture = () => {
    gesture = true;
    removeEventListener('pointerdown', onGesture, true);
    removeEventListener('keydown', onGesture, true);
    start();
  };
  const onHide = () => {
    if (!ac) return;
    if (document.hidden) ac.suspend();
    else if (!muted()) ac.resume().then(schedule);
  };
  if (!off) {
    addEventListener('pointerdown', onGesture, true);
    addEventListener('keydown', onGesture, true);
    document.addEventListener('visibilitychange', onHide);
    world?.on?.(onWorld);
  }

  // ---- the beds, eased a few times a second ----------------------------------------------------------------------
  let bedT = 0;
  const api = {
    update(dt) {
      if (!ac || !windG || ac.state !== 'running') return;
      bedT -= dt;
      if (bedT > 0) return;
      bedT = 0.25;
      const q = listen();
      const y = q ? q.y : 10;
      const w = world.wind;
      const base = w?.strength ? w.strength(y) : env?.wind?.strength ?? 0.4;
      // both blizzards (env.stormy, eased) and the heavy one's share on top: a louder, lower howl
      const storm = env?.stormy ?? (env?.weather === 'storm' ? 1 : 0);
      const heavy = env?.heavy ?? 0;
      const k = Math.min(2, 0.25 + 0.6 * base + 0.7 * storm + 0.5 * heavy + 0.25 * (w?.gust || 0));
      const now = ac.currentTime;
      windG.gain.setTargetAtTime(0.06 * k * windLevel, now, 0.6);
      windF.frequency.setTargetAtTime(nyq(380 + 700 * Math.min(k, 1.4) - 260 * heavy), now, 0.8);
      windHeavy = heavy;
      // the springs bubble when you are near the pools
      let sp = 0;
      if (q && L?.POOLS) for (const pl of L.POOLS) sp = Math.max(sp, 1 / (1 + (Math.hypot(q.x - pl.x, q.z - pl.z) / 5) ** 2));
      springG.gain.setTargetAtTime(0.05 * sp, now, 0.5);
      // the lift: the rope and wheels hum while the cabin moves, louder near a station or riding
      const lf = ctx.modules.lift;
      if (lf?.state && liftG) {
        let lk = 0;
        if (lf.state.moving) {
          lk = lf.state.rider ? 1 : 0;
          if (q && lf.stations) for (const st of lf.stations) { const b = st.board || st.site; if (b) lk = Math.max(lk, 1 / (1 + (Math.hypot(q.x - b.x, q.z - b.z) / 8) ** 2)); }
          if (q && lf.cabin?.pos) lk = Math.max(lk, 0.6 / (1 + (Math.hypot(q.x - lf.cabin.pos.x, q.z - lf.cabin.pos.z) / 10) ** 2));
        }
        liftG.gain.setTargetAtTime(0.05 * lk * Math.min(1, Math.abs(lf.state.speed ?? 1) + 0.3), now, 0.3);
        liftF.frequency.setTargetAtTime(nyq(110 + 60 * Math.min(1, Math.abs(lf.state.speed ?? 1))), now, 0.3);
      }
      // the keeper's kettle hisses softly on its stove while it steams and you are near
      const kp = ctx.modules.props?.keeper;
      const spout = kp?.anchors?.spout;
      if (q && spout && (kp.state?.().steam || 0) > 0) {
        const kk = 1 / (1 + (Math.hypot(q.x - spout.x, q.z - spout.z) / 2.5) ** 2);
        if (kk > 0.1) burst({ f: 5500, q: 1.5, dur: 0.3, gain: 0.025 * kk, attack: 0.1, wet: 0 });
      }
      // the braziers crackle when they burn and you are near
      const braz = ctx.modules.props?.braziers || [];
      let fire = 0;
      if (q) for (const b of braz) if (b.strength === undefined || b.strength > 0.2) fire = Math.max(fire, 1 / (1 + (Math.hypot(q.x - b.x, q.z - b.z) / 4) ** 2));
      if (fire > 0.08 && Math.random() < 0.9) for (let i = 0; i < 3; i++) burst({ at: Math.random() * 0.25, f: 2500 + 2500 * Math.random(), q: 4, dur: 0.02, gain: 0.05 * fire, wet: 0.05 });
      if (slideF) slideF.frequency.setTargetAtTime(nyq(1800 + 600 * Math.random()), now, 0.2);
    },
    level(x) {
      if (x >= 0) {
        level = Math.min(1, +x);
        if (musicOut) musicOut.gain.setTargetAtTime(level, ac.currentTime, 0.2);
      }
      return level;
    },
    fx(x) {
      if (x >= 0) {
        fxLevel = Math.min(1, +x);
        if (fxOut) fxOut.gain.value = fxLevel;
      }
      return fxLevel;
    },
    wind(x) {
      if (x >= 0) windLevel = Math.min(1, +x);
      return windLevel;
    },
    play: (type, e) => onWorld(type, e),
    state: () => ({ off, playing: !!ac && ac.state === 'running' && !muted(), loaded: !!buf, seconds: buf ? +buf.duration.toFixed(2) : 0, level, fx: fxLevel, wind: windLevel }),
    dispose() {
      clearInterval(timer);
      removeEventListener('pointerdown', onGesture, true);
      removeEventListener('keydown', onGesture, true);
      document.removeEventListener('visibilitychange', onHide);
      ac?.close?.();
      ac = null;
    },
  };
  window.__monasterySound = api;
  return api;
}
