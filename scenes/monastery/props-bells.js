import * as THREE from 'three';
import { Particles } from '../../engine/particles.js';
import { U } from '../../engine/material.js';
import { Rng } from '../../engine/noise.js';
import { PBuilder, lin } from './props-mat.js';
import { A, at, box, beam, litTop, cairn, gallows, bellFrame, bellBody, footing } from './props-shapes.js';

// The five small bells (DESIGN section 7) and the great bell's body (props). Each bell is its own small mesh hanging
// from a pivot group, so it can swing: a damped pendulum, kicked by swing(strength). Each small bell has a small
// lantern beside it that starts unlit; the great bell's pair of lanterns hang on its frame. Ringing (the notes, the
// HUD, the finale) is bells.js's, round 2: it calls these.
//
//   bell = { key, index, x, y, z (the body's middle), hang: [x, y, z], mouth: [x, y, z], group, lantern,
//            swing(strength = 1, { puff = true, flags = true }), lantern(on) -> on, lit, angle }
//
// swing() also shakes a puff of snow off the bell's crown and lifts the flags near it (flags.puff), unless told not.
//
// Look round 2 (R2-B2): a ring has to read at play zoom (ppu 13) without the bells growing. The first ring of a small
// bell swings it about half as far again (its mouth travels about 4 art px at ppu 13); every stroke throws a puff of
// snow off the crown that spreads to 8 to 12 art px (flakes of 2 px whatever the zoom) and a quick ring of pale sparks
// off the rim (the struck moment); the flags near it lift further; and when its lantern lights (lantern(true) on an
// unlit one) a short warm flash ring spreads from the glass and is gone in under half a second.

const TAU = Math.PI * 2;

