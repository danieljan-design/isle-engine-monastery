// The Snow Monastery plan (world three, docs/monastery/DESIGN.md section 2). Every module places things from here,
// so the terrain, water, buildings, lift, props, plants, creatures and the hero all agree on where everything is.
//
// Units are metres. +x east, +z south, +y up. The default camera looks from the south-east (az 45), so the peak rises
// to the north-west and the terraces stack up the screen behind each other:
//
//   front (south-east, y 0):   the Lift Landing, the lower lift station, the Frozen Fall off the east rim
//   south-west (y 6 to 8):     the Springs, three hot pools stepping down a rock shelf, the yak pasture
//   middle (y 15):             the Monastery, a walled courtyard on a terrace with cliffs below it
//   east (y 6 to 24):          the East Shoulder, the lift line over its crags
//   west (y 16 to 19):         the West Spur, across the crevasse by a rope bridge, the hermit's hut, the frozen tarn
//   north-west (y 24):         the Yeti's Hollow, a cave in the cliff under the summit, facing south-east
//   back (north, y 32):        the Summit, the great bell's pavilion, the upper lift station on its east end
//   west slope and north-east: the Pine Steps
//
// Rotations (`ry`) are three.js rotation.y, as at() and mesh.rotation.y use them: local +z (a building's front, its
// door side) faces world (sin ry, cos ry). ry 0 faces south, PI / 2 east, -PI / 2 west, PI / 4 south-east. Note:
// world.addCollider boxes rotate the other way (world.move turns by -ry), so pass `ry: -site.ry` for a rotated box.
//
// Heights come from one analytic function (a soft mountain through control heights, broken into cliff bands, with
// the terraces cut and filled at their levels, the pools, tarn, cave, crevasse and stream carved), sampled into a
// 0.5 m grid, then every route is graded into it as a bench (L.height is a fast bilinear lookup of that grid).

import { fbm, ridged, vnoise, hash2, smoothstep, lerp, clamp } from '../../engine/noise.js';

const TAU = Math.PI * 2;

// ---------------------------------------------------------------------------------------------
// small geometry helpers (exported: other modules use the same ones)

/** a point in a site's local frame (three.js rotation.y convention): [lx, lz] */
export function toLocal(s, x, z) {
  const c = Math.cos(s.ry || 0), sn = Math.sin(s.ry || 0);
  const dx = x - s.x, dz = z - s.z;
  return [dx * c - dz * sn, dx * sn + dz * c];
}
/** a site's local point in world space: [x, z] */
export function toWorld(s, lx, lz) {
  const c = Math.cos(s.ry || 0), sn = Math.sin(s.ry || 0);
  return [s.x + lx * c + lz * sn, s.z - lx * sn + lz * c];
}
/** signed distance to a site's footprint rectangle (w along local x, d along local z; negative inside) */
export function rectDist(s, x, z, round = 0) {
  const [lx, lz] = toLocal(s, x, z);
  const qx = Math.abs(lx) - s.w / 2 + round, qz = Math.abs(lz) - s.d / 2 + round;
  return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - round;
}
/** nearest point on a polyline ([[x, z, ...], ...]): { d, i (segment), t (0..1 in segment), s (metres along), x, z, dx, dz } */
export function nearestOnPolyline(pts, x, z) {
  let best = { d: Infinity, i: 0, t: 0, s: 0, x: 0, z: 0, dx: 1, dz: 0 };
  let acc = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = pts[i][0], az = pts[i][1];
    const bx = pts[i + 1][0], bz = pts[i + 1][1];
    const vx = bx - ax, vz = bz - az;
    const len2 = vx * vx + vz * vz;
    const len = Math.sqrt(len2) || 1e-9;
    const t = clamp(((x - ax) * vx + (z - az) * vz) / (len2 || 1e-9), 0, 1);
    const px = ax + vx * t, pz = az + vz * t;
    const d = Math.hypot(x - px, z - pz);
    if (d < best.d) best = { d, i, t, s: acc + len * t, x: px, z: pz, dx: vx / len, dz: vz / len };
    acc += len;
  }
  return best;
}
export function polylineLength(pts) {
  let s = 0;
  for (let i = 0; i < pts.length - 1; i++) s += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
  return s;
}

// ---------------------------------------------------------------------------------------------
// island outline: a ragged rim round a centre a little north of the origin

export const CENTRE = { x: 0, z: -2 };
// rim radius at control angles (degrees, atan2(z - cz, x - cx): 0 east, 90 south, 180 west, 270 north)
const RIM_CTRL = [
  [0, 52.5], [16, 51.5], [40, 57], [66, 48], [90, 42], [114, 46], [140, 52], [180, 59], [220, 58], [250, 56], [272, 55], [300, 54], [330, 54],
];
function rimBase(aDeg) {
  const a = ((aDeg % 360) + 360) % 360;
  const n = RIM_CTRL.length;
  for (let i = 0; i < n; i++) {
    const [a0, r0] = RIM_CTRL[i];
    const [a1raw, r1] = RIM_CTRL[(i + 1) % n];
    const a1 = i === n - 1 ? a1raw + 360 : a1raw;
    if (a >= a0 && a < a1) {
      const t = (a - a0) / (a1 - a0);
      return lerp(r0, r1, t * t * (3 - 2 * t));
    }
  }
  return RIM_CTRL[0][1];
}
/** radius of the rim at angle a (radians, atan2(z - CENTRE.z, x - CENTRE.x)) */
export function rimRadius(a) {
  const ca = Math.cos(a), sa = Math.sin(a);
  const n = fbm(ca * 1.9 + 4, sa * 1.9 + 4, 3, 77) - 0.5;
  const rag = vnoise(ca * 11 + 2, sa * 11 - 3, 79) - 0.5;
  return rimBase((a * 180) / Math.PI) + n * 6 + rag * 1.6;
}
/** metres from (x, z) to the rim, positive inside the island */
export function edgeDist(x, z) {
  const dx = x - CENTRE.x, dz = z - CENTRE.z;
  return rimRadius(Math.atan2(dz, dx)) - Math.hypot(dx, dz);
}
/** the rim point at angle a: [x, z] */
export function rimPoint(a) {
  const r = rimRadius(a);
  return [CENTRE.x + Math.cos(a) * r, CENTRE.z + Math.sin(a) * r];
}
/** the rim as a closed polygon [[x, z], ...] (n points, going round from the east through the south) */
export function rimPolygon(n = 360) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(rimPoint((i / n) * TAU));
  return out;
}

// ---------------------------------------------------------------------------------------------
// sites: every place, building, bell, station, pylon, pool, cave, nest and the spawn. y comes from L.height
// (sites with a `y` give the walking level they were planned at). Footprints: w along local x, d along local z.

const LIFT_A = { x: 40.0, z: 19.0 }; // lower station centre
const LIFT_B = { x: 14.0, z: -36.0 }; // upper station centre
const LIFT_DIR = (() => {
  const dx = LIFT_B.x - LIFT_A.x, dz = LIFT_B.z - LIFT_A.z;
  const l = Math.hypot(dx, dz);
  return { x: dx / l, z: dz / l, len: l };
})();

