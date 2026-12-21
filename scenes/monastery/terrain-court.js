import * as THREE from 'three';
import { LAYER_SHADOW } from '../../engine/core.js';
import { fbm, vnoise, smoothstep, clamp } from '../../engine/noise.js';
import * as L from './layout.js';

// The courtyard's floor (look round 1, T6). It was the ground's stone layer, one flat grey slab at play zoom (the
// joints too faint). Now a floor of its own over it:
//   - flagstones: rows of slabs with one-pixel dark joints, two or three tones between slabs (the engine's
//     'flagstones' pattern, as the Crypt's floors), the stone ramp on the ground's light rules
//   - snow: a dusting in patches over the stone (the joints still show through it), deepening into banks against the
//     inside of the walls and piled in the corners (raised mounds, the ground's own snow), none in the doorways
//   - swept lanes: clear stone from the east gate to the main hall's door and to the south door

const IN = 13.55; // the wall's inner face (the wall's centreline at 14 and -17 / 7, 0.7 thick, a plinth)
const RECT = { x0: -IN, x1: IN, z0: -17 + 0.45, z1: 7 - 0.45 };
const DOORS = [
  { x: 14, z: 4, w: 3.0 }, // the east gate
  { x: -1.5, z: 7, w: 1.6 }, // the south door
  { x: -14, z: 0, w: 1.6 }, // the west gate
];
// the swept lanes (polylines), half width about 0.9 with ragged edges
const LANES = [
  [[14.2, 4.0], [9.5, 3.6], [4.0, 0.8], [1.2, -3.8], [0.0, -7.2]], // gate to the hall's door
  [[14.2, 4.0], [8.0, 4.6], [2.0, 5.6], [-1.5, 7.2]], // gate to the south door
];

const distToWall = (x, z) => Math.min(x - RECT.x0, RECT.x1 - x, z - RECT.z0, RECT.z1 - z);
const inDoor = (x, z, m = 0.4) => DOORS.some((d) => (Math.abs(d.x) > 13 ? Math.abs(x - d.x) < 2.2 && Math.abs(z - d.z) < d.w / 2 + m : Math.abs(z - d.z) < 2.2 && Math.abs(x - d.x) < d.w / 2 + m));
/** 0..1: how swept the floor is at (x, z) (1 in a lane) */
function lane(x, z) {
  let d = Infinity;
  for (const P of LANES) d = Math.min(d, L.nearestOnPolyline(P, x, z).d);
  const edge = 0.85 + (vnoise(x * 1.7, z * 1.7, 811) - 0.5) * 0.5;
  return 1 - smoothstep(edge - 0.2, edge + 0.25, d);
}
/** 0..1: snow on the floor at (x, z): patches of dusting, deeper towards the walls and in the corners */
export function courtSnow(x, z) {
  const w = distToWall(x, z);
  const corner = Math.min(x - RECT.x0, RECT.x1 - x) < 2.5 && Math.min(z - RECT.z0, RECT.z1 - z) < 2.5 ? 1 : 0;
  const dust = smoothstep(0.5, 0.66, fbm(x * 0.42 + 3, z * 0.42 - 2, 3, 813));
  const bank = 1 - smoothstep(0.7, 2.0 + corner * 1.2, w + (vnoise(x * 0.8, z * 0.8, 815) - 0.5) * 0.8);
  let s = Math.max(dust * 0.75, bank);
  s *= 1 - lane(x, z) * 0.95;
  if (inDoor(x, z, 0.6)) s *= 0.15;
  return clamp(s);
}

