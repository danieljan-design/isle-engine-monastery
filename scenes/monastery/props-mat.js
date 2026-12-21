import * as THREE from 'three';
import { makeMaterial, makeVaryingMaterial } from '../../engine/material.js';
import { defineRamp, hasRamp } from '../../engine/palette.js';
import { Builder, merge, instances } from '../../engine/geo.js';

// Props (the Snow Monastery): colour ramps, materials and the merging helpers the props-*.js builders share.
// Ramps are named `mprops.*` so they never clash with Homestead's `props.*`. Materials come in pairs (two ramps with
// the same light rules in one varying material, picked by the vertex colour's blend), so the merged regions stay at a
// handful of draw calls each. Snow settles on every upward face by itself (the engine's snow cover, `snow: 1`).

let defined = false;
export function defineRamps() {
  if (defined) return;
  defined = true;
  // ---- timber: dark red-brown beams and posts, grey weathered boards, bark and end grain ----
  defineRamp('mprops.timber', ['#24191a', '#33221f', '#462c26', '#5c382e', '#724536', '#88543f']);
  defineRamp('mprops.weathered', ['#272222', '#36302d', '#4a413a', '#5e5248', '#736456', '#887765']);
  defineRamp('mprops.bark', ['#211a17', '#2e231e', '#3e2f27', '#503d31', '#634c3b', '#755b46']);
  defineRamp('mprops.endgrain', ['#3a2b1e', '#56402b', '#735839', '#8f7049', '#a8875b', '#bd9d70']);
  // ---- paint: deep red, ochre, teal, gold (window frames, the bell wheel's bands, lantern roofs, finials) ----
  defineRamp('mprops.red', ['#2a1215', '#41181c', '#5c1f22', '#78292a', '#923632', '#a9473d']);
  defineRamp('mprops.ochre', ['#36270f', '#523b16', '#70521d', '#8e6a26', '#a88234', '#bd984a']);
  defineRamp('mprops.teal', ['#122628', '#193638', '#22494a', '#2e5d5b', '#3c716b', '#4f857c']);
  defineRamp('mprops.gold', ['#2b1d0d', '#4a3413', '#6e4f1b', '#946d26', '#b78c37', '#d2ab55']);
  // ---- stone and metal ----
  defineRamp('mprops.stone', ['#25262d', '#30313a', '#3c3e47', '#4a4c55', '#585a62', '#67686f', '#76777e']);
  defineRamp('mprops.slate', ['#1c1e26', '#252832', '#30343f', '#3c414e', '#4a505f', '#596071']);
  // the cairns' stones: a lighter warm grey and a pale granite, so a snowy heap of them never reads as a dark pine
  defineRamp('mprops.cairn', ['#34343a', '#45454b', '#58575d', '#6b6a6f', '#7f7d81', '#929094']);
  defineRamp('mprops.cairnPale', ['#3c3b3f', '#504e52', '#656267', '#7a777b', '#8f8b8e', '#a3a0a1']);
  // dry straw and an old blanket out of the snow (the yeti's nest, under the cave's roof). The nest's hay is a muted,
  // greyed straw (look round 1: the plain straw read as a saturated yellow plate in the dark mouth); props.js also
  // lowers the pair's light at night so it sits under the moonlit snow
  defineRamp('mprops.hay', ['#2a2520', '#3f372b', '#574c38', '#6e6248', '#837559', '#95876a']);
  defineRamp('mprops.blanket', ['#2c1719', '#432123', '#5b2d2c', '#743c36', '#8b4e43', '#9f6352']);
  defineRamp('mprops.iron', ['#17181c', '#1f2126', '#2a2c33', '#363a42', '#454a53', '#575d67']);
  // bell bronze: a warm brown with a dull gold shine on the lit shoulder
  defineRamp('mprops.bronze', ['#211912', '#34271a', '#4d3a23', '#6a512e', '#88693a', '#a3824a', '#bc9c5f']);
  // ---- clay, cloth, straw, ice ----
  defineRamp('mprops.clay', ['#33190f', '#51281b', '#703826', '#904a30', '#aa5f3d', '#bf7a54']);
  defineRamp('mprops.cream', ['#45423f', '#5f5a55', '#7d766d', '#9a9286', '#b3ab9b', '#c5bdab']);
  defineRamp('mprops.wool', ['#2a211c', '#3b2e25', '#504031', '#67533f', '#7e684f', '#937c60']);
  defineRamp('mprops.straw', ['#352a19', '#514324', '#706031', '#8f7c40', '#a99552', '#bda96a']);
  defineRamp('mprops.ice', ['#2a4554', '#355465', '#436777', '#567c8b', '#6c919e', '#86a7b2', '#9fbcc4']);
  defineRamp('mprops.rope', ['#2d241c', '#43372a', '#5d4d3b', '#78664e', '#917d62']);
  // turnips: violet shoulders and cream roots; their tops a dark winter green
  defineRamp('mprops.turnip', ['#2c1a2b', '#462644', '#62385c', '#835474', '#a37d93', '#c0a9b2']);
  defineRamp('mprops.leaf', ['#16211c', '#1f2f26', '#2a3f31', '#374f3c', '#466049', '#587157']);
  // lantern glass (a dim warm pane by day; the emissive lights it), embers
  defineRamp('mprops.glass', ['#27201e', '#45362a', '#715933', '#a38143', '#cca85c', '#e4cb85']);
  defineRamp('mprops.ember', ['#29120e', '#5a1c10', '#9b3314', '#dd5f1c', '#ff9f40']);
  // snow drifts at the feet of things: the terrain's deep-snow tones (mterrain.snow), so a drift melts into the ground
  defineRamp('mprops.drift', ['#3d4664', '#4d5777', '#646e8f', '#7d87a8', '#8a94b4', '#a3adc8', '#c1c8dc', '#d4d9e4']);
  // ---- the prayer flags: five muted cloth colours (blue, white, red, green, yellow), plain, faded by the weather ----
  defineRamp('mprops.flagBlue', ['#18213a', '#212e50', '#2c3d68', '#3a5080', '#4b6494', '#5f79a6']);
  defineRamp('mprops.flagWhite', ['#4a4b54', '#66676f', '#86868c', '#a3a2a5', '#bdbab6', '#cfcbc3']);
  defineRamp('mprops.flagRed', ['#2c1317', '#47191e', '#672226', '#87302f', '#a14239', '#b55747']);
  defineRamp('mprops.flagGreen', ['#15251d', '#1e3527', '#2a4832', '#385d3d', '#4a724a', '#5f875a']);
  defineRamp('mprops.flagYellow', ['#3a2c12', '#574418', '#785e1f', '#977829', '#b19035', '#c4a448']);
}

