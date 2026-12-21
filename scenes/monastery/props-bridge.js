import * as THREE from 'three';
import { makeVaryingMaterial, U } from '../../engine/material.js';
import { defineRamp } from '../../engine/palette.js';
import { LAYER_SHADOW } from '../../engine/core.js';
import { Rng, vnoise, clamp } from '../../engine/noise.js';
import { A, at, box, boxC, cone, blob, rock, litTop, vary, beam, footing } from './props-shapes.js';
import { ABUTMENTS as ABUT } from './terrain-bridge.js';

// The rope bridge over the crevasse (props, look round 1 fix P1; notes in docs/monastery/props.md "The rope bridge").
// The plan's L.BRIDGE is the walkable deck (index.js registers L.BRIDGE.heightAt as a surface); this draws it:
//
//   - a plank deck whose tops follow the walkable surface exactly (the plan's sag; where the ground lip stands above
//     the deck near the ends the planks lie on it instead, as the walker does), weathered planks with uneven gaps, a
//     few missing, one snapped short, a few newer pale ones, a dusting of snow and beads of snow along both edges
//     (the trodden middle stays wood), icicles under the plank ends;
//   - two hand ropes, a lower side rope and rope verticals on each side, two deck ropes under the plank ends: one
//     instanced draw of rope segments whose matrices are posed every frame (the hand and side ropes sway across the
//     wind in `world.wind`, the deck never moves) and whose thickness follows the zoom so a rope never thins under
//     about one and a half art pixels;
//   - timber end posts on stone footings: plain posts by the monastery's west gate (iron chains back to rings in the
//     gate piers), a gateway frame on the West Spur (a lintel with a red board, knee braces, a little board roof with
//     icicles, a lantern on a bracket); guy ropes from the post tops and backstays to stakes in stone heaps;
//   - a short line of prayer flags along the north hand rope (the flags ride the rope's sway).
//
//   const br = buildBridge(ctx, M, R, kit, lanterns, flags)
//   br.update(dt, t, wind)   pose the swaying ropes (call before flags.update, the flags read the same sway)
//   br.meshes                its own draws (the rope segments)
//   br.anchors               { a, b, posts, lantern }

const TAU = Math.PI * 2;

// ---- materials -----------------------------------------------------------------------------------------------------

let mats = null;
function bridgeMats() {
  if (mats) return mats;
  // newer planks: paler, fresher wood (a warm tan, kept muted beside the weathered grey-brown)
  defineRamp('mprops.plankNew', ['#2c2119', '#41301f', '#5a4329', '#735735', '#8a6a42', '#9e7c51']);
  const V = (real, blend, light = 0) => ({ isVirtual: true, real, blend, light, userData: real.userData });
  // the deck: only a dusting of snow takes (snow 0.3: patches, the trodden wood shows), the edges carry their own
  // snow beads
  const deck = makeVaryingMaterial({ ramp: 'mprops.weathered', ramp2: 'mprops.plankNew', grain: 0.42, mottle: 0.3, mottleScale: 3.2, pattern: 'streaks', patternSize: [0.11, 1.1], patternAmt: 0.28, sunK: 0.55, skyK: 0.22, lift: 0.0, snow: 0.3 });
  // the ropes: hemp (blend 0) and the iron chains at the monastery end (blend 1); snow in short white runs on top
  const rope = makeVaryingMaterial({ ramp: 'mprops.rope', ramp2: 'mprops.iron', grain: 0.3, mottle: 0.25, mottleScale: 3.0, sunK: 0.5, skyK: 0.24, lift: 0.04, outline: 0.75, snow: 0.45 });
  mats = { deck, rope, plank: V(deck, 0), plankNew: V(deck, 1) };
  return mats;
}

// ---- small geometry ------------------------------------------------------------------------------------------------

/** a grid strip: fn(i, j) -> [x, y, z] for i 0..nx, j 0..nz, smooth normals, facing +y */
function grid(nx, nz, fn) {
  const pos = new Float32Array((nx + 1) * (nz + 1) * 3);
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) pos.set(fn(i, j), (j * (nx + 1) + i) * 3);
  const idx = [];
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** an icicle hanging from y 0 (length l) */
const icicle = (l, r = 0.03 + l * 0.08) => new THREE.ConeGeometry(r, l, 4, 1).rotateX(Math.PI).translate(0, -l / 2, 0);

// ---- the bridge ----------------------------------------------------------------------------------------------------

