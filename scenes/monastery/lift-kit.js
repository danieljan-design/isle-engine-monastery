import * as THREE from 'three';
import { makeMaterial, makeVaryingMaterial } from '../../engine/material.js';
import { defineRamp } from '../../engine/palette.js';

// The cable lift's kit: its colour ramps (all `mon.lift.*`), its materials, and the numbers every lift file shares
// (the station's plan in its own frame, the cabin's hang). Notes: docs/monastery/lift.md.

// ---------------------------------------------------------------------------------------------
// colour ramps: the monastery's family (DESIGN section 5): warm grey stone in chunky blocks, dark red-brown timber,
// dark slate roofs, a deep red cabin with ochre trim and a teal door, dark iron, a dark steel rope

const R = (name, tones) => defineRamp(`mon.lift.${name}`, tones);
R('stone', ['#2a292f', '#3b393f', '#504d51', '#686362', '#817a74', '#9a928a', '#b1a89c']);
R('timber', ['#21161a', '#2f1d1f', '#432622', '#5a3226', '#71402c', '#875034', '#9a6140']);
R('plank', ['#281c1e', '#3a2924', '#50372b', '#664532', '#7c553b', '#916746']);
R('slate', ['#1c1f27', '#272b35', '#343a45', '#434a56', '#555c68', '#6a717c']);
R('red', ['#2c1115', '#47191c', '#682325', '#89302d', '#a6423a', '#bd5b48']);
R('ochre', ['#3a2814', '#5a3e1a', '#7b5621', '#9b702b', '#b68a3c', '#c9a255']);
// the bull-wheel's spokes and inner ring: the ochre a tone darker and dustier (look round 1: the plain ochre read as
// a gold sunburst, the brightest warm shape at the Landing by day)
R('ochreDull', ['#2e2418', '#433420', '#5a472b', '#6f5937', '#826a43', '#93794f']);
R('teal', ['#122628', '#1a3738', '#244b4b', '#326262', '#447a77', '#5a918b']);
R('iron', ['#15171c', '#1e2127', '#292d34', '#363b43', '#464c55', '#596069']);
R('cable', ['#191b20', '#24272d', '#30343b', '#40454d', '#535963']);
R('brass', ['#3a2a10', '#5e4418', '#866224', '#aa8234', '#c9a24c', '#dcbd6a']);
R('lamp', ['#7a4c1c', '#b8782c', '#eab04a', '#ffe08c']);
R('dark', ['#140e0d', '#1d1412', '#271b16', '#33241c']);
R('rope', ['#3e3226', '#5e4c35', '#806a48', '#9c855b']);

// ---------------------------------------------------------------------------------------------
// the station's plan in its own frame (metres). u runs across the line, positive on the cabin's side (the world's
// east side at both ends, the side the default camera sees: the lower station's local -x, the upper's local +x);
// z runs along the line, positive out towards the other station; y up from the station's ground. The plan's
// cableAt(0) / cableAt(1) point (the rope 4.6 m over the floor) is the station centre, where a sheave turns the rope
// level for the dock.

/** which rope line the cabin rides: -1 the east line (lift-cable.js lineAt), +1 the west */
export const CABIN_J = -1;

export const ST = {
  top: 1.2, // the stone base's top and the boarding deck (the cabin's floor docks level with it)
  U0: -3.0, U1: 3.8, // base across
  Z0: -4.25, Z1: 1.6, // base along (the back block carries the bull-wheel, out in the open behind the shed)
  bayU0: 0.85, bayU1: 2.75, bayZ0: -1.85, // the cabin's bay (open to the front)
  deckU0: 2.75, // the timber deck on the cabin's side: u 2.75..3.8
  stepU0: -4.3, stepZ0: -2.8, stepZ1: -1.7, stepN: 5, // the steps up onto the back block, on the far side
  postU0: -2.89, postU1: 3.69, postZb: -1.55, postZ1: 1.3, postFrontIn: 0.74, // the shed's posts (over the dock)
  roofZ0: -1.78, roofZ1: 1.5, // the shed roof's ends (the front stops short of the rising rope)
  eave: 5.0, // the eave plates' underside
  pitch: (30 * Math.PI) / 180,
  ridgeU: 0.4,
  wheel: { u: 0, z: -2.3, y: 4.6, R: 1.8 }, // the bull-wheel (horizontal), the rope in its rim's groove
  line: 1.8, // each rope line's offset from the centreline
  dockZ: -0.7, // where the cabin's grip stops (on the level rope behind the station sheave)
  sheaveZ: 0,
  boardU: 3.27, // the boarding point on the deck (in front of the cabin's door)
  trestleZ: 4.4, // the upper station only: a slim sheave tower at the summit's edge holds the rope level out to it
};
ST.boardZ = ST.dockZ;