/** the five flag colours in their order along a line: [material key, blend] for the three flag materials */
export const FLAG_COLOURS = [
  ['flagBW', 0], // blue
  ['flagBW', 1], // white
  ['flagRG', 0], // red
  ['flagRG', 1], // green
  ['flagY', 0], // yellow
];

let mats = null;
/** All prop materials (cached; identical option objects share one material). */
export function propMats() {
  if (mats) return mats;
  defineRamps();
  const P2 = (o) => makeVaryingMaterial(o);
  // paired materials: two ramps with the same light rules, the blend picks one per vertex
  const pairs = {
    wood: P2({ ramp: 'mprops.timber', ramp2: 'mprops.weathered', grain: 0.4, pattern: 'streaks', patternSize: [0.26, 0.9], patternAmt: 0.32, sunK: 0.5, skyK: 0.22 }),
    boards: P2({ ramp: 'mprops.weathered', ramp2: 'mprops.timber', grain: 0.35, pattern: 'planks', patternSize: [2.0, 0.16], patternAmt: 0.7 }),
    logs: P2({ ramp: 'mprops.bark', ramp2: 'mprops.endgrain', grain: 0.5, mottle: 0.3, mottleScale: 7 }),
    paint: P2({ ramp: 'mprops.red', ramp2: 'mprops.ochre', grain: 0.3, sunK: 0.55, skyK: 0.22 }),
    paint2: P2({ ramp: 'mprops.teal', ramp2: 'mprops.gold', grain: 0.28, sunK: 0.58, skyK: 0.22 }),
    stone: P2({ ramp: 'mprops.stone', ramp2: 'mprops.slate', grain: 0.45, mottle: 0.4, mottleScale: 3, flat: true, sunK: 0.55, skyK: 0.24 }),
    metal: P2({ ramp: 'mprops.iron', ramp2: 'mprops.bronze', grain: 0.22, sunK: 0.6, skyK: 0.2 }),
    clay: P2({ ramp: 'mprops.clay', ramp2: 'mprops.cream', grain: 0.32, sunK: 0.55, skyK: 0.22 }),
    cloth: P2({ ramp: 'mprops.wool', ramp2: 'mprops.straw', grain: 0.6, mottle: 0.3, mottleScale: 5, wrap: 0.15 }),
    rope: P2({ ramp: 'mprops.rope', ramp2: 'mprops.iron', grain: 0.25, outline: 0.6 }),
    veg: P2({ ramp: 'mprops.turnip', ramp2: 'mprops.leaf', grain: 0.4, wrap: 0.2, outline: 0.6 }),
    cairn: P2({ ramp: 'mprops.cairn', ramp2: 'mprops.cairnPale', grain: 0.45, mottle: 0.45, mottleScale: 3, flat: true, sunK: 0.55, skyK: 0.24, snow: 0.55 }),
    dry: P2({ ramp: 'mprops.hay', ramp2: 'mprops.blanket', grain: 0.6, mottle: 0.35, mottleScale: 5, wrap: 0.1, snow: 0, outline: 0.6, sunK: 0.42, skyK: 0.2, lift: -0.03 }),
  };
  const V = (real, blend, light = 0) => ({ isVirtual: true, real, blend, light, userData: real.userData });
  mats = {
    timber: V(pairs.wood, 0), weathered: V(pairs.wood, 1),
    board: V(pairs.boards, 0), boardDark: V(pairs.boards, 1),
    bark: V(pairs.logs, 0), endGrain: V(pairs.logs, 1),
    red: V(pairs.paint, 0), ochre: V(pairs.paint, 1),
    teal: V(pairs.paint2, 0), gold: V(pairs.paint2, 1),
    stone: V(pairs.stone, 0), slate: V(pairs.stone, 1),
    iron: V(pairs.metal, 0), bronze: V(pairs.metal, 1),
    clay: V(pairs.clay, 0), cream: V(pairs.clay, 1),
    wool: V(pairs.cloth, 0), straw: V(pairs.cloth, 1),
    rope: V(pairs.rope, 0), ironRope: V(pairs.rope, 1),
    turnip: V(pairs.veg, 0), leaf: V(pairs.veg, 1),
    cairnStone: V(pairs.cairn, 0), cairnPale: V(pairs.cairn, 1),
    hay: V(pairs.dry, 0), blanket: V(pairs.dry, 1),
    // the ice lids on the water barrels: polished blue ice, snow on it as on anything else
    ice: makeMaterial({ ramp: 'mprops.ice', grain: 0.3, mottle: 0.35, mottleScale: 6, sunK: 0.62, skyK: 0.3, lift: 0.04, outline: 0.7, snow: 0.3 }),
    // lantern glass in three states (one instanced draw each): dark (unlit), night (lit at night only), lit (always)
    glassDark: makeMaterial({ ramp: 'mprops.glass', grain: 0.15, snow: 0, wet: 0, outline: 0.6, lift: -0.06, sunK: 0.3, speckle: 0 }),
    glassNight: makeMaterial({ ramp: 'mprops.glass', grain: 0.15, snow: 0, wet: 0, outline: 0.6, lift: 0.08, sunK: 0.3, speckle: 0, emissive: [1.7, 1.12, 0.5], emissiveNight: 1, emissiveDay: 0.03, glow: 0.85 }),
    glassLit: makeMaterial({ ramp: 'mprops.glass', grain: 0.15, snow: 0, wet: 0, outline: 0.6, lift: 0.1, sunK: 0.3, speckle: 0, emissive: [1.7, 1.12, 0.5], emissiveNight: 1, emissiveDay: 0.42, glow: 0.85 }),
    // the braziers' coals (driven by the fire's strength)
    ember: makeMaterial({ ramp: 'mprops.ember', grain: 0.15, snow: 0, wet: 0, emissive: [1.3, 0.36, 0.08], emissiveDay: 0.04, glow: 1.4, outline: 0.3, lift: 0.2, sunK: 0.2, lampK: 0.3 }),
    // drifts at the feet of things: lit like the terrain's ground snow (no outline of their own to speak of)
    drift: makeMaterial({ ramp: 'mprops.drift', grain: 0.28, mottle: 0.6, mottleScale: 0.5, ditherW: 1.0, ditherNoise: 1.0, speckle: 0.5, outline: 0.22, wrap: 0.35, sunK: 0.46, skyK: 0.32, lampK: 1.1, snow: 0, lift: 0.1 }),
  };
  // flags and hanging cloth: double sided, a little light wrap, no snow (they never stay still long enough)
  const cloth = { grain: 0.32, mottle: 0.25, mottleScale: 4, wrap: 0.3, doubleSide: true, snow: 0, outline: 0.45, sunK: 0.52, skyK: 0.22, flutter: 0.05, windHeight: -0.42 };
  mats.flagBW = makeMaterial({ ramp: 'mprops.flagBlue', ramp2: 'mprops.flagWhite', ...cloth });
  mats.flagRG = makeMaterial({ ramp: 'mprops.flagRed', ramp2: 'mprops.flagGreen', ...cloth });
  mats.flagY = makeMaterial({ ramp: 'mprops.flagYellow', ...cloth });
  mats.pairs = pairs;
  return mats;
}

