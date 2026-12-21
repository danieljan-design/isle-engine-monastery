import * as THREE from 'three';
import { Dots, TAU, clamp, lerp, smooth, headingTo, lin, inView } from './life-kit.js';

// Snow finches (look round 3, enrichment 1): small flocks of small grey-brown birds with white wing patches where the
// player is: the Landing round the cairn and the bench (up onto the flag line), the courtyard's paving (up onto the
// wall's coping) and the junipers at the East Shoulder's foot (up onto the junipers' tops). They hop and peck in a
// loose group; when the mountaineer comes within about 3 m (5 m running, 6 m with the lamp raised) they burst up
// together, sit on a perch (or land a little way off) for a few seconds and come back down to a new patch a few
// metres from him. They are out from 7 h to about 17.8 h and stay away in both blizzards (flying off if you watch).
//
// Drawn as pixel sprites (one particle draw for every bird): a dark grey-brown shape with a grey head on the ground,
// white wings flashing in flight, so at ppu 13 they read as quick little dark shapes (3 to 4 art pixels), and a
// bigger sprite from ppu 17. Nothing is drawn for a flock out of view or below ppu 7; a flock far from the player and
// the view only keeps its flock-level state.
//
// World events (source 'life'): 'finch' { x, y, z, what: 'burst' } when a flock goes up (at most one per flock every
// 2.5 s), 'finch' { what: 'chirp' } now and then while they peck or perch near the player (at most one every 1.4 s).

// colours: k ink (bib, beak, wing tips), g grey head, b brown back, d dark brown (tail, back), w white (wing patches),
// c cream belly, l the pale grey of the head's lit top
const PAL = 'kgbdwcl';
// (on snow every tone but the wing panel's white sits well under the snow's, so the shape reads: the head a mid grey,
// the belly a grey-buff, never cream)
const COLS = ['#141218', '#56545b', '#56412f', '#2a211b', '#f4f5f7', '#857b72', '#6c6970'].map((c) => lin(c));

/** a sprite from rows (top first), facing right; the anchor (the feet) is the cell marked '@' (drawn as `at`) */
function sprite(rows, at = 'b') {
  let ox = 0, oy = 0;
  rows.forEach((r, j) => {
    const i = r.indexOf('@');
    if (i >= 0) {
      ox = i;
      oy = j;
    }
  });
  const pts = [];
  rows.forEach((r, j) => {
    for (let i = 0; i < r.length; i++) {
      const ch = r[i] === '@' ? at : r[i];
      const k = PAL.indexOf(ch);
      if (k >= 0) pts.push(i - ox, oy - j, k);
    }
  });
  return pts;
}
/** the same sprite facing left */
const mirror = (pts) => pts.map((v, i) => (i % 3 === 0 ? -v : v));

const SPR = {
  // ppu 7 to 17: about 4 x 2 art pixels on the ground
  // (on the ground a dark shape with a grey head; the white only flashes in flight, between black wing tips)
  // (a leg pixel under the body: a bird stands on the snow, a stone sits in it)
  small: {
    // (look round 4, R4-L2: in a still every bird is a dark and a light dot, the white wing bar on its side, so
    // they read as birds among the field stones, not as more stones)
    stand: sprite(['..g.', 'kdwk', '.@..'], 'k'),
    peck: sprite(['kd..', '.wgk', '.@..'], 'k'),
    look: sprite(['.lg.', 'kdw.', '.@..'], 'k'),
    up: sprite(['kw.wk', '..@..'], 'd'),
    mid: sprite(['kw@wk'], 'd'),
    down: sprite(['..@..', 'kw.wk'], 'd'),
  },
  // ppu 17 and in: about 8 x 5 (a grey head, a black bib, a brown back over a white wing panel, a black tail)
  large: {
    stand: sprite(['.....lg.', '....gggk', 'kdbbbbk.', '.kdwwcc.', '...@.k..'], 'k'),
    peck: sprite(['.dbbb...', 'kdwwbbg.', '...@.ggk'], 'k'),
    look: sprite(['....gl..', '...ggg..', 'kdbbbbk.', '.kdwwcc.', '...@.k..'], 'k'),
    up: sprite(['k......k', 'kw....wk', '.ww..ww.', '...b@b..', '....k...'], 'd'),
    mid: sprite(['kwwwbwwwk', '....@....'], 'd'),
    down: sprite(['...b@b..', '.ww..ww.', 'kw....wk', 'k......k'], 'd'),
  },
};
for (const set of Object.values(SPR)) for (const k of Object.keys(set)) set[k + 'L'] = mirror(set[k]);

