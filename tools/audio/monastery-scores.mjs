// The Snow Monastery's music (docs/monastery/DESIGN.md section 8), played on tools/audio/crypt-kit.mjs, the same
// instruments as the Crypt's so the worlds sound like one family, retuned for the mountain: D major and its
// pentatonic (D E F# A B, the five bells), a low horn that breathes in and out, singing bowls, a slow hushed choir,
// a harp, high glassy flakes. Render with node tools/audio/monastery-music.mjs.
// Notes are MIDI numbers: D2 38, A2 45, D3 50, F#3 54, A3 57, B3 59, D4 62, E4 64, F#4 66, A4 69, B4 71, D5 74.
import { hz, smooth, bump, CHIME, BELL, HARP, SAW, OO, AH } from './crypt-kit.mjs';

const lerp = (a, b, x) => a + (b - a) * Math.min(1, Math.max(0, x));
// a singing bowl: a long, slightly beating fundamental and a few inharmonic partials
export const BOWL = [[1, 1, 7], [2.71, 0.45, 3.4], [5.15, 0.2, 1.7], [8.45, 0.08, 0.8]];
// the five small bells (DESIGN section 7), in the order of L.BELLS: Landing, bathhouse, courtyard, hermit, Hollow
export const BELL_NOTES = [74, 76, 78, 81, 83]; // D5 E5 F#5 A5 B5

function horn(k, buf, t0, t1, m, gain, p = 0) {
  // a long low horn: a buzzy tone that swells in and dies away, a little flat as it starts
  k.glide(buf, t0, t1 + 0.1, (t) => hz(m - 0.25 * (1 - smooth((t - t0) / 1.2))), (t) => gain * bump(t, t0, t1 - 2.5, 2.2, 2.5), { harm: SAW, p, vib: [4.2, 0.003] });
}

// ---- for the promo scores ----
// the horn as a call: a short phrase of notes [t, m] sliding from one to the next, swelling in and dying away by t1
function hornCall(k, buf, notes, t1, gain, p = 0, atk = 0.6, rel = 1.6) {
  const t0 = notes[0][0];
  const mAt = (t) => {
    let m = notes[0][1] - 0.25 * (1 - smooth((t - t0) / 0.5));
    for (let i = 1; i < notes.length; i++) m += (notes[i][1] - notes[i - 1][1]) * smooth((t - notes[i][0]) / 0.12);
    return m;
  };
  k.glide(buf, t0, t1 + 0.05, (t) => hz(mAt(t)), (t) => gain * bump(t, t0, t1 - rel, atk, rel), { harm: SAW, p, vib: [4.2, 0.003] });
}
// a low reed (bassoon-like: a strong second harmonic), the yeti's voice; scoops up into each note
const REED = [[1, 0.6], [2, 1], [3, 0.65], [4, 0.4], [5, 0.22], [6, 0.1], [7, 0.05]];
function reed(k, buf, t0, dur, m, gain, p = 0, scoop = 0.4) {
  k.glide(buf, t0, t0 + dur + 0.35, (t) => hz(m - scoop * (1 - smooth((t - t0) / 0.09))), (t) => gain * bump(t, t0, t0 + dur, 0.05, 0.28), { harm: REED, p, vib: [4.6, 0.0025] });
}
// a soft, clean tick (a HUD click): two short high partials, no noise
const TICK = [[1, 1, 0.007], [1.51, 0.45, 0.004], [2.63, 0.2, 0.0025]];
const tick = (k, buf, t, gain = 0.2, p = 0) => k.struck(buf, t, 2350, TICK, gain, p, 0, 1);
// the great bell (GREAT_BELL_HZ in scenes/monastery/sound-notes.js is D2): the bell struck on D3, so its hum sits on
// D2, with the Crypt's weight under it an octave down, on D2 itself
const SUB = [[1, 0.6, 2.6], [2, 0.3, 1.4]];
function greatBell(k, buf, t, gain = 0.6, ring = 0.6, p = 0.05) {
  k.struck(buf, t, hz(50), BELL, gain, p, 0.35, ring);
  k.struck(buf, t, hz(38), SUB, gain * 0.8, 0, 0.35, ring * 0.6);
}
// wind: overlapping breaths of band-limited noise, level(t) 0..1 how hard it blows, and a thin howl over it
function wind(k, buf, t0, t1, level, { howl = 0.012, lo = 260, hi = 2600 } = {}) {
  for (let t = t0; t < t1; t += 0.16 + k.rnd() * 0.16) {
    const dur = 1.2 + k.rnd() * 1.4;
    const g = level(t + dur * 0.3);
    if (g > 0.002) k.swish(buf, t, { dur, atk: 0.45 + k.rnd() * 0.4, lo: lo * (0.8 + 0.6 * k.rnd()), hi: hi * (0.8 + 0.5 * k.rnd()), gain: 0.07 * g, p: k.rnd() * 1.6 - 0.8 });
  }
  if (howl) for (const [f, p] of [[640, -0.4], [905, 0.4]]) {
    const ph = k.rnd() * 6;
    k.glide(buf, t0, t1, (t) => f * (1 + 0.09 * Math.sin(0.7 * t + ph) + 0.04 * Math.sin(1.9 * t + 2 * ph)), (t) => howl * level(t) * (0.6 + 0.4 * Math.sin(0.9 * t + ph)), { harm: [[1, 1], [2, 0.1]], p, vib: [0, 0] });
  }
}