export const SITES = {
  // ---- the eight places (centres, for the HUD card and the creatures)
  landing: { x: 36, z: 23, y: 0, r: 12, name: 'The Lift Landing' },
  springs: { x: -10.5, z: 21.5, y: 7, r: 9, name: 'The Springs' },
  monastery: { x: 0, z: -4, y: 15, r: 16, name: 'The Monastery' },
  shoulder: { x: 30, z: -10, y: 14, r: 14, name: 'The East Shoulder' },
  westSpur: { x: -36, z: -6, y: 17.7, r: 11, name: 'The West Spur' },
  hollow: { x: -31, z: -32, y: 24, r: 7, name: "The Yeti's Hollow" },
  summit: { x: -4, z: -40, y: 32, r: 12, name: 'The Summit' },
  pineSteps: { x: -30, z: 20, y: 10, r: 14, name: 'The Pine Steps' },
  pinesNE: { x: 43, z: -22, y: 8, r: 11, name: 'The Pine Steps' },

  // ---- the Landing (y 0)
  spawn: { x: 33.0, z: 25.5, ry: -2.2 }, // the mountaineer starts here, facing the stair (north-west)
  liftLower: { x: LIFT_A.x, z: LIFT_A.z, w: 6, d: 5, ry: Math.atan2(LIFT_DIR.x, LIFT_DIR.z), dir: [LIFT_DIR.x, LIFT_DIR.z] }, // local +z points up the cable
  cairnLanding: { x: 30.2, z: 22.6, r: 0.9 }, // a stone cairn with a small bell
  bellLanding: { x: 30.2, z: 22.6, bell: 0 }, // bell 0 of the five (it hangs from the cairn's post)
  benchLanding: { x: 35.2, z: 27.8, ry: Math.PI * 0.8 }, // looks out over the south rim
  woodpileLanding: { x: 43.6, z: 23.2, ry: -1.2 },
  flagsLanding: { a: [30.2, 22.6], b: [37.0, 16.0] }, // a flag line from the cairn to the station
  frozenFall: { x: 0, z: 0 }, // filled from FALL below (the lip on the east rim)

  // ---- the Springs (y 6 to 8)
  poolTop: { x: -7.6, z: 18.2 }, // POOLS[0..2] hold the radii and levels
  poolMid: { x: -11.6, z: 21.6 },
  poolLow: { x: -15.4, z: 25.0 },
  bathhouse: { x: -15.2, z: 17.4, w: 4, d: 3, ry: Math.PI * 0.75 * 0 + 0.7 }, // faces the pools (south-east)
  bellBathhouse: { x: -14.1, z: 19.2, bell: 1 }, // on the bathhouse's eave, pool side
  pasture: { x: -18, z: 29, r: 9 },
  hitchingRail: { x: -21.5, z: 22.5, ry: 0.9 },

  // ---- the Monastery (y 15): the courtyard wall round it, the buildings inside
  courtyard: { x: 0, z: -5, w: 28, d: 24, ry: 0, wallH: 2.2 }, // the wall's centreline rectangle (x -14..14, z -17..7)
  mainHall: { x: 0, z: -11.5, w: 14, d: 9, ry: 0 }, // north side, faces the courtyard (south)
  dormitory: { x: -8.5, z: 0, w: 10, d: 6, ry: Math.PI / 2 }, // west side, faces east; back door on its west face
  dormBackDoor: { x: -11.5, z: 0, ry: -Math.PI / 2 },
  kitchen: { x: 9.5, z: -2.5, w: 7, d: 6, ry: -Math.PI / 2 }, // east side, faces west; chimney smokes
  bellTower: { x: 12, z: -15, w: 4, d: 4, ry: 0, h: 11 }, // the north-east corner (takes the wall corner's place)
  bellFrame: { x: 3.5, z: -2.0, ry: 0, bell: 2 }, // the courtyard's small bell
  gate: { x: 14, z: 4, ry: Math.PI / 2, w: 3 }, // south-east gate in the east wall, opens east onto the Landing stair
  southDoor: { x: -1.5, z: 7, ry: 0, w: 1.6 }, // in the south wall, the Springs stair arrives here
  westGate: { x: -14, z: 0, ry: -Math.PI / 2, w: 1.6 }, // in the west wall behind the dormitory, onto the bridge

  // ---- the East Shoulder (y 6 to 24)
  pylon1: { x: 0, z: 0 }, // filled from LIFT below
  pylon2: { x: 0, z: 0 },
  ibexRock: { x: 34.5, z: -13.5 }, // the big male's boulder against the sky
  boulders: { x: 28.5, z: -4.5, r: 6 },

  // ---- the West Spur (y 16 to 19)
  hermitHut: { x: -41.5, z: -2.0, w: 3.5, d: 3, ry: Math.PI / 2 }, // faces east, towards the bridge
  bellHermit: { x: -39.6, z: -0.6, bell: 3 },
  tarn: { x: -33.5, z: -11.0 }, // TARN holds its shape
  leopardLedge: { x: -37.5, z: 9.4, y: 14.0, ry: 0 }, // a shelf on the spur's south cliff

  // ---- the Yeti's Hollow (y 24)
  cave: { x: -32.2, z: -36.2, ry: Math.PI / 4 }, // the mouth's centre, opening south-east (CAVE has the pocket)
  nest: { x: -33.6, z: -37.6, r: 1.4 }, // hay and old blankets, just inside the mouth
  turnips: { x: -30.2, z: -35.2 },
  bellHollow: { x: -30.6, z: -34.6, bell: 4 }, // hung at the mouth by someone kind

  // ---- the Summit (y 32)
  pavilion: { x: -4, z: -40, w: 5, d: 5, ry: 0 }, // open timber roof on four posts over the great bell
  greatBell: { x: -4, z: -40 },
  liftUpper: { x: LIFT_B.x, z: LIFT_B.z, w: 6, d: 5, ry: Math.atan2(-LIFT_DIR.x, -LIFT_DIR.z), dir: [-LIFT_DIR.x, -LIFT_DIR.z] }, // local +z points down the cable
  cairnWest: { x: -13.5, z: -42.5, r: 0.8 },
  cairnNorth: { x: 3.5, z: -45.0, r: 0.8 },
  cairnEast: { x: 9.0, z: -41.5, r: 0.8 },
};
/** the five small bells, in order (bells.js): Landing cairn, bathhouse eave, courtyard frame, hermit's hut, Hollow */
export const BELLS = ['bellLanding', 'bellBathhouse', 'bellFrame', 'bellHermit', 'bellHollow'].map((k) => ({ key: k, ...SITES[k] }));

// ---------------------------------------------------------------------------------------------
// water and ice

/** the three hot pools (top to bottom): centre, radius, water surface y, depth */
export const POOLS = [
  { name: 'top', x: SITES.poolTop.x, z: SITES.poolTop.z, r: 2.1, y: 7.85, depth: 0.9 },
  { name: 'mid', x: SITES.poolMid.x, z: SITES.poolMid.z, r: 2.4, y: 6.95, depth: 1.0 },
  { name: 'low', x: SITES.poolLow.x, z: SITES.poolLow.z, r: 2.6, y: 6.05, depth: 1.0 },
];
/**
 * the little steaming stream from the low pool to the south rim: [[x, z, y], ...] (water surface y), a point every
 * 0.6 m or so. (Look round 3, R3-T3) It meanders: a soft bend east under the low pool, a wider one west round a boulder
 * (STREAM_ROCK, terrain-rocks.js sets it there) and a gentle one east before the rim; the first and last points are as
 * before (the low pool still spills towards STREAM[0]); the levels follow round 2's profile by z, its last metres
 * brought down onto the rim's falling lip.
 */
