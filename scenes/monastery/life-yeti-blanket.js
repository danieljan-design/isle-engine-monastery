import * as THREE from 'three';
import { defineRamp } from '../../engine/palette.js';
import { makeVaryingMaterial } from '../../engine/material.js';
import { RAMP, clamp, lerp, smooth, inView } from './life-kit.js';

// The yeti's old blanket (look round 3, enrichment 3): a faded rust wool blanket with two oat stripes, bunched in his
// nest by his left hip. Ring the Hollow's bell while he sleeps (or hold the lamp up over him) and he grumbles and
// drags it over his head; it stays there a minute or so, then slips back off into the nest. life-yeti.js drives it:
// `goal` 1 over his head, 0 in the nest; `pull` (0..1) is how far the pull has got (his arms lead it).
//
// One small sheet (a 12 x 9 grid): in the nest it is a fixed heap in the world; over his head it rides his head's
// bone (its bind-space hood shape under the head's skin matrix, nothing moved per vertex); only while it travels
// between the two are its points blended (in the world, with an arc up) and its normals redone. One draw call while
// the nest or the yeti is in view.

// (look round 4, R4-L3: a finer grid, so each oat stripe is two rows of wool and the hem can roll)
const NU = 16, NV = 17;

let rampsDone = false;
function ramps() {
  if (rampsDone) return;
  rampsDone = true;
  defineRamp(RAMP('blanket'), ['#2a1416', '#41201f', '#5a2d29', '#743c33', '#8c4f40', '#a26452', '#b67a66']);
  defineRamp(RAMP('blanketStripe'), ['#3a332b', '#57493a', '#78664f', '#978468', '#b3a183', '#c9b99a']);
}

// the hood's middle line seen from the side (bind z, y): from the brow over the crown (his head's fur reaches y 3.0)
// down his back to the shoulders
const STRIPE_ROWS = new Set([1, 2, 4, 5, 11, 12, 14, 15]); // two oat stripes near each end (rows of NV), a wide plain middle
const PROFILE = [[0.63, 2.47], [0.48, 2.92], [0.08, 3.1], [-0.46, 2.84], [-0.86, 2.06]];
function profileAt(v) {
  const f = v * (PROFILE.length - 1);
  const i = Math.min(PROFILE.length - 2, Math.floor(f)), t = f - i;
  const p0 = PROFILE[Math.max(0, i - 1)], p1 = PROFILE[i], p2 = PROFILE[i + 1], p3 = PROFILE[Math.min(PROFILE.length - 1, i + 2)];
  const cr = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
  return [cr(p0[0], p1[0], p2[0], p3[0]), cr(p0[1], p1[1], p2[1], p3[1])];
}
/** the hood over his head and shoulders, in his bind space (feet at y 0, facing +z, his left on +x) */
function hoodPoint(u, v, out) {
  const th = (u - 0.5) * 2 * 2.05; // round from his left over the crown to his right
  const s = Math.sin(th), c = Math.cos(th);
  const [pz, py] = profileAt(v);
  // wider and hanging lower towards the back (it drapes his shoulders); its front edge leaves his face under the brow
  const rx = 0.7 + 0.3 * v, dy = 0.52 + 0.3 * v;
  out.x = s * rx;
  out.y = py - (1 - c) * dy;
  out.z = pz - (1 - c) * 0.16;
  // folds and lumps of old wool
  const fold = 0.03 * Math.sin(u * 13 + v * 3) + 0.02 * Math.sin(v * 9 + u * 4);
  out.x += s * fold;
  out.y += c * fold;
  // look round 4 (R4-L3): the front edge over his brow turned back on itself in a lumpy roll, so it reads as a
  // blanket's edge pulled up, not a cowl's clean rim
  const e = Math.max(0, 1 - v / 0.14);
  if (e > 0) {
    const lump = e * e * (0.07 + 0.035 * Math.sin(u * 23 + 1.3) + 0.02 * Math.sin(u * 41));
    out.x += s * lump;
    out.y += c * lump + 0.025 * e;
    out.z += 0.06 * e * e;
  }
  return out;
}

