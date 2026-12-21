import * as THREE from 'three';
import { RigDef, PartPose, TAU, clamp, lerp, smooth, angDiff, turnTo, headingTo, wob, RAMP, stamp, snowAt, inView } from './life-kit.js';

// The yaks (DESIGN.md section 4): the monastery's herd of three, shaggy dark brown with cream faces and curled horns,
// a brass bell on one. They graze the Springs pasture by day as a loose herd, stand in a huddle facing away from the
// wind in a blizzard, and shelter at the edge of the pines at night, lying down. E pats one: it stops, turns its head
// to you, closes its eyes and hums (world 'yak' { what: 'hum' }); the belled one's bell rings when it shakes its head.
// Built like the island's sheep: instanced parts on a small bone rig, refilled each frame.

const SIZE = [1.0, 1.08]; // root scale range (a yak about 2.3 m nose to tail, 1.6 m to the hump)

function yakRig(bank, belled) {
  const def = new RigDef();
  const fur = bank.ref('pasture', RAMP('yak'), 'ell');
  const lock = bank.ref('pasture', RAMP('yak'), 'lock');
  const face = bank.ref('pasture', RAMP('yakFace'), 'ell');
  const leg = bank.ref('pasture', RAMP('yak'), 'box');
  const horn = bank.ref('pasture', RAMP('horn'), 'yakHorn');
  const hornR = bank.ref('pasture', RAMP('horn'), 'yakHornR');
  const brass = bank.ref('pasture', RAMP('brass'), 'ell');
  const ink = bank.ref('pasture', RAMP('ink'), 'ell');
  const lx = 0.27, fz = 0.6, bz = -0.6, top = 0.62;
  for (const [n, x, z] of [['legFL', lx, fz], ['legFR', -lx, fz], ['legBL', lx, bz], ['legBR', -lx, bz]]) {
    def.bone(n, null, [x, top, z]);
    def.part(n, leg, [x, top / 2, z], [0.15, top + 0.02, 0.17], [0, 0, 0], 'legs', -0.12);
  }
  def.bone('body', null, [0, 1.0, 0]);
  def.bone('head', 'body', [0, 1.12, 0.82]);
  def.bone('tail', 'body', [0, 1.12, -0.95]);
  def.bone('skirt', 'body', [0, 0.95, 0]);
  // the body: a big barrel, a high hump over the shoulders, a rump
  def.part('body', fur, [0, 1.0, -0.08], [0.52, 0.42, 0.92]);
  def.part('body', fur, [0, 1.3, 0.36], [0.42, 0.36, 0.48], [0.1, 0, 0], null, 0.06);
  def.part('body', fur, [0, 1.08, -0.62], [0.47, 0.38, 0.42], [0, 0, 0], null, 0.02);
  def.part('body', fur, [0, 0.98, 0.7], [0.4, 0.4, 0.3]); // chest
  // the skirt: long locks all round the belly, hanging nearly to the ground (they sway as it walks)
  const N = 18;
  for (let i = 0; i < N; i++) {
    const a = ((i + 0.5) / N) * TAU;
    const sx = Math.sin(a), sz = Math.cos(a);
    const x = sx * 0.5, z = sz * 0.95 - 0.06;
    // longer under the belly and the flanks, shorter at the chest and the rump
    const len = 0.34 + 0.06 * Math.abs(sx);
    def.part('skirt', lock, [x * 1.04, 0.6, z * 0.97], [0.17, len + 0.06, 0.09], [sz * 0.2, a, -sx * 0.2], null, -0.02 + ((i * 7) % 5) * 0.025);
  }
  // a second row higher up the flanks, so the coat reads shaggy
  for (let i = 0; i < 12; i++) {
    const a = ((i + 0.25) / 12) * TAU;
    const sx = Math.sin(a), sz = Math.cos(a);
    def.part('body', lock, [sx * 0.5, 1.02, sz * 0.86 - 0.08], [0.17, 0.3, 0.08], [sz * 0.3, a, -sx * 0.3], null, 0.03 + ((i * 3) % 4) * 0.02);
  }
  def.part('tail', lock, [0, 0.82, -1.04], [0.1, 0.32, 0.07], [-0.2, 0, 0], null, -0.05);
  // the head: carried low, a cream face, a dark forelock between the horns, a dark nose
  def.part('head', fur, [0, 1.06, 0.98], [0.26, 0.27, 0.26]);
  def.part('head', face, [0, 0.9, 1.2], [0.2, 0.24, 0.26], [0.55, 0, 0], null, 0.02);
  def.part('head', face, [0, 0.74, 1.36], [0.15, 0.12, 0.14], [0.4, 0, 0], null, 0.1);
  def.part('head', ink, [0, 0.69, 1.46], [0.09, 0.06, 0.06], [0.4, 0, 0], null, 0.06);
  def.part('head', ink, [0.13, 0.98, 1.24], [0.03, 0.035, 0.03], [0, 0, 0], 'eyes');
  def.part('head', ink, [-0.13, 0.98, 1.24], [0.03, 0.035, 0.03], [0, 0, 0], 'eyes');
  def.part('head', lock, [0, 1.16, 1.12], [0.14, 0.22, 0.07], [0.7, 0, 0], null, -0.08);
  def.part('head', fur, [0.24, 1.06, 1.06], [0.11, 0.05, 0.08], [0, 0.3, -0.3]); // ears
  def.part('head', fur, [-0.24, 1.06, 1.06], [0.11, 0.05, 0.08], [0, -0.3, 0.3]);
  // horns: out sideways, up and curling forward (the right one a mirrored copy)
  def.part('head', horn, [0.17, 1.18, 1.02], [0.36, 0.36, 0.36], [0, 0, 0]);
  def.part('head', hornR, [-0.17, 1.18, 1.02], [0.36, 0.36, 0.36], [0, 0, 0]);
  if (belled) {
    def.part('body', ink, [0, 0.86, 0.94], [0.2, 0.05, 0.12], [0.3, 0, 0], null, 0.15); // the collar
    def.part('body', brass, [0, 0.66, 1.02], [0.1, 0.12, 0.1], [0, 0, 0], 'bell');
  }
  return def;
}