export const STREAM_ROCK = { x: -17.45, z: 33.1, r: 0.8 };
export const STREAM = (() => {
  const C = [[-16.0, 27.4], [-15.45, 29.3], [-16.6, 31.3], [-19.05, 32.75], [-19.55, 34.6], [-18.6, 36.3], [-17.85, 37.7], [-18.75, 39.45], [-19.6, 40.6]];
  // round 2's straight line: the water level by z (its last metres brought down onto the rim's falling lip)
  const PROFILE = [[27.4, 5.95], [30.5, 5.4], [34.0, 4.6], [36.0, 4.12], [37.0, 3.5], [37.4, 3.18], [38.0, 2.62], [38.6, 2.45], [40.6, 2.38]];
  const levelAt = (z) => {
    for (let i = 0; i < PROFILE.length - 1; i++) {
      const [z0, y0] = PROFILE[i], [z1, y1] = PROFILE[i + 1];
      if (z <= z1 || i === PROFILE.length - 2) return y0 + (y1 - y0) * clamp((z - z0) / (z1 - z0), 0, 1);
    }
    return PROFILE[PROFILE.length - 1][1];
  };
  // a centripetal-ish Catmull-Rom through the control points, sampled finely, then resampled every 0.6 m
  const fine = [];
  for (let i = 0; i < C.length - 1; i++) {
    const p0 = C[Math.max(0, i - 1)], p1 = C[i], p2 = C[i + 1], p3 = C[Math.min(C.length - 1, i + 2)];
    for (let k = 0; k < 12; k++) {
      const t = k / 12, t2 = t * t, t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      fine.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  fine.push(C[C.length - 1]);
  const out = [[fine[0][0], fine[0][1]]];
  let acc = 0;
  for (let i = 1; i < fine.length; i++) {
    acc += Math.hypot(fine[i][0] - fine[i - 1][0], fine[i][1] - fine[i - 1][1]);
    if (acc >= 0.6 || i === fine.length - 1) {
      out.push([fine[i][0], fine[i][1]]);
      acc = 0;
    }
  }
  // the water falls all the way down (never a level stretch or a rise)
  let last = Infinity;
  return out.map(([x, z]) => {
    const y = Math.min(levelAt(z), last - 0.004);
    last = y;
    return [+x.toFixed(3), +z.toFixed(3), +y.toFixed(3)];
  });
})();
/** the frozen tarn on the West Spur: an ellipse of ice (y: the ice top, the ground under it is flush) */
export const TARN = { x: SITES.tarn.x, z: SITES.tarn.z, rx: 4.8, rz: 3.4, ry: 0.35, y: 0 };

// ---------------------------------------------------------------------------------------------
// routes: { name, kind, w (half width), pts: [[x, z, y], ...] } with y the walking level along the centreline.
// Segments steeper than STAIR_GRADE are stone stairs (STAIRS); the rest are packed snow ('packed') or level stone
// landings on a stair route. `bridge: [i, j]` marks a span (points i to j) that is not graded (the rope bridge).

export const STAIR_GRADE = 0.24; // about 13.5 degrees: steeper segments get treads
export const PATHS = [
  // Landing to the Monastery gate: a stone stair with two landings up the south-east slope (three legs)
  { name: 'gate', kind: 'stair', w: 1.05, pts: [[31.0, 21.6, 0.1], [28.0, 19.4, 0.25], [21.0, 13.4, 5.0], [19.6, 11.6, 5.1], [26.6, 4.6, 10.0], [27.2, 2.8, 10.1], [26.0, 2.95, 10.1], [17.2, 4.0, 15.0], [14.6, 4.0, 15.0]] },
  // Landing to the Springs: a gentle packed path west along the south rim
  { name: 'rim', kind: 'packed', w: 1.0, pts: [[31.0, 26.5, 0.1], [24.0, 29.0, 1.35], [16.0, 31.5, 2.75], [8.0, 32.0, 4.1], [0.0, 30.5, 5.45], [-4.5, 27.5, 6.35], [-7.0, 25.0, 6.94]] },
  // across the Springs' shelf, between the pools to the top pool
  { name: 'springsWalk', kind: 'packed', w: 0.95, pts: [[-7.0, 25.0, 6.94], [-7.8, 21.6, 7.26], [-5.3, 18.2, 7.98]] },
  // Springs to the Monastery: a stair from the top pool up the cliff (a Z with a landing) to the south wall door
  { name: 'springsStair', kind: 'stair', w: 1.0, pts: [[-5.3, 18.2, 7.98], [-4.8, 17.2, 8.0], [2.6, 15.2, 11.4], [4.0, 13.6, 11.5], [3.3, 13.0, 11.5], [-1.8, 8.6, 15.0], [-1.5, 7.6, 15.0]] },
  // Monastery to the West Spur: round the dormitory's south end, out of the west gate, over the rope bridge
  { name: 'bridge', kind: 'packed', w: 0.9, bridge: [4, 5], pts: [[-4.0, 5.6, 15.0], [-12.7, 5.8, 15.0], [-12.7, 0.0, 15.0], [-14.0, 0.0, 15.0], [-14.6, 0.0, 15.0], [-26.6, 0.0, 16.0], [-30.0, -1.4, 16.55]] },
  // across the Spur to the hermit's hut, then the ledge path climbing north under the cliff to the Hollow
  { name: 'spur', kind: 'packed', w: 0.95, pts: [[-30.0, -1.4, 16.55], [-34.0, -2.4, 17.15], [-38.8, -2.6, 17.85]] },
  { name: 'ledge', kind: 'packed', w: 0.95, pts: [[-36.2, -3.4, 17.5], [-38.6, -8.8, 18.2], [-39.6, -15.0, 19.1], [-39.2, -21.0, 20.7], [-36.8, -26.0, 22.4], [-33.2, -29.2, 23.75], [-30.8, -30.6, 24.0]] },
  // Yeti's Hollow to the Summit: a switchback stair, three legs east, west, east across the summit's south face
  { name: 'switchback', kind: 'stair', w: 1.0, pts: [[-28.4, -30.2, 24.0], [-24.6, -27.8, 24.0], [-22.2, -25.4, 24.1], [-14.0, -25.0, 26.8], [-12.6, -26.6, 27.0], [-13.6, -27.1, 27.0], [-20.6, -29.0, 29.6], [-21.8, -30.8, 29.8], [-20.8, -31.2, 29.8], [-13.6, -32.6, 32.0], [-11.5, -33.6, 32.0]] },
  // on the Summit: from the top of the switchback past the pavilion to the upper lift station
  // (look round 1: it ends at the foot of the upper station's steps, which the lift module draws and walks; the old end
  // at (10.6, -36.0) lay on the steps' side rail of the larger station)
  { name: 'summit', kind: 'packed', w: 1.0, pts: [[-11.5, -33.6, 32.0], [-6.8, -36.6, 32.0], [-1.0, -37.0, 32.0], [6.0, -36.4, 32.0], [8.6, -36.35, 32.0]] },
  // on the Landing: from the spawn to the lower lift station's door
  { name: 'landing', kind: 'packed', w: 1.0, pts: [[31.0, 21.6, 0.1], [33.2, 23.6, 0.1], [37.0, 21.4, 0.1]] },
];
const PATH = Object.fromEntries(PATHS.map((p) => [p.name, p]));

/** the walking routes of DESIGN section 2 (the walk test walks each, start to end): { name, paths, pts: [[x, z], ...] } */
export const ROUTES = [
  { name: 'landing-gate', paths: ['landing', 'gate'], via: [[33.2, 23.6], [31.0, 21.6]] },
  { name: 'landing-springs', paths: ['rim', 'springsWalk'] },
  { name: 'springs-monastery', paths: ['springsStair'] },
  { name: 'courtyard', paths: [], via: [[14.6, 4.0], [11.0, 4.4], [4.0, 4.8], [-1.5, 6.0]] },
  { name: 'monastery-spur', paths: ['bridge', 'spur'] },
  { name: 'spur-hollow', paths: ['ledge'] },
  { name: 'hollow-summit', paths: ['switchback', 'summit'] },
].map((r) => {
  const pts = [];
  for (const [x, z] of r.via || []) pts.push([x, z]);
  for (const n of r.paths) for (const [x, z] of PATH[n].pts) {
    const l = pts[pts.length - 1];
    if (!l || Math.hypot(l[0] - x, l[1] - z) > 0.05) pts.push([x, z]);
  }
  return { name: r.name, paths: r.paths, pts };
});

// ---------------------------------------------------------------------------------------------
// the crevasse, the rope bridge, the cave, the lift, the Frozen Fall

/** the crevasse between the monastery's west wall and the West Spur: pts [x, z, floorY, half width at the top] */
export const CREVASSE = {
  pts: [[-19.4, -23.0, 14.0, 2.6], [-20.0, -14.0, 6.5, 5.0], [-20.6, 0.0, 1.2, 5.8], [-21.2, 8.0, 3.2, 5.6], [-22.6, 15.5, 7.5, 4.6], [-24.0, 20.0, 9.5, 3.0]],
  floorW: 1.1,
};
/** the rope bridge (about 12 m): ends a (monastery) and b (spur) at deck level, deck half width, sag at the middle */
export const BRIDGE = {
  a: { x: -14.6, z: 0.0, y: 15.0 },
  b: { x: -26.6, z: 0.0, y: 16.0 },
  hw: 0.72, // the walkable half width (the planks can be a little narrower, about 0.62)
  sag: 0.85,
};
BRIDGE.len = Math.hypot(BRIDGE.b.x - BRIDGE.a.x, BRIDGE.b.z - BRIDGE.a.z);
/** deck height at (x, z), or null off the deck */
BRIDGE.heightAt = (x, z) => {
  const { a, b } = BRIDGE;
  const vx = b.x - a.x, vz = b.z - a.z, L2 = vx * vx + vz * vz;
  const t = ((x - a.x) * vx + (z - a.z) * vz) / L2;
  if (t < -0.02 || t > 1.02) return null;
  const px = a.x + vx * t, pz = a.z + vz * t;
  if (Math.hypot(x - px, z - pz) > BRIDGE.hw) return null;
  const tt = clamp(t);
  return lerp(a.y, b.y, tt) - BRIDGE.sag * 4 * tt * (1 - tt);
};

/** the Yeti's cave: the mouth (on the cliff, opening along `dir`), the pocket's back, its floor, width and roof height */
export const CAVE = {
  mouth: { x: SITES.cave.x, z: SITES.cave.z },
  back: { x: SITES.cave.x - 3.6, z: SITES.cave.z - 3.6 },
  dir: [Math.SQRT1_2, Math.SQRT1_2],
  floorY: 24.0,
  hw: 2.1,
  h: 3.5,
};

// the lift: computed below once the ground exists (stations, pylons, cable heights)
export const LIFT = { lower: null, upper: null, pylons: [], cable: null, len: 0 };

// the Frozen Fall: where the frozen runnel from under the shoulder meets the east rim
export const FALL = (() => {
  const a = Math.atan2(12 - CENTRE.z, 50 - CENTRE.x);
  const [x, z] = rimPoint(a);
  const e = 0.01;
  const [x1, z1] = rimPoint(a + e), [x0, z0] = rimPoint(a - e);
  let tx = x1 - x0, tz = z1 - z0;
  const tl = Math.hypot(tx, tz);
  tx /= tl; tz /= tl;
  // outward normal (the rim goes round from the east through the south: the outside is on the left of the tangent)
  let nx = tz, nz = -tx;
  if (nx * (x - CENTRE.x) + nz * (z - CENTRE.z) < 0) { nx = -nx; nz = -nz; }
  return { x, z, a, nx, nz, w: 6.0, top: 0, bottom: -26, runnel: [[41.5, 4.5], [45.5, 8.2], [x - nx * 0.6, z - nz * 0.6]] };
})();
SITES.frozenFall.x = FALL.x;
SITES.frozenFall.z = FALL.z;

// ---------------------------------------------------------------------------------------------
// height

// control heights of the soft mountain under everything: [x, z, y]
const CONTROLS = [
  // the Landing and the south-east
  [38, 24, -0.6], [48, 30, -1.2], [26, 32, 0.2], [14, 35, 1.5], [46, 13, 0.2], [52, 2, 1.6],
  // the south rim and the Springs
  [2, 34, 3.2], [-8, 34, 4.2], [-11, 22, 7], [-22, 34, 4.4], [-4, 26, 6.2],
  // the south-east slope under the monastery
  [21, 14, 5], [27, 3, 9.5], [11, 17, 7.5], [2, 16, 8.5], [16, 6, 12],
  // the Monastery and the face behind it
  [0, -4, 15], [-6, -24, 23], [8, -25, 24], [18, -22, 21],
  // the Pine Steps (west slope)
  [-28, 22, 8.5], [-40, 20, 8], [-31, 11, 11.5], [-47, 6, 11], [-54, 22, 4], [-38, 30, 4.5], [-18, 13, 10],
  // the West Spur and the west rim
  [-36, -6, 17.5], [-51, -8, 14.5], [-55, -24, 13], [-46, -31, 19],
  // the Hollow, the massif over it, the Summit and the north side
  [-31, -32, 24], [-30, -45, 30], [-17, -45, 31], [-4, -40, 32], [12, -40, 31.5], [-6, -54, 21], [14, -52, 19], [-27, -55, 20], [-44, -46, 17],
  // the East Shoulder and the north-east
  [32, -12, 12], [24, -25, 21], [36, -36, 15], [44, -22, 6.5], [50, -8, 3.5], [41, -1, 5],
];
const SIG2 = 13 * 13;
function softMountain(x, z) {
  let sw = 1e-30, sh = 0;
  for (let i = 0; i < CONTROLS.length; i++) {
    const c = CONTROLS[i];
    const w = Math.exp(-((x - c[0]) ** 2 + (z - c[1]) ** 2) / SIG2);
    sw += w;
    sh += w * c[2];
  }
  return sh / sw;
}

// cliff bands: the mountain is stepped into flats and steep risers (strata), the step height and the risers' share
// wandering with the noise, so the slopes read as stacked ledges of rock and snow
function stepify(h, x, z) {
  const T = 5.0 + (fbm(x * 0.02 + 7, z * 0.02 - 3, 2, 141) - 0.5) * 2.0;
  const ph = h / T + (fbm(x * 0.035 - 2, z * 0.035 + 5, 3, 143) - 0.5) * 1.3 + (vnoise(x * 0.15, z * 0.15 + 2, 147) - 0.5) * 0.25;
  const f = ph - Math.floor(ph);
  const riser = 0.24 + (vnoise(x * 0.06 + 1, z * 0.06, 145) - 0.5) * 0.14;
  const g = f < 1 - riser ? 0 : smoothstep(1 - riser, 1, f);
  const stepped = (Math.floor(ph) + g) * T - (ph - h / T) * T;
  return stepped;
}

// the East Shoulder's crest: [x, z, y]; flanks fall away at about `flank` per metre, crags along the top
export const SHOULDER = [[47, 3, 2.5], [40, -4, 7.5], [33, -13, 13.5], [26, -22, 20], [21, -29, 25.5]];
function shoulderAt(x, z) {
  const q = nearestOnPolyline(SHOULDER, x, z);
  const p0 = SHOULDER[q.i], p1 = SHOULDER[q.i + 1];
  const crest = lerp(p0[2], p1[2], q.t);
  const crag = (ridged(x * 0.16 + 3, z * 0.16 - 1, 3, 151) - 0.45) * 1.3;
  return crest + crag - q.d * (0.62 + 0.2 * (vnoise(x * 0.05, z * 0.05 + 3, 153) - 0.5));
}

// terraces: flat (or tilted) pads cut into and built out of the mountain at their levels. shape: rect (w, d, ry, round)
// or ellipse (rx, rz, ry). edge: the cliff's width outside the pad. lv(x, z): the pad's level (a plane).
const plane = (y0, cx, cz, gx = 0, gz = 0) => (x, z) => y0 + gx * (x - cx) + gz * (z - cz);
const TERRACES = [
  { name: 'landing', shape: 'rect', x: 37, z: 23.5, w: 24, d: 19, ry: -0.25, round: 5, edge: 3.0, lv: plane(0, 37, 23.5) },
  { name: 'springs', shape: 'ell', x: -10.6, z: 21.4, rx: 10.5, rz: 7.0, ry: 0.72, edge: 2.4, lv: plane(7, -10, 21.5, 0.12, -0.12) },
  { name: 'pasture', shape: 'ell', x: -19, z: 28.5, rx: 9, rz: 6.5, ry: -0.3, edge: 3.0, k: 0.75, lv: plane(5.6, -19, 28.5, 0.08, -0.1) },
  { name: 'monastery', shape: 'rect', x: 1, z: -4.5, w: 33, d: 29, ry: 0, round: 2.0, edge: 2.4, lv: plane(15, 0, 0) },
  { name: 'westSpur', shape: 'rect', x: -37, z: -5.5, w: 22, d: 25, ry: 0.05, round: 4, edge: 2.6, lv: plane(16, -26, 0, -0.15, 0) },
  { name: 'westCrag', shape: 'ell', x: -28.6, z: -21.6, rx: 5.2, rz: 4.0, ry: 0.4, edge: 1.8, lv: plane(25.0, -28.6, -21.6) },
  { name: 'hollow', shape: 'rect', x: -31.5, z: -32, w: 15, d: 9.5, ry: 0.15, round: 2.5, edge: 2.2, lv: plane(24, 0, 0) },
  { name: 'massif', shape: 'rect', x: -30, z: -45, w: 23, d: 13, ry: 0.1, round: 3, edge: 2.6, lv: plane(30.6, 0, 0) },
  { name: 'summit', shape: 'rect', x: 1, z: -39.5, w: 36, d: 15, ry: -0.05, round: 3.5, edge: 2.8, lv: plane(32, 0, 0) },
  { name: 'leopard', shape: 'rect', x: SITES.leopardLedge.x, z: SITES.leopardLedge.z, w: 3.4, d: 1.8, ry: 0, round: 0.6, edge: 0.7, lv: plane(SITES.leopardLedge.y, 0, 0) },
];
const TERRACE = Object.fromEntries(TERRACES.map((t) => [t.name, t]));
function terraceDist(t, x, z) {
  if (t.shape === 'rect') return rectDist(t, x, z, t.round || 0);
  const [lx, lz] = toLocal(t, x, z);
  const e = Math.hypot(lx / t.rx, lz / t.rz);
  return (e - 1) * Math.min(t.rx, t.rz);
}
/** which terrace (name) holds (x, z), or null */
export function terraceAt(x, z) {
  for (let i = TERRACES.length - 1; i >= 0; i--) if (terraceDist(TERRACES[i], x, z) < 0) return TERRACES[i].name;
  return null;
}

// flat building pads where a terrace is tilted (the level is the terrace's at the site's centre)
const PADS = ['bathhouse', 'hermitHut', 'liftLower', 'liftUpper', 'pavilion'].map((k) => ({ k, s: SITES[k], m: 1.0, edge: 1.8 }));

function poolShape(p, x, z) {
  const a = Math.atan2(z - p.z, x - p.x);
  const wob = 1 + (vnoise(Math.cos(a) * 1.4 + p.x, Math.sin(a) * 1.4 + p.z, 161) - 0.5) * 0.22;
  return Math.hypot(x - p.x, z - p.z) / (p.r * wob);
}
/** 0 at a pool's centre, 1 on its shore: { d, pool } of the nearest pool */
export function poolAt(x, z) {
  let best = { d: 99, pool: null };
  for (const p of POOLS) {
    const d = poolShape(p, x, z);
    if (d < best.d) best = { d, pool: p };
  }
  return best;
}
function tarnE(x, z) {
  const [lx, lz] = toLocal(TARN, x, z);
  const a = Math.atan2(lz, lx);
  const wob = 1 + (vnoise(Math.cos(a) * 1.2 + 9, Math.sin(a) * 1.2, 163) - 0.5) * 0.16;
  return Math.hypot(lx / TARN.rx, lz / TARN.rz) / wob;
}
/** 0 at the tarn's centre, 1 on its shore */
export const tarnDist = tarnE;

/** analytic ground height before the routes are graded in (outside the island it keeps going, for the rim) */
export function heightRaw(x, z) {
  // the soft mountain, gently undulating, broken into cliff bands
  let h = softMountain(x, z);
  h += (fbm(x * 0.045 + 3, z * 0.045 - 1, 3, 131) - 0.5) * 2.4;
  // snow ridges and gullies down the slopes (falling with the mountain, not across it)
  h += (ridged(x * 0.055 + 1.3, z * 0.055 - 2.1, 3, 133) - 0.55) * 2.6;
  // a few ragged cliff bands; most of the slope stays a snowfield between them
  const sk = 0.5 * (1 - smoothstep(28, 31, h)) * smoothstep(0.3, 0.55, fbm(x * 0.03 + 9, z * 0.03 - 4, 2, 135) + 0.12);
  h = lerp(h, stepify(h, x, z), sk);
  // the East Shoulder's crest rises out of it
  h = Math.max(h, shoulderAt(x, z));
  // the rim falls away a little in its last metres (a lip, not a cliff top that keeps on rising)
  const e = edgeDist(x, z);
  h -= (1 - smoothstep(-2, 9, e)) * 1.6;

  // terraces at their levels, with cliffs round them
  for (const t of TERRACES) {
    let d = terraceDist(t, x, z);
    if (d > t.edge + 2) continue;
    d += (fbm(x * 0.12 + t.x, z * 0.12 + t.z, 3, 171) - 0.5) * 2.2 + (vnoise(x * 0.6, z * 0.6, 173) - 0.5) * 0.5;
    const w = d <= 0 ? 1 : 1 - Math.pow(clamp(d / t.edge), 0.62);
    const top = t.lv(x, z) + (fbm(x * 0.3 + 2, z * 0.3, 2, 175) - 0.5) * 0.24;
    h = lerp(h, top, w * (t.k ?? 1));
  }
  // flat pads under buildings on tilted terraces
  for (const p of PADS) {
    const d = rectDist(p.s, x, z) - p.m;
    if (d > p.edge) continue;
    if (p.y === undefined) p.y = padLevel(p.s);
    h = lerp(h, p.y, d <= 0 ? 1 : 1 - smoothstep(0, p.edge, d));
  }

  // the hot pools: basins with a raised rock lip at their surface level
  for (const p of POOLS) {
    const d = poolShape(p, x, z);
    if (d > 1.9) continue;
    if (d < 1) {
      const bed = p.y - 0.12 - p.depth * Math.pow(Math.max(0, 1 - d * d), 0.6);
      h = Math.min(h, bed);
    } else {
      const lip = p.y + 0.16 - (d - 1) * 0.3;
      h = lerp(Math.max(h, lip), h, smoothstep(1.05, 1.9, d));
    }
  }
  // the stream: a shallow channel (look round 3: softer banks, a bed that widens and narrows along the bends)
  {
    const q = nearestOnPolyline(STREAM, x, z);
    if (q.d < 2.4) {
      const p0 = STREAM[q.i], p1 = STREAM[q.i + 1];
      const wy = lerp(p0[2], p1[2], q.t);
      const half = 0.3 + 0.1 * Math.sin(q.s * 0.9 + 1.3) + 0.05 * Math.sin(q.s * 2.3);
      const u = Math.max(0, q.d - half);
      const bed = wy - 0.19 + u * u * 0.32 + u * 0.18;
      h = lerp(Math.min(h, bed), h, smoothstep(0.5, 2.4, q.d));
    }
  }
  // the tarn: the ground under the ice is flush with it, and its shore rises a little
  {
    const te = tarnE(x, z);
    if (te < 1.6) {
      if (TARN.y === 0) TARN.y = TERRACE.westSpur.lv(TARN.x, TARN.z) - 0.1;
      const bank = TARN.y + 0.05 + Math.max(0, te - 1) * 0.5;
      const target = te < 1 ? TARN.y - 0.03 : bank;
      h = lerp(target, h, smoothstep(1.0, 1.6, te));
    }
  }
  // the Frozen Fall's runnel: a shallow icy gully to the rim
  {
    const q = nearestOnPolyline(FALL.runnel, x, z);
    if (q.d < 2.6) h -= (1 - smoothstep(0.6, 2.6, q.d)) * 0.5;
  }
  // the cave: a pocket cut into the cliff behind the Hollow (its roof is a rock mesh, terrain-rocks)
  {
    const q = nearestOnPolyline([[CAVE.mouth.x + CAVE.dir[0] * 1.5, CAVE.mouth.z + CAVE.dir[1] * 1.5], [CAVE.back.x, CAVE.back.z]], x, z);
    const reach = CAVE.hw + 2.2;
    // the floor is level to within 0.4 m of the walls, which rise at about 79 degrees (the rounded back included)
    if (q.d < reach) h = Math.min(h, CAVE.floorY + Math.max(0, q.d - CAVE.hw + 0.4) * 5);
  }
  // the crevasse: a deep cleft with steep walls (cut last, so it bites through the terraces' cliffs)
  {
    const C = CREVASSE.pts;
    const q = nearestOnPolyline(C, x, z);
    const p0 = C[q.i], p1 = C[q.i + 1];
    const floor = lerp(p0[2], p1[2], q.t);
    const half = lerp(p0[3], p1[3], q.t) + (fbm(x * 0.2 + 5, z * 0.2, 2, 181) - 0.5) * 0.9;
    if (q.d < half + 4) {
      const ref = 16;
      const K = (ref - floor) / Math.max(0.6, half - CREVASSE.floorW);
      const cut = floor + Math.max(0, q.d - CREVASSE.floorW) * K + (vnoise(x * 1.3, z * 1.3, 183) - 0.5) * 0.6;
      // fade the cut out past both ends of the line
      const s1 = polylineLength(C);
      const endK = smoothstep(-0.5, 1.5, q.s) * smoothstep(-0.5, 1.5, s1 - q.s);
      h = Math.min(h, lerp(h, cut, endK));
    }
  }
  return h;
}
function padLevel(s) {
  // the terrace level at the site's centre (or the soft ground there when no terrace holds it)
  for (let i = TERRACES.length - 1; i >= 0; i--) {
    const t = TERRACES[i];
    if (terraceDist(t, s.x, s.z) < 0) return t.lv(s.x, s.z);
  }
  return softMountain(s.x, s.z);
}

// sample into a grid
const G = { x0: -72, z0: -68, step: 0.5, nx: 0, nz: 0, data: null };
G.nx = Math.round((72 * 2) / G.step) + 1;
G.nz = Math.round((68 + 62) / G.step) + 1;
G.data = new Float32Array(G.nx * G.nz);
for (let j = 0; j < G.nz; j++) {
  const z = G.z0 + j * G.step;
  for (let i = 0; i < G.nx; i++) G.data[j * G.nx + i] = heightRaw(G.x0 + i * G.step, z);
}

// grade every route into the grid as a bench: on the path the ground follows the route's profile (level across it);
// beside it the ground may stand at most a steep bank (K per metre) above or below, then it is left as it was. The
// pools, the crevasse and the bridge span keep their ground.
function profileOf(pts) {
  const S = [0];
  for (let i = 0; i < pts.length - 1; i++) S.push(S[i] + Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]));
  return { S, at: (s) => {
    for (let i = 0; i < pts.length - 1; i++) if (s <= S[i + 1]) return lerp(pts[i][2], pts[i + 1][2], (s - S[i]) / Math.max(1e-6, S[i + 1] - S[i]));
    return pts[pts.length - 1][2];
  } };
}
for (const P of PATHS) {
  const spans = [];
  if (P.bridge) {
    if (P.bridge[0] > 0) spans.push(P.pts.slice(0, P.bridge[0] + 1));
    if (P.bridge[1] < P.pts.length - 1) spans.push(P.pts.slice(P.bridge[1]));
  } else spans.push(P.pts);
  for (const pts of spans) {
    const prof = profileOf(pts);
    const W = P.w + 0.35, K = 2.5, R = 4.5;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [x, z] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    const copy = G.data.slice();
    const i0 = Math.max(0, Math.floor((x0 - R - G.x0) / G.step)), i1 = Math.min(G.nx - 1, Math.ceil((x1 + R - G.x0) / G.step));
    const j0 = Math.max(0, Math.floor((z0 - R - G.z0) / G.step)), j1 = Math.min(G.nz - 1, Math.ceil((z1 + R - G.z0) / G.step));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const x = G.x0 + i * G.step, z = G.z0 + j * G.step;
        const q = nearestOnPolyline(pts, x, z);
        if (q.d > R) continue;
        if (poolShape(poolAt(x, z).pool, x, z) < 1.05) continue;
        const idx = j * G.nx + i;
        const hOld = copy[idx];
        const ht = prof.at(q.s);
        const lim = Math.max(0, q.d - W) * K;
        // past the route's two ends the bench fades out (the ends sit on terraces or meet another route)
        const endD = Math.max(-q.s, q.s - prof.S[prof.S.length - 1], 0);
        const k = 1 - smoothstep(0.2, 1.4, endD + (q.t <= 0 || q.t >= 1 ? 0 : 0));
        G.data[idx] = lerp(hOld, clamp(hOld, ht - lim, ht + lim), k);
      }
    }
  }
}
export const HEIGHT_GRID = G;

