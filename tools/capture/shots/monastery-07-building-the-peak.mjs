// Snow Monastery promo 7, building the peak (docs/monastery/PROMO-SHOTS.md, row 7).
// A time-lapse of the world being built, 20 s: empty sky over the cloud sea, the bare rock comes up out of the
// clouds, snow settles over it, the springs and the ice, the stairs and paths cut in from the Landing, the rope
// bridge, the monastery's buildings one by one from the ground up, the lift (stations, pylons, the cable strung
// across, the cabin), posts and flag lines, flags and lanterns, pines, creatures, and the mountaineer walks in from
// the lift station. The view turns a quarter turn round the peak (az 315 to 45, the scene's hero view) while the day
// runs from morning to dusk; it ends at rest on the finished, lit monastery at night.
//
// How it is driven. The scene has no build-up feature, so the whole build lives in this file (no scene file is
// touched): start.call hides the finished scene piece by piece and hands back `api.state.B`, whose apply(t) reveals
// it again on the clip's clock. It runs after every simulation step (app.onFrame is wrapped), so it also gets the
// last word over what the modules move each step. Four ways of hiding, each restored exactly when its stage ends:
//   gate    an object's render layers go to 0 (not drawn, no shadow) until its time; the module's own `visible`
//           logic is never touched. Small things with a place of their own (bells, the cabin, wheels) pop up with a
//           few frames of overshoot.
//   parts   a merged mesh (a whole building is a dozen meshes by material) is cut into its connected pieces, the
//           pieces sorted by arrival time into a temporary index, and the draw range grows: walls before roofs,
//           one building after another. The mesh's own index and draw range go back when the last piece is in.
//   inst    an instanced mesh's instances arrive one by one, scaled up from their own base with a little overshoot
//           (pines, flags, lanterns, treads, drifts, icicles). Works with meshes whose module rewrites the matrices
//           every step (flags, the bridge's ropes) and with static ones alike.
//   morph   the ground's eight splat layers are repainted per vertex: all granite and scree (the bare rock), then
//           the snow layers in a dithered, patchy settle from the summit down, then the packed paths and the stone
//           from the Landing outwards. The engine's own snow cover (env.snowCover: the firn on the rim, the crags'
//           caps) runs up from 0 over the same seconds and is then handed back the way the scene starts a winter.
//           The saved arrays are copied back after.
// The rock itself rises as one piece (the terrain groups' y) from under the cloud sea and settles; it is not drawn
// before it starts (the sea has gaps). Anything a module adds to the scene later is sorted into the same stages.
// The ground's contact pools (shadows under buildings, props, trees, creatures) are caught where they are written:
// this page's GroundPools gets its own _write until the build is over, so no hidden thing leaves a pool. The
// mountaineer is played for real: controls.approach() from point to point along the Landing's path to the gate stair.
// If a scene module did not load (the dev server sometimes drops a file under load) the shot stops with a message.
// Scene objects are sorted by their names (terrain:, water:, flora:, buildings:, lift, mprops:, life:, mountaineer);
// one with a name this file does not know is left as it is and listed in the console ("[07] not staged").
// Checked: a still of the clip at 19.6 s and one of the plain scene at the same hour and view (M07_PLAIN=1, below)
// are the same picture, pixel for pixel.
//   node tools/capture.mjs monastery-07-building-the-peak            final -> exports/x/monastery/07-building-the-peak.mp4
//   node tools/capture.mjs monastery-07-building-the-peak --still    its poster -> exports/x/monastery/07-building-the-peak.png
//   node tools/capture.mjs monastery-07-building-the-peak --draft    a 6 Mbps test -> exports/review/monastery-promo/drafts/
import { monastery } from '../monastery.mjs';

// the check render: M07_PLAIN=1 renders the same clip (camera, hours, the walk) with the build switched off, so a
// still of the finished scene can be laid over the clip's last frames (they must be the same picture)
const PLAIN = process.env.M07_PLAIN ? { m07: 'plain' } : {};

