// The Crypt's instruments: everything the promo scores are played on (tools/audio/crypt-scores.mjs). All of it is
// synthesised here from a fixed seed, so the music is ours and the same every run: no samples, no library.
// A score asks for a session, plays instruments into stereo buffers, adds each to the mix with a dry level and a
// send to the vault (the reverb), and renders a 24-bit WAV.
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export const SR = 48000;
const TAU = Math.PI * 2;

export const hz = (m) => 440 * 2 ** ((m - 69) / 12);
export const smooth = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
// 0 before t0, up over atk, held, down over rel after t1
export const bump = (t, t0, t1, atk, rel) => smooth((t - t0) / atk) * (1 - smooth((t - t1) / rel));
const pan = (p) => [Math.cos((p + 1) * Math.PI / 4), Math.sin((p + 1) * Math.PI / 4)]; // p -1..1, equal power

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Struck things are lists of partials: [ratio, level, seconds to fall to 1/e].
export const CHIME = [[1, 1, 1.5], [2, 0.16, 0.8], [2.756, 0.3, 0.45], [5.404, 0.1, 0.16]];
export const BELL = [[0.5, 0.55, 5.5], [1, 1, 3.8], [1.2, 0.62, 3.0], [1.5, 0.24, 2.2], [2, 0.7, 2.0], [2.5, 0.2, 1.3], [2.667, 0.14, 1.2], [3, 0.24, 1.0], [4, 0.14, 0.7], [5.33, 0.07, 0.5], [6.67, 0.04, 0.35]];
export const HARP = [[1, 1, 1.3], [2, 0.5, 0.85], [3, 0.28, 0.55], [4, 0.15, 0.4], [5, 0.08, 0.3], [6, 0.045, 0.22], [7, 0.025, 0.16]];
export const SAW = [[1, 1], [2, 0.5], [3, 0.33], [4, 0.25], [5, 0.2], [6, 0.16]];

// Two vowels for the choir: an open "ah" and a closed, softer "oo".
export const AH = (x) => 0.22 + Math.exp(-(((x - 620) / 260) ** 2)) + 0.5 * Math.exp(-(((x - 1080) / 320) ** 2)) + 0.1 * Math.exp(-(((x - 2700) / 500) ** 2));
export const OO = (x) => 0.1 + Math.exp(-(((x - 380) / 190) ** 2)) + 0.3 * Math.exp(-(((x - 860) / 260) ** 2));

