import * as THREE from 'three';
import { U } from '../../engine/material.js';
import { ramp } from '../../engine/palette.js';
import { smoothstep, clamp } from '../../engine/noise.js';
import { SHARED_UNIFORMS, SHADER_COMMON } from '../homestead/water-surface.js';
import './water-ramps.js';

// The frozen tarn on the West Spur: a sheet of ice with its top at TARN.y over ground the plan keeps flush with it
// (walkable, surfaceAt 'ice'). The body of the ice is frosted and milky; where the wind has scoured it, long polished
// patches run with the wind, clear and dark, a few white air bubbles caught in them; cracks cross it (a net of fine
// ones and a few long ones from the shore); snow is dusted round its edge and blown across it in streaks (more while
// it snows). Glints wink on the clear patches in the sun. In summer it thaws into still dark water.

const TAU = Math.PI * 2;
// the prevailing wind over the peak (terrain-surface.js WIND: from the north-west, towards the south-east)
const WIND = [0.62, 0.78];

const VERT = /* glsl */ `
in vec4 aT;
out vec3 vWorld;
out vec4 vT;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vT = aT;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAG = /* glsl */ `
precision highp float;
precision highp int;
layout(location = 0) out vec4 oColor;
layout(location = 1) out vec4 oNormal;
${SHARED_UNIFORMS}
uniform float uRampTarn;
uniform float uRampFrost;
uniform float uRampSnowT;
uniform float uFreeze;
uniform float uNightK;
uniform float uDust;
uniform vec2 uWindDir;
in vec3 vWorld;
in vec4 vT;
${SHADER_COMMON}

// a cell net (Voronoi borders): the distance to the nearest border, in cell units
float cellEdge(vec2 g, float seed) {
  vec2 i0 = floor(g);
  float d1 = 9.0, d2 = 9.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 c = i0 + vec2(x, y);
    vec2 o = c + vec2(iHash(c + seed), iHash(c + seed + 7.9)) * 0.8 + 0.1;
    float dd = length(g - o);
    if (dd < d1) { d2 = d1; d1 = dd; } else if (dd < d2) { d2 = dd; }
  }
  return d2 - d1;
}

