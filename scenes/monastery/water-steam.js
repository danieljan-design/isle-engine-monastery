import * as THREE from 'three';
import { Particles } from '../../engine/particles.js';
import { U } from '../../engine/material.js';
import { Rng, smoothstep } from '../../engine/noise.js';

// Steam off the hot springs, the stream and its spill: soft pixel puffs that lift off the water, swell, drift with
// the wind and thin out. More of it in the cold, at night and in falling snow; the blizzard shreds it sideways.
//
// Built like Homestead's chimney smoke (scenes/homestead/buildings-fx.js, copied and changed here): the engine's
// Particles for the simulation and buffers, with their own point shader (GLSL3, two outputs, no shadow pass, a
// world-locked Bayer dither). Each puff is drawn in two tones (the side towards the key light in the light tone, the
// rest in the shade tone; older puffs turn to the shade tone), tinted by the water under it as it leaves (the springs'
// turquoise, by night their faint glow), then fades out through a 75, 50 and 25 % dither instead of popping off.
// Per puff the colour attribute carries (tone 0..1, coverage 0..1, water tint 0..1). Sizes are metres.

// sRGB by light: day, low sun, night (overcast greys and darkens them per frame). Steam is paler and cooler than smoke.
// (look round 1) Three tones a puff: a lit crescent on the side towards the key light a hair over the lit snow, a
// cool grey-blue body and a clearly shaded blue-grey side (lower right), so a plume reads as a lit ball in front of
// the white snow by day as well as over the water
const PAL = {
  day: { light: [0.88, 0.9, 0.92], body: [0.73, 0.78, 0.85], shade: [0.53, 0.59, 0.7], tint: [0.62, 0.75, 0.77] },
  gold: { light: [0.92, 0.86, 0.82], body: [0.77, 0.74, 0.76], shade: [0.56, 0.55, 0.65], tint: [0.7, 0.75, 0.74] },
  night: { light: [0.37, 0.44, 0.47], body: [0.33, 0.4, 0.44], shade: [0.27, 0.33, 0.38], tint: [0.3, 0.49, 0.49] },
};
const CAP = [0.87, 0.89, 0.92]; // #dfe5ea: a hair over the snow's top tone (#d8dde5), never white

const VERT = /* glsl */ `
in float aSize;
in vec3 aColor;
out vec3 vData;
out float vN;
uniform float uScale;
uniform float uMaxPx;
void main() {
  vData = aColor;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
  // (look round 2) a puff's size on screen is capped in art pixels as the view zooms out (Steam.update sets uMaxPx)
  vN = clamp(floor(aSize * uScale + 0.5), 1.0, uMaxPx);
  gl_PointSize = vN;
}
`;

