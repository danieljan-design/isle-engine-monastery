import * as THREE from 'three';
import { Track, dig, asPoint } from './life-kit.js';

// Where the creatures live: one table of places for every life-*.js file, resolved from the level's plan
// (scenes/monastery/layout.js: SITES, POOLS, TARN, LIFT, zones, PATHS) when it is there, else from a scene's own
// `layout.LIFE` (the lab, scenes/lab-creatures/), else from DESIGN.md's coordinates on whatever ground there is.
//
// places = {
//   hollow: { x, z, ry, nest: { x, z }, mouth: { x, z } },   the yeti's cave (ry: the way he faces asleep)
//   pools: [{ x, z, r, y, depth }],                           the hot pools, the top one first
//   soakRy,                                                   the way he faces sitting in the top pool
//   tarn: { x, z, r },
//   yetiLoop: [[x, z], ...], yetiStops: [{ s, kind: 'tarn' | 'soak' | 'home', dur }],   his night walk (closed)
//   ridge: [[x, z], ...],                                     his blizzard walk (to and fro, with stops)
//   ridgeWay: [[x, z], ...], ridgeJoin: { x, z },             his way up to it, from where it leaves his loop
//   cover: [{ x, z, r }],                                     rocks and pines to hide behind
//   pasture: { x, z, r }, shelter: [{ x, z }],                the yaks by day, and their night spots in the pines
//   crags: [{ x, y, z }], boulder: { x, y, z, ry },           the ibex ledges and the big male's boulder
//   hareRange: { x, z, r },
//   leopard: { ledge: { x, y, z, ry }, path: [[x, z], ...] },
//   cat: { x, y, z, ry, sill: { x, y, z, ry } | null },
//   perches: [{ x, y, z }], cable: [{ x, y, z }, ...], wheels: [{ x, y, z, r }],   the choughs
// }

const D = {
  // DESIGN.md section 2 (centres), the fallbacks when the plan has no better anchor
  hollow: { x: -30, z: -32 },
  tarn: { x: -38, z: -4, r: 4 },
  springs: { x: -10, z: 22 },
  monastery: { x: 0, z: -4 },
  kitchen: { x: 7, z: -4 },
  tower: { x: 6, z: -10 },
  shoulder: { x: 30, z: -10 },
  spur: { x: -36, z: -6 },
  summit: { x: -4, z: -40 },
  pines: { x: -28, z: 20 },
};