export default monastery({
  name: '07-building-the-peak',
  duration: 20,
  poster: 19.6, // the finished, lit monastery at night, the view at rest
  warmup: 2,
  url: { save: '0', ...PLAIN },
  start: {
    hour: 7.6,
    weather: 'clear',
    mode: 'mountaineer', // he is played (the capture holds the camera, not the follow camera)
    call: (api) => {
      const B = (api.state.B = { t: -1, log: [] });
      const app = api.app, scene = app.scene, L = api.layout, env = api.env;
      const M = window.__monastery, hero = M.hero();
      for (const k of ['terrain', 'water', 'flora', 'buildings', 'lift', 'props', 'life', 'sky', 'characters'])
        if (!api.mod[k]) throw new Error(`monastery module "${k}" did not load (the dev server dropped a file): render again`);
      M.controls.camHold = true;
      api.mod.sky.seaSkip = false; // the sea is drawn everywhere: the peak is not there to cover it at first

      // ---- the mountaineer: waits out of sight at the lift station's door, then walks the Landing's path to the stair ----
      M.teleport(36.3, 22.0, -110);
      B.walk = () => {
        const pts = [[33.2, 23.6], [31.0, 21.6], [28.0, 19.4], [21.0, 13.4], [19.6, 11.6], [26.6, 4.6]];
        let i = 0;
        const go = () => {
          if (i >= pts.length) return;
          const p = pts[i++];
          M.controls.approach(p[0], p[1], 0.35, go, 40);
        };
        go();
      };

      // the check render (M07_PLAIN=1): everything above and the walk, no build
      if (new URLSearchParams(location.search).get('m07') === 'plain') {
        B.apply = () => {};
        return;
      }

      // ---- the clock: when each stage starts (seconds of the clip) ----
      const T = (B.T = {
        rock: 0.5, rockDur: 1.9, // the bare rock comes up out of the cloud sea
        snow: 2.5, snowDur: 1.7, // snow settles
        water: 4.15, // the springs fill and steam
        paths: 4.5, pathsDur: 1.2, // packed paths, stone, treads, from the Landing outwards
        bridge: 5.55, // the rope bridge strings across
        wall: 6.0, mainHall: 6.5, dormitory: 7.1, kitchen: 7.6, bellTower: 8.1, bathhouse: 8.6, hermitHut: 9.0, pavilion: 9.4,
        liftLower: 10.0, liftUpper: 10.4, pylon: 10.8, cable: 11.2, cabin: 11.95,
        props: 12.0, propsDur: 1.0, // posts, cairns, lines, then flags and lanterns 0.35 s behind
        flora: 13.3, floraDur: 0.9,
        life: 14.3,
        hero: 15.0,
      });

      // ---- small maths ----
      const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
      const hash = (x, z, s = 0) => {
        const v = Math.sin(x * 127.1 + z * 311.7 + s * 74.7) * 43758.5453;
        return v - Math.floor(v);
      };
      const vn = (x, z, s) => {
        const xi = Math.floor(x), zi = Math.floor(z), fx = x - xi, fz = z - zi;
        const u = fx * fx * (3 - 2 * fx), w = fz * fz * (3 - 2 * fz);
        const a = hash(xi, zi, s), b = hash(xi + 1, zi, s), c = hash(xi, zi + 1, s), d = hash(xi + 1, zi + 1, s);
        return a + (b - a) * u + (c - a) * w + (a - b - c + d) * u * w;
      };
      // ease out with a little overshoot (c: how much)
      const back = (k, c = 1.70158) => {
        const x = clamp(k) - 1;
        return 1 + (c + 1) * x * x * x + c * x * x;
      };
      // orders over the peak: out from the Landing (paths, props), the snow's settle (patchy, the summit first)
      const dL = (x, z) => Math.min(1, Math.hypot(x - 34, z - 24) / 100);
      const thS = (x, y, z) => clamp(0.45 * vn(x * 0.09 + 3.1, z * 0.09 - 1.7, 3) + 0.25 * hash(Math.round(x * 2), Math.round(z * 2), 5) + 0.3 * (1 - clamp((y + 2) / 36)));
      const tSnow = (x, y, z) => T.snow + (T.snowDur * (thS(x, y, z) + 0.12)) / 1.25;
      const tPath = (x, z) => T.paths + T.pathsDur * dL(x, z) + 0.03;
      const inBridge = (x, y, z) => x > -27.6 && x < -13.4 && Math.abs(z) < 1.7 && y > 13 && y < 18.5;
      const tProp = (x, y, z) => (inBridge(x, y, z) ? T.bridge + 0.5 * clamp((-13.4 - x) / 14.2) : T.props + T.propsDur * dL(x, z));
      const tFlora = (x, z) => T.flora + T.floraDur * clamp((x + 62) / 124);
      const LF = L.LIFT;
      const ax = { x: LF.upper.x - LF.lower.x, z: LF.upper.z - LF.lower.z };
      const along = (x, z) => clamp(((x - LF.lower.x) * ax.x + (z - LF.lower.z) * ax.z) / (ax.x * ax.x + ax.z * ax.z));
      const nearP = (p, x, z, r) => Math.hypot(x - p.x, z - p.z) < r;
      const course = (f, n) => Math.floor(clamp(f) * n) / n; // a building goes up in whole courses
      const tLift = (c) => {
        if (nearP(LF.lower, c.x, c.z, 6.5)) return T.liftLower + 0.4 * course((c.y0 - LF.lower.y) / 7, 5);
        if (nearP(LF.upper, c.x, c.z, 6.5)) return T.liftUpper + 0.4 * course((c.y0 - LF.upper.y) / 7, 5);
        for (let i = 0; i < LF.pylons.length; i++) {
          const p = LF.pylons[i];
          if (nearP(p, c.x, c.z, 3.2)) return T.pylon + 0.18 * i + 0.3 * course((c.y0 - p.y) / Math.max(1, p.h), 5);
        }
        return T.cable + 0.6 * along(c.x, c.z);
      };
      const HALLS = { mainHall: 12, dormitory: 8, kitchen: 8, bellTower: 12 };
      const tMonastery = (c, top = false) => {
        let k = 'wall', H = 3.4;
        for (const n in HALLS) if (L.rectDist(L.SITES[n], c.x, c.z) < 0.5) (k = n), (H = HALLS[n]);
        return T[k] + 0.5 * course(((top ? c.y : c.y0) - 15) / H, 6) + (top ? 0.1 : 0);
      };
      // snow and ice on a building: triangle by triangle at its own height, a beat behind the course it lies on
      const isTop = (m) => /\.(snow|ice)$|:snow$/.test(m.name);

      // ---- gate: not drawn (and no shadow) until its time ----
      const gates = [];
      const gate = (o, at, pop = null) => {
        const g = { o, at, pop, saved: [], on: false, popped: !pop };
        o.traverse((c) => {
          g.saved.push([c, c.layers.mask]);
          c.layers.mask = 0;
        });
        gates.push(g);
      };

      // ---- inst: an instanced mesh's instances arrive one by one, scaled up from their own origin ----
      const insts = [];
      const inst = (m, timeAt, dur = 0.2) => {
        if (!m.isInstancedMesh) return gate(m, timeAt(0, 0, 0));
        if (m.boundingSphere === null) m.computeBoundingSphere?.();
        const a = m.instanceMatrix.array;
        insts.push({ m, timeAt, dur, base: new Float32Array(a), mine: new Float32Array(a), done: false });
      };

      // ---- parts: a merged mesh arrives piece by piece (a temporary index sorted by arrival, a growing draw range) ----
      const partsL = [];
      const seen = new Set();
      const parts = (m, timeOf, o = {}) => {
        const g = m.geometry, pa = g?.attributes?.position;
        if (!m.isMesh || m.isInstancedMesh || !pa || pa.isInterleavedBufferAttribute || g.groups.length || seen.has(g)) return gate(m, o.fallback ?? 0);
        seen.add(g);
        const P = pa.array, nv = pa.count, I0 = g.index, I = I0 ? I0.array : null, nt = Math.floor((I ? I.length : nv) / 3);
        const ox = o.ox || 0, oy = o.oy || 0, oz = o.oz || 0;
        const vi = (t, k) => (I ? I[t * 3 + k] : t * 3 + k);
        const time = new Float32Array(nt);
        if (o.tri) {
          // triangle by triangle (a sheet with no pieces of its own: the cornice, the courtyard floor)
          for (let t = 0; t < nt; t++) {
            const a = vi(t, 0) * 3, b = vi(t, 1) * 3, c = vi(t, 2) * 3;
            time[t] = timeOf({ x: (P[a] + P[b] + P[c]) / 3 + ox, y: (P[a + 1] + P[b + 1] + P[c + 1]) / 3 + oy, z: (P[a + 2] + P[b + 2] + P[c + 2]) / 3 + oz, y0: Math.min(P[a + 1], P[b + 1], P[c + 1]) + oy });
          }
        } else {
          // connected pieces (vertices welded by place, so a box split into flat faces is one piece)
          const par = new Int32Array(nv);
          for (let i = 0; i < nv; i++) par[i] = i;
          const find = (i) => {
            while (par[i] !== i) {
              par[i] = par[par[i]];
              i = par[i];
            }
            return i;
          };
          const uni = (a, b) => {
            a = find(a);
            b = find(b);
            if (a !== b) par[b] = a;
          };
          const map = new Map();
          for (let v = 0; v < nv; v++) {
            const k = Math.round(P[v * 3] * 100) + '_' + Math.round(P[v * 3 + 1] * 100) + '_' + Math.round(P[v * 3 + 2] * 100);
            const w = map.get(k);
            if (w === undefined) map.set(k, v);
            else uni(w, v);
          }
          for (let t = 0; t < nt; t++) {
            uni(vi(t, 0), vi(t, 1));
            uni(vi(t, 0), vi(t, 2));
          }
          const acc = new Map();
          for (let v = 0; v < nv; v++) {
            const r = find(v);
            let c = acc.get(r);
            if (!c) acc.set(r, (c = { n: 0, x: 0, y: 0, z: 0, y0: 1e9, y1: -1e9 }));
            const y = P[v * 3 + 1];
            c.n++;
            c.x += P[v * 3];
            c.y += y;
            c.z += P[v * 3 + 2];
            if (y < c.y0) c.y0 = y;
            if (y > c.y1) c.y1 = y;
          }
          for (const c of acc.values()) {
            c.x = c.x / c.n + ox;
            c.y = c.y / c.n + oy;
            c.z = c.z / c.n + oz;
            c.y0 += oy;
            c.y1 += oy;
            c.t = timeOf(c);
          }
          for (let t = 0; t < nt; t++) time[t] = acc.get(find(vi(t, 0))).t;
        }
        const order = Array.from({ length: nt }, (_, i) => i).sort((a, b) => time[a] - time[b] || a - b);
        const idx = new Array(nt * 3), ts = new Float32Array(nt);
        for (let j = 0; j < nt; j++) {
          const t = order[j];
          ts[j] = time[t];
          idx[j * 3] = vi(t, 0);
          idx[j * 3 + 1] = vi(t, 1);
          idx[j * 3 + 2] = vi(t, 2);
        }
        const dr = { start: g.drawRange.start, count: g.drawRange.count };
        g.setIndex(idx);
        g.setDrawRange(0, 0);
        partsL.push({ g, I0, dr, ts, nt, n: 0, done: false });
      };
      const eachMesh = (o, f) => o.traverse((c) => (c.isMesh || c.isPoints) && f(c));
      /** a stand-alone building group: its pieces from its foot to its top, in courses, from time t0 */
      const building = (grp, t0, dur = 0.45) => {
        let y0 = 1e9, y1 = -1e9;
        eachMesh(grp, (m) => {
          if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
          y0 = Math.min(y0, m.geometry.boundingBox.min.y);
          y1 = Math.max(y1, m.geometry.boundingBox.max.y);
        });
        eachMesh(grp, (m) => {
          const top = isTop(m);
          parts(m, (c) => t0 + dur * course(((top ? c.y : c.y0) - y0) / Math.max(0.5, y1 - y0), 5) + (top ? 0.1 : 0), { fallback: t0, tri: top });
        });
      };

      // ---- morph: vertex attributes repainted while the snow settles (kS) and the paths cut in (kP) ----
      const morphs = [];
      const worldOf = (m) => {
        let x = 0, y = 0, z = 0;
        for (let o = m; o && o !== scene; o = o.parent) (x += o.position.x), (y += o.position.y), (z += o.position.z);
        return [x, y, z];
      };
      const snowTh = (m) => {
        const P = m.geometry.attributes.position.array, n = m.geometry.attributes.position.count, [ox, oy, oz] = worldOf(m);
        const th = new Float32Array(n);
        for (let v = 0; v < n; v++) th[v] = thS(P[v * 3] + ox, P[v * 3 + 1] + oy, P[v * 3 + 2] + oz);
        return th;
      };
      /** the ground: bare rock, then snow with no paths, then as built */
      const ground = (m) => {
        const g = m.geometry, a1 = g.attributes.aSplat, a2 = g.attributes.aSplat2, P = g.attributes.position.array, Nn = g.attributes.normal.array, n = g.attributes.position.count;
        if (!a1 || !a2) return;
        const th = snowTh(m), tp = new Float32Array(n), R = new Float32Array(n);
        for (let v = 0; v < n; v++) {
          const x = P[v * 3], z = P[v * 3 + 2];
          tp[v] = dL(x, z);
          // loose scree in patches on the flatter ground, granite everywhere else
          R[v] = 0.3 * clamp((vn(x * 0.22 + 1.3, z * 0.22 + 4.1, 9) - 0.32) * 2.4) * clamp((Nn[v * 3 + 1] - 0.72) * 4);
        }
        morphs.push({ kind: 'ground', a1, a2, O1: new Float32Array(a1.array), O2: new Float32Array(a2.array), th, tp, R, n, key: '' });
      };
      /** a mesh on a varying material whose colour y is its snow (ramp2): none on the bare rock */
      const snowY = (m) => {
        const a = m.geometry.attributes.color;
        if (!a) return;
        morphs.push({ kind: 'y', a, O: new Float32Array(a.array), th: snowTh(m), n: a.count, key: '' });
      };
      /** the rim's cross-section: its firn band (splat x) is granite (splat y) until the snow comes */
      const firn = (m) => {
        const a = m.geometry.attributes.aSplat;
        if (!a) return;
        morphs.push({ kind: 'firn', a, O: new Float32Array(a.array), th: snowTh(m), n: a.count, key: '' });
      };

      // ---- the rock rises as one piece ----
      const DEPTH = 120;
      const rises = [];
      const rise = (o) => {
        rises.push({ o, y: o.position.y });
        // (not drawn until it starts up: the cloud sea has gaps)
        const g = { o, at: T.rock, pop: null, saved: [], on: false, popped: true };
        o.traverse((c) => g.saved.push([c, c.layers.mask]));
        riseGates.push(g);
      };
      const riseGates = [];

      // ---- sort the scene into its stages ----
      const kids = (o) => o.children.slice();
      const nameOf = (o) => {
        if (o.name) return o.name;
        let n = '';
        o.traverse((c) => !n && c.name && (n = c.name));
        return n;
      };
      const posOf = (o) => [o.position.x, o.position.y, o.position.z];
      const popAt = (o) => (Math.abs(o.position.x) + Math.abs(o.position.z) > 0.5 && o.matrixAutoUpdate ? true : null);
      const floraPts = [];
      const staged = new Set();
      const stage = (o) => {
        staged.add(o);
        const n = nameOf(o);
        // the sky stays; its air particles (the summit's spindrift plume) wait for the snow
        if (n === 'sky:snow') gate(o, T.snow + 0.6 * T.snowDur);
        else if (/^sky:/.test(n)) return;
        // ---- terrain ----
        else if (n === 'terrain:top') {
          rise(o);
          for (const m of kids(o)) ground(m);
        } else if (n === 'terrain:ripples') gate(o, T.snow + T.snowDur);
        else if (n === 'terrain:edge' || /^terrain:wall/.test(n)) {
          rise(o);
          for (const m of kids(o)) {
            if (m.name === 'terrain:cornice') parts(m, (c) => tSnow(c.x, c.y, c.z), { tri: true, fallback: T.snow + T.snowDur });
            else if (/^terrain:wall/.test(m.name)) firn(m);
          }
        } else if (n === 'terrain:spikes' || /^terrain:spike/.test(n)) rise(o);
        else if (n === 'terrain:cave' || /^terrain:cave/.test(n)) {
          rise(o);
          for (const m of kids(o)) {
            if (m.name === 'terrain:caveSnow') gate(m, T.snow + 0.6 * T.snowDur);
            else if (m.name === 'terrain:caveLedges') snowY(m);
          }
        } else if (n === 'terrain:cliffBlocks') {
          rise(o);
          snowY(o);
        } else if (n === 'terrain:rocks' || /^terrain:(crag|boulder)/.test(n)) {
          rise(o);
          for (const m of kids(o)) {
            if (/^terrain:(boulderCap|collars|drifts)/.test(m.name)) inst(m, tSnow, 0.25);
            else if (m.name === 'terrain:icicles') inst(m, (x, y, z) => tSnow(x, y, z) + 0.3, 0.2);
            else if (m.name === 'terrain:banks') inst(m, () => T.wall + 0.4, 0.25); // drifted against the courtyard wall
          }
        } else if (n === 'terrain:detail' || /^terrain:(sastrugi|oldTracks|tufts)/.test(n)) {
          for (const m of kids(o)) {
            if (/^terrain:tufts/.test(m.name)) inst(m, (x, y, z) => tFlora(x, z), 0.25);
            else inst(m, tSnow, 0.25);
          }
        } else if (n === 'terrain:stairs' || /^terrain:(tread|stairWalls)/.test(n)) for (const m of kids(o)) inst(m, (x, y, z) => tPath(x, z), 0.16);
        else if (n === 'terrain:court' || /^terrain:court/.test(n)) {
          for (const m of kids(o)) {
            if (m.name === 'terrain:courtFloor') parts(m, (c) => tPath(c.x, c.z), { tri: true, fallback: T.paths + 0.5 });
            else gate(m, T.wall + 0.45);
          }
        } else if (/^terrain:(prints|slideTrail)/.test(n)) gate(o, T.life);
        else if (n === 'terrain:sinter') gate(o, T.water);
        // ---- water and ice ----
        else if (/^water:(tarn|falls|frozenFall|fallThread|runnel|spill)/.test(n)) gate(o, T.snow + 0.8 * T.snowDur);
        else if (n === 'water:icicles') inst(o, (x, y, z) => tSnow(x, y, z) + 0.3, 0.2);
        else if (/^water:/.test(n)) gate(o, T.water);
        // ---- flora ----
        else if (/^flora:puffs/.test(n)) gate(o, T.flora);
        else if (/^flora:/.test(n)) {
          const big = /^flora:trees/.test(n);
          if (/^flora:(trees:bark|small)/.test(n) && o.isInstancedMesh) for (let i = 0; i < o.count; i++) floraPts.push([o.instanceMatrix.array[i * 16 + 12], o.instanceMatrix.array[i * 16 + 14]]);
          inst(o, (x, y, z) => tFlora(x, z), big ? 0.32 : 0.22);
        }
        // ---- buildings ----
        else if (n === 'buildings:monastery') eachMesh(o, (m) => parts(m, (c) => tMonastery(c, isTop(m)), { fallback: T.wall, tri: isTop(m) }));
        else if (n === 'buildings:bathhouse') building(o, T.bathhouse);
        else if (n === 'buildings:hermit') building(o, T.hermitHut);
        else if (n === 'buildings:pavilion') building(o, T.pavilion);
        else if (/^buildings:towerBell/.test(n)) gate(o, T.bellTower + 0.55, popAt(o));
        else if (n === 'buildings:smoke') gate(o, T.kitchen + 0.6);
        else if (/^buildings:/.test(n)) gate(o, T.pavilion + 0.5);
        // ---- the lift ----
        else if (n === 'lift' || n === 'lift-snow') eachMesh(o, (m) => parts(m, (c) => tLift(n === 'lift-snow' ? { ...c, y0: c.y } : c) + (n === 'lift-snow' ? 0.1 : 0), { fallback: T.liftUpper, tri: n === 'lift-snow' }));
        else if (n === 'lift-wheel') gate(o, (nearP(LF.lower, o.position.x, o.position.z, 8) ? T.liftLower : T.liftUpper) + 0.45, popAt(o));
        else if (n === 'lift-cable') parts(o, (c) => T.cable + 0.6 * along(c.x, c.z), { fallback: T.cable + 0.6 });
        else if (/^lift-cabin/.test(n)) gate(o, T.cabin, true);
        else if (/^lift/.test(n)) gate(o, T.cabin);
        // ---- props ----
        else if (/^mprops:(low|mid|high)$/.test(n)) eachMesh(o, (m) => parts(m, (c) => tProp(c.x, c.y, c.z), { fallback: T.props + T.propsDur }));
        else if (n === 'mprops:bell:greatBell') gate(o, T.pavilion + 0.55, popAt(o));
        else if (/^mprops:(bell:|wheel)/.test(n)) gate(o, tProp(...posOf(o)) + 0.3, popAt(o));
        else if (n === 'mprops:bridge:ropes') inst(o, (x, y, z) => tProp(x, y, z) + 0.08, 0.16);
        else if (/^mprops:(flags|chimes|lanterns)/.test(n)) inst(o, (x, y, z) => tProp(x, y, z) + 0.35, 0.22);
        else if (n === 'mprops:drifts') inst(o, (x, y, z) => tProp(x, y, z) + 0.1, 0.22);
        else if (/^mprops:/.test(n)) gate(o, T.props + T.propsDur + 0.2);
        // ---- creatures ----
        else if (/^life:pasture/.test(n)) gate(o, T.life);
        else if (/^life:crags/.test(n)) gate(o, T.life + 0.1);
        else if (/^life:hares/.test(n)) gate(o, T.life + 0.2);
        else if (/^life:(birds|choughs)/.test(n)) gate(o, T.life + 0.3);
        else if (/^leopard/.test(n)) gate(o, T.life + 0.35);
        else if (/^lifecat/.test(n)) gate(o, T.life + 0.4);
        else if (/^life:finches/.test(n)) gate(o, T.life + 0.45);
        else if (/^yeti/.test(n)) gate(o, T.life + 0.5);
        else if (/^life[:-]/.test(n)) gate(o, T.life);
        // ---- the mountaineer ----
        else if (/^(mountaineer|mon:hero)/.test(n)) gate(o, T.hero);
        else if (n !== 'engine:groundPools') B.log.push(n || o.type);
      };
      for (const o of kids(scene)) stage(o);
      for (const g of riseGates) {
        g.saved = g.saved.filter(([c, mask]) => c.layers.mask !== 0 || mask === 0);
        for (const [c] of g.saved) c.layers.mask = 0;
        gates.push(g);
      }
      if (B.log.length) console.info('[07] not staged (left as they are): ' + B.log.join(', '));

      // ---- the ground's contact pools (engine/ground.js): each arrives with what stands on it ----
      // Pools are written by many hands, some while the frame is drawn (a sleeping creature's), so they are caught where
      // they are written: this page's GroundPools gets its own _write for the length of the build (the engine's, then
      // the pool squashed to nothing until its time), and the engine's own comes back when the build is over.
      const gp = scene.userData.isleGround;
      const paintPool = (q) => {
        Object.getPrototypeOf(gp)._write.call(gp, q);
        if (q.i < 0) return;
        const ta = tPool(q);
        const k = B.t < ta ? 1e-9 : B.t < ta + 0.2 ? Math.max(0.02, back((B.t - ta) / 0.2)) : 1;
        q.b07 = k;
        if (k !== 1) {
          const A = gp.mesh.instanceMatrix.array, o = q.i * 16;
          A[o] *= k;
          A[o + 2] *= k;
          A[o + 8] *= k;
          A[o + 10] *= k;
        }
      };
      const tPool = (q) => {
        const x = q.x, z = q.z;
        if (Math.hypot(x - hero.pos.x, z - hero.pos.z) < 1.3) return T.hero;
        if (q.b07dyn) return T.life + 0.3; // written while the world runs: a creature's
        const b = L.buildingAt(x, z, 2.0);
        if (b) return (T[b] ?? T.wall) + 0.1;
        if (Math.abs(L.rectDist(L.SITES.courtyard, x, z)) < 1.2) return T.wall + 0.1;
        for (let i = 0; i < LF.pylons.length; i++) if (nearP(LF.pylons[i], x, z, 3.2)) return T.pylon + 0.18 * i + 0.1;
        for (const f of floraPts) if (Math.abs(f[0] - x) < 0.7 && Math.abs(f[1] - z) < 0.7) return tFlora(x, z);
        return tProp(x, q.y ?? L.height(x, z), z) + 0.05;
      };
      if (gp) {
        gp._write = (q) => {
          if (B.live) q.b07dyn = true;
          paintPool(q);
        };
        for (const q of gp.pools) paintPool(q);
      }

      // ---- the build, at clip time t (after every step) ----
      const sm = (k) => k * k * (3 - 2 * k);
      let nKids = scene.children.length;
      B.apply = (t) => {
        // whatever a module adds to the scene later is sorted the same way
        if (scene.children.length !== nKids) {
          nKids = scene.children.length;
          for (const o of kids(scene)) {
            if (staged.has(o)) continue;
            stage(o);
            console.info('[07] added later: ' + (nameOf(o) || o.type));
          }
        }
        // the engine's snow cover: none on the bare rock, up as the snow settles, then handed back exactly as the scene
        // starts a winter (env.settle(): 1, easing to its 0.95 in 0.6 s). The modules that read it in steps (the lamps'
        // pools ease down on snow: buildings.js, props-lights.js) then latch the very values they latch in the plain
        // scene, so the lit night at the end is the same picture
        if (!B.snowed) {
          const k = clamp((t - T.snow) / T.snowDur);
          env.snowCover = k >= 1 ? 1 : 0.9 * sm(k);
          if (k >= 1) B.snowed = true;
        }

        // the rock
        if (!B.risen) {
          const k = clamp((t - T.rock) / T.rockDur);
          for (const r of rises) r.o.position.y = k >= 1 ? r.y : r.y - DEPTH * (1 - back(k, 0.55));
          if (k >= 1) B.risen = true;
        }

        // the ground and the snow on the rock
        const pS = clamp((t - T.snow) / T.snowDur), pP = clamp((t - T.paths) / T.pathsDur);
        for (const m of morphs) {
          if (m.done) continue;
          const over = m.kind === 'ground' ? t > T.paths + T.pathsDur + 0.05 : t > T.snow + T.snowDur + 0.05;
          const key = over ? 'over' : pS.toFixed(4) + '|' + pP.toFixed(4);
          if (key === m.key) continue;
          m.key = key;
          if (m.kind === 'ground') {
            const A1 = m.a1.array, A2 = m.a2.array, O1 = m.O1, O2 = m.O2;
            if (over) {
              A1.set(O1);
              A2.set(O2);
              m.done = true;
            } else {
              for (let v = 0, o = 0; v < m.n; v++, o += 4) {
                const kS = clamp((pS * 1.25 - m.th[v]) / 0.25), kP = clamp((pP * 1.06 - m.tp[v]) / 0.06);
                const sn = O1[o], cr = O1[o + 1], pk = O1[o + 2], st = O1[o + 3], rk = O2[o], sc = O2[o + 1], ic = O2[o + 2], so = O2[o + 3];
                const rest = 1 - rk - sc, r = m.R[v];
                // bare rock -> snow with no paths (kS) -> as built (kP)
                const a = 1 - kS, u = kS * (1 - kP);
                A1[o] = kS * sn + u * (pk + st);
                A1[o + 1] = kS * cr;
                A1[o + 2] = kS * kP * pk;
                A1[o + 3] = kS * kP * st;
                A2[o] = a * (rk + rest * (1 - r)) + kS * rk;
                A2[o + 1] = a * (sc + rest * r) + kS * sc;
                A2[o + 2] = kS * ic;
                A2[o + 3] = kS * so;
              }
            }
            m.a1.needsUpdate = m.a2.needsUpdate = true;
          } else {
            const A = m.a.array, O = m.O;
            if (over) {
              A.set(O);
              m.done = true;
            } else if (m.kind === 'y') {
              for (let v = 0; v < m.n; v++) A[v * 3 + 1] = O[v * 3 + 1] * clamp((pS * 1.25 - m.th[v]) / 0.25);
            } else {
              for (let v = 0, o = 0; v < m.n; v++, o += 4) {
                const kS = clamp((pS * 1.25 - m.th[v]) / 0.25);
                A[o] = O[o] * kS;
                A[o + 1] = O[o + 1] + O[o] * (1 - kS);
              }
            }
            m.a.needsUpdate = true;
          }
        }

        // gates (and the pop of the small things)
        for (const g of gates) {
          if (!g.on) {
            if (t < g.at) continue;
            for (const [c, mask] of g.saved) c.layers.mask = mask;
            g.on = true;
            if (g.pop) g.scale = g.o.scale.clone();
          }
          if (!g.popped) {
            const k = (t - g.at) / 0.25;
            if (k >= 1) {
              g.o.scale.copy(g.scale);
              g.popped = true;
            } else g.o.scale.copy(g.scale).multiplyScalar(Math.max(0.02, back(k)));
          }
        }

        // merged meshes, piece by piece
        for (const p of partsL) {
          if (p.done) continue;
          let lo = 0, hi = p.nt;
          while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (p.ts[mid] <= t) lo = mid + 1;
            else hi = mid;
          }
          if (lo >= p.nt) {
            p.g.setIndex(p.I0);
            p.g.setDrawRange(p.dr.start, p.dr.count);
            p.done = true;
          } else if (lo !== p.n) {
            p.g.setDrawRange(0, lo * 3);
            p.n = lo;
          }
        }

        // instanced meshes, instance by instance
        for (const I of insts) {
          if (I.done) continue;
          const a = I.m.instanceMatrix.array, base = I.base, mine = I.mine, n = I.m.count;
          let dirty = false, pending = false;
          for (let i = 0; i < n; i++) {
            const o = i * 16;
            // what the module wrote since the last step is the instance's true matrix
            let same = true;
            for (let j = 0; j < 16; j++)
              if (a[o + j] !== mine[o + j]) {
                same = false;
                break;
              }
            if (!same) for (let j = 0; j < 16; j++) base[o + j] = a[o + j];
            const ta = I.timeAt(base[o + 12], base[o + 13], base[o + 14]);
            let s = 1;
            if (t < ta) (s = 1e-9), (pending = true);
            else if (t < ta + I.dur) (s = Math.max(0.02, back((t - ta) / I.dur))), (pending = true);
            for (let j = 0; j < 16; j++) {
              const v = s !== 1 && j < 11 && (j & 3) !== 3 ? base[o + j] * s : base[o + j];
              if (a[o + j] !== v) {
                a[o + j] = v;
                dirty = true;
              }
              mine[o + j] = v;
            }
          }
          if (dirty) I.m.instanceMatrix.needsUpdate = true;
          if (!pending && t > T.hero) I.done = true;
        }

        // the ground's contact pools: one whose time has come (or is coming in) is written again
        if (gp && !B.poolsDone) {
          for (const q of gp.pools) if (q.b07 !== 1) paintPool(q);
          if (t > T.hero + 0.6) {
            delete gp._write; // the engine's own again
            B.poolsDone = true;
          }
        }
      };
      const prev = app.onFrame;
      app.onFrame = (dt) => {
        prev?.(dt);
        try {
          B.apply(B.t);
        } catch (e) {
          if (!B.err) console.error('[07] the build stopped:', e);
          B.err = e;
        }
      };
      B.apply(-1);
      B.live = true;
    },
    camera: { x: -2, y: 10, z: -8, ppu: 4.6, az: -45 },
    // the art pixel grid is counted from the point the view turns about, so the picture turns round a fixed pixel
    grid: 'camera',
  },
  timeline: [
    // the clip's clock for the build (B.apply reads it after every step)
    { at: 0, dur: 20, ease: 'linear', call: (api, t) => (api.state.B.t = t) },
    // a quarter turn round the peak, slowing to rest on the hero view
    { at: 0, dur: 17, ease: 'outSine', camera: { az: 45 } },
    // morning to late afternoon while it is built, then dusk and night on the finished world
    { at: 0, dur: 15, ease: 'linear', hour: 17.4 },
    { at: 15, dur: 4, ease: 'inOutSine', hour: 20.7 },
    // the mountaineer walks in
    { at: 15, call: (api) => api.state.B.walk() },
  ],
});
