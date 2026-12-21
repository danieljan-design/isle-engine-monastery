import * as THREE from 'three';
import { U } from '../../engine/material.js';
import { ramp, rampLinear } from '../../engine/palette.js';
import { Particles } from '../../engine/particles.js';
import { Rng, vnoise, hash2, smoothstep, clamp, lerp } from '../../engine/noise.js';
import { SHARED_UNIFORMS, SHADER_COMMON } from '../homestead/water-surface.js';
import { runnelAt } from './terrain-surface.js';
import './water-ramps.js';

// The Frozen Fall on the east rim and the stream's small spill off the south rim.
//
// Both are curtains that hang from the rim down the cliff, kept just clear of the rock (the terrain module's wall:
// rim.at(angle) and rim.offsetAt(angle, depth); they never run back into the cliff, so under an overhang they hang
// straight), cut in the shader into pillars of different lengths with pointed ends.
//   the Frozen Fall (kind 0): ice columns, blue-white streaks frozen still, glassy highlights, frost on the tips, a
//     small live trickle winding down the middle, then a thin thread falling free into the cloud sea; drips off the
//     tips in the sun, and a little spray at the trickle's foot that freezes into glinting dust
//   the spill (kind 1): live water down the wall with ice grown out on both sides, fraying into drips, steaming
// In a warm season the ice melts back from the middle and more of the curtain runs live (uFreeze).

const TAU = Math.PI * 2;
const MAX_P = 16;

/**
 * spec: { name, x, z (the lip on the rim), w (width), lenMid, lenSide (pillar lengths, m), kind, margin, back (how
 * far behind the rim the curtain starts, on the ground), pillar (pillar width), seed, trickle (live width, m) }
 */