/** the cabin's hang below its grip on the rope (cabin frame: +z along the line, +x out to the deck, origin on the rope) */
export const CAB = {
  floor: -3.4, // underside of the floor slab
  floorTop: -3.3, // where the rider stands (docks level with ST.top: 4.6 - 3.4 = 1.2)
  wall: 0.8, // half width across
  len: 0.95, // half length along
  sill: -2.55, // top of the lower walls (the windows open from here to the eave, so a rider shows)
  eave: -1.22,
  rise: 0.18, // the roof's rise to the ridge
  arm: 0.45, // the C-hanger's reach out past the rope
  armLow: -0.86, // its lower bar (under the sheaves at the pylons and stations)
  pivot: 2.4, // pendulum length to the swinging mass's centre (for the sway)
};

// ---------------------------------------------------------------------------------------------
// materials (shared option objects, so identical ones come out of the material cache)

export function makeLiftMaterials() {
  const M = {};
  const mk = (k, o) => (M[k] = makeMaterial(o));
  const mv = (k, o) => (M[k] = makeVaryingMaterial(o));
  // the stone base: chunky ashlar courses with one-pixel mortar
  mv('stone', { ramp: 'mon.lift.stone', grain: 0.4, mottle: 0.45, mottleScale: 1.4, pattern: 'bricks', patternSize: [0.62, 0.34], patternAmt: 0.55, sunK: 0.55, skyK: 0.22, lift: 0.02 });
  // the platform under the roof: only wind-blown patches of snow
  mv('stoneTop', { ramp: 'mon.lift.stone', grain: 0.4, mottle: 0.45, mottleScale: 1.4, pattern: 'bricks', patternSize: [0.62, 0.34], patternAmt: 0.55, sunK: 0.55, skyK: 0.22, lift: 0.02, snow: 0.35 });
  mv('timber', { ramp: 'mon.lift.timber', grain: 0.38, mottle: 0.3, mottleScale: 2.2, pattern: 'streaks', patternSize: [0.2, 1.0], patternAmt: 0.2, sunK: 0.55, skyK: 0.22, lift: 0.03 });
  mk('planks', { ramp: 'mon.lift.plank', grain: 0.35, mottle: 0.35, mottleScale: 1.5, pattern: 'planks', patternSize: [1.9, 0.21], patternAmt: 0.5, sunK: 0.55, skyK: 0.22, lift: 0.03 });
  mk('deck', { ramp: 'mon.lift.plank', grain: 0.35, mottle: 0.35, mottleScale: 1.5, pattern: 'planks', patternSize: [1.2, 0.22], patternAmt: 0.5, sunK: 0.55, skyK: 0.22, lift: 0.05, snow: 0.4 });
  mk('slate', { ramp: 'mon.lift.slate', grain: 0.45, mottle: 0.5, mottleScale: 2.0, pattern: 'tiles', patternSize: [0.34, 0.24], patternAmt: 0.4, sunK: 0.5, skyK: 0.22 });
  // snow caps: the core snow ramp (as the snow cover lands on everything), a soft outline so lit edges stay clean
  mk('snow', { ramp: 'snow', grain: 0.25, mottle: 0.4, mottleScale: 1.1, sunK: 0.55, skyK: 0.3, wrap: 0.15, outline: 0.62, lift: 0.04, speckle: 0.8, wet: 0 });
  mv('red', { ramp: 'mon.lift.red', grain: 0.3, mottle: 0.3, mottleScale: 2.2, pattern: 'planks', patternSize: [2.4, 0.18], patternAmt: 0.42, sunK: 0.55, skyK: 0.24, lift: 0.03, snow: 0 });
  mv('ochre', { ramp: 'mon.lift.ochre', grain: 0.3, mottle: 0.25, mottleScale: 2.5, sunK: 0.55, skyK: 0.24, lift: 0.02, snow: 0 });
  mv('ochreSnow', { ramp: 'mon.lift.ochre', grain: 0.3, mottle: 0.25, mottleScale: 2.5, sunK: 0.55, skyK: 0.24, lift: 0.02 });
  mv('wheelPaint', { ramp: 'mon.lift.ochreDull', grain: 0.32, mottle: 0.3, mottleScale: 2.5, sunK: 0.5, skyK: 0.22, lift: -0.02, snow: 0 });
  mv('teal', { ramp: 'mon.lift.teal', grain: 0.3, mottle: 0.25, mottleScale: 2.5, pattern: 'planks', patternSize: [2.0, 0.16], patternAmt: 0.35, sunK: 0.55, skyK: 0.24, lift: 0.03, snow: 0 });
  mv('iron', { ramp: 'mon.lift.iron', grain: 0.2, mottle: 0.2, mottleScale: 2.0, sunK: 0.6, skyK: 0.28, lift: 0.04, snow: 0.35 });
  mk('ironClean', { ramp: 'mon.lift.iron', grain: 0.2, sunK: 0.6, skyK: 0.28, lift: 0.04, snow: 0 });
  // the bull-wheel's rim and hub: the same iron, a little darker, with per-part tone shifts
  mv('ironDark', { ramp: 'mon.lift.iron', grain: 0.2, sunK: 0.55, skyK: 0.26, lift: -0.02, snow: 0 });
  mk('brass', { ramp: 'mon.lift.brass', grain: 0.15, sunK: 0.6, skyK: 0.3, lift: 0.06, snow: 0, speckle: 0.6 });
  mk('lamp', { ramp: 'mon.lift.lamp', grain: 0.1, emissive: [2.2, 1.45, 0.62], emissiveDay: 0.06, emissiveNight: 1.0, glow: 0.8, snow: 0, wet: 0, outline: 0.5, speckle: 0 });
  mv('rope', { ramp: 'mon.lift.rope', grain: 0.4, mottle: 0.2, mottleScale: 3.0, outline: 0.7, snow: 0.5 });
  mk('dark', { ramp: 'mon.lift.dark', grain: 0.3, snow: 0, wet: 0, outline: 0.3, shadowRecv: 0.3 });
  // the rope: dark steel, no snow on it (a white top would vanish on the snowfields), a soft outline
  mk('cable', { ramp: 'mon.lift.cable', grain: 0.1, mottle: 0, speckle: 0, snow: 0, wet: 0, outline: 0.35, sunK: 0.65, skyK: 0.3, lift: 0.05, ditherW: 0.1 });
  return M;
}

