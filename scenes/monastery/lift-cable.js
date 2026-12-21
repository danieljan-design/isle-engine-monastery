import * as THREE from 'three';
import { LAYER_SHADOW } from '../../engine/core.js';
import { ST, CABIN_J } from './lift-kit.js';

// The hauling rope: one closed loop, two lines 3.6 m apart (the cabin rides the east one, the side the default
// camera sees; the west one is the return), each following the plan's L.LIFT.cableAt(t) (sagging between its
// supports, level from each station's sheave back to its bull-wheel) and wrapping the back half of both wheels.
// One change from the plan: at the upper station the rope stays level out to a slim sheave tower at the summit's
// edge (ST.trestleZ), so the cabin clears the plateau's lip; that span then sags down to the second pylon, up to
// about 1.2 m above L.LIFT.cableAt near the summit. One mesh, a square section that is never thinner than
// about 1.5 art pixels (it thickens as the camera zooms out, see setRadius). Also the cabin's path along the west
// line with an arc-length table, and sample points for birds. Notes: docs/monastery/lift.md.

const UP = new THREE.Vector3(0, 1, 0);

export function makeCable(L, M) {
  const LIFT = L.LIFT;
  const A = LIFT.lower.wheel, B = LIFT.upper.wheel;
  const Lh = Math.hypot(B[0] - A[0], B[2] - A[2]); // the line's length in plan
  const dir = [(B[0] - A[0]) / Lh, (B[2] - A[2]) / Lh]; // in plan, lower to upper
  const ry = LIFT.lower.ry;
  const west = [Math.cos(ry), -Math.sin(ry)]; // the lower station's local +x: the cabin's side
  const off = ST.line;
  const tmp = [0, 0, 0];

  // the rope's height along the line: the plan's spans, with the last support moved out to the summit's trestle
  const tf = 1 - ST.trestleZ / Lh;
  const sup = [...LIFT.cable.supports.slice(0, -1), { t: tf, y: B[1] }];
  function ropeY(t) {
    if (t <= 0) return A[1];
    if (t >= tf) return B[1];
    let k = 0;
    while (k < sup.length - 2 && t > sup[k + 1].t) k++;
    const s0 = sup[k], s1 = sup[k + 1];
    const u = (t - s0.t) / (s1.t - s0.t);
    const span = (s1.t - s0.t) * Lh;
    return s0.y + (s1.y - s0.y) * u - LIFT.sagK * span * 4 * u * (1 - u);
  }
  /** a point on line j (+1 the west line, -1 the east line the cabin rides) at plan parameter t: fills out [x, y, z] */
  function lineAt(t, j, out = [0, 0, 0]) {
    LIFT.cableAt(t, out);
    out[1] = ropeY(t);
    out[0] += j * off * west[0];
    out[2] += j * off * west[1];
    return out;
  }
  const tw = -ST.wheel.z / Lh; // the wheels' centres lie this far past t 0 and t 1
  const supports = [...sup.map((q) => q.t), 1]; // 0, the pylons, the trestle, 1

  // ---- the loop's points
  const ts = [-tw];
  const addSpan = (a, b, n) => {
    for (let k = 1; k <= n; k++) ts.push(a + ((b - a) * k) / n);
  };
  addSpan(-tw, 0, 2);
  for (let k = 0; k < supports.length - 1; k++) addSpan(supports[k], supports[k + 1], k === 0 ? 26 : k === supports.length - 2 ? 2 : 22);
  addSpan(1, 1 + tw, 2);
  const loop = [];
  for (const t of ts) loop.push(lineAt(t, 1, [0, 0, 0]));
  const arc = (cx, cz, y, sgn, from, to, n) => {
    for (let k = 1; k < n; k++) {
      const a = from + ((to - from) * k) / n;
      const c = Math.cos(a), s = Math.sin(a);
      loop.push([cx + off * (c * west[0] + sgn * s * dir[0]), y, cz + off * (c * west[1] + sgn * s * dir[1])]);
    }
  };
  // round the upper wheel's far side (west to east), down the east line, round the lower wheel's far side
  const cu = [B[0] + dir[0] * -ST.wheel.z, B[2] + dir[1] * -ST.wheel.z];
  const cl = [A[0] - dir[0] * -ST.wheel.z, A[2] - dir[1] * -ST.wheel.z];
  arc(cu[0], cu[1], B[1], 1, 0, Math.PI, 14);
  for (let i = ts.length - 1; i >= 0; i--) loop.push(lineAt(ts[i], -1, [0, 0, 0]));
  arc(cl[0], cl[1], A[1], -1, Math.PI, 0, 14);

  const rope = ropeMesh(loop, M.cable);

  // ---- the cabin's path: the west line from the lower dock to the upper dock, by arc length
  const t0 = ST.dockZ / Lh, t1 = 1 - ST.dockZ / Lh;
  const N = 1200;
  const T = new Float64Array(N + 1), S = new Float64Array(N + 1);
  let px = 0, py = 0, pz = 0;
  for (let i = 0; i <= N; i++) {
    const t = t0 + ((t1 - t0) * i) / N;
    lineAt(t, CABIN_J, tmp);
    T[i] = t;
    S[i] = i === 0 ? 0 : S[i - 1] + Math.hypot(tmp[0] - px, tmp[1] - py, tmp[2] - pz);
    px = tmp[0];
    py = tmp[1];
    pz = tmp[2];
  }
  const length = S[N];
  const tAt = (s) => {
    if (s <= 0) return T[0];
    if (s >= length) return T[N];
    let lo = 0, hi = N;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (S[m] <= s) lo = m;
      else hi = m;
    }
    return T[lo] + ((T[hi] - T[lo]) * (s - S[lo])) / (S[hi] - S[lo]);
  };
  const path = {
    length,
    tAt,
    /** the grip's point at s metres from the lower dock: fills out [x, y, z] */
    at: (s, out = [0, 0, 0]) => lineAt(tAt(s), CABIN_J, out),
    /** s (metres from the lower dock) of the plan parameter t */
    sAt(t) {
      let lo = 0, hi = N;
      if (t <= T[0]) return 0;
      if (t >= T[N]) return length;
      while (hi - lo > 1) {
        const m = (lo + hi) >> 1;
        if (T[m] <= t) lo = m;
        else hi = m;
      }
      return S[lo] + ((S[hi] - S[lo]) * (t - T[lo])) / (T[hi] - T[lo]);
    },
  };

  // ---- points along both lines for birds to land on (not inside the stations, not on the sheaves)
  const lines = [[], []];
  const points = [];
  const step = 1.5 / Lh;
  for (let t = 0.05; t <= 0.95 + 1e-9; t += step) {
    const nearSheave = supports.some((u) => Math.abs(u - t) * Lh < 1.2) || t > tf - 1.2 / Lh;
    for (const [k, j] of [[0, 1], [1, -1]]) {
      lineAt(t, j, tmp);
      const p = { x: tmp[0], y: tmp[1] + 0.06, z: tmp[2], line: j > 0 ? 'west' : 'east', t };
      lines[k].push(p);
      if (!nearSheave) points.push(p);
    }
  }

  return {
    trestle: { t: tf, y: B[1] },
    ropeY,
    mesh: rope.mesh,
    setRadius: rope.setRadius,
    lineAt,
    path,
    Lh,
    dir,
    west,
    lines,
    points,
    wheels: [{ x: cl[0], y: A[1], z: cl[1] }, { x: cu[0], y: B[1], z: cu[1] }],
  };
}