export function resolvePlaces(K) {
  const L = K.L || {};
  const world = K.world;
  const H = (x, z) => world.heightAt(x, z);
  if (L.LIFE) return finish(K, structuredCloneSafe(L.LIFE));
  if (L.SITES && L.CAVE && Array.isArray(L.PATHS) && L.PATHS.some((p) => p.name === 'ledge')) return finish(K, fromPlan(K, L));
  const S = L.SITES || {};
  const site = (...names) => {
    for (const n of names) {
      const v = dig(S, [n]);
      const p = asPoint(v);
      if (p) return { ...v, ...p };
    }
    return null;
  };
  const P = {};
  // the hollow
  const cave = site('hollow', 'yetiHollow', 'cave', 'yeti');
  const nest = site('nest', 'yetiNest') || cave || D.hollow;
  const mouth = site('caveMouth', 'hollowMouth', 'mouth') || { x: nest.x + 3, z: nest.z + 3 };
  P.hollow = { x: (cave || nest).x, z: (cave || nest).z, ry: cave?.ry ?? cave?.face ?? Math.PI / 4, nest: { x: nest.x, z: nest.z }, mouth: { x: mouth.x, z: mouth.z } };
  // the pools (top first: the highest)
  const pools = (Array.isArray(L.POOLS) ? L.POOLS : []).map((p) => ({ x: p.x, z: p.z, r: p.r ?? p.radius ?? 2, y: p.y ?? p.surface ?? H(p.x, p.z), depth: p.depth ?? 0.7 }));
  pools.sort((a, b) => b.y - a.y);
  P.pools = pools.length ? pools : [{ x: D.springs.x, z: D.springs.z, r: 2.2, y: H(D.springs.x, D.springs.z), depth: 0.7 }];
  P.soakRy = Math.PI / 4;
  const tarn = L.TARN ? { x: L.TARN.x, z: L.TARN.z, r: L.TARN.r ?? L.TARN.radius ?? 4 } : D.tarn;
  P.tarn = tarn;
  // the loop: hollow mouth, the tarn's shore, the springs, back (the plan's paths when it names them)
  const loop = dig(L, ['LIFE_ROUTES.yeti', 'ROUTES.yeti']);
  P.yetiLoop = Array.isArray(loop) ? loop : [[P.hollow.mouth.x, P.hollow.mouth.z], [tarn.x + tarn.r + 1.5, tarn.z], [P.pools[0].x + 2, P.pools[0].z - 2], [P.hollow.mouth.x + 2, P.hollow.mouth.z + 2]];
  P.stopsAt = [
    { x: tarn.x + tarn.r + 1.2, z: tarn.z, kind: 'tarn', dur: 14 },
    { x: P.pools[0].x, z: P.pools[0].z, kind: 'soak', dur: 80 },
  ];
  P.ridge = dig(L, ['LIFE_ROUTES.ridge']) || [[P.hollow.x + 4, P.hollow.z - 3], [D.summit.x - 6, D.summit.z + 2]];
  P.pasture = site('pasture') || { x: D.springs.x + 6, z: D.springs.z + 4, r: 8 };
  P.pasture.r ??= 8;
  P.shelter = [{ x: D.pines.x, z: D.pines.z }, { x: D.pines.x + 2, z: D.pines.z + 1.5 }, { x: D.pines.x - 1, z: D.pines.z + 2.5 }];
  P.crags = [];
  for (let i = 0; i < 6; i++) {
    const x = D.shoulder.x + (i - 2.5) * 3, z = D.shoulder.z + ((i * 7) % 5) - 2;
    P.crags.push({ x, y: H(x, z), z });
  }
  P.boulder = { ...P.crags[2], ry: Math.PI / 4 };
  P.hareRange = { x: tarn.x, z: tarn.z, r: tarn.r + 6 };
  P.leopard = { ledge: { x: D.spur.x, y: H(D.spur.x, D.spur.z + 6), z: D.spur.z + 6, ry: Math.PI / 4 }, path: [[D.spur.x - 4, D.spur.z + 6], [D.spur.x + 4, D.spur.z + 6]] };
  const k = site('kitchenDoor', 'kitchen');
  P.cat = { x: k ? k.x : D.kitchen.x, y: k ? k.y ?? H(k.x, k.z) : H(D.kitchen.x, D.kitchen.z), z: k ? k.z + 1 : D.kitchen.z + 4, ry: Math.PI / 4, sill: null };
  P.perches = [];
  P.cable = [];
  P.wheels = [{ x: D.summit.x, y: H(D.summit.x, D.summit.z) + 10, z: D.summit.z, r: 9 }, { x: D.tower.x, y: H(D.tower.x, D.tower.z) + 16, z: D.tower.z, r: 6 }];
  P.cover = [];
  return finish(K, P);
}

