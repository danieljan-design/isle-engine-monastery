import * as THREE from 'three';
import { defineRamp } from '../../engine/palette.js';
import { makeVaryingMaterial } from '../../engine/material.js';
import { Track, clamp, lerp, TAU, RAMP } from './life-kit.js';

// The yeti's turnips (look round 3, enrichment 3). E at the turnip heap in the Hollow: the mountaineer takes one (it
// rides in his free left mitten). E again with nothing in front of him: he crouches and sets it on the snow. That
// night the yeti, passing on his walk, turns off to it, sniffs it, sits down and eats it (a little munch, four bites)
// and gives a happy huff; it is gone in the morning, and his line out to it and back is in the morning's tracks. A
// turnip on the ground can be picked up again (E).
//
// He finds the ones he can reach from his night loop: within 14 m of it, by a clear straight way (walkable ground, no
// wall or rock between). The others lie where they are. At most three on the ground (taking a fourth, the oldest one
// out of view goes). A jump of the clock into the morning (a still at 8 h) counts the night as passed: the reachable
// ones are eaten, their detours in the tracks.
//
// The turnip is this file's own small mesh (one instanced draw, a violet shoulder fading to a cream root and three
// dark leaves, the heap's colours), never the props' heap.
//
// World events: the yeti's (life-yeti.js) 'yeti' { what: 'sniff' | 'munch' | 'huff' }; here nothing.

const REACH = 14; // metres from his loop
const MAX_GROUND = 3;
const SLOT = { held: 0, ground: 1, yeti: 4, n: 5 };

let rampsDone = false;
function ramps() {
  if (rampsDone) return;
  rampsDone = true;
  // the props' heap colours (props-mat.js mprops.turnip / mprops.leaf), our own names
  defineRamp(RAMP('turnip'), ['#2c1a2b', '#462644', '#62385c', '#835474', '#a37d93', '#c0a9b2', '#d8cbc8']);
  defineRamp(RAMP('turnipLeaf'), ['#16211c', '#1f2f26', '#2a3f31', '#374f3c', '#466049', '#587157']);
}