/** a closed rope through pts ([[x, y, z], ...]): square-section boxes, positions = centre + corner offset x radius */
function ropeMesh(pts, mat) {
  const n = pts.length;
  const per = 24; // four sides, two triangles each
  const centre = new Float32Array(n * per * 3);
  const offs = new Float32Array(n * per * 3);
  const normal = new Float32Array(n * per * 3);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3();
  const n1 = new THREE.Vector3(), n2 = new THREE.Vector3(), fnm = new THREE.Vector3();
  const c = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), cr = new THREE.Vector3();
  let v = 0;
  const put = (P, O, N) => {
    centre[v * 3] = P.x; centre[v * 3 + 1] = P.y; centre[v * 3 + 2] = P.z;
    offs[v * 3] = O.x; offs[v * 3 + 1] = O.y; offs[v * 3 + 2] = O.z;
    normal[v * 3] = N.x; normal[v * 3 + 1] = N.y; normal[v * 3 + 2] = N.z;
    v++;
  };
  for (let i = 0; i < n; i++) {
    a.fromArray(pts[i]);
    b.fromArray(pts[(i + 1) % n]);
    d.subVectors(b, a);
    const len = d.length();
    d.divideScalar(len || 1);
    n1.crossVectors(d, UP);
    if (n1.lengthSq() < 1e-6) n1.set(1, 0, 0);
    n1.normalize();
    n2.crossVectors(n1, d).normalize();
    if (n2.y < 0) n2.negate();
    // stretch each piece a little past its ends so the joints close
    const ext = 0.04;
    a.addScaledVector(d, -ext);
    b.addScaledVector(d, ext);
    c[0].copy(n1).add(n2);
    c[1].copy(n1).negate().add(n2);
    c[2].copy(n1).negate().sub(n2);
    c[3].copy(n1).sub(n2);
    for (let k = 0; k < 4; k++) {
      const ck = c[k], ck1 = c[(k + 1) % 4];
      fnm.addVectors(ck, ck1).normalize();
      // winding: outward from the face
      e1.copy(ck1).sub(ck);
      e2.copy(d);
      cr.crossVectors(e1, e2);
      const flip = cr.dot(fnm) < 0;
      const quad = flip ? [[a, ck], [b, ck1], [a, ck1], [a, ck], [b, ck], [b, ck1]] : [[a, ck], [a, ck1], [b, ck1], [a, ck], [b, ck1], [b, ck]];
      for (const [P, O] of quad) put(P, O, fnm);
    }
  }
  const g = new THREE.BufferGeometry();
  const pos = new Float32Array(n * per * 3);
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * per * 2), 2));
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = 'lift-cable';
  mesh.layers.enable(LAYER_SHADOW);
  let rNow = -1;
  function setRadius(r) {
    if (Math.abs(r - rNow) < 1e-4) return;
    rNow = r;
    for (let i = 0; i < pos.length; i++) pos[i] = centre[i] + offs[i] * r;
    g.attributes.position.needsUpdate = true;
    g.computeBoundingSphere();
  }
  setRadius(0.06);
  return { mesh, setRadius };
}