void main() {
  if (uPass > 0.5) discard;
  ivec2 pix = ivec2(gl_FragCoord.xy) + ivec2(uPixOrigin);
  float bay = bayer4(pix);
  vec2 P = vWorld.xz;
  float t = uTime;
  vec3 N = vec3(0.0, 1.0, 0.0);
  float season = seasonAt(P);
  float shore = vT.x; // metres in from the shore
  float apx = 1.0 / max(uPPU, 1.0);

  // light
  float lit = smoothstep(0.1, 0.9, shadowAt(vWorld, N, N));
  float cmask = smoothstep(0.52, 0.62, iFbm(P * uCloudScale + uCloudOffset)) * step(0.3, uCloudShadow);
  float shade = (1.0 - lit * (1.0 - cmask)) * step(0.02, uSunAmt);
  float sun = max(uSunDir.y, 0.0) * (1.0 - shade) * uSunAmt;
  vec3 lampC;
  float lampQ = lampsAt(vWorld, N, pix, lampC, 1.0, 0.0);

  // coordinates along and across the wind
  vec2 wd = normalize(uWindDir);
  vec2 q = vec2(dot(P, wd), dot(P, vec2(-wd.y, wd.x)));

  vec3 col;
  if (uFreeze > 0.5) {
    // ---- polished clear patches: long, running with the wind ----
    float pol = iNoise2(vec2(q.x * 0.22, q.y * 0.7) + 3.7) * 0.7 + iNoise2(vec2(q.x * 0.6, q.y * 1.8) + 8.1) * 0.3;
    float clear = smoothstep(0.56, 0.6, pol + (bay - 0.5) * 0.04) * smoothstep(0.25, 0.7, shore);
    // the frosted body: a milky light level with a soft mottle
    // (at night the ice sits lower and calmer, like the snow round it: 1.6 tones down)
    float lv = 5.0 + sun * 1.2 - shade * 1.2 + (iFbm(P * 0.9) - 0.5) * 0.9 - uNightK * 1.6;
    lv = mix(lv, 1.5 + sun * 0.8 - shade * 0.5 + (iNoise2(P * 3.0) - 0.5) * 0.5 - uNightK * 0.6, clear);
    float base = floor(lv);
    float tone = clamp(base + step(bay, floor(fract(lv) * 4.0 + 0.5) / 4.0 - 0.01), 0.0, 7.0);
    col = pal(uRampTarn, tone, season);
    // air bubbles in the clear ice: single pale pixels in small clusters
    vec2 bg = floor(P * 7.0);
    float bub = step(0.9, iHash(bg + 2.3)) * step(0.55, iHash(vec2(pix) * 0.13 + bg)) * clear;
    if (bub > 0.5) col = pal(uRampTarn, 6.0, season);

    // ---- cracks: a net of fine ones (broken up), a few long pressure cracks from the shore ----
    float e1 = cellEdge(P * 0.55, 3.1) / 0.55;
    float fw1 = max(fwidth(e1), 1e-4);
    float fine = step(e1, 0.6 * fw1) * step(0.62, iNoise2(P * 1.3 + 5.0));
    float e2 = cellEdge(vec2(q.x * 0.22, q.y * 0.6), 9.7) / 0.4;
    float fw2 = max(fwidth(e2), 1e-4);
    float longC = step(e2, 0.8 * fw2) * step(0.3, iNoise2(P * 0.5 + 1.0));
    // a crack shows white where light catches its broken edge, a dark line where it is open
    if (fine > 0.5) col = pal(uRampTarn, clear > 0.5 ? 4.0 : max(tone - 1.0, 0.0), season);
    if (longC > 0.5) col = pal(uRampTarn, (clear > 0.5 ? 5.0 : 7.0) - uNightK * 2.0, season);
    // ---- glints on the polished ice in the sun ----
    float gl = step(0.993, iHash(vec2(pix) * 0.57 + floor(t * 1.1 + iHash(vec2(pix)) * 5.0))) * clear * step(0.3, sun);
    if (gl > 0.5) col = pal(uRampFrost, 5.0, season);

    // ---- snow: dusted round the edge (a ragged band) and blown across in streaks with the wind ----
    float band = 0.22 + 0.4 * iNoise2(P * 1.6 + 2.0) + 0.15 * iNoise2(P * 5.0) + uDust * 0.35;
    float edgeSnow = step(shore, band) * step(bay, (1.0 - shore / max(band, 1e-3)) * 1.8 + 0.1);
    // (streaks: long soft drifts with the wind, a dithered body, never a solid slab)
    float streak = smoothstep(0.64 - uDust * 0.2, 0.78 - uDust * 0.2, iNoise2(vec2(q.x * 0.3, q.y * 2.4) + 11.0) * 0.7 + iNoise2(vec2(q.x * 1.1, q.y * 5.0)) * 0.3);
    float snow = max(edgeSnow, step(bay, streak * 0.75) * step(0.02, streak));
    if (snow > 0.5) {
      float st = clamp(3.9 + sun * 1.4 - shade * 1.5 + (bay - 0.5) * 0.9 - uNightK * 1.5, 0.0, 5.0);
      col = pal(uRampFrost, floor(st), season);
    }
  } else {
    // ---- thawed: still dark water, a 25 % lattice of darker dots, the shore a soft checker ----
    float tv = 3.75 - shade - (1.0 - smoothstep(1.5 * apx, 3.5 * apx, shore)) * 0.5;
    float base = floor(tv);
    float tone = clamp(base + step(bay, floor(fract(tv) * 4.0 + 0.5) / 4.0 - 0.01), 0.0, 7.0);
    col = pal(uRampTarn, tone, season);
  }

  float litMask = step(0.15, sun / max(uSunAmt, 1e-3)) * step(0.02, uSunAmt);
  vec3 tint = mix(uShadeTint, uSunTint, litMask);
  col *= tint + lampC * lampQ * 1.2;
  col = mix(col, vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), uWeatherGrey * 0.3);

  vec3 vn = normalize((viewMatrix * vec4(N, 0.0)).xyz);
  oColor = vec4(col, 0.0);
  // ice lies on the ground: no outline of its own (thawed it carries the water flag)
  oNormal = vec4(vn * 0.5 + 0.5, uFreeze > 0.5 ? 0.0 : -1.0);
}
`;

export function buildTarn({ L, H, scene }) {
  const T = L.TARN;
  if (!T) return null;
  const c = Math.cos(T.ry || 0), s = Math.sin(T.ry || 0);
  const toWorld = (lx, lz) => [T.x + lx * c + lz * s, T.z - lx * s + lz * c];
  const N = 120;
  const F = [0, 0.25, 0.5, 0.7, 0.84, 0.93, 0.98, 1.0];
  const pos = [], att = [], idx = [];
  const centre = pos.length / 3;
  pos.push(T.x, T.y + 0.006, T.z);
  att.push(9, 0, 0, 0);
  const rings = [];
  for (let k = 0; k < N; k++) {
    const a = (k / N) * TAU, ca = Math.cos(a), sa = Math.sin(a);
    // the shore along this ray (the plan's wobbly ellipse), found by halving
    let lo = 0, hi = Math.max(T.rx, T.rz) * 1.3;
    for (let it = 0; it < 18; it++) {
      const m = (lo + hi) / 2;
      const [x, z] = toWorld(ca * m * T.rx / Math.max(T.rx, T.rz), sa * m * T.rz / Math.max(T.rx, T.rz));
      // (where the plan's ground rises over the ice, as where the ledge path's bench crosses the west tip, the ice
      // ends at the bank)
      if (L.tarnDist(x, z) < 1.0 && H(x, z) < T.y + 0.015) lo = m;
      else hi = m;
    }
    const R = lo + 0.1;
    const ids = [];
    for (let j = 1; j < F.length; j++) {
      const r = R * F[j];
      const sc = r / Math.max(T.rx, T.rz);
      const [x, z] = toWorld(ca * sc * T.rx, sa * sc * T.rz);
      const dist = (R - r) * Math.hypot(ca * T.rx, sa * T.rz) / Math.max(T.rx, T.rz);
      pos.push(x, T.y + 0.006, z);
      att.push(dist, 0, 0, 0);
      ids.push(pos.length / 3 - 1);
    }
    rings.push(ids);
  }
  for (let k = 0; k < N; k++) {
    const A = rings[k], B = rings[(k + 1) % N];
    idx.push(centre, B[0], A[0]);
    for (let j = 0; j < A.length - 1; j++) idx.push(A[j], B[j], A[j + 1], B[j], B[j + 1], A[j + 1]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aT', new THREE.Float32BufferAttribute(att, 4));
  g.setIndex(idx);
  g.computeBoundingSphere();
  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      ...U,
      uRampTarn: { value: ramp('mwater.tarn') },
      uRampFrost: { value: ramp('mwater.frost') },
      uRampSnowT: { value: ramp('mwater.frost') },
      uFreeze: { value: 1 },
      uNightK: { value: 0 },
      uDust: { value: 0 },
      uWindDir: { value: new THREE.Vector2(WIND[0], WIND[1]) },
    },
    side: THREE.DoubleSide,
  });
  mat.name = 'water:tarn';
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = 'water:tarn';
  scene.add(mesh);
  const UN = mat.uniforms;
  return {
    mesh,
    tris: idx.length / 3,
    anchor: { x: T.x, y: T.y, z: T.z, rx: T.rx, rz: T.rz, ry: T.ry },
    update(dt, t, k) {
      // the tarn is high (y 17): it stays frozen but for summer
      UN.uFreeze.value = k.cold > 0.3 ? 1 : 0;
      UN.uNightK.value = k.night;
      const w = ctxWeights(k);
      UN.uDust.value = clamp(U.uSnow.value * 0.4 + w);
    },
  };
}

// snow blown onto the ice while it snows (the weather weights ride in on the shared k)
const ctxWeights = (k) => clamp(k.snowing ?? 0);