const N_BIRDS = [5, 4, 4]; // Landing, courtyard, Shoulder

export function buildFinches(K, places) {
  const { world, rng, cond, rig, player } = K;
  const L = K.L || {};
  const stoneNear = stoneTest(K);
  const sites = findSites(K, stoneNear);
  if (!sites.length) return null;
  const dots = new Dots(K.scene, 512, { lit: 1, name: 'life:finches' });
  const _r = new THREE.Vector3();

  const flocks = sites.map((site, fi) => {
    const n = N_BIRDS[fi] ?? 4;
    const f = {
      site, i: fi,
      mode: 'ground', // ground | air (going up or coming down) | perch | away | leave (flying off)
      cx: 0, cz: 0, t: 0, wait: 0, burstT: 0, chirpT: rng.float(2, 6), driftT: rng.float(15, 30),
      birds: [],
      seen: false,
    };
    for (let k = 0; k < n; k++) {
      f.birds.push({
        k, x: 0, y: 0, z: 0, h: rng.float(0, TAU),
        mode: 'ground', // ground | fly | perch | away
        t: rng.float(0, 2), // time to the next ground action
        hop: null, peck: 0, look: 0,
        fx: 0, fy: 0, fz: 0, tx: 0, ty: 0, tz: 0, ft: 0, fT: 1, arc: 0.6, seed: rng.float(0, 50),
        land: 'ground', // what it lands as: 'ground' | 'perch' | 'away'
        pos: new THREE.Vector3(),
      });
    }
    return f;
  });

  const outNow = () => cond.blizzard < 0.35 && cond.hour >= 7.0 && cond.hour < 17.8;
  const H = (x, z) => world.standHeight(x, z);

  /** a ground spot of the site: near (x, z) within r and at least `away` from the player */
  function spotNear(site, x, z, r, away = 0) {
    let best = null, bs = Infinity;
    for (let i = 0; i < 12; i++) {
      const s = site.spots[rng.int(0, site.spots.length - 1)];
      const d = Math.hypot(s.x - x, s.z - z);
      // (before anyone is played: away from where he starts)
      const pd = player.has ? player.dist(s.x, s.z) : spawn ? Math.hypot(s.x - spawn.x, s.z - spawn.z) : 99;
      const score = Math.max(0, d - r) * 2 + (pd < away ? (away - pd) * 6 : 0) + rng.next();
      if (score < bs) {
        bs = score;
        best = s;
      }
    }
    return best || site.spots[0];
  }
  /** a ground point within 1.3 m of (cx, cz), clear of the field stones (a few tries; the last one stands) */
  const _pt = { x: 0, z: 0 };
  function round(cx, cz) {
    for (let k = 0; k < 6; k++) {
      const a = rng.float(0, TAU), r = Math.sqrt(rng.next()) * 1.3;
      _pt.x = cx + Math.cos(a) * r;
      _pt.z = cz + Math.sin(a) * r;
      if (!stoneNear(_pt.x, _pt.z, 0.7)) break;
    }
    return _pt;
  }
  /** settle every bird of the flock on the ground round (cx, cz) */
  function scatter(f, cx, cz) {
    f.cx = cx;
    f.cz = cz;
    for (const b of f.birds) {
      const p = round(cx, cz);
      b.x = p.x;
      b.z = p.z;
      b.y = H(b.x, b.z);
      b.mode = 'ground';
      b.hop = null;
      b.t = rng.float(0, 0.6);
    }
  }
  function snap(f) {
    if (!outNow()) {
      f.mode = 'away';
      for (const b of f.birds) b.mode = 'away';
      return;
    }
    const s = spotNear(f.site, f.site.x, f.site.z, 4, 5);
    f.mode = 'ground';
    scatter(f, s.x, s.z);
  }
  const spawn = L.SITES?.spawn || null;
  for (const f of flocks) snap(f);

  /** send a bird flying from where it is to (x, y, z): lands as 'ground', 'perch' or 'away' */
  function fly(b, x, y, z, land, delay = 0) {
    b.fx = b.x;
    b.fy = b.y;
    b.fz = b.z;
    b.tx = x;
    b.ty = y;
    b.tz = z;
    const d = Math.hypot(x - b.x, z - b.z);
    b.fT = clamp(d / 5.2 + 0.25, 0.45, 4.5);
    b.ft = -delay;
    b.arc = 0.35 + d * 0.12 + Math.max(0, b.y - y) * 0.2;
    b.mode = 'fly';
    b.land = land;
    b.hop = null;
    b.h = headingTo(x - b.x, z - b.z);
  }

  /** the flock goes up: onto a perch near it (away from you), else a new patch a little way off */
  function burst(f, time) {
    const site = f.site;
    const px = player.pos.x, pz = player.pos.z;
    // perches: those 2.5 to 12 m from the flock and at least 3.5 m from you, the nearest first
    let perch = null;
    if (site.perches.length && rng.next() < 0.8) {
      let bs = Infinity;
      for (let i = 0; i < site.perches.length; i++) {
        const p = site.perches[i];
        const d = Math.hypot(p.x - f.cx, p.z - f.cz);
        const pd = Math.hypot(p.x - px, p.z - pz);
        if (d > 12 || pd < 3.5) continue;
        const s = d + rng.next() * 3 - Math.min(pd, 8) * 0.3;
        if (s < bs) {
          bs = s;
          perch = i;
        }
      }
    }
    if (perch !== null) {
      // side by side along the perch's line (a line's points are in order, about 0.25 m apart), never off its ends
      const list = site.perches;
      const line = list[perch].line;
      let ls = perch, le = perch;
      while (ls > 0 && list[ls - 1].line === line) ls--;
      while (le < list.length - 1 && list[le + 1].line === line) le++;
      const n = f.birds.length;
      const first = clamp(perch - Math.floor(n / 2), ls, Math.max(ls, le - n + 1));
      f.birds.forEach((b, k) => {
        const p = list[Math.min(le, first + k)];
        fly(b, p.x + rng.float(-0.04, 0.04), p.y, p.z + rng.float(-0.04, 0.04), 'perch', rng.float(0, 0.22));
      });
      f.mode = 'air';
      f.wait = rng.float(3.5, 7.5);
    } else {
      // a new patch 5 to 9 m from you
      const away = Math.atan2(f.cz - pz, f.cx - px);
      const s = spotNear(site, f.cx + Math.cos(away) * 5, f.cz + Math.sin(away) * 5, 3, 5);
      f.cx = s.x;
      f.cz = s.z;
      for (const b of f.birds) {
        const { x, z } = round(s.x, s.z);
        fly(b, x, H(x, z), z, 'ground', rng.float(0, 0.22));
      }
      f.mode = 'air';
      f.wait = 0;
    }
    // a little snow kicked up where they rose
    if (inView(rig, f.cx, f.cz)) for (let k = 0; k < 2; k++) {
      const b = f.birds[k];
      if (b) K.puffs.snow(b.fx, b.fy, b.fz, 1, 0.05, 0.4);
    }
    if (time - f.burstT > 2.5) {
      f.burstT = time;
      K.emit('finch', { x: f.cx, y: H(f.cx, f.cz) + 0.3, z: f.cz }, { what: 'burst' });
    }
  }
  /** down off the perch to a patch near it, away from you */
  function comeDown(f) {
    const pb = f.birds[0];
    const s = spotNear(f.site, pb.x, pb.z, 5, 5);
    f.cx = s.x;
    f.cz = s.z;
    f.birds.forEach((b) => {
      const { x, z } = round(s.x, s.z);
      fly(b, x, H(x, z), z, 'ground', rng.float(0, 0.9));
    });
    f.mode = 'air';
  }
  /** off out of sight (dusk, a blizzard) */
  function leave(f) {
    const a = rng.float(0, TAU);
    f.birds.forEach((b) => fly(b, b.x + Math.cos(a) * 18 + rng.float(-2, 2), b.y + 7 + rng.float(0, 3), b.z + Math.sin(a) * 18 + rng.float(-2, 2), 'away', rng.float(0, 0.4)));
    f.mode = 'leave';
  }
  /** back in (the morning, the storm passed): from out of sight down onto a patch */
  function arrive(f) {
    const s = f.site.spots[rng.int(0, f.site.spots.length - 1)];
    f.cx = s.x;
    f.cz = s.z;
    const a = rng.float(0, TAU);
    f.birds.forEach((b) => {
      b.x = s.x + Math.cos(a) * 18;
      b.z = s.z + Math.sin(a) * 18;
      b.y = H(s.x, s.z) + 8;
      const { x, z } = round(s.x, s.z);
      fly(b, x, H(x, z), z, 'ground', rng.float(0, 0.8));
    });
    f.mode = 'air';
  }

  let time = 0, lastChirp = -9;
  function update(dt) {
    time += dt;
    const jump = cond.jump;
    const out = outNow();
    for (const f of flocks) {
      if (jump) {
        snap(f);
        continue;
      }
      const seen = inView(rig, f.cx, f.cz, 6);
      const near = player.has && player.dist(f.cx, f.cz) < 40;
      f.seen = seen;
      // dusk, night or a blizzard: off out of sight (at once when nobody looks)
      if (!out && f.mode !== 'away' && f.mode !== 'leave') {
        if (seen) leave(f);
        else {
          f.mode = 'away';
          for (const b of f.birds) b.mode = 'away';
        }
      } else if (out && f.mode === 'away') {
        if (seen) arrive(f);
        else snap(f);
      }
      if (f.mode === 'away') continue;
      // far from the view and from you: they only keep their place
      if (!seen && !near && f.mode === 'ground') continue;

      // you come close (run, or raise the lamp, and they go sooner): up they go
      if (player.has && (f.mode === 'ground' || f.mode === 'perch')) {
        const r = player.raised ? 6 : player.speed > 3.2 ? 5 : 3;
        let md = Infinity;
        for (const b of f.birds) md = Math.min(md, player.dist(b.x, b.z) + (b.mode === 'perch' ? 1.2 : 0));
        if (md < r) burst(f, time);
      }
      // the flock's patch drifts now and then
      if (f.mode === 'ground') {
        f.driftT -= dt;
        if (f.driftT < 0) {
          f.driftT = rng.float(18, 40);
          const s = spotNear(f.site, f.cx, f.cz, 3, 4);
          f.cx = lerp(f.cx, s.x, 0.6);
          f.cz = lerp(f.cz, s.z, 0.6);
        }
      }
      // perched: a while, then down to a new patch (later while you stand right under them)
      if (f.mode === 'perch') {
        f.wait -= dt;
        if (f.wait < 0) {
          const pb = f.birds[0];
          if (!player.has || player.dist(pb.x, pb.z) > 3.5 || f.wait < -8) comeDown(f);
        }
      }
      let flying = 0, perched = 0;
      for (const b of f.birds) {
        if (b.mode === 'fly') {
          b.ft += dt;
          if (b.ft < 0) {
            flying++;
            continue;
          }
          const u = clamp(b.ft / b.fT);
          const e = smooth(u);
          b.x = lerp(b.fx, b.tx, e);
          b.z = lerp(b.fz, b.tz, e);
          b.y = lerp(b.fy, b.ty, u < 0.5 ? Math.sqrt(u * 2) * 0.5 : 0.5 + smooth((u - 0.5) * 2) * 0.5) + Math.sin(u * Math.PI) * b.arc;
          if (u >= 1) {
            b.mode = b.land;
            b.x = b.tx;
            b.y = b.ty;
            b.z = b.tz;
            b.t = rng.float(0.2, 1.2);
            if (b.mode === 'perch') b.h = rng.next() < 0.5 ? b.h : b.h + Math.PI;
          } else flying++;
        } else if (b.mode === 'ground') {
          groundStep(f, b, dt);
        } else if (b.mode === 'perch') {
          perched++;
          b.t -= dt;
          b.peck = Math.max(0, b.peck - dt);
          if (b.t < 0) {
            b.t = rng.float(0.6, 2.2);
            if (rng.next() < 0.5) b.h += Math.PI;
            else b.look = 0.5;
          }
          b.look = Math.max(0, b.look - dt);
        }
        b.pos.set(b.x, b.y, b.z);
      }
      if (f.mode === 'air' && !flying) f.mode = perched ? 'perch' : 'ground';
      if (f.mode === 'leave' && !flying) {
        f.mode = 'away';
        for (const b of f.birds) b.mode = 'away';
      }
      // chirps while they peck or sit near you
      if ((f.mode === 'ground' || f.mode === 'perch') && seen && player.has && player.dist(f.cx, f.cz) < 24) {
        f.chirpT -= dt;
        if (f.chirpT < 0) {
          f.chirpT = rng.float(2.5, 7);
          if (time - lastChirp > 1.4) {
            lastChirp = time;
            const b = f.birds[rng.int(0, f.birds.length - 1)];
            K.emit('finch', b.pos, { what: 'chirp' });
            b.look = 0.4;
          }
        }
      }
    }
  }

  /** on the ground: hop, peck, look about, keeping near the patch */
  function groundStep(f, b, dt) {
    b.peck = Math.max(0, b.peck - dt);
    b.look = Math.max(0, b.look - dt);
    if (b.hop) {
      const hp = b.hop;
      hp.t += dt;
      const u = clamp(hp.t / hp.T);
      b.x = lerp(hp.fx, hp.tx, u);
      b.z = lerp(hp.fz, hp.tz, u);
      b.y = lerp(hp.fy, hp.ty, u) + Math.sin(u * Math.PI) * hp.up;
      if (u >= 1) b.hop = null;
      return;
    }
    b.t -= dt;
    if (b.t > 0) return;
    const r = rng.next();
    // (look round 4, R4-L2: hops are the most of it, with short pauses, so a player sees them move at once)
    if (r < 0.62) {
      // a hop (or two), back towards the patch when it strays
      const dx = f.cx - b.x, dz = f.cz - b.z, dc = Math.hypot(dx, dz);
      const a = dc > 1.4 ? Math.atan2(dz, dx) + rng.float(-0.6, 0.6) : rng.float(0, TAU);
      const len = rng.float(0.12, 0.4);
      const tx = b.x + Math.cos(a) * len, tz = b.z + Math.sin(a) * len;
      if ((world.walkable && !world.walkable(tx, tz)) || stoneNear(tx, tz, 0.5)) {
        b.t = 0.3;
        return;
      }
      b.hop = { fx: b.x, fy: b.y, fz: b.z, tx, tz, ty: H(tx, tz), t: 0, T: 0.14 + len * 0.25, up: 0.05 + len * 0.1 };
      b.h = headingTo(tx - b.x, tz - b.z);
      b.t = rng.next() < 0.45 ? 0.05 : rng.float(0.2, 0.75);
    } else if (r < 0.9) {
      b.peck = rng.float(0.25, 0.7);
      b.t = b.peck + rng.float(0.05, 0.4);
    } else {
      b.look = rng.float(0.4, 1.2);
      if (rng.next() < 0.5) b.h += Math.PI;
      b.t = b.look;
    }
  }

  function draw() {
    dots.begin();
    if (rig.ppu >= 7) {
      const set = rig.ppu < 17 ? SPR.small : SPR.large;
      const rx = rig.right.x, rz = rig.right.z;
      for (const f of flocks) {
        if (f.mode === 'away' || !inView(rig, f.cx, f.cz, 14)) continue;
        for (const b of f.birds) {
          if (b.mode === 'away' || (b.mode === 'fly' && b.ft < 0 && f.mode === 'leave')) continue;
          const left = Math.sin(b.h) * rx + Math.cos(b.h) * rz < 0;
          let s;
          if (b.mode === 'fly' && b.ft >= 0) {
            const beat = Math.sin(time * 34 + b.seed);
            s = beat > 0.35 ? 'up' : beat < -0.35 ? 'down' : 'mid';
          } else {
            const pk = b.peck > 0 && Math.sin(b.peck * 22) > -0.2;
            s = pk ? 'peck' : b.look > 0 ? 'look' : 'stand';
            if (b.mode === 'ground' && b.hop) s = 'stand';
          }
          dots.sprite(b.x, b.y + 0.05, b.z, set[left ? s + 'L' : s], COLS, rig);
        }
      }
    }
    dots.end();
  }

  return {
    update,
    draw,
    snap: () => flocks.forEach(snap),
    flocks,
    sites,
    /** every flock up at once (a test) */
    burst: () => flocks.forEach((f) => (f.mode === 'ground' || f.mode === 'perch') && burst(f, time)),
    creatures: () => flocks.flatMap((f) => f.birds.map((b) => ({ id: `finch${f.i}.${b.k}`, kind: 'finch', pos: b.pos, state: b.mode }))),
  };
}