// ---- the monastery's plan (scenes/monastery/layout.js, Nov 14: SITES, POOLS, TARN, CAVE, LIFT, PATHS, zones)
function fromPlan(K, L) {
  const S = L.SITES;
  const H = (x, z) => L.height(x, z);
  const path = (name) => (L.PATHS.find((p) => p.name === name)?.pts || []).map((q) => [q[0], q[1]]);
  const rev = (a) => a.slice().reverse();
  const P = {};
  // the Hollow: the nest just inside the cave, the mouth a step out of it; he faces out (south-east, to the camera)
  const dir = L.CAVE.dir;
  const mouth = { x: L.CAVE.mouth.x + dir[0] * 1.4, z: L.CAVE.mouth.z + dir[1] * 1.4 };
  P.hollow = { x: S.hollow.x, z: S.hollow.z, ry: Math.atan2(dir[0], dir[1]), nest: { x: S.nest.x + dir[0] * 0.3, z: S.nest.z + dir[1] * 0.3 }, mouth };
  P.pools = L.POOLS.map((p) => ({ x: p.x, z: p.z, r: p.r, y: p.y, depth: p.depth }));
  P.soakRy = Math.PI / 4;
  P.tarn = { x: L.TARN.x, z: L.TARN.z, r: Math.max(L.TARN.rx, L.TARN.rz) };
  // his night walk, out and back: the nest, out of the cave, down the ledge past the tarn, across the Spur and the
  // rope bridge, round the dormitory, out of the south door, down the Springs stair to the top pool; home the same way
  const ledge = rev(path('ledge')); // Hollow (north) to the Spur
  const spur = path('spur'); // the Spur path runs east (the bridge) to west (the hut)
  const bridge = rev(path('bridge')); // the Spur end to the courtyard
  const stair = rev(path('springsStair')); // the south door down to the top pool
  const top = P.pools[0];
  const out = [
    [P.hollow.nest.x, P.hollow.nest.z],
    [mouth.x, mouth.z],
    ...ledge,
    // off the ledge's foot, east along the Spur to the bridge
    ...spur.filter((q) => q[0] > -36.5).sort((a, b) => a[0] - b[0]),
    ...bridge,
    [-1.5, 6.0],
    ...stair,
  ];
  // stop short of the water: he wades in for the soak by himself
  const pts = [];
  for (const q of out) {
    const l = pts[pts.length - 1];
    if (!l || Math.hypot(l[0] - q[0], l[1] - q[1]) > 0.3) pts.push(q);
  }
  P.yetiLoop = [...pts, ...rev(pts).slice(1, -1)];
  // the stops: the tarn (from the ledge where it passes the tarn's west shore) and the top pool
  let best = null, bd = Infinity;
  for (const q of ledge) {
    const d = Math.hypot(q[0] - L.TARN.x, q[1] - L.TARN.z);
    if (d < bd) {
      bd = d;
      best = q;
    }
  }
  const tq = best || [L.TARN.x - 5, L.TARN.z];
  P.stopsAt = [
    { x: tq[0], z: tq[1], kind: 'tarn', dur: 14, face: { x: L.TARN.x, z: L.TARN.z } },
    { x: pts[pts.length - 1][0], z: pts[pts.length - 1][1], kind: 'soak', dur: 80, at: { x: top.x, z: top.z } },
  ];
  // the blizzard (look round 2, R2-L1): along the West Spur's south rim over the Pine Steps, about a metre in from its
  // edge (y 17 to 18.7, the cliff dropping to the pines at y 9 in front of him), where the default view (az 45) sees
  // him across the top of the frame behind the yaks' huddle at the pasture, the Spur's snow behind him. (Round 1 sent
  // him up the switchback to the Summit's north rim: 70 m from the herd and behind the summit from az 45.) He leaves
  // his loop where the ledge path comes down onto the Spur (`ridgeJoin`), crosses the Spur's top to the rim
  // (`ridgeWay`, from the join), and walks the rim (`ridge`, west to east) slowly, with stops.
  const foot = ledge[ledge.length - 1];
  P.ridgeJoin = { x: foot[0], z: foot[1] };
  P.ridgeWay = [[foot[0], foot[1]], [-37.6, 1.4], [-38.8, 5.5]];
  P.ridge = [[-44.6, 5.9], [-42.2, 6.0], [-39.8, 5.8], [-37.4, 5.6], [-35.2, 5.3], [-33.6, 5.0]];
  // the yaks: the pasture by day, a huddle in a blizzard, the edge of the Pine Steps at night
  P.pasture = { x: S.pasture.x, z: S.pasture.z, r: S.pasture.r };
  P.huddle = { x: S.pasture.x + 1.5, z: S.pasture.z - 1.5 };
  P.shelter = [];
  {
    const cands = [];
    for (let x = -34; x <= -18; x += 1.0) for (let z = 14; z <= 32; z += 1.0) {
      const pz = L.zones.pine(x, z);
      if (pz < 0.08 || pz > 0.55) continue;
      if (!L.walkable(x, z) || L.slopeAt(x, z) > 18 || L.reserved(x, z, 0.8)) continue;
      cands.push({ x, z, d: Math.hypot(x - S.pasture.x, z - S.pasture.z) });
    }
    cands.sort((a, b) => a.d - b.d);
    for (const c of cands) if (P.shelter.length < 3 && P.shelter.every((q) => Math.hypot(q.x - c.x, q.z - c.z) > 2.6)) P.shelter.push({ x: c.x, z: c.z });
    if (P.shelter.length < 3) P.shelter = [{ x: -24, z: 24 }, { x: -25.5, z: 26 }, { x: -23, z: 26.5 }];
  }
  // the ibex: ledges along the East Shoulder's crags near the big male's boulder
  P.crags = [];
  {
    const R0 = S.ibexRock;
    const cands = [];
    for (let x = R0.x - 12; x <= R0.x + 12; x += 0.9) for (let z = R0.z - 12; z <= R0.z + 12; z += 0.9) {
      if (Math.hypot(x - R0.x, z - R0.z) < 2.2) continue;
      if (L.zones.crag(x, z) < 0.35 || L.slopeAt(x, z) > 38 || L.edgeDist(x, z) < 2.5 || L.reserved(x, z, 0.4)) continue;
      if (K.view && K.view.hidden(x, H(x, z), z, 0.6)) continue;
      cands.push({ x, z, d: Math.hypot(x - R0.x, z - R0.z) });
    }
    cands.sort((a, b) => a.d - b.d);
    for (const c of cands) if (P.crags.length < 10 && P.crags.every((q) => Math.hypot(q.x - c.x, q.z - c.z) > 2.2)) P.crags.push({ x: c.x, z: c.z, y: H(c.x, c.z) });
    // the boulder: an anchor's top when a module gives one, else the drawn rock's own top under him (a ray down onto
    // the terrain's rocks: terrain reshapes its boulders, so the plan's height is not it), else the highest surface
    const prop = dig(K.modules, ['props.anchors.ibexRock', 'props.ibexRock', 'terrain.ibexRock']);
    const ray = rockTop(K, R0.x, R0.z);
    const stand = K.world.standHeight(R0.x, R0.z);
    const top = prop && typeof prop.top === 'number' ? prop.top : ray !== null ? Math.max(ray, H(R0.x, R0.z)) : stand;
    P.boulder = { x: R0.x, z: R0.z, y: top, ry: -Math.PI / 4 + 0.2, from: prop && typeof prop.top === 'number' ? 'anchor' : ray !== null ? 'ray' : 'surface' };
  }
  P.hareRange = { x: L.TARN.x - 1, z: L.TARN.z + 1, r: 9 };
  // the leopard's shelf on the Spur's south cliff: she pads its length
  const LL = S.leopardLedge;
  P.leopard = { ledge: { x: LL.x, y: LL.y, z: LL.z, ry: LL.ry ?? 0 }, path: [[LL.x - 1.25, LL.z], [LL.x + 1.25, LL.z]] };
  // the cat: by day on the deep sill high on the kitchen's east wall (buildings.anchors.catSill, look round 2: the wall
  // the default view sees, over the courtyard wall's coping), at night on the warm doorstep (buildings.anchors
  // .kitchenStep, the west door into the courtyard); without those anchors, spots on the ground by the south wall and
  // the west door
  const BA = dig(K.modules, ['buildings.anchors']) || {};
  const kb = BA.kitchen || {};
  const [dx, dz] = L.toWorld(S.kitchen, 0, S.kitchen.d / 2 + 0.55);
  const [sx, sz] = L.toWorld(S.kitchen, S.kitchen.w / 2 + 0.55, 0.6);
  const sill = asPoint(BA.catSill), step = asPoint(BA.kitchenStep);
  if (step && typeof step.y === 'number') {
    // curled on the step a little off its middle (the door stays clear), lying along it
    const ry = BA.kitchenStep.ry ?? S.kitchen.ry;
    const ox = Math.cos(ry), oz = -Math.sin(ry);
    P.cat = { x: step.x + ox * 0.35, z: step.z + oz * 0.35, y: step.y, ry: ry + Math.PI / 2, out: { x: Math.sin(ry), z: Math.cos(ry) } };
  } else {
    const door = asPoint(kb.doorstep) || { x: dx, z: dz };
    P.cat = { x: door.x, z: door.z, y: door.y, ry: S.kitchen.ry };
  }
  if (sill && typeof sill.y === 'number') {
    // loafing along the sill, her face turned a little out to the default view (az 45); `out` is the way down off it
    // (the sill's facing)
    const ry = BA.catSill.ry ?? 0;
    P.catSun = { x: sill.x, z: sill.z, y: sill.y, ry: ry - Math.PI / 2 + 0.35, raised: true, out: { x: Math.sin(ry), z: Math.cos(ry) } };
    // her way up (look round 2): the sill is over the narrow lane behind the kitchen, reached from the courtyard round
    // the kitchen's south end and in at the lane's south mouth (buildings gives the lane's points: `via`, inside it
    // from `lane` on); from the doorstep she first goes round the water barrels by its south-west corner. The last
    // point is the foot she hops up from.
    const via = Array.isArray(BA.catSill.via) && Array.isArray(BA.catSill.via[0]) ? BA.catSill.via : null;
    if (via) {
      const lane = BA.catSill.lane ?? via.length - 1;
      const way = [L.toWorld(S.kitchen, S.kitchen.w / 2 - 1.2, S.kitchen.d / 2 + 1.5), L.toWorld(S.kitchen, S.kitchen.w / 2 + 2.0, S.kitchen.d / 2 + 1.5)].map(([x, z]) => ({ x, z }));
      via.forEach(([x, z], i) => way.push({ x, z, lane: i >= lane }));
      P.catSun.way = way;
    }
  } else {
    const sun = asPoint(kb.sill) || asPoint(kb.catSpot) || { x: sx, z: sz };
    P.catSun = { x: sun.x, z: sun.z, y: sun.y, ry: 0.55 };
  }
  // the choughs: wheeling over the summit and the bell tower; perched on the cable (and on roofs when buildings
  // gives perches); roosting in the bell tower's open top
  const bt = S.bellTower;
  P.wheels = [{ x: S.summit.x, y: H(S.summit.x, S.summit.z) + 11, z: S.summit.z, r: 10 }, { x: bt.x - 2, y: H(bt.x, bt.z) + (bt.h || 11) + 5, z: bt.z + 2, r: 7 }];
  P.roost = { x: bt.x, y: H(bt.x, bt.z) + (bt.h || 11) - 1.5, z: bt.z };
  P.perches = [];
  const bp = dig(K.modules, ['buildings.anchors.perches', 'buildings.anchors.roofs', 'buildings.perches']);
  if (Array.isArray(bp)) for (const q of bp) {
    const p = asPoint(q);
    if (p && typeof p.y === 'number') P.perches.push(p);
  }
  // the roof ridges (buildings.anchors.ridges: { a, b } lines along each ridge's top), a spot every metre or so,
  // set on the ridge's snow (RIDGE_SNOW over the line) and clear of its ends
  const RIDGE_SNOW = 0.2;
  const rd = dig(K.modules, ['buildings.anchors.ridges', 'buildings.ridges']);
  if (Array.isArray(rd)) for (const r of rd) {
    const a = asPoint(r?.a), b = asPoint(r?.b);
    if (!a || !b || typeof a.y !== 'number' || typeof b.y !== 'number') continue;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const n = Math.floor((len - 0.6) / 0.95);
    for (let k = 0; k <= n; k++) {
      const t = n > 0 ? 0.3 / len + (k / n) * (1 - 0.6 / len) : 0.5;
      P.perches.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t + RIDGE_SNOW, z: a.z + (b.z - a.z) * t, ridge: true });
    }
  }
  // the lift's rope: the lift module's own points along both lines (its last span is held level to a sheave pier in
  // front of the upper station, so the plan's L.LIFT.cableAt is off there); they lift off when the rope moves
  P.cable = [];
  const lift = K.modules.lift;
  if (Array.isArray(lift?.cablePoints) && lift.cablePoints.length) {
    const pylons = lift.pylons || L.LIFT?.pylons || [];
    for (const q of lift.cablePoints) {
      if (!Number.isFinite(q?.x) || !Number.isFinite(q?.y)) continue;
      if (pylons.some((p) => Math.hypot(p.x - q.x, p.z - q.z) < 2.5)) continue;
      P.perches.push({ x: q.x, y: q.y, z: q.z, cable: true, line: q.line });
    }
  } else if (L.LIFT && typeof L.LIFT.cableAt === 'function') {
    const o = [0, 0, 0];
    for (let t = 0.12; t <= 0.88; t += 0.016) {
      L.LIFT.cableAt(t, o);
      // not right by a pylon (the wheels and the hanger)
      if (L.LIFT.pylons.some((q) => Math.hypot(q.x - o[0], q.z - o[2]) < 2.5)) continue;
      P.perches.push({ x: o[0], y: o[1] + 0.03, z: o[2], cable: true });
    }
  }
  P.cover = [];
  // the cave mouth's sides and the cairns hide a yeti too
  const px = -dir[1], pz = dir[0];
  for (const k of [1, -1]) P.cover.push({ x: L.CAVE.mouth.x + px * k * (L.CAVE.hw + 0.9), z: L.CAVE.mouth.z + pz * k * (L.CAVE.hw + 0.9), r: 0.9 });
  for (const k of ['cairnLanding', 'cairnWest', 'cairnNorth', 'cairnEast']) if (S[k]) P.cover.push({ x: S[k].x, z: S[k].z, r: S[k].r || 0.8 });
  return P;
}