/** fast ground height (bilinear from the 0.5 m grid) */
export function height(x, z) {
  const fx = (x - G.x0) / G.step;
  const fz = (z - G.z0) / G.step;
  const i = clamp(Math.floor(fx), 0, G.nx - 2);
  const j = clamp(Math.floor(fz), 0, G.nz - 2);
  const u = clamp(fx - i, 0, 1);
  const v = clamp(fz - j, 0, 1);
  const a = G.data[j * G.nx + i];
  const b = G.data[j * G.nx + i + 1];
  const c = G.data[(j + 1) * G.nx + i];
  const d = G.data[(j + 1) * G.nx + i + 1];
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
/** ground normal [x, y, z] */
export function normalAt(x, z, e = 0.5) {
  const hx = height(x + e, z) - height(x - e, z);
  const hz = height(x, z + e) - height(x, z - e);
  const n = [-hx, 2 * e, -hz];
  const l = Math.hypot(n[0], n[1], n[2]);
  return [n[0] / l, n[1] / l, n[2] / l];
}
/** slope in degrees */
export function slopeAt(x, z) {
  return (Math.acos(normalAt(x, z)[1]) * 180) / Math.PI;
}

// ---------------------------------------------------------------------------------------------
// stairs: every route segment steeper than STAIR_GRADE becomes a flight of cut stone treads.
// Tread: { x, z, y (top), ry, hw (half width across), hd (half depth along), rise, flight, i }. A tread covers its
// stretch of the ramp and stands at the ramp's height at its upper end, so each riser is one step of `rise`.

export const STAIRS = [];
export const TREADS = [];
for (const P of PATHS) {
  for (let i = 0; i < P.pts.length - 1; i++) {
    if (P.bridge && i >= P.bridge[0] && i < P.bridge[1]) continue;
    const [ax, az, ay] = P.pts[i], [bx, bz, by] = P.pts[i + 1];
    const run = Math.hypot(bx - ax, bz - az);
    const rise = by - ay;
    if (run < 0.5 || Math.abs(rise) / run < STAIR_GRADE) continue;
    const n = Math.max(2, Math.ceil(Math.abs(rise) / 0.21));
    const dd = run / n, rr = rise / n;
    const dx = (bx - ax) / run, dz = (bz - az) / run;
    // local +z of a tread points up the flight
    const up = rise > 0 ? 1 : -1;
    const ry = Math.atan2(dx * up, dz * up);
    const flight = { name: `${P.name}:${i}`, path: P.name, seg: i, a: [ax, az, ay], b: [bx, bz, by], n, rise: Math.abs(rr), tread: dd, w: P.w, ry, treads: [] };
    for (let k = 0; k < n; k++) {
      const s = (k + 0.5) * dd;
      const top = rise > 0 ? ay + (k + 1) * rr : ay + k * rr;
      const t = { x: ax + dx * s, z: az + dz * s, y: top, ry, hw: P.w + 0.08, hd: dd / 2, rise: Math.abs(rr), flight: flight.name, i: k };
      flight.treads.push(t);
      TREADS.push(t);
    }
    STAIRS.push(flight);
  }
}
// a coarse hash of the treads for stairAt
const TREAD_CELL = 2;
const treadMap = new Map();
for (const t of TREADS) {
  const r = Math.hypot(t.hw, t.hd);
  for (let j = Math.floor((t.z - r) / TREAD_CELL); j <= Math.floor((t.z + r) / TREAD_CELL); j++) {
    for (let i = Math.floor((t.x - r) / TREAD_CELL); i <= Math.floor((t.x + r) / TREAD_CELL); i++) {
      const k = i * 92821 + j;
      if (!treadMap.has(k)) treadMap.set(k, []);
      treadMap.get(k).push(t);
    }
  }
}
const _hold = new Float64Array(8);
/**
 * The tread top under (x, z), or null off the stairs (world.addSurface takes this; terrain registers it). Where
 * three or more treads hold a point (the inside of a turn), the middle one by height, one riser at a time.
 */
export function stairAt(x, z) {
  const list = treadMap.get(Math.floor(x / TREAD_CELL) * 92821 + Math.floor(z / TREAD_CELL));
  if (!list) return null;
  let best = null, bd = Infinity, n = 0;
  for (const t of list) {
    const [lx, lz] = toLocal(t, x, z);
    if (Math.abs(lx) <= t.hw && Math.abs(lz) <= t.hd) {
      if (n < _hold.length) _hold[n] = t.y;
      n++;
      const d = lx * lx + lz * lz;
      if (d < bd) { bd = d; best = t.y; }
    }
  }
  if (n >= 3 && n <= _hold.length) {
    for (let i = 1; i < n; i++) {
      const v = _hold[i];
      let j = i - 1;
      while (j >= 0 && _hold[j] > v) { _hold[j + 1] = _hold[j]; j--; }
      _hold[j + 1] = v;
    }
    return _hold[(n - 1) >> 1];
  }
  return best;
}

/** the nearest path: { d, w, kind, name, s, x, z, dx, dz, y (route level there), onBridge } */
export function pathAt(x, z) {
  let best = null;
  for (const p of PATHS) {
    const n = nearestOnPolyline(p.pts, x, z);
    if (!best || n.d - p.w < best.d - best.w) {
      const a = p.pts[n.i], b = p.pts[n.i + 1];
      best = { ...n, w: p.w, kind: p.kind, name: p.name, y: lerp(a[2], b[2], n.t), onBridge: !!(p.bridge && n.i >= p.bridge[0] && n.i < p.bridge[1]) };
    }
  }
  return best;
}

// ---------------------------------------------------------------------------------------------
// the lift: stations on their pads, two pylons on the shoulder, the cable's heights (clear of the ground by 4 m)

{
  const CABLE_UP = 4.6; // cable height above a station's floor (at the bull-wheel)
  const ya = height(LIFT_A.x, LIFT_A.z), yb = height(LIFT_B.x, LIFT_B.z);
  const A = [LIFT_A.x, ya + CABLE_UP, LIFT_A.z], B = [LIFT_B.x, yb + CABLE_UP, LIFT_B.z];
  const at = (t) => [lerp(A[0], B[0], t), lerp(A[2], B[2], t)];
  const ts = [0.36, 0.68];
  const pyl = ts.map((t) => {
    const [x, z] = at(t);
    return { t, x, z, y: height(x, z), top: 0 };
  });
  // pylon tops: on the straight line from wheel to wheel, raised until every span clears the ground by 4 m
  const sagK = 0.012; // sag at mid-span per metre of span
  const sup = () => [{ t: 0, y: A[1] }, ...pyl.map((p) => ({ t: p.t, y: p.top })), { t: 1, y: B[1] }];
  for (const p of pyl) p.top = Math.max(lerp(A[1], B[1], p.t) + 1.2, p.y + 8.5);
  for (let iter = 0; iter < 6; iter++) {
    const S = sup();
    for (let k = 0; k < S.length - 1; k++) {
      const s0 = S[k], s1 = S[k + 1];
      const span = (s1.t - s0.t) * LIFT_DIR.len;
      let worst = 0;
      for (let u = 0.05; u < 1; u += 0.05) {
        const t = lerp(s0.t, s1.t, u);
        const [x, z] = at(t);
        const cy = lerp(s0.y, s1.y, u) - sagK * span * 4 * u * (1 - u);
        worst = Math.max(worst, height(x, z) + 4 - cy);
      }
      if (worst > 0) for (const p of pyl) if (p.t === s0.t || p.t === s1.t) p.top += worst * 0.6;
    }
  }
  LIFT.lower = { ...SITES.liftLower, y: ya, wheel: A };
  LIFT.upper = { ...SITES.liftUpper, y: yb, wheel: B };
  LIFT.pylons = pyl.map((p) => ({ x: p.x, z: p.z, y: p.y, top: p.top, h: p.top - p.y, ry: SITES.liftLower.ry }));
  LIFT.len = Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]);
  LIFT.sagK = sagK;
  LIFT.dir = [LIFT_DIR.x, LIFT_DIR.z];
  /** the cable at t (0 lower wheel .. 1 upper wheel): [x, y, z], sagging between its supports */
  LIFT.cableAt = (t, out = [0, 0, 0]) => {
    const S = sup();
    let k = 0;
    while (k < S.length - 2 && t > S[k + 1].t) k++;
    const s0 = S[k], s1 = S[k + 1];
    const u = clamp((t - s0.t) / (s1.t - s0.t));
    const span = (s1.t - s0.t) * LIFT_DIR.len;
    out[0] = lerp(A[0], B[0], t);
    out[2] = lerp(A[2], B[2], t);
    out[1] = lerp(s0.y, s1.y, u) - sagK * span * 4 * u * (1 - u);
    return out;
  };
  LIFT.cable = { a: A, b: B, supports: sup() };
  SITES.pylon1.x = pyl[0].x; SITES.pylon1.z = pyl[0].z;
  SITES.pylon2.x = pyl[1].x; SITES.pylon2.z = pyl[1].z;
}
FALL.top = height(FALL.x - FALL.nx * 0.6, FALL.z - FALL.nz * 0.6);