// ---- where they live: ground spots and perches for each flock -------------------------------------------------

function findSites(K, stoneNear = () => false) {
  const { world } = K;
  const L = K.L || {};
  const S = L.SITES || {};
  const M = K.modules || {};
  const out = [];
  const okGround = (x, z) => {
    if (world.walkable && !world.walkable(x, z)) return false;
    // (never under a deck or a bridge: a surface over the ground there)
    if (world.onSurface && world.onSurface(x, z)) return false;
    const s = world.surfaceAt ? world.surfaceAt(x, z) : 'snow';
    if (s !== 'snow' && s !== 'packed' && s !== 'stone' && s !== 'grass') return false;
    if (L.stairAt && L.stairAt(x, z) !== null) return false;
    if (L.slopeAt && L.slopeAt(x, z) > 24) return false;
    if (L.waterDepthAt && L.waterDepthAt(x, z) > 0.02) return false;
    // (look round 4, R4-L2: a metre off the field stones and boulders, so a bird is never read as one of them)
    if (stoneNear(x, z, 1.0)) return false;
    for (const c of world.colliders) {
      if (c.enabled === false) continue;
      if (c.r !== undefined) {
        if (Math.hypot(x - c.x, z - c.z) < c.r + 0.25) return false;
      } else {
        const cs = Math.cos(-(c.ry || 0)), sn = Math.sin(-(c.ry || 0));
        const lx = (x - c.x) * cs - (z - c.z) * sn, lz = (x - c.x) * sn + (z - c.z) * cs;
        if (Math.abs(lx) < c.hw + 0.25 && Math.abs(lz) < c.hd + 0.25) return false;
      }
    }
    return true;
  };
  const spotsIn = (cx, cz, r, step = 0.7, keep = null) => {
    const sp = [];
    for (let x = cx - r; x <= cx + r; x += step) for (let z = cz - r; z <= cz + r; z += step) {
      if (Math.hypot(x - cx, z - cz) > r) continue;
      if (keep && !keep(x, z)) continue;
      if (okGround(x, z)) sp.push({ x, z, y: world.standHeight(x, z) });
    }
    return sp;
  };
  /** points along a sagging cord a..b ([x, y, z]), every `gap` metres, from t0 to t1 */
  const cord = (a, b, line, t0 = 0.1, t1 = 0.9, gap = 0.26) => {
    const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
    const sag = 0.035 * len + 0.12;
    const n = Math.max(2, Math.floor(((t1 - t0) * len) / gap));
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const t = t0 + ((t1 - t0) * i) / n;
      pts.push({ x: lerp(a[0], b[0], t), y: lerp(a[1], b[1], t) - sag * 4 * t * (1 - t) + 0.01, z: lerp(a[2], b[2], t), line });
    }
    return pts;
  };

  // the Landing: round the cairn and the bench, up onto the flag line from the cairn's post to the station
  if (S.cairnLanding) {
    const c = S.cairnLanding, bn = S.benchLanding || c;
    const cx = (c.x + bn.x) / 2 + 0.6, cz = (c.z + bn.z) / 2 - 0.6;
    // (the open snow between the cairn, the bench and the stair's foot: clear of the station, whose deck and roof hide
    // the ground near it from the default view)
    const st = S.liftLower;
    const spots = spotsIn(cx, cz, 5.5, 0.7, (x, z) => (!st || Math.hypot(x - st.x, z - st.z) > 5.6) && Math.hypot(x - c.x, z - c.z) > 1.3);
    const perches = [];
    const post = M.props?.bells?.[0]?.post;
    const flag = M.lift?.stations?.[0]?.flag;
    if (post && flag && Number.isFinite(post.top) && Number.isFinite(flag.x)) perches.push(...cord([post.x, post.top, post.z], [flag.x, flag.y, flag.z], 0, 0.06, 0.42));
    if (spots.length > 6) out.push({ name: 'landing', x: cx, z: cz, spots, perches });
  }
  // the courtyard: the paving's open middle, up onto the south and west walls' coping
  {
    const court = M.buildings?.anchors?.courtyard || null;
    const cx = 1.5, cz = 1.0;
    const spots = S.courtyard ? spotsIn(cx, cz, 5.2, 0.7, (x, z) => x > -5 && x < 6.5 && z > -5.5 && z < 6) : [];
    const perches = [];
    if (court && Number.isFinite(court.wallTop) && Array.isArray(court.segments)) {
      court.segments.forEach((sg, li) => {
        const a = sg.a, b = sg.b;
        const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
        const n = Math.floor(len / 0.28);
        for (let i = 1; i < n; i++) {
          const t = i / n;
          const x = lerp(a[0], b[0], t), z = lerp(a[2], b[2], t);
          if (Math.hypot(x - cx, z - cz) > 11) continue;
          perches.push({ x, y: court.wallTop + 0.02, z, line: 10 + li });
        }
      });
    }
    if (spots.length > 6) out.push({ name: 'courtyard', x: cx, z: cz, spots, perches });
  }
  // the junipers at the East Shoulder's foot: the densest group of them, up onto their tops
  {
    const jun = Array.isArray(M.flora?.junipers) ? M.flora.junipers.filter((j) => Number.isFinite(j.x) && Math.hypot(j.x - (S.shoulder?.x ?? 30), j.z - (S.shoulder?.z ?? -10)) < 18) : [];
    let best = null, bn = 0;
    for (const j of jun) {
      const n = jun.filter((q) => Math.hypot(q.x - j.x, q.z - j.z) < 5).length;
      if (n > bn) {
        bn = n;
        best = j;
      }
    }
    if (best) {
      const near = jun.filter((q) => Math.hypot(q.x - best.x, q.z - best.z) < 7);
      const cx = near.reduce((a, q) => a + q.x, 0) / near.length, cz = near.reduce((a, q) => a + q.z, 0) / near.length;
      const spots = spotsIn(cx, cz, 5.5, 0.7, (x, z) => near.some((q) => Math.hypot(q.x - x, q.z - z) < q.r + 2.2) && near.every((q) => Math.hypot(q.x - x, q.z - z) > q.r * 0.8));
      const perches = [];
      near.forEach((q, li) => {
        // two or three spots along the top of each juniper
        for (let k = -1; k <= 1; k++) perches.push({ x: q.x + k * 0.22 * q.r, y: q.y + q.r * 0.62 - Math.abs(k) * 0.08, z: q.z - k * 0.12 * q.r, line: 20 + li });
      });
      if (spots.length > 6) out.push({ name: 'shoulder', x: cx, z: cz, spots, perches });
    }
  }
  return out;
}