/**
 * the top of the terrain's drawn rock at (x, z): a ray down onto its meshes ('terrain:rocks'), the median of five
 * hits round the spot (a lumpy top: where four hooves stand), or null when nothing is there
 */
const _ray = new THREE.Raycaster();
function rockTop(K, x, z) {
  let g = null;
  K.scene?.traverse?.((o) => {
    if (!g && o.name === 'terrain:rocks') g = o;
  });
  if (!g) return null;
  g.updateMatrixWorld(true);
  const ys = [];
  for (const [ox, oz] of [[0, 0], [0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3]]) {
    _ray.set(new THREE.Vector3(x + ox, 400, z + oz), new THREE.Vector3(0, -1, 0));
    const hit = _ray.intersectObject(g, true)[0];
    if (hit) ys.push(hit.point.y);
  }
  if (ys.length < 3) return null;
  ys.sort((a, b) => a - b);
  return ys[Math.floor(ys.length / 2)];
}

function structuredCloneSafe(o) {
  return JSON.parse(JSON.stringify(o));
}

/** what every place table gets: heights filled in, the yeti's stops as arc lengths on his loop, cover from colliders */
function finish(K, P) {
  const world = K.world;
  const H = (x, z) => world.heightAt(x, z);
  const loop = new Track(P.yetiLoop, true);
  P.yetiStops = (P.stopsAt || []).map((q) => ({ ...q, s: loop.nearest(q.x, q.z) }));
  P.yetiStops.push({ s: 0, kind: 'home', dur: 0 });
  P.yetiStops.sort((a, b) => a.s - b.s);
  for (const p of P.pools || []) if (p.y === undefined) p.y = H(p.x, p.z);
  for (const c of P.crags || []) if (c.y === undefined) c.y = H(c.x, c.z);
  if (P.boulder && P.boulder.y === undefined) P.boulder.y = H(P.boulder.x, P.boulder.z);
  if (P.cat && P.cat.y === undefined) P.cat.y = world.standHeight(P.cat.x, P.cat.z);
  if (P.leopard?.ledge && P.leopard.ledge.y === undefined) P.leopard.ledge.y = H(P.leopard.ledge.x, P.leopard.ledge.z);
  // cover: rocks and pines from the colliders (circles of a hiding size), plus the table's own
  P.cover = [...(P.cover || [])];
  for (const c of world.colliders || []) {
    if (c.r !== undefined && c.r >= 0.35 && c.r <= 3.2) P.cover.push({ x: c.x, z: c.z, r: c.r });
  }
  const trees = K.modules.flora?.trees;
  if (Array.isArray(trees)) for (const t of trees) if (typeof t.x === 'number') P.cover.push({ x: t.x, z: t.z, r: Math.min(1.4, (t.r || 1.2) * 0.5) });
  return P;
}
