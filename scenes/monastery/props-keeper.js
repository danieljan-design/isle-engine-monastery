import * as THREE from 'three';
import { U, makeMaterial } from '../../engine/material.js';
import { Particles } from '../../engine/particles.js';
import { Rng } from '../../engine/noise.js';
import { courtSnow } from './terrain-court.js';
import { PBuilder, lin } from './props-mat.js';
import { A, at, box, boxC, cyl, blob, lathe, pole } from './props-shapes.js';

// The keeper you never see (look round 3, enrichment 4). DESIGN says nobody is home but the lamps are kept; this shows
// it. Each dawn (env hour crossing 6) the keeper's morning is there, never the keeper:
//   - sandal prints in the courtyard's dusting from the dormitory's front door to the bell frame and back (a decal of
//     our own: the courtyard floor is stone, which world.prints never takes, so the prints are this module's)
//   - the gate stair swept: a strip down the middle of the top two flights and their landings, from the gate to the
//     middle flight's foot, a heap of sweepings beside the lower landing, the broom leaning on the gate's south pier
//   - a kettle steaming on a little iron stove by the kitchen's south-west corner (look round 4), its coals glowing at first
//   - a bowl of fresh feed in front of the hitching rail, eaten down through the morning
// All of it is a function of the clock (a still at 7 h shows them), cheap (one decal draw, a few small meshes, one
// particle draw for the steam) and wordless. They fade by the clock (prints by late morning, the strip by mid
// afternoon), sooner under falling snow (covered), and a print goes where any walker steps on it.
// A thing that appears or goes (a new morning's set, the kettle taken in, the broom put away) changes only while its
// spot is off the screen, or when the clock jumps (a set hour, a time-lapse), so it never pops in under the player's
// eyes; fades and the kettle's cooling run live.
//
// buildKeeper(ctx, M, R, kit, { rail }) -> { meshes, far, update(dt, wind), state(), at(h), anchors, stats() }
// (rail: the hitching rail's anchor from props-places; the bowl goes into the region merge, so build this before it)

const TAU = Math.PI * 2;
const DAWN = 6.0;
const sstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// ---- the decal (sandal prints and the swept strip): a multiply on the colour target, like terrain's prints --------