// ---------------------------------------------------------------------------------------------
// water and ground queries

/** water surface height at (x, z) (the hot pools and the stream), or null if dry. The tarn is ice: see TARN, surfaceAt */
export function waterLevelAt(x, z) {
  const p = poolAt(x, z);
  if (p.d < 1.02) return p.pool.y;
  const q = nearestOnPolyline(STREAM, x, z);
  if (q.d < 0.4) return lerp(STREAM[q.i][2], STREAM[q.i + 1][2], q.t);
  return null;
}
/** is (x, z) under water (and how deep) */
export function waterDepthAt(x, z) {
  const l = waterLevelAt(x, z);
  return l === null ? 0 : Math.max(0, l - height(x, z));
}

const BUILDINGS = ['mainHall', 'dormitory', 'kitchen', 'bellTower', 'bathhouse', 'hermitHut', 'pavilion', 'liftLower', 'liftUpper'];
/** the building whose footprint (plus m metres) holds (x, z), or null */
export function buildingAt(x, z, m = 0) {
  for (const k of BUILDINGS) if (rectDist(SITES[k], x, z) < m) return k;
  return null;
}
const inCourtyard = (x, z, m = 0) => rectDist(SITES.courtyard, x, z) < m;

/** ground for footsteps and decals: 'snow' | 'packed' | 'stone' | 'wood' | 'ice' | 'water' | 'rock' */
export function surfaceAt(x, z) {
  if (BRIDGE.heightAt(x, z) !== null) return 'wood';
  if (waterDepthAt(x, z) > 0.03) return 'water';
  if (tarnE(x, z) < 1) return 'ice';
  if (stairAt(x, z) !== null) return 'stone';
  if (inCourtyard(x, z, -0.3) || buildingAt(x, z) || rectDist(SITES.pavilion, x, z) < 0.3) return 'stone';
  const p = pathAt(x, z);
  if (p.d < p.w) return p.kind === 'stair' ? 'stone' : 'packed';
  const q = nearestOnPolyline(FALL.runnel, x, z);
  if (q.d < 0.9) return 'ice';
  if (slopeAt(x, z) > 44) return 'rock';
  return 'snow';
}