export function buildBridge(ctx, M, R, kit, lanterns, flags) {
  const { scene, layout: L, world, modules } = ctx;
  const B = L.BRIDGE;
  if (!B || !B.a || !B.b) return null;
  const MB = bridgeMats();
  const rng = new Rng(5303);
  const b = R.get('mid');
  const len = B.len;
  // frame: u along the deck (0 at a, the monastery end; len at b, the Spur), v across (+ the side n), y up
  const dx = (B.b.x - B.a.x) / len, dz = (B.b.z - B.a.z) / len;
  const nx = dz, nz = -dx;
  const ry = Math.atan2(-dz, dx); // three.js rotation.y that turns local +x along the deck (local +z is n)
  const W = (u, v) => [B.a.x + dx * u + nx * v, B.a.z + dz * u + nz * v];
  const deckY = (u) => {
    const t = clamp(u / len, 0, 1);
    return B.a.y + (B.b.y - B.a.y) * t - B.sag * 4 * t * (1 - t);
  };
  // the ground as drawn: (look round 2) terrain cuts the crevasse's lips back in front of the two stone abutments it
  // sets under the deck's ends (terrain-bridge.js), so this is the terrain's surface, not the plan's
  const Hg = modules?.terrain?.heightAt || L.height;
  const ground = (u, v = 0) => {
    const [x, z] = W(u, v);
    return Hg(x, z);
  };
  // the planks' tops: the walkable deck (or, past its ends, on the bank, where the walker stands there: world
  // .standHeight takes the higher)
  const topY = (u) => Math.max(deckY(u), ground(u, 0) + 0.035);
  const P3 = (u, v, y) => {
    const [x, z] = W(u, v);
    return [x, y, z];
  };
  /** a matrix at deck coords (u, v, y), turned with the bridge, then yaw / pitch / roll */
  const AT = (u, v, y, yaw = 0, pitch = 0, roll = 0, s = 1) => {
    const [x, z] = W(u, v);
    return at(x, y, z, ry + yaw, s, roll, pitch);
  };
  // sanity: the deck formula is the plan's surface
  {
    const [x, z] = W(len * 0.37, 0);
    const h = B.heightAt(x, z);
    if (h === null || Math.abs(h - deckY(len * 0.37)) > 1e-4) console.warn('[props] bridge: deck formula differs from L.BRIDGE.heightAt');
  }

  // ---- posts ---------------------------------------------------------------------------------------------------
  const uE = 0.13, uW = len + 0.12, vP = 0.86;
  const gE = Math.max(ground(uE, vP), ground(uE, -vP), topY(uE) - 0.035);
  const gW = Math.max(ground(uW, vP), ground(uW, -vP), topY(uW) - 0.035);
  const postE = 1.5, postW = 2.55;
  const railK = 1.12, midK = 0.52; // where the hand rope and the side rope tie on (over the post's foot)
  const posts = [];
  const post = (u, v, g, h, seed) => {
    const [x, z] = W(u, v);
    // a stone plinth (two stacked rough blocks) and loose stones round the foot
    b.add(vary(box(0.52, 0.34, 0.5), 0.02), M.stone, at(x, g - 0.12, z, ry + rng.float(-0.12, 0.12)));
    b.add(vary(box(0.42, 0.18, 0.4), -0.04), M.stone, at(x, g + 0.2, z, ry + rng.float(-0.25, 0.25)));
    b.add(box(0.47, 0.04, 0.45), M.slate, at(x, g + 0.36, z, ry + rng.float(-0.2, 0.2)));
    footing(b, M, at(x, g, z, rng.float(0, TAU)), 0.4, 6, seed);
    b.add(litTop(box(0.2, h + 0.3, 0.2), 0.12), M.timber, at(x, g - 0.3, z, ry + rng.float(-0.04, 0.04)));
    // rope wraps where the ropes tie on
    for (const k of [railK, midK]) b.add(new THREE.TorusGeometry(0.14, 0.035, 4, 8).rotateX(Math.PI / 2), M.rope, at(x, g + k, z));
    kit.collide({ x, z, r: 0.17 });
    kit.pool({ x, z, rx: 0.42, rz: 0.4, lean: 0.15, strength: 0.75 });
    kit.drift(x, z, 0.3, { k: 0.8 });
    posts.push({ x, y: g, z, top: g + h });
    return g + h;
  };
  // the monastery's end: plain posts by the west gate's piers, red caps, gold knobs
  for (const s of [-1, 1]) {
    const top = post(uE, s * vP, gE, postE, 11 + s);
    const [x, z] = W(uE, s * vP);
    b.add(litTop(box(0.27, 0.05, 0.27), 0.16), M.timber, at(x, top - 0.02, z, ry));
    b.add(cone(0.15, 0.13, 4), M.red, at(x, top + 0.03, z, ry + Math.PI / 4));
    b.add(blob(0.05, { detail: 0, seed: 7 + s }), M.gold, at(x, top + 0.2, z));
  }
  // the Spur's end: a gateway frame (two tall posts, a lintel with a red board, knee braces, a little board roof)
  const lintelY = gW + postW;
  for (const s of [-1, 1]) post(uW, s * vP, gW, postW, 21 + s);
  {
    const half = vP + 0.42;
    b.add(litTop(boxC(0.24, 0.2, 2 * half), 0.16), M.timber, AT(uW, 0, lintelY));
    b.add(vary(boxC(0.06, 0.16, 2 * vP - 0.2), 0.02), M.red, AT(uW - 0.14, 0, lintelY - 0.2));
    b.add(vary(boxC(0.06, 0.05, 2 * vP - 0.16), 0.06), M.ochre, AT(uW - 0.15, 0, lintelY - 0.1));
    b.add(litTop(boxC(0.16, 0.12, 2 * vP), 0.1), M.timber, AT(uW, 0, lintelY - 0.32));
    for (const s of [-1, 1]) {
      // knee braces from each post up to the lintel
      b.add(beam(P3(uW, s * vP, lintelY - 0.85), P3(uW, s * (vP - 0.42), lintelY - 0.08), 0.09, 0.09), M.timber, null);
      // the lintel's ends, carved round, a gold knob each
      b.add(blob(0.07, { detail: 0, seed: 30 + s }), M.gold, AT(uW, s * (half + 0.04), lintelY + 0.02));
    }
    // a little board roof over the lintel (two boards and a ridge beam, overhanging), icicles under its eaves
    const RH = lintelY + 0.36;
    for (const side of [-1, 1]) {
      b.add(vary(boxC(0.52, 0.05, 2 * half + 0.5), side * 0.05), M.board, AT(uW + side * 0.2, 0, RH - 0.1, 0, side * -0.55, 0));
      for (let i = 0; i < 6; i++) {
        const v = -half - 0.15 + (i + rng.float(0.2, 0.8)) * ((2 * half + 0.3) / 6);
        const l = rng.float(0.08, 0.3) * (0.4 + 1.1 * vnoise(v * 2.3 + side * 5, 3.1, 803));
        if (l < 0.07) continue;
        b.add(icicle(l), M.ice, AT(uW + side * 0.43, v, RH - 0.25));
      }
    }
    b.add(litTop(boxC(0.1, 0.08, 2 * half + 0.56), 0.18), M.timber, AT(uW, 0, RH + 0.05));
    for (const s of [-1, 1]) b.add(blob(0.06, { detail: 0, seed: 40 + s }), M.gold, AT(uW, s * (half + 0.3), RH + 0.1));
    for (const s of [-1, 1]) b.add(box(0.07, 0.36, 0.07), M.timber, AT(uW, s * (vP - 0.35), lintelY + 0.05));
  }
  // a lantern on an iron bracket off the south post of the Spur's gateway (glows at night, beside the walk)
  let lantern = null;
  {
    const s = Math.sign(nz) || 1; // the post on the default camera's side (south)
    const v0 = s * vP, v1 = s * (vP + 0.46), y = gW + 2.02;
    b.add(beam(P3(uW, v0, y), P3(uW, v1, y), 0.05, 0.05), M.iron, null);
    b.add(beam(P3(uW, v0, y - 0.38), P3(uW, v0 + (v1 - v0) * 0.7, y - 0.02), 0.04, 0.04), M.iron, null);
    const [hx, hz] = W(uW, v1 - s * 0.02);
    // a small kept lamp: its pool falls on the gateway's foot and the deck's end (one of the night's warm points)
    lantern = lanterns.add({ kind: 'hang', x: hx, y: y - 0.02, z: hz, ry, light: { radius: 3.1, intensity: 3.4 }, name: 'bridge-west', region: 'mid' });
  }

  // ---- the deck --------------------------------------------------------------------------------------------------
  const planks = [];
  {
    let u = 0.12;
    while (u < len - 0.1) {
      const w = rng.float(0.2, 0.28);
      planks.push({ u: u + w / 2, w });
      u += w + rng.float(0.035, 0.08);
    }
  }
  // missing planks (never two together, never near the ends), one snapped short, a few newer ones
  const inner = planks.map((p, i) => i).filter((i) => planks[i].u > 2.2 && planks[i].u < len - 2.2);
  const missing = new Set();
  for (let k = 0; k < 40 && missing.size < 3; k++) {
    const i = inner[rng.int(0, inner.length - 1)];
    if (!missing.has(i - 1) && !missing.has(i + 1) && !missing.has(i)) missing.add(i);
  }
  let snapped = -1;
  for (let k = 0; k < 40 && snapped < 0; k++) {
    const i = inner[rng.int(0, inner.length - 1)];
    if (!missing.has(i) && !missing.has(i - 1) && !missing.has(i + 1)) snapped = i;
  }
  const newer = new Set();
  for (let k = 0; k < 40 && newer.size < 5; k++) {
    const i = rng.int(1, planks.length - 2);
    if (!missing.has(i) && i !== snapped) newer.add(i);
  }
  const PL = 0.64; // the planks' half length across
  const T = 0.055; // plank thickness
  for (const [i, p] of planks.entries()) {
    if (missing.has(i)) continue;
    const y0 = topY(p.u - p.w / 2), y1 = topY(p.u + p.w / 2), yc = topY(p.u);
    const pitch = Math.atan2(y1 - y0, p.w);
    const half = PL + rng.float(-0.05, 0.04);
    const off = rng.float(-0.035, 0.035);
    let l = 2 * half, c = off;
    if (i === snapped) {
      // snapped: the -v half is gone, a stub left on the +v side (from v -0.12 to the end)
      l = half + 0.12;
      c = off + (half - 0.12) / 2;
    }
    const mat = newer.has(i) ? MB.plankNew : MB.plank;
    const light = newer.has(i) ? rng.float(0.0, 0.08) : rng.float(-0.12, 0.06);
    b.add(vary(boxC(p.w, T, l), light), mat, AT(p.u, c, yc - T / 2, rng.float(-0.035, 0.035), pitch, rng.float(-0.02, 0.02)));
  }
  // (look round 2) the deck runs on over the two stone abutments to their back edges: a few more planks at each end
  // (their own seeded stream, so the span's planks are as they were)
  {
    const r2 = new Rng(5311);
    const first = planks[0].u - planks[0].w / 2, last = planks[planks.length - 1].u + planks[planks.length - 1].w / 2;
    const runs = [[ABUT[0].u0 + 0.02, first - 0.04], [last + 0.04, ABUT[1].u0 - 0.02]];
    for (const [u0, u1] of runs) {
      let u = u0;
      while (u < u1 - 0.12) {
        let w = r2.float(0.2, 0.28);
        if (u1 - (u + w) < 0.16) w = u1 - u;
        const y0 = topY(u), y1 = topY(u + w), yc = topY(u + w / 2);
        b.add(vary(boxC(w, T, 2 * (PL + r2.float(-0.05, 0.04))), r2.float(-0.12, 0.04)), MB.plank, AT(u + w / 2, r2.float(-0.035, 0.035), yc - T / 2, r2.float(-0.035, 0.035), Math.atan2(y1 - y0, w), r2.float(-0.02, 0.02)));
        u += w + r2.float(0.035, 0.07);
      }
    }
  }
  // two cross-ties under the deck at each end, lying on the abutment's stone seat (the planks are lashed to them)
  for (const u of [0.05, ABUT[0].uF - 0.12, ABUT[1].uF + 0.12, len - 0.05]) {
    const y = topY(u) - T - 0.08;
    const [side, cap0, cap1] = splitCyl(0.09, 1.7);
    const m = AT(u, 0, y, 0, 0, Math.PI / 2);
    b.add(vary(side, -0.04), M.bark, m);
    b.add(vary(cap0, 0.02), M.endGrain, m);
    b.add(vary(cap1, 0.02), M.endGrain, m);
  }
  // snow beads along both edges (on the plank ends, broken where planks are missing and here and there)
  {
    const segs = [];
    for (const s of [-1, 1]) {
      let u0 = null;
      const close = (u1) => {
        if (u0 !== null && u1 - u0 > 0.35) segs.push({ s, u0, u1 });
        u0 = null;
      };
      for (const [i, p] of planks.entries()) {
        const gone = missing.has(i) || (i === snapped && s < 0) || rng.chance(0.08);
        if (gone) close(p.u - p.w / 2);
        else if (u0 === null) u0 = p.u - p.w / 2 + 0.02;
      }
      close(len - 0.15);
    }
    const geos = [];
    for (const g of segs) {
      const L0 = g.u1 - g.u0;
      const nu = Math.max(2, Math.ceil(L0 / 0.14)), nv = 4;
      const seed = g.u0 * 3.7 + g.s * 11;
      const geo = grid(nu, nv, (i, j) => {
        const u = g.u0 + (L0 * i) / nu;
        const q = j / nv; // 0 inner edge .. 1 outer edge
        const v = g.s * (0.42 + q * 0.24);
        const endK = Math.min(1, Math.min(u - g.u0, g.u1 - u) / Math.min(0.2, L0 * 0.3));
        const lump = 0.65 + 0.7 * vnoise(u * 2.6 + seed, seed * 0.3, 811);
        const prof = Math.pow(Math.max(0, Math.sin(Math.PI * Math.min(1, q * 1.15))), 0.7);
        const h = 0.075 * lump * prof * Math.sqrt(Math.max(0, endK)) + (j === 0 || j === nv ? -0.012 : 0);
        return P3(u, v, topY(u) + 0.004 + h);
      });
      geos.push(geo);
    }
    for (const g of geos) b.add(g, M.drift, null);
  }
  // icicles under the plank ends along both edges (clustered), and a few under the cross-ties
  for (const s of [-1, 1]) {
    for (let u = 0.6; u < len - 0.4; u += rng.float(0.16, 0.42)) {
      const cl = vnoise(u * 0.9 + s * 7.7, 2.3, 821);
      const l = rng.float(0.06, 0.32) * (0.25 + 1.3 * cl);
      if (l < 0.07) continue;
      b.add(icicle(l), M.ice, AT(u, s * rng.float(0.5, 0.62), topY(u) - T + 0.005));
    }
  }

  // ---- the ropes (one instanced draw, posed every frame) ---------------------------------------------------------
  // a rope: a polyline of rest points with a sway weight each (0: fixed; 1: the hand rope's full sway); every pair of
  // neighbouring points is one segment. kinds: 0 hand rope, 1 side rope, 2 vertical, 3 deck rope, 4 guy, 5 chain
  const ropes = [];
  const segs = [];
  const addRope = (pts, kind, blend = 0) => {
    const r = { pts, kind, blend };
    ropes.push(r);
    for (let i = 0; i < pts.length - 1; i++) segs.push({ a: pts[i], b: pts[i + 1], kind, blend, light: rng.float(-0.06, 0.06) });
    return r;
  };
  const RAIL_V = 0.77;
  const span = uW - uE;
  const railRest = (yE, yW, clear, n) => {
    // the parabola through the two tie points whose middle hangs `clear` over the deck's middle
    const um = (uE + uW) / 2;
    const sag = (yE + yW) / 2 - (deckY(um) + clear);
    const at2 = (t) => yE + (yW - yE) * t - sag * 4 * t * (1 - t);
    return { sag, at: at2, n };
  };
  const hand = railRest(gE + railK, gW + railK, 0.96, 20);
  const side = railRest(gE + midK, gW + midK, 0.47, 20);
  // sway weight along a rope: zero at the posts, full in the middle
  const wAt = (t) => Math.sin(Math.PI * clamp(t, 0, 1));
  const pt = (u, v, y, w = 0, t = 0) => ({ u, v, y, w, t, x: 0, yy: 0, z: 0 });
  for (const s of [-1, 1]) {
    for (const [R0, k] of [[hand, 1], [side, 0.52]]) {
      const pts = [];
      for (let i = 0; i <= R0.n; i++) {
        const t = i / R0.n;
        pts.push(pt(uE + span * t, s * vP + s * (RAIL_V - vP) * wAt(t), R0.at(t), k * wAt(t), t));
      }
      addRope(pts, k === 1 ? 0 : 1);
    }
    // the verticals: from the deck's edge (fixed) up to the hand rope (swaying)
    for (let u = 0.75; u < len - 0.45; u += 0.62) {
      const t = (u - uE) / span;
      const yTop = hand.at(t);
      const v0 = s * 0.67;
      addRope([pt(u, v0, topY(u) - 0.03, 0, t), pt(u, s * RAIL_V, yTop, wAt(t), t)], 2);
    }
    // the deck ropes under the plank ends
    {
      const pts = [];
      const n = 24;
      for (let i = 0; i <= n; i++) {
        const u = uE + (span * i) / n;
        pts.push(pt(u, s * 0.55, topY(clamp(u, 0, len)) - T - 0.035, 0, 0));
      }
      addRope(pts, 3);
    }
  }
  // the monastery end: short iron chains from each post back to a ring in the gate pier (when the gate stands there)
  const gate = modules?.buildings?.anchors?.doors?.westGate || L.SITES.westGate;
  for (const s of [-1, 1]) {
    const [px, pz] = W(uE, s * vP);
    // the pier face: 0.45 m out from the wall's centreline, 1.1 m either side of the gate's middle
    const gx = gate.x, gz = gate.z;
    const fx = gx + dx * 0.47, fz = gz + dz * 0.47;
    const rx = fx + nx * s * 1.12, rz = fz + nz * s * 1.12;
    const ok = Math.hypot(rx - px, rz - pz) < 1.2;
    if (ok) {
      const ringY = gE + 0.95;
      addRope([pt(uE, s * vP, gE + railK - 0.02), { ...pt(0, 0, 0), x: rx, yy: ringY, z: rz, fixed: true }], 5, 1);
      b.add(new THREE.TorusGeometry(0.07, 0.018, 4, 8), M.iron, at(rx, ringY, rz, ry + Math.PI / 2));
    }
  }
  // guy ropes from the post tops (and the lintel's ends) out to stakes, backstays from the Spur's posts
  const stakes = [];
  const stake = (x, z) => {
    const [sx, sz] = kit.clear(x, z, 0.35);
    const y = L.height(sx, sz);
    b.add(vary(box(0.09, 0.5, 0.09), -0.04), M.weathered, at(sx, y - 0.12, sz, ry, 1, 0.25, 0));
    footing(b, M, at(sx, y, sz, rng.float(0, TAU)), 0.2, 4, Math.round(sx * 7 + sz * 13));
    b.add(rock(0.15, Math.round(Math.abs(sx * 3 + sz)), 0.6), M.stone, at(sx + 0.05, y - 0.03, sz - 0.04, rng.float(0, 3)));
    kit.collide({ x: sx, z: sz, r: 0.18 });
    kit.pool({ x: sx, z: sz, rx: 0.3, rz: 0.28, lean: 0.12, strength: 0.6 });
    kit.drift(sx, sz, 0.22, { k: 0.7 });
    const p = { x: sx, y: y + 0.3, z: sz };
    stakes.push(p);
    return p;
  };
  const fixedPt = (x, y, z) => ({ ...pt(0, 0, 0), x, yy: y, z, fixed: true });
  for (const s of [-1, 1]) {
    // the monastery end: out along the lip, sideways (only where there is ground to hold a stake)
    {
      const [x, z] = W(uE + 0.05, s * 2.25);
      if (L.height(x, z) > gE - 0.4 && (L.walkable?.(x, z) ?? true)) {
        const st = stake(x, z);
        addRope([pt(uE, s * vP, gE + postE - 0.08), fixedPt(st.x, st.y, st.z)], 4);
      }
    }
    // the Spur: from the lintel's ends out and back, and backstays behind each post
    {
      const [x, z] = W(uW + 1.2, s * 2.35);
      const st = stake(x, z);
      addRope([pt(uW, s * (vP + 0.3), lintelY - 0.02), fixedPt(st.x, st.y, st.z)], 4);
      const [x2, z2] = W(uW + 1.55, s * 1.5);
      const st2 = stake(x2, z2);
      addRope([pt(uW, s * vP, gW + railK + 0.02), fixedPt(st2.x, st2.y, st2.z)], 4);
    }
  }
  // world positions of every rope point at rest
  for (const r of ropes) {
    for (const p of r.pts) {
      if (p.fixed) continue;
      const [x, z] = W(p.u, p.v);
      p.x = x;
      p.z = z;
      p.yy = p.y;
    }
  }

  // the instanced rope segments: a unit open cylinder along +y (0..1), radius 1
  const cylGeo = vary(new THREE.CylinderGeometry(1, 1, 1, 5, 1, true).translate(0, 0.5, 0), 0);
  const ropeMesh = new THREE.InstancedMesh(cylGeo, MB.rope, segs.length);
  ropeMesh.name = 'mprops:bridge:ropes';
  ropeMesh.layers.enable(LAYER_SHADOW);
  ropeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  segs.forEach((g, i) => ropeMesh.setColorAt(i, new THREE.Color(0.5 + g.light, g.blend, 0)));
  if (ropeMesh.instanceColor) ropeMesh.instanceColor.needsUpdate = true;
  scene.add(ropeMesh);
  // rope radius by kind, never under about 0.75 art px a side (so a rope reads 1.5 px thick at any zoom)
  const RAD = [[0.045, 0.78], [0.034, 0.6], [0.022, 0.42], [0.042, 0.66], [0.022, 0.45], [0.026, 0.5]];
  const radius = (kind, ppu) => Math.max(RAD[kind][0], RAD[kind][1] / Math.max(ppu, 1));

  // the sway: a lateral shift of the hand and side ropes (never the deck), the wind across the bridge plus a slow
  // flutter that runs along the rope, and a little wobble while someone walks on the deck
  const sway = { S: 0, F: 0.01, wob: 0, ph: 0, time: 0, lastA: null, lastY: null };
  const ampAt = (t, side) => sway.S + sway.F * Math.sin(sway.time * 1.85 - t * 2.3 + side * 0.35) + 0.4 * sway.F * Math.sin(sway.time * 3.7 + t * 4.1) + sway.wob * Math.sin(sway.ph + t * 1.3);
  const e = ropeMesh.instanceMatrix.array;
  const pa = new Float32Array(3), pb = new Float32Array(3);
  const place = (p, side, out) => {
    if (p.fixed || p.w === 0) {
      out[0] = p.x;
      out[1] = p.yy;
      out[2] = p.z;
      return;
    }
    const k = p.w * ampAt(p.t, side);
    out[0] = p.x + nx * k;
    out[1] = p.yy;
    out[2] = p.z + nz * k;
  };
  const pose = () => {
    const ppu = U.uPPU.value;
    for (let i = 0; i < segs.length; i++) {
      const g = segs[i];
      const side = (g.a.v || g.b.v || 0) >= 0 ? 1 : -1;
      place(g.a, side, pa);
      place(g.b, side, pb);
      let ax = pb[0] - pa[0], ay = pb[1] - pa[1], az = pb[2] - pa[2];
      const l = Math.hypot(ax, ay, az) || 1e-4;
      ax /= l; ay /= l; az /= l;
      const r = radius(g.kind, ppu);
      // a frame round the axis: x square to it in the horizontal where it can be
      let qx = az, qy = 0, qz = -ax;
      let ql = Math.hypot(qx, qz);
      if (ql < 1e-3) { qx = 1; qz = 0; ql = 1; }
      qx /= ql; qz /= ql;
      // z = x cross y(axis)
      const zx = qy * az - qz * ay, zy = qz * ax - qx * az, zz = qx * ay - qy * ax;
      const o = i * 16;
      const ext = r * 0.7; // overlap at the joints
      e[o] = qx * r; e[o + 1] = qy * r; e[o + 2] = qz * r; e[o + 3] = 0;
      e[o + 4] = ax * (l + 2 * ext); e[o + 5] = ay * (l + 2 * ext); e[o + 6] = az * (l + 2 * ext); e[o + 7] = 0;
      e[o + 8] = zx * r; e[o + 9] = zy * r; e[o + 10] = zz * r; e[o + 11] = 0;
      e[o + 12] = pa[0] - ax * ext; e[o + 13] = pa[1] - ay * ext; e[o + 14] = pa[2] - az * ext; e[o + 15] = 1;
    }
    ropeMesh.instanceMatrix.needsUpdate = true;
  };
  pose();
  ropeMesh.computeBoundingSphere();
  if (ropeMesh.boundingSphere) ropeMesh.boundingSphere.radius += 1.5;

  // ---- prayer flags along the north hand rope (the middle of the span); they ride the rope's sway -------------------
  {
    const s = nz > 0 ? -1 : 1; // the far side from the default camera (north), so they never hide the walker
    const t0 = 0.24, t1 = 0.7;
    const rp = (t) => P3(uE + span * t, s * RAIL_V, hand.at(t));
    flags.line(rp(t0), rp(t1), {
      sag: hand.sag * (t1 - t0) * (t1 - t0), cord: false, inset: 0.08, gap: 0.08, w: 0.3, h: 0.33, seed: 93,
      shift: (tl, out) => {
        const t = t0 + (t1 - t0) * tl;
        const k = wAt(t) * ampAt(t, s);
        out[0] = nx * k;
        out[1] = 0;
        out[2] = nz * k;
      },
    });
  }

  // ---- colliders along the deck's sides (the hand ropes), so the walker keeps between them --------------------------
  // (look round 2: from post to post, so nobody steps off the deck's end into the notch in front of an abutment)
  {
    const u0 = uE + 0.15, u1 = uW - 0.15;
    for (const s of [-1, 1]) {
      const [x, z] = W((u0 + u1) / 2, s * 0.89);
      kit.collide({ x, z, hw: (u1 - u0) / 2, hd: 0.06, ry: -ry });
    }
  }
  // the planks over the abutments are walkable to the abutments' back edges (past the plan's deck)
  {
    const uA = Math.min(ABUT[0].u0, ABUT[1].u0), uB = Math.max(ABUT[0].u0, ABUT[1].u0);
    world.addSurface((x, z) => {
      const ox = x - B.a.x, oz = z - B.a.z;
      const u = ox * dx + oz * dz, v = ox * nx + oz * nz;
      if (Math.abs(v) > B.hw || u < uA || u > uB) return null;
      return topY(u);
    });
  }

  // ---- update -------------------------------------------------------------------------------------------------------
  const tmp = { x: 0, z: 0 };
  const onDeck = (p) => {
    if (!p) return false;
    const ox = p.x - B.a.x, oz = p.z - B.a.z;
    const u = ox * dx + oz * dz, v = ox * nx + oz * nz;
    return u > 0.3 && u < len - 0.3 && Math.abs(v) < 0.9;
  };
  let hidden = false;
  const api = {
    meshes: [ropeMesh],
    anchors: { a: { ...B.a }, b: { ...B.b }, posts, lantern: lantern ? lantern.glass : null, stakes },
    ampAt,
    update(dt, t, wind) {
      const far = U.uPPU.value < 5;
      if (far !== hidden) {
        hidden = far;
        ropeMesh.visible = !far;
      }
      if (far) return;
      sway.time = t;
      // the wind across the deck (world.wind: dir, strength(y)) eased, so a gust swells the sway rather than jumps it
      const across = wind ? (wind.x * nx + wind.z * nz) * wind.strength(deckY(len / 2) + 1) : 0;
      const sGoal = 0.07 * across;
      const fGoal = 0.012 + 0.028 * Math.abs(wind ? wind.strength(deckY(len / 2) + 1) : 0.3);
      const k = 1 - Math.exp(-dt / 1.4);
      sway.S += (sGoal - sway.S) * k;
      sway.F += (fGoal - sway.F) * k;
      // a walker on the deck (the hero, the yeti) sets the ropes wobbling a little
      let kick = 0;
      const hero = world.actor?.pos;
      if (onDeck(hero)) {
        tmp.x = hero.x; tmp.z = hero.z;
        if (sway.lastA) kick = Math.max(kick, Math.min(1, Math.hypot(hero.x - sway.lastA.x, hero.z - sway.lastA.z) / Math.max(dt, 1e-3) / 2.6) * 0.03);
        sway.lastA = sway.lastA || { x: 0, z: 0 };
        sway.lastA.x = hero.x; sway.lastA.z = hero.z;
      } else sway.lastA = null;
      const yeti = modules?.life?.yeti?.pos;
      if (onDeck(yeti)) {
        if (sway.lastY) kick = Math.max(kick, Math.min(1, Math.hypot(yeti.x - sway.lastY.x, yeti.z - sway.lastY.z) / Math.max(dt, 1e-3) / 1.4) * 0.06);
        sway.lastY = sway.lastY || { x: 0, z: 0 };
        sway.lastY.x = yeti.x; sway.lastY.z = yeti.z;
      } else sway.lastY = null;
      sway.wob = Math.max(sway.wob * Math.exp(-dt * 0.9), kick);
      sway.ph += dt * 3.1;
      pose();
    },
    stats() {
      let tris = segs.length * 10;
      return { triangles: tris, segments: segs.length, planks: planks.length - missing.size };
    },
  };
  return api;
}

/** a closed cylinder along x split into its side and two caps (a log lying across) */
function splitCyl(r, l) {
  const geo = new THREE.CylinderGeometry(r, r, l, 7, 1, false);
  const idx = geo.index.array;
  return geo.groups.map((g) => {
    const ng = new THREE.BufferGeometry();
    for (const k of ['position', 'normal', 'uv']) ng.setAttribute(k, geo.attributes[k]);
    ng.setIndex(Array.from(idx.slice(g.start, g.start + g.count)));
    return ng.toNonIndexed();
  });
}
