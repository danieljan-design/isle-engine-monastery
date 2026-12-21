import * as THREE from 'three';
import { Rng, vnoise, clamp } from '../../engine/noise.js';
import { merge } from '../../engine/geo.js';
import { LAYER_SHADOW } from '../../engine/core.js';
import { groundFor } from '../../engine/ground.js';
import { ST, CAB, CABIN_J, makeLiftMaterials } from './lift-kit.js';
import { buildStation, buildPylon, buildCabin, buildSheavePier } from './lift-parts.js';
import { makeCable } from './lift-cable.js';

// The cable lift (docs/monastery/DESIGN.md section 5; notes docs/monastery/lift.md): the lower station on the Lift
// Landing, the upper one on the Summit's east end, two timber lattice pylons on the East Shoulder (and a slim sheave
// tower at the summit's edge), one hauling rope (a loop, two lines) and one painted cabin that shuttles between the
// stations on the east line.
//
//   The cabin waits at a station, rides about 28 s end to end (eased away and in), waits at the other. With nobody
//   riding it goes by itself every couple of minutes. E on either station's deck calls it when it is away, then
//   boards the mountaineer (hero.carry), carries him over and lets him off on the far deck. It sways on its hanger
//   with the wind (world.wind, the sky's) and when it starts and stops. Both bull-wheels turn while it moves.
//   World events: 'lift' { phase: 'depart' | 'arrive', station: 'lower' | 'upper', rider } for sound.
//
// build(ctx) -> {
//   cabin: { group, pos, grip, floor }   the cabin's group and its live world points (Vector3s)
//   state                                 live: { phase, at, to, t (0 lower dock .. 1 upper dock), speed, moving, rider }
//   call(station), ride(station?)         station: 0 | 1 | 'lower' | 'upper'
//   cablePoints, cableLines               points along the rope where birds may land ({ x, y, z, line, t })
//   stations, pylons, wheels, stats(), update(dt, t)
// }
// Test hooks: window.__monasteryLift = { go(t), ride(station?), call(station), release(), state(), lift }.

const RIDE = {
  vmax: 3.0, // m/s along the rope
  ramp: 4.6, // s to reach it (and to stop), a smooth S
  auto: [95, 145], // s between its own runs with nobody about
  board: 0.95, // s for the hero's step in
  alight: 1.0,
  before: 1.1, // s from the hero aboard to the start
  after: 0.7, // s from the stop to the hero stepping off
  callDelay: 1.6, // s from a call to the start
};
const G = 9.8;
const NAMES = ['lower', 'upper'];