/** snow depth (0 to 0.5 m): deeper in hollows and against the lee of things, 0 on paths, stone, ice, rock and under roofs */
export function snowDepthAt(x, z) {
  const s = surfaceAt(x, z);
  if (s !== 'snow') return s === 'packed' ? 0.04 : 0;
  const h = height(x, z);
  let avg = 0;
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * TAU;
    avg += height(x + Math.cos(a) * 2, z + Math.sin(a) * 2);
  }
  const cav = avg / 6 - h; // positive in hollows
  const sl = slopeAt(x, z);
  let d = 0.28 + clamp(cav * 0.35, -0.18, 0.2) + (fbm(x * 0.21 + 4, z * 0.21, 2, 191) - 0.5) * 0.14;
  d *= 1 - smoothstep(30, 44, sl); // steep ground holds little
  d -= zones.pasture(x, z) * 0.14; // the wind-scoured pasture
  const p = pathAt(x, z);
  d *= smoothstep(p.w, p.w + 0.9, p.d); // trodden down beside the paths
  return clamp(d, 0, 0.5);
}

// ---------------------------------------------------------------------------------------------
// zones (0..1 weights) for planting and dressing

export const zones = {
  /** snow-laden pines: the Pine Steps (west slope) and the north-east under the shoulder */
  pine(x, z) {
    const n = fbm(x * 0.07 + 7, z * 0.07, 3, 13);
    const west = 1 - smoothstep(9, 18, Math.hypot(x + 31, (z - 18) * 0.85));
    const ne = 1 - smoothstep(6, 13, Math.hypot(x - 43, z + 22));
    const v = Math.max(west * smoothstep(0.34, 0.5, n), ne * smoothstep(0.3, 0.45, n));
    return clamp(v * (1 - smoothstep(36, 46, slopeAt(x, z))) * smoothstep(1.5, 4, edgeDist(x, z)));
  },
  /** squat junipers: round the pines, the springs' edges, the spur and the shoulder's foot */
  juniper(x, z) {
    const n = fbm(x * 0.13 + 1, z * 0.13 + 6, 2, 17);
    const near = Math.max(zones.pine(x, z) * 0.6, 1 - smoothstep(8, 14, Math.hypot(x - SITES.springs.x, z - SITES.springs.z)), 1 - smoothstep(8, 14, Math.hypot(x - SITES.westSpur.x, z - SITES.westSpur.z)), 1 - smoothstep(6, 12, Math.hypot(x - 40, z - 2)));
    return clamp(near * smoothstep(0.52, 0.66, n) * (1 - smoothstep(32, 42, slopeAt(x, z))));
  },
  /** the yak pasture round the Springs: wind-scoured, dry grass tufts through the snow */
  pasture(x, z) {
    const a = 1 - smoothstep(6, 11, Math.hypot(x - SITES.pasture.x, (z - SITES.pasture.z) * 1.2));
    const b = 1 - smoothstep(5, 9, Math.hypot(x + 21, z - 20));
    return clamp(Math.max(a, b) * smoothstep(0.35, 0.55, fbm(x * 0.1, z * 0.1 + 3, 2, 19) + 0.12));
  },
  /** crags (bare rock, where ibex stand): cliff faces, the shoulder's crest, the west crag */
  crag(x, z) {
    const sl = slopeAt(x, z);
    const cliff = smoothstep(40, 52, sl);
    const q = nearestOnPolyline(SHOULDER, x, z);
    const crest = (1 - smoothstep(1.5, 5, q.d)) * smoothstep(0.45, 0.6, ridged(x * 0.16 + 3, z * 0.16 - 1, 3, 151));
    return clamp(Math.max(cliff, crest));
  },
  /** scree: loose stone at the feet of the cliffs */
  scree(x, z) {
    const sl = slopeAt(x, z);
    return clamp(smoothstep(24, 32, sl) * (1 - smoothstep(40, 46, sl)) * smoothstep(0.45, 0.6, vnoise(x * 0.4 + 2, z * 0.4, 193)));
  },
  /** ice: the tarn, the Frozen Fall's runnel */
  ice(x, z) {
    const t = 1 - smoothstep(0.95, 1.05, tarnE(x, z));
    const q = nearestOnPolyline(FALL.runnel, x, z);
    return clamp(Math.max(t, 1 - smoothstep(0.7, 1.3, q.d)));
  },
};