const FRAG = /* glsl */ `
precision highp float;
layout(location = 0) out vec4 oColor;
layout(location = 1) out vec4 oNormal;
in vec3 vData;
in float vN;
uniform vec3 uLight;
uniform vec3 uBody;
uniform vec3 uShade;
uniform vec3 uTint;
uniform vec2 uPixOrigin;
uniform float uPass;
uniform float uFar;
float bayer4(ivec2 p) {
  int i = (p.y & 3) * 4 + (p.x & 3);
  int m[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
  return (float(m[i]) + 0.5) / 16.0;
}
void main() {
  if (uPass > 0.5) discard;
  float n = vN;
  vec2 px = floor(gl_PointCoord * n);
  // the puff's own seed rides in the tone channel's fraction (tone + seed * 0.49)
  float tf = floor(vData.x + 0.001);
  float seed = (vData.x - tf) / 0.49;
  // soft lumpy puffs from 4 px up: a squashed round body (wider than tall) with its rim bitten into by a seeded
  // noise, so no two puffs are the same disc
  vec2 q = (px + 0.5) / n - 0.5;
  q.y *= 1.25;
  float a = atan(q.y, q.x);
  float lump = 0.36 + 0.14 * sin(a * 3.0 + seed * 31.0) + 0.07 * sin(a * 5.0 + seed * 17.0);
  float rr = length(q);
  if (n > 3.5 && rr > lump) discard;
  // (look round 2) a 3 px puff is a plus, not a square: zoomed out, overlapping square puffs printed a hard-edged
  // checker block over the pools
  if (n > 2.5 && n < 3.5 && abs(px.x - 1.0) > 0.5 && abs(px.y - 1.0) > 0.5) discard;
  ivec2 pix = ivec2(gl_FragCoord.xy) + ivec2(uPixOrigin);
  // (look round 2) zoomed out each puff's dither is offset by its own seed, so the few puffs left fill in where they
  // overlap (a soft wisp) instead of lining up into one regular checker
  if (uFar > 0.3) pix += ivec2(int(seed * 4.0), int(fract(seed * 7.0) * 4.0));
  // thinner towards the rim (an extra dither step), so the puff has a soft edge
  float cov = vData.y * (n > 5.5 ? mix(1.0, 0.5, step(lump * 0.72, rr)) : 1.0);
  if (bayer4(pix) >= cov) discard;
  // three zones: a lit crescent along the rim towards the key light (upper left on screen; point coords run down),
  // the shade side (lower right, about half the puff) and the body between; older puffs lose the crescent and
  // shade a little more; tiny puffs are body. So the puff reads over lit snow (where its light side melts away)
  float dl = dot(q, vec2(-0.6, -0.8)) / max(lump, 0.2);
  float zone = 1.0;
  if (n > 3.5) zone = dl > 0.38 && rr > lump * 0.5 ? 0.0 : dl < -0.1 ? 2.0 : 1.0;
  else if (n > 2.5) zone = dl < 0.0 ? 2.0 : 1.0;
  if (tf > 0.5) zone = max(zone, 1.0) + step(dl, 0.2) * step(zone, 1.5);
  zone = min(zone, 2.0);
  vec3 c = zone < 0.5 ? uLight : zone < 1.5 ? uBody : uShade;
  c = mix(c, uTint, vData.z * (1.0 - 0.3 * zone));
  oColor = vec4(c, 0.0);
  oNormal = vec4(0.5, 0.5, 1.0, 0.0);
}
`;

const frac = (v) => v - Math.floor(v);
const toLin = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));

/**
 * sources: [{ kind: 'pool' | 'line' | 'point', x, y, z, r (pool), pts (line: [[x, y, z], ...]), rate (puffs a
 * second), size, life, tint (0..1: how much of the water's colour it carries) }]
 */