/** a turnip about 0.2 m across, its root at y 0 (the bottom), the leaves up to about 0.3 m */
function turnipGeometry() {
  const body = new THREE.LatheGeometry(
    [[0, 0], [0.025, 0.012], [0.06, 0.035], [0.092, 0.07], [0.105, 0.11], [0.098, 0.15], [0.07, 0.18], [0.03, 0.195], [0, 0.198]].map(([r, y]) => new THREE.Vector2(r, y)),
    9,
  );
  const geos = [body.toNonIndexed()];
  // the root's tail
  geos.push(new THREE.ConeGeometry(0.014, 0.06, 4).rotateX(Math.PI).translate(0, -0.02, 0).toNonIndexed());
  // three leaves
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU + 0.4;
    const g = new THREE.ConeGeometry(0.03, 0.15, 4).translate(0, 0.075, 0);
    g.rotateZ(0.42);
    g.rotateY(a);
    g.translate(0, 0.19, 0);
    geos.push(g.toNonIndexed());
  }
  // merge, with the ramp blend (leaves 1) and a light shift (violet shoulders lighter, the root's cream lower down)
  let count = 0;
  for (const g of geos) count += g.attributes.position.count;
  const pos = new Float32Array(count * 3), col = new Float32Array(count * 3);
  let o = 0;
  geos.forEach((g, gi) => {
    const p = g.attributes.position.array;
    for (let i = 0; i < g.attributes.position.count; i++) {
      pos.set([p[i * 3], p[i * 3 + 1], p[i * 3 + 2]], (o + i) * 3);
      const y = p[i * 3 + 1];
      // (the body's top half a violet shoulder, its bottom a cream root: the ramp runs violet dark to cream light)
      col.set([gi < 2 ? (y < 0.09 ? 0.26 : 0.04) : 0.05, gi >= 2 ? 1 : 0, 0], (o + i) * 3);
    }
    o += g.attributes.position.count;
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  // (a big one: it has to read as a pale violet dot in his mitten at play zoom)
  g.scale(1.25, 1.25, 1.25);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

export function buildTurnips(K, places) {
  ramps();
  const { world, rig, cond } = K;
  const L = K.L || {};
  const mat = makeVaryingMaterial({ ramp: RAMP('turnip'), ramp2: RAMP('turnipLeaf'), grain: 0.3, wrap: 0.3, sunK: 0.6, skyK: 0.3, outline: 0.7, snow: 0, lift: 0.1 });
  const mesh = new THREE.InstancedMesh(turnipGeometry(), mat, SLOT.n);
  mesh.name = 'life:turnips';
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.count = 0;
  K.scene.add(mesh);
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < SLOT.n; i++) mesh.setMatrixAt(i, zero);
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _e = new THREE.Euler();

  const hero = () => K.modules.characters?.mountaineer || null;
  const loop = places.yetiLoop?.length > 1 ? new Track(places.yetiLoop, true) : null;

  // ---- the heap (the props' anchor, else the plan's spot)
  const ha = K.modules.props?.anchors?.turnips || null;
  const hs = L.SITES?.turnips || null;
  const heapAt = ha && Number.isFinite(ha.x) ? { x: ha.x, z: ha.z, y: ha.y } : hs ? { x: hs.x + 0.35, z: hs.z - 0.45, y: world.heightAt(hs.x + 0.35, hs.z - 0.45) + 0.3 } : null;

  const ground = []; // { x, y, z, ry, it, leave: [{ x, z }], t (seconds since it was set down), eaten }
  let held = null; // the turnip in his mitten: the item the hero holds
  let yetiK = 0; // the one the yeti eats: how much is left (0..1), and where (his hand's matrix)
  let yetiOn = false;
  const yetiM = new THREE.Matrix4();

  /** a clear straight way for the yeti from (ax, az) to (bx, bz): walkable, no collider, no big step */
  function clearWay(ax, az, bx, bz) {
    const d = Math.hypot(bx - ax, bz - az);
    const n = Math.max(2, Math.ceil(d / 0.4));
    let lastY = world.standHeight(ax, az);
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const x = lerp(ax, bx, t), z = lerp(az, bz, t);
      if (world.walkable && !world.walkable(x, z)) return false;
      if (L.waterDepthAt && L.waterDepthAt(x, z) > 0.3) return false;
      const y = world.standHeight(x, z);
      if (Math.abs(y - lastY) > 0.55) return false;
      lastY = y;
      // the last half metre is the turnip's own spot
      if (d * (1 - t) < 0.5) continue;
      for (const c of world.colliders) {
        if (c.enabled === false) continue;
        if (c.r !== undefined) {
          if (Math.hypot(x - c.x, z - c.z) < c.r + 0.45) return false;
        } else {
          const cs = Math.cos(-(c.ry || 0)), sn = Math.sin(-(c.ry || 0));
          const lx = (x - c.x) * cs - (z - c.z) * sn, lz = (x - c.x) * sn + (z - c.z) * cs;
          if (Math.abs(lx) < c.hw + 0.45 && Math.abs(lz) < c.hd + 0.45) return false;
        }
      }
    }
    return true;
  }
  /** the points of his loop he can turn off at to reach (x, z) (within REACH, a clear way), nearest first */
  function leavePoints(x, z) {
    if (!loop) return [];
    const out = [];
    const o = {};
    for (let s = 0; s < loop.len; s += 1.0) {
      loop.at(s, o);
      const d = Math.hypot(o.x - x, o.z - z);
      if (d > REACH) continue;
      if (d < 0.9 || clearWay(o.x, o.z, x, z)) out.push({ x: o.x, z: o.z, s, d });
    }
    out.sort((a, b) => a.d - b.d);
    // a few, spread along the loop (it passes most places twice: out and home)
    const keep = [];
    for (const p of out) if (keep.length < 6 && keep.every((q) => Math.abs(q.s - p.s) > 3)) keep.push(p);
    return keep;
  }

  function place(t) {
    _p.set(t.x, t.y, t.z);
    _e.set(0.25, t.ry, 0.12);
    _q.setFromEuler(_e);
    _s.setScalar(1);
    _m.compose(_p, _q, _s);
  }

  // ---- E at the heap: take one
  const heapIt = heapAt
    ? world.addInteractable({
        id: 'life:turnipHeap',
        pos: [heapAt.x, heapAt.y, heapAt.z],
        r: 0.45,
        label: 'Take a turnip',
        icon: 'hand',
        kind: 'turnip',
        onInteract(actor) {
          if (!actor?.hold || actor.holding) return false;
          take(actor);
          return true;
        },
      })
    : null;

  /** the item the hero carries: drawn at his mitten, set down where he puts it */
  function take(actor) {
    held = {
      kind: 'turnip',
      /** m: the left mitten's world matrix (his hand bone), each drawn frame */
      draw(m) {
        // in the fist, a little forward and down, leaves up out of the mitten's top
        _m.makeTranslation(0.25, 0.43, 0.07);
        _m.premultiply(m);
        mesh.setMatrixAt(SLOT.held, _m);
        mesh.instanceMatrix.needsUpdate = true;
        held.drawn = true;
      },
      /** set it down at (x, y, z): true when it took it */
      put(x, y, z, ry) {
        return drop(x, y, z, ry);
      },
      drawn: false,
    };
    actor.hold(held);
  }
  function drop(x, y, z, ry) {
    if (L.waterDepthAt && L.waterDepthAt(x, z) > 0.05) return false;
    // at most three lie about: the oldest one out of view goes
    if (ground.length >= MAX_GROUND) {
      const old = ground.find((g) => !inSight(g.x, g.z)) || ground[0];
      remove(old);
    }
    const t = { x, y: world.standHeight(x, z, y + 0.3), z, ry, t: 0, eaten: false, leave: leavePoints(x, z), it: null };
    t.it = world.addInteractable({
      id: `life:turnip${(turnipId++ % 99) + 1}`,
      pos: [x, t.y + 0.2, z],
      r: 0.3,
      label: 'Pick up the turnip',
      icon: 'hand',
      kind: 'turnip',
      onInteract(actor) {
        if (!actor?.hold || actor.holding || t.eaten || t.claimed) return false;
        remove(t);
        take(actor);
        return true;
      },
    });
    ground.push(t);
    held = null;
    return true;
  }
  let turnipId = 0;
  function remove(t) {
    const i = ground.indexOf(t);
    if (i >= 0) ground.splice(i, 1);
    if (t.it) {
      t.it.enabled = false;
      const j = world.interactables.indexOf(t.it);
      if (j >= 0) world.interactables.splice(j, 1);
    }
  }
  const inSight = (x, z) => {
    const r = (900 / Math.max(2, rig.ppu)) * 0.5;
    return Math.abs(x - rig.target.x) < r * 1.1 && Math.abs(z - rig.target.z) < r * 1.1;
  };

  // ---- the yeti's side (life-yeti.js asks)
  const api = {
    mesh,
    ground,
    get held() {
      return held;
    },
    /** a turnip he can turn off to from where he is on his walk: { t, leave } or null */
    offerAt(x, z) {
      for (const t of ground) {
        if (t.eaten || t.claimed) continue;
        for (const p of t.leave) if (Math.hypot(p.x - x, p.z - z) < 1.1) return { t, leave: p };
      }
      return null;
    },
    /** he has it: it leaves the ground (no more E on it) */
    claim(t) {
      t.claimed = true;
      if (t.it) t.it.enabled = false;
    },
    /** in his hand while he eats: m his hand's world matrix, k how much is left (1 .. 0) */
    inHand(m, k) {
      yetiM.copy(m);
      yetiK = k;
      yetiOn = k > 0.02;
    },
    /** eaten: gone, and his way to it goes into the morning's tracks */
    eaten(t, leave) {
      t.eaten = true;
      yetiOn = false;
      remove(t);
      if (leave && K.tracks?.detour) K.tracks.detour(leave, t);
    },
    /** the night passed while nobody watched (a jump into the morning): the reachable ones are eaten */
    nightPassed() {
      for (const t of ground.slice()) if (t.leave.length && !t.claimed) api.eaten(t, t.leave[0]);
    },
    stats: () => ({ ground: ground.length, held: !!held, reach: ground.map((t) => t.leave.length) }),
    /** test hooks: give him one / set one down at (x, z) */
    give() {
      const h = hero();
      if (h && !h.holding) take(h);
      return !!held;
    },
    drop: (x, z) => drop(x, world.standHeight(x, z), z, 0),
  };

  let wasMorning = false;
  function update(dt) {
    if (heapIt) heapIt.enabled = !hero()?.holding;
    for (const t of ground) t.t += dt;
    // a jump of the clock into the morning: the night has passed
    const morning = cond.hour >= 5 && cond.hour < 11;
    if (cond.jump && morning && !wasMorning) api.nightPassed();
    wasMorning = morning;
  }

  function draw() {
    let any = false;
    // the one in his mitten (the hero draws it after posing: held.draw), else hidden
    if (!held || !hero()?.holding) mesh.setMatrixAt(SLOT.held, zero);
    else any = true;
    for (let i = 0; i < MAX_GROUND; i++) {
      const t = ground[i];
      if (t && !t.claimed) {
        place(t);
        mesh.setMatrixAt(SLOT.ground + i, _m);
        any = true;
      } else mesh.setMatrixAt(SLOT.ground + i, zero);
    }
    if (yetiOn) {
      // shrinking with every bite
      _m.makeScale(0.6 + 0.4 * yetiK, 0.35 + 0.65 * yetiK, 0.6 + 0.4 * yetiK);
      _m.premultiply(yetiM);
      mesh.setMatrixAt(SLOT.yeti, _m);
      any = true;
    } else mesh.setMatrixAt(SLOT.yeti, zero);
    mesh.count = any ? SLOT.n : 0;
    mesh.instanceMatrix.needsUpdate = true;
  }

  api.update = update;
  api.draw = draw;
  return api;
}
