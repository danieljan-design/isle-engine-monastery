import * as THREE from 'three';
import { U } from '../../engine/material.js';
import { WIND } from './terrain-surface.js';

// Wind ripples on the open snow (look round 1, T5). The ground's 0.5 m grid can't carry a ripple (its normals only
// made soft swathes that never showed at play zoom), so they are drawn over it: the open-snow triangles of the ground
// again, with a multiply decal like the footprints (terrain-prints.js) that draws, per art pixel, pairs of one-pixel
// lines across the wind: a light line on the side of each crest that faces the sun and a blue-shaded line on the other.
// The lines wander, break into dashes of a few metres (sastrugi), come and go in patches, and fade out under about
// ppu 7 (where they would turn to static). By night they are fainter; in falling snow the fresh fall softens them.
// The ground's own weights decide where: deep snow and wind crust take them, the scoured pasture a little, paths,
// stone, rock and ice none, and slopes over about 28 degrees none.

const VERT = /* glsl */ `
in float aOpen;
out float vOpen;
out vec3 vWorld;
void main() {
  vOpen = aOpen;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAG = /* glsl */ `
precision highp float;
layout(location = 0) out vec4 oColor;
layout(location = 1) out vec4 oNormal;
uniform float uPass;
uniform vec3 uSunDir;
uniform float uSunAmt;
uniform float uNight;
uniform float uPPU;
uniform float uFresh;
uniform vec2 uWindDir;
in float vOpen;
in vec3 vWorld;
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), u.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), u.x), u.y);
}
void main() {
  if (uPass > 0.5) discard;
  float k = vOpen * smoothstep(6.5, 9.5, uPPU) * (1.0 - uFresh);
  if (k < 0.08) discard;
  vec2 w = vWorld.xz;
  vec2 d = normalize(uWindDir);
  float u = dot(w, d), v = dot(w, vec2(-d.y, d.x));
  // the lines wander a little, and their spacing breathes over the field (0.6 to 0.8 m). Look round 4 (R4-T4): round
  // 1's wander (2.4 m over 6 m) and breathing spacing bent neighbouring lines into concentric swirls on the dome (a
  // fingerprint); now a gentle bend over 14 m, so a field runs in long near-parallel lines
  float wob = vn(w * 0.07 + 3.0) * 1.0 + vn(w * 0.45 - 7.0) * 0.12;
  float sp = 0.6 + 0.2 * vn(w * 0.035 + 11.0);
  float ph = (u + wob) / sp;
  float row = floor(ph);
  float f = fract(ph);
  float fw = max(fwidth(ph), 1e-4);
  // dashes along each line (sastrugi a few metres long), and patches where the snow lies smooth
  float dash = vn(vec2(row * 1.37, v * 0.42 + row * 0.71));
  float patchK = smoothstep(0.32, 0.52, vn(w * 0.09 - 2.0));
  if (dash < 0.38 || patchK * k < 0.1) discard;
  // which side of a crest faces the sun: the light line there, the shaded one on the other side
  float sunUp = dot(uSunDir.xz, d) < 0.0 ? 1.0 : -1.0;
  bool before = f > 1.0 - fw;   // just upwind of the crest
  bool after = f < fw;          // just downwind of it
  if (!(before || after)) discard;
  bool lit = (before && sunUp > 0.0) || (after && sunUp < 0.0);
  float day = clamp(uSunAmt, 0.0, 1.0) * (1.0 - uNight);
  float s = k * patchK;
  vec3 col = lit ? vec3(1.0 + (0.08 + 0.07 * day) * s) : vec3(1.0 - (0.12 + 0.07 * day) * s, 1.0 - (0.1 + 0.05 * day) * s, 1.0 - (0.04 + 0.02 * day) * s);
  oColor = vec4(col, 1.0);
  oNormal = vec4(1.0);
}
`;

/**
 * Lay the ripple decal over the ground's tiles (surf.group from terrain-surface.js). openAt(splat1, splat2, ny) -> 0..1
 * gives each vertex its share. Returns { group, tris, update(dt, env) }.
 */
export function buildRipples(surfGroup, { openAt } = {}) {
  const uFresh = { value: 0 };
  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: { uPass: U.uPass, uSunDir: U.uSunDir, uSunAmt: U.uSunAmt, uNight: U.uNight, uPPU: U.uPPU, uFresh, uWindDir: { value: new THREE.Vector2(WIND.x, WIND.z) } },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.ZeroFactor,
    blendDst: THREE.SrcColorFactor,
    blendEquationAlpha: THREE.AddEquation,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const group = new THREE.Group();
  group.name = 'terrain:ripples';
  let tris = 0;
  for (const tile of surfGroup.children) {
    const g0 = tile.geometry;
    const pos = g0.attributes.position, s1 = g0.attributes.aSplat, s2 = g0.attributes.aSplat2, nrm = g0.attributes.normal;
    const open = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) open[i] = openAt(s1.getX(i), s1.getY(i), s1.getZ(i), s1.getW(i), s2.getX(i), s2.getY(i), s2.getZ(i), s2.getW(i), nrm.getY(i));
    const src = g0.index.array;
    const idx = [];
    for (let t = 0; t < src.length; t += 3) {
      const a = src[t], b = src[t + 1], c = src[t + 2];
      if (open[a] + open[b] + open[c] > 0.3) idx.push(a, b, c);
    }
    if (!idx.length) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', pos); // shared with the ground tile
    g.setAttribute('aOpen', new THREE.BufferAttribute(open, 1));
    g.setIndex(idx);
    g.boundingSphere = g0.boundingSphere;
    g.boundingBox = g0.boundingBox;
    const m = new THREE.Mesh(g, mat);
    m.name = `terrain:ripples:${tile.name}`;
    m.renderOrder = -1;
    group.add(m);
    tris += idx.length / 3;
  }
  return {
    group,
    tris,
    update(dt, env) {
      // fresh snow softens the ripples (falling snow and the blizzard fill them in over about a minute; they come back
      // as the sky clears)
      const w = env?.weather;
      const goal = w === 'whiteout' ? 1 : w === 'storm' ? 0.85 : w === 'snow' ? 0.6 : w === 'rain' ? 0.3 : 0;
      uFresh.value += (goal - uFresh.value) * Math.min(1, dt / 40);
    },
  };
}
