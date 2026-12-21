import { Rng } from '../../engine/noise.js';
import {
  at, box, cone, blob, litTop, cairn, flagPole, bench, woodpile, choppingBlock, shovel, iceBarrel, pot, handCart, dryingRack,
  hitchRail, brokenSled, nest, turnipHeap,
} from './props-shapes.js';

// The props' clusters, place by place (DESIGN section 5): the Landing, the Springs, the courtyard, the West Spur, the
// Yeti's Hollow and the Summit, with quiet ground between them. Every solid thing keeps the paths, stairs and doors
// clear by about a metre (kit.clear), stands in a contact pool and has a drift of snow at its foot. Flag lines end on
// the buildings' eaves when the buildings module gives them (anchors.eaves), else on the plan's guessed eave points
// (and on stand-in poles while there are no buildings at all).
//
// Returns { seats, wheel, flagEnds, anchors } (see props.js).

const TAU = Math.PI * 2;

export function buildPlaces(ctx, M, R, kit, lanterns, flags, bells) {
  const { scene, world, layout: L, modules } = ctx;
  const S = L.SITES;
  const rng = new Rng(2027);
  const BM = modules?.buildings || null;
  const BA = BM?.anchors || null;
  const out = { seats: [], wheel: null, anchors: {} };

  // ---- helpers -----------------------------------------------------------------------------------------------------

  /** the buildings' eave lines for a building (anchors.eaves: [{ building, side, a, b }]), optionally one side */
  const eavesOf = (key, side = null) => {
    const list = Array.isArray(BA?.eaves) ? BA.eaves : [];
    return list.filter((e) => e.building === key && (!side || e.side === side) && Array.isArray(e.a) && Array.isArray(e.b));
  };
  /** a point on a building's eave nearest the guess (x, z): from the buildings' anchors when given, else the guess */
  const eavePoint = (key, guess) => {
    let best = null, bd = Infinity;
    for (const e of eavesOf(key)) {
      for (const p of [e.a, e.b]) {
        const d = Math.hypot(p[0] - guess[0], p[2] - guess[2]);
        if (d < bd) { bd = d; best = p; }
      }
    }
    if (best) return [best[0], best[1] - 0.05, best[2]];
    // no buildings at all: a stand-in pole so nothing hangs in the air
    if (!BM) {
      const y = kit.H(guess[0], guess[2]);
      flagPole(kit.b(guess[0], guess[2]), M, at(guess[0], y, guess[2]), guess[1] - y, 91);
      kit.collide({ x: guess[0], z: guess[2], r: 0.12 });
    }
    return guess.slice();
  };
  /** a flag pole at (x, z), h tall: returns its top [x, y, z] */
  const pole = (x, z, h = 3.2, seed = 1) => {
    const y = kit.H(x, z);
    flagPole(kit.b(x, z), M, at(x, y, z, rng.float(0, 1)), h, seed);
    kit.collide({ x, z, r: 0.14 });
    kit.pool({ x, z, rx: 0.3, rz: 0.26, lean: 0.12, strength: 0.6 });
    kit.drift(x, z, 0.25, { k: 0.8 });
    return [x, y + h + 0.02, z];
  };
  /** a cairn with a flag pole through it: returns the pole's top */
  const cairnPole = (x, z, h = 2.9, seed = 3) => {
    const y = kit.H(x, z);
    const b = kit.b(x, z);
    const top = cairn(b, M, at(x, y, z, rng.float(0, TAU)), seed, 1.2);
    b.add(litTop(box(0.12, h + 0.2, 0.12), 0.1), M.timber, at(x, y + top - 0.4, z, 0.4));
    b.add(cone(0.1, 0.12, 4), M.red, at(x, y + top - 0.2 + h, z, Math.PI / 4));
    b.add(blob(0.05, { detail: 0, seed }), M.gold, at(x, y + top - 0.05 + h, z));
    kit.collide({ x, z, r: 0.9 });
    kit.pool({ x, z, rx: 1.0, rz: 0.92, lean: 0.2, strength: 0.75 });
    kit.drift(x, z, 0.85);
    return [x, y + top - 0.22 + h, z];
  };
  /** a bench at (x, z) facing ry (three.js: the sitter looks along (sin ry, cos ry)) */
  const benchAt = (x, z, ry, o = {}) => {
    const len = o.len ?? 1.4;
    const y = kit.H(x, z);
    bench(kit.b(x, z), M, at(x, y, z, ry), len, !!o.back);
    kit.collide({ x, z, hw: len / 2 + 0.04, hd: 0.24, ry: -ry });
    kit.pool({ x, z, rx: len / 2 + 0.15, rz: 0.34, ry, box: true, lean: 0.2, strength: 0.7 });
    kit.drift(x - Math.cos(ry) * len * 0.35, z + Math.sin(ry) * len * 0.35, 0.3, { k: 0.8 });
    kit.drift(x + Math.cos(ry) * len * 0.35, z - Math.sin(ry) * len * 0.35, 0.3, { k: 0.8 });
    const seats = [-0.34, 0.34].map((o2) => ({ x: x + Math.cos(ry) * o2, y: y + 0.43, z: z - Math.sin(ry) * o2, ry, at: o.name || null }));
    out.seats.push(...seats);
    const n = out.seats.length;
    world.addInteractable({
      id: `props.bench.${n}`, pos: [x, y + 0.45, z], r: 1.15, label: 'Sit', icon: 'hand',
      onInteract(actor, w) {
        if (!actor?.sitAt) return;
        if (actor.sitting) actor.sitAt(null);
        else {
          // the nearer end of the bench
          const s = seats.reduce((a, b) => (Math.hypot(a.x - actor.pos.x, a.z - actor.pos.z) <= Math.hypot(b.x - actor.pos.x, b.z - actor.pos.z) ? a : b));
          actor.sitAt({ x: s.x, y: s.y, z: s.z, ry: s.ry });
        }
        w.emit?.('props', { id: 'bench', actor });
      },
    });
    return seats;
  };
  const barrelAt = (x, z, s = 1, seed = 1) => {
    const y = kit.H(x, z);
    iceBarrel(kit.b(x, z), M, at(x, y - 0.02, z, rng.float(0, TAU)), s, seed);
    kit.collide({ x, z, r: 0.31 * s });
    kit.pool({ x, z, rx: 0.4 * s, rz: 0.37 * s, lean: 0.15, strength: 0.75 });
    kit.drift(x, z, 0.32 * s, { k: 0.85 });
  };
  const potAt = (x, z, kind, s = 1) => {
    const y = kit.H(x, z);
    pot(kit.b(x, z), M, at(x, y - 0.01, z, rng.float(0, TAU)), kind, s);
    kit.collide({ x, z, r: 0.25 * s });
    kit.pool({ x, z, rx: 0.3 * s, rz: 0.27 * s, lean: 0.12, strength: 0.6 });
  };
  /** a shovel planted in a heap of shovelled snow */
  const heapShovel = (x, z, r = 0.65, lean = 0.25) => {
    kit.heap(x, z, r);
    kit.heap(x + 0.45, z + 0.25, r * 0.6);
    const y = kit.H(x, z);
    shovel(kit.b(x, z), M, at(x + 0.08, y + r * 0.28 - 0.1, z, rng.float(0, TAU), 1, lean, rng.float(-0.1, 0.1)));
    kit.collide({ x, z, r: r * 0.8 });
  };
  /** a shovel leaning on something: foot at (x, z), leaning towards dir (unit xz) at angle a */
  const leanShovel = (x, z, dirX, dirZ, a = 0.32) => {
    const y = kit.H(x, z);
    // tilt about the horizontal axis square to dir: the handle top moves along dir
    const ry = Math.atan2(dirX, dirZ);
    shovel(kit.b(x, z), M, at(x, y, z, ry, 1, a, 0));
  };
  const woodpileAt = (x, z, ry, len = 2.0, rows = 5, seed = 17) => {
    const y = kit.H(x, z);
    const w = woodpile(kit.b(x, z), M, at(x, y, z, ry), len, rows, seed);
    kit.collide({ x, z, hw: len / 2 + 0.15, hd: 0.42, ry: -ry });
    kit.pool({ x, z, rx: len / 2 + 0.4, rz: 0.62, ry, box: true, lean: 0.25, strength: 0.85 });
    kit.drift(x - Math.cos(ry) * (len / 2 + 0.1), z + Math.sin(ry) * (len / 2 + 0.1), 0.4);
    kit.drift(x + Math.cos(ry) * (len / 2 + 0.1), z - Math.sin(ry) * (len / 2 + 0.1), 0.4);
    return w;
  };

  // ---- the Lift Landing (y 0): the cairn's bell (props-bells), a bench over the rim, the woodpile by the station,
  // a hand cart and barrels, lanterns at the stair's foot and by the bench, the flag line up to the station ----------
  {
    const bp = bells.bells[0]?.post;
    // the flag line: from the cairn's post to a pole beside the station's uphill corner (clear of the cable)
    const lf = modules?.lift?.stations?.[0]?.flag || null;
    const end = lf && Number.isFinite(lf.x) ? [lf.x, lf.y, lf.z] : pole(35.4, 16.0, 3.6, 5);
    if (bp) flags.line([bp.x, bp.top, bp.z], end, { seed: 1 });
    // the bench by the spawn, looking out over the rim (the default camera sees the sitter's face)
    const [bx, bz] = [S.benchLanding.x, S.benchLanding.z];
    benchAt(bx, bz, Math.atan2(bx - L.CENTRE.x, bz - L.CENTRE.z), { name: 'landing', back: true });
    lanterns.add({ kind: 'stand', x: 36.7, z: 26.9, ry: 0.4, name: 'landing-bench' });
    {
      const [lx, lz] = kit.clear(32.9, 20.2, 1.1);
      lanterns.add({ kind: 'stand', x: lx, z: lz, ry: 0.2, name: 'landing-stair' });
      kit.collide({ x: lx, z: lz, r: 0.2 });
      kit.pool({ x: lx, z: lz, rx: 0.26, rz: 0.24, lean: 0.12, strength: 0.6 });
      kit.drift(lx, lz, 0.22);
    }
    kit.collide({ x: 36.7, z: 26.9, r: 0.2 });
    kit.pool({ x: 36.7, z: 26.9, rx: 0.26, rz: 0.24, lean: 0.12, strength: 0.6 });
    kit.drift(36.7, 26.9, 0.22);
    // the woodpile, its chopping block, a shovel leaning on it: stacked against the lower station's south deck skirt
    // when the lift stands (the plan's site is under its deck's corner), else at the plan's site
    const W = modules?.lift ? { x: 42.62, z: 23.27, ry: 0.441 } : S.woodpileLanding;
    woodpileAt(W.x, W.z, W.ry, 2.2, 6, 23);
    {
      const c = Math.cos(W.ry), s = Math.sin(W.ry);
      const fx = Math.sin(W.ry), fz = Math.cos(W.ry);
      const kx = W.x + fx * 1.15 + c * 0.9, kz = W.z + fz * 1.15 - s * 0.9;
      choppingBlock(kit.b(kx, kz), M, at(kx, kit.H(kx, kz) - 0.03, kz, 0.4), 7);
      kit.collide({ x: kx, z: kz, r: 0.3 });
      kit.pool({ x: kx, z: kz, rx: 0.34, rz: 0.3, lean: 0.12, strength: 0.75 });
      kit.drift(kx, kz, 0.28, { k: 0.7 });
      // a shovel leaning on the woodpile's end post
      const sx = W.x - c * 1.3 + fx * 0.35, sz = W.z + s * 1.3 + fz * 0.35;
      leanShovel(sx + fx * 0.4, sz + fz * 0.4, -fx, -fz, 0.3);
    }
    // the hand cart, resting on its leg, shafts towards the station
    {
      const x = 38.8, z = 25.6, ry = 2.5;
      handCart(kit.b(x, z), M, at(x, kit.H(x, z), z, ry), 3);
      kit.collide({ x: x + Math.sin(ry) * 0.1, z: z + Math.cos(ry) * 0.1, hw: 0.68, hd: 0.8, ry: -ry });
      kit.pool({ x: x + Math.sin(ry) * 0.1, z: z + Math.cos(ry) * 0.1, rx: 0.72, rz: 0.84, ry, box: true, lean: 0.2, strength: 0.75 });
      kit.drift(x, z, 0.7, { k: 0.8 });
    }
    // two water barrels with ice lids beside the woodpile
    barrelAt(44.9, 25.3, 1, 1);
    barrelAt(45.5, 24.6, 0.92, 2);
    // the path was shovelled: a heap with the shovel left in it
    {
      const [hx, hz] = kit.clear(34.2, 20.6, 1.2);
      heapShovel(hx, hz, 0.62, 0.22);
    }
  }

  // ---- the Springs (y 6 to 8): flag lines over the pools, the bathhouse bell (props-bells), the drying rack, a bench,
  // clay pots, a lantern by the walk; the hitching rail and its hay at the pasture ------------------------------------
  {
    // two long lines across the pools, running north-east (across the screen at the default view)
    // (from the bathhouse's east eave corner, clear of its bell, over the top pool's head to a pole by the stair)
    const a1 = eavePoint('bathhouse', [-11.9, 10.0, 17.6]), b1 = pole(-5.6, 14.6, 3.4, 8);
    flags.line(a1, b1, { seed: 11 });
    const a2 = pole(-19.8, 27.2, 3.2, 9), b2 = pole(-9.2, 24.2, 3.4, 10);
    flags.line(a2, b2, { seed: 12 });
    // the drying rack beside the bathhouse (bath cloths, a robe), its cloths on its upper rail
    {
      const site = S.bathhouse;
      const c = Math.cos(site.ry), s = Math.sin(site.ry);
      const fx = Math.sin(site.ry), fz = Math.cos(site.ry);
      // beside the bathhouse's east end, a little forward of its front
      const x = site.x + c * 3.25 + fx * 1.2, z = site.z - s * 3.25 + fz * 1.2;
      const ry = site.ry + 0.25;
      const y = kit.H(x, z);
      const rails = dryingRack(kit.b(x, z), M, at(x, y, z, ry), 2.4);
      const cx = Math.cos(ry), cz = -Math.sin(ry);
      const half = 1.2 + 0.05;
      flags.line([x - cx * half, y + rails[0] + 0.02, z - cz * half], [x + cx * half, y + rails[0] + 0.02, z + cz * half], {
        sag: 0.02, cord: false, inset: 0.1, gap: 0.07, stiff: 2.2, seed: 21,
        colours: [['flagBW', 1], ['flagRG', 0], ['flagBW', 1], ['flagY', 0]],
        sizes: (r, k) => [k % 4 === 1 ? 0.62 : 0.5, k % 4 === 1 ? 0.95 : 0.7],
      });
      kit.collide({ x, z, hw: 1.3, hd: 0.42, ry: -ry });
      kit.pool({ x, z, rx: 1.35, rz: 0.45, ry, box: true, lean: 0.2, strength: 0.6 });
      kit.drift(x - cx * 1.2, z - cz * 1.2, 0.3, { k: 0.8 });
      kit.drift(x + cx * 1.2, z + cz * 1.2, 0.3, { k: 0.8 });
      out.anchors.rack = { x, y, z, ry };
      // clay pots by the bathhouse's west end (the door side kept clear)
      const px = site.x - c * 2.35 + fx * 1.9, pz = site.z + s * 2.35 + fz * 1.9;
      potAt(px, pz, 0, 1);
      potAt(px - c * 0.5 + fx * 0.3, pz + s * 0.5 + fz * 0.3, 1, 0.9);
      kit.drift(px, pz, 0.3, { k: 0.7 });
    }
    // a bench between the top pool and the walk, facing the pools (west)
    benchAt(-5.2, 22.4, -Math.PI / 2 - 0.35, { name: 'springs' });
    lanterns.add({ kind: 'stand', x: -4.2, z: 20.4, ry: 0.3, name: 'springs' });
    kit.collide({ x: -4.2, z: 20.4, r: 0.2 });
    kit.pool({ x: -4.2, z: 20.4, rx: 0.26, rz: 0.24, lean: 0.12, strength: 0.6 });
    kit.drift(-4.2, 20.4, 0.22);
    // the hitching rail at the pasture (the yaks are tied here), a hay feed box at its end
    {
      const H0 = S.hitchingRail;
      const y = kit.H(H0.x, H0.z);
      hitchRail(kit.b(H0.x, H0.z), M, at(H0.x, y, H0.z, H0.ry), 2.8, 9);
      const c = Math.cos(H0.ry), s = Math.sin(H0.ry);
      kit.collide({ x: H0.x, z: H0.z, hw: 1.5, hd: 0.14, ry: -H0.ry });
      const fx = H0.x + c * (1.4 + 0.75), fz = H0.z - s * (1.4 + 0.75);
      kit.collide({ x: fx, z: fz, hw: 0.48, hd: 0.28, ry: -(H0.ry + 0.2) });
      kit.pool({ x: H0.x, z: H0.z, rx: 1.6, rz: 0.26, ry: H0.ry, box: true, lean: 0.2, strength: 0.6 });
      kit.pool({ x: fx, z: fz, rx: 0.55, rz: 0.34, ry: H0.ry + 0.2, box: true, lean: 0.2, strength: 0.75 });
      for (const sx of [-1, 1]) kit.drift(H0.x + c * sx * 1.4, H0.z - s * sx * 1.4, 0.25);
      kit.drift(fx, fz, 0.5);
      out.anchors.hitchingRail = { x: H0.x, y: y + 0.88, z: H0.z, ry: H0.ry, len: 2.8, feed: { x: fx, y, z: fz }, ties: [-0.7, 0.25, 0.95].map((o) => ({ x: H0.x + c * o, z: H0.z - s * o, y: y + 0.8 })) };
    }
  }

  // ---- the Monastery courtyard (y 15): two braziers before the main hall (props-lights), the bell frame
  // (props-bells), a tall flag mast with lines to the eaves, the bell wheel by the gate, the kitchen's woodpile,
  // barrels and pots, a bench along the dormitory, a shovelled heap, lanterns at the gate and the south door ----------
  {
    const Y = 15;
    // the mast and its lines
    const mx = -0.2, mz = 0.6;
    const top = pole(mx, mz, 8.2, 31);
    {
      // a heavier mast: a second, thicker sleeve on its lower half and a stone plinth
      const b = kit.b(mx, mz);
      const y = kit.H(mx, mz);
      b.add(box(0.22, 3.0, 0.22), M.timber, at(mx, y, mz, 0.3));
      b.add(box(0.7, 0.36, 0.7), M.stone, at(mx, y - 0.06, mz, 0.3));
      b.add(box(0.8, 0.05, 0.8), M.slate, at(mx, y + 0.28, mz, 0.3));
      kit.collide({ x: mx, z: mz, r: 0.45 });
    }
    const ends = [
      eavePoint('mainHall', [-7.2, Y + 5.4, -7.3]),
      eavePoint('mainHall', [7.2, Y + 5.4, -7.3]),
      eavePoint('kitchen', [6.3, Y + 3.2, -6.2]),
      eavePoint('dormitory', [-5.3, Y + 3.2, 5.2]),
    ];
    ends.forEach((e, i) => flags.line([top[0], top[1] - 0.25, top[2]], e, { seed: 40 + i }));
    // eave lines: festoons along the fronts of the main hall, the kitchen and the dormitory (from the buildings'
    // eaves; none while there are no buildings)
    for (const [key, n] of [['mainHall', 3], ['kitchen', 2], ['dormitory', 2]]) {
      const e = eavesOf(key, 'front')[0];
      if (!e) continue;
      const { a, b } = e;
      for (let i = 0; i < n; i++) {
        const p = (t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - 0.1, a[2] + (b[2] - a[2]) * t];
        flags.line(p(i / n + 0.012), p((i + 1) / n - 0.012), { seed: 50 + i + key.length, sag: 0.28 + 0.04 * Math.hypot(b[0] - a[0], b[2] - a[2]) / n });
      }
    }
    // a woodpile along the dormitory's front, north of its door (the side the default view sees), a shovel on it
    woodpileAt(-4.95, -3.3, Math.PI / 2, 1.8, 6, 29);
    leanShovel(-4.35, -2.15, -0.5, 0.2, 0.28);
    // clay pots by the main hall, east of its door
    potAt(4.4, -6.0, 0, 1.0);
    potAt(4.95, -6.3, 2, 0.85);
    potAt(4.55, -5.45, 1, 0.75);
    // the kitchen's water barrels and pots by its south-west corner (its door kept clear)
    barrelAt(5.75, 0.55, 1, 3);
    barrelAt(5.9, 1.3, 0.9, 4);
    potAt(5.65, 2.0, 0, 0.95);
    potAt(6.05, 2.35, 1, 0.8);
    // a bench along the dormitory's front, south of its door
    benchAt(-4.95, 2.5, Math.PI / 2, { name: 'courtyard', len: 1.5 });
    // the courtyard was shovelled: a heap against the south wall, the shovel in it
    heapShovel(8.6, 6.1, 0.7, 0.2);
    kit.heap(-9.6, -6.0, 0.6);
    // the bell wheel by the gate (props.js turns it)
    out.wheel = { x: -2.5, y: kit.H(-2.5, 2.3), z: 2.3 };
    // lanterns: on the gate's inner jambs and either side of the south door (wall lanterns when the walls stand,
    // standing ones while there are none)
    const wallLamp = (x, z, ry, light, name) => {
      if (BM) lanterns.add({ kind: 'wall', x, y: Y + 2.0, z, ry, light, name, region: 'mid' });
      else {
        const px = x + Math.sin(ry) * 0.3, pz = z + Math.cos(ry) * 0.3;
        lanterns.add({ kind: 'stand', x: px, z: pz, ry, light, name, h: 1.3 });
        kit.collide({ x: px, z: pz, r: 0.2 });
        kit.pool({ x: px, z: pz, rx: 0.26, rz: 0.24, lean: 0.12, strength: 0.6 });
      }
    };
    // on the courtyard wall's outer faces either side of the gate and the south door (the faces the default view
    // sees, over the tops of the two stairs): the wall's centreline plus half its thickness, x 14 east, z 7 south
    const T = (BA?.courtyard?.thickness ?? 0.7) / 2 + 0.01;
    wallLamp(14 + T, 1.15, Math.PI / 2, undefined, 'gate-n');
    wallLamp(14 + T, 6.85, Math.PI / 2, null, 'gate-s');
    wallLamp(-3.35, 7 + T, 0, undefined, 'south-door-w');
    wallLamp(0.35, 7 + T, 0, null, 'south-door-e');
    // outside the gate, at the top of the Landing stair: a standing lantern
    {
      const [lx, lz] = kit.clear(16.6, 5.7, 1.1);
      lanterns.add({ kind: 'stand', x: lx, z: lz, ry: 0.3, name: 'gate-stair', light: null });
      kit.collide({ x: lx, z: lz, r: 0.2 });
      kit.pool({ x: lx, z: lz, rx: 0.26, rz: 0.24, lean: 0.12, strength: 0.6 });
      kit.drift(lx, lz, 0.22);
    }
    out.anchors.mast = { x: mx, y: kit.H(mx, mz), z: mz, top };
  }

  // ---- the West Spur (y 16 to 19): the hermit's bell (props-bells), his woodpile and bench, a barrel and pots, a
  // lantern at the bridge's end, a flag line to the tarn, the broken sled by the ice --------------------------------
  {
    const site = S.hermitHut;
    // woodpile along the hut's south wall
    woodpileAt(site.x - 0.2, site.z + 2.35, 0, 1.9, 5, 37);
    benchAt(-39.55, -4.75, Math.PI / 2, { name: 'hermit' });
    barrelAt(-42.6, -4.55, 0.95, 5);
    potAt(-39.4, -5.95, 0, 0.85);
    potAt(-39.85, -6.3, 1, 0.75);
    // the flag line: from the hut's eave (north-east corner) to a pole by the tarn
    const e = eavePoint('hermitHut', [-39.9, site.y ?? kit.H(site.x, site.z) + 2.3, -3.8]);
    if (!BA && BM) e[1] = kit.H(site.x, site.z) + 2.3;
    const p = pole(-35.3, -6.9, 2.9, 41);
    flags.line(e[1] > 5 ? e : [e[0], kit.H(e[0], e[2]) + 2.3, e[2]], p, { seed: 61 });
    // (the lantern at the Spur end of the rope bridge hangs from the bridge's gateway: props-bridge.js)
    // the broken sled by the tarn, half in the snow
    {
      const x = -31.4, z = -7.6, ry = 0.9;
      const y = kit.H(x, z);
      brokenSled(kit.b(x, z), M, at(x, y - 0.08, z, ry, 1, 0.06, -0.12));
      kit.collide({ x, z, hw: 0.4, hd: 0.8, ry: -ry });
      kit.pool({ x, z, rx: 0.45, rz: 0.85, ry, box: true, lean: 0.15, strength: 0.55 });
      kit.drift(x + Math.sin(ry) * 0.6, z + Math.cos(ry) * 0.6, 0.45, { k: 0.9 });
      kit.drift(x - Math.sin(ry) * 0.5, z - Math.cos(ry) * 0.5, 0.3, { lee: false });
    }
  }

  // ---- the Yeti's Hollow (y 24): the nest just inside the mouth, the turnips by it, the bell (props-bells) -----------
  {
    const N = S.nest;
    nest(kit.b(N.x, N.z), M, at(N.x, kit.H(N.x, N.z), N.z, 0.6), 21);
    const T = S.turnips;
    const tx = T.x + 0.35, tz = T.z - 0.45;
    turnipHeap(kit.b(tx, tz), M, at(tx, kit.H(tx, tz), tz), 33);
    kit.pool({ x: N.x, z: N.z, rx: 1.5, rz: 1.4, lean: 0.1, strength: 0.5 });
    kit.pool({ x: tx, z: tz, rx: 0.55, rz: 0.5, lean: 0.1, strength: 0.6 });
    out.anchors.nest = { x: N.x, y: kit.H(N.x, N.z) + 0.25, z: N.z, r: 1.3 };
    out.anchors.turnips = { x: tx, y: kit.H(tx, tz) + 0.3, z: tz };
  }

  // ---- the Summit (y 32): three cairns with poles, long flag lines from the pavilion to each, a bench over the view,
  // a lantern by the pavilion ---------------------------------------------------------------------------------------
  {
    const P = S.pavilion;
    const py = kit.H(P.x, P.z);
    const cairns = ['cairnWest', 'cairnNorth', 'cairnEast'].map((k, i) => cairnPole(S[k].x, S[k].z, 2.9 + (i === 1 ? 0.4 : 0), 13 + i));
    // from the pavilion's eave corners (back-left, back-right, front-right), or the stand-in frame's beam ends
    const corner = [[-7.2, -43.2], [-0.8, -43.2], [-0.8, -36.8]];
    for (const [i, c] of cairns.entries()) {
      let a;
      if (eavesOf('pavilion').length) a = eavePoint('pavilion', [P.x + corner[i][0] + 4, 0, P.z + corner[i][1] + 40]);
      else if (BM) a = [P.x + corner[i][0] + 4, py + 4.6, P.z + corner[i][1] + 40];
      else a = [P.x + Math.sign(c[0] - P.x) * 1.75, py + 3.84, P.z];
      flags.line(a, c, { seed: 70 + i });
    }
    // and from the east cairn to the upper lift station's flag post
    {
      const uf = modules?.lift?.stations?.[1]?.flag || null;
      if (uf && Number.isFinite(uf.x)) flags.line(cairns[2], [uf.x, uf.y, uf.z], { seed: 74 });
    }
    benchAt(-2.0, -34.45, 0.15, { name: 'summit', back: true });
    lanterns.add({ kind: 'stand', x: -7.7, z: -38.9, ry: 0.2, name: 'summit' });
    kit.collide({ x: -7.7, z: -38.9, r: 0.2 });
    kit.pool({ x: -7.7, z: -38.9, rx: 0.26, rz: 0.24, lean: 0.12, strength: 0.6 });
    kit.drift(-7.7, -38.9, 0.22);
    out.anchors.cairns = cairns;
  }

  // ---- the Landing stair's two landings: a pair of flag poles and a short line over each turn ----------------------
  {
    for (const [ax, az, bx, bz, s] of [[22.6, 10.8, 18.6, 13.6, 80], [28.4, 2.2, 25.8, 6.0, 81]]) {
      const [x0, z0] = kit.clear(ax, az, 1.0), [x1, z1] = kit.clear(bx, bz, 1.0);
      flags.line(pole(x0, z0, 3.3, s), pole(x1, z1, 3.3, s + 5), { seed: s });
    }
  }

  return out;
}