/** (look round 4, R4-L2) near(x, z, clear): true within `clear` metres of a field stone (terrain's 'terrain:stones'
 * instances, read once) or a boulder (terrain.rocks), on a 2 m hash */
function stoneTest(K) {
  const pts = [];
  try {
    K.scene?.getObjectByName?.('terrain:stones')?.traverse((o) => {
      if (!o.isInstancedMesh) return;
      const a = o.instanceMatrix.array;
      for (let i = 0; i < o.count; i++) pts.push(a[i * 16 + 12], a[i * 16 + 14], 0.18);
    });
    for (const r of K.modules?.terrain?.rocks || []) if (Number.isFinite(r.x)) pts.push(r.x, r.z, r.r || 0.5);
  } catch (e) {
    console.error('[life] finches: stones not read', e);
  }
  if (!pts.length) return () => false;
  const C = 2, cells = new Map();
  const key = (i, j) => i * 4096 + j;
  for (let k = 0; k < pts.length; k += 3) {
    const i = Math.floor(pts[k] / C), j = Math.floor(pts[k + 1] / C);
    const kk = key(i, j);
    if (!cells.has(kk)) cells.set(kk, []);
    cells.get(kk).push(k);
  }
  return (x, z, clear) => {
    const i0 = Math.floor(x / C), j0 = Math.floor(z / C);
    for (let i = i0 - 2; i <= i0 + 2; i++) for (let j = j0 - 2; j <= j0 + 2; j++) {
      const list = cells.get(key(i, j));
      if (list) for (const k of list) if (Math.hypot(pts[k] - x, pts[k + 1] - z) < pts[k + 2] + clear) return true;
    }
    return false;
  };
}