export function session({ duration, seed }) {
  const N = Math.round(SR * duration);
  const rnd = mulberry32(seed);
  const stereo = () => [new Float64Array(N), new Float64Array(N)];
  const parts = []; // [buffers, dry gain, send to the vault, name]

  // The drone: a few slightly detuned low voices, each a soft saw (harmonics tapered above about 220 Hz so a phone
  // speaker still carries it), breathing slowly and a little differently in each ear. env(t) is its loudness.
  function drone({ voices = [[26, 0.55], [38, 0.5], [45, 0.16]], env = (t) => smooth(t / 0.35) } = {}) {
    const [l, r] = stereo();
    for (const [m, g] of voices) {
      for (const det of [-0.0019, 0.0004, 0.0023]) {
        const f = hz(m) * (1 + det);
        const p = (rnd() * 2 - 1) * 0.6;
        const [gl, gr] = pan(p);
        const lfoF = 0.07 + rnd() * 0.08, lfoP = rnd() * TAU;
        const hs = [];
        for (let h = 1; h * f < 520; h++) hs.push([h, (1 / h) / (1 + (h * f / 220) ** 2), rnd() * TAU]);
        for (let i = 0; i < N; i++) {
          const t = i / SR;
          let s = 0;
          for (const [h, a, ph] of hs) s += a * Math.sin(TAU * h * f * t + ph);
          const breathe = 0.78 + 0.22 * Math.sin(TAU * lfoF * t + lfoP);
          s *= g * breathe * env(t);
          l[i] += s * gl; r[i] += s * gr;
        }
      }
    }
    return [l, r];
  }

  // The choir: each note is two voices (one leaning to each ear), built from harmonics weighted by a vowel, with a
  // slow vibrato. No filters, so nothing rings or aliases. o.vowel picks the vowel, o.trem = [Hz, depth] shivers it.
  function choir(buf, notes, t0, t1, attack, release, gain, o = {}) {
    const [l, r] = buf;
    const vowel = o.vowel ?? AH;
    const i0 = Math.max(0, Math.floor(t0 * SR)), i1 = Math.min(N, Math.ceil((t1 + release) * SR));
    for (const m of notes) {
      for (const side of [-1, 1]) {
        const f = hz(m) * (1 + (rnd() * 2 - 1) * 0.0022);
        const [gl, gr] = pan(side * (0.35 + rnd() * 0.4));
        const vibF = 4.4 + rnd() * 1.1, vibP = rnd() * TAU, vibD = 0.0024;
        const hs = [];
        for (let h = 1; h * f < 3400; h++) hs.push([h, vowel(h * f) / h ** 0.95, rnd() * TAU]);
        const norm = 1 / Math.sqrt(hs.reduce((a, x) => a + x[1] * x[1], 0));
        let ph = rnd() * TAU;
        for (let i = i0; i < i1; i++) {
          const t = i / SR;
          const vibIn = smooth((t - t0) / 0.8); // the vibrato comes in after the note does
          ph += TAU * f * (1 + vibD * vibIn * Math.sin(TAU * vibF * t + vibP)) / SR;
          let s = 0;
          for (const [h, a, p0] of hs) s += a * Math.sin(h * ph + p0);
          let env = smooth((t - t0) / attack) * (1 - smooth((t - t1) / release));
          if (o.trem) env *= 1 - o.trem[1] * (0.5 + 0.5 * Math.sin(TAU * o.trem[0] * t));
          s *= gain * norm * env;
          l[i] += s * gl; r[i] += s * gr;
        }
      }
    }
  }

  // A struck note: each partial doubled a hair apart so it beats. ring scales how long it sounds.
  function struck(buf, t0, f0, partials, gain, p, beat = 0.35, ring = 1) {
    const [l, r] = buf;
    const [gl, gr] = pan(p);
    const i0 = Math.floor(t0 * SR);
    if (i0 >= N) return;
    for (const [ratio, level, tau0] of partials) {
      const f = f0 * ratio;
      if (f > 12000) continue;
      const tau = tau0 * ring;
      const fb = f + beat * (0.5 + rnd());
      const pa = rnd() * TAU, pb = rnd() * TAU;
      const len = Math.min(N - i0, Math.ceil(tau * 7 * SR));
      for (let k = 0; k < len; k++) {
        const t = k / SR;
        const env = Math.min(1, t / 0.003) * Math.exp(-t / tau);
        const s = gain * level * env * (0.6 * Math.sin(TAU * f * t + pa) + 0.4 * Math.sin(TAU * fb * t + pb));
        l[i0 + k] += s * gl; r[i0 + k] += s * gr;
      }
    }
  }
  const note = (buf, t, m, set, gain, p = 0, ring = 1) => struck(buf, t, hz(m), set, gain, p, 0.35, ring);

  // A tone whose pitch moves: fAt(t) in Hz, gAt(t) its loudness (0 outside the note), harm its colour.
  function glide(buf, t0, t1, fAt, gAt, { harm = [[1, 1], [2, 0.2]], p = 0, vib = [5.2, 0.004] } = {}) {
    const [l, r] = buf;
    const [gl, gr] = pan(p);
    let ph = rnd() * TAU;
    const vp = rnd() * TAU;
    for (let i = Math.max(0, Math.floor(t0 * SR)); i < Math.min(N, Math.ceil(t1 * SR)); i++) {
      const t = i / SR;
      ph += TAU * fAt(t) * (1 + vib[1] * Math.sin(TAU * vib[0] * t + vp)) / SR;
      let s = 0;
      for (const [h, a] of harm) s += a * Math.sin(h * ph);
      s *= gAt(t);
      l[i] += s * gl; r[i] += s * gr;
    }
  }

  // A low thump: a sine that drops in pitch as it dies, with an optional dull burst of noise on top.
  function boom(buf, t0, { f0 = 85, f1 = 40, drop = 0.07, tau = 0.5, gain = 0.5, noise = 0.25, noiseTau = 0.15, cut = 700 } = {}) {
    const [l, r] = buf;
    const i0 = Math.floor(t0 * SR);
    const a = 1 - Math.exp(-TAU * cut / SR);
    let ph = 0, lp = 0, lp2 = 0;
    const len = Math.min(N - i0, Math.ceil(Math.max(tau, noiseTau) * 7 * SR));
    for (let k = 0; k < len; k++) {
      const t = k / SR;
      ph += TAU * (f1 + (f0 - f1) * Math.exp(-t / drop)) / SR;
      lp += a * ((rnd() * 2 - 1) - lp); lp2 += a * (lp - lp2);
      const s = gain * Math.min(1, t / 0.004) * (Math.sin(ph) * Math.exp(-t / tau) + noise * 3 * lp2 * Math.exp(-t / noiseTau));
      l[i0 + k] += s; r[i0 + k] += s;
    }
  }

  // A breath of band-limited noise: dust, wings, steam.
  function swish(buf, t0, { dur = 0.6, atk = 0.05, lo = 1500, hi = 6000, gain = 0.1, p = 0 } = {}) {
    const [l, r] = buf;
    const [gl, gr] = pan(p);
    const i0 = Math.floor(t0 * SR);
    const a1 = 1 - Math.exp(-TAU * hi / SR), a2 = 1 - Math.exp(-TAU * lo / SR);
    let lp1 = 0, lp2 = 0;
    const len = Math.min(N - i0, Math.ceil(dur * 3 * SR));
    for (let k = 0; k < len; k++) {
      const t = k / SR;
      lp1 += a1 * ((rnd() * 2 - 1) - lp1); lp2 += a2 * (lp1 - lp2);
      const s = gain * (lp1 - lp2) * smooth(t / atk) * Math.exp(-t / (dur / 2.5));
      l[i0 + k] += s * gl; r[i0 + k] += s * gr;
    }
  }

  // The air of the vault: a little band-limited noise, moving slowly.
  function air() {
    const [l, r] = stereo();
    for (const ch of [l, r]) {
      let lp1 = 0, lp2 = 0;
      const a1 = 1 - Math.exp(-TAU * 800 / SR), a2 = 1 - Math.exp(-TAU * 180 / SR);
      const lfoF = 0.09 + rnd() * 0.07, lfoP = rnd() * TAU;
      for (let i = 0; i < N; i++) {
        const t = i / SR;
        const n = rnd() * 2 - 1;
        lp1 += a1 * (n - lp1); lp2 += a2 * (lp1 - lp2);
        ch[i] = (lp1 - lp2) * (0.6 + 0.4 * Math.sin(TAU * lfoF * t + lfoP)) * smooth(t / 0.5);
      }
    }
    return [l, r];
  }

  // The vault: a small feedback delay network, about four seconds of tail, darker as it dies.
  function vault(inL, inR, rt60) {
    const lens = [2473, 2767, 3217, 3557, 3907, 4127, 4651, 5081];
    const K = lens.length;
    const lines = lens.map((n) => new Float64Array(n));
    const idx = new Int32Array(K);
    const fb = lens.map((n) => 10 ** (-3 * n / (SR * rt60)));
    const damp = new Float64Array(K);
    const d = 0.32;
    const pre = Math.round(0.028 * SR);
    // two allpasses on the way in, so a struck note smears instead of pinging
    const ap = [[241, 0.6], [83, 0.6]].map(([n, g]) => ({ bl: new Float64Array(n), br: new Float64Array(n), i: 0, n, g }));
    const outL = new Float64Array(N), outR = new Float64Array(N);
    const x = new Float64Array(K);
    let hpL = 0, hpR = 0;
    const hpA = 1 - Math.exp(-TAU * 130 / SR);
    for (let i = 0; i < N; i++) {
      let a = i >= pre ? inL[i - pre] : 0, b = i >= pre ? inR[i - pre] : 0;
      for (const q of ap) {
        const dl = q.bl[q.i], dr = q.br[q.i];
        const yl = dl - q.g * a, yr = dr - q.g * b;
        q.bl[q.i] = a + q.g * yl; q.br[q.i] = b + q.g * yr;
        q.i = (q.i + 1) % q.n;
        a = yl; b = yr;
      }
      let sum = 0;
      for (let k = 0; k < K; k++) {
        const v = lines[k][idx[k]];
        damp[k] += (1 - d) * (v - damp[k]);
        x[k] = damp[k] * fb[k];
        sum += x[k];
      }
      const h = (2 / K) * sum;
      let wl = 0, wr = 0;
      for (let k = 0; k < K; k++) {
        lines[k][idx[k]] = x[k] - h + (k % 2 ? b : a);
        idx[k] = (idx[k] + 1) % lens[k];
        if (k % 2) wr += x[k] * (k % 4 === 1 ? 1 : -1); else wl += x[k] * (k % 4 === 0 ? 1 : -1);
      }
      hpL += hpA * (wl - hpL); hpR += hpA * (wr - hpR);
      outL[i] = wl - hpL; outR[i] = wr - hpR;
    }
    return [outL, outR];
  }

  // Mix, send through the vault, fade the ends, a soft ceiling, then up to -1.5 dB (less `trim` dB for quiet cues).
  function render(outPath, { wet = 0.5, rt60 = 4.2, fadeOut = 0.8, trim = 0, stems = false } = {}) {
    const db = (x) => (20 * Math.log10(Math.max(x, 1e-9))).toFixed(1);
    const mixL = new Float64Array(N), mixR = new Float64Array(N), sendL = new Float64Array(N), sendR = new Float64Array(N);
    for (const [[l, r], dry, send, name] of parts) {
      let e = 0;
      for (let i = 0; i < N; i++) {
        mixL[i] += l[i] * dry; mixR[i] += r[i] * dry;
        sendL[i] += l[i] * send; sendR[i] += r[i] * send;
        e += (l[i] * dry) ** 2;
      }
      if (stems) console.log(`    ${String(name).padEnd(12)} rms ${db(Math.sqrt(e / N))} (dry, before the master)`);
    }
    const [wetL, wetR] = vault(sendL, sendR, rt60);
    let peak = 0;
    for (let i = 0; i < N; i++) {
      const t = i / SR;
      const fade = smooth(t / 0.03) * (1 - smooth((t - (duration - fadeOut)) / fadeOut));
      mixL[i] = (mixL[i] + wetL[i] * wet) * fade; mixR[i] = (mixR[i] + wetR[i] * wet) * fade;
      peak = Math.max(peak, Math.abs(mixL[i]), Math.abs(mixR[i]));
    }
    const drive = 1.25 / peak;
    let peak2 = 0;
    for (let i = 0; i < N; i++) {
      mixL[i] = Math.tanh(mixL[i] * drive); mixR[i] = Math.tanh(mixR[i] * drive);
      peak2 = Math.max(peak2, Math.abs(mixL[i]), Math.abs(mixR[i]));
    }
    const TOP = 10 ** ((-1.5 + trim) / 20) / peak2;
    for (let i = 0; i < N; i++) { mixL[i] *= TOP; mixR[i] *= TOP; }

    const data = Buffer.alloc(N * 6);
    for (let i = 0; i < N; i++) {
      data.writeIntLE(Math.round(Math.max(-1, Math.min(1, mixL[i])) * 8388607), i * 6, 3);
      data.writeIntLE(Math.round(Math.max(-1, Math.min(1, mixR[i])) * 8388607), i * 6 + 3, 3);
    }
    const head = Buffer.alloc(44);
    head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16);
    head.writeUInt16LE(1, 20); head.writeUInt16LE(2, 22); head.writeUInt32LE(SR, 24); head.writeUInt32LE(SR * 6, 28);
    head.writeUInt16LE(6, 32); head.writeUInt16LE(24, 34); head.write('data', 36); head.writeUInt32LE(data.length, 40);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, Buffer.concat([head, data]));

    const perSecond = [];
    let total = 0;
    for (let s = 0; s < Math.ceil(duration); s++) {
      let e = 0, n = 0;
      for (let i = s * SR; i < Math.min(N, (s + 1) * SR); i++, n++) e += (mixL[i] ** 2 + mixR[i] ** 2) / 2;
      total += e;
      perSecond.push(db(Math.sqrt(e / n)));
    }
    return { rms: db(Math.sqrt(total / N)), perSecond };
  }

  const add = (buf, dry, send, name = '') => { parts.push([buf, dry, send, name]); return buf; };
  return { N, duration, rnd, stereo, add, drone, choir, struck, note, glide, boom, swish, air, render };
}