// ---------------------------------------------------------------------------------------------
// reserved ground (don't plant trees or scatter rocks here)

const near = (s, x, z, r) => Math.hypot(x - s.x, z - s.z) < r;

/** true where buildings, the courtyard, paths, stairs, water, the bridge, the cave and the lift are (plus margin m) */
export function reserved(x, z, m = 0.5) {
  if (edgeDist(x, z) < 1.2) return true;
  const S = SITES;
  if (inCourtyard(x, z, m + 0.6)) return true;
  if (buildingAt(x, z, m + 0.8)) return true;
  for (const k of ['cairnLanding', 'cairnWest', 'cairnNorth', 'cairnEast']) if (near(S[k], x, z, 1.2 + m)) return true;
  if (near(S.spawn, x, z, 1.5 + m) || near(S.benchLanding, x, z, 1.2 + m) || near(S.woodpileLanding, x, z, 1.4 + m)) return true;
  if (near(S.nest, x, z, 2 + m) || near(S.turnips, x, z, 0.8 + m) || near(S.leopardLedge, x, z, 1.8 + m) || near(S.ibexRock, x, z, 1.6 + m)) return true;
  for (const p of LIFT.pylons) if (Math.hypot(x - p.x, z - p.z) < 2.0 + m) return true;
  if (poolAt(x, z).d < 1.25 + m * 0.2) return true;
  if (tarnE(x, z) < 1.1 + m * 0.1) return true;
  if (nearestOnPolyline(STREAM, x, z).d < 0.8 + m) return true;
  if (nearestOnPolyline(FALL.runnel, x, z).d < 1.2 + m) return true;
  const p = pathAt(x, z);
  if (p.d < p.w + 0.4 + m) return true;
  const b = nearestOnPolyline([[BRIDGE.a.x, BRIDGE.a.z], [BRIDGE.b.x, BRIDGE.b.z]], x, z);
  if (b.d < 1.4 + m) return true;
  const c = nearestOnPolyline([[CAVE.mouth.x + CAVE.dir[0] * 2, CAVE.mouth.z + CAVE.dir[1] * 2], [CAVE.back.x, CAVE.back.z]], x, z);
  if (c.d < CAVE.hw + 0.6 + m) return true;
  return false;
}

