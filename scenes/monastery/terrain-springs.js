import * as THREE from 'three';
import { LAYER_SHADOW } from '../../engine/core.js';
import { makeVaryingMaterial } from '../../engine/material.js';
import { ramp } from '../../engine/palette.js';
import { smoothstep, clamp, vnoise, lerp } from '../../engine/noise.js';
import * as L from './layout.js';
import './water-ramps.js'; // the sinter ramps (the water module's, read only), so the banks match the pools' lips

// The hot springs' banks (look round 2): between two stepped pools the plan's ground falls steeply from the upper
// pool's lip to the lower pool's water, and the ground's splat painted that fall granite, which from az 315 read as a
// brown wedge between the pools. A thin drape now lies over that steep ground in the pools' own sinter (cream
// travertine, stained down the fall line in streaks, a warm ochre mat where the lower pool laps it, snow dusted on its
// outer edge), its rim tucked under the snow so its outline is the ground's own. The water module's lips sit over its
// top edge. By night it takes the lips' night ramps (as water.js swaps them).
//
//   const s = buildSinter({ heightAt })   heightAt: the drawn ground's height
//   s.mesh, s.tris, s.update(hour)

const STEP = 0.2;

export function buildSinter({ heightAt = L.height } = {}) {
  const P = L.POOLS;
  const pos = [], col = [], spl = [], idx = [];
  for (let i = 0; i + 1 < P.length; i++) {
    const A = P[i], B = P[i + 1]; // A the upper pool, B the lower
    const ax = B.x - A.x, az = B.z - A.z, al = Math.hypot(ax, az);
    const fx = ax / al, fz = az / al; // the fall line, A to B
    /** the drape's weight at (x, z): near both rims, on steep ground, never under either pool's water */
    const wAt = (x, z, h) => {
      const dA = Math.hypot(x - A.x, z - A.z) / A.r, dB = Math.hypot(x - B.x, z - B.z) / B.r;
      const gap = smoothstep(1.8, 1.4, dA) * smoothstep(1.8, 1.4, dB);
      if (gap <= 0) return 0;
      const steep = smoothstep(22, 34, L.slopeAt(x, z));
      // (inside A's rim the ground is A's bed, under its water; the fall down to B ends at B's water)
      const dryA = 1 - (1 - smoothstep(0.97, 1.03, dA)) * (1 - smoothstep(A.y - 0.02, A.y + 0.06, h));
      const above = smoothstep(B.y - 0.06, B.y + 0.03, h);
      return gap * steep * dryA * above;
    };
    // a grid over the two pools' facing halves
    const cx = (A.x + B.x) / 2, cz = (A.z + B.z) / 2;
    const R = Math.max(A.r, B.r) * 1.15;
    const n = Math.ceil((2 * R) / STEP);
    const x0 = cx - R, z0 = cz - R;
    const id = new Int32Array((n + 1) * (n + 1)).fill(-1);
    const W = new Float32Array((n + 1) * (n + 1));
    for (let j = 0; j <= n; j++) {
      for (let k = 0; k <= n; k++) {
        const x = x0 + k * STEP, z = z0 + j * STEP;
        const h = heightAt(x, z);
        W[j * (n + 1) + k] = wAt(x, z, h);
      }
    }
    const vert = (j, k) => {
      const q = j * (n + 1) + k;
      if (id[q] >= 0) return id[q];
      const x = x0 + k * STEP, z = z0 + j * STEP;
      const h = heightAt(x, z);
      const w = W[q];
      // lying on the ground where it is, tucked under the snow at its rim
      const y = h + (w > 0.5 ? 0.018 : lerp(-0.07, 0.018, w / 0.5));
      // stain in streaks down the fall line, the ochre mat at the lower water, a dusting of snow at the rim
      const across = (x - A.x) * -fz + (z - A.z) * fx, along = (x - A.x) * fx + (z - A.z) * fz;
      const streak = smoothstep(0.56, 0.72, vnoise(across * 3.2 + i * 7, along * 0.6, 931)) * (0.5 + 0.5 * vnoise(across * 9, along * 2 + 3, 933));
      const ochre = 1 - smoothstep(0.04, 0.22, h - B.y);
      const snow = clamp(1 - smoothstep(0.35, 0.75, w) + smoothstep(0.62, 0.8, vnoise(x * 2.1 + 5, z * 2.1, 935)) * 0.5);
      let c = snow * 0.8, s = 1, st = streak * 0.85 * (1 - snow * 0.6), oc = ochre * 0.9;
      const sum = c + s + st + oc;
      pos.push(x, y, z);
      col.push(0.5 - 0.05 * ochre + (vnoise(x * 3 + 1, z * 3, 937) - 0.5) * 0.06, 0, 0);
      spl.push(c / sum, s / sum, st / sum, oc / sum);
      id[q] = pos.length / 3 - 1;
      return id[q];
    };
    for (let j = 0; j < n; j++) {
      for (let k = 0; k < n; k++) {
        const a = j * (n + 1) + k, b = a + 1, c = a + n + 1, d = c + 1;
        if (Math.max(W[a], W[b], W[c], W[d]) < 0.5) continue;
        const va = vert(j, k), vb = vert(j, k + 1), vc = vert(j + 1, k), vd = vert(j + 1, k + 1);
        idx.push(va, vc, vb, vb, vc, vd);
      }
    }
  }
  if (!idx.length) return { mesh: null, tris: 0, update() {} };
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aSplat', new THREE.Float32BufferAttribute(spl, 4));
  g.setIndex(idx);
  g.computeVertexNormals();
  // (wound to face up)
  {
    const nn = g.attributes.normal;
    let up = 0;
    for (let v = 0; v < nn.count; v++) up += nn.getY(v);
    if (up < 0) {
      for (let t = 0; t < idx.length; t += 3) { const q = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = q; }
      g.setIndex(idx);
      g.computeVertexNormals();
    }
  }
  g.computeBoundingSphere();
  // the water lips' own material settings (water-pools.js buildLips), so the two read as one stone
  const mat = makeVaryingMaterial({
    splat: ['mwater.crust', 'mwater.sinter', 'mwater.stain', 'mwater.ochre'],
    splatDither: 0.25,
    splatRag: 0.6,
    splatRagScale: 11,
    grain: 0.4,
    mottle: 0.55,
    mottleScale: 2.6,
    ditherW: 0.5,
    ditherNoise: 0.5,
    speckle: 0.5,
    outline: 0.3,
    sunK: 0.55,
    skyK: 0.3,
    lift: 0.04,
    lampK: 1.0,
    snow: 0,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = 'terrain:sinter';
  mesh.layers.enable(LAYER_SHADOW);
  const R = mat.uniforms?.uSplatRamps?.value;
  const DAY = R ? [R.y, R.w] : null;
  const NIGHT = [ramp('mwater.sinterN'), ramp('mwater.ochreN')];
  let lastN = null;
  return {
    mesh,
    tris: idx.length / 3,
    /** the lips' night ramps after dusk (as water.js swaps its own) */
    update(hour) {
      if (!DAY) return;
      const night = clamp(1 - smoothstep(4.9, 6.4, hour) + smoothstep(19.0, 20.5, hour)) > 0.55;
      if (night === lastN) return;
      lastN = night;
      const r = night ? NIGHT : DAY;
      R.y = r[0];
      R.w = r[1];
    },
  };
}