export function buildBells(ctx, M, R, kit, lanterns, flags) {
  const { scene, layout: L, modules } = ctx;
  const S = L.SITES;
  const B = modules?.buildings?.anchors || modules?.buildings || null;
  const rng = new Rng(808);
  const bells = [];
  const snow = new Particles({ capacity: 240, lit: 1, name: 'mprops:bells:snow' });
  scene.add(snow.points);
  // the puff's flakes: the lit white over the snow's own top, and its shaded underside, so the puff reads on lit snow
  const SNOW = [lin('#eef1f7'), lin('#d4d9e4'), lin('#9aa5c2'), lin('#7f8aa9')];
  // the struck moment and the lanterns' flash: emissive sparks (they reach the glow pass, so they ring like the lamps)
  const flash = new Particles({ capacity: 128, lit: 0, name: 'mprops:bells:flash' });
  scene.add(flash.points);
  const WARM = [lin('#ffd98a'), lin('#ffb24a')];
  const PALE = [lin('#f4ecd2'), lin('#d9dfe9')];
  // a particle's size in art px for a world size (m) at the zoom now, never under px
  const pxSize = (m, px) => Math.max(px, Math.round(m * U.uPPU.value));

  /** one bell: its pivot group at the hang point, swinging about axis (a unit vector in xz) */
  const makeBell = (key, hang, o = {}) => {
    const h = o.h ?? 0.42, mouth = o.mouth ?? 0.2;
    const pb = new PBuilder();
    bellBody(pb, M, null, h, mouth);
    const body = pb.build({ name: `mprops:bell:${key}` });
    const group = new THREE.Group();
    group.name = `mprops:bell:${key}`;
    group.position.set(hang[0], hang[1], hang[2]);
    group.add(body);
    scene.add(group);
    const axis = new THREE.Vector3(o.axis?.[0] ?? 1, 0, o.axis?.[1] ?? 0).normalize();
    const st = {
      th: 0, om: 0, rung: false,
      w0: TAU / (o.period ?? 1.15), // natural frequency
      zeta: o.zeta ?? 0.055,
      kick: o.kick ?? 2.6, // angular velocity per unit strength
      max: o.max ?? 0.75,
    };
    const bell = {
      key, index: o.index ?? -1, group, axis, h,
      x: hang[0], y: hang[1] - h * 0.5, z: hang[2],
      hang: hang.slice(), mouth: [hang[0], hang[1] - h, hang[2]],
      lanternObj: null,
      get angle() {
        return st.th;
      },
      swing(strength = 1, opt = {}) {
        // kick it the way it is already going (or a fresh direction), never past max; a small bell's first ring
        // swings it about half as far again
        const first = !st.rung && (o.index ?? -1) >= 0;
        st.rung = true;
        const dir = st.om !== 0 ? Math.sign(st.om) : 1;
        st.om += dir * st.kick * strength * (first ? 1.55 : 1);
        if (opt.puff !== false) puffSnow(bell, strength * (first ? 1.3 : 1));
        if (opt.puff !== false) strikeSparks(bell, strength);
        if (opt.flags !== false && flags) flags.puff(hang[0], hang[2], Math.min(1.9, 1.0 + 0.6 * strength), (o.flagR ?? 7) * 1.25);
        return bell;
      },
      lantern(on = true) {
        const l = bell.lanternObj;
        if (!l) return false;
        const ls = Array.isArray(l) ? l : [l];
        for (const q of ls) {
          // a lantern lighting now (not one already lit): a short warm flash ring from its glass
          if (on && q.state !== true) lanternFlash(q);
          q.light(on);
        }
        return !!on;
      },
      get lit() {
        const l = bell.lanternObj;
        if (!l) return false;
        return Array.isArray(l) ? l.some((q) => q.state === true) : l.state === true;
      },
      step(dt) {
        if (st.th === 0 && st.om === 0) return;
        // a damped pendulum, sub-stepped
        const n = Math.max(1, Math.ceil(dt / 0.01));
        const h2 = dt / n;
        for (let i = 0; i < n; i++) {
          const acc = -st.w0 * st.w0 * Math.sin(st.th) - 2 * st.zeta * st.w0 * st.om;
          st.om += acc * h2;
          st.th += st.om * h2;
        }
        if (st.th > st.max) { st.th = st.max; st.om = -Math.abs(st.om) * 0.5; }
        if (st.th < -st.max) { st.th = -st.max; st.om = Math.abs(st.om) * 0.5; }
        if (Math.abs(st.th) < 1e-4 && Math.abs(st.om) < 1e-3) { st.th = 0; st.om = 0; }
        group.quaternion.setFromAxisAngle(axis, st.th);
      },
    };
    return bell;
  };

  const puffSnow = (bell, k) => {
    // a burst off the crown that spreads to about 0.7 m (8 to 12 art px at ppu 13) and falls: flakes of 2 px at play
    // zoom, a few of 3, so the puff reads as a small white cloud and not as dust
    const big = bell.h > 0.8 ? 2 : 1;
    const n = Math.round((16 + 12 * Math.min(1.6, k)) * big);
    for (let i = 0; i < n; i++) {
      const a = rng.float(0, TAU), r = rng.float(0, bell.h * 0.35);
      const sp = rng.float(0.35, 1.05) * (0.8 + 0.25 * Math.min(1.6, k)) * (big > 1 ? 1.3 : 1);
      snow.emit({
        x: bell.hang[0] + Math.cos(a) * r, y: bell.hang[1] - rng.float(0, bell.h * 0.25), z: bell.hang[2] + Math.sin(a) * r,
        vx: Math.cos(a) * sp, vy: rng.float(0.5, 1.4), vz: Math.sin(a) * sp,
        life: rng.float(0.9, 1.7), size: pxSize(rng.float(0.05, 0.11), rng.chance(0.2) ? 3 : 2), color: SNOW[i % 4 === 3 ? 3 : i % 3 === 2 ? 2 : i % 2], glow: 0, gravity: 2.2, drag: 2.0,
      });
    }
  };
  /** the struck moment: a quick flat ring of pale sparks off the bell's rim (gone in a quarter of a second) */
  const strikeSparks = (bell, k) => {
    const n = bell.h > 0.8 ? 16 : 10;
    const r0 = bell.h * 0.5;
    const my = bell.hang[1] - bell.h * 0.9;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + rng.float(-0.2, 0.2);
      const sp = rng.float(1.6, 2.4) * Math.min(1.4, 0.7 + 0.4 * k) * (bell.h > 0.8 ? 1.5 : 1);
      flash.emit({
        x: bell.hang[0] + Math.cos(a) * r0, y: my, z: bell.hang[2] + Math.sin(a) * r0,
        vx: Math.cos(a) * sp, vy: rng.float(-0.1, 0.3), vz: Math.sin(a) * sp,
        life: rng.float(0.18, 0.28), size: 2, color: PALE[i % 2], glow: 0.5, gravity: 0, drag: 5,
      });
    }
  };
  /** a lantern lighting: a ring of warm sparks from its glass, out about 0.6 m and gone in under half a second */
  const lanternFlash = (l) => {
    const g = l.glass || [l.x, (l.y ?? 0) + 0.5, l.z];
    const n = 14;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + rng.float(-0.12, 0.12);
      const sp = rng.float(2.0, 2.6);
      flash.emit({
        x: g[0], y: g[1], z: g[2], vx: Math.cos(a) * sp, vy: rng.float(-0.15, 0.25), vz: Math.sin(a) * sp,
        life: rng.float(0.3, 0.42), size: 2, color: WARM[i % 2], glow: 1.4, gravity: 0, drag: 4.5,
      });
    }
    // and a hot core that blinks out
    flash.emit({ x: g[0], y: g[1], z: g[2], life: 0.22, size: pxSize(0.3, 3), color: WARM[0], glow: 2.2, gravity: 0, drag: 0 });
  };

  // helper: building anchor hooks for a bell (buildings round: anchors.bellHooks[key] or anchors.bells[i], [x, y, z])
  const HOOK = { bellBathhouse: 'bathhouseBell', bellHermit: 'hermitBell' };
  const hookFor = (key) => {
    const h = B?.hooks?.[HOOK[key]] || null;
    return h && Number.isFinite(h.x) ? [h.x, h.y, h.z] : null;
  };
  /** a building site's local point (lx along its width, lz out of its front) in world xz */
  const local = (site, lx, lz) => L.toWorld(site, lx, lz);
  const lantern = (o) => lanterns.add({ kind: 'small', state: false, light: { radius: 2.5, intensity: 3.2 }, ...o });

  // ---- 0: the Landing's cairn, the bell hangs from the cairn's post (the cairn eased off the stair's foot) ----
  {
    const s = S.cairnLanding;
    const [x, z] = kit.clear(s.x - 0.7, s.z + 0.6, 1.35);
    const y = kit.H(x, z);
    const b = kit.b(x, z);
    const top = cairn(b, M, at(x, y, z, 0.3), 11, 1.3);
    // the post rises from the cairn: two arms, the bell on the south-west one, the lantern on the north-east one (look
    // round 2: the flag line runs off the post's top to the north-east, and on that side its first flags hid the bell)
    const ry = Math.PI * 0.25; // arms run north-east to south-west
    const P = at(x, y + top - 0.2, z, ry);
    b.add(litTop(box(0.14, 1.9, 0.14), 0.1), M.timber, A(P, 0, -0.6, 0));
    b.add(litTop(box(0.2, 0.06, 0.2), 0.16), M.timber, A(P, 0, 1.28, 0));
    b.add(litTop(new THREE.BoxGeometry(1.2, 0.1, 0.1), 0.16), M.timber, A(P, 0, 1.18, 0));
    for (const sx of [-1, 1]) b.add(beam([sx * 0.07, 0.75, 0], [sx * 0.38, 1.12, 0], 0.06, 0.06), M.timber, P);
    const c = Math.cos(ry), sn = Math.sin(ry);
    const hx = x - 0.5 * c, hz = z + 0.5 * sn;
    const bell = makeBell('bellLanding', [hx, y + top - 0.2 + 1.1, hz], { index: 0, axis: [c, -sn] });
    bell.lanternObj = lanterns.add({ kind: 'hang', x: x + 0.5 * c, y: y + top - 0.2 + 1.12, z: z - 0.5 * sn, ry, state: false, light: { radius: 2.5, intensity: 3.2 }, scale: 0.72 });
    bell.post = { x, z, top: y + top - 0.2 + 1.31 };
    kit.collide({ x, z, r: 0.95 });
    kit.pool({ x, z, rx: 1.05, rz: 0.95, lean: 0.2, strength: 0.75 });
    kit.drift(x, z, 0.9);
    bells.push(bell);
  }

  // ---- 1: the bathhouse's eave, pool side (a hook from the building when it gives one, else a gallows post) ----
  {
    const s = S.bellBathhouse, site = S.bathhouse;
    const hook = hookFor('bellBathhouse');
    const fx = Math.sin(site.ry), fz = Math.cos(site.ry); // the bathhouse's front (pool side)
    let hang, b;
    let lantern1 = null;
    if (hook) {
      // a short chain down from the eave's hook, so the bell hangs clear of the eave's shadow
      hang = [hook[0], hook[1] - 0.34, hook[2]];
      b = kit.b(hang[0], hang[2]);
      b.add(new THREE.BoxGeometry(0.035, 0.34, 0.035).translate(0, 0.17, 0), M.iron, at(hang[0], hang[1], hang[2]));
    } else {
      // a post 0.62 m out from the bell, its arm reaching back towards the wall
      const px = s.x + fx * 0.62, pz = s.z + fz * 0.62;
      const y = kit.H(px, pz);
      b = kit.b(px, pz);
      const ry = Math.atan2(-fz, fx) + Math.PI; // the arm (local +x) points back at the wall
      const g = gallows(b, M, at(px, y, pz, ry), 2.05, 0.62, 3, true);
      const c = Math.cos(ry), sn = Math.sin(ry);
      hang = [px + g.hang[0] * c, y + g.hang[1], pz - g.hang[0] * sn];
      kit.collide({ x: px, z: pz, r: 0.18 });
      kit.pool({ x: px, z: pz, rx: 0.25, rz: 0.22, lean: 0.15, strength: 0.6 });
      kit.drift(px, pz, 0.25);
      lantern1 = lanterns.add({ kind: 'hang', x: px + g.hang2[0] * c, y: y + g.hang2[1] + 0.02, z: pz - g.hang2[0] * sn, ry, state: false, light: { radius: 2.5, intensity: 3.2 }, scale: 0.72 });
    }
    const bell = makeBell('bellBathhouse', hang, { index: 1, axis: [fz, -fx] });
    if (!lantern1) {
      // a stake lantern out by the bathhouse's west corner (the door, east of the bell, kept clear)
      const [lx, lz] = local(site, -1.35, 2.3);
      lantern1 = lantern({ x: lx, z: lz });
      kit.collide({ x: lx, z: lz, r: 0.12 });
      kit.drift(lx, lz, 0.15, { k: 0.7 });
    }
    bell.lanternObj = lantern1;
    bells.push(bell);
  }

  // ---- 2: the courtyard's bell frame (with a short lantern post beside it). Moved 1.3 m west and 0.4 m south of
  // the plan's spot: there the kitchen's roof hid it from the default view ----
  {
    const s = { ...S.bellFrame, x: S.bellFrame.x - 1.3, z: S.bellFrame.z + 0.4 };
    const y = kit.H(s.x, s.z);
    const b = kit.b(s.x, s.z);
    const ry = s.ry || 0;
    const f = bellFrame(b, M, at(s.x, y, s.z, ry), 1.3, 2.3);
    const bell = makeBell('bellFrame', [s.x, y + f.hang[1], s.z], { index: 2, axis: [0, 1], h: 0.56, mouth: 0.27 });
    bell.lanternObj = lantern({ x: s.x + 1.05, z: s.z + 0.45, h: 0.85 });
    kit.collide({ x: s.x - 0.65, z: s.z, r: 0.16 });
    kit.collide({ x: s.x + 0.65, z: s.z, r: 0.16 });
    kit.pool({ x: s.x, z: s.z, rx: 1.05, rz: 0.45, box: true, lean: 0.2, strength: 0.55 });
    kit.drift(s.x - 0.65, s.z, 0.25, { k: 0.8 });
    kit.drift(s.x + 0.65, s.z, 0.25, { k: 0.8 });
    bells.push(bell);
  }

  // ---- 3: the hermit's hut (a gallows post a little out from the hut's front corner) ----
  {
    const s = S.bellHermit, site = S.hermitHut;
    const hook = hookFor('bellHermit');
    const fx = Math.sin(site.ry), fz = Math.cos(site.ry); // the hut's front (east)
    let bell;
    if (hook) {
      bell = makeBell('bellHermit', [hook[0], hook[1] - 0.34, hook[2]], { index: 3, axis: [fz, -fx] });
      kit.b(hook[0], hook[2]).add(new THREE.BoxGeometry(0.035, 0.34, 0.035).translate(0, 0.17, 0), M.iron, at(hook[0], hook[1] - 0.34, hook[2]));
      // a stake lantern south of the bell (the door, north of it, kept clear)
      const [lx, lz] = local(site, -2.15, 2.25);
      bell.lanternObj = lantern({ x: lx, z: lz });
      kit.collide({ x: lx, z: lz, r: 0.12 });
      kit.drift(lx, lz, 0.15, { k: 0.7 });
    } else {
      const px = s.x + fx * 0.75, pz = s.z + fz * 0.75 + 0.15;
      const y = kit.H(px, pz);
      const b = kit.b(px, pz);
      const ry = Math.atan2(-fz, fx) + Math.PI;
      const g = gallows(b, M, at(px, y, pz, ry), 2.0, 0.6, 5, true);
      const c = Math.cos(ry), sn = Math.sin(ry);
      bell = makeBell('bellHermit', [px + g.hang[0] * c, y + g.hang[1], pz - g.hang[0] * sn], { index: 3, axis: [fz, -fx] });
      bell.lanternObj = lanterns.add({ kind: 'hang', x: px + g.hang2[0] * c, y: y + g.hang2[1] + 0.02, z: pz - g.hang2[0] * sn, ry, state: false, light: { radius: 2.5, intensity: 3.2 }, scale: 0.72 });
      kit.collide({ x: px, z: pz, r: 0.18 });
      kit.pool({ x: px, z: pz, rx: 0.25, rz: 0.22, lean: 0.15, strength: 0.6 });
      kit.drift(px, pz, 0.25);
    }
    bells.push(bell);
  }

  // ---- 4: the mouth of the Yeti's Hollow: a crooked stake wedged in the rocks, hung by someone kind. The stake stands
  // 1.5 m to the west of the plan's spot (which is on the cave's axis, in the yeti's way), its arm reaching back ----
  {
    const s = S.bellHollow;
    const px = -L.CAVE.dir[1], pz = L.CAVE.dir[0]; // square to the cave's axis, to the west side
    const x = s.x + px * 1.5, z = s.z + pz * 1.5;
    const y = kit.H(x, z);
    const b = kit.b(x, z);
    const ry = Math.atan2(pz, -px); // the arm (local +x) reaches back towards the axis
    const P = at(x, y, z, ry, 1, 0, 0.06);
    b.add(litTop(box(0.13, 2.25, 0.13), 0.1), M.weathered, A(P, 0, -0.3, 0));
    b.add(beam([0, 1.84, 0], [0.62, 1.9, 0], 0.08, 0.08), M.weathered, P);
    b.add(beam([0.05, 1.42, 0], [0.42, 1.86, 0], 0.06, 0.06), M.weathered, P);
    // wedging stones round its foot
    footing(b, M, P, 0.26, 6, 7);
    const c = Math.cos(ry), sn = Math.sin(ry);
    const hx = x + 0.56 * c, hz = z - 0.56 * sn;
    const bell = makeBell('bellHollow', [hx, y + 1.8, hz], { index: 4, axis: [c, -sn] });
    bell.lanternObj = lantern({ x: x - 0.55 * c + L.CAVE.dir[0] * 0.25, z: z + 0.55 * sn + L.CAVE.dir[1] * 0.25, h: 0.62 });
    bell.post = { x, z, top: y + 1.95 };
    kit.collide({ x, z, r: 0.2 });
    kit.pool({ x, z, rx: 0.32, rz: 0.28, lean: 0.15, strength: 0.6 });
    kit.drift(x, z, 0.3);
    bells.push(bell);
  }

  // ---- the great bell: in the summit pavilion (hung from its beam; a stand-in frame while there is no pavilion) ----
  let greatBell;
  {
    const s = S.greatBell;
    const y = kit.H(s.x, s.z);
    const pav = B?.pavilion || null;
    const hook = pav?.hook && Number.isFinite(pav.hook.y) ? pav.hook : null;
    const b = kit.b(s.x, s.z);
    const gh = 1.35;
    let hangY;
    // where it hangs: under the pavilion's hook, which buildings sets 1.75 m south of the middle (look round 2, so the
    // bell shows between the two front posts from az 45 and az 315), else the plan's spot
    const bx = hook ? hook.x : s.x, bz = hook ? hook.z : s.z;
    if (hook) {
      // the pavilion's bell beam: two iron straps and a shackle under it, the bell's crown hung from them
      // (hung low on long straps, as temple bells are, so it shows under the pavilion's deep roof: the mouth about
      // 0.7 m over the floor)
      const drop = 1.1;
      hangY = hook.y - drop;
      const P = at(hook.x, hook.y, hook.z, 0);
      for (const sx of [-1, 1]) b.add(new THREE.BoxGeometry(0.05, drop, 0.07).translate(sx * 0.11, -drop / 2, 0), M.iron, P);
      b.add(new THREE.BoxGeometry(0.34, 0.07, 0.2).translate(0, -0.03, 0), M.iron, P);
      b.add(new THREE.BoxGeometry(0.3, 0.08, 0.14).translate(0, -drop + 0.02, 0), M.iron, P);
    } else {
      hangY = y + 3.15;
      // the yoke: a heavy timber block the bell's crown is bolted to, with two iron straps up to the beam
      const P = at(s.x, hangY, s.z, 0);
      b.add(litTop(new THREE.BoxGeometry(0.9, 0.2, 0.26).translate(0, 0.06, 0), 0.16), M.timber, P);
      b.add(new THREE.BoxGeometry(0.94, 0.05, 0.28).translate(0, -0.06, 0), M.red, P);
      for (const sx of [-1, 1]) b.add(new THREE.BoxGeometry(0.05, 0.36, 0.3).translate(sx * 0.32, 0.26, 0), M.iron, P);
      // stand-in frame (the buildings module puts the pavilion over it): two posts and a beam
      const span = 3.0;
      for (const sx of [-1, 1]) {
        b.add(litTop(box(0.24, hangY - y + 0.75, 0.24), 0.1), M.timber, at(s.x + sx * span / 2, y - 0.2, s.z));
        b.add(box(0.44, 0.3, 0.44), M.stone, at(s.x + sx * span / 2, y - 0.1, s.z));
      }
      b.add(litTop(new THREE.BoxGeometry(span + 0.5, 0.26, 0.3), 0.16), M.timber, at(s.x, hangY + 0.56, s.z));
      kit.collide({ x: s.x - span / 2, z: s.z, r: 0.2 });
      kit.collide({ x: s.x + span / 2, z: s.z, r: 0.2 });
    }
    greatBell = makeBell('greatBell', [bx, hangY - 0.06, bz], { index: -1, axis: [1, 0], h: gh, mouth: 0.66, period: 2.9, zeta: 0.035, kick: 0.55, max: 0.3, flagR: 16 });
    // its lanterns: a pair of small ones on the pavilion's floor, either side of the bell and a little in front of it
    // (its south, camera side); on the stand-in frame, hung from its beam
    if (hook) {
      const fy = Number.isFinite(pav.floorY) ? pav.floorY : y;
      greatBell.lanternObj = [-1, 1].map((sx) => lanterns.add({ kind: 'small', x: bx + sx * 1.55, y: fy, z: bz + 0.4, ry: 0, h: 0.7, state: false, light: sx > 0 ? { radius: 3.0, intensity: 3.4 } : null, region: 'high' }));
    } else {
      const beamBottom = hangY + 0.43;
      greatBell.lanternObj = [-1, 1].map((sx) => {
        b.add(new THREE.BoxGeometry(0.06, 0.06, 0.06), M.iron, at(s.x + sx * 1.08, beamBottom - 0.03, s.z));
        return lanterns.add({ kind: 'hang', x: s.x + sx * 1.08, y: beamBottom - 0.04, z: s.z, ry: 0, state: false, light: sx > 0 ? { radius: 3.0, intensity: 3.4 } : null, scale: 0.8, region: 'high' });
      });
    }
    kit.collide({ x: bx, z: bz, r: 0.7 });
    kit.pool({ x: bx, z: bz, rx: 0.9, rz: 0.82, lean: 0.25, strength: 0.6 });
  }

  // name the bells' lanterns (props.lanterns lists them with the rest)
  for (const b of [...bells, greatBell]) {
    const ls = Array.isArray(b.lanternObj) ? b.lanternObj : [b.lanternObj];
    ls.forEach((l, i) => l && (l.name = `bell:${b.key}${ls.length > 1 ? `:${i}` : ''}`));
  }
  return {
    bells,
    greatBell,
    meshes: [snow.points, flash.points],
    update(dt) {
      for (const b of bells) b.step(dt);
      greatBell.step(dt);
      if (snow.count) snow.update(dt);
      if (flash.count) flash.update(dt);
    },
  };
}