// ---------------------------------------------------------------------------------------------
// places (the HUD's place card) and walking

/** the place name at (x, z) for the HUD card: one of SITES' eight place names (or 'The Cloud Sea' off the island) */
export function placeAt(x, z) {
  if (edgeDist(x, z) < -2) return 'The Cloud Sea';
  const S = SITES;
  const h = height(x, z);
  const d = (s) => Math.hypot(x - s.x, z - s.z);
  if (d(S.hollow) < 8.5 && h > 21 && h < 29.5) return S.hollow.name;
  if (z < -30.5 && h > 28.5 && x > -20) return S.summit.name;
  if (rectDist({ x: 1, z: -4.5, w: 35, d: 31, ry: 0 }, x, z) < 0 && h > 12.5) return S.monastery.name;
  if (x < -25.5 && z > -21 && z < 9 && h > 13.5) return S.westSpur.name;
  if (d(S.springs) < 11 || d(S.pasture) < 9) return S.springs.name;
  if (d(S.landing) < 15) return S.landing.name;
  if (x > 17 && z < 8) return d(S.pinesNE) < 9 ? S.pinesNE.name : S.shoulder.name;
  if (x < -17 && z > 2) return S.pineSteps.name;
  if (z < -26 && x < -20) return h > 28 ? S.summit.name : S.hollow.name;
  // otherwise the nearest place
  let best = S.monastery, bd = Infinity;
  for (const k of ['landing', 'springs', 'monastery', 'shoulder', 'westSpur', 'hollow', 'summit', 'pineSteps']) {
    const v = d(S[k]) - S[k].r;
    if (v < bd) { bd = v; best = S[k]; }
  }
  return best.name;
}

/**
 * can a walker stand at (x, z) on the plan's own ground (the scene adds the world's surfaces in front of this):
 * inside the rim, out of the pools, on a path, a stair or the bridge, or on ground under about 40 degrees
 */
export function walkable(x, z) {
  if (BRIDGE.heightAt(x, z) !== null) return true;
  if (edgeDist(x, z) < 0.7) return false;
  if (waterDepthAt(x, z) > 0.35) return false;
  if (stairAt(x, z) !== null) return true;
  const p = pathAt(x, z);
  if (p.d < p.w + 0.3 && !p.onBridge) return true;
  return slopeAt(x, z) < 40;
}

export const BOUNDS = { x0: -64, x1: 62, z0: -62, z1: 48 };