const _mv = { x: 0, z: 0 };

export function buildYaks(K, places) {
  const { world, rng, cond, bank, player } = K;
  const past = places.pasture;
  const height = (x, z) => world.standHeight(x, z);
  const defs = [yakRig(bank, true), yakRig(bank, false)];
  const okGraze = (x, z) => Math.hypot(x - past.x, z - past.z) < past.r - 1 && (!world.walkable || world.walkable(x, z)) && (!K.L.waterDepthAt || K.L.waterDepthAt(x, z) < 0.05) && (!K.L.slopeAt || K.L.slopeAt(x, z) < 22) && !K.view.hidden(x, height(x, z), z, 1.0);
  const pick = () => {
    for (let i = 0; i < 40; i++) {
      const a = rng.next() * TAU, r = Math.sqrt(rng.next()) * past.r * 0.75;
      const x = past.x + Math.cos(a) * r, z = past.z + Math.sin(a) * r;
      if (okGraze(x, z)) return { x, z };
    }
    return { x: past.x, z: past.z };
  };
  const herd = { x: past.x, z: past.z, t: 0, ...pick() };
  const huddle = places.huddle || { x: past.x, z: past.z };
  const shelter = places.shelter?.length ? places.shelter : [{ x: past.x - 3, z: past.z }, { x: past.x - 1, z: past.z + 2 }, { x: past.x - 4, z: past.z + 2.5 }];
  const yaks = [0, 1, 2].map((i) => {
    const y = {
      i,
      belled: i === 0,
      x: herd.x + (i - 1) * 2.4, z: herd.z + (i % 2) * 1.8, y: 0, h: rng.float(0, TAU),
      pose: new PartPose(defs[i === 0 ? 0 : 1]),
      pos: new THREE.Vector3(),
      state: 'graze', t: 0, dur: rng.float(3, 9), tx: 0, tz: 0,
      graze: 1, lie: 0, walk: 0, step: rng.float(0, TAU), speed: 0,
      look: 0, lookGoal: 0, hum: 0, shake: 0, eyesShut: 0,
      off: [(i - 1) * 3.2, (i % 2) * 2.6 - 1.2],
      scale: rng.float(SIZE[0], SIZE[1]),
      light: rng.float(-0.04, 0.04),
      seed: rng.float(0, 60),
      lastFoot: 0,
    };
    y.it = world.addInteractable({
      id: `yak${i}`,
      pos: new THREE.Vector3(),
      r: 1.5,
      label: 'Pat the yak',
      icon: 'hand',
      gesture: 'pat',
      kind: 'yak',
      onInteract(actor) {
        y.hum = 2.6;
        y.state = 'pat';
        y.t = 0;
        y.patBy = actor?.pos ? { x: actor.pos.x, z: actor.pos.z } : null;
        K.emit('yak', y.pos, { what: 'hum', id: `yak${i}` });
        if (y.belled) {
          y.shake = 0.8;
          K.emit('yak', y.pos, { what: 'bell', id: `yak${i}` });
        }
        return true;
      },
    });
    return y;
  });
  const mode = () => (cond.blizzard > 0.5 ? 'huddle' : cond.night ? 'sleep' : 'graze');
  let m = mode();
  let nextBell = rng.float(8, 18);

  // ---- look round 3, enrichment 6: one yak ambles over to the hot pool where the mountaineer rests and warms its nose
  // in the steam at the edge (life-rest.js asks: visit(spot), endVisit()). Its way there and back is a short grid
  // search round the pools, the bathhouse and the rocks (yak-wide clearance), made once per visit.
  const visit = { yak: null, spot: null, path: null, i: 0 };
  // (the springs are a stepped shelf of pools, rocks and pots: the way keeps half a metre clear of every collider and
  // takes slopes up to 34 degrees; the yak walks it exactly, not on world.move's yak-wide circle)
  const CLEAR = 0.5;
  function free(x, z) {
    if (world.walkable && !world.walkable(x, z)) return false;
    if (K.L.waterDepthAt && K.L.waterDepthAt(x, z) > 0.3) return false; // (it wades the stream, never a pool)
    if (K.L.slopeAt && K.L.slopeAt(x, z) > 34) return false;
    if (K.L.stairAt && K.L.stairAt(x, z) !== null) return false;
    for (const c of world.colliders) {
      if (c.enabled === false) continue;
      if (c.r !== undefined) {
        if (Math.hypot(x - c.x, z - c.z) < c.r + CLEAR) return false;
      } else {
        const cs = Math.cos(-(c.ry || 0)), sn = Math.sin(-(c.ry || 0));
        const lx = (x - c.x) * cs - (z - c.z) * sn, lz = (x - c.x) * sn + (z - c.z) * cs;
        if (Math.abs(lx) < c.hw + CLEAR && Math.abs(lz) < c.hd + CLEAR) return false;
      }
    }
    return true;
  }
  /** a free spot on the ground r0 (1.7) to 2.6 m from (x, z), the side nearest the way (dx, dz) first */
  function besideSpot(x, z, dx, dz, r0 = 1.7) {
    let best = null, bs = Infinity;
    const pa = Math.atan2(dz, dx);
    for (let r = r0; r <= Math.max(r0, 2.6) + 0.01; r += 0.15) for (let k = 0; k < 24; k++) {
      const a = (k / 24) * TAU;
      const sx = x + Math.cos(a) * r, sz = z + Math.sin(a) * r;
      if (!free(sx, sz)) continue;
      const s = Math.abs(angDiff(a, pa)) * 2 + (r - r0);
      if (s < bs) {
        bs = s;
        best = { x: sx, z: sz, h: headingTo(x - sx, z - sz) };
      }
    }
    return best;
  }
  /** a way from (ax, az) to near (bx, bz) on free ground: [[x, z], ...] (corners only), or null */
  function findWay(ax, az, bx, bz) {
    const S = 0.5, M = 6;
    const x0 = Math.min(ax, bx) - M, z0 = Math.min(az, bz) - M;
    const W = Math.ceil((Math.max(ax, bx) + M - x0) / S), Hh = Math.ceil((Math.max(az, bz) + M - z0) / S);
    if (W * Hh > 40000) return null;
    const cell = (x, z) => [Math.round((x - x0) / S), Math.round((z - z0) / S)];
    const ok = new Int8Array(W * Hh).fill(-1);
    const isFree = (i, j) => {
      if (i < 0 || j < 0 || i >= W || j >= Hh) return false;
      const k = j * W + i;
      if (ok[k] < 0) ok[k] = free(x0 + i * S, z0 + j * S) ? 1 : 0;
      return ok[k] === 1;
    };
    const [si, sj] = cell(ax, az);
    // the goal: the free cell nearest the spot (within 1.2 m)
    let gi = -1, gj = -1, gd = Infinity;
    const [ci, cj] = cell(bx, bz);
    for (let dj = -3; dj <= 3; dj++) for (let di = -3; di <= 3; di++) {
      if (!isFree(ci + di, cj + dj)) continue;
      const d = Math.hypot(di, dj);
      if (d < gd) {
        gd = d;
        gi = ci + di;
        gj = cj + dj;
      }
    }
    if (gi < 0) return null;
    const dist = new Float32Array(W * Hh).fill(Infinity), from = new Int32Array(W * Hh).fill(-1);
    const open = [[0, si, sj]];
    dist[sj * W + si] = 0;
    let found = false, n = 0;
    while (open.length && n++ < 30000) {
      // (a small binary heap would be faster; the grids here are a few thousand cells)
      let bi = 0;
      for (let q = 1; q < open.length; q++) if (open[q][0] < open[bi][0]) bi = q;
      const [, i, j] = open[bi];
      open[bi] = open[open.length - 1];
      open.pop();
      if (i === gi && j === gj) {
        found = true;
        break;
      }
      const d0 = dist[j * W + i];
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const ni = i + di, nj = j + dj;
        // (the start may be a little inside a collider's clearance: leave it)
        if (!isFree(ni, nj) && !(Math.abs(ni - si) + Math.abs(nj - sj) <= 2)) continue;
        if (ni < 0 || nj < 0 || ni >= W || nj >= Hh) continue;
        const nd = d0 + (di && dj ? 1.414 : 1);
        const k = nj * W + ni;
        if (nd < dist[k]) {
          dist[k] = nd;
          from[k] = j * W + i;
          open.push([nd + Math.hypot(gi - ni, gj - nj), ni, nj]);
        }
      }
    }
    if (!found) return null;
    const cells = [];
    for (let k = gj * W + gi; k >= 0; k = from[k]) cells.push([x0 + (k % W) * S, z0 + Math.floor(k / W) * S]);
    cells.reverse();
    // keep the corners: a point stays when the straight way past it is not free
    const clear = (p, q) => {
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      for (let s = 0.3; s < d; s += 0.3) if (!free(p[0] + ((q[0] - p[0]) * s) / d, p[1] + ((q[1] - p[1]) * s) / d)) return false;
      return true;
    };
    const way = [cells[0]];
    let a = 0;
    for (let k = 2; k < cells.length; k++) {
      if (!clear(cells[a], cells[k])) {
        way.push(cells[k - 1]);
        a = k - 1;
      }
    }
    way.push(cells[cells.length - 1]);
    return way;
  }

  function spotFor(y, md) {
    if (md === 'huddle') {
      // a tight huddle, rumps to the wind (they face downwind)
      const fx = cond.windX, fz = cond.windZ, l = Math.hypot(fx, fz) || 1;
      const ax = -fz / l, az = fx / l;
      const k = y.i - 1;
      return { x: huddle.x + ax * k * 1.5 + (fx / l) * (y.i === 1 ? 0.9 : 0), z: huddle.z + az * k * 1.5 + (fz / l) * (y.i === 1 ? 0.9 : 0), h: headingTo(fx, fz) };
    }
    if (md === 'sleep') return { ...shelter[y.i % shelter.length], h: null };
    return { x: herd.x + y.off[0], z: herd.z + y.off[1], h: null };
  }

  function snap() {
    m = mode();
    visit.yak = null;
    for (const y of yaks) {
      const s = spotFor(y, m);
      y.x = s.x;
      y.z = s.z;
      if (m === 'graze' && !okGraze(y.x, y.z)) {
        const p = pick();
        y.x = p.x;
        y.z = p.z;
      }
      y.h = s.h ?? rng.float(0, TAU);
      y.state = m === 'graze' ? 'graze' : 'rest';
      y.lie = m === 'sleep' ? 1 : 0;
      y.graze = m === 'graze' ? 1 : 0;
      y.walk = 0;
      y.t = 0;
      y.y = height(y.x, y.z);
    }
  }

  function walkTo(y, tx, tz, v, dt, exact = false) {
    const dx = tx - y.x, dz = tz - y.z, d = Math.hypot(dx, dz);
    if (d < 0.05) {
      y.speed = 0;
      return d;
    }
    y.h = turnTo(y.h, headingTo(dx, dz), dt * (exact ? 1.6 : 1.0));
    const face = Math.cos(angDiff(y.h, headingTo(dx, dz)));
    const sp = v * clamp(face * 1.5 - 0.3) * clamp(d / 0.8, 0.3, 1);
    // (exact: along a way already found clear, look round 3's visit to the pool)
    const mv = exact ? ((_mv.x = y.x + Math.sin(y.h) * sp * dt), (_mv.z = y.z + Math.cos(y.h) * sp * dt), _mv) : world.move(y.x, y.z, y.x + Math.sin(y.h) * sp * dt, y.z + Math.cos(y.h) * sp * dt, 0.9, _mv);
    y.speed = Math.hypot(mv.x - y.x, mv.z - y.z) / Math.max(dt, 1e-4);
    y.x = mv.x;
    y.z = mv.z;
    return d;
  }

  function update(dt, time) {
    if (cond.jump) snap();
    const md = mode();
    if (md !== m) {
      m = md;
      for (const y of yaks) {
        if (y === visit.yak) continue;
        y.state = m === 'graze' ? 'graze' : 'go';
        y.t = 0;
      }
    }
    herd.t -= dt;
    if (herd.t < 0) {
      herd.t = rng.float(45, 90);
      const p = pick();
      herd.tx = p.x;
      herd.tz = p.z;
    }
    if (herd.tx !== undefined) {
      herd.x += (herd.tx - herd.x) * Math.min(1, dt * 0.02);
      herd.z += (herd.tz - herd.z) * Math.min(1, dt * 0.02);
    }
    for (const y of yaks) {
      y.t += dt;
      let wantGraze = 0, wantLie = 0, moving = false;
      if (y === visit.yak) {
        // over to the hot pool and back (look round 3): along its way, then standing at the edge, nose in the steam
        if (y.state === 'visit' || y.state === 'back') {
          const p = visit.path;
          const tgt = p[Math.min(visit.i, p.length - 1)];
          const d = walkTo(y, tgt[0], tgt[1], 0.62, dt, true);
          moving = true;
          const last = visit.i >= p.length - 1;
          if (d < (last ? 0.3 : 0.55)) visit.i++;
          if (visit.i >= p.length || y.t > 75) {
            if (y.state === 'visit') {
              y.state = 'warm';
              y.t = 0;
              y.puffT = 1.2;
              K.emit('yak', y.pos, { what: 'hum', id: `yak${y.i}` });
            } else {
              visit.yak = null;
              y.state = m === 'graze' ? 'graze' : 'go';
              y.t = 0;
              y.eyesShut = 0;
            }
          }
        } else if (y.state === 'warm') {
          y.h = turnTo(y.h, visit.spot.h, dt * 0.8);
          y.eyesShut = y.t > 1.5 ? 1 : 0;
          // slow warm breaths from its nose into the steam
          y.puffT -= dt;
          if (y.puffT < 0) {
            y.puffT = rng.float(2.4, 3.4);
            if (inView(K.rig, y.x, y.z)) {
              const c = Math.cos(y.h), sn = Math.sin(y.h), r = 1.42 * y.scale;
              K.puffs.breath(y.x + sn * r, y.y + 0.62 * y.scale, y.z + c * r, sn * 0.2, c * 0.2, 1.1, [cond.windX * cond.windK, cond.windZ * cond.windK]);
            }
          }
        }
      } else if (y.state === 'pat') {
        // stands for the pat: head round to you, eyes shut, a hum
        if (y.patBy) y.lookGoal = clamp(angDiff(y.h, headingTo(y.patBy.x - y.x, y.patBy.z - y.z)), -0.9, 0.9);
        y.eyesShut = 1;
        if (y.t > 3) {
          y.state = m === 'graze' ? 'graze' : 'go';
          y.t = 0;
          y.eyesShut = 0;
          y.lookGoal = 0;
        }
      } else if (m === 'graze') {
        switch (y.state) {
          case 'graze':
            wantGraze = 1;
            if (y.t > y.dur) {
              const r = rng.next();
              y.t = 0;
              if (r < 0.5) {
                for (let k = 0; k < 8; k++) {
                  y.tx = herd.x + y.off[0] + rng.float(-2, 2);
                  y.tz = herd.z + y.off[1] + rng.float(-2, 2);
                  if (okGraze(y.tx, y.tz)) break;
                }
                y.state = 'walk';
                y.dur = 25;
              } else if (r < 0.75) {
                y.state = 'look';
                y.lookGoal = rng.float(-0.7, 0.7);
                y.dur = rng.float(2, 5);
              } else {
                y.dur = rng.float(5, 12);
              }
            }
            break;
          case 'walk': {
            const d = walkTo(y, y.tx, y.tz, 0.42, dt);
            moving = true;
            if (d < 0.3 || y.t > y.dur) {
              y.state = 'graze';
              y.t = 0;
              y.dur = rng.float(6, 15);
            }
            break;
          }
          case 'look':
            if (y.t > y.dur) {
              y.state = 'graze';
              y.t = 0;
              y.dur = rng.float(4, 12);
              y.lookGoal = 0;
            }
            break;
          default:
            y.state = 'graze';
        }
        // you walk into the herd: it ambles aside (unhurried)
        if (player.has && y.state !== 'walk') {
          const d = player.dist(y.x, y.z);
          if (d < 1.8) {
            const ax = y.x - player.pos.x, az = y.z - player.pos.z;
            y.tx = y.x + (ax / (d || 1)) * 2.4;
            y.tz = y.z + (az / (d || 1)) * 2.4;
            y.state = 'walk';
            y.t = 0;
            y.dur = 8;
          }
        }
      } else {
        const s = spotFor(y, m);
        const d = Math.hypot(s.x - y.x, s.z - y.z);
        if (d > 0.35) {
          walkTo(y, s.x, s.z, m === 'huddle' ? 0.7 : 0.45, dt);
          moving = true;
        } else {
          if (s.h !== null) y.h = turnTo(y.h, s.h, dt * 0.6);
          wantLie = m === 'sleep' ? 1 : 0;
        }
      }
      // keep apart
      for (const o of yaks) {
        if (o === y) continue;
        const dx = y.x - o.x, dz = y.z - o.z, d2 = dx * dx + dz * dz;
        const min = m === 'huddle' ? 1.35 : 2.2;
        if (d2 < min * min && d2 > 1e-6) {
          const d = Math.sqrt(d2), k = (min - d) * Math.min(1, dt * 2);
          y.x += (dx / d) * k;
          y.z += (dz / d) * k;
        }
      }
      if (!moving) y.speed = 0;
      y.walk += ((moving ? clamp(y.speed / 0.25) : 0) - y.walk) * Math.min(1, dt * 4);
      y.graze += (wantGraze - y.graze) * Math.min(1, dt * 1.6);
      y.lie += (wantLie - y.lie) * Math.min(1, dt * 0.7);
      y.look += (y.lookGoal - y.look) * Math.min(1, dt * 1.5);
      const before = y.step;
      y.step += y.speed * dt * 3.4;
      // hoof prints: a front hoof each half stride
      if (y.walk > 0.3 && Math.floor(before / Math.PI) !== Math.floor(y.step / Math.PI)) {
        const side = Math.floor(y.step / Math.PI) % 2 ? 1 : -1;
        const c = Math.cos(y.h), sn = Math.sin(y.h);
        for (const lz of [0.6, -0.6]) {
          const lx = side * (lz > 0 ? 1 : -1) * 0.27 * y.scale;
          const fx = y.x + lx * c + lz * y.scale * sn, fz = y.z - lx * sn + lz * y.scale * c;
          stamp(K, fx, fz, y.h, 'yak', side);
          if (lz > 0 && snowAt(K, fx, fz) && inView(K.rig, fx, fz)) K.puffs.snow(fx, height(fx, fz), fz, 1, 0.08, 0.6);
        }
      }
      if (y.hum > 0) y.hum -= dt;
      if (y.shake > 0) y.shake -= dt;
      y.y = height(y.x, y.z);
      y.pos.set(y.x, y.y, y.z);
      y.it.pos.set(y.x, y.y + 1, y.z);
      // (not the one visiting the pool: E there is the bather's own, to get up)
      y.it.enabled = y.lie < 0.5 && y !== visit.yak;
    }
    // the bell now and then as the belled one moves its head
    nextBell -= dt;
    if (nextBell < 0) {
      nextBell = rng.float(10, 26);
      const b = yaks[0];
      if (b.lie < 0.5 && !cond.night) {
        b.shake = 0.6;
        K.emit('yak', b.pos, { what: 'bell', id: 'yak0' });
      }
    }
  }

  function draw(time) {
    for (const y of yaks) {
      if (!inView(K.rig, y.x, y.z, 6)) continue;
      const P = y.pose;
      P.reset();
      const B = (n) => P.b(n);
      const w = y.walk, ph = y.step;
      const a = Math.sin(ph) * 0.38 * w;
      P.rx[B('legFL')] = a;
      P.rx[B('legBR')] = a;
      P.rx[B('legFR')] = -a;
      P.rx[B('legBL')] = -a;
      P.oy[B('body')] = Math.abs(Math.cos(ph)) * 0.02 * w;
      P.rz[B('body')] = Math.sin(ph) * 0.025 * w;
      // the skirt swings behind the walk
      P.rx[B('skirt')] = -Math.sin(ph * 2) * 0.03 * w - 0.02 * w;
      P.rz[B('skirt')] = Math.sin(ph + 0.6) * 0.04 * w;
      const g = smooth(y.graze);
      const chew = Math.sin(time * 3.4 + y.seed) * 0.5 + 0.5;
      P.rx[B('head')] = g * 0.75 + (1 - g) * (Math.sin(time * 0.4 + y.seed) * 0.05);
      P.oy[B('head')] = -g * (0.2 + chew * 0.015);
      P.oz[B('head')] = g * 0.12;
      P.ry[B('head')] = y.look + g * wob(time * 0.2, y.seed) * 0.2;
      // humming when patted: the head lifts a little and sways
      if (y.hum > 0) {
        const k = Math.sin(clamp(1 - y.hum / 2.6) * Math.PI);
        P.rx[B('head')] -= k * 0.2;
        P.rz[B('head')] = Math.sin(time * 3) * 0.06 * k;
      }
      if (y.shake > 0) P.rz[B('head')] += Math.sin(time * 22) * 0.12 * Math.min(1, y.shake * 2);
      // warming its nose at the pool's edge: head low and forward over the water, a slow sway
      if (y.state === 'warm') {
        const k = Math.min(1, y.t / 1.5);
        P.rx[B('head')] = lerp(P.rx[B('head')], 0.42, k);
        P.oy[B('head')] = lerp(P.oy[B('head')], -0.1, k);
        P.oz[B('head')] = lerp(P.oz[B('head')], 0.16, k);
        P.ry[B('head')] = Math.sin(time * 0.35 + y.seed) * 0.08 * k;
      }
      P.rx[B('tail')] = Math.sin(time * 1.3 + y.seed) * 0.12;
      P.show('eyes', y.eyesShut < 0.5);
      // lying down: legs folded away, the body on the snow
      const lie = smooth(y.lie);
      if (lie > 0.01) {
        P.oy[B('body')] -= 0.5 * lie;
        P.oy[B('skirt')] -= 0.0;
        P.sy[B('skirt')] = 1 - 0.45 * lie;
        P.show('legs', lie < 0.5);
        for (const n of ['legFL', 'legFR', 'legBL', 'legBR']) P.sy[B(n)] = 1 - lie * 0.75;
        P.rx[B('head')] = lerp(P.rx[B('head')], 0.25, lie);
        P.oy[B('head')] = lerp(P.oy[B('head')], -0.1, lie);
      } else P.show('legs', true);
      // stand along the slope
      const fx = Math.sin(y.h) * 0.9, fz = Math.cos(y.h) * 0.9;
      const pitch = Math.atan2(world.heightAt(y.x - fx, y.z - fz) - world.heightAt(y.x + fx, y.z + fz), 1.8) * 0.7;
      P.setRoot(y.x, y.y, y.z, y.h, pitch, 0, y.scale);
      P.emit(y.light, 0);
      K.deep.add(y.x, y.y, y.z, 0.62 * y.scale, 1.15 * y.scale, y.h, 1, 0.25);
    }
  }

  return {
    update,
    draw,
    snap,
    list: yaks,
    /** the herd for shots: [{ id, pos, state, belled }] */
    get herd() {
      return yaks.map((y) => ({ id: `yak${y.i}`, pos: y.pos, state: y.lie > 0.5 ? 'lying' : y.state, belled: y.belled }));
    },
    /** pat one (as E does): i 0..2 */
    pat(i = 0) {
      return yaks[i]?.it.onInteract(world.actor || null);
    },
    /**
     * look round 3: the nearest yak (standing, not in a blizzard) walks over to spot { x, z, h } (where it stands and
     * the way it faces) and warms its nose there; false when none can get there
     */
    visit(spot) {
      if (visit.yak || cond.blizzard > 0.5 || !spot) return false;
      // ({ near: { x, z }, side: [dx, dz] }: a spot beside him on the bank, facing him)
      if (spot.near) spot = besideSpot(spot.near.x, spot.near.z, spot.side?.[0] ?? 1, spot.side?.[1] ?? 0.5, spot.r0 ?? 1.7);
      visit.why = spot ? '' : 'no spot';
      if (!spot) return false;
      let best = null, bd = Infinity;
      for (const y of yaks) {
        if (y.state === 'pat') continue;
        const d = Math.hypot(y.x - spot.x, y.z - spot.z) + (y.lie > 0.5 ? 4 : 0);
        if (d < bd) {
          bd = d;
          best = y;
        }
      }
      if (!best || bd > 45) {
        visit.why = 'far';
        return false;
      }
      const way = findWay(best.x, best.z, spot.x, spot.z);
      visit.why = way ? '' : `no way to ${spot.x.toFixed(1)}, ${spot.z.toFixed(1)}`;
      if (!way) return false;
      visit.yak = best;
      visit.spot = spot;
      visit.path = way;
      visit.i = Math.min(1, way.length - 1);
      best.state = 'visit';
      best.t = 0;
      best.eyesShut = 0;
      return true;
    },
    /** the visiting yak ambles back to the herd (or its night spot) */
    endVisit() {
      const y = visit.yak;
      if (!y) return false;
      const home = m === 'graze' ? { x: herd.x + y.off[0], z: herd.z + y.off[1] } : spotFor(y, m);
      visit.path = findWay(y.x, y.z, home.x, home.z) || visit.path.slice().reverse();
      visit.i = Math.min(1, visit.path.length - 1);
      y.state = 'back';
      y.t = 0;
      y.eyesShut = 0;
      return true;
    },
    /** the visit now: 'visit' (on its way) | 'warm' (at the pool) | 'back', or null */
    get visiting() {
      return visit.yak ? visit.yak.state : null;
    },
    /** (why the last visit() said no) */
    get visitWhy() {
      return visit.why || '';
    },
    get mode() {
      return m;
    },
    creatures: () => yaks.map((y) => ({ id: `yak${y.i}`, kind: 'yak', pos: y.pos, state: y.state })),
  };
}