function buildCurtain(L, T, H, spec) {
  const rng = new Rng(spec.seed);
  const C = L.CENTRE;
  const a0 = Math.atan2(spec.z - C.z, spec.x - C.x);
  const r0 = Math.hypot(spec.x - C.x, spec.z - C.z);
  const nc = Math.max(5, Math.ceil(spec.w / 0.12) + 1);
  // pillars across the width: their edges (metres from the left), lengths (m down from the lip)
  const pil = [];
  let u = 0;
  while (u < spec.w - 0.05 && pil.length < MAX_P) {
    const pw = Math.min(spec.w - u, spec.pillar * rng.float(0.65, 1.45));
    const mid = (u + pw * 0.5) / spec.w;
    const bell = Math.exp(-((mid - 0.5) ** 2) / 0.045);
    const len = lerp(spec.lenSide, spec.lenMid, bell) * rng.float(0.72, 1.12);
    pil.push({ u0: u, u1: u + pw, len });
    u += pw;
  }
  pil[pil.length - 1].u1 = spec.w;
  const lenMax = Math.max(...pil.map((p) => p.len)) + 0.2;
  // rows (m down from the lip): close at the top where the ice rolls over the edge
  const vs = [0, 0.05, 0.12, 0.22, 0.36, 0.55, 0.8];
  while (vs[vs.length - 1] < lenMax) vs.push(Math.min(lenMax, vs[vs.length - 1] + 0.45));
  const dA = TAU / 900;
  const pos = [], att = [], idx = [];
  // per column: its rim point, outward normal, lip height, and the wall's offset down the face
  for (let j = 0; j < nc; j++) {
    const um = (j / (nc - 1)) * spec.w;
    const lat = um - spec.w / 2;
    const a = a0 + lat / r0;
    const [rx, rz] = L.rimPoint(a);
    const [x1, z1] = L.rimPoint(a + 0.004), [x0, z0] = L.rimPoint(a - 0.004);
    let tx = x1 - x0, tz = z1 - z0;
    const tl = Math.hypot(tx, tz);
    tx /= tl;
    tz /= tl;
    let nx = tz, nz = -tx;
    if (nx * (rx - C.x) + nz * (rz - C.z) < 0) { nx = -nx; nz = -nz; }
    const col = T?.rim?.at ? T.rim.at(a) : null;
    const lipY = col ? col.y : H(rx - nx * 0.3, rz - nz * 0.3);
    const over = col?.over ?? 0.2, drop = col?.drop ?? 0.35;
    const off = (d) => {
      if (!T?.rim?.offsetAt) return -0.1;
      return Math.max(T.rim.offsetAt(a - dA, d), T.rim.offsetAt(a, d), T.rim.offsetAt(a + dA, d));
    };
    // the fluting: each pillar bulges out a little in its middle, more lower down
    const p = pil.find((q) => um >= q.u0 && um <= q.u1) || pil[0];
    const pu = (um - p.u0) / Math.max(0.05, p.u1 - p.u0);
    const flute = Math.sin(pu * Math.PI) * (0.06 + 0.06 * hash2(pil.indexOf(p), 3, spec.seed));
    let xo = -9;
    for (let i = 0; i < vs.length; i++) {
      const v = vs[i];
      let o, y;
      if (i === 0) {
        // on the ground behind the lip (the ice runs back into the runnel)
        o = -spec.back;
        y = H(rx - nx * spec.back, rz - nz * spec.back) + 0.035;
      } else if (v <= 0.12) {
        // rolling over the cornice's front
        o = Math.max(-0.05, over * 0.9 + 0.04) * smoothstep(0.03, 0.12, v) - 0.05 * (1 - smoothstep(0.03, 0.12, v));
        y = lipY + 0.06 - v * 0.6;
      } else {
        const d = v;
        const wall = Math.max(off(d), off(Math.max(0.05, d - 0.25)), off(d + 0.25));
        const need = Math.max(wall + spec.margin, v < drop + 0.2 ? over + 0.06 : -9);
        xo = Math.max(xo, need);
        o = xo + flute * smoothstep(0.3, 2.5, v) + spec.bulge * Math.sin(Math.min(1, v / 4) * Math.PI) * Math.sin(pu * Math.PI);
        y = lipY - v;
      }
      if (i > 0 && i <= 2) xo = Math.max(xo, o);
      pos.push(rx + nx * o, y, rz + nz * o);
      att.push(um, v, spec.kind, spec.w);
    }
  }
  const nr = vs.length;
  for (let j = 0; j < nc - 1; j++) for (let i = 0; i < nr - 1; i++) {
    const a = j * nr + i, b = (j + 1) * nr + i, c = a + 1, d = b + 1;
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aIce', new THREE.Float32BufferAttribute(att, 4));
  g.setIndex(idx);
  g.computeVertexNormals();
  // the normals face out from the cliff
  {
    const nrm = g.attributes.normal;
    let s = 0;
    const ox = Math.cos(a0), oz = Math.sin(a0);
    for (let i = 0; i < nrm.count; i++) s += nrm.getX(i) * ox + nrm.getZ(i) * oz;
    if (s < 0) for (let i = 0; i < nrm.count; i++) nrm.setXYZ(i, -nrm.getX(i), -nrm.getY(i), -nrm.getZ(i));
  }
  g.computeBoundingSphere();
  // the middle pillar's foot (where the trickle leaves the ice) and each pillar's tip, in world space
  const tipAt = (p) => {
    const um = (p.u0 + p.u1) / 2;
    const j = Math.round((um / spec.w) * (nc - 1));
    let i = 0;
    while (i < nr - 1 && vs[i + 1] < p.len) i++;
    const k = clamp((p.len - vs[i]) / Math.max(1e-3, (vs[i + 1] ?? vs[i]) - vs[i]));
    const A = (j * nr + i) * 3, B = (j * nr + Math.min(nr - 1, i + 1)) * 3;
    return { x: lerp(pos[A], pos[B], k), y: lerp(pos[A + 1], pos[B + 1], k), z: lerp(pos[A + 2], pos[B + 2], k), um, len: p.len };
  };
  const tips = pil.map(tipAt);
  const midP = pil.reduce((best, p) => (Math.abs((p.u0 + p.u1) / 2 - spec.w / 2) < Math.abs((best.u0 + best.u1) / 2 - spec.w / 2) ? p : best), pil[0]);
  return { geometry: g, pil, tips, foot: tipAt(midP), mid: midP, nc, nr, a0, tris: idx.length / 3, lip: { x: spec.x, z: spec.z } };
}

/** a thin falling thread: a vertical ribbon from (x, y0, z) to y1, facing out along (nx, nz) */
function buildThread(x, y0, z, y1, nx, nz, w, kind) {
  const tx = -nz, tz = nx;
  const pos = [], att = [], idx = [];
  const rows = Math.max(2, Math.ceil((y0 - y1) / 0.8));
  for (let i = 0; i <= rows; i++) {
    const v = ((y0 - y1) * i) / rows;
    for (const s of [-1, 1]) {
      const o = (s * w) / 2;
      pos.push(x + tx * o + nx * 0.02 * i, y0 - v, z + tz * o + nz * 0.02 * i);
      att.push(s < 0 ? 0 : w, v, kind, w);
    }
  }
  for (let i = 0; i < rows; i++) {
    const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aIce', new THREE.Float32BufferAttribute(att, 4));
  const n = [];
  for (let i = 0; i < pos.length / 3; i++) n.push(nx, 0, nz);
  g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

// ---------------------------------------------------------------------------------------------
// the ice shader

const VERT = /* glsl */ `
in vec4 aIce;
out vec3 vWorld;
out vec3 vN;
out vec4 vIce;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  vIce = aIce;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAG = /* glsl */ `
precision highp float;
precision highp int;
layout(location = 0) out vec4 oColor;
layout(location = 1) out vec4 oNormal;
${SHARED_UNIFORMS}
uniform float uRampIce;
uniform float uRampFall;
uniform float uRampFrost;
uniform float uFreeze;
uniform float uNightK;
uniform vec4 uPil0[${MAX_P}];   // the Frozen Fall's pillars: u0, u1, length, seed
uniform int uPilN0;
uniform vec4 uPil1[${MAX_P}];   // the spill's
uniform int uPilN1;
uniform vec4 uTrickle;          // the fall's trickle: centre (m from the left), half width, the spill's live half width, -
in vec3 vWorld;
in vec3 vN;
in vec4 vIce;
${SHADER_COMMON}

void main() {
  if (uPass > 0.5) discard;
  ivec2 pix = ivec2(gl_FragCoord.xy) + ivec2(uPixOrigin);
  float bay = bayer4(pix);
  float um = vIce.x, v = vIce.y, kind = vIce.z, W = vIce.w;
  float t = uTime;
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  float season = seasonAt(vWorld.xz);
  float apx = 1.0 / max(uPPU, 1.0);
  float uw = max(fwidth(um), 1e-4);
  float vw = max(fwidth(v), 1e-4);

  // ---- which pillar, its length: a pointed end (the pillar narrows over its last 0.6-1.2 m) ----
  float pu = 0.5, plen = 99.0, pseed = 0.0, pwid = 1.0;
  bool thread = kind > 1.5 && kind < 2.5;
  bool rib = kind > 2.5; // the runnel's trickle on the ground
  if (!thread && !rib) {
    if (kind < 0.5) {
      for (int i = 0; i < ${MAX_P}; i++) {
        if (i >= uPilN0) break;
        vec4 p = uPil0[i];
        if (um >= p.x && um <= p.y) { pu = (um - p.x) / max(0.02, p.y - p.x); plen = p.z; pseed = p.w; pwid = p.y - p.x; }
      }
    } else {
      for (int i = 0; i < ${MAX_P}; i++) {
        if (i >= uPilN1) break;
        vec4 p = uPil1[i];
        if (um >= p.x && um <= p.y) { pu = (um - p.x) / max(0.02, p.y - p.x); plen = p.z; pseed = p.w; pwid = p.y - p.x; }
      }
    }
    float taper = mix(0.6, 1.3, iHash(vec2(pseed, 2.1)));
    float halfW = 0.5 * clamp((plen - v) / taper, 0.0, 1.0);
    // a ragged little drip line: the end of each sub-column of the pillar a few centimetres off
    float sub = floor(um / 0.07);
    float rag = (iHash(vec2(sub, pseed)) - 0.5) * 0.18;
    if (abs(pu - 0.5) > halfW + 0.02 || v > plen + rag) discard;
    // a hairline gap between pillars now and then (the rock behind shows through)
    if ((pu < 0.5 * uw / max(pwid, 0.05) || pu > 1.0 - 0.5 * uw / max(pwid, 0.05)) && iHash(vec2(floor(v * 1.3), pseed)) > 0.55 && v > 0.6) discard;
  }

  // ---- live water: the fall's trickle (winding a little down the middle), the spill's middle, the thread ----
  float live = 0.0;
  float wetEdge = 0.0;
  if (thread || rib) live = 1.0;
  else if (kind < 0.5) {
    float c = uTrickle.x + 0.14 * sin(v * 0.6 + 1.3) + 0.06 * sin(v * 1.7 + 0.4);
    float hw = uTrickle.y + (1.0 - uFreeze) * W * 0.5;
    float dd = abs(um - c);
    live = step(dd, hw);
    wetEdge = step(hw, dd) * step(dd, hw + 1.0 * uw);
  } else {
    float hw = uTrickle.z + (1.0 - uFreeze) * W * 0.5 + 0.04 * sin(v * 2.1);
    float dd = abs(um - W * 0.5);
    live = step(dd, hw);
    wetEdge = step(hw, dd) * step(dd, hw + 2.0 * uw);
  }

  // ---- light ----
  float sh = shadowAt(vWorld, N, N);
  float lit = step(0.5, sh) * step(0.02, uSunAmt);
  float ndl = max(dot(N, uSunDir), 0.0);
  vec3 lampC;
  float lampQ = lampsAt(vWorld, N, pix, lampC, 1.0, 1.0);

  vec3 col;
  if (live > 0.5) {
    // falling water: screen-column streaks moving down, pale grey cyan with teal threads (Homestead's falls)
    float cx = float(pix.x);
    float h1 = iHash(vec2(cx, 1.7)), h2 = iHash(vec2(cx, 4.1)), h3 = iHash(vec2(cx, 8.3));
    float spd = (thread ? 3.6 : 2.4) * uPPU * 0.866 * (0.85 + 0.3 * h1);
    float yy = float(pix.y) + t * spd;
    float lightC = mod(cx, 2.0);
    float dash = step(fract((yy + h1 * 61.0) / mix(14.0, 34.0, h2)), mix(0.55, 0.85, h3));
    float tone = lightC > 0.5 ? 4.0 - (1.0 - dash) : 3.0;
    tone += step(0.86, iHash(vec2(cx, floor((yy + h2 * 17.0) / 7.0)))) * lightC;
    if (step(0.88, iHash(vec2(cx, floor(yy + h3 * 13.0)))) * (1.0 - lightC) > 0.5) tone = 2.0;
    // the thread frays as it falls: gaps open between drops, then it is only drops
    if (thread) {
      float fray = smoothstep(2.0, 14.0, v + (h1 - 0.5) * 3.0);
      float strand = iHash(vec2(cx, floor((yy - t * spd * 0.3) / 19.0)));
      if (fray > strand + 0.05) discard;
      tone = max(tone, 3.0);
    }
    if (rib) {
      // along the ground: short pale dashes on narrow lanes running down the runnel, a dark wet pixel at the sides
      float lane = floor(um / 0.05);
      float uu = v - t * 0.9 * (0.8 + 0.4 * iHash(vec2(lane, 1.3)));
      tone = 4.0 + step(fract(uu / 0.55 + iHash(vec2(lane, 3.1))), 0.3);
      if ((um < uw || um > W - uw) && W > 5.0 * uw) tone = 2.0;
      // a glint now and then in the sun
      if (lit > 0.5 && step(0.985, iHash(vec2(pix) * 0.37 + floor(t * 1.7))) > 0.5) tone = 6.0;
      // running into a snow bridge: in the shade under its lip (the water dips under it)
      float br = clamp((kind - 3.0) / 0.45, 0.0, 1.0);
      tone -= smoothstep(0.1, 0.45, br) * 1.5;
      // by night at or under the moonlit snow's value: the dashes come down to the snow's moonlit tones
      tone = mix(tone, min(tone - 1.5, 3.0), uNightK);
    }
    tone = clamp(tone, 0.0, 6.0);
    col = pal(uRampFall, tone, season);
    col *= mix(mix(uShadeTint, uSunTint, max(lit, 0.5)), rib ? vec3(0.36, 0.36, 0.5) : vec3(0.62, 0.68, 0.74), uNightK) + lampC * lampQ * 0.8;
  } else {
    // ---- ice: frozen streaks (bands a few centimetres wide fixed in the ice), clear dark patches, frost ----
    float band = floor(um / 0.075 + 0.5 * iHash(vec2(floor(v * 0.4), pseed)));
    float bh = iHash(vec2(band, pseed + 3.0));
    float streak = (bh - 0.5) * 1.1;
    // white streaks (air in the ice), broken along their length like frozen runs
    float white = step(0.8, bh) * step(0.35, iNoise2(vec2(band * 0.37, v * 1.6 + band)));
    // clear patches: the ice is glassy and dark (the rock behind it)
    float clear = smoothstep(0.62, 0.7, iNoise2(vec2(um * 1.4 + pseed, v * 0.35)));
    // the pillar's roundness: lighter on the side towards the light, a dark groove at its edges
    float round = (pu - 0.5);
    float edge = 1.0 - smoothstep(0.0, 0.18, min(pu, 1.0 - pu));
    float lv = 3.3 + ndl * 1.8 * lit + (uSkyAmt * 0.4) + streak * 0.7 - clear * 1.6 - edge * 1.1 - round * 0.6 - uNightK * 0.8;
    // frost on the last metre of each pillar and on the lip roll (snow lies on the top in winter)
    float frost = smoothstep(plen - 1.2, plen - 0.2, v) * step(v, 98.0) + (1.0 - smoothstep(0.08, 0.3, v));
    lv += frost * 1.2 + white * 2.0;
    lv = clamp(lv, 0.0, 7.0);
    float tone = floor(lv) + step(bay, floor(fract(lv) * 4.0 + 0.5) / 4.0 - 0.01);
    tone = min(tone, 7.0);
    col = pal(uRampIce, tone, season);
    if (frost > 0.5 && uSnow > 0.3 && v < 0.16 && N.y > 0.2) col = pal(uRampFrost, clamp(3.0 + lit * 1.5 + (bay - 0.5), 0.0, 5.0), season);
    // glassy highlights: a one-pixel bright line down each pillar's lit flank, and a few glints that twinkle
    float hl = abs(pu - 0.28) * pwid;
    float hiLine = step(hl, 0.6 * uw) * step(0.3, iNoise2(vec2(pseed * 3.0, v * 0.9))) * step(0.5, v);
    float glint = step(0.996, iHash(vec2(pix) * 0.71 + floor(t * 1.3 + iHash(vec2(pix)) * 4.0))) * lit;
    if (hiLine > 0.5 || glint > 0.5) col = pal(uRampIce, 7.0, season);
    // the wet ice right beside live water: a darker glassy pixel
    if (wetEdge > 0.5) col = pal(uRampIce, 2.0, season);
    vec3 tint = mix(uShadeTint, uSunTint, lit * 0.85 + 0.15);
    // ice keeps its pale blue at night (the moon on it), a near-neutral gain instead of the moon tint
    col *= mix(tint, vec3(0.6, 0.66, 0.78), uNightK) + lampC * lampQ * 1.1;
  }
  col = mix(col, vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), uWeatherGrey * 0.35);

  vec3 vn = normalize((viewMatrix * vec4(N, 0.0)).xyz);
  oColor = vec4(col, 0.0);
  oNormal = vec4(vn * 0.5 + 0.5, live > 0.5 ? 0.3 : 0.4);
}
`;

function makeIceMaterial() {
  const m = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      ...U,
      uRampIce: { value: ramp('mwater.ice') },
      uRampFall: { value: ramp('mwater.fall') },
      uRampFrost: { value: ramp('mwater.frost') },
      uFreeze: { value: 1 },
      uNightK: { value: 0 },
      uPil0: { value: Array.from({ length: MAX_P }, () => new THREE.Vector4()) },
      uPilN0: { value: 0 },
      uPil1: { value: Array.from({ length: MAX_P }, () => new THREE.Vector4()) },
      uPilN1: { value: 0 },
      uTrickle: { value: new THREE.Vector4(3, 0.1, 0.12, 0) },
    },
    side: THREE.DoubleSide,
  });
  m.name = 'water:ice';
  return m;
}

// ---------------------------------------------------------------------------------------------

export function buildFalls({ L, H, T, scene, plan, steam, stFall }) {
  const mat = makeIceMaterial();
  const UN = mat.uniforms;
  const group = new THREE.Group();
  group.name = 'water:falls';
  const F = L.FALL;

  // ---- the Frozen Fall ----
  const fall = buildCurtain(L, T, H, { name: 'fall', x: F.x, z: F.z, w: F.w, lenMid: 15, lenSide: 5.5, kind: 0, margin: 0.14, back: 0.9, pillar: 0.55, seed: 9101, bulge: 0.12 });
  const fallMesh = new THREE.Mesh(fall.geometry, mat);
  fallMesh.name = 'water:frozenFall';
  group.add(fallMesh);
  fall.pil.forEach((p, i) => UN.uPil0.value[i].set(p.u0, p.u1, p.len, 11 + i * 3.7));
  UN.uPilN0.value = fall.pil.length;
  const midU = (fall.mid.u0 + fall.mid.u1) / 2;
  UN.uTrickle.value.set(midU, 0.15, 0.14, 0);
  // the thread from the trickle's foot to the cloud sea
  const ft = fall.foot;
  const fallThread = new THREE.Mesh(buildThread(ft.x + F.nx * 0.05, ft.y + 0.1, ft.z + F.nz * 0.05, F.bottom - 8, F.nx, F.nz, 0.2, 2), mat);
  fallThread.name = 'water:fallThread';
  group.add(fallThread);
  // the live trickle along the icy runnel to the lip (a narrow ribbon on the ice). Look round 2 leftovers: it follows
  // the ground's meander (runnelAt(s).m across the plan's line, + to the left looking down the flow), runs under the
  // three snow bridges (sunk below the ground where runnelAt(s).bridge passes about a half, its last stretch before
  // each in the bridge's shade: the bridge rides in aIce.z as 3 + 0.45 * bridge), and over the last metre and a half
  // eases over to where the curtain's own trickle starts at the lip, so the two meet
  const runnelGeo = (() => {
    const pts = F.runnel;
    const pos = [], att = [], idx = [];
    let s = 0;
    const st = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      const n = Math.ceil(len / 0.25);
      for (let k = 0; k < n; k++) st.push({ x: ax + ((bx - ax) * k) / n, z: az + ((bz - az) * k) / n, dx: (bx - ax) / len, dz: (bz - az) / len, s: s + (len * k) / n });
      s += len;
    }
    const last = pts[pts.length - 1];
    st.push({ x: last[0] + F.nx * 0.3, z: last[1] + F.nz * 0.3, dx: F.nx, dz: F.nz, s: s + 0.3 });
    // the curtain's trickle at the lip (its centre at v 0, as the shader winds it), across the plan's line
    const lipC = midU + 0.14 * Math.sin(1.3) + 0.06 * Math.sin(0.4) - F.w / 2;
    st.forEach((q, i) => {
      const r = runnelAt(q.s);
      const w = 0.12 + 0.04 * Math.sin(q.s * 1.7);
      const wig = lerp(r.m, lipC, smoothstep(s - 1.6, s, q.s));
      const sink = smoothstep(0.45, 0.6, r.bridge) * 0.3;
      for (const sg of [-1, 1]) {
        const x = q.x - q.dz * (wig + sg * w), z = q.z + q.dx * (wig + sg * w);
        pos.push(x, H(x, z) + 0.05 - sink, z);
        att.push(sg < 0 ? 0 : 2 * w, q.s, 3 + 0.45 * r.bridge, 2 * w);
      }
      if (i > 0) {
        const a = (i - 1) * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aIce', new THREE.Float32BufferAttribute(att, 4));
    g.setIndex(idx);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  })();
  const runnelMesh = new THREE.Mesh(runnelGeo, mat);
  runnelMesh.name = 'water:runnel';
  group.add(runnelMesh);

  // ---- the stream's spill off the south rim ----
  const lip = plan.stream?.lip;
  let spill = null;
  if (lip) {
    // the lip on the rim itself (the stream ends a little inside it)
    const a = Math.atan2(lip.z - L.CENTRE.z, lip.x - L.CENTRE.x);
    const [rx, rz] = L.rimPoint(a);
    spill = buildCurtain(L, T, H, { name: 'spill', x: rx, z: rz, w: 0.95, lenMid: 4.8, lenSide: 1.6, kind: 1, margin: 0.08, back: 0.35, pillar: 0.3, seed: 9203, bulge: 0.04 });
    const m = new THREE.Mesh(spill.geometry, mat);
    m.name = 'water:spill';
    group.add(m);
    spill.pil.forEach((p, i) => UN.uPil1.value[i].set(p.u0, p.u1, p.len, 41 + i * 2.9));
    UN.uPilN1.value = spill.pil.length;
    const sf = spill.foot;
    const thr = new THREE.Mesh(buildThread(sf.x, sf.y + 0.1, sf.z, sf.y - 5, Math.cos(a), Math.sin(a), 0.1, 2), mat);
    thr.name = 'water:spillThread';
    group.add(thr);
    // steam off the spill as it goes over
    steam.add({ kind: 'point', x: rx, y: lip.y + 0.05, z: rz, spread: 0.3, rate: 1.6, size: 0.24, life: 0.8, tint: 0.4, cov: 0.8 });
    stFall.push({ x: rx, z: rz, k: 0.35 });
  }
  scene.add(group);

  // ---- drips, the trickle's spray freezing into glinting dust ----
  const ps = new Particles({ capacity: 260, lit: 0.6, name: 'water:drips' });
  scene.add(ps.points);
  const rng = new Rng(5151);
  const pale = rampLinear('mwater.fall', 5), mid = rampLinear('mwater.fall', 4), frost = rampLinear('mwater.icicle', 6), glint = rampLinear('mwater.icicle', 5);
  const EM = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, gravity: 9.8, drag: 0.05, life: 2, size: 1, color: pale, shape: 1, glow: 0, data: 0 };
  const sunTips = fall.tips.filter((p) => p.len > 3);
  let acc = 0, accSpray = 0, accTip = 0;

  const anchor = {
    x: F.x, z: F.z, top: F.top, bottom: F.bottom, w: F.w, nx: F.nx, nz: F.nz,
    trickle: { x: ft.x, y: ft.y, z: ft.z },
    tips: fall.tips.map((p) => ({ x: p.x, y: p.y, z: p.z, len: p.len })),
    spill: spill ? { x: spill.lip.x, z: spill.lip.z, foot: { ...spill.foot } } : null,
  };
  const zones = [
    { kind: 'waterfall', x: F.x, y: F.top - 4, z: F.z, r: 9, gain: 0.25 },
    ...(spill ? [{ kind: 'waterfall', x: spill.lip.x, y: plan.stream.lip.y - 2, z: spill.lip.z, r: 6, gain: 0.35 }] : []),
  ];

  return {
    group,
    anchor,
    zones,
    tris: fall.tris + (spill?.tris ?? 0),
    update(dt, t, k) {
      const freeze = smoothstep(0.1, 0.8, k.cold);
      UN.uFreeze.value = freeze;
      UN.uNightK.value = k.night;
      // drips down the trickle's thread, and from the spill's foot
      acc += dt * (14 + 30 * (1 - freeze));
      while (acc >= 1) {
        acc -= 1;
        const src = spill && rng.chance(0.35) ? spill.foot : ft;
        EM.x = src.x + rng.float(-0.08, 0.08); EM.y = src.y - rng.float(0, 3); EM.z = src.z + rng.float(-0.08, 0.08);
        EM.vx = rng.float(-0.1, 0.1); EM.vy = -rng.float(1, 3); EM.vz = rng.float(-0.1, 0.1);
        EM.gravity = 9.8; EM.drag = 0.05; EM.life = rng.float(0.8, 1.6); EM.size = 1; EM.shape = 1; EM.color = rng.chance(0.5) ? pale : mid;
        ps.emit(EM);
      }
      // the spray where the trickle leaves the ice: fine droplets that freeze into glinting dust and drift down
      accSpray += dt * 9;
      while (accSpray >= 1) {
        accSpray -= 1;
        EM.x = ft.x + rng.float(-0.25, 0.25); EM.y = ft.y + rng.float(-0.2, 0.3); EM.z = ft.z + rng.float(-0.25, 0.25);
        EM.vx = F.nx * rng.float(0.05, 0.4) + rng.float(-0.15, 0.15); EM.vy = rng.float(-0.25, 0.15); EM.vz = F.nz * rng.float(0.05, 0.4) + rng.float(-0.15, 0.15);
        EM.gravity = 0.25; EM.drag = 0.6; EM.life = rng.float(1.8, 3.6); EM.size = rng.chance(0.2) ? 3 : 1; EM.shape = EM.size > 1 ? 2 : 0; EM.color = rng.chance(0.5) ? frost : glint;
        ps.emit(EM);
      }
      // a drip off a pillar's tip now and then in the sun
      const sun = U.uSunAmt.value * (1 - k.night) * (U.uWeatherGrey.value < 0.3 ? 1 : 0.3);
      accTip += dt * sun * 2.2;
      while (accTip >= 1 && sunTips.length) {
        accTip -= 1;
        const p = sunTips[rng.int(0, sunTips.length - 1)];
        EM.x = p.x; EM.y = p.y - 0.05; EM.z = p.z; EM.vx = 0; EM.vy = -0.2; EM.vz = 0;
        EM.gravity = 9.8; EM.drag = 0.02; EM.life = 1.2; EM.size = 1; EM.shape = 0; EM.color = frost;
        ps.emit(EM);
      }
      ps.update(dt);
    },
  };
}
