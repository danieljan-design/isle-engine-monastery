import * as THREE from 'three';
import { rampLinear } from '../../engine/palette.js';
import { Rng, clamp } from '../../engine/noise.js';
import { SKY_GLSL, shared } from '../homestead/sky-glsl.js';
import { SEA_Y } from './sky-ground.js';
import { mountainSquall, mountainFrontAir } from '../../engine/shaders.js';
import './sky-ramps.js';

// Everything that flies in the mountain air, in one pool and one draw call (after Homestead's sky-precip.js): soft
// snowfall (env's 'snow'), wet sleet-snow (env's 'rain': faster, slanted, greyer, short streaks among the flakes),
// the blizzard (env's 'storm': dense wind-driven streaks and flakes), the heavy blizzard (env's 'whiteout': nearly
// twice the streaks, faster and longer, crowding into its gust fronts, spindrift pouring off every crest),
// spindrift blown off the crests on windy days,
// the plume streaming off the summit, a few flurries under a grey sky and diamond dust glinting in clear sunshine.
// Falling things spawn in the slab of air the camera sees (the count on screen stays the same at every zoom), depth-test
// against the world and settle for a moment where they land; spindrift and the plume start from the plan's crests and
// summit (SkyGround) and are carried by the one wind (sky.wind: stronger with height and in the blizzard).

const VERT = /* glsl */ `
in float aSize;
in vec3 aColor;
in vec3 aShape; // shape id, alpha (stipple), lit (0 = keeps its colour at night, 1 = takes the light)
in float aGlow;
out vec3 vColor;
out float vGlow;
flat out float vShape;
flat out float vSize;
flat out float vAlpha;
flat out float vLit;
void main() {
  vColor = aColor;
  vGlow = aGlow;
  vShape = aShape.x;
  vAlpha = aShape.y;
  vLit = aShape.z;
  vSize = max(1.0, floor(aSize + 0.5));
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
  gl_PointSize = vSize;
}
`;

const FRAG = /* glsl */ `
precision highp float;
precision highp int;
layout(location = 0) out vec4 oColor;
layout(location = 1) out vec4 oNormal;
uniform float uPass;
uniform vec2 uPixOrigin;
uniform float uSlope;
uniform vec2 uDir;
uniform vec3 uTint;
uniform sampler2D uPalette;
uniform float uSeason;
in vec3 vColor;
in float vGlow;
flat in float vShape;
flat in float vSize;
flat in float vAlpha;
flat in float vLit;
${SKY_GLSL}
void main() {
  if (uPass > 0.5) discard;
  float n = vSize;
  vec2 px = floor(gl_PointCoord * n);
  float c = floor(n * 0.5);
  int sh = int(vShape + 0.5);
  if (sh == 1) {
    if (px.x != c) discard; // vertical streak
  } else if (sh == 2) {
    if (px.x != c + floor((px.y - c) * uSlope + 0.5)) discard; // sleet streak leaning with the wind
  } else if (sh == 3) {
    if (px.y != c) discard; // horizontal pair
  } else if (sh == 4) {
    if (px.x != c && px.y != c) discard; // little plus (a glint)
  } else if (sh == 5) {
    // a one-pixel line through the middle along the wind on screen (the blizzard's streaks, spindrift)
    // (about the centre pixel, so an even length is still one pixel thick)
    vec2 d = px - vec2(c);
    if (abs(d.x * uDir.y - d.y * uDir.x) > 0.55) discard;
  }
  ivec2 pix = ivec2(gl_FragCoord.xy) + ivec2(uPixOrigin);
  if (vAlpha < 0.999 && skBayer(pix) >= vAlpha) discard;
  vec3 col = vColor * mix(vec3(1.0), uTint, vLit);
  oColor = vec4(col, vGlow);
  oNormal = vec4(0.5, 0.5, 1.0, 0.0);
}
`;