export class Steam {
  constructor(scene, sources, seed = 717) {
    this.ps = new Particles({ capacity: 720, lit: 0, name: 'water:steam' });
    this.uni = {
      uScale: { value: 12 },
      uMaxPx: { value: 64 },
      uFar: { value: 0 },
      uLight: { value: new THREE.Vector3(0.6, 0.6, 0.6) },
      uBody: { value: new THREE.Vector3(0.55, 0.55, 0.55) },
      uShade: { value: new THREE.Vector3(0.5, 0.5, 0.5) },
      uTint: { value: new THREE.Vector3(0.4, 0.5, 0.5) },
      uPixOrigin: U.uPixOrigin,
      uPass: U.uPass,
    };
    const mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG, uniforms: this.uni });
    mat.name = 'water:steam';
    this.ps.material.dispose();
    this.ps.material = mat;
    this.ps.points.material = mat;
    this.ps.points.name = 'water:steam';
    scene.add(this.ps.points);
    this.sources = sources;
    this.acc = sources.map(() => 0);
    this.rng = new Rng(seed);
    this.t = 0;
    this.wx = 0;
    this.wz = 0;
    this.wind = 0.3;
    this.strength = 1;
    this.spec = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 4, size: 0.25, color: [0, 1, 1], shape: 0, drag: 0, data: 0, glow: 0 };
    this._c = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    this._g = new THREE.Vector3();
    this._cap = new THREE.Vector3(CAP[0], CAP[1], CAP[2]);
    this.step = this._step.bind(this);
    this.on = true;
    // (look round 2, R2-W1) zoomed out the steam thins to a few soft wisps: the share of veil puffs and of plume puffs
    // still drawn, and how far out the view is (Steam.update sets them from the zoom)
    this.keepVeil = 1;
    this.keepPlume = 1;
    this.far = 0;
  }

  /** one more source at the end of the list (its puffs start next update); returns it */
  add(src) {
    this.sources.push(src);
    this.acc.push(0);
    return src;
  }

  /** take a source out of the list (its puffs already in the air live on); false if it was not there */
  remove(src) {
    const i = this.sources.indexOf(src);
    if (i < 0) return false;
    this.sources.splice(i, 1);
    this.acc.splice(i, 1);
    return true;
  }

  /** pre-run so the steam is already up on load */
  warm(env, wind, seconds = 6) {
    for (let i = 0; i < seconds * 20; i++) this.update(1 / 20, env, wind);
  }

  _tint(env) {
    const night = env?.night ?? U.uNight.value;
    const sun = U.uSunTint.value;
    const gold = smoothstep(0.16, 0.32, (sun.x - sun.z) / Math.max(0.3, sun.y)) * (1 - night);
    const grey = U.uWeatherGrey.value;
    const dark = U.uWeatherDark.value;
    const keys = ['light', 'shade', 'tint', 'body'];
    const names = ['uLight', 'uShade', 'uTint', 'uBody'];
    for (let k = 0; k < 4; k++) {
      const a = PAL.day[keys[k]], b = PAL.gold[keys[k]], c = PAL.night[keys[k]];
      const o = this._c[k];
      for (let j = 0; j < 3; j++) {
        let v = a[j] + (b[j] - a[j]) * gold;
        v += (c[j] - v) * night;
        o.setComponent(j, v);
      }
      const l = (o.x + o.y + o.z) / 3;
      o.lerp(this._g.set(l, l, l * 1.03), Math.min(1, grey * (k === 2 ? 0.6 : 0.85))).multiplyScalar(0.6 + 0.4 * dark);
      o.min(this._cap);
      this.uni[names[k]].value.set(toLin(o.x), toLin(o.y), toLin(o.z));
    }
  }

  /**
   * wind: { x, z, strength } (the wind's heading and strength at the springs); strength (0..1+) scales the rate.
   */
  update(dt, env, wind) {
    this.t += dt;
    const ppu = U.uPPU.value;
    this.uni.uScale.value = ppu;
    // (look round 2, R2-W1) at play zoom (ppu 13 and in) every puff; zoomed out the low veil over the pools thins
    // first and fastest (its 75 % dither puffs added up to a pale checker block over the pools at ppu 9 and below),
    // the vents' plumes keep a few more; the puffs are capped in art pixels, and those left are solid in the middle
    // with a soft rim, so the whole-peak view shows a few small wisps over the pools
    const k = smoothstep(6, 13, ppu);
    this.keepVeil = 0.05 + 0.95 * k * k;
    this.keepPlume = 0.2 + 0.8 * k * k * k;
    this.far = 1 - k;
    this.uni.uFar.value = this.far;
    this.uni.uMaxPx.value = Math.round(6 + 58 * k);
    this._tint(env);
    const w = wind?.strength ?? env?.windStrength ?? 0.3;
    this.wind = w;
    const drift = 0.15 + w * 1.5;
    this.wx = (wind?.x ?? env?.wind?.x ?? 0.8) * drift;
    this.wz = (wind?.z ?? env?.wind?.y ?? 0.5) * drift;
    const r = this.rng;
    const k0 = this.on ? this.strength : 0;
    for (let i = 0; i < this.sources.length; i++) {
      const s = this.sources[i];
      this.acc[i] += dt * s.rate * k0;
      while (this.acc[i] >= 1) {
        this.acc[i] -= 1;
        const o = this.spec;
        if (s.kind === 'pool') {
          const a = r.float(0, Math.PI * 2), d = Math.sqrt(r.next()) * s.r * 0.88;
          o.x = s.x + Math.cos(a) * d; o.y = s.y + 0.05; o.z = s.z + Math.sin(a) * d;
        } else if (s.kind === 'line') {
          const j = r.int(0, s.pts.length - 1);
          const p = s.pts[j];
          o.x = p[0] + r.float(-0.2, 0.2); o.y = p[1] + 0.04; o.z = p[2] + r.float(-0.2, 0.2);
        } else {
          const sp = s.spread ?? 0.15;
          o.x = s.x + r.float(-sp, sp); o.y = s.y + r.float(0, 0.15); o.z = s.z + r.float(-sp, sp);
        }
        o.vx = r.float(-0.04, 0.04); o.vy = r.float(0.42, 0.62) * (1 - Math.min(0.5, w * 0.3)); o.vz = r.float(-0.04, 0.04);
        o.life = r.float(3.4, 5.6) * (s.life ?? 1) * (1 - Math.min(0.55, w * 0.32));
        // data: the puff's own phase (start size, when it turns to the shade tone) and its water tint (the integer part)
        o.data = r.next() * 6.28 + Math.round((s.tint ?? 1) * 10) * 10 + Math.round((s.cov ?? 1) * 8) * 1000;
        o.size = (s.size ?? 0.26) * (0.85 + 0.3 * frac(o.data * 7.13));
        o.glow = o.size; // (the shader ignores glow: it keeps the puff's start size)
        this.ps.emit(o);
      }
    }
    this.ps.update(dt, this.step);
  }

  _step(p, i, dt2) {
    const f = p.age / p.life;
    const ph = p.data % 10;
    const tint = (Math.floor(p.data / 10) % 100) / 10;
    const cov = Math.floor(p.data / 1000) / 8;
    const t = this.t;
    // drift with the wind more as it rises, a slow curl
    const k = Math.min(1, f * 2.6);
    p.vx += (this.wx * k - p.vx) * dt2 * 1.1 + Math.sin(t * 1.3 + ph) * 0.06 * dt2;
    p.vz += (this.wz * k - p.vz) * dt2 * 1.1 + Math.cos(t * 1.1 + ph) * 0.06 * dt2;
    p.vy *= 1 - dt2 * 0.18;
    p.vx += (this.rng.next() - 0.5) * dt2 * 0.5 * f;
    p.vz += (this.rng.next() - 0.5) * dt2 * 0.5 * f;
    p.size = p.glow * (1 + 2.2 * Math.min(1, f * 1.25));
    const ps = this.ps;
    ps.r[i] = (f > 0.5 + 0.25 * frac(ph * 3.71) ? 1 : 0) + frac(ph * 5.17) * 0.49;
    // coverage: in thin off the water, a solid body (its rim a step thinner) as it lifts, then thinning out
    // (look round 1: a solid body for longer, so a plume holds its shape against the snow by day)
    let g = Math.min(1, (f < 0.08 ? 0.5 : f < 0.5 ? 1 : f < 0.7 ? 0.75 : f < 0.86 ? 0.5 : 0.25) * cov);
    // (look round 2, R2-W1) zoomed out only a share of the puffs are drawn (by each puff's own seed, so none flickers),
    // the vents' plumes (the bigger puffs) more than the veil, and those drawn are fuller
    const keep = p.glow > 0.4 ? this.keepPlume : this.keepVeil;
    if (this.far > 0) g = frac(ph * 5.17) > keep ? 0 : Math.min(1, g + 0.4 * smoothstep(0.5, 1, this.far));
    ps.g[i] = g;
    ps.b[i] = Math.max(0, 1 - f * 1.5) * tint * 0.85;
    return true;
  }
}