/** Build the floor and the banks. Returns { group, tris } */
export function buildCourt(M, { heightAt = L.height } = {}) {
  const group = new THREE.Group();
  group.name = 'terrain:court';
  const step = 0.5;
  const nx = Math.round((RECT.x1 - RECT.x0) / step) + 1, nz = Math.round((RECT.z1 - RECT.z0) / step) + 1;
  const pos = [], nrm = [], col = [], ind = [];
  const id = new Int32Array(nx * nz).fill(-1);
  // under the buildings the floor is not drawn (they stand on it)
  const covered = (x, z) => L.buildingAt(x, z, -0.25) !== null;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = RECT.x0 + i * step, z = RECT.z0 + j * step;
    id[j * nx + i] = pos.length / 3;
    pos.push(x, heightAt(x, z) + 0.025, z);
    nrm.push(0, 1, 0);
    // a touch darker along the walls' feet; the snow through ramp2
    const w = distToWall(x, z);
    col.push(0.5 - (1 - smoothstep(0.0, 0.8, w)) * 0.05 + (vnoise(x * 0.6, z * 0.6, 817) - 0.5) * 0.04, courtSnow(x, z), 0);
  }
  for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const cx = RECT.x0 + (i + 0.5) * step, cz = RECT.z0 + (j + 0.5) * step;
    if (covered(cx, cz)) continue;
    const a = id[j * nx + i], b = id[j * nx + i + 1], c = id[(j + 1) * nx + i], d = id[(j + 1) * nx + i + 1];
    ind.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(ind);
  g.computeBoundingSphere();
  const floor = new THREE.Mesh(g, M.court);
  floor.name = 'terrain:courtFloor';
  floor.layers.enable(LAYER_SHADOW);
  group.add(floor);
  let tris = ind.length / 3;

  // ---- banks: raised mounds along the inside of each wall, deeper in the corners, gaps at the doorways ----
  {
    const bp = [], bc = [];
    const PROF = [[0.0, 1.0], [0.25, 0.92], [0.55, 0.7], [0.9, 0.38], [1.25, 0.12], [1.55, -0.04]];
    // each wall: start, end, inward normal
    const walls = [
      [[RECT.x0, RECT.z0], [RECT.x1, RECT.z0], [0, 1]],
      [[RECT.x1, RECT.z1], [RECT.x0, RECT.z1], [0, -1]],
      [[RECT.x0, RECT.z1], [RECT.x0, RECT.z0], [1, 0]],
      [[RECT.x1, RECT.z0], [RECT.x1, RECT.z1], [-1, 0]],
    ];
    for (const [[ax, az], [bx, bz], [ox, oz]] of walls) {
      const len = Math.hypot(bx - ax, bz - az);
      const ux = (bx - ax) / len, uz = (bz - az) / len;
      let prev = null;
      for (let s = 0; s <= len + 1e-6; s += 0.4) {
        const x = ax + ux * s, z = az + uz * s;
        // height: deeper in the corners and on the windward (north and west) walls; none in a doorway or under the
        // bell tower, tapering at a gap's ends
        const cornerK = 1 - smoothstep(0.5, 3.5, Math.min(s, len - s));
        const windward = oz > 0.5 || ox > 0.5 ? 1.15 : 0.8;
        let H = (0.2 + 0.18 * vnoise(s * 0.45 + ax, az, 819) + cornerK * 0.22) * windward;
        let gap = 1;
        for (let k = -2; k <= 2; k++) {
          const tx = x + ux * k * 0.5, tz = z + uz * k * 0.5;
          if (inDoor(tx + ox * 0.6, tz + oz * 0.6, 0.5) || L.buildingAt(tx + ox * 0.5, tz + oz * 0.5, 0.2) === 'bellTower') gap = Math.min(gap, Math.abs(k) / 2.5);
        }
        H *= gap;
        const depth = 0.75 + 0.7 * vnoise(s * 0.3 + 5, ax + az, 821) + cornerK * 0.9;
        const sec = PROF.map(([d, h]) => {
          const px = x + ox * d * depth, pz = z + oz * d * depth;
          return [px, heightAt(px, pz) + 0.02 + Math.max(-0.04, h * H), pz];
        });
        if (prev && (H > 0.02 || prev.H > 0.02)) {
          for (let k = 0; k < PROF.length - 1; k++) {
            const a = prev.sec[k], b = sec[k], c = prev.sec[k + 1], d = sec[k + 1];
            bp.push(...a, ...b, ...c, ...c, ...b, ...d);
            const la = k === 0 ? 0.47 : 0.5;
            bc.push(la, 0, 0, la, 0, 0, 0.5, 0, 0, 0.5, 0, 0, la, 0, 0, 0.5, 0, 0);
          }
        }
        prev = { sec, H };
      }
    }
    if (bp.length) {
      const bg = new THREE.BufferGeometry();
      bg.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3));
      bg.setAttribute('color', new THREE.Float32BufferAttribute(bc, 3));
      // face up
      const p = bg.attributes.position.array;
      for (let t = 0; t < p.length; t += 9) {
        const e1x = p[t + 3] - p[t], e1z = p[t + 5] - p[t + 2], e2x = p[t + 6] - p[t], e2z = p[t + 8] - p[t + 2];
        if (e1z * e2x - e1x * e2z < 0) {
          const c = bg.attributes.color.array;
          for (let q = 0; q < 3; q++) {
            let tmp = p[t + 3 + q]; p[t + 3 + q] = p[t + 6 + q]; p[t + 6 + q] = tmp;
            tmp = c[t + 3 + q]; c[t + 3 + q] = c[t + 6 + q]; c[t + 6 + q] = tmp;
          }
        }
      }
      bg.computeVertexNormals();
      bg.computeBoundingSphere();
      const banks = new THREE.Mesh(bg, M.drift);
      banks.name = 'terrain:courtBanks';
      group.add(banks);
      tris += bp.length / 9;
    }
  }
  return { group, tris };
}