export const K = { SNOW: 0, SLEET: 1, STREAK: 2, DRIFT: 3, PLUME: 4, REST: 5, GLINT: 6, FLURRY: 7 };
const SH = { square: 0, vstreak: 1, slope: 2, hpair: 3, plus: 4, dir: 5 };
const FLAKE_GLOW = 0.26;
// (look round 3, R3-S2) in the heavy blizzard the streaks and the spindrift carry less of it: where they crowd (a gust
// front's head, a crest) their summed glow crossed the bloom's first ring and drew round pale blotches of checker over
// the cliffs and the sky (the critic's "gust fronts as blotches"); the front's own sheets of streaks are drawn by the
// composite now
const HEAVY_GLOW = 0.42;
const SLEET_LEN = [0.7, 1, 1, 1.3];
const FIELDS = ['x', 'y', 'z', 'vx', 'vy', 'vz', 'age', 'life', 'size', 'shape', 'alpha', 'lit', 'glow', 'r', 'g', 'b', 'ph', 'kind', 'aux'];

export class SnowAir {
  constructor({ scene, G, capacity = 12000, seed = 77 }) {
    this.G = G;
    this.rng = new Rng(seed);
    this.cap = capacity;
    this.n = 0;
    const N = capacity;
    const f = () => new Float32Array(N);
    Object.assign(this, { x: f(), y: f(), z: f(), vx: f(), vy: f(), vz: f(), age: f(), life: f(), size: f(), shape: f(), alpha: f(), lit: f(), glow: f(), r: f(), g: f(), b: f(), ph: f(), kind: new Uint8Array(N), aux: f() });
    this.counts = new Int32Array(8);
    this.want = new Int32Array(8);
    this.acc = new Float32Array(8); // emission carried over between steps (spindrift, the plume)

    const geo = new THREE.BufferGeometry();
    const dyn = (k) => new THREE.BufferAttribute(new Float32Array(N * k), k).setUsage(THREE.DynamicDrawUsage);
    this.aPos = dyn(3);
    this.aSize = dyn(1);
    this.aColor = dyn(3);
    this.aShape = dyn(3);
    this.aGlow = dyn(1);
    geo.setAttribute('position', this.aPos);
    geo.setAttribute('aSize', this.aSize);
    geo.setAttribute('aColor', this.aColor);
    geo.setAttribute('aShape', this.aShape);
    geo.setAttribute('aGlow', this.aGlow);
    geo.setDrawRange(0, 0);
    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { ...shared('uPass', 'uPixOrigin', 'uPalette', 'uSeason'), uSlope: { value: 0 }, uDir: { value: new THREE.Vector2(1, 0) }, uTint: { value: new THREE.Vector3(1, 1, 1) } },
    });
    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.name = 'sky:snow';
    scene.add(this.points);

    const lin = (name, tone) => rampLinear(name, tone, 3);
    this.C = {
      flake: [lin('mon.sky.flake', 0), lin('mon.sky.flake', 1), lin('mon.sky.flake', 2), lin('mon.sky.flake', 3)],
      sleet: [lin('mon.sky.sleet', 0), lin('mon.sky.sleet', 1), lin('mon.sky.sleet', 2), lin('mon.sky.sleet', 3)],
      drift: [lin('mon.sky.drift', 0), lin('mon.sky.drift', 1), lin('mon.sky.drift', 2), lin('mon.sky.drift', 3)],
      glint: [lin('mon.sky.glint', 1), lin('mon.sky.glint', 2), lin('mon.sky.glint', 3)],
    };
    this.slope = 0;
    this.dir = new THREE.Vector2(1, 0);
    this._tmp = { x: 0, y: 0, z: 0, gy: 0 };
  }

  /** emit(kind, x, y, z, vx, vy, vz, life, size, shape, colour, lit, alpha, glow, aux): no objects, no garbage */
  emit(kind, x, y, z, vx, vy, vz, life, size, shape, c, lit = 1, alpha = 1, glow = 0, aux = 0) {
    if (this.n >= this.cap) return -1;
    const i = this.n++;
    this.kind[i] = kind;
    this.x[i] = x; this.y[i] = y; this.z[i] = z;
    this.vx[i] = vx; this.vy[i] = vy; this.vz[i] = vz;
    this.age[i] = 0; this.life[i] = life;
    this.size[i] = size; this.shape[i] = shape; this.alpha[i] = alpha; this.lit[i] = lit; this.glow[i] = glow;
    this.r[i] = c[0]; this.g[i] = c[1]; this.b[i] = c[2];
    this.ph[i] = this.rng.float(0, 6.28);
    this.aux[i] = aux;
    this.counts[kind]++;
    return i;
  }

  /** particle i's colour in a scratch array (no garbage) */
  colOf(i) {
    const c = this._rc || (this._rc = [0, 0, 0]);
    c[0] = this.r[i]; c[1] = this.g[i]; c[2] = this.b[i];
    return c;
  }

  kill(i) {
    this.counts[this.kind[i]]--;
    const j = --this.n;
    if (i === j) return;
    for (const k of FIELDS) this[k][i] = this[k][j];
  }

  clearKind(kind) {
    for (let i = 0; i < this.n; i++) if (this.kind[i] === kind) this.kill(i--);
  }

  /** a random point in the air the camera sees, h metres above the ground (h in [h0, h1]); false when none */
  pick(view, h0, h1, out, top = false, onScreen = false) {
    const { T, right, fg, HW, HH, sinE, cosE } = view;
    const r = this.rng;
    const h = top ? h1 : r.float(h0, h1);
    const sx = r.float(-HW - 2, HW + 2);
    const D0 = (-HH - cosE * h) / sinE - 2, D1 = (onScreen ? HH - cosE * h : HH) / sinE + 2;
    let D = r.float(D0, D1);
    let x = T.x + right.x * sx + fg.x * D, z = T.z + right.z * sx + fg.z * D;
    let gy = this.G.surfaceAt(x, z);
    if (gy < -40) gy = T.y; // over the cloud sea: keep it in the view slab
    // correct for the slope once, so the point stays on screen (the peak climbs 32 m up the screen)
    const sy = sinE * D + cosE * (gy + h - T.y);
    if (sy > HH + 1 || sy < -HH - cosE * h - 1) {
      D -= (cosE * (gy - T.y)) / sinE;
      x = T.x + right.x * sx + fg.x * D;
      z = T.z + right.z * sx + fg.z * D;
      gy = this.G.surfaceAt(x, z);
      if (gy < -40) gy = T.y;
    }
    out.x = x; out.y = gy + h; out.z = z; out.gy = gy;
    return true;
  }

  /** (look round 3, R3-S2) a point in the air the camera sees, h metres above the ground (h in [h0, h1]), at the
   *  screen spot (u, v) in 0..1 (u across, v up), the slope corrected twice so it lands there. The blizzard's streaks
   *  take their spots from a low-discrepancy sequence (R2, nextR2), so the live set covers the screen evenly: drawn
   *  at random, the dense streaks in a gust front gathered by chance into round clumps of pale checker */
  pickAt(view, h0, h1, u, v, out) {
    const { T, right, fg, HW, HH, sinE, cosE } = view;
    const h = this.rng.float(h0, h1);
    const sx = (u * 2 - 1) * (HW + 2);
    const sy = (v * 2 - 1) * (HH + 2);
    let gy = T.y, x = T.x, z = T.z;
    for (let k = 0; k < 2; k++) {
      const D = (sy - cosE * (gy + h - T.y)) / sinE;
      x = T.x + right.x * sx + fg.x * D;
      z = T.z + right.z * sx + fg.z * D;
      gy = this.G.surfaceAt(x, z);
      if (gy < -40) gy = T.y; // over the cloud sea: keep it in the view slab
    }
    out.x = x; out.y = gy + h; out.z = z; out.gy = gy;
    return true;
  }

  /** the next point of the R2 sequence (an even, low-discrepancy spread over the unit square) in r2 { u, v } */
  nextR2() {
    const n = (this.r2n = ((this.r2n || 0) + 1) % 1048576);
    const r = this._r2 || (this._r2 = { u: 0, v: 0 });
    r.u = (0.5 + n * 0.7548776662466927) % 1;
    r.v = (0.5 + n * 0.5698402909980532) % 1;
    return r;
  }

  /** is the island's ground right behind (x, y, z) as the camera sees it (glints never sparkle against the sky) */
  groundBehind(view, x, y, z) {
    const fx = view.fg.x * view.cosE, fz = view.fg.z * view.cosE, fy = -view.sinE;
    for (let s = 0; s < 120; s += 1.2) {
      const px = x + fx * s, py = y + fy * s, pz = z + fz * s;
      const gy = this.G.surfaceAt(px, pz);
      if (gy >= py) return gy > -40;
      if (py < this.G.min - 3) return false;
    }
    return false;
  }

  inScreen(view, x, y, z, m) {
    const { T, right, fg, HW, HH, sinE, cosE } = view;
    const dx = x - T.x, dz = z - T.z;
    const sx = dx * right.x + dz * right.z;
    const sy = sinE * (dx * fg.x + dz * fg.z) + cosE * (y - T.y);
    return Math.abs(sx) < HW + m && Math.abs(sy) < HH + m;
  }

  inView(view, x, y, z, m) {
    const { T, right, fg, HW, HH, sinE, cosE } = view;
    const dx = x - T.x, dz = z - T.z;
    const sx = dx * right.x + dz * right.z;
    const sy = sinE * (dx * fg.x + dz * fg.z) + cosE * (y - T.y);
    return Math.abs(sx) < HW + m && sy < HH + m && sy > -HH - m - 40;
  }

  /** screen velocity (art px per second, x right, y up) of a world velocity */
  screenV(view, vx, vy, vz, out) {
    out.x = (vx * view.right.x + vz * view.right.z) * view.ppu;
    out.y = (view.sinE * (vx * view.fg.x + vz * view.fg.z) + view.cosE * vy) * view.ppu;
    return out;
  }

  /**
   * S = { view, wind (sky.wind: dir, strength(y), gust), time, area, snow, sleet, storm, drift, plume, glint, flurry }
   */
  update(dt, S) {
    const { view, wind } = S;
    const r = this.rng;
    const G = this.G;
    const area = S.area;
    const zoomK = clamp(Math.pow(18 / view.ppu, 0.6), 1, 2.6); // things fall a little faster when far away, so they still read
    const wx = wind.dir.x, wz = wind.dir.z;
    const gust = wind.gust;
    const tmp = this._tmp;
    const want = this.want;
    const H = clamp((2.1 * view.HH) / view.cosE, 14, 140);
    const sMid = wind.strength(G.lo + 0.5 * (G.hi - G.lo));
    // the heavy blizzard (S.heavy, 0..1): its share of the storm blends the blizzard's numbers towards its own
    const hvy = S.heavy || 0;
    const stormy = clamp(S.storm + hvy);
    const hv = stormy > 1e-4 ? hvy / stormy : 0;

    want[K.SNOW] = Math.round((S.snow * 2200 + S.storm * 800 + hvy * 1300 + S.sleet * 500) * area);
    want[K.SLEET] = Math.round(S.sleet * 2200 * area);
    // (the heavy blizzard's extra streaks thin out towards the whole-peak zoom, where each one covers more of the world
    // and the field would read as static)
    want[K.STREAK] = Math.round((S.storm * 3400 + hvy * 6200 * (0.55 + 0.45 * clamp((view.ppu - 5) / 4))) * area);
    want[K.GLINT] = Math.round(S.glint * 46 * area);
    want[K.FLURRY] = Math.round(S.flurry * 45 * area);

    // a jump in the weather (a still being set up) clears what no longer belongs
    const last = this._last || (this._last = { snow: S.snow, sleet: S.sleet, storm: stormy });
    if (last.sleet - S.sleet > 0.35) this.clearKind(K.SLEET);
    if (last.storm - stormy > 0.35) this.clearKind(K.STREAK);
    if (last.snow + last.storm + last.sleet - (S.snow + stormy + S.sleet) > 0.35) this.clearKind(K.SNOW);
    last.snow = S.snow; last.sleet = S.sleet; last.storm = stormy;

    // ---- the blizzard's streaks: one direction on screen for all of them (the wind's, plus their fall) ----
    const sv = this._sv || (this._sv = { x: 0, y: 0 });
    // (the heavy blizzard's streaks fly about half as fast again: the gale)
    const bu = (7 + 6 * gust) * (0.7 + 0.5 * sMid) * (1 + 0.35 * hv);
    const bfall = 2.2 * zoomK;
    this.screenV(view, wx * bu, -bfall, wz * bu, sv);
    const sl = Math.hypot(sv.x, sv.y) || 1;
    // (point-coord space: y runs down)
    this.dir.set(sv.x / sl, -sv.y / sl);
    // (look round 3) their speed on screen (art px a second): the gust fronts' sheets of streaks travel with them
    this.speed = sl;
    // (look round 1) mixed lengths, 1 to 6 px at play zoom (most short, a few long), longer and paler in the squalls;
    // the streaks crowd into the squalls (the composite's fronts) with thin gaps between them, so the field is never
    // an even screen of identical dashes. The heavy blizzard's run longer (up to about 12 px), fewer specks, and crowd
    // into its gust fronts too
    const streakLen = clamp(sl * (0.05 + 0.025 * hv), 3 + 1.5 * hv, 6.5 + 5.5 * hv);
    const spc = S.frontSpacing || 120;
    const glowK = FLAKE_GLOW * (1 - (1 - HEAVY_GLOW) * hv);
    let need = want[K.STREAK] - this.counts[K.STREAK];
    for (let k = 0, tries = 0; k < need && this.n < this.cap && tries < need * 5; tries++) {
      // ((look round 3) their screen spots from the R2 sequence: an even spread, no chance clumps)
      const q2 = this.nextR2();
      this.pickAt(view, 0.2, H * 0.7, q2.u, q2.v, tmp);
      let sq = mountainSquall(tmp.x, tmp.z, wx, wz, S.squall);
      // (the heavy blizzard's streaks crowd into its gust fronts above all, the squalls between them count half, and
      // the gaps behind a front are nearly clear: the storm comes in walls)
      // ((look round 3) the front met in the air on the streak's own view ray, where the composite draws its sheets)
      if (hvy > 0.001) sq += (Math.max(0.5 * sq, mountainFrontAir(tmp.x, tmp.y, tmp.z, view.T.y + 2, view.fg.x * view.cosE, view.fg.z * view.cosE, view.sinE, wx, wz, S.front, spc)) - sq) * hv;
      if (r.next() > 0.1 - 0.06 * hv + (0.9 + 0.06 * hv) * sq) continue;
      k++;
      const j = r.float(0.8, 1.2) * (0.85 + 0.35 * sq);
      const u = r.next();
      // length share: a third are 1 to 2 px specks, most mid, a few full length (longer in a squall)
      const f = (u < 0.3 - 0.15 * hv ? 0.2 : u < 0.62 - 0.12 * hv ? 0.42 : u < 0.86 - 0.1 * hv ? 0.66 : 1.0) * (0.75 + 0.35 * sq);
      const c = this.C.flake[sq > 0.5 ? r.int(2, 3) : r.int(1, 2)];
      this.emit(K.STREAK, tmp.x, tmp.y, tmp.z, wx * bu * j, -bfall * j, wz * bu * j, r.float(0.35, 0.9), Math.max(1, Math.round(streakLen * f)), SH.dir, c, 0.85, 1, glowK, f);
    }

    // ---- snowfall (soft flakes; in the blizzard and the sleet as well) ----
    const sfall = 1.15 * zoomK;
    need = want[K.SNOW] - this.counts[K.SNOW];
    for (let k = 0, tries = 0; k < need && this.n < this.cap && tries < need * 3; tries++) {
      this.pick(view, 0, H * 0.8, tmp, false, true);
      // (in the blizzard the flakes crowd into the squalls with the streaks)
      if (stormy > 0.01 && r.next() > 1 - stormy * (0.7 - 0.7 * mountainSquall(tmp.x, tmp.z, wx, wz, S.squall))) continue;
      k++;
      const near = r.chance(0.28);
      const c = this.C.flake[near ? 3 : r.int(0, 2)];
      // (a glow share just over a quarter keeps a flake's brightness through the composite's tone curve, which would
      // ease it down to the lit snow's own white; too faint for the bloom to ring it)
      this.emit(K.SNOW, tmp.x, tmp.y, tmp.z, 0, -sfall * (near ? 1.35 : r.float(0.7, 1.05)), 0, 60, near ? 2 : 1, SH.square, c, 0.85, 1, FLAKE_GLOW, near ? 1 : 0);
    }

    // ---- sleet: wet snow, falling faster and slanted, short grey streaks among the flakes ----
    const qfall = 4.4 * zoomK;
    const qu = (0.6 + 3.2 * sMid) * 0.9;
    this.screenV(view, wx * qu, -qfall, wz * qu, sv);
    this.slope = clamp(sv.x / Math.max(1e-3, -sv.y), -0.85, 0.85);
    // (look round 1, S3) longer slanted streaks (about 5 px at play zoom, mixed 0.7 to 1.3 of that), half of them dark
    // so they read on the lit snow, the light half on the rock and in the shade
    const qLen = clamp(qfall * view.cosE * view.ppu * 0.1, 4, 9);
    need = want[K.SLEET] - this.counts[K.SLEET];
    for (let k = 0; k < need && this.n < this.cap; k++) {
      this.pick(view, 0, H * 0.8, tmp, false, true);
      const light = r.chance(0.5);
      const c = light ? this.C.sleet[r.int(2, 3)] : this.C.sleet[r.chance(0.65) ? 0 : 1];
      const streak = r.chance(0.75);
      const j = r.float(0.85, 1.15);
      const f = r.pick(SLEET_LEN);
      this.emit(K.SLEET, tmp.x, tmp.y, tmp.z, wx * qu * j, -qfall * j * (streak ? 1 : 0.62), wz * qu * j, 40, streak ? Math.round(qLen * f) : r.chance(0.3) ? 2 : 1, streak ? SH.slope : SH.square, c, 0.9, 1, light ? FLAKE_GLOW : 0, f);
    }

    // ---- flurries under a grey sky ----
    need = want[K.FLURRY] - this.counts[K.FLURRY];
    for (let k = 0; k < need && this.n < this.cap; k++) {
      this.pick(view, 0, H * 0.6, tmp);
      this.emit(K.FLURRY, tmp.x, tmp.y, tmp.z, 0, -0.6 * zoomK, 0, r.float(8, 16), 1, SH.square, this.C.flake[2], 0.8, 0);
    }

    // ---- diamond dust: ice in the air glinting in the sun (only where the ground is behind it) ----
    need = want[K.GLINT] - this.counts[K.GLINT];
    for (let k = 0; k < need && this.n < this.cap; k++) {
      this.pick(view, 0.4, 6, tmp, false, true);
      if (!this.groundBehind(view, tmp.x, tmp.y, tmp.z)) continue;
      this.emit(K.GLINT, tmp.x, tmp.y, tmp.z, 0, -0.08, 0, r.float(4, 9), 1, SH.square, this.C.glint[0], 0.3, 0, 0, r.next());
    }

    // ---- spindrift: snow blown off the crests on screen ----
    const crests = G.crests;
    if (S.drift > 0.01 && crests.length) {
      // (the heavy blizzard: spindrift pours off every crest, three times as much, faster and spread wider along the
      // crest, most of it as short streaks along the wind, so it streams instead of piling into pale blots)
      this.acc[K.DRIFT] += S.drift * 520 * (1 + 2.0 * hvy) * clamp(area, 0.5, 2) * dt;
      let tries = 0;
      while (this.acc[K.DRIFT] >= 1 && this.n < this.cap && tries++ < 60 + 140 * hvy) {
        const p = crests[r.int(0, crests.length - 1)];
        if (!this.inScreen(view, p.x, p.y, p.z, 2)) continue;
        this.acc[K.DRIFT] -= 1;
        const s = wind.strength(p.y);
        // (low crests in a light wind give little: it lifts off the high ones first)
        if (r.next() > clamp((s - 0.2) * 2.0)) continue;
        const u = (2 + 7 * s) * r.float(0.45, 1.0) * (1 + 0.4 * hvy);
        const c = this.C.drift[r.int(1, 3)];
        const big = view.ppu < 8 ? r.chance(0.3) : r.chance(0.12);
        const streak = hvy > 0.3 && view.ppu > 7 && r.chance(0.75 * hvy);
        const jx = 1 + 1.5 * hvy;
        this.emit(K.DRIFT, p.x + r.float(-jx, jx), p.y + r.float(0.05, 0.35), p.z + r.float(-jx, jx), wx * u, r.float(0.4, 1.5) * (0.6 + s) * (1 - 0.35 * hvy), wz * u, r.float(0.6, 1.7) * (1 + 0.3 * hvy), streak ? r.int(2, 4) : big ? 2 : 1, streak ? SH.dir : SH.square, c, 0.9, 1, FLAKE_GLOW * (1 - (1 - HEAVY_GLOW) * hvy));
      }
      this.acc[K.DRIFT] = Math.min(this.acc[K.DRIFT], 3 + 9 * hvy);
    }

    // ---- the summit's plume: a banner of snow streaming off the top downwind ----
    const tops = G.summit;
    if (S.plume > 0.01 && tops.length) {
      this.acc[K.PLUME] += S.plume * 480 * dt;
      const sTop = wind.strength(G.hi);
      while (this.acc[K.PLUME] >= 1 && this.n < this.cap) {
        this.acc[K.PLUME] -= 1;
        const p = tops[r.int(0, tops.length - 1)];
        const u = (3 + 8 * sTop) * r.float(0.65, 1.1);
        const cj = r.float(-0.7, 0.7);
        const c = this.C.drift[r.int(0, 3)];
        const big = view.ppu < 7 ? r.chance(0.7) : r.chance(0.4);
        // (a share are short streaks along the wind: the plume reads as streaming, not as a cloud of dots)
        const streak = view.ppu > 7 && r.chance(0.3);
        this.emit(K.PLUME, p.x + r.float(-1.5, 1.5), p.y + r.float(0.3, 1.4), p.z + r.float(-1.5, 1.5), wx * u - wz * cj, r.float(0.3, 1.1), wz * u + wx * cj, r.float(2.6, 5.5), streak ? 3 : big ? 2 : 1, streak ? SH.dir : SH.square, c, 0.9, 1, FLAKE_GLOW);
      }
    }

    // ---- integrate ----
    const time = S.time;
    const gw = 0.75 + 0.25 * Math.sin(time * 0.7) * Math.sin(time * 0.31 + 1.3);
    for (let i = 0; i < this.n; i++) {
      const kd = this.kind[i];
      this.age[i] += dt;
      const a = this.age[i];
      if (a > this.life[i]) { this.kill(i--); continue; }
      // more than wanted (the weather changed, the camera pulled back): thin out gently
      if (kd <= K.STREAK && this.counts[kd] > want[kd] + 2 && r.next() < dt * 1.5) { this.kill(i--); continue; }
      let x = this.x[i], y = this.y[i], z = this.z[i];
      if (kd === K.SNOW || kd === K.FLURRY) {
        const ph = this.ph[i];
        const s = wind.strength(y);
        const u = (0.6 + 3.2 * s) * 0.7 * gw * (1 + 1.6 * S.storm + 2.4 * hvy);
        x += (wx * u + Math.sin(a * 1.3 + ph) * 0.45) * dt;
        z += (wz * u + Math.cos(a * 1.1 + ph * 1.7) * 0.45) * dt;
        y += this.vy[i] * dt;
        if (kd === K.FLURRY) this.alpha[i] = Math.min(1, a / 1.2, (this.life[i] - a) / 1.5);
        const gy = G.surfaceAt(x, z);
        if (y <= gy + 0.02) {
          if (gy > -40 && !G.water(x, z) && this.n < this.cap) this.emit(K.REST, x, gy + 0.03, z, 0, 0, 0, r.float(0.8, 1.8), 1, SH.square, this.colOf(i), this.lit[i]);
          this.kill(i--);
          continue;
        }
        if (kd === K.SNOW ? !this.inView(view, x, y, z, 8) : !this.inScreen(view, x, y, z, 3)) { this.kill(i--); continue; }
      } else if (kd === K.SLEET) {
        x += this.vx[i] * dt; y += this.vy[i] * dt; z += this.vz[i] * dt;
        const gy = G.surfaceAt(x, z);
        if (y <= gy + 0.02) {
          if (gy > -40 && !G.water(x, z) && this.n < this.cap && r.chance(0.5)) this.emit(K.REST, x, gy + 0.03, z, 0, 0, 0, r.float(0.3, 0.7), 1, SH.square, this.colOf(i), this.lit[i]);
          // back to the top of the slab
          if (this.counts[K.SLEET] > want[K.SLEET]) { this.kill(i--); continue; }
          this.pick(view, 0, H * 0.8, tmp, true);
          x = tmp.x; y = tmp.y; z = tmp.z;
          this.age[i] = 0;
        } else if (!this.inView(view, x, y, z, 6)) {
          this.pick(view, 0, H * 0.8, tmp);
          x = tmp.x; y = tmp.y; z = tmp.z;
          this.age[i] = 0;
        }
        if (this.shape[i] === SH.slope) this.size[i] = Math.round(qLen * (this.aux[i] || 1));
      } else if (kd === K.STREAK) {
        x += this.vx[i] * dt; y += this.vy[i] * dt; z += this.vz[i] * dt;
        // in and out as a short dither dissolve, so they never pop
        this.alpha[i] = Math.min(1, a / 0.1, (this.life[i] - a) / 0.14);
        this.size[i] = Math.max(1, Math.round(streakLen * this.aux[i]));
        if (y <= G.surfaceAt(x, z)) { this.kill(i--); continue; }
      } else if (kd === K.DRIFT) {
        // skims off the crest, rises a little, falls back onto the snow downwind
        this.vy[i] -= 2.2 * dt;
        x += this.vx[i] * dt; y += this.vy[i] * dt; z += this.vz[i] * dt;
        this.alpha[i] = Math.min(1, (this.life[i] - a) / 0.5);
        if (y < G.surfaceAt(x, z) - 0.15) { this.kill(i--); continue; }
      } else if (kd === K.PLUME) {
        // carried downwind, curling and spreading, thinning out as it goes
        const ph = this.ph[i];
        this.vy[i] += (Math.sin(a * 1.7 + ph) * 0.7 - 0.22) * dt;
        const swirl = Math.sin(a * 2.3 + ph * 1.9) * 0.9;
        x += (this.vx[i] - wz * swirl) * dt;
        y += this.vy[i] * dt;
        z += (this.vz[i] + wx * swirl) * dt;
        this.alpha[i] = clamp(1.05 - a / this.life[i]) * Math.min(1, a / 0.25);
        if (y < G.surfaceAt(x, z) - 0.3) { this.kill(i--); continue; }
      } else if (kd === K.GLINT) {
        const ph = this.ph[i];
        x += (wx * 0.3 + Math.sin(a * 0.7 + ph) * 0.2) * dt;
        z += (wz * 0.3 + Math.cos(a * 0.6 + ph * 2.1) * 0.2) * dt;
        y += this.vy[i] * dt;
        // a glint: most of the time a faint speck, now and then a bright plus as it turns to the sun
        const tw = Math.sin(a * 3.1 + ph * 5.0);
        const on = tw > 0.96 && this.aux[i] > 0.35;
        this.shape[i] = on ? SH.plus : SH.square;
        this.size[i] = on ? 3 : 1;
        const fade = Math.min(1, a / 1.2, (this.life[i] - a) / 1.2);
        this.alpha[i] = on ? fade : fade * 0.45;
        const c = this.C.glint[on ? 2 : 0];
        this.r[i] = c[0]; this.g[i] = c[1]; this.b[i] = c[2];
        this.glow[i] = 0;
        if (!this.inScreen(view, x, y, z, 3)) { this.kill(i--); continue; }
      } else if (kd === K.REST) {
        this.alpha[i] = Math.min(1, (this.life[i] - a) / 0.8);
      }
      this.x[i] = x; this.y[i] = y; this.z[i] = z;
    }
    this.flush();
  }

  flush() {
    const n = this.n;
    const P = this.aPos.array, Sz = this.aSize.array, C = this.aColor.array, Sh = this.aShape.array, Gl = this.aGlow.array;
    for (let i = 0; i < n; i++) {
      P[i * 3] = this.x[i]; P[i * 3 + 1] = this.y[i]; P[i * 3 + 2] = this.z[i];
      Sz[i] = this.size[i];
      C[i * 3] = this.r[i]; C[i * 3 + 1] = this.g[i]; C[i * 3 + 2] = this.b[i];
      Sh[i * 3] = this.shape[i]; Sh[i * 3 + 1] = this.alpha[i]; Sh[i * 3 + 2] = this.lit[i];
      Gl[i] = this.glow[i];
    }
    for (const a of [this.aPos, this.aSize, this.aColor, this.aShape, this.aGlow]) {
      a.needsUpdate = true;
      a.clearUpdateRanges();
      a.addUpdateRange(0, Math.max(1, n * a.itemSize));
    }
    this.points.geometry.setDrawRange(0, n);
    this.material.uniforms.uSlope.value = this.slope;
    this.material.uniforms.uDir.value.copy(this.dir);
  }
}