export function makeBlanket(K, R, B, P0) {
  ramps();
  const { world, rig } = K;
  const mat = makeVaryingMaterial({ ramp: RAMP('blanket'), ramp2: RAMP('blanketStripe'), grain: 0.5, mottle: 0.3, mottleScale: 4, wrap: 0.2, sunK: 0.52, skyK: 0.22, outline: 0.72, snow: 0, wet: 0, shadowRecv: 0.6, speckle: 0.4, lift: 0.07 });
  const n = NU * NV;
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const idx = [];
  for (let j = 0; j < NV - 1; j++) for (let i = 0; i < NU - 1; i++) {
    const a = j * NU + i, b = a + 1, c = a + NU, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  g.setIndex(idx);
  // two oat stripes near each end (look round 4: two rows each, and no lengthways one, which drew a seam down the
  // hood like a cowl's); every square of wool its own light, the rolled hem over his brow a little lighter
  for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) {
    const stripe = STRIPE_ROWS.has(j) ? 1 : 0;
    col.set([0.05 * Math.sin(i * 7.1 + j * 3.7) - 0.03 * (i % 2) + (j === 0 ? 0.05 : 0), stripe, 0], (j * NU + i) * 3);
  }
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = 'yeti:blanket';
  mesh.matrixAutoUpdate = false;
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  K.scene.add(mesh);

  // the heap in the nest, by his left hip (world), and the hood (bind)
  const heap = new Float32Array(n * 3), hood = new Float32Array(n * 3);
  const ry = P0.ry ?? 0.8;
  const cr = Math.cos(ry), sr = Math.sin(ry);
  const fwdX = sr, fwdZ = cr; // the way he faces asleep
  const nest = K.modules.props?.anchors?.nest;
  // (on top of the nest's hay rim)
  const baseY = (x, z) => world.standHeight(x, z) + 0.24;
  const hx = 0.88, hz = 0.42; // his frame: by his left hip (+x), forward of it, on the hay towards the cave's mouth
  const cx = P0.nest.x + hx * cr + hz * sr, cz = P0.nest.z - hx * sr + hz * cr;
  const _v = new THREE.Vector3();
  for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) {
    const u = i / (NU - 1), v = j / (NV - 1);
    const o = (j * NU + i) * 3;
    // folded once over itself: a lumpy pad about 0.8 x 0.55 m
    const lx = (u - 0.5) * 0.82, lz = (v - 0.5) * 0.56;
    const x = cx + lx * cr + lz * sr, z = cz - lx * sr + lz * cr;
    const hump = 0.13 * Math.pow(Math.sin(Math.PI * u), 0.8) * Math.pow(Math.sin(Math.PI * v), 0.7);
    heap[o] = x;
    heap[o + 1] = baseY(cx, cz) + 0.03 + hump + 0.035 * Math.sin(u * 9 + v * 5) * Math.sin(Math.PI * u);
    heap[o + 2] = z;
    hoodPoint(u, v, _v);
    hood[o] = _v.x;
    hood[o + 1] = _v.y;
    hood[o + 2] = _v.z;
  }
  // the winding: both shapes' top faces outward (up on the heap, away from his head on the hood)
  const nrm = (arr) => {
    const c = ((NV >> 1) * NU + (NU >> 1)) * 3;
    const du = [arr[c + 3] - arr[c - 3], arr[c + 4] - arr[c - 2], arr[c + 5] - arr[c - 1]];
    const dv = [arr[c + NU * 3] - arr[c - NU * 3], arr[c + NU * 3 + 1] - arr[c - NU * 3 + 1], arr[c + NU * 3 + 2] - arr[c - NU * 3 + 2]];
    // (index order a, c, b: the face normal is dv x du)
    return dv[2] * du[0] - dv[0] * du[2] !== 0 ? dv[2] * du[0] - dv[0] * du[2] : 0; // its y
  };
  if (nrm(hood) < 0) {
    const ix = g.index.array;
    for (let i = 0; i < ix.length; i += 3) {
      const t = ix[i + 1];
      ix[i + 1] = ix[i + 2];
      ix[i + 2] = t;
    }
  }
  if (nrm(heap) * nrm(hood) < 0) {
    // mirror the heap across so it winds the same way as the hood
    for (let j = 0; j < NV; j++) for (let i = 0; i < NU >> 1; i++) {
      const a = (j * NU + i) * 3, b = (j * NU + NU - 1 - i) * 3;
      for (let k = 0; k < 3; k++) {
        const t = heap[a + k];
        heap[a + k] = heap[b + k];
        heap[b + k] = t;
      }
    }
  }

  const st = { k: 0, goal: 0, mode: '', pull: 0 };
  const headM = new THREE.Matrix4(), boneM = new THREE.Matrix4(), _p = new THREE.Vector3();
  function setMode(m) {
    if (st.mode === m) return;
    st.mode = m;
    if (m === 'heap') {
      pos.set(heap);
      mesh.matrix.identity();
    } else if (m === 'hood') pos.set(hood);
    g.attributes.position.needsUpdate = true;
    g.computeVertexNormals();
    g.computeBoundingSphere();
  }
  setMode('heap');
  mesh.updateMatrixWorld(true);

  /** the head bone's world matrix after the yeti's last pose */
  function head(out) {
    boneM.fromArray(R.K, B.head * 16);
    return out.multiplyMatrices(R.group.matrixWorld, boneM);
  }

  return {
    mesh,
    st,
    /** each drawn frame, after the yeti is posed: yetiVis (his group is drawn) */
    draw(yetiVis) {
      const k = st.k;
      const nestVis = inView(rig, P0.nest.x, P0.nest.z, 4);
      if (k <= 0.001) {
        setMode('heap');
        mesh.visible = nestVis;
        return;
      }
      if (!yetiVis) {
        mesh.visible = false;
        return;
      }
      mesh.visible = true;
      head(headM);
      if (k >= 0.999) {
        setMode('hood');
        mesh.matrix.copy(headM);
        mesh.matrixWorldNeedsUpdate = true;
        mesh.updateMatrixWorld(true);
        return;
      }
      // on its way: from the heap to the hood (in the world now) along a curve that swings out in front of him and up
      // (never through his body)
      st.mode = 'move';
      const e = smooth(k);
      const a = (1 - e) * (1 - e), b = 2 * e * (1 - e), d = e * e;
      for (let i = 0; i < n * 3; i += 3) {
        _p.set(hood[i], hood[i + 1], hood[i + 2]).applyMatrix4(headM);
        const cx = (heap[i] + _p.x) * 0.5 + fwdX * 0.85, cy = Math.max(heap[i + 1], _p.y) + 0.25, cz = (heap[i + 2] + _p.z) * 0.5 + fwdZ * 0.85;
        pos[i] = a * heap[i] + b * cx + d * _p.x;
        pos[i + 1] = a * heap[i + 1] + b * cy + d * _p.y;
        pos[i + 2] = a * heap[i + 2] + b * cz + d * _p.z;
      }
      g.attributes.position.needsUpdate = true;
      g.computeVertexNormals();
      mesh.matrix.identity();
      mesh.matrixWorldNeedsUpdate = true;
      mesh.updateMatrixWorld(true);
    },
  };
}