/** a Builder that understands the virtual (paired) materials above */
export class PBuilder extends Builder {
  add(geom, material, matrix = null) {
    if (material && material.isVirtual) {
      const g = geom.index ? geom.toNonIndexed() : geom.clone();
      const n = g.attributes.position.count;
      const src = g.attributes.color;
      const c = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        c[i * 3] = (src ? src.getX(i) : 0.5) + material.light;
        c[i * 3 + 1] = material.blend;
      }
      g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
      return super.add(g, material.real, matrix);
    }
    return super.add(geom, material, matrix);
  }
}

/**
 * Static props merged per material into one mesh set per area of the peak (so a close view culls the rest): low
 * (the Landing and the Springs), mid (the Monastery, the West Spur), high (the Hollow and the Summit).
 */
export class Regions {
  constructor() {
    this.map = new Map();
  }
  get(name) {
    if (!this.map.has(name)) this.map.set(name, new PBuilder());
    return this.map.get(name);
  }
  /** the region for a world position */
  at(x, z) {
    if (z < -24) return 'high';
    if (z > 9 || x > 18) return 'low';
    return 'mid';
  }
  build(scene) {
    const out = {};
    for (const [name, b] of this.map) {
      const g = b.build({ name: `mprops:${name}` });
      scene.add(g);
      out[name] = g;
    }
    return out;
  }
}

/** Collect parts with a builder, then merge per material into a Map(material -> geometry) for instancing. */
export function proto(fn) {
  const b = new PBuilder();
  fn(b);
  const out = new Map();
  for (const [mat, list] of b.parts) out.set(mat, merge(list, mat.vertexColors));
  return out;
}

/** Instanced copies of a multi-material proto. items: [{ x, y, z, ry, s, rx, rz, light }] */
export function placeProto(parent, pr, items, { name = 'proto', castShadow = true } = {}) {
  const meshes = [];
  if (!items.length) return meshes;
  for (const [mat, geo] of pr) {
    const m = instances(geo, mat, items, { castShadow, name: `${name}:${mat.userData.isle?.ramp || 'mat'}` });
    parent.add(m);
    meshes.push(m);
  }
  return meshes;
}

/** Linear colour from a hex (particles; precompute, no per-frame allocation) */
export function lin(hex) {
  const v = parseInt(hex.replace('#', ''), 16);
  const f = (c) => {
    c /= 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return [f((v >> 16) & 255), f((v >> 8) & 255), f(v & 255)];
}

export { hasRamp };