export async function build(ctx) {
  const { scene, world, env, engine, rig } = ctx;
  const L = ctx.layout;
  if (!L?.LIFT?.cableAt || !L.LIFT.lower) throw new Error('lift: the plan has no LIFT');
  const t0 = performance.now();
  const M = makeLiftMaterials();
  const rng = new Rng(4127);
  const ground = groundFor(ctx);
  const Y = new THREE.Vector3(0, 1, 0);
  const groups = [];
  const statics = []; // the stations, pylons and pier: merged into one mesh per material once built (mergeStatic)

  // ---- the stations ----------------------------------------------------------------------------------------
  const stations = [L.LIFT.lower, L.LIFT.upper].map((s, i) => {
    // the cabin's side (canonical +u) is the world's east at both ends: the lower station's local -x, the upper's +x
    const S = (i === 0 ? 1 : -1) * CABIN_J;
    const b = buildStation(M, { S, seed: 31 + i * 17, name: `lift-${NAMES[i]}` });
    b.group.position.set(s.x, s.y, s.z);
    b.group.rotation.y = s.ry;
    statics.push(b.group);
    const toW = (v) => v.clone().applyAxisAngle(Y, s.ry).add(new THREE.Vector3(s.x, s.y, s.z));
    const st = { i, name: NAMES[i], site: s, S, built: b, board: toW(b.board), lamp: toW(b.lamp), flag: toW(b.flag) };
    // facing out over the steps (the way he steps off), and into the cabin
    const out = new THREE.Vector3(S, 0, 0).applyAxisAngle(Y, s.ry);
    st.faceOut = Math.atan2(out.x, out.z);
    st.faceIn = Math.atan2(-out.x, -out.z);
    // colliders (canonical u across, z along; the plan's note: world boxes turn the other way, ry -site.ry)
    const box = (u0, z0, u1, z1, top) => {
      const lx = (S * (u0 + u1)) / 2, lz = (z0 + z1) / 2;
      const [x, z] = L.toWorld(s, lx, lz);
      const c = { x, z, hw: Math.abs(u1 - u0) / 2, hd: Math.abs(z1 - z0) / 2, ry: -s.ry };
      if (top !== undefined) c.top = s.y + top;
      return world.addCollider(c);
    };
    const circ = (u, z, r) => {
      const [x, zz] = L.toWorld(s, S * u, z);
      return world.addCollider({ x, z: zz, r });
    };
    // the base as one block from the ground (off once he stands on it); walls, railings, the pier, the frame posts
    box(ST.U0, ST.Z0, ST.U1, ST.Z1, ST.top - 0.45);
    box(ST.U0, ST.Z0, ST.U0 + 0.14, ST.stepZ0 - 0.07);
    box(ST.U0, ST.stepZ1 + 0.07, ST.U0 + 0.14, ST.Z1);
    box(ST.U0, ST.Z0, ST.U1, ST.Z0 + 0.14);
    box(ST.U1 - 0.12, ST.Z0, ST.U1, ST.Z1);
    box(ST.bayU1, ST.bayZ0 - 0.1, ST.bayU1 + 0.1, ST.Z1);
    box(ST.bayU0 - 0.1, ST.bayZ0 - 0.1, ST.bayU0, ST.Z1);
    box(ST.bayU0 - 0.1, ST.bayZ0 - 0.12, ST.bayU1 + 0.1, ST.bayZ0);
    box(ST.U0, ST.Z1 - 0.12, ST.bayU0, ST.Z1);
    box(ST.bayU1, ST.Z1 - 0.12, ST.U1, ST.Z1);
    box(-0.45, ST.wheel.z - 0.45, 0.45, ST.wheel.z + 0.45);
    box(ST.stepU0, ST.stepZ0 - 0.1, ST.U0, ST.stepZ0);
    box(ST.stepU0, ST.stepZ1, ST.U0, ST.stepZ1 + 0.1);
    circ(-2.3, ST.sheaveZ, 0.14);
    circ(0.35, ST.sheaveZ, 0.14);
    // where he can stand: the base and the deck (not the bay), the steps
    const n = ST.stepN, run = (ST.U0 - ST.stepU0) / n, rise = ST.top / (n + 1);
    world.addSurface((x, z) => {
      const [lx, lz] = L.toLocal(s, x, z);
      const u = S * lx;
      if (u >= ST.U0 && u <= ST.U1 && lz >= ST.Z0 && lz <= ST.Z1) {
        if (u > ST.bayU0 && u < ST.bayU1 && lz > ST.bayZ0) return null;
        return s.y + ST.top;
      }
      if (u < ST.U0 && u >= ST.stepU0 && lz >= ST.stepZ0 && lz <= ST.stepZ1) {
        const k = clamp(Math.floor((u - ST.stepU0) / run), 0, n - 1);
        return s.y + rise * (k + 1);
      }
      return null;
    });
    // a soft contact shadow round the base
    {
      const [x, z] = L.toWorld(s, (S * (ST.U0 + ST.U1)) / 2, (ST.Z0 + ST.Z1) / 2);
      ground.add({ x, z, rx: (ST.U1 - ST.U0) / 2 + 0.3, rz: (ST.Z1 - ST.Z0) / 2 + 0.3, ry: s.ry, box: true, lean: 0.25, y: s.y });
    }
    // its lamp (a night light), eased down on snow
    st.light = engine.addLight({ pos: st.lamp.clone(), radius: 4.2, color: '#ffc27a', intensity: 1.4, flicker: 'lantern', night: true, seed: 11 + i * 7 });
    st.lightBase = 1.4;
    return st;
  });

  // ---- the pylons ------------------------------------------------------------------------------------------
  const pylons = L.LIFT.pylons.map((p, i) => {
    const site = { x: p.x, z: p.z, ry: p.ry };
    const groundAt = (lx, lz) => {
      const [x, z] = L.toWorld(site, lx, lz);
      return L.height(x, z) - p.y;
    };
    const b = buildPylon(M, p, groundAt, 71 + i * 13);
    b.group.position.set(p.x, p.y, p.z);
    b.group.rotation.y = p.ry;
    statics.push(b.group);
    for (const [ax, az, g] of b.feet) {
      const [x, z] = L.toWorld(site, ax, az);
      world.addCollider({ x, z, r: 0.38 });
      ground.add({ x, z, rx: 0.5, rz: 0.45, ry: p.ry, y: p.y + g });
    }
    return { ...p, group: b.group };
  });

  // the summit's sheave pier: a stone column on the plateau's lip in front of the upper station, holding the rope
  // level out over the lip (so the cabin clears it)
  {
    const up = L.LIFT.upper;
    const [x, z] = L.toWorld(up, 0, ST.trestleZ);
    const p = { x, z, y: L.height(x, z), top: L.LIFT.upper.wheel[1], ry: L.LIFT.lower.ry };
    const site = { x, z, ry: p.ry };
    const groundAt = (lx, lz) => {
      const [wx, wz] = L.toWorld(site, lx, lz);
      return L.height(wx, wz) - p.y;
    };
    const b = buildSheavePier(M, p.top - p.y, groundAt, 97);
    b.group.position.set(p.x, p.y, p.z);
    b.group.rotation.y = p.ry;
    statics.push(b.group);
    world.addCollider({ x, z, hw: b.r, hd: b.r, ry: -p.ry });
    ground.add({ x, z, rx: b.r + 0.2, rz: b.r + 0.2, ry: p.ry, box: true, y: p.y });
    pylons.push({ ...p, group: b.group, pier: true });
  }

  // ---- everything that never moves, merged into one mesh per material (the snow caps on their own, so they can
  // hide out of winter); the bull-wheels stay their own groups (they turn)
  const wheels = stations.map((s) => s.built.wheel);
  const snowMats = new Set();
  for (const s of stations) s.built.snow.traverse((o) => o.isMesh && snowMats.add(o));
  const merged = mergeStatic(statics, wheels, snowMats);
  scene.add(merged.solid, merged.snow);
  groups.push(merged.solid, merged.snow);
  for (const s of stations) {
    const w = s.built.wheel;
    w.removeFromParent();
    w.position.applyAxisAngle(Y, s.site.ry).add(new THREE.Vector3(s.site.x, s.site.y, s.site.z));
    w.rotation.y = s.site.ry;
    w.userData.ry0 = s.site.ry;
    scene.add(w);
    groups.push(w);
  }
  const snowCaps = [merged.snow];

  // ---- the rope --------------------------------------------------------------------------------------------
  const cable = makeCable(L, M);
  scene.add(cable.mesh);
  groups.push(cable.mesh);
  const path = cable.path;

  // ---- the cabin -------------------------------------------------------------------------------------------
  const cab = buildCabin(M);
  cab.group.rotation.order = 'YXZ';
  scene.add(cab.group);
  groups.push(cab.group);
  // the cabin's frame: +x out to its door (the deck's side, east), so +z runs down the line when it rides the east
  // line (cabZ -1) and up it on the west (cabZ +1)
  const cabZ = CABIN_J > 0 ? 1 : -1;
  const yaw = L.LIFT.lower.ry + (cabZ > 0 ? 0 : Math.PI);
  const cabLight = engine.addLight({ pos: new THREE.Vector3(), radius: 2.5, color: '#ffc884', intensity: 0.95, flicker: 'lantern', night: true, seed: 29 });
  const cabin = {
    group: cab.group,
    pos: new THREE.Vector3(), // the cabin body's middle
    grip: new THREE.Vector3(), // on the rope
    floor: new THREE.Vector3(), // where a rider stands
  };
  const bodyMid = new THREE.Vector3(0, (CAB.floor + CAB.eave) / 2, 0);

  // ---- the shuttle -----------------------------------------------------------------------------------------
  const st = {
    phase: 'docked', // 'docked' | 'leaving' | 'moving' | 'boarding' | 'alighting' | 'held'
    at: 0, // the station it is docked at, -1 between
    dest: 1,
    s: 0, // metres along the rope from the lower dock
    v: 0, // m/s, + towards the upper station
    a: 0,
    trip: null,
    hold: 0,
    wait: 0,
    next: rng.float(RIDE.auto[0], RIDE.auto[1]) * 0.5, // the first run comes sooner
    held: false,
    called: -1,
    want: -1,
    rider: false,
    ride: null,
    wheel: 0,
    time: 0,
  };
  const sway = { p: 0, pv: 0, r: 0, rv: 0 };
  const state = { phase: 'docked', at: 'lower', to: null, t: 0, speed: 0, moving: false, rider: false, held: false };

  const hero = () => ctx.modules?.characters?.mountaineer || ctx.modules?.characters?.hero || null;
  const controls = () => ctx.modules?.characters?.controls || null;
  const idx = (k) => (k === 'upper' || k === 1 ? 1 : k === 'lower' || k === 0 ? 0 : -1);
  const sDock = (i) => (i === 0 ? 0 : path.length);

  // one trip: a smooth S in speed (smoothstep up, cruise, smoothstep down)
  function plan(from, to) {
    const D = Math.abs(to - from);
    const Ta = RIDE.ramp;
    let vm = RIDE.vmax;
    if (D < vm * Ta) vm = D / Ta;
    return { from, to, D, vm, Ta, T: D / vm + Ta, sign: Math.sign(to - from) || 1, tau: 0 };
  }
  const ramp = (x) => x * x * x - (x * x * x * x) / 2;
  function along(tr, tau) {
    const { D, vm, Ta, T } = tr;
    if (tau <= 0) return [0, 0, 0];
    if (tau >= T) return [D, 0, 0];
    if (tau < Ta) {
      const x = tau / Ta;
      return [vm * Ta * ramp(x), vm * x * x * (3 - 2 * x), (vm / Ta) * 6 * x * (1 - x)];
    }
    if (tau < T - Ta) return [(vm * Ta) / 2 + vm * (tau - Ta), vm, 0];
    const x = (T - tau) / Ta;
    return [D - vm * Ta * ramp(x), vm * x * x * (3 - 2 * x), -(vm / Ta) * 6 * x * (1 - x)];
  }

  function emit(phase, i) {
    world.emit('lift', { phase, station: NAMES[i], index: i, rider: st.rider, x: cabin.pos.x, y: cabin.pos.y, z: cabin.pos.z });
  }

  /** leave for station `dest` after `hold` seconds */
  function leave(dest, hold) {
    if (st.at === dest && st.phase === 'docked') return;
    st.dest = dest;
    st.phase = 'leaving';
    st.hold = hold;
  }

  /** bring the cabin to station i (now if it waits at the other, after its trip if it is on its way there) */
  function call(k) {
    const i = idx(k);
    if (i < 0) return false;
    st.held = false;
    if (st.phase === 'docked') {
      if (st.at !== i) leave(i, RIDE.callDelay);
      return true;
    }
    if (st.phase === 'held') {
      st.phase = 'moving';
      st.trip = plan(st.s, sDock(i));
      st.dest = i;
      return true;
    }
    if ((st.phase === 'moving' || st.phase === 'leaving') && st.dest !== i) st.called = i;
    return true;
  }

  /** where he stands in station i's own frame: [u (across, + the cabin's side), z (along)] */
  function heroLocal(i, h) {
    const s = stations[i];
    const [lx, lz] = L.toLocal(s.site, h.pos.x, h.pos.z);
    return [s.S * lx, lz];
  }
  // the top two steps count as up (look round 3, R3-K1: the prompt shows as he steps on, not only by the cabin's door)
  const UP_U0 = ST.U0 - ((ST.U0 - ST.stepU0) / ST.stepN) * 2 - 0.05;
  /** is he up on station i's platform (the top steps, the base, the deck): E works from anywhere up there */
  function heroUp(i) {
    const h = hero();
    if (!h) return true;
    if (h.carried || Math.abs(h.pos.y - stations[i].board.y) > 0.45) return false;
    const [u, z] = heroLocal(i, h);
    if (u >= ST.U0 - 0.05 && u <= ST.U1 + 0.05 && z >= ST.Z0 - 0.05 && z <= ST.Z1 + 0.05) return true;
    return u >= UP_U0 && u < ST.U0 && z >= ST.stepZ0 - 0.05 && z <= ST.stepZ1 + 0.05;
  }
  /**
   * The way from where he stands on station i's platform to the boarding point, as world points (look round 3,
   * R3-K1). The bull-wheel's pier and the cabin's bay stand between the steps and the deck, so from the steps' side he
   * goes round behind the pier (WAY.back), along the back block, and up the deck to the cabin's door.
   */
  const WAY = { back: -3.4, left: -1.1, deck: 3.25 };
  function boardWay(i, h) {
    const s = stations[i];
    const [u, z] = heroLocal(i, h);
    const pts = [];
    const P = (pu, pz) => pts.push(L.toWorld(s.site, s.S * pu, pz));
    if (u < ST.deckU0 + 0.1) {
      if (z > WAY.back + 0.45) {
        if (u > WAY.left + 0.3) P(WAY.left, Math.max(z, ST.bayZ0 + 0.35)); // out from between the pier and the bay
        P(WAY.left, WAY.back);
      }
      P(WAY.deck, WAY.back);
    }
    pts.push([s.board.x, s.board.z]);
    return pts;
  }
  function heroNear(i, r = 4.5) {
    const h = hero();
    if (!h || h.carried) return false;
    const b = stations[i].board;
    return Math.hypot(h.pos.x - b.x, h.pos.z - b.z) < r && Math.abs(h.pos.y - b.y) < 2.2;
  }

  // ---- the rider (hero.carry: fn(out) -> { x, y, z, ry } each step) ----
  const angleTo = (a, b, k) => {
    let d = (((b - a + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
    return a + d * k;
  };
  const ease = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
  function carryFn(out) {
    const r = st.ride;
    if (!r) return null;
    const F = cabin.floor;
    if (r.phase === 'in' || r.phase === 'out') {
      const k = ease(r.t / r.dur);
      const a = r.phase === 'in' ? r.from : F, b = r.phase === 'in' ? F : r.to;
      out.x = a.x + (b.x - a.x) * k;
      out.z = a.z + (b.z - a.z) * k;
      out.y = a.y + (b.y - a.y) * k + Math.sin(Math.PI * k) * 0.14;
    } else {
      out.x = F.x;
      out.y = F.y;
      out.z = F.z;
    }
    out.ry = r.face;
    return out;
  }
  function startBoard(i) {
    const h = hero();
    if (!h || h.carried || st.phase !== 'docked' || st.at !== i) return false;
    st.want = -1;
    st.rider = true;
    st.ride = { phase: 'in', t: 0, dur: RIDE.board, from: h.pos.clone(), to: null, face: h.facing ?? stations[i].faceIn, goal: stations[i].faceIn, station: i };
    h.carry(carryFn);
    st.phase = 'boarding';
    return true;
  }
  function board(i) {
    const h = hero();
    if (!h) return false;
    const b = stations[i].board;
    const d = Math.hypot(h.pos.x - b.x, h.pos.z - b.z);
    const c = controls();
    if (d > 0.5 && c?.approach && c.player === h) {
      // he walks there along the platform (round the pier from the steps' side), then steps in; a move key cancels
      const pts = heroUp(i) ? boardWay(i, h) : [[b.x, b.z]];
      const leg = (k) => {
        const [x, z] = pts[k], last = k === pts.length - 1;
        const far = Math.hypot(x - h.pos.x, z - h.pos.z);
        c.approach(x, z, last ? 0.2 : 0.4, () => (last ? startBoard(i) : leg(k + 1)), far / 1.6 + 1.5);
      };
      leg(0);
      return true;
    }
    return startBoard(i);
  }
  /** E on station i's deck */
  function press(i, actor) {
    if (st.rider) return false;
    if (st.phase === 'docked' && st.at === i) return board(i);
    st.want = i;
    call(i);
    actor?.gesture?.('reach');
    return true;
  }

  // ---- E on either deck ----
  const its = stations.map((s) =>
    world.addInteractable({
      id: `lift-${s.name}`,
      pos: s.board.clone(),
      r: 1.0,
      label: 'Ride the lift',
      icon: 'hand',
      selfGesture: true,
      onInteract: (actor) => press(s.i, actor),
    }),
  );

  // ---- the wind on the cabin ----
  const wv = new THREE.Vector3();
  function windAt(x, y, z) {
    const w = world.wind || ctx.modules?.sky?.wind;
    if (w?.at) return w.at(x, y, z, wv);
    if (env?.wind) return wv.set(env.wind.x * (env.windStrength ?? 0.3), 0, env.wind.y * (env.windStrength ?? 0.3));
    return wv.set(0.22, 0, -0.15);
  }

  // ---- place the cabin at st.s with the sway ----
  const gp = [0, 0, 0];
  function pose() {
    path.at(st.s, gp);
    cabin.grip.set(gp[0], gp[1], gp[2]);
    const g = cab.group;
    g.position.copy(cabin.grip);
    g.rotation.set(sway.p, yaw, sway.r, 'YXZ');
    g.updateMatrixWorld(true);
    cabin.floor.copy(cab.floor).applyMatrix4(g.matrixWorld);
    cabin.pos.copy(bodyMid).applyMatrix4(g.matrixWorld);
    cabLight.pos.copy(cab.lamp).applyMatrix4(g.matrixWorld);
  }
  /** the sway's rest under the wind now (for stills) */
  function settleSway() {
    windAt(cabin.grip.x, cabin.grip.y, cabin.grip.z);
    const across = (wv.x * cable.west[0] + wv.z * cable.west[1]) * cabZ;
    const alongW = (wv.x * cable.dir[0] + wv.z * cable.dir[1]) * cabZ;
    const k = st.phase === 'docked' ? 0.3 : 1;
    sway.p = -0.035 * alongW * k;
    sway.r = 0.045 * across * k;
    sway.pv = sway.rv = 0;
  }

  function arrive(i) {
    st.trip = null;
    st.s = sDock(i);
    st.v = st.a = 0;
    st.at = i;
    st.phase = 'docked';
    st.wait = 0;
    st.next = rng.float(RIDE.auto[0], RIDE.auto[1]);
    emit('arrive', i);
    if (st.rider && st.ride) {
      st.ride.phase = 'wait';
      st.ride.t = 0;
    }
  }

  function step(dt) {
    st.time += dt;
    const h = hero();
    // a rider who stopped being carried (put down by someone else): let go
    if (st.rider && h && !h.carried && st.ride && st.ride.phase !== 'in') {
      st.rider = false;
      st.ride = null;
    }
    const r = st.ride;
    if (r) {
      r.t += dt;
      r.face = angleTo(r.face, r.goal, 1 - Math.exp(-dt * 5));
    }
    switch (st.phase) {
      case 'boarding':
        if (r && r.t >= r.dur) {
          r.phase = 'ride';
          r.t = 0;
          leave(1 - st.at, RIDE.before);
          r.goal = Math.atan2(cable.dir[0] * (st.dest === 1 ? 1 : -1), cable.dir[1] * (st.dest === 1 ? 1 : -1));
        }
        break;
      case 'docked':
        st.wait += dt;
        if (st.rider && r) {
          if (r.phase === 'wait' && r.t >= RIDE.after) {
            r.phase = 'out';
            r.t = 0;
            r.dur = RIDE.alight;
            r.to = stations[st.at].board.clone();
            r.goal = stations[st.at].faceOut;
            st.phase = 'alighting';
          }
          break;
        }
        if (st.called >= 0) {
          const c = st.called;
          st.called = -1;
          if (c !== st.at) leave(c, 2.0);
          break;
        }
        if (st.want === st.at && st.wait > 0.6) {
          if (heroUp(st.at) || heroNear(st.at, 4.0)) board(st.at);
          st.want = -1;
          break;
        }
        if (!st.held && st.want < 0 && st.wait >= st.next && !heroNear(st.at)) leave(1 - st.at, 0);
        break;
      case 'alighting':
        if (r && r.t >= r.dur) {
          st.ride = null;
          st.rider = false;
          st.phase = 'docked';
          st.wait = 0;
          h?.carry(null);
        }
        break;
      case 'leaving':
        st.hold -= dt;
        if (st.hold <= 0) {
          const from = st.at >= 0 ? st.at : st.dest === 1 ? 0 : 1;
          st.trip = plan(st.s, sDock(st.dest));
          st.phase = 'moving';
          if (st.at >= 0) emit('depart', from);
          st.at = -1;
        }
        break;
      case 'moving': {
        const tr = st.trip;
        tr.tau += dt;
        const [d, v, a] = along(tr, tr.tau);
        st.s = tr.from + tr.sign * d;
        st.v = tr.sign * v;
        st.a = tr.sign * a;
        if (tr.tau >= tr.T) arrive(st.dest);
        break;
      }
      default:
        break;
    }

    // the sway: a damped pendulum on the hanger, pushed by the start and the stop and by the wind
    pose();
    windAt(cabin.grip.x, cabin.grip.y, cabin.grip.z);
    // in the cabin's frame: across along its +x, along its +z
    const across = (wv.x * cable.west[0] + wv.z * cable.west[1]) * cabZ;
    const alongW = (wv.x * cable.dir[0] + wv.z * cable.dir[1]) * cabZ;
    const mag = Math.hypot(wv.x, wv.z);
    const docked = st.phase !== 'moving';
    const w0 = Math.sqrt(G / CAB.pivot);
    const zeta = docked ? 0.55 : 0.07;
    const kd = docked ? 0.3 : 1;
    const flutter = (vnoise(st.time * 0.55, 3.7, 211) - 0.5) * 2 * mag * 0.022 + (vnoise(st.time * 1.7, 9.1, 213) - 0.5) * 2 * mag * 0.008;
    const pEq = (0.6 * st.a * cabZ) / G - 0.035 * alongW * kd;
    const rEq = (0.045 * across + flutter) * kd;
    sway.pv += (-w0 * w0 * (sway.p - pEq) - 2 * zeta * w0 * sway.pv) * dt;
    sway.rv += (-w0 * w0 * (sway.r - rEq) - 2 * zeta * w0 * sway.rv) * dt;
    sway.p = clamp(sway.p + sway.pv * dt, -0.12, 0.12);
    sway.r = clamp(sway.r + sway.rv * dt, -0.09, 0.09);
    pose();

    // the bull-wheels turn with the rope (both the same way in their own frames; the sign follows the cabin's line)
    st.wheel -= CABIN_J * (st.v / ST.wheel.R) * dt;
    for (const s of stations) s.built.wheel.rotation.y = s.site.ry + st.wheel;
  }

  function sync() {
    state.phase = st.phase;
    state.at = st.at >= 0 ? NAMES[st.at] : null;
    state.to = st.phase === 'moving' || st.phase === 'leaving' ? NAMES[st.dest] : null;
    state.t = st.s / path.length;
    state.speed = st.v;
    state.moving = st.phase === 'moving';
    state.rider = st.rider;
    state.held = st.held;
    // E (and its prompt) anywhere up on the platform (look round 3, R3-K1): while he stands up there the reach grows
    // to take him in wherever he is (the mountaineer's pick counts anything within its r as in front of him)
    const h = hero(), played = h && controls()?.player === h;
    for (let i = 0; i < 2; i++) {
      const up = !st.rider && heroUp(i);
      its[i].enabled = up;
      its[i].r = up && played ? Math.max(1.0, Math.hypot(h.pos.x - its[i].pos.x, h.pos.z - its[i].pos.z) + 0.2) : 1.0;
      its[i].label = st.phase === 'docked' && st.at === i ? 'Ride the lift' : 'Call the lift';
    }
  }

  // ---- the zoom: the rope never thinner than about 1.5 art pixels; snow caps only with snow cover ----
  let snowShown = null;
  function look() {
    const ppu = rig?.ppu || 13;
    cable.setRadius(Math.max(0.06, 0.75 / ppu));
    const snow = (env?.snowCover ?? 1) > 0.3;
    if (snow !== snowShown) {
      snowShown = snow;
      for (const g of snowCaps) g.visible = snow;
      cab.snow.visible = snow;
    }
    const k = 1 - 0.22 * clamp(env?.snowCover ?? 1, 0, 1);
    for (const s of stations) s.light.intensity = s.lightBase * k;
    cabLight.intensity = 0.95 * k;
  }

  pose();
  settleSway();
  pose();
  sync();
  look();

  // ---- the hooks ----
  const api = {
    cabin,
    state,
    call,
    /** board the mountaineer (put him on the deck of `station`, or the station the cabin waits at) and ride over */
    ride(k) {
      const h = hero();
      if (!h || st.rider) return false;
      let i = idx(k);
      if (i < 0) i = st.at >= 0 ? st.at : st.s < path.length / 2 ? 0 : 1;
      const b = stations[i].board;
      const c = controls();
      if (c?.teleport) c.teleport(b.x, b.z, stations[i].faceIn);
      else h.place?.(b.x, b.z, stations[i].faceIn);
      st.held = false;
      if (st.phase === 'held') call(i);
      if (st.phase === 'docked' && st.at === i) return startBoard(i);
      st.want = i;
      return call(i);
    },
    /** stills: hold the cabin at t (0 the lower dock .. 1 the upper), swaying at its rest in the wind */
    go(t) {
      if (st.rider) return false;
      t = clamp(+t || 0, 0, 1);
      st.held = true;
      st.trip = null;
      st.called = st.want = -1;
      st.s = t * path.length;
      st.v = st.a = 0;
      if (t <= 1e-3 || t >= 1 - 1e-3) {
        st.at = t < 0.5 ? 0 : 1;
        st.phase = 'docked';
        st.wait = 0;
      } else {
        st.at = -1;
        st.phase = 'held';
      }
      pose();
      settleSway();
      pose();
      sync();
      return true;
    },
    /** let it run on again after go() */
    release() {
      st.held = false;
      if (st.phase === 'held') call(st.s < path.length / 2 ? 0 : 1);
      st.next = Math.min(st.next, st.wait + 20);
      return true;
    },
    cablePoints: cable.points,
    cableLines: cable.lines,
    /** the rope (west line +1, east -1) at the plan's t: fills out [x, y, z] */
    cableAt: cable.lineAt,
    stations: stations.map((s) => ({ name: s.name, board: s.board, lamp: s.lamp, flag: s.flag, site: s.site })),
    pylons: pylons.map((p) => ({ x: p.x, z: p.z, y: p.y, top: p.top })),
    wheels: cable.wheels,
    /** triangles and draw calls of everything the lift draws */
    stats() {
      let tris = 0, meshes = 0;
      for (const g of groups) {
        g.traverse((o) => {
          if (!o.isMesh || !o.visible) return;
          meshes++;
          const geo = o.geometry;
          tris += (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
        });
      }
      return { triangles: Math.round(tris), drawCalls: meshes, lights: 3 };
    },
    update(dt) {
      step(dt);
      sync();
      look();
    },
    post() {
      look();
    },
  };
  if (typeof window !== 'undefined') {
    window.__monasteryLift = {
      lift: api,
      go: (t) => api.go(t),
      ride: (k) => api.ride(k),
      call: (k) => api.call(k),
      release: () => api.release(),
      state: () => ({ ...state, s: st.s, length: path.length, sway: { pitch: sway.p, roll: sway.r }, cabin: cabin.pos.toArray() }),
    };
  }
  console.info(`[monastery] lift: ${Math.round(performance.now() - t0)} ms, ${api.stats().triangles} triangles, ${api.stats().drawCalls} meshes, ride ${path.length.toFixed(1)} m`);
  return api;
}

/**
 * Merge the static groups (stations, pylons, pier) into one mesh per material in world space; the turning wheels
 * are left out, and the snow meshes go into their own group. Returns { solid, snow } (two Groups).
 */
function mergeStatic(roots, skip, snowMeshes) {
  const byMat = new Map(), snowByMat = new Map();
  const skipSet = new Set(skip);
  for (const r of roots) {
    r.updateMatrixWorld(true);
    r.traverse((o) => {
      if (!o.isMesh) return;
      for (let p = o.parent; p; p = p.parent) if (skipSet.has(p)) return;
      const g = o.geometry.clone().applyMatrix4(o.matrixWorld);
      const map = snowMeshes.has(o) ? snowByMat : byMat;
      if (!map.has(o.material)) map.set(o.material, []);
      map.get(o.material).push(g);
    });
  }
  const build = (map, name) => {
    const group = new THREE.Group();
    group.name = name;
    for (const [mat, list] of map) {
      const mesh = new THREE.Mesh(merge(list, mat.vertexColors), mat);
      mesh.name = `${name}:${mat.userData.isle?.ramp || 'mat'}`;
      mesh.layers.enable(LAYER_SHADOW);
      group.add(mesh);
    }
    return group;
  };
  return { solid: build(byMat, 'lift'), snow: build(snowByMat, 'lift-snow') };
}
