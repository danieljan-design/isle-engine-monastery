import * as THREE from 'three';
import { RigDef, PartPose, Dots, TAU, clamp, lerp, smooth, angDiff, turnTo, headingTo, wob, lin, RAMP, inView } from './life-kit.js';

// The choughs (DESIGN.md section 4): a flock of nine black birds with yellow beaks and red legs. They wheel round the
// summit and the bell tower, tumbling in the wind, and every so often come down together onto the roofs and the lift
// cable, walk about, peck and call, then lift off again. They roost out of sight at night and in a blizzard.
// life.choughs.scatter() lifts them all at once (the finale), whatever they were doing. Three of them ride the wind
// beside the lift's cabin for part of each run (look round 2, below: esc).
//
// In the air a chough is a pixel glyph (like the island's far gulls): a broad-winged M with fingered tips while it
// glides, a V and an A on the beat, three sizes by zoom, so it reads at any heading. Perched it is a small 3D bird.

const COLS = ['#151821', '#2a3142', '#d8b23a', '#b03a2c'].map((c) => lin(c));
function glyph(rows) {
  let ox = 0, oy = 0;
  rows.some((r, j) => {
    const i = r.indexOf('b');
    if (i < 0) return false;
    ox = i;
    oy = j;
    return true;
  });
  const pts = [];
  rows.forEach((r, j) => {
    for (let i = 0; i < r.length; i++) {
      const k = 'bgyr'.indexOf(r[i]) >= 0 ? 'bgyr'.indexOf(r[i]) : r[i] === 'k' ? 0 : -1;
      if (k >= 0) pts.push(i - ox, oy - j, k);
    }
  });
  return pts;
}
// 'k' / 'b' black, 'g' the wings' lighter edge, 'y' the beak
const GLYPH = {
  tiny: { glide: glyph(['kbk']), up: glyph(['k.k', '.b.']), down: glyph(['.b.', 'k.k']) },
  small: {
    glide: glyph(['k.k.....k.k', '.kkk.y.kkk.', '...kkbkk...', '.....k.....']),
    up: glyph(['k.........k', 'kk.......kk', '.kk..y..kk.', '..kkkbkkk..', '.....k.....']),
    down: glyph(['....ybk....', '..kkkkkkk..', '.kk.....kk.', 'k.k.....k.k']),
  },
  large: {
    glide: glyph(['k.k.k.......k.k.k', '.kkkkk.....kkkkk.', '..gkkkk.y.kkkkg..', '....gkkkbkkkg....', '.......kkk.......', '.......k.k.......']),
    up: glyph(['k.k.............k.k', '.kkk...........kkk.', '..kkk.........kkk..', '...gkk...y...kkg...', '....gkkkkbkkkkg....', '........kkk........', '........k.k........']),
    down: glyph(['.........y.........', '......gkkbkkg......', '....gkkkkkkkkkg....', '..kkk...kkk...kkk..', '.kk.....k.k.....kk.', 'k.k.............k.k']),
  },
};

function perchRig(bank) {
  const def = new RigDef();
  const black = bank.ref('birds', RAMP('chough'), 'ell');
  const beak = bank.ref('birds', RAMP('beak'), 'ell');
  const legs = bank.ref('birds', RAMP('legs'), 'box');
  def.bone('body', null, [0, 0.09, 0]);
  def.bone('head', 'body', [0, 0.14, 0.06]);
  def.bone('legL', null, [0.02, 0.05, 0]);
  def.bone('legR', null, [-0.02, 0.05, 0]);
  def.part('legL', legs, [0.022, 0.028, 0.005], [0.018, 0.06, 0.018], [0, 0, 0], 'legs');
  def.part('legR', legs, [-0.022, 0.028, 0.005], [0.018, 0.06, 0.018], [0, 0, 0], 'legs');
  def.part('body', black, [0, 0.1, -0.01], [0.055, 0.052, 0.095]);
  def.part('body', black, [0, 0.11, -0.13], [0.03, 0.01, 0.06], [-0.25, 0, 0], null, -0.08); // tail
  def.part('body', black, [0.055, 0.115, -0.03], [0.02, 0.04, 0.09], [0.1, 0, 0], null, 0.06); // folded wings
  def.part('body', black, [-0.055, 0.115, -0.03], [0.02, 0.04, 0.09], [0.1, 0, 0], null, 0.06);
  def.part('head', black, [0, 0.165, 0.08], [0.04, 0.04, 0.042]);
  def.part('head', beak, [0, 0.155, 0.13], [0.012, 0.012, 0.035], [0.3, 0, 0]);
  return def;
}