export const SCORES = {
  // The game's soundtrack (scenes/monastery/sound.js loops it, each pass laid four seconds over the last). Calm and
  // plain so it wears well: twelve chords of eight seconds, D, B minor, G, A (sus), twice, then a quieter turn
  // through E minor and back. The five-bell call opens each half; the horn breathes under the chord changes.
  'monastery-theme': {
    duration: 96, seed: 1311, trim: -5, fadeOut: 4, loop: true,
    score(k) {
      k.add(k.drone({ voices: [[26, 0.45], [38, 0.5], [45, 0.22]], env: (t) => smooth(t / 3) * (0.75 + 0.25 * Math.sin(t * 0.13)) }), 0.16, 0.08, 'drone');
      k.add(k.air(), 0.14, 0.3, 'air');
      const pad = k.stereo();
      const chords = [
        [50, 57, 62, 64], [47, 54, 59, 62], [43, 50, 55, 59, 62], [45, 52, 57, 62],
        [50, 57, 62, 66], [47, 54, 59, 62, 66], [43, 50, 55, 62], [45, 52, 57, 61],
        [40, 52, 55, 59], [43, 50, 55, 59], [45, 52, 57, 62], [45, 49, 52, 57],
      ];
      chords.forEach((n, i) => k.choir(pad, n, i * 8 - 0.8, i * 8 + 7.2, 2.6, 2.6, i >= 8 ? 0.11 : 0.13, { vowel: i % 4 === 3 ? AH : OO }));
      k.add(pad, 0.5, 0.45, 'choir');
      const horns = k.stereo();
      [[0.5, 38], [16.5, 43], [32.5, 38], [48.5, 43], [64.5, 40], [80.5, 45]].forEach(([t, m], i) => horn(k, horns, t, t + 9, m, 0.07, i % 2 ? 0.2 : -0.2));
      k.add(horns, 1.6, 0.5, 'horn');
      const bowls = k.stereo();
      [[2, 50], [18, 55], [34, 50], [50, 57], [66, 52], [86, 50]].forEach(([t, m], i) => k.note(bowls, t, m, BOWL, 0.16, i % 2 ? 0.35 : -0.35, 1));
      k.add(bowls, 1.5, 0.9, 'bowls');
      const bells = k.stereo();
      // the five-bell call, low to high, once at the start and once halfway, the answer falls back
      BELL_NOTES.forEach((m, i) => k.note(bells, 4 + i * 0.55, m, CHIME, 0.19, -0.5 + 0.25 * i));
      [83, 81, 78, 74].forEach((m, i) => k.note(bells, 9 + i * 0.7, m, CHIME, 0.14, 0.4 - 0.25 * i));
      BELL_NOTES.forEach((m, i) => k.note(bells, 36 + i * 0.55, m, CHIME, 0.17, 0.5 - 0.25 * i));
      [[40, 81], [40.7, 78], [41.4, 76], [42.6, 74]].forEach(([t, m], i) => k.note(bells, t, m, CHIME, 0.13, -0.3 + 0.2 * i));
      // a phrase over the second half, sparser
      [[52, 78], [53, 81], [54.5, 83], [57, 81], [60, 78], [61, 76], [62.5, 74], [68, 71], [69, 74], [70.5, 76], [74, 74], [84, 78], [85, 76], [86.5, 74], [92, 69]].forEach(([t, m], i) => k.note(bells, t, m, CHIME, 0.15, (i % 2 ? 1 : -1) * (0.2 + 0.3 * k.rnd())));
      k.add(bells, 2.2, 1.6, 'bells');
      const harp = k.stereo();
      const arps = { 16: [50, 57, 62, 66, 69, 66, 62, 57], 24: [47, 54, 59, 62, 66, 62, 59, 54], 32: [43, 50, 55, 59, 62, 59, 55, 50], 40: [45, 52, 57, 61, 64, 61, 57, 52], 72: [43, 50, 55, 59, 62, 59, 55, 50] };
      for (const [t0, notes] of Object.entries(arps)) notes.forEach((m, i) => k.note(harp, +t0 + i * 0.95, m, HARP, i ? 0.15 : 0.22, i % 2 ? 0.3 : -0.3, 1.5));
      k.add(harp, 1.4, 0.9, 'harp');
      const flakes = k.stereo();
      const high = [93, 95, 97, 98, 100, 102];
      for (let i = 0; i < 22; i++) k.note(flakes, 1 + k.rnd() * 92, high[Math.floor(k.rnd() * high.length)], CHIME, 0.03, k.rnd() * 1.6 - 0.8, 0.5);
      k.add(flakes, 2.6, 2.0, 'flakes');
    },
  },

  // ---- The eight promo clips (docs/monastery/PROMO-SHOTS.md). Each is its clip's length; the beat times are the
  // constants at the top of each score (from the shot files tools/capture/shots/monastery-<name>.mjs), so a beat that
  // moves in the final picture is nudged there. Render: node tools/audio/monastery-music.mjs <name> --wav ----

  // 1. The peak at dawn. Wide and still: the drone and a hushed choir in the blue hour, a distant horn call, the
  // chords lifting D, B minor, G, A as the alpenglow takes the summit and the roofs, a slow harp climb and two high
  // bells as the light catches, at rest on D major.
  '01-peak-at-dawn': {
    duration: 12, seed: 1321, fadeOut: 0.8,
    score(k) {
      const GLOW = 4.6, REST = 9.4; // the pink catches the summit; the chord comes to rest
      k.add(k.drone({ voices: [[26, 0.45], [38, 0.5], [45, 0.22]], env: (t) => smooth(t / 1.5) * (0.6 + 0.4 * smooth((t - 1) / 9)) }), 0.2, 0.08, 'drone');
      k.add(k.air(), 0.14, 0.3, 'air');
      const pad = k.stereo();
      k.choir(pad, [50, 57, 62, 64], 0.0, 3.4, 1.2, 1.6, 0.09, { vowel: OO });
      k.choir(pad, [47, 54, 59, 62, 66], 3.0, 5.6, 1.4, 1.5, 0.11, { vowel: OO });
      k.choir(pad, [43, 50, 55, 59, 62, 67], 5.2, 7.6, 1.4, 1.4, 0.13, { vowel: OO });
      k.choir(pad, [45, 52, 57, 62, 64, 69], 7.3, REST, 1.2, 0.8, 0.14);
      k.choir(pad, [38, 45, 50, 54, 57, 62, 66, 69], REST - 0.1, 10.4, 0.9, 1.3, 0.15);
      k.add(pad, 0.5, 0.45, 'choir');
      const horns = k.stereo();
      hornCall(k, horns, [[0.6, 45], [1.7, 50]], 4.6, 0.06, -0.35, 0.7, 2.0); // far off: more vault than horn
      hornCall(k, horns, [[5.0, 50], [5.9, 57], [7.0, 55], [7.5, 57]], 10.8, 0.05, 0.35, 0.8, 2.6);
      k.add(horns, 1.4, 0.9, 'horn');
      const bowls = k.stereo();
      k.note(bowls, 0.05, 50, BOWL, 0.16, -0.2);
      k.note(bowls, REST, 50, BOWL, 0.14, 0.25);
      k.note(bowls, REST, 57, BOWL, 0.08, -0.3, 0.8);
      k.add(bowls, 1.5, 0.9, 'bowls');
      const harp = k.stereo();
      [62, 66, 69, 71, 74, 78, 81].forEach((m, i) => k.note(harp, 3.0 + i * 0.85, m - 12, HARP, 0.13 + 0.01 * i, i % 2 ? 0.3 : -0.3, 1.5));
      [50, 57, 62, 66, 69].forEach((m, i) => k.note(harp, REST + i * 0.11, m, HARP, 0.15, -0.4 + 0.2 * i, 1.3));
      k.add(harp, 1.3, 0.9, 'harp');
      const bells = k.stereo();
      k.note(bells, GLOW, 81, CHIME, 0.14, 0.4);
      k.note(bells, GLOW + 0.6, 86, CHIME, 0.1, -0.3);
      [[REST, 74], [REST + 0.45, 78], [REST + 0.9, 81]].forEach(([t, m], i) => k.note(bells, t, m, CHIME, 0.15, -0.4 + 0.4 * i));
      k.add(bells, 2.0, 1.5, 'bells');
      const flakes = k.stereo();
      const high = [93, 95, 97, 98, 100, 102];
      for (let i = 0; i < 7; i++) k.note(flakes, 0.4 + k.rnd() * 9.5, high[Math.floor(k.rnd() * high.length)], CHIME, 0.03, k.rnd() * 1.6 - 0.8, 0.5);
      k.add(flakes, 2.4, 2.0, 'flakes');
    },
  },

  // 2. The lantern climb. Night, warm and small: a soft plucked pulse for his steps (bass and a muted pluck), a
  // hushed choir climbing D, G, B minor, A, a little lamp tune on the bells, home on D major at the gate, and one
  // small bell as he stops in the courtyard.
  '02-lantern-climb': {
    duration: 16.2, seed: 1322, trim: -1, fadeOut: 0.5,
    score(k) {
      const GATE = 14.0, STOP = 15.6;
      const B = (GATE - 0.1) / 24; // the pulse: 24 steps from 0.1 s to the gate (0.58 s)
      const at = (n) => 0.1 + n * B;
      k.add(k.drone({ voices: [[38, 0.4], [45, 0.25]], env: (t) => 0.7 * smooth(t / 0.6) }), 0.12, 0.08, 'drone');
      k.add(k.air(), 0.1, 0.3, 'air');
      const chords = [[38, 50, 57, 62, 66], [43, 50, 55, 59, 62], [47, 54, 59, 62, 66], [45, 52, 57, 62, 64]];
      const pad = k.stereo();
      chords.forEach((n, i) => k.choir(pad, n.slice(1), at(i * 6) - 0.2, at(i * 6 + 6), 0.8, 0.8, 0.075 + 0.008 * i, { vowel: OO }));
      k.choir(pad, [50, 57, 62, 66, 69], GATE - 0.05, 15.0, 0.25, 1.1, 0.12, { vowel: OO });
      k.add(pad, 0.5, 0.45, 'choir');
      const steps = k.stereo();
      for (let n = 0; n < 24; n++) {
        const root = chords[Math.floor(n / 6)][0];
        k.note(steps, at(n), n % 2 ? root + 7 : root, HARP, n % 2 ? 0.2 : 0.26, 0, 0.55);
        k.note(steps, at(n) + B / 2, root + 19, HARP, 0.06, n % 2 ? 0.3 : -0.3, 0.3);
        k.boom(steps, at(n), { f0: 75, f1: 50, drop: 0.03, tau: 0.06, gain: 0.05, noise: 0.25, noiseTau: 0.05, cut: 1800 });
      }
      k.note(steps, GATE, 38, HARP, 0.32, 0, 1.4);
      k.note(steps, GATE, 50, HARP, 0.2, 0, 1.2);
      k.add(steps, 1.0, 0.45, 'steps');
      const lamp = k.stereo();
      [[2, 74], [4, 78], [5, 76], [8, 74], [10, 79], [11, 78], [14, 78], [16, 81], [17, 78], [20, 76], [22, 74], [23, 73]].forEach(([n, m], i) => k.note(lamp, at(n), m, CHIME, 0.12, i % 2 ? 0.3 : -0.3));
      [[GATE, 74, 0.2], [GATE, 81, 0.12], [STOP, 86, 0.11], [STOP + 0.1, 78, 0.07]].forEach(([t, m, g], i) => k.note(lamp, t, m, CHIME, g, i % 2 ? 0.25 : -0.25, t >= STOP ? 0.6 : 1));
      k.add(lamp, 1.8, 1.3, 'lamp tune');
      const bowls = k.stereo();
      k.note(bowls, GATE, 50, BOWL, 0.12, 0.2, 0.6);
      k.add(bowls, 1.4, 0.8, 'bowl');
    },
  },

  // 3. The Heavy blizzard. B minor. Light snow, then the wind comes up with the storm (0 to 2 s) over a low drone
  // and a cold, shivering choir; a small warm lamp figure as the mountaineer walks (4 s); on the cut to the ridge
  // (8.5 s) a boom, a low bell and the horn; the yeti's slow heavy motif on the low reed, a step to each note; a
  // gust front at the end and the storm settling on B minor.
  '03-heavy-blizzard': {
    duration: 14, seed: 1323, trim: -1, fadeOut: 0.8,
    score(k) {
      const WALK = 4.0, CUT = 8.5, GUST = 12.7;
      const storm = (t) => 0.25 + 0.75 * smooth(t / 2.2) - 0.25 * bump(t, CUT, CUT + 3, 0.4, 1.5) + 0.5 * bump(t, GUST, GUST + 0.6, 0.35, 0.7) - 0.4 * smooth((t - 13.2) / 0.8);
      k.add(k.drone({ voices: [[35, 0.55], [47, 0.45], [54, 0.15]], env: (t) => smooth(t / 0.8) * (0.6 + 0.3 * smooth(t / 3) + 0.25 * Math.exp(-Math.max(0, t - CUT) * 0.8) * (t > CUT ? 1 : 0)) }), 0.24, 0.08, 'drone');
      const w = k.stereo();
      wind(k, w, 0, 14, storm, { howl: 0.014 });
      k.add(w, 4.4, 0.35, 'wind');
      const pad = k.stereo();
      k.choir(pad, [47, 54, 59, 62], 0.0, 4.2, 0.6, 1.2, 0.11, { vowel: OO, trem: [7, 0.25] });
      k.choir(pad, [43, 50, 55, 59, 62], 3.9, CUT - 0.05, 1.2, 0.15, 0.12, { vowel: OO, trem: [7, 0.25] });
      k.choir(pad, [35, 47, 54, 59, 62], CUT, 11.0, 0.08, 1.4, 0.15);
      k.choir(pad, [40, 47, 55, 59, 64], 10.7, GUST, 1.0, 0.6, 0.14, { vowel: OO });
      k.choir(pad, [35, 47, 54, 59, 62, 66], GUST - 0.05, 13.0, 0.5, 0.9, 0.16);
      k.add(pad, 0.5, 0.45, 'choir');
      const lamp = k.stereo();
      [[WALK, 62], [WALK + 0.35, 66], [WALK + 0.7, 69], [WALK + 1.9, 71], [WALK + 2.3, 69], [WALK + 3.2, 66]].forEach(([t, m], i) => k.note(lamp, t, m, HARP, 0.15, i % 2 ? 0.3 : -0.3, 1.2));
      k.note(lamp, WALK, 81, CHIME, 0.08, 0.2);
      k.add(lamp, 1.1, 0.8, 'lamp');
      const fx = k.stereo();
      k.boom(fx, 0.05, { f0: 70, f1: 40, tau: 0.6, gain: 0.25, noise: 0.25, noiseTau: 0.4, cut: 500 });
      k.boom(fx, CUT, { f0: 80, f1: 34, tau: 0.9, gain: 0.6, noise: 0.35, noiseTau: 0.3, cut: 600 });
      k.boom(fx, GUST, { f0: 60, f1: 36, tau: 0.6, gain: 0.3, noise: 0.5, noiseTau: 0.5, cut: 700 });
      k.swish(fx, GUST - 0.4, { dur: 2.2, atk: 0.4, lo: 300, hi: 3500, gain: 0.16 });
      k.add(fx, 1.0, 0.35, 'booms');
      const bell = k.stereo();
      k.struck(bell, CUT, hz(47), BELL, 0.4, 0, 0.35, 0.55);
      k.add(bell, 0.7, 0.8, 'low bell');
      const horns = k.stereo();
      hornCall(k, horns, [[CUT, 35], [CUT + 1.2, 42]], CUT + 4.6, 0.09, -0.2, 0.25, 1.8);
      k.add(horns, 1.6, 0.6, 'horn');
      const yeti = k.stereo();
      // his walk: one heavy note a step, B D F# E, then down to B
      const YETI = [[CUT + 0.9, 35, 0.75], [CUT + 1.8, 38, 0.75], [CUT + 2.7, 42, 1.1], [CUT + 3.9, 40, 0.75], [CUT + 4.7, 35, 1.0]];
      YETI.forEach(([t, m, d]) => {
        reed(k, yeti, t, d, m, 0.14, 0.1);
        k.boom(yeti, t, { f0: 55, f1: 35, tau: 0.3, gain: 0.28, noise: 0.1, cut: 300 });
      });
      k.add(yeti, 1.0, 0.45, 'yeti');
    },
  },

  // 4. The lift ride. Bright D major, light and gliding: a harp figure that keeps rising, a register higher each
  // chord (D, B minor, G, A), bowls under the pylons, the choughs as little high calls beside the cabin, and D major
  // with the five-bell call as the summit station comes into view.
  '04-lift-ride': {
    duration: 12, seed: 1324, trim: -2, fadeOut: 0.7,
    score(k) {
      const STATION = 10.8;
      k.add(k.drone({ voices: [[38, 0.3], [45, 0.25], [50, 0.12]], env: (t) => 0.6 * smooth(t / 0.5) }), 0.12, 0.08, 'drone');
      k.add(k.air(), 0.12, 0.3, 'air');
      const pad = k.stereo();
      const chords = [[0, [50, 57, 62, 66]], [2.7, [47, 54, 59, 62, 66]], [5.4, [43, 50, 55, 59, 62, 67]], [8.1, [45, 52, 57, 62, 64, 69]]];
      chords.forEach(([t, n], i) => k.choir(pad, n, t - 0.3, (chords[i + 1]?.[0] ?? STATION) - 0.05, 0.9, 0.9, 0.08 + 0.008 * i, { vowel: OO }));
      k.choir(pad, [50, 57, 62, 66, 69, 74], STATION - 0.05, 11.0, 0.3, 0.9, 0.12, { vowel: AH });
      k.add(pad, 0.5, 0.5, 'choir');
      const harp = k.stereo();
      const figs = [[62, 66, 69, 74, 78, 81], [59, 62, 66, 71, 74, 78], [67, 71, 74, 79, 83, 86], [69, 73, 76, 81, 85, 88]];
      for (let i = 0, t = 0.05; t < STATION - 0.1; i++, t += 0.225) {
        const c = Math.min(3, Math.floor(t / 2.7));
        const f = figs[c];
        k.note(harp, t, f[i % 6] - 12, HARP, 0.1 + 0.04 * ((i % 6) / 5), (i % 6) / 5 * 1.2 - 0.6, 0.7);
      }
      [[0.05, 38], [2.7, 35], [5.4, 43], [8.1, 45]].forEach(([t, m]) => k.note(harp, t, m, HARP, 0.3, 0, 1.6));
      [50, 57, 62, 66, 69, 74].forEach((m, i) => k.note(harp, STATION + i * 0.07, m, HARP, 0.17, -0.5 + 0.2 * i, 1.2));
      k.note(harp, STATION, 38, HARP, 0.32, 0, 1.4);
      k.add(harp, 1.1, 0.7, 'harp');
      const bowls = k.stereo();
      [[0.05, 50], [5.4, 55], [STATION, 50]].forEach(([t, m], i) => k.note(bowls, t, m, BOWL, 0.12, i % 2 ? 0.3 : -0.3, 0.7));
      k.add(bowls, 1.4, 0.9, 'bowls');
      const birds = k.stereo();
      [[1.6, 88, 93], [3.9, 90, 95], [4.15, 88, 93], [6.6, 93, 98], [8.8, 90, 95]].forEach(([t, a, b], i) => {
        const p = i % 2 ? 0.6 : -0.6;
        k.glide(birds, t, t + 0.16, (u) => hz(a + (b - a) * smooth((u - t) / 0.12)), (u) => 0.035 * bump(u, t, t + 0.1, 0.01, 0.05), { harm: [[1, 1], [2, 0.15]], p, vib: [0, 0] });
      });
      k.add(birds, 1.0, 0.7, 'choughs');
      const bells = k.stereo();
      BELL_NOTES.forEach((m, i) => k.note(bells, STATION + 0.1 + i * 0.16, m, CHIME, 0.14, -0.5 + 0.25 * i, 0.8));
      k.add(bells, 1.8, 1.4, 'bells');
    },
  },

  // 5. Meeting the yeti. Gentle and funny-warm, D major and G: the yeti on the low reed (his plod over, two sniffs),
  // a tender swell on the choir for the pat with a bowl as his hand meets the hat, and after the cut a little plucked
  // pair on each bite with a munch from the reed after it, and his happy huff on D major.
  '05-meeting-the-yeti': {
    duration: 16.4, seed: 1325, trim: -2, fadeOut: 0.4,
    score(k) {
      const SNIFF = 1.9, PAT = 3.9, HAT = 4.9, PAT_END = 6.3, CUT = 6.8, BITES = [8.7, 10.4, 12.1, 13.8], HUFF = 15.6;
      k.add(k.drone({ voices: [[38, 0.3], [45, 0.2]], env: (t) => 0.6 * smooth(t / 0.4) }), 0.12, 0.08, 'drone');
      k.add(k.air(), 0.1, 0.3, 'air');
      const pad = k.stereo();
      k.choir(pad, [50, 57, 62], 0.0, PAT - 0.2, 0.5, 0.9, 0.07, { vowel: OO });
      k.choir(pad, [43, 50, 55, 59, 62, 66], PAT - 0.3, PAT_END, 1.2, 0.9, 0.13, { vowel: OO });
      k.choir(pad, [50, 57, 62, 66], CUT - 0.1, BITES[1], 0.5, 0.8, 0.07, { vowel: OO });
      k.choir(pad, [43, 50, 55, 59], BITES[1], BITES[2], 0.6, 0.7, 0.07, { vowel: OO });
      k.choir(pad, [45, 52, 57, 61], BITES[2], BITES[3], 0.6, 0.7, 0.075, { vowel: OO });
      k.choir(pad, [50, 57, 62, 66, 69], BITES[3], 15.1, 0.6, 0.9, 0.09, { vowel: OO });
      k.add(pad, 0.5, 0.45, 'choir');
      const yeti = k.stereo();
      [[0.1, 38, 0.4], [0.75, 33, 0.4], [1.35, 38, 0.35]].forEach(([t, m, d]) => reed(k, yeti, t, d, m, 0.13, -0.1)); // his plod over
      [SNIFF, SNIFF + 0.22].forEach((t) => reed(k, yeti, t, 0.08, 57, 0.06, 0, -0.6)); // sniff, sniff
      reed(k, yeti, PAT_END - 0.2, 0.5, 45, 0.1, 0); // a pleased little grunt as he lets go
      BITES.forEach((t) => [[0.35, 38], [0.7, 40]].forEach(([dt, m]) => reed(k, yeti, t + dt, 0.15, m, 0.08, 0.15, 0.2))); // munch munch
      k.glide(yeti, HUFF, HUFF + 0.6, (t) => hz(45 + 7 * smooth((t - HUFF) / 0.25)), (t) => 0.13 * bump(t, HUFF, HUFF + 0.25, 0.03, 0.25), { harm: REED, p: 0.1, vib: [4.6, 0.003] }); // the happy huff, up a fifth
      k.add(yeti, 1.0, 0.4, 'yeti');
      const fx = k.stereo();
      [SNIFF, SNIFF + 0.22].forEach((t) => k.swish(fx, t, { dur: 0.16, atk: 0.03, lo: 700, hi: 2600, gain: 0.05, p: 0.2 }));
      k.swish(fx, HUFF, { dur: 0.4, atk: 0.04, lo: 400, hi: 2000, gain: 0.06, p: 0.1 });
      k.add(fx, 2.5, 0.2, 'breaths');
      const harp = k.stereo();
      [[PAT, 62], [PAT + 0.6, 66], [HAT, 69], [HAT + 0.5, 74], [5.8, 71], [CUT, 62]].forEach(([t, m], i) => k.note(harp, t, m, HARP, 0.15, i % 2 ? 0.3 : -0.3, 1.2));
      const pairs = [[74, 78], [76, 81], [78, 83], [81, 86]];
      BITES.forEach((t, i) => pairs[i].forEach((m, j) => k.note(harp, t + j * 0.09, m - 12, HARP, 0.17, j ? 0.35 : -0.35, 0.45)));
      [50, 57, 62, 66, 69].forEach((m, i) => k.note(harp, HUFF + 0.05 + i * 0.06, m, HARP, 0.14, -0.4 + 0.2 * i, 0.6));
      k.add(harp, 1.1, 0.6, 'harp');
      const bowls = k.stereo();
      k.note(bowls, HAT, 57, BOWL, 0.12, 0.2, 0.7);
      k.note(bowls, CUT, 50, BOWL, 0.1, -0.2, 0.6);
      k.add(bowls, 1.4, 0.8, 'bowls');
      const bells = k.stereo();
      BITES.forEach((t, i) => k.note(bells, t, pairs[i][1] + 12, CHIME, 0.05, i % 2 ? 0.4 : -0.4, 0.4));
      k.note(bells, HUFF + 0.05, 86, CHIME, 0.07, 0.3, 0.4);
      k.add(bells, 1.6, 1.0, 'bells');
    },
  },

  // 6. The finale, the biggest of the eight. The great bell's three strokes (on D, its hum the game's D2) over the
  // drone and a hushed choir going dusky; on the cut a harp sweep; the five bells one by one as the lanterns light
  // down the peak, a bowl for the courtyard braziers; the choir and horn opening with the aurora into a full D major
  // chord on the hold, the five-bell call over it, and a long resolved tail.
  '06-the-finale': {
    duration: 18, seed: 1326, fadeOut: 0.8,
    score(k) {
      const STROKES = [0.3, 3.9, 7.5], CUT = 8.0, SUMMIT = 8.3, BRAZIERS = 11.1, WAVE_END = 13.0, AURORA = 13.5, HOLD = 14.6;
      k.add(k.drone({ voices: [[26, 0.45], [38, 0.5], [45, 0.22]], env: (t) => smooth(t / 0.3) * (0.75 + 0.25 * smooth((t - CUT) / 4)) * (1 - 0.6 * smooth((t - 15) / 2.5)) }), 0.22, 0.08, 'drone');
      k.add(k.air(), 0.1, 0.3, 'air');
      const pad = k.stereo();
      k.choir(pad, [50, 57, 62], 0.3, 3.9, 1.5, 1.0, 0.09, { vowel: OO });
      k.choir(pad, [47, 54, 59, 62], 3.9, 7.5, 1.2, 1.0, 0.11, { vowel: OO });
      k.choir(pad, [43, 50, 55, 59, 62], 7.5, CUT + 2.2, 0.8, 1.2, 0.12, { vowel: OO });
      k.choir(pad, [45, 52, 57, 62, 64, 69], 9.6, AURORA, 3.0, 0.8, 0.17);
      k.choir(pad, [38, 45, 50, 54, 57, 62, 66, 69, 74], AURORA - 0.2, 16.2, 1.0, 1.5, 0.2);
      k.add(pad, 0.45, 0.42, 'choir');
      const horns = k.stereo();
      hornCall(k, horns, [[9.4, 45], [11.1, 50], [12.4, 54], [13.5, 57]], 17.0, 0.07, -0.25, 2.0, 2.4);
      horn(k, horns, 12.0, 17.2, 38, 0.06, 0.25);
      k.add(horns, 1.6, 0.6, 'horn');
      const great = k.stereo();
      STROKES.forEach((t, i) => greatBell(k, great, t, [0.62, 0.58, 0.64][i], 0.7, [0.05, -0.05, 0.05][i]));
      k.boom(great, CUT, { f0: 70, f1: 40, tau: 0.5, gain: 0.3, noise: 0.12, cut: 500 });
      k.add(great, 0.8, 0.75, 'great bell');
      const harp = k.stereo();
      [50, 54, 57, 62, 66, 69, 74, 78, 81].forEach((m, i) => k.note(harp, CUT + i * 0.045, m, HARP, 0.17 + 0.006 * i, -0.5 + 0.12 * i, 0.9));
      [[CUT, 43], [BRAZIERS, 45], [AURORA, 38]].forEach(([t, m]) => k.note(harp, t, m, HARP, 0.3, 0, 1.6));
      [50, 57, 62, 66, 69, 74].forEach((m, i) => k.note(harp, HOLD + i * 0.14, m, HARP, 0.15, -0.5 + 0.2 * i, 1.4));
      k.add(harp, 1.0, 0.7, 'harp');
      const bells = k.stereo();
      // the lantern wave: the five bells low to high from the summit's lantern down the peak, and the octave on the last
      const WAVE = [SUMMIT, 9.5, 10.4, BRAZIERS, 12.1, WAVE_END];
      [74, 76, 78, 81, 83, 86].forEach((m, i) => {
        k.note(bells, WAVE[i], m, CHIME, 0.17, -0.5 + 0.2 * i);
        k.note(bells, WAVE[i] + 0.18, m + 12, CHIME, 0.05, 0.4 - 0.15 * i, 0.5);
      });
      BELL_NOTES.forEach((m, i) => k.note(bells, HOLD + 0.2 + i * 0.4, m, CHIME, 0.15, 0.5 - 0.25 * i));
      k.note(bells, HOLD + 2.4, 86, CHIME, 0.1, 0, 0.8);
      k.add(bells, 2.0, 1.5, 'bells');
      const bowls = k.stereo();
      k.note(bowls, BRAZIERS, 50, BOWL, 0.16, -0.25);
      k.note(bowls, BRAZIERS, 57, BOWL, 0.09, 0.3, 0.8);
      k.note(bowls, HOLD, 45, BOWL, 0.14, 0.2, 0.6);
      k.add(bowls, 1.4, 0.9, 'bowls');
      const flakes = k.stereo();
      const high = [93, 95, 97, 98, 100, 102];
      for (let i = 0; i < 8; i++) k.note(flakes, AURORA - 1 + k.rnd() * 3.4, high[Math.floor(k.rnd() * high.length)], CHIME, 0.03, k.rnd() * 1.6 - 0.8, 0.5);
      k.add(flakes, 2.4, 2.0, 'aurora');
    },
  },

  // 7. Building the peak. The one rhythmic clip, on a 0.5 s beat (the build's stages land on it): it starts with one
  // plucked figure and adds a layer at each stage: the rock (bass and a rising boom), the snow (choir and flakes),
  // the paths (eighths and soft ticks), a struck note up the pentatonic as each of the eight buildings lands, bowls
  // and a gliding whistle for the lift, ripples for the flags and lanterns, a harp run for the pines, birds for the
  // creatures; at 15 s the mountaineer walks in, the horn and the five-bell call come in (the game's theme), and it
  // opens to D major as night falls and the lights come on.
  '07-building-the-peak': {
    duration: 20, seed: 1327, trim: -1, fadeOut: 0.8,
    score(k) {
      const T = {
        rock: 0.5, snow: 2.5, paths: 4.5, buildings: [6.0, 6.5, 7.1, 7.6, 8.1, 8.6, 9.0, 9.4],
        lift: [10.0, 10.4, 10.8, 11.2, 11.95], props: 12.0, flora: 13.3, life: 14.3, hero: 15.0, home: 18.0,
      };
      const BEAT = 0.5;
      // the harmony by stage: D, then G under the buildings, B minor for the lift, A for the trimmings, D home
      const chordAt = (t) => (t < 8.0 ? [38, 50, 57, 62, 66] : t < 10.0 ? [43, 50, 55, 59, 62] : t < 12.0 ? [47, 54, 59, 62, 66] : t < T.hero ? [45, 52, 57, 61, 64] : t < 16.5 ? [38, 50, 57, 62, 66] : t < 17.25 ? [43, 50, 55, 59, 62] : t < T.home ? [45, 52, 57, 61, 64] : [38, 50, 57, 62, 66]);
      k.add(k.drone({ voices: [[26, 0.4], [38, 0.5], [45, 0.2]], env: (t) => smooth((t - T.rock) / 1.9) * (0.7 + 0.3 * smooth((t - T.hero) / 3)) }), 0.18, 0.08, 'drone');
      k.add(k.air(), 0.12, 0.3, 'air');
      // layer 1, from 0: the plucked figure, root and fifth over the octave, one a beat (eighths from the paths on)
      const pulse = k.stereo();
      for (let t = 0.0; t < T.home - 0.01; t += BEAT / 2) {
        const beat = Math.round(t / (BEAT / 2));
        if (t < T.paths && beat % 2) continue;
        const c = chordAt(t + 0.01);
        const m = [c[2], c[3], c[4], c[3]][Math.floor(beat / (t < T.paths ? 2 : 1)) % 4];
        k.note(pulse, t + 0.02, m, HARP, beat % 2 ? 0.08 : 0.13, beat % 4 < 2 ? -0.35 : 0.35, 0.5);
      }
      k.add(pulse, 1.0, 0.5, 'pulse');
      // layer 2, the rock: a rising boom and a bass note every two beats
      const bass = k.stereo();
      k.glide(bass, T.rock, T.rock + 2.0, (t) => hz(lerp(26, 38, smooth((t - T.rock) / 1.9))), (t) => 0.22 * bump(t, T.rock, T.rock + 1.7, 0.6, 0.3), { harm: SAW, vib: [3, 0.004] });
      k.boom(bass, 2.4, { f0: 70, f1: 40, tau: 0.4, gain: 0.35, noise: 0.15, cut: 500 });
      for (let t = T.rock; t < T.home + 0.01; t += BEAT * 2) k.note(bass, t, chordAt(t + 0.01)[0], HARP, 0.3, 0, 1.2);
      k.add(bass, 1.0, 0.4, 'bass');
      // layer 3, the snow: the choir comes in, the flakes fall
      const pad = k.stereo();
      const segs = [[T.snow, 8.0], [8.0, 10.0], [10.0, 12.0], [12.0, T.hero], [T.hero, 16.5], [16.5, 17.25], [17.25, T.home]];
      segs.forEach(([a, b], i) => k.choir(pad, chordAt(a + 0.01).slice(1), a - 0.15, b - 0.05, i ? 0.4 : 1.2, 0.5, 0.075 + 0.006 * i, { vowel: OO }));
      k.choir(pad, [38, 45, 50, 54, 57, 62, 66, 69], T.home - 0.05, 19.0, 0.4, 0.9, 0.15, { vowel: AH });
      k.add(pad, 0.5, 0.45, 'choir');
      const flakes = k.stereo();
      const high = [93, 95, 97, 98, 100, 102];
      k.note(flakes, T.snow, 86, CHIME, 0.12, 0.3);
      for (let i = 0; i < 12; i++) k.note(flakes, T.snow + k.rnd() * 1.7, high[Math.floor(k.rnd() * high.length)], CHIME, 0.04, k.rnd() * 1.6 - 0.8, 0.5);
      k.add(flakes, 2.0, 1.6, 'flakes');
      // layer 4, the paths: a soft tick on the off-beats
      const ticks = k.stereo();
      for (let t = T.paths + BEAT / 2; t < T.home; t += BEAT) tick(k, ticks, t, 0.1, k.rnd() * 0.6 - 0.3);
      k.add(ticks, 1.0, 0.25, 'ticks');
      // layer 5, the buildings: a struck note up the pentatonic as each lands, a soft thump under it
      const build = k.stereo();
      [62, 64, 66, 69, 71, 74, 76, 78].forEach((m, i) => {
        const t = T.buildings[i];
        k.note(build, t, m, CHIME, 0.27, -0.5 + 0.14 * i);
        k.note(build, t, m - 12, HARP, 0.12, 0.5 - 0.14 * i, 0.8);
        k.boom(build, t, { f0: 90, f1: 55, tau: 0.09, gain: 0.14, noise: 0.15, noiseTau: 0.05, cut: 1200 });
      });
      // layer 6, the lift: bowls for the stations and the pylon, a whistle up the cable, a chime for the cabin
      [[0, 50, 81], [1, 57, 83], [2, 54, 85]].forEach(([i, m, c]) => {
        k.note(build, T.lift[i], m, BOWL, 0.16, i % 2 ? 0.3 : -0.3, 0.6);
        k.note(build, T.lift[i], c, CHIME, 0.16, i % 2 ? -0.3 : 0.3, 0.7);
      });
      k.glide(build, T.lift[3], T.lift[4] + 0.1, (t) => hz(lerp(74, 86, smooth((t - T.lift[3]) / 0.75))), (t) => 0.04 * bump(t, T.lift[3], T.lift[4] - 0.1, 0.2, 0.2), { p: 0.3, vib: [5, 0.004] });
      k.note(build, T.lift[4], 86, CHIME, 0.13, 0.3);
      // layer 7, posts then flags and lanterns: little ripples; layer 8, the pines: a harp run; layer 9, the creatures
      [0, 0.35, 0.7, 1.05].forEach((dt, i) => [0, 0.08].forEach((d2, j) => k.note(build, T.props + dt + d2, [81, 83, 85, 88][i] - 12 * j, CHIME, 0.08, (i % 2 ? 0.5 : -0.5) * (j ? -1 : 1), 0.5)));
      [57, 61, 64, 69, 73, 76].forEach((m, i) => k.note(build, T.flora + i * 0.15, m, HARP, 0.15, -0.5 + 0.2 * i, 0.8));
      k.note(build, T.flora, 81, CHIME, 0.14, -0.3, 0.7);
      [[T.life, 91, 96], [T.life + 0.25, 93, 98]].forEach(([t, a, b], i) => k.glide(build, t, t + 0.15, (u) => hz(a + (b - a) * smooth((u - t) / 0.11)), (u) => 0.1 * bump(u, t, t + 0.09, 0.01, 0.05), { harm: [[1, 1], [2, 0.15]], p: i ? 0.5 : -0.5, vib: [0, 0] }));
      k.add(build, 1.4, 0.9, 'build');
      // the hero walks in: the horn and the theme's five-bell call; the lights come on as night falls
      const horns = k.stereo();
      horn(k, horns, T.hero, 19.6, 38, 0.07, -0.2);
      k.add(horns, 1.6, 0.5, 'horn');
      const bells = k.stereo();
      BELL_NOTES.forEach((m, i) => k.note(bells, T.hero + i * BEAT, m, CHIME, 0.17, -0.5 + 0.25 * i));
      [[T.home, 74, 0.18], [T.home, 81, 0.12], [T.home + 0.5, 78, 0.1], [T.home + 1.0, 83, 0.09], [T.home + 1.5, 86, 0.08]].forEach(([t, m, g], i) => k.note(bells, t, m, CHIME, g, i % 2 ? 0.4 : -0.4));
      k.add(bells, 2.0, 1.5, 'bells');
      const bowls = k.stereo();
      k.note(bowls, T.home, 50, BOWL, 0.14, 0.2, 0.7);
      k.add(bowls, 1.4, 0.9, 'bowl');
    },
  },

  // 8. The HUD. Bright D major for Clear, a soft tick on every click; each weather step darkens the chord (B minor,
  // G, E minor) and the wind comes up, Heavy blizzard (6 s) the biggest: B minor low with a boom and the horn. Dusk
  // and night (9.0, 9.5) settle it on G and an A; the panel closes (11.6) and it resolves to D major on the
  // courtyard's small bell (F#5, BELL_NOTES[2]) at 12.6, with a tail to the end.
  '08-the-hud': {
    duration: 15, seed: 1328, trim: -1, fadeOut: 0.8,
    score(k) {
      const OPEN = 1.0, WEATHER = [2.0, 2.7, 3.7, 6.0], DUSK = 9.0, NIGHT = 9.5, CLOSE = 11.6, RING = 12.6;
      const HEAVY = WEATHER[3];
      // how hard it blows: nothing in Clear, a step up with each weather, down again once the panel is shut
      const storm = (t) => (0.12 * smooth((t - WEATHER[1]) / 0.4) + 0.25 * smooth((t - WEATHER[2]) / 0.5) + 0.6 * smooth((t - HEAVY) / 0.6)) * (1 - 0.75 * smooth((t - CLOSE) / 1.4));
      k.add(k.drone({ voices: [[35, 0.5], [38, 0.3], [47, 0.3]], env: (t) => smooth((t - WEATHER[0]) / 1.0) * (0.4 + 0.6 * smooth((t - HEAVY) / 0.5)) * (1 - 0.6 * smooth((t - CLOSE) / 1.2)) }), 0.22, 0.08, 'drone');
      k.add(k.air(), 0.1, 0.3, 'air');
      const w = k.stereo();
      wind(k, w, WEATHER[1] - 0.3, 14.5, storm, { howl: 0.01 });
      k.add(w, 2.6, 0.35, 'wind');
      const steps = [
        [0.0, [50, 57, 62, 66, 69], OO], [WEATHER[0], [47, 54, 59, 62, 66], OO], [WEATHER[1], [43, 50, 55, 59, 62], OO],
        [WEATHER[2], [40, 47, 52, 55, 59], OO], [HEAVY, [35, 47, 54, 59, 62], AH], [DUSK, [43, 47, 55, 59, 62], OO],
        [NIGHT, [45, 52, 57, 62, 64], OO], [CLOSE, [45, 52, 57, 61, 64], OO], [RING, [38, 50, 57, 62, 66, 69], OO],
      ];
      const pad = k.stereo();
      steps.forEach(([t, n, vowel], i) => {
        const t1 = (steps[i + 1]?.[0] ?? 14.0) - 0.05;
        const g = i === 4 ? 0.2 : i === 8 ? 0.11 : 0.1 + 0.008 * i;
        k.choir(pad, n, Math.max(0, t - 0.05), t1, i ? 0.15 : 0.6, i === 8 ? 1.0 : 0.3, g, { vowel, ...(i >= 3 && i <= 5 ? { trem: [7, 0.2] } : {}) });
      });
      k.add(pad, 0.5, 0.45, 'choir');
      const harp = k.stereo();
      for (let t = 0.05; t < WEATHER[0]; t += 0.25) k.note(harp, t, [62, 66, 69, 74][Math.round((t - 0.05) / 0.25) % 4], HARP, 0.1, Math.round(t * 4) % 2 ? 0.3 : -0.3, 0.6);
      [62, 66, 69, 74, 78].forEach((m, i) => k.note(harp, OPEN + i * 0.05, m, HARP, 0.1, -0.4 + 0.2 * i, 0.8)); // the panel opens
      steps.slice(1).forEach(([t, n]) => k.note(harp, t, n[0], HARP, 0.3, 0, 1.4));
      [50, 57, 62, 66, 69, 74].forEach((m, i) => k.note(harp, RING + 0.15 + i * 0.09, m, HARP, 0.13, -0.5 + 0.2 * i, 1.3));
      k.add(harp, 1.0, 0.6, 'harp');
      const clicks = k.stereo();
      [OPEN, ...WEATHER, DUSK, NIGHT, CLOSE].forEach((t) => tick(k, clicks, t, 0.45, 0.25));
      k.add(clicks, 1.0, 0.15, 'ticks');
      const fx = k.stereo();
      k.boom(fx, WEATHER[2], { f0: 65, f1: 40, tau: 0.35, gain: 0.18, noise: 0.15, cut: 500 });
      k.boom(fx, HEAVY, { f0: 80, f1: 34, tau: 0.8, gain: 0.5, noise: 0.35, noiseTau: 0.3, cut: 600 });
      k.add(fx, 1.0, 0.35, 'booms');
      const horns = k.stereo();
      hornCall(k, horns, [[HEAVY, 35], [HEAVY + 1.4, 42]], DUSK + 0.8, 0.08, -0.2, 0.3, 1.8);
      k.add(horns, 1.6, 0.6, 'horn');
      const bells = k.stereo();
      [[DUSK, 71, 0.1], [NIGHT, 69, 0.1]].forEach(([t, m, g], i) => k.note(bells, t, m, CHIME, g, i ? 0.3 : -0.3, 0.8));
      k.note(bells, RING, BELL_NOTES[2], CHIME, 0.19, 0.1); // the courtyard's bell, F#5
      k.note(bells, RING + 0.6, 81, CHIME, 0.09, -0.3, 0.8);
      k.note(bells, RING + 1.1, 86, CHIME, 0.06, 0.3, 0.7);
      k.add(bells, 2.0, 1.4, 'bells');
      const bowls = k.stereo();
      k.note(bowls, NIGHT, 45, BOWL, 0.1, -0.2, 0.6);
      k.note(bowls, RING, 50, BOWL, 0.12, 0.2, 0.6);
      k.add(bowls, 1.4, 0.9, 'bowls');
    },
  },
};