const VERT = /* glsl */ `
in vec4 aK; // kind (0 a sandal print, 1 a swept piece), side (-1 / 1), strength (0 gone .. 1), seed (0..1)
out vec2 vUv;
out vec4 vK;
out vec2 vSun;
out float vAsp;
out vec3 vW;
flat out float vLit;
uniform vec3 uSunDir;
uniform float uSunAmt;
uniform float uNight;
uniform float uPPU;
uniform sampler2D uShadowMap;
uniform mat4 uShadowMatrix;
uniform float uShadowOn;
uniform float uWeatherGrey;
void main() {
  vUv = vec2(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  if (aK.y < 0.0) vUv.x = -vUv.x;
  vK = aK;
  mat3 m = mat3(instanceMatrix);
  vec3 ax = normalize(m[0]), az = normalize(m[2]);
  vec2 s = vec2(dot(uSunDir, ax), dot(uSunDir, az));
  vSun = length(s) > 1e-4 ? normalize(s) : vec2(0.0, 1.0);
  if (aK.y < 0.0) vSun.x = -vSun.x;
  // zoomed out a print grows (wider more than longer) so the line of them stays a row of dots; the swept pieces tile
  float zo = max(uPPU, 1.0);
  vec2 grow = aK.x < 0.5 ? vec2(clamp(25.0 / zo, 1.0, 2.0), clamp(19.0 / zo, 1.0, 1.45)) : vec2(1.0);
  vAsp = length(m[2]) / max(length(m[0]), 1e-4) * grow.y / grow.x;
  vec4 wp = modelMatrix * instanceMatrix * vec4(position.x * grow.x, position.y, position.z * grow.y, 1.0);
  vW = wp.xyz;
  float lit = 1.0;
  if (uShadowOn > 0.5) {
    vec3 c = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz + vec3(0.0, 0.12, 0.0);
    vec4 sc = uShadowMatrix * vec4(c, 1.0);
    vec3 q = sc.xyz / sc.w;
    if (q.x > 0.0 && q.x < 1.0 && q.y > 0.0 && q.y < 1.0 && q.z < 1.0) {
      vec2 tx = vec2(1.0) / vec2(textureSize(uShadowMap, 0));
      float sum = 0.0;
      sum += step(q.z - 0.0015, texture(uShadowMap, q.xy + tx * vec2(-1.5, -0.5)).r);
      sum += step(q.z - 0.0015, texture(uShadowMap, q.xy + tx * vec2(1.5, 0.5)).r);
      sum += step(q.z - 0.0015, texture(uShadowMap, q.xy + tx * vec2(-0.5, 1.5)).r);
      sum += step(q.z - 0.0015, texture(uShadowMap, q.xy + tx * vec2(0.5, -1.5)).r);
      lit = sum * 0.25;
    }
  }
  vLit = lit * smoothstep(0.15, 0.6, uSunAmt) * (1.0 - uNight) * (1.0 - smoothstep(0.2, 0.6, uWeatherGrey));
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAG = /* glsl */ `
precision highp float;
layout(location = 0) out vec4 oColor;
layout(location = 1) out vec4 oNormal;
uniform float uPass;
uniform vec2 uPixOrigin;
uniform float uNight;
uniform float uPPU;
uniform float uPrints;
uniform float uStrip;
in vec2 vUv;
in vec4 vK;
in vec2 vSun;
in float vAsp;
in vec3 vW;
flat in float vLit;
float bayer4(ivec2 p) {
  int i = (p.y & 3) * 4 + (p.x & 3);
  int m[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
  return (float(m[i]) + 0.5) / 16.0;
}
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash(i), b = hash(i + vec2(1.0, 0.0)), c = hash(i + vec2(0.0, 1.0)), d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float ell(vec2 p, vec2 c, vec2 r) { return length((p - c) / r); }
void main() {
  if (uPass > 0.5) discard;
  ivec2 pix = ivec2(gl_FragCoord.xy) + ivec2(uPixOrigin);
  bool swept = vK.x > 0.5;
  // presence: the group's (the clock, the snow) and the piece's own (a scuff), each piece at its own point in the fade
  float f = (swept ? uStrip : uPrints) * step(0.001, vK.z);
  f = clamp(f * 1.35 - vK.w * 0.35, 0.0, 1.0);
  if (f <= 0.0 || bayer4(pix + ivec2(2, 1)) > f) discard;
  float lit = vLit;
  float str = vK.z;
  if (!swept) {
    // a sandal: a slim sole and a round heel, no waist (a boot's has one), a little narrower than a boot
    float d = min(ell(vUv, vec2(0.0, 0.26), vec2(0.86, 0.6)), ell(vUv, vec2(0.0, -0.6), vec2(0.72, 0.36)));
    float fw = clamp(fwidth(d), 0.02, 0.6);
    vec2 n = normalize(vec2(vUv.x * vAsp, vUv.y) + 1e-4);
    float sunSide = dot(n, vSun);
    if (d > 1.0) {
      // the pressed snow's lip on the sun's side, one art pixel, catching the light
      if (d > 1.0 + 1.25 * fw || sunSide < 0.2) discard;
      float b = 1.0 + (0.18 + 0.42 * lit) * str;
      oColor = vec4(b, b, b * 0.98, 1.0);
      oNormal = vec4(1.0);
      return;
    }
    // the courtyard's dusting is thin: a sandal presses through it to the flags, so the print's floor is the stone's
    // own dark warm grey (on the bare flags only a damp mark), with a darker lip on the sun's side
    float kf = mix(0.4, 0.3, lit);
    if (uNight > 0.5) kf = mix(kf, 0.42, uNight);
    float small = smoothstep(26.0, 12.0, uPPU);
    kf *= 1.0 - 0.15 * small;
    float edge = step(1.0 - 1.15 * fw, d);
    float nearSun = smoothstep(-0.05, 0.4, sunSide);
    float m = kf * (1.0 - edge * mix(0.1, 0.25, lit) * nearSun);
    m = mix(1.0, m, str);
    vec3 tint = mix(vec3(1.0), vec3(1.0, 0.93, 0.8), smoothstep(1.0, 0.5, m));
    oColor = vec4(m * tint, 1.0);
    oNormal = vec4(1.0);
    return;
  }
  // a swept piece: u across the strip (its core within 1, the quad 25% wider for the heaped edges), v along it
  float u = abs(vUv.x) * 1.25;
  float fwu = clamp(fwidth(vUv.x) * 1.25, 0.01, 0.5);
  // ragged edges, the same along the strip from piece to piece (world space)
  float edge = 0.8 + 0.2 * vnoise(vW.xz * 4.3 + vec2(vK.w * 3.0, 0.0));
  if (u > edge) {
    // the swept snow heaped along both edges: a one or two pixel lighter ridge
    if (u > edge + 1.6 * fwu) discard;
    float b = 1.0 + (0.18 + 0.4 * lit) * str;
    oColor = vec4(b, b, b * 0.985, 1.0);
    oNormal = vec4(1.0);
    return;
  }
  // the floor: the stone (or the trodden ground) under the snow, about the stone's own value; a few flecks of snow left
  // and faint broom streaks along the sweep
  float kf = mix(0.4, 0.33, lit);
  if (uNight > 0.5) kf = mix(kf, 0.42, uNight);
  float fleck = step(0.86, hash(vec2(pix) * 0.37 + floor(vW.xz * 2.0)));
  float streak = step(0.55, vnoise(vec2(dot(vW.xz, vec2(7.0, 0.0)), 0.0) + vec2(vUv.x * 9.0, 0.0)));
  float m = kf;
  m = mix(m, 1.0, 0.62 * fleck);
  m = mix(m, 1.0, 0.12 * streak * (1.0 - fleck));
  // the inner side of each ridge a touch darker (the ridge's shadow on the stone)
  m *= 1.0 - 0.1 * step(edge - 1.2 * fwu, u);
  m = mix(1.0, m, str);
  // stone: the blue of the snow taken out (the pads' blue-lilac comes out the treads' warm grey)
  vec3 tint = mix(vec3(1.0), vec3(1.0, 0.93, 0.78), smoothstep(1.0, 0.5, m) * step(m, 0.999));
  oColor = vec4(m * tint, 1.0);
  oNormal = vec4(1.0);
}
`;

function decalMaterial() {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      uPass: U.uPass, uPixOrigin: U.uPixOrigin, uSunDir: U.uSunDir, uSunAmt: U.uSunAmt, uNight: U.uNight, uPPU: U.uPPU,
      uWeatherGrey: U.uWeatherGrey, uShadowMap: U.uShadowMap, uShadowMatrix: U.uShadowMatrix, uShadowOn: U.uShadowOn,
      uPrints: { value: 0 }, uStrip: { value: 0 },
    },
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
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

// ---- shapes ------------------------------------------------------------------------------------------------------

/** a besom stood on its handle (the straw kept off the snow, as it is stored): along local +y from the handle's foot */
function broomShape(b, M, P) {
  // the handle, a little crooked, pale weathered wood
  b.add(pole([0, 0, 0], [0.014, 1.08, -0.012], 0.034, 5), M.weathered, P);
  // two dark bindings, then the straw flaring up, a few twigs sticking out of its top
  for (const y of [1.0, 1.1]) b.add(cyl(0.075, 0.075, 0.045, 8), M.wool, A(P, 0.012, y, -0.01));
  b.add(cyl(0.17, 0.065, 0.5, 8), M.straw, A(P, 0.012, 1.06, -0.01));
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU + 0.3;
    b.add(pole([Math.cos(a) * 0.11 + 0.012, 1.5, Math.sin(a) * 0.11], [Math.cos(a) * 0.2, 1.6, Math.sin(a) * 0.18], 0.015, 3), M.straw, P);
  }
}

/** a little iron stove on three stubby legs with a kettle on it; returns the spout's tip and the mouth (prop space) */
function stoveShape(b, M, P, ember) {
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU + 0.5;
    b.add(box(0.05, 0.07, 0.05), M.iron, A(P, Math.cos(a) * 0.12, 0, Math.sin(a) * 0.12, a));
  }
  b.add(lathe([[0, 0.06], [0.17, 0.06], [0.185, 0.1], [0.18, 0.25], [0.15, 0.28], [0.0, 0.28]], 9), M.iron, P);
  b.add(cyl(0.175, 0.175, 0.025, 9), M.iron, A(P, 0, 0.265, 0));
  // the mouth: a dark notch with the coals in it (the ember material glows by the keeper's heat)
  b.add(boxC(0.14, 0.09, 0.03), M.iron, A(P, 0, 0.15, 0.175));
  b.add(boxC(0.11, 0.06, 0.02), ember, A(P, 0, 0.145, 0.182));
  // the kettle: a squat dented copper-brown body, an iron lid, a knob, a spout and an arched handle
  const K = A(P, 0, 0.29, 0);
  b.add(lathe([[0, 0], [0.11, 0], [0.15, 0.05], [0.148, 0.12], [0.1, 0.17], [0.0, 0.17]], 10), M.bronze, K);
  b.add(cyl(0.075, 0.085, 0.025, 8), M.iron, A(K, 0, 0.165, 0));
  b.add(blob(0.028, { detail: 0 }), M.iron, A(K, 0, 0.2, 0));
  b.add(pole([0.12, 0.06, 0], [0.24, 0.15, 0.0], 0.022, 5), M.bronze, K);
  b.add(pole([-0.1, 0.15, 0], [-0.05, 0.27, 0], 0.013, 4), M.iron, K);
  b.add(pole([-0.05, 0.27, 0], [0.05, 0.27, 0], 0.013, 4), M.iron, K);
  b.add(pole([0.05, 0.27, 0], [0.1, 0.15, 0], 0.013, 4), M.iron, K);
  return { spout: [0.24, 0.29 + 0.15, 0], mouth: [0, 0.15, 0.19] };
}

/** a turned wooden bowl, about 0.5 m across */
function bowlShape(b, M, P) {
  b.add(lathe([[0, 0], [0.16, 0], [0.24, 0.05], [0.26, 0.12], [0.235, 0.125], [0.21, 0.06], [0.0, 0.05]], 11), M.board, P);
}

/** the feed in the bowl: hay and grain heaped, about full at s 1 */
function feedShape(b, M, P) {
  b.add(blob(0.2, { detail: 1, lump: 0.25, seed: 77, squash: 0.45 }), M.hay, A(P, 0, 0.07, 0));
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * TAU + 0.2;
    const r = 0.08 + (i % 3) * 0.04;
    b.add(boxC(0.012, 0.012, 0.16), M.hay, A(P, Math.cos(a) * r, 0.12 + (i % 2) * 0.02, Math.sin(a) * r, a + 0.6, 1, 0.3, 0.2));
  }
}

// ---- the module ----------------------------------------------------------------------------------------------------

export function buildKeeper(ctx, M, R, kit, { rail = null } = {}) {
  const { scene, world, env, rig, layout: L } = ctx;
  const BA = ctx.modules?.buildings?.anchors || null;
  const rng = new Rng(6060);
  const H = (x, z) => (ctx.modules?.terrain?.heightAt ? ctx.modules.terrain.heightAt(x, z) : L.height(x, z));

  // ---- the decal: the prints first, then the swept strip's pieces ----
  const items = []; // { x, y, z, ry, rx, rz, kind, side, str, seed, nrm }
  // the keeper's walk: out of the dormitory's front door, across the dusting to the bell frame, a pause, and back by a
  // slightly different line (sandals: short steps)
  const door = BA?.doors?.dormFront || { x: -5.1, z: 0 };
  const frame = { x: 2.2, z: -1.6 };
  // (out along the dusting in front of the dormitory and through the patch south-west of the frame, back more directly)
  const OUT = [[door.x + 0.15, door.z + 0.05], [-3.4, 0.4], [-1.6, 0.35], [0.4, 0.3], [1.3, 0.15], [frame.x - 0.42, frame.z + 0.62]];
  const BACK = [[frame.x - 0.72, frame.z + 0.4], [0.5, -0.35], [-1.6, -0.05], [-3.5, -0.12], [door.x + 0.15, door.z - 0.2]];
  const walk = (pts, phase) => {
    const step = 0.31;
    let side = phase;
    let carry = 0.05;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      const dx = (bx - ax) / len, dz = (bz - az) / len;
      for (let s = carry; s < len; s += step) {
        const px = ax + dx * s + dz * side * 0.085, pz = az + dz * s - dx * side * 0.085;
        const ry = Math.atan2(dx, dz) + rng.float(-0.1, 0.1) + side * 0.06;
        items.push({ x: px, z: pz, ry, kind: 0, side, rx: 0.068, rz: 0.14 });
        side = -side;
        carry = s + step - len;
      }
    }
    return side;
  };
  walk(OUT, 1);
  // standing at the frame: both feet side by side, facing it
  {
    const [sx, sz] = OUT[OUT.length - 1];
    const ry = Math.atan2(frame.x - sx, frame.z - sz);
    for (const side of [-1, 1]) items.push({ x: sx + Math.cos(ry) * side * 0.11, z: sz - Math.sin(ry) * side * 0.11, ry, kind: 0, side, rx: 0.068, rz: 0.14 });
  }
  walk(BACK, -1);
  const nPrints = items.length;
  for (const it of items) {
    // a print reads where the courtyard's dusting lies, faintly (a damp mark) on the bare flags
    it.str = 0.42 + 0.58 * Math.min(1, courtSnow(it.x, it.z) * 1.4);
    it.y = H(it.x, it.z) + 0.03;
    it.seed = rng.next();
  }

  // the swept strip: the gate path's top two flights (each tread's snow pad), the flat top to the gate and the landings
  // between, down to the middle flight's foot
  const gateFlights = (L.STAIRS || []).filter((f) => f.path === 'gate').sort((a, b) => b.seg - a.seg).slice(0, 2);
  const gatePath = (L.PATHS || []).find((p) => p.name === 'gate');
  const sweptFrom = gateFlights.length ? Math.min(...gateFlights.map((f) => f.seg)) : 99;
  const sweepHW = 0.56; // (a tread is about 2.3 m wide: the middle half swept, snow banked either side)
  for (const f of gateFlights) {
    for (const t of f.treads) {
      // the pad covers the tread's back four fifths, its top about 5 cm over the stone
      const depth = t.hd * 2 + 0.03;
      const along = 0.11 * depth;
      const off = rng.float(-0.05, 0.05);
      const sx = Math.sin(t.ry), sz = Math.cos(t.ry);
      items.push({
        x: t.x + sx * along + sz * off, z: t.z + sz * along - sx * off, y: t.y + 0.058, ry: t.ry + rng.float(-0.03, 0.03),
        kind: 1, side: 1, rx: sweepHW * 1.25, rz: 0.39 * depth, flat: true, str: 1, seed: rng.next(),
      });
    }
  }
  if (gatePath) {
    // the flat stretches from the gate down to the middle flight's foot (segments after it that are no flight)
    const flightSegs = new Set((L.STAIRS || []).filter((f) => f.path === 'gate').map((f) => f.seg));
    for (let i = sweptFrom; i < gatePath.pts.length - 1; i++) {
      if (flightSegs.has(i)) continue;
      const [ax, az] = gatePath.pts[i], [bx, bz] = gatePath.pts[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      const n = Math.max(1, Math.round(len / 0.5));
      const dx = (bx - ax) / len, dz = (bz - az) / len;
      for (let k = 0; k < n; k++) {
        const s = (k + 0.5) * (len / n);
        const x = ax + dx * s, z = az + dz * s;
        // keep off the treads (the flights' ends overlap the landings a little) and out of the courtyard (its lanes are
        // swept already)
        if (L.stairAt(x, z) !== null || x < 14.4) continue;
        items.push({ x, z, y: H(x, z) + 0.03, ry: Math.atan2(dx, dz), kind: 1, side: 1, rx: sweepHW * 1.25, rz: (len / n) / 2 + 0.01, str: 0.9, seed: rng.next() });
      }
    }
  }
  const nAll = items.length;

  const geom = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  const aK = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, nAll) * 4), 4);
  geom.setAttribute('aK', aK);
  const mat = decalMaterial();
  const decal = new THREE.InstancedMesh(geom, mat, Math.max(1, nAll));
  decal.name = 'mprops:keeper:decal';
  decal.renderOrder = -1;
  const _m = new THREE.Matrix4(), _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();
  items.forEach((it, i) => {
    const n = it.flat ? [0, 1, 0] : L.normalAt(it.x, it.z, 0.3);
    _y.set(n[0], n[1], n[2]);
    _z.set(Math.sin(it.ry), 0, Math.cos(it.ry));
    _z.addScaledVector(_y, -_z.dot(_y)).normalize();
    _x.crossVectors(_y, _z).normalize();
    _m.set(_x.x * it.rx, _y.x, _z.x * it.rz, it.x, _x.y * it.rx, _y.y, _z.y * it.rz, it.y, _x.z * it.rx, _y.z, _z.z * it.rz, it.z, 0, 0, 0, 1);
    decal.setMatrixAt(i, _m);
    aK.array.set([it.kind, it.side < 0 ? -1 : 1, it.str, it.seed], i * 4);
  });
  decal.count = nAll;
  decal.instanceMatrix.needsUpdate = true;
  decal.computeBoundingSphere();
  scene.add(decal);
  const printAlive = new Uint8Array(nPrints).fill(1);
  const resetPrints = () => {
    printAlive.fill(1);
    for (let i = 0; i < nPrints; i++) aK.array[i * 4 + 2] = items[i].str;
    aK.needsUpdate = true;
  };

  // ---- the broom, leaning on the gate's south pier (its outer face, the side the default view and the stair see) ----
  const pieces = [];
  const piece = (name, fn, anchor) => {
    const b = new PBuilder();
    const extra = fn(b);
    const g = b.build({ name: `mprops:keeper:${name}` });
    g.visible = false;
    scene.add(g);
    const p = { name, group: g, anchor, shown: false, extra };
    pieces.push(p);
    return p;
  };
  const gate = BA?.doors?.gate || { x: 14, z: 4 };
  const bx = gate.x + 1.05, bz = gate.z + 1.95;
  const broom = piece('broom', (b) => {
    // the handle's foot about half a metre out from the pier's face, the straw resting against it about 1.4 m up
    const lean = Math.asin(0.4 / 1.5);
    broomShape(b, M, at(bx, H(bx, bz) - 0.02, bz, -Math.PI / 2, 1, lean, 0.06));
  }, [bx, H(bx, bz) + 0.7, bz]);
  broom.collider = kit.collide({ x: bx - 0.15, z: bz, r: 0.16, enabled: false });

  // a heap of sweepings beside the middle flight's foot (the landing at its bottom), off the path
  const lowEnd = gatePath ? gatePath.pts[Math.max(0, sweptFrom)] : [19.6, 11.6];
  let heap = null;
  {
    const nx = lowEnd[0], nz = lowEnd[1];
    const [hx, hz] = kit.clear(nx + 0.4, nz + 1.0, 0.25);
    const g = blob(1, { detail: 2, lump: 0.22, seed: 61, squash: 1 });
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, Math.max(p.getY(i), -0.12));
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, M.drift);
    mesh.name = 'mprops:keeper:heap';
    mesh.position.set(hx, H(hx, hz) - 0.05, hz);
    mesh.scale.set(0.42, 0.2, 0.32);
    mesh.rotation.y = 0.6;
    const grp = new THREE.Group();
    grp.add(mesh);
    grp.visible = false;
    scene.add(grp);
    heap = { name: 'heap', group: grp, anchor: [hx, H(hx, hz) + 0.2, hz], shown: false };
    pieces.push(heap);
  }

  // ---- the kettle on its stove, in the courtyard by the kitchen's south-west corner ----
  // Look round 4 (R4-P1): it stood on the kitchen's west doorstep, behind the kitchen from the default view (az 45)
  // and seen only from az 315. Now it stands on the paving just out from the kitchen's south-west corner, south of the
  // water barrels and pots there (props-places.js), where az 45 and the courtyard's play views see it (further east
  // the gate's roof hides the gable's foot from az 45).
  const KS = L.SITES?.kitchen || { x: 9.5, z: -2.5, w: 7, d: 6 };
  // (the kitchen faces west, ry -90 degrees: its width runs along world z, so the south gable is at z + w / 2, its
  // west face at x - d / 2)
  const [kx, kz] = kit.clear(KS.x - KS.d / 2 - 1.15, KS.z + KS.w / 2 + 2.0, 0.3);
  const ky = H(kx, kz) - 0.01;
  const ember = makeMaterial({ ramp: 'mprops.ember', grain: 0.15, snow: 0, wet: 0, emissive: [1.3, 0.42, 0.1], emissiveDay: 0, emissiveNight: 0, glow: 1.2, outline: 0.3, lift: 0.1, sunK: 0.2, lampK: 0.3 });
  let spout = null, mouthW = null;
  const kettle = piece('kettle', (b) => {
    // the stove's mouth to the south-east, towards the default view, the kettle's spout with it
    const P = at(kx, ky, kz, Math.PI / 4);
    const o = stoveShape(b, M, P, ember);
    const v = new THREE.Vector3(...o.spout).applyMatrix4(P);
    spout = [v.x, v.y, v.z];
    const w = new THREE.Vector3(...o.mouth).applyMatrix4(P);
    mouthW = [w.x, w.y, w.z];
  }, [kx, ky + 0.3, kz]);
  kettle.collider = kit.collide({ x: kx, z: kz, r: 0.16, enabled: false });

  // ---- the feed bowl at the hitching rail (the bowl stays; the feed is filled at dawn and eaten down) ----
  let feed = null;
  if (rail) {
    const c = Math.cos(rail.ry), s = Math.sin(rail.ry);
    // in front of the rail (the pasture's side, towards the default camera), by its east post, where the yaks tied to
    // the rail can reach it
    let fx = rail.x + s * 0.62 + c * 0.95, fz = rail.z + c * 0.62 - s * 0.95;
    [fx, fz] = kit.clear(fx, fz, 0.6);
    const fy = H(fx, fz);
    bowlShape(kit.b(fx, fz), M, at(fx, fy - 0.02, fz, 0.4));
    kit.pool({ x: fx, z: fz, rx: 0.32, rz: 0.3, lean: 0.12, strength: 0.6 });
    kit.collide({ x: fx, z: fz, r: 0.26 });
    const b = new PBuilder();
    feedShape(b, M, at(0, 0, 0));
    const g = b.build({ name: 'mprops:keeper:feed' });
    g.position.set(fx, fy - 0.02, fz);
    g.visible = false;
    scene.add(g);
    feed = { name: 'feed', group: g, anchor: [fx, fy + 0.1, fz], shown: false, level: 0 };
    pieces.push(feed);
  }

  // ---- the kettle's steam ----
  const steam = new Particles({ capacity: 110, lit: 1, name: 'mprops:keeper:steam' });
  scene.add(steam.points);
  const C = { s0: lin('#e4e6ec'), s1: lin('#c9ccd5'), s2: lin('#a9adb9') };
  let steamAcc = 0;
  const srng = new Rng(808);
  const emitSteam = (k, dt) => {
    if (!spout) return;
    steamAcc += dt * (1.6 + 4.5 * k);
    // puffs a few art pixels across whatever the zoom (two or three at play zoom), off the spout, spreading and curling
    // as they rise and lean away with the wind
    const px = Math.max(1, Math.round(0.07 * (U.uPPU.value || 13)));
    while (steamAcc >= 1) {
      steamAcc -= 1;
      steam.emit({
        x: spout[0] + srng.float(-0.03, 0.03), y: spout[1] + 0.03, z: spout[2] + srng.float(-0.03, 0.03),
        vx: srng.float(-0.09, 0.09), vy: 0.2 + 0.22 * k + srng.float(0, 0.12), vz: srng.float(-0.09, 0.09),
        life: 1.5 + 1.5 * k + srng.float(0, 0.9), size: srng.next() < 0.45 ? px + 1 : px, color: C.s0, glow: 0, gravity: -0.04, drag: 0.9,
        data: srng.float(0, TAU),
      });
    }
  };
  let windNow = null;
  const steamStep = (p, i, dt) => {
    const a = p.age / p.life;
    const wd = windNow?.dir, ws = windNow ? windNow.strength(p.y) : env.windStrength;
    const wx = wd ? wd.x : env.wind.x, wz = wd ? wd.z : env.wind.y;
    const ph = p.data || 0;
    // the wind leans it over (more as it rises out of the doorway's lee), and each puff curls on its own
    const lean = ws * (0.35 + 0.9 * a);
    p.vx += (wx * lean + Math.sin(p.age * 2.6 + ph) * 0.22) * dt;
    p.vz += (wz * lean + Math.cos(p.age * 2.2 + ph * 1.3) * 0.22) * dt;
    if (a > 0.35) p.color(a > 0.7 ? C.s2 : C.s1);
    if (a > 0.6 && p.size > 1 && p.size > (a > 0.82 ? 1 : 2)) p.size = p.size - 1;
  };

  // ---- the clock ----
  // hours since this morning's dawn (0..24)
  const since = (h) => (((h - DAWN) % 24) + 24) % 24;
  /** what the clock says should be there at hour h (before snow and scuffs) */
  const plan = (h) => {
    const s = since(h);
    return {
      prints: s < 2.5 ? 1 : 1 - sstep(2.5, 5.0, s), // fresh till about 8.5 h, gone by 11 h
      strip: s < 5 ? 1 : 1 - sstep(5, 9, s), // till 11 h, gone by 15 h
      broom: s < 13.5, // put away at dusk (19.5 h)
      heap: s < 13,
      kettle: s < 4.5, // taken in at 10.5 h
      steam: s < 1.5 ? 1 : 1 - sstep(1.5, 3.0, s), // it cools: no steam by 9 h
      heat: 1 - sstep(0.2, 2.0, s), // the stove's coals
      feed: s < 6.5 ? 1 - sstep(0.5, 6.5, s) * 0.92 : 0.08 * (1 - sstep(6.5, 9, s)), // eaten down by midday
      fresh: s < 13.5, // a morning's set is out (the prints, the strip, the feed's refill belong to it)
    };
  };
  // falling snow covers the prints and the strip: cover rate per game hour by the weather's weights
  const coverRate = () => {
    const w = env.weights || {};
    return 0.9 * (w.snow || 0) + 0.5 * (w.rain || 0) + 2.2 * (w.storm || 0) + 4.0 * (w.whiteout || 0);
  };
  const st = { h: null, cover: 0, morning: false, prints: 0, strip: 0, steam: 0, heat: 0, feed: 0, scuffed: 0 };
  const _v = new THREE.Vector3();
  const onScreen = (p) => {
    if (!rig?.camera) return false;
    _v.set(p[0], p[1], p[2]).project(rig.camera);
    return Math.abs(_v.x) < 1.2 && Math.abs(_v.y) < 1.2 && _v.z > -1 && _v.z < 1;
  };
  // the court's anchor (the prints' middle) and the strip's: a new morning's set changes only off screen
  const printsAnchor = [(-5.1 + 2.2) / 2, 15.4, -0.6];
  const stripAnchor = gateFlights.length ? [gateFlights[0].treads[gateFlights[0].treads.length >> 1].x, gateFlights[0].treads[gateFlights[0].treads.length >> 1].y, gateFlights[0].treads[gateFlights[0].treads.length >> 1].z] : [20, 12, 4];
  const set = (p, on) => {
    p.shown = on;
    p.group.visible = on && !far;
    if (p.collider) p.collider.enabled = on;
  };
  let far = false;

  // a print goes where a walker steps on it
  world.on?.((type, d) => {
    if ((type !== 'step' && type !== 'land') || !d || !Number.isFinite(d.x) || !st.morning) return;
    if (d.x < -6.5 || d.x > 3.5 || d.z < -3 || d.z > 1.5) return;
    let n = 0;
    for (let i = 0; i < nPrints; i++) {
      if (!printAlive[i]) continue;
      const it = items[i];
      if ((it.x - d.x) ** 2 + (it.z - d.z) ** 2 < 0.3 * 0.3) {
        printAlive[i] = 0;
        aK.array[i * 4 + 2] = 0;
        n++;
      }
    }
    if (n) {
      st.scuffed += n;
      aK.needsUpdate = true;
    }
  });

  const update = (dt) => {
    const h = env.hour;
    const dh = st.h === null ? 0 : ((h - st.h + 36) % 24) - 12;
    const jump = st.h === null || !env.running || !!env.hourTween || Math.abs(dh) > 0.2;
    const crossed = st.h !== null && !jump && since(st.h) > since(h); // passed this dawn running
    st.h = h;
    const P = plan(h);
    const rate = coverRate();
    if (jump) st.cover = Math.min(1, rate * since(h));
    else st.cover = Math.min(1, st.cover + rate * (dt / (Math.max(1, env.dayMinutes || 20) * 60 / 24)));
    const snowy = (env.snowCover ?? 1) > 0.3;

    // a new morning's set (or the old one gone): the prints and the strip come together, changed only off screen
    const want = P.fresh;
    if (want !== st.morning && (jump || (!onScreen(printsAnchor) && !onScreen(stripAnchor)))) {
      st.morning = want;
      if (want) {
        resetPrints();
        st.scuffed = 0;
        if (!jump) st.cover = 0;
      }
    } else if (crossed && st.morning && !onScreen(printsAnchor) && !onScreen(stripAnchor)) {
      resetPrints();
      st.cover = 0;
    }
    st.prints = st.morning && snowy ? P.prints * (1 - st.cover) : 0;
    st.strip = st.morning && snowy ? P.strip * (1 - Math.min(1, st.cover * 0.85)) : 0;
    mat.uniforms.uPrints.value = st.prints;
    mat.uniforms.uStrip.value = st.strip;
    decal.visible = !far && (st.prints > 0.01 || st.strip > 0.01);

    // the things: each changes only while its spot is off the screen (or the clock jumped)
    const flip = (p, on) => {
      if (p.shown !== on && (jump || !onScreen(p.anchor))) set(p, on);
    };
    flip(broom, P.broom);
    if (heap) flip(heap, P.heap && snowy);
    flip(kettle, P.kettle);
    if (feed) {
      // refilled with the morning (off screen), eaten down by the clock while it is there
      const full = P.feed;
      if (jump) feed.level = full;
      else if (full > feed.level + 0.05) {
        if (!onScreen(feed.anchor)) feed.level = full;
      } else feed.level = full;
      const on = feed.level > 0.02;
      if (feed.shown !== on) set(feed, on);
      const k = Math.max(0.02, feed.level);
      feed.group.scale.set(0.55 + 0.45 * k, Math.max(0.05, k), 0.55 + 0.45 * k);
      feed.group.position.y = feed.anchor[1] - 0.12 - (1 - k) * 0.03;
      st.feed = feed.level;
    }
    // the kettle: steaming and its coals glowing while it is out
    const out = kettle.shown;
    st.steam = out ? P.steam : 0;
    st.heat = out ? P.heat : 0;
    ember.uniforms.uEmissiveDay.value = 0.9 * st.heat;
    ember.uniforms.uEmissiveNight.value = 0.6 * st.heat;
    if (jump) {
      steam.clear();
      if (st.steam > 0.02 && !far) for (let i = 0; i < 45; i++) {
        emitSteam(st.steam, 1 / 30);
        steam.update(1 / 30, steamStep);
      }
    } else if (st.steam > 0.02 && !far) {
      emitSteam(st.steam, dt);
      steam.update(dt, steamStep);
    } else if (steam.count) steam.update(dt, steamStep);
    steam.points.visible = !far;
  };

  return {
    meshes: [decal, steam.points, ...pieces.map((p) => p.group)],
    get far() {
      return far;
    },
    set far(v) {
      far = !!v;
      for (const p of pieces) p.group.visible = p.shown && !far;
    },
    update(dt, wind) {
      windNow = wind && typeof wind.strength === 'function' ? wind : null;
      update(dt);
    },
    /** what is out now */
    state: () => ({
      hour: +env.hour.toFixed(2), morning: st.morning, prints: +st.prints.toFixed(3), strip: +st.strip.toFixed(3), cover: +st.cover.toFixed(3),
      broom: broom.shown, heap: !!heap?.shown, kettle: kettle.shown, steam: +st.steam.toFixed(2), heat: +st.heat.toFixed(2),
      feed: +st.feed.toFixed(2), scuffed: st.scuffed, steamParticles: steam.count,
    }),
    /** what the clock alone says at hour h */
    at: (h) => plan(h),
    anchors: { prints: printsAnchor, strip: stripAnchor, broom: broom.anchor, kettle: kettle.anchor, mouth: mouthW, spout, feed: feed?.anchor || null, heap: heap?.anchor || null },
    stats: () => ({ prints: nPrints, swept: nAll - nPrints, draws: 1 + 1 + pieces.reduce((n, p) => n + p.group.children.length, 0) }),
  };
}