export function buildChoughs(K, places) {
  const { world, rng, cond, bank, rig } = K;
  const def = perchRig(bank);
  const dots = new Dots(K.scene, 900, { lit: 1, name: 'life:choughs' });
  const wheels = places.wheels?.length ? places.wheels : [{ x: 0, y: 40, z: -30, r: 8 }];
  // where they land: roof ridges and the cable (spots along it); a perch is { x, y, z }
  const perches = [...(places.perches || [])];
  const cable = places.cable || [];
  if (cable.length >= 2) {
    for (let i = 0; i < cable.length - 1; i++) {
      const a = cable[i], b = cable[i + 1];
      const n = Math.max(1, Math.floor(Math.hypot(b.x - a.x, b.z - a.z) / 1.0));
      for (let k = 1; k < n; k += 1) {
        const t = k / n;
        perches.push({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) - (places.cableSag ? places.cableSag(i, t) : 0) + 0.02, z: lerp(a.z, b.z, t), cable: true });
      }
    }
  }
  const N = 9;
  const birds = Array.from({ length: N }, (_, i) => ({
    i, x: wheels[0].x, y: wheels[0].y, z: wheels[0].z, h: 0,
    pos: new THREE.Vector3(),
    pose: new PartPose(def),
    mode: 'fly', // fly | land | perch | roost
    a0: (i / N) * TAU, dr: rng.float(-2.5, 2.5), dy: rng.float(-1.5, 1.5), seed: rng.float(0, 60), spd: rng.float(0.32, 0.42),
    perch: null, from: null, t: 0, T: 1, hop: 0, peck: 0, look: 0, walk: 0,
    tumble: 0,
  }));
  const flock = { wheel: 0, t: rng.float(25, 45), phase: 'air', calm: 0 };
  const roosting = () => cond.night || cond.blizzard > 0.5;
  // the lift's rope: no landing on it while it runs, and up they go when the cabin leaves a station (the rope loop
  // moves under their feet)
  const lift = K.modules.lift || null;
  const ropeMoving = () => !!lift?.state?.moving;
  let ropeOff = false;
  let trips = 0; // the cabin's departures seen (each run gets one escort)
  world.on?.((type, data) => {
    if (type === 'lift' && data?.phase === 'depart') {
      ropeOff = true;
      trips++;
    }
  });
  // the roost: the bell tower's top (where they go out of sight)
  const roost = places.roost || wheels[wheels.length - 1];

  function wheelPos(b, time, out) {
    const w = wheels[flock.wheel % wheels.length];
    const a = time * b.spd + b.a0 + wob(time * 0.07, b.seed) * 0.5;
    const r = w.r + b.dr + wob(time * 0.09, b.seed + 3) * 2;
    out.x = w.x + Math.cos(a) * r;
    out.z = w.z + Math.sin(a) * r;
    out.y = w.y + b.dy + wob(time * 0.13, b.seed + 7) * 1.6 + Math.sin(time * 0.9 + b.seed) * 0.6 * b.tumble;
    out.h = a + Math.PI / 2;
    return out;
  }
  const _w = {};
  let time = 0;

  // ---- riding beside the cabin (look round 2, R2-L2; shot 4): while the lift's cabin is out on the span, three of the
  // flock come over and pace it a few metres off (look round 4: level with it or a little above, each on the side of
  // the line where it shows against something pale), gliding on the wind with the odd tumble (a dip and a few wing
  // beats), one ahead, one level, one behind; they stay until it nears the station (look round 4; it was 11 to 20 s),
  // then peel off one by one back to the wheel. A cabin held mid-span for a still (lift.go(t)) has them beside it at
  // once, and they stay while it is held. Not at night or in a blizzard (the flock roosts).
  const esc = { on: false, trip: -1, side: 1, look: 0 };
  // Look round 4: where they ride. Spots beside the cabin (a along the line, + ahead; s across it, + to the open side,
  // the side where the ground falls away; h over the cabin's middle; metres), all 2.5 to 6 m off it and level with it
  // or a little above, so they belong to it. The first three are where they go when nothing is better (one level,
  // one behind and a little lower, one ahead and higher, out on the open side); every 1.2 s each takes the best free
  // spot from the view now, the one where it shows against the palest thing: what the view's line through it meets
  // beyond it (stepped 1.5 m, 90 m out), nothing (the cloud sea, the sky) best, the ground (mostly snow) next, a pine,
  // the cabin or a pylon (black on dark) worst. A bird moves only for a strictly better spot, then holds it 3 s, and
  // glides there (about 2 m/s; crossing the line, up over the rope and the hanger)
  const SPOTS = [
    { a: 0.5, s: 2.8, h: 1.2 },
    { a: -3.0, s: 3.4, h: 0.6 },
    { a: 2.8, s: 3.0, h: 2.0 },
    { a: -3.2, s: 4.2, h: 2.2 },
    { a: 2.0, s: 4.6, h: 0.8 },
    { a: -1.0, s: 4.8, h: 2.4 },
    { a: 0.5, s: -2.8, h: 1.2 },
    { a: -3.0, s: -3.4, h: 0.6 },
    { a: 2.8, s: -3.0, h: 2.0 },
    { a: -3.2, s: -4.2, h: 2.2 },
    { a: 2.0, s: -4.6, h: 0.8 },
    { a: -1.0, s: -4.8, h: 2.4 },
    // (and two further up and out each side, about 6 m off, for when nothing nearer shows against the sky)
    { a: -3.0, s: 4.4, h: 2.6 },
    { a: -1.4, s: 5.2, h: 2.8 },
    { a: -3.0, s: -4.4, h: 2.6 },
    { a: -1.4, s: -5.2, h: 2.8 },
  ];
  const score = SPOTS.map(() => 1);
  const trees = Array.isArray(K.modules.flora?.trees) ? K.modules.flora.trees.filter((t) => Number.isFinite(t.x) && Number.isFinite(t.top) && Number.isFinite(t.r)) : [];
  let nearTrees = [];
  const pylonsNear = Array.isArray(lift?.pylons) ? lift.pylons.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.top)) : [];
  const _sp = {};
  function background(x, y, z) {
    if (!Number.isFinite(rig.azimuth) || !Number.isFinite(rig.elevation)) return 1;
    const a = (rig.azimuth * Math.PI) / 180, e = (rig.elevation * Math.PI) / 180;
    const fx = -Math.sin(a) * Math.cos(e), fy = -Math.sin(e), fz = -Math.cos(a) * Math.cos(e);
    for (let d = 1.5; d <= 90; d += 1.5) {
      const px = x + fx * d, py = y + fy * d, pz = z + fz * d;
      // (the cabin itself and the lattice pylons are as dark as a pine)
      if ((px - cab.x) ** 2 + (py - cab.y) ** 2 + (pz - cab.z) ** 2 < 3.6) return 0; // (its body and a glyph's half width)
      for (const p of pylonsNear) if (py > p.y - 0.5 && py < p.top + 0.6 && (px - p.x) ** 2 + (pz - p.z) ** 2 < 4.4) return 0;
      for (const t of nearTrees) {
        if (py < t.y || py > t.top) continue;
        const r = 1.3 * t.r * (1 - (py - t.y) / Math.max(0.1, t.top - t.y)); // (the tiers' drawn reach)
        if ((px - t.x) * (px - t.x) + (pz - t.z) * (pz - t.z) < r * r) return 0;
      }
      if (py < world.heightAt(px, pz)) return 1;
    }
    return 2;
  }
  /** where spot i is now (no wobble) */
  function spotAt(o, out) {
    const sx = cab.dz * esc.side, sz = -cab.dx * esc.side;
    out.x = cab.x + cab.dx * o.a + sx * o.s;
    out.z = cab.z + cab.dz * o.a + sz * o.s;
    out.y = Math.max(cab.y + o.h, world.heightAt(out.x, out.z) + 1.6);
    return out;
  }
  /** score the spots from the view now, and give each escorting bird the best free one (first: no holding) */
  function chooseSpots(first) {
    SPOTS.forEach((o, i) => {
      spotAt(o, _sp);
      score[i] = background(_sp.x, _sp.y, _sp.z);
    });
    const taken = [];
    const far = (i) => taken.every((j) => Math.hypot(SPOTS[i].a - SPOTS[j].a, SPOTS[i].s - SPOTS[j].s, SPOTS[i].h - SPOTS[j].h) > 1.8);
    const riders = birds.filter((b) => b.mode === 'escort').sort((p, q) => p.esc.k - q.esc.k);
    for (const b of riders) {
      const e = b.esc;
      let best = -1;
      // its own spot first (it moves only for a strictly better one), then its default, then the rest in order
      const order = [e.spot, e.k, ...SPOTS.keys()];
      for (const i of order) {
        if (!far(i)) continue;
        if (best < 0 || score[i] > score[best]) best = i;
      }
      if (best < 0) best = e.spot;
      if (best !== e.spot && (first || e.hold <= 0)) {
        e.spot = best;
        e.hold = 3;
      }
      taken.push(e.spot);
      if (first) Object.assign(e.off, SPOTS[e.spot]);
    }
  }
  const cab = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
  const _ca = [0, 0, 0], _cb = [0, 0, 0];
  /** where the cabin is and the way it travels (held: uphill) */
  function cabinFrame() {
    const p = lift.cabin.pos, s = lift.state;
    cab.x = p.x;
    cab.y = p.y;
    cab.z = p.z;
    let dx = 0, dz = 0;
    if (typeof lift.cableAt === 'function') {
      lift.cableAt(clamp(s.t - 0.01, 0, 1), 1, _ca);
      lift.cableAt(clamp(s.t + 0.01, 0, 1), 1, _cb);
      dx = _cb[0] - _ca[0];
      dz = _cb[2] - _ca[2];
    }
    const l = Math.hypot(dx, dz);
    if (l > 1e-4) {
      const k = (s.speed < -0.05 ? -1 : 1) / l;
      cab.dx = dx * k;
      cab.dz = dz * k;
    }
  }
  /** the open side of the line: where the ground lies lower (at 3, 5 and 7 m out, beside the cabin and 4 m either
   * way along it), else windward (the wind blows along cond.windX, windZ) */
  function openSide() {
    let d = 0;
    const px = cab.dz, pz = -cab.dx;
    for (const a of [-4, 0, 4]) {
      for (const s of [3, 5, 7]) {
        const x = cab.x + cab.dx * a, z = cab.z + cab.dz * a;
        d += world.heightAt(x - px * s, z - pz * s) - world.heightAt(x + px * s, z + pz * s);
      }
    }
    if (Math.abs(d) > 9) return d > 0 ? 1 : -1;
    const across = -(cab.dz * cond.windX - cab.dx * cond.windZ);
    return across >= 0 ? 1 : -1;
  }
  /** where an escorting bird is now: its spot (e.off, eased towards it) with the wind's play (out.tum: 0..1 through a
   * tumble) */
  function slotPos(b, out) {
    const o = b.esc.off;
    const t = time + b.seed;
    const a = o.a + Math.sin(t * 0.6) * 0.7;
    const s = o.s + Math.cos(t * 0.45) * 0.5 * Math.sign(o.s || 1);
    // the odd tumble: a quick drop and recovery, more in a strong wind
    const tp = (t * 0.16 + b.seed * 0.37) % 1;
    const tum = tp < 0.13 ? Math.sin((tp / 0.13) * Math.PI) : 0;
    // (crossing the line: up over the rope and the hanger)
    const h = o.h + Math.sin(t * 1.05) * 0.45 - tum * (0.9 + 0.6 * b.tumble) + Math.max(0, 1 - Math.abs(o.s) / 1.8) * 2.6;
    const sx = cab.dz * esc.side, sz = -cab.dx * esc.side;
    out.x = cab.x + cab.dx * a + sx * s;
    out.z = cab.z + cab.dz * a + sz * s;
    // (never into the slope under the line: at least 1.6 m over the ground there)
    out.y = Math.max(cab.y + h, world.heightAt(out.x, out.z) + 1.6);
    out.tum = tum;
    return out;
  }
  const midSpan = () => {
    const s = lift?.state;
    return !!s && !!lift.cabin?.pos && (s.phase === 'moving' || s.phase === 'held') && s.t > 0.06 && s.t < 0.94;
  };
  function refreshTrees() {
    nearTrees = trees.filter((t) => Math.abs(t.x - cab.x) < 95 && Math.abs(t.z - cab.z) < 95);
  }
  /** three birds (the nearest not roosting) to the cabin: flying in, or there at once (a still) */
  function startEscort(instant) {
    cabinFrame();
    esc.side = openSide();
    refreshTrees();
    const cand = birds.filter((b) => b.mode !== 'roost' && b.mode !== 'toRoost' && b.mode !== 'escort');
    cand.sort((p, q) => Math.hypot(p.x - cab.x, p.z - cab.z) - Math.hypot(q.x - cab.x, q.z - cab.z));
    const riders = cand.slice(0, 3);
    riders.forEach((b, k) => {
      b.mode = 'escort';
      b.esc = { k, u: instant ? 1 : 0, join: 2.4 + k * 0.7, from: { x: b.x, y: b.y, z: b.z }, left: rng.float(11, 15) + k * 2.6, tum: 0, spot: k, hold: 0, off: { ...SPOTS[k] } };
      b.perch = null;
    });
    chooseSpots(true);
    esc.look = 1.2;
    if (instant) {
      for (const b of riders) {
        slotPos(b, _w);
        b.x = _w.x;
        b.y = _w.y;
        b.z = _w.z;
      }
    }
    esc.on = true;
  }
  /** a bird leaves the cabin for the wheel */
  function peel(b) {
    b.mode = 'up';
    b.from = { x: b.x, y: b.y, z: b.z };
    b.t = 0;
    b.T = 4.2;
    b.esc = null;
  }
  function endEscort() {
    for (const b of birds) if (b.mode === 'escort') peel(b);
    esc.on = false;
  }

  function goLand() {
    // never onto the rope while it runs
    const from = ropeMoving() ? perches.filter((p) => !p.cable) : perches;
    if (!from.length) return;
    // a group landing: a cluster of perches near one another (all roof or all rope)
    const c = from[Math.floor(rng.next() * from.length)];
    const near = from.filter((p) => !!p.cable === !!c.cable && Math.hypot(p.x - c.x, p.z - c.z) < 6).sort((p, q) => Math.hypot(p.x - c.x, p.z - c.z) - Math.hypot(q.x - c.x, q.z - c.z));
    birds.forEach((b, k) => {
      if (b.mode === 'escort') return; // (riding beside the cabin: they join the others later)
      const p = near[k % near.length];
      // (a second bird on a spot shuffles aside, but never off a rope or a ridge line)
      const jit = k >= near.length && !p.cable && !p.ridge ? 0.3 : 0;
      b.perch = { x: p.x + rng.float(-jit, jit), y: p.y, z: p.z + rng.float(-jit, jit), cable: p.cable, ridge: p.ridge };
      b.from = { x: b.x, y: b.y, z: b.z };
      b.mode = 'land';
      b.t = -k * 0.25;
      b.T = 1.6 + Math.hypot(p.x - b.x, p.z - b.z) / 7;
    });
    flock.phase = 'down';
    flock.t = rng.float(14, 30);
  }
  function takeOff(calls = true) {
    birds.forEach((b, k) => {
      if (b.mode === 'fly' || b.mode === 'escort') return;
      b.mode = 'up';
      b.from = { x: b.x, y: b.y, z: b.z };
      b.t = -k * 0.12 * rng.next();
      b.T = 1.4;
    });
    flock.phase = 'air';
    flock.t = rng.float(30, 60);
    if (calls) K.emit('chough', birds[0].pos, { what: 'call' });
  }

  function snap() {
    esc.on = false;
    for (const b of birds) {
      b.esc = null;
      if (roosting()) {
        b.mode = 'roost';
      } else {
        b.mode = 'fly';
        wheelPos(b, time, _w);
        b.x = _w.x;
        b.y = _w.y;
        b.z = _w.z;
      }
    }
    flock.phase = roosting() ? 'roost' : 'air';
  }
  snap();

  function update(dt) {
    time += dt;
    if (cond.jump) snap();
    // the cabin left a station: anyone on the rope (or coming down onto it) is off it at once
    if (ropeOff) {
      ropeOff = false;
      if (birds.some((b) => (b.mode === 'perch' || b.mode === 'land') && b.perch?.cable)) takeOff(true);
    }
    flock.t -= dt;
    if (flock.calm > 0) flock.calm -= dt;
    // beside the cabin: a run out on the span (once a run) or a cabin held there for a still; off when it docks
    if (lift?.cabin?.pos && lift.state) {
      const mid = midSpan();
      const ls = lift.state;
      if (esc.on) {
        cabinFrame();
        // (the best spots from the view now: look round 4, above)
        if ((esc.look -= dt) < 0) {
          esc.look = 1.2;
          refreshTrees();
          chooseSpots(false);
        }
        if (!mid || roosting()) endEscort();
      } else if (mid && !roosting() && flock.phase !== 'roost' && flock.calm <= 0) {
        if (ls.phase === 'held') {
          startEscort(true);
          esc.trip = trips;
        } else if (esc.trip !== trips && ls.t > 0.1 && ls.t < 0.75) {
          startEscort(false);
          esc.trip = trips;
        }
      }
    }
    // to the roost at nightfall or in a blizzard; out again in the morning
    if (roosting() && flock.phase !== 'roost' && flock.calm <= 0) {
      esc.on = false;
      flock.phase = 'roost';
      birds.forEach((b, k) => {
        b.mode = 'toRoost';
        b.from = { x: b.x, y: b.y, z: b.z };
        b.t = -k * 0.3;
        b.T = 2.5;
      });
    } else if (!roosting() && flock.phase === 'roost') {
      birds.forEach((b) => {
        b.mode = 'fly';
        b.x = roost.x;
        b.y = roost.y;
        b.z = roost.z;
      });
      flock.phase = 'air';
      flock.t = rng.float(20, 40);
    } else if (flock.t < 0 && flock.phase === 'air') {
      if (rng.next() < 0.6) goLand();
      else {
        flock.wheel++;
        flock.t = rng.float(25, 45);
      }
    } else if (flock.t < 0 && flock.phase === 'down') takeOff();
    for (const b of birds) {
      b.t += dt;
      b.tumble = clamp(cond.windK * 1.2 + cond.blizzard);
      if (b.mode === 'fly') {
        wheelPos(b, time, _w);
        b.x += (_w.x - b.x) * Math.min(1, dt * 1.5);
        b.y += (_w.y - b.y) * Math.min(1, dt * 1.5);
        b.z += (_w.z - b.z) * Math.min(1, dt * 1.5);
        b.h = _w.h;
      } else if (b.mode === 'land' || b.mode === 'toRoost') {
        const tgt = b.mode === 'land' ? b.perch : roost;
        const u = clamp(b.t / b.T);
        if (b.t < 0) {
          wheelPos(b, time, _w);
          b.x = _w.x;
          b.y = _w.y;
          b.z = _w.z;
          b.from = { x: b.x, y: b.y, z: b.z };
        } else {
          b.x = lerp(b.from.x, tgt.x, smooth(u));
          b.z = lerp(b.from.z, tgt.z, smooth(u));
          b.y = lerp(b.from.y, tgt.y, u * u) + Math.sin(u * Math.PI) * 1.2;
          b.h = headingTo(tgt.x - b.from.x, tgt.z - b.from.z);
          if (u >= 1) {
            b.mode = b.mode === 'land' ? 'perch' : 'roost';
            b.t = 0;
            b.h += rng.float(-1, 1);
          }
        }
      } else if (b.mode === 'escort') {
        const e = b.esc;
        // (gliding over to its spot, about 2 m/s)
        e.hold -= dt;
        const to = SPOTS[e.spot], o = e.off;
        const dd = Math.hypot(to.a - o.a, to.s - o.s, to.h - o.h);
        if (dd > 1e-3) {
          const f = Math.min(1, (2 * dt) / dd);
          o.a += (to.a - o.a) * f;
          o.s += (to.s - o.s) * f;
          o.h += (to.h - o.h) * f;
        }
        slotPos(b, _w);
        e.tum = _w.tum;
        if (e.u < 1) {
          // flying in from where it was, in an arc (each its own time, so they arrive one by one)
          e.u = Math.min(1, e.u + dt / e.join);
          const u = smooth(e.u);
          b.x = lerp(e.from.x, _w.x, u);
          b.z = lerp(e.from.z, _w.z, u);
          b.y = lerp(e.from.y, _w.y, u) + Math.sin(u * Math.PI) * 1.4;
        } else {
          const k = Math.min(1, dt * 5);
          b.x += (_w.x - b.x) * k;
          b.y += (_w.y - b.y) * k;
          b.z += (_w.z - b.z) * k;
        }
        b.h = headingTo(cab.dx, cab.dz);
        // look round 4: they stay with a moving cabin until it nears the station it is heading for, then peel off one
        // by one (the last at about 0.9 of the way); a held one keeps them. (e.left is still drawn, so the flock's
        // random stream is as before)
        const ls = lift.state;
        const along = ls.speed < -0.05 ? 1 - ls.t : ls.t;
        if (ls.phase === 'moving' && along > 0.82 + e.k * 0.035) e.left = 0;
        if (e.left <= 0) {
          peel(b);
          if (!birds.some((q) => q.mode === 'escort')) esc.on = false;
        }
      } else if (b.mode === 'up') {
        const u = clamp(b.t / b.T);
        wheelPos(b, time, _w);
        if (b.t > 0) {
          b.x = lerp(b.from.x, _w.x, smooth(u));
          b.z = lerp(b.from.z, _w.z, smooth(u));
          b.y = lerp(b.from.y, _w.y, Math.sqrt(u));
          b.h = headingTo(_w.x - b.from.x, _w.z - b.from.z);
          if (u >= 1) b.mode = 'fly';
        }
      } else if (b.mode === 'perch') {
        // on a roof or the cable: look about, peck, a hop along a roof (not on the cable)
        b.peck = Math.max(0, b.peck - dt);
        b.hop = Math.max(0, b.hop - dt);
        if (rng.next() < dt / 2.2) {
          const r = rng.next();
          if (r < 0.35 && !b.perch.cable) {
            b.hop = 0.25;
            b.h += rng.float(-1.5, 1.5);
          } else if (r < 0.7 && !b.perch.cable) b.peck = 0.4;
          else b.look = rng.float(-1, 1);
          if (rng.next() < 0.15) K.emit('chough', b.pos, { what: 'call' });
        }
        if (cond.windK > 0.6 && b.perch.cable) b.look = Math.sin(time * 3 + b.seed) * 0.3;
        b.x = b.perch.x;
        b.y = b.perch.y;
        b.z = b.perch.z;
      }
      b.pos.set(b.x, b.y, b.z);
    }
  }

  // the glyphs are laid out on the camera's axes as of now (from its azimuth and elevation), not as of the last draw
  // (rig.right and rig.up are written when the frame renders, so after a cut to another azimuth the first frame drew
  // them edge-on, as ticks); the same axes the camera computes, so nothing changes in a steady view
  const view = { ppu: 1, right: new THREE.Vector3(), up: new THREE.Vector3() };
  function viewAxes() {
    view.ppu = rig.ppu;
    if (!Number.isFinite(rig.azimuth) || !Number.isFinite(rig.elevation)) {
      view.right.copy(rig.right);
      view.up.copy(rig.up);
      return view;
    }
    const a = (rig.azimuth * Math.PI) / 180, e = (rig.elevation * Math.PI) / 180;
    const sa = Math.sin(a), ca = Math.cos(a), se = Math.sin(e), ce = Math.cos(e);
    view.right.set(ca, 0, -sa);
    view.up.set(-sa * se, ce, -ca * se);
    return view;
  }

  function draw() {
    dots.begin();
    const V = viewAxes();
    const set = rig.ppu < 8 ? GLYPH.tiny : rig.ppu < 18 ? GLYPH.small : GLYPH.large;
    for (const b of birds) {
      if (b.mode === 'roost') continue;
      if (!inView(rig, b.x, b.z, 10)) continue;
      if (b.mode === 'perch') {
        const P = b.pose;
        P.reset();
        const B = (n) => P.b(n);
        P.rx[B('head')] = b.peck > 0 ? Math.sin((b.peck / 0.4) * Math.PI) * 0.9 : 0;
        P.ry[B('head')] = b.look;
        P.rx[B('body')] = b.peck > 0 ? 0.3 : 0;
        const hy = b.hop > 0 ? Math.sin((b.hop / 0.25) * Math.PI) * 0.06 : 0;
        P.setRoot(b.x, b.y + hy, b.z, b.h, 0, 0, 2.6);
        P.emit(0, 0);
        continue;
      }
      // in the air: the glyph, gliding mostly, a few beats now and then (more when climbing or in a gust)
      let pts = set.glide;
      // (beside the cabin they glide on the wind, beating only to catch up and through a tumble)
      const flap = b.mode === 'escort' ? (b.esc.u < 1 || b.esc.tum > 0.25) : b.mode === 'up' || b.mode === 'land' || (time * 0.17 + b.seed) % 1 < 0.28 || b.tumble > 0.8;
      if (flap) {
        const beat = Math.sin(time * 10 + b.seed);
        pts = beat > 0.4 ? set.up : beat < -0.4 ? set.down : set.glide;
      }
      dots.sprite(b.x, b.y, b.z, pts, COLS, V);
    }
    dots.end();
  }

  return {
    update,
    draw,
    snap,
    list: birds,
    /** lift them all at once (the finale's third stroke): every bird into the air, calling, wheeling the summit */
    scatter(o = {}) {
      flock.calm = o.for ?? 40; // stay up a while even at night
      flock.wheel = 0;
      endEscort();
      for (const b of birds) {
        if (b.mode === 'roost') {
          b.x = roost.x;
          b.y = roost.y;
          b.z = roost.z;
          b.mode = 'perch';
          b.perch = { x: roost.x, y: roost.y, z: roost.z };
        }
      }
      takeOff(true);
      for (const b of birds) b.t = -rng.next() * 0.25;
      return birds.length;
    },
    /** bring them down onto the roofs and the cable now (a still) */
    land() {
      goLand();
      for (const b of birds) if (b.mode === 'land') b.t = b.T;
    },
    get phase() {
      return flock.phase;
    },
    /** three birds beside the lift's cabin now if it is out on the span (a still); returns how many */
    escort() {
      if (!lift?.cabin?.pos || !midSpan() || roosting()) return 0;
      if (!esc.on) startEscort(true);
      return birds.filter((b) => b.mode === 'escort').length;
    },
    get escorting() {
      return birds.filter((b) => b.mode === 'escort').length;
    },
    creatures: () => birds.map((b) => ({ id: `chough${b.i}`, kind: 'chough', pos: b.pos, state: b.mode })),
  };
}