// ---------------------------------------------------------------------------------------------
// small geometry helpers

/** a flat ring (annulus) extruded `h` up from y = 0: outer radius ro, inner ri */
export function ringGeometry(ro, ri, h, seg = 28) {
  const s = new THREE.Shape();
  s.absarc(0, 0, ro, 0, Math.PI * 2, false);
  const hole = new THREE.Path();
  hole.absarc(0, 0, ri, 0, Math.PI * 2, true);
  s.holes.push(hole);
  const g = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments: seg });
  g.rotateX(-Math.PI / 2); // extruded up +y, the ring in the xz plane
  return g;
}

/** a small hanging lantern (iron frame, warm glass, a pointed cap) in a Part's frame, centred at (x, y, z) */
export function lantern(p, M, x, y, z, s = 1) {
  const g = 0.075 * s, h = 0.12 * s;
  p.cube(M.lamp, x - g, y - h, z - g, x + g, y + h, z + g);
  // corner bars and the top and bottom plates
  for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) p.cube(M.ironClean, x + a * g - 0.018 * s, y - h, z + b * g - 0.018 * s, x + a * g + 0.018 * s, y + h, z + b * g + 0.018 * s);
  p.cube(M.ironClean, x - g - 0.025 * s, y - h - 0.04 * s, z - g - 0.025 * s, x + g + 0.025 * s, y - h, z + g + 0.025 * s);
  p.cube(M.ironClean, x - g - 0.03 * s, y + h, z - g - 0.03 * s, x + g + 0.03 * s, y + h + 0.04 * s, z + g + 0.03 * s);
  p.add(new THREE.ConeGeometry(0.1 * s, 0.11 * s, 4).translate(0, 0.055 * s, 0), M.ironClean, x, y + h + 0.04 * s, z, Math.PI / 4);
  p.cube(M.ironClean, x - 0.015 * s, y + h + 0.13 * s, z - 0.015 * s, x + 0.015 * s, y + h + 0.2 * s, z + 0.015 * s);
}
