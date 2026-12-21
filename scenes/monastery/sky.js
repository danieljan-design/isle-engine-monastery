import * as THREE from 'three';
import { U } from '../../engine/material.js';
import { hexToLinear, rampLinear } from '../../engine/palette.js';
import { MOUNTAIN_U, SQUALL_WRAP, mountainFrontAir } from '../../engine/shaders.js';
import { smoothstep, clamp, vnoise, lerp } from '../../engine/noise.js';
import { SkyGround } from './sky-ground.js';
import { PeakClouds, peakSea, CLOUD_U } from './sky-clouds.js';
import { SnowAir } from './sky-snow.js';
import './sky-ramps.js';

// The Snow Monastery's sky and weather (docs/monastery/DESIGN.md 5, 6, 7, 8; docs/monastery/sky.md):
//   - the cloud sea below and round the peak (Homestead's, colder and bluer, clear of the underside), clouds drifting
//     past at the island's level and, under a grey sky, over it;
//   - snow in every precipitation: soft snowfall (env 'snow'), wet sleet-snow (env 'rain'), the blizzard (env 'storm':
//     no lightning, dense wind-driven streaks, a whiteout veil and squalls so the far terraces fade, spindrift off
//     every ridge), the heavy blizzard (env 'whiteout', the HUD's "Heavy blizzard", the mountain's own: a storm-dark
//     blue-grey dusk at any hour, a gale, nearly twice the streaks, gust fronts sweeping across as pale walls, the
//     whiteout closing in round a clearing at the mountaineer's lamp, the cloud sea swallowed), a few flurries under
//     a grey sky, diamond dust glinting on clear days;
//   - fog (env 'fog', the HUD's "Cloud") as a cloud layer rising and falling on the slopes, the summit clear above it;
//   - the aurora on clear nights, and whenever the finale opens it (sky.aurora(k)); stars and the moon kept;
//   - alpenglow at dusk and dawn: the summit gold-pink above a line that climbs with the setting sun (sinks with the
//     rising one) while the terraces below sit in blue shade;
//   - spindrift plumes off the summit on windy days;
//   - one wind for everyone: sky.wind (also world.wind).
// It turns on env's mountain profile (engine/env.js) and draws its composite parts through engine/shaders.js
// MOUNTAIN_U. Everything that falls or drifts spawns round the view, so the cost stays flat wherever the camera goes.

const DEG = Math.PI / 180;
const lin = (hex) => new THREE.Vector3(...hexToLinear(hex));
const rl = (name, tone) => new THREE.Vector3(...rampLinear(name, tone, 3));

// the blizzard's whiteout (linear): the fog and the sky by day and by night
const WHITE_DAY = { fog: lin('#b9c3d1'), top: lin('#97a3b8'), mid: lin('#b2bccb'), bot: lin('#c3cbd7') };
const WHITE_NIGHT = { fog: lin('#3d4a5c'), top: lin('#18202d'), mid: lin('#232d3c'), bot: lin('#313c4c') };
// the heavy blizzard's air (env 'whiteout', the HUD's "Heavy blizzard"): a storm-dark blue-grey by day, a deep navy
// murk at night; the distance, the cloud sea and the sky all go into it
// (the sky sits close to the air, a little darker towards the top, so the horizon dissolves into the storm)
const HEAVY_DAY = { fog: lin('#535e76'), top: lin('#4a546b'), mid: lin('#4f5a71'), bot: lin('#535e76'), front: lin('#8a95ab') };
const HEAVY_NIGHT = { fog: lin('#232c3b'), top: lin('#1b2230'), mid: lin('#202836'), bot: lin('#232c3b'), front: lin('#3a4556') };
// (look round 3, R3-S3) the Blizzard's whole-peak view by day: its flat veil, distance fog and the squalls' share a
// level (the night and the play view keep theirs)
const FAR_STORM = { veil: 0.045, fog: 0.42, squall: 0.15 };
// the gust fronts' spacing (m): one sweeps past about every six seconds
const FRONT_SPACING = 120;
// the sky behind an aurora opened before nightfall (the finale): a deep teal-navy dusk
const AUR_SKY = { top: lin('#060a1a'), mid: lin('#0d1630'), bot: lin('#1b2547') };
// the aurora's colours (linear, with its gain): the green hem, violet above, the pale core
const AUR_A = lin('#3a9a72').multiplyScalar(0.9);
const AUR_B = lin('#7d58bc');
const AUR_C = lin('#9fdcb4');
// its light on the snow and the sea (a multiply at full strength): the whole-peak view's, and close views' stronger one
const AUR_T = new THREE.Vector3(0.86, 1.18, 1.05);
const AUR_T_CLOSE = new THREE.Vector3(0.85, 1.22, 1.07);
// alpenglow: gold-pink above the line (a multiply on what faces the light), blue shade below it
const ALP_WARM = new THREE.Vector3(1.27, 0.94, 0.88);
const ALP_COOL = new THREE.Vector3(0.76, 0.85, 1.06);
// (look round 1, S4) at dawn the shade below the line is a crisper blue: the morning's warm key light is pinker than
// the evening's, and DESIGN asks for blue mornings with the warm light only on the upper peak
const ALP_COOL_DAWN = new THREE.Vector3(0.73, 0.85, 1.08);
// the dawn's air: the distance fog leans to a cool blue-grey, not the hour's warm haze
const DAWN_FOG = lin('#9ea8c2');
// (look round 3, R3-S1) the clouds at dusk (a multiply: the alpenglow's blue shade and a little more) and how much
// they dim at night
const CLOUD_DUSK = new THREE.Vector3(0.6, 0.67, 0.86);
const CLOUD_NIGHT_DIM = 0.24;
// (look round 4, R4-S1) the clear daytime sky (the composite's mtSky): a muted steel stepped in flat tones down to a
// pale lilac haze along the cloud bank, and a few long thin high streaks. Dawn, dusk, night, grey weather and the
// blizzards keep the engine's gradient (the strength fades out there)
const DAY_SKY = { top: lin('#5a75a6'), mid: lin('#6c85b0'), low: lin('#8399c0'), haze: lin('#a2a6c8'), streak: lin('#a3b3d2') };
// the bands' span over the bank's top: art px per ppu, at least and at most
const DAY_SKY_SPAN = { perPPU: 18, min: 120, max: 300 };
// the cloud layer's colour: a lit cloud body by day, the moonlit cloud at night
const CL_DAY = rl('mon.sky.cloud', 4);
const CL_NIGHT = rl('mon.sky.cloudNight', 4);

export async function build(ctx) {
  const { scene, rig, env, engine, world, layout: L } = ctx;
  const t0 = performance.now();
  if (!L || typeof L.height !== 'function') throw new Error('[sky] needs the plan (ctx.layout with height and edgeDist)');

  // the mountain profile: no lightning, sleet kept in winter, the prevailing wind, the mountain composite
  if (env.profile !== 'mountain') env.setProfile('mountain', { engine });

  const G = new SkyGround(L);
  const clouds = new PeakClouds({ scene, G });
  const anchors = [];
  {
    // the Frozen Fall pours into a heap of cloud that stays put under it (6 m out past the rim)
    const F = L.FALL;
    const fx = F?.x ?? F?.foot?.x ?? F?.lip?.x ?? F?.top?.x ?? (Array.isArray(F) ? F[0] : undefined);
    const fz = F?.z ?? F?.foot?.z ?? F?.lip?.z ?? F?.top?.z ?? (Array.isArray(F) ? F[1] : undefined);
    if (Number.isFinite(fx) && Number.isFinite(fz)) {
      const a = Math.atan2(fz - G.cz, fx - G.cx);
      const r = G.rimRadius(a) + 6;
      anchors.push({ x: G.cx + Math.cos(a) * r, z: G.cz + Math.sin(a) * r });
    }
  }
  const sea = peakSea({ scene, anchors });
  const air = new SnowAir({ scene, G });

  // ---- per-frame view and weather state (reused objects, no allocations per frame) ----
  const view = { T: new THREE.Vector3(), right: new THREE.Vector3(), fg: new THREE.Vector3(), HW: 20, HH: 12, ppu: 18, wind: new THREE.Vector2(1, 0), active: true, sinE: 0.5, cosE: 0.866 };
  // (storm: the Blizzard's weight; heavy: the Heavy blizzard's; stormy: both, what reacts to any blizzard; hv: the
  // heavy one's share of the storm, which blends every blizzard number towards the heavy one's)
  const W = { coverage: 0.3, land: 0, grey: 0, scale: 1, clear: 1, cloudy: 0, sleet: 0, storm: 0, heavy: 0, stormy: 0, hv: 0, fog: 0, snow: 0, day: 1, night: 0 };

  // ---- the wind: one for everyone (flags, the scarf, the lantern, pines, spindrift, the lift cabin) ----
  const wind = {
    /** the wind's heading, a unit vector in xz (y is 0): env's mountain wind, towards the north-east and swinging */
    dir: new THREE.Vector3(1, 0, 0),
    /** env's wind strength now (by weather: about 0.12 fog, 0.32 clear, 0.42 snowfall, 0.5 overcast, 0.65 sleet, 1 blizzard) */
    base: 0.32,
    /** the gust now, 0..1 (slow swells; stronger and more often in the blizzard) */
    gust: 0,
    /** the blizzard's weight now, 0..1 (the Blizzard and the Heavy blizzard both count: env.stormy) */
    storm: 0,
    /** the Heavy blizzard's share now, 0..1 (env.heavy): a gale, its gust fronts sweeping past every few seconds */
    heavy: 0,
    /** how strong it blows at height y (world metres): about 0.6x the base at the landing, 1.3x at the summit, up to
     *  half as much again in a gust. About 0.2 (a still landing) to 2 (the summit in a blizzard gust); 1 is strong */
    strength(y = 0) {
      const t = clamp((y - G.lo + 4) / (G.hi - G.lo + 4));
      return this.base * (0.6 + 0.7 * t * t * (3 - 2 * t)) * (1 + 0.5 * this.gust);
    },
    /** the wind at a point as a vector (dir x strength there, with a little local unevenness); fills out (a Vector3) */
    at(x, y, z, out = new THREE.Vector3()) {
      const k = this.strength(y) * (0.82 + 0.36 * vnoise(x * 0.05 + env.time * 0.4 * this.dir.x, z * 0.05 + env.time * 0.4 * this.dir.z, 17));
      return out.set(this.dir.x * k, 0, this.dir.z * k);
    },
  };
  if (world) world.wind = wind;
  let gustWas = 0;

  // ---- the aurora: auto on clear nights, or opened by the finale ----
  const aur = { goal: 0, k: 0, rate: 0.25, shown: 0 };
  // (look round 3, R3-B2) the finale's whole view: while the bells hold the view out on the whole peak (bells'
  // state().glide, about T 2.4 until the view is back with the mountaineer; in a finale(t) or at(T) preview, T from
  // FIN.out to FIN.back) the curtains' hems ease down from 0.79 to 0.70 of the screen, so the aurora takes the top third
  // of the frame over the peak instead of a strip along the top. Only while the view is zoomed out (full at ppu 5.5
  // and out, none from ppu 8: the yeti beat's close view on the way back keeps its framing). Nothing else moves them
  const AUR_HEM = { base: 0.79, low: 0.7, rate: 1 / 2.2, poll: 0.2 };
  const hem = { goal: 0, k: 0, low: 0, poll: 0, scrub: false };
  /** the bells' glide (polled a few times a second: state() builds a fresh object); scrubbing: a pure function of T */
  function hemGoal(dt, cut) {
    hem.poll -= dt;
    if (hem.poll > 0 && !cut) return hem.goal;
    hem.poll = AUR_HEM.poll;
    const B = ctx.modules?.bells;
    const s = B?.state?.();
    const F = B?.FIN;
    if (!s) hem.goal = 0;
    else if (Number.isFinite(s.scrub) && F) hem.goal = smoothstep(F.out, F.out + 1.5, s.scrub) * (1 - smoothstep(F.back, F.back + 1.5, s.scrub));
    else hem.goal = s.glide ? 1 : 0;
    hem.scrub = s ? Number.isFinite(s.scrub) : false;
    return hem.goal;
  }

  // ---- (look round 2) the storm thins round the yeti in either blizzard, so his shape on the West Spur's rim reads
  // as a darker figure through the squalls, the whiteout and the gust fronts (shot 6). The composite's uMtYeti: his
  // middle (1.3 m over his feet), 2 m round, the storm at half strength inside with the lamp's dithered edge. On while
  // the blizzard is over 0.3 and life draws him (he is in view), eased in and out over about 1.5 s
  const YETI_CLEAR = { up: 1.3, r: 2, depth: 0.5, rate: 1 / 1.5 };
  const yc = { k: 0 };

  function readView() {
    const a = rig.azimuth * DEG;
    const e = rig.elevation * DEG;
    view.T.copy(rig.target);
    view.right.set(Math.cos(a), 0, -Math.sin(a));
    view.fg.set(-Math.sin(a), 0, -Math.cos(a));
    view.sinE = Math.sin(e);
    view.cosE = Math.cos(e);
    view.ppu = rig.ppu;
    view.HW = engine.low.w / 2 / rig.ppu;
    view.HH = engine.low.h / 2 / rig.ppu;
    view.active = rig.ppu > 7;
    view.wind.copy(env.wind);
  }

  function readWeather() {
    const w = env.weights;
    W.clear = w.clear; W.cloudy = w.cloudy; W.sleet = w.rain; W.storm = w.storm; W.fog = w.fog; W.snow = w.snow;
    W.heavy = w.whiteout || 0;
    W.stormy = clamp(W.storm + W.heavy);
    W.hv = W.stormy > 1e-4 ? W.heavy / W.stormy : 0;
    // ring clouds beside the peak by coverage; the low clouds over it only under a grey sky (none in the blizzard's
    // whiteout or in the cloud layer of fog; the heavy blizzard swallows them)
    W.coverage = 0.3 * w.clear + 0.6 * w.cloudy + 0.7 * w.rain + 0.3 * w.storm + 0.15 * w.fog + 0.55 * w.snow;
    // (none: over the snow a low grey cloud reads as a dark blob on the slope, as Homestead found in its snowfall)
    W.land = 0;
    W.grey = 0.36 * w.cloudy + 1.0 * w.rain + 1.6 * w.storm + 0.5 * w.fog + 0.5 * w.snow + 2.0 * W.heavy;
    W.scale = 1 + 0.06 * w.cloudy + 0.18 * w.rain + 0.25 * w.storm + 0.1 * w.snow + 0.3 * W.heavy;
    const h = env.hour;
    W.day = smoothstep(5.6, 7.2, h) * (1 - smoothstep(18.4, 19.8, h));
    W.night = clamp(1 - smoothstep(4.9, 6.5, h) + smoothstep(19.0, 20.6, h));
  }

  readView();
  readWeather();
  const lastT = new THREE.Vector3().copy(rig.target);
  let lastPPU = rig.ppu, lastAz = rig.azimuth, lastHour = env.hour;
  const shadowDrift = new THREE.Vector2(U.uCloudOffset.value.x, U.uCloudOffset.value.y);
  // the cloud shadows on the snow drift with our clouds (post() writes U.uCloudOffset), not with env's
  env.cloudOffsetOwned = true;
  let gustDrift = 0, cloudDrift = 0, frontDrift = 0, sheetDrift = 0;
  const AIR = { view, wind, time: 0, area: 1, snow: 0, sleet: 0, storm: 0, heavy: 0, drift: 0, plume: 0, glint: 0, flurry: 0, squall: 0, front: 0, frontSpacing: FRONT_SPACING, day: 1 };
  const tmpV = new THREE.Vector3();
  const tmpV2 = new THREE.Vector3();
  const tmpV3 = new THREE.Vector3();
  /** the storm's sky colour: the blizzard's (day to night), towards the heavy blizzard's by hv (a scratch vector) */
  const skyMix = (wd, wn, hd, hn, night, hv) => {
    tmpV.copy(wd).lerp(wn, night);
    return hv > 0 ? tmpV.lerp(tmpV3.copy(hd).lerp(hn, night), hv) : tmpV;
  };

  // Is the whole view the island's top? (Homestead's sea skip, ARCHITECTURE.md "The cloud sea and the fog".) Every
  // screen column whose top and bottom rays both land on the peak's ground is covered between them, so sampling the
  // view's top and bottom edges every ~2 m (a 2 m margin, 1.5 m inside the rim) is enough; recomputed only when the
  // view moves more than SEA_SLACK. Where only some columns fail, the sea is drawn in those columns only.
  const SEA_SLACK = 0.5;
  const seaKey = { x: NaN, z: NaN, y: NaN, ppu: 0, az: 0, w: 0, h: 0, hidden: false, lo: 0, hi: 0 };
  const rayTop = G.hi + 14, rayBot = G.min - 2;
  function rayLands(sx, sy) {
    const { T, right, fg, sinE, cosE } = view;
    for (let y = rayTop; y >= rayBot; y -= 0.75) {
      const D = (sy - cosE * (y - T.y)) / sinE;
      const x = T.x + right.x * sx + fg.x * D, z = T.z + right.z * sx + fg.z * D;
      const gy = G.surfaceAt(x, z);
      if (gy >= y) return gy > -40 && G.inside(x, z) > 1.5;
    }
    return false;
  }
  function seaHidden(clip) {
    clip.set(-1e9, 1e9);
    if (rig.ppu < 7) return false;
    const k = seaKey, T = rig.target;
    const slid = Math.hypot(T.x - k.x, T.y - k.y, T.z - k.z);
    if (!(slid < SEA_SLACK && k.ppu === rig.ppu && k.az === rig.azimuth && k.w === engine.low.w && k.h === engine.low.h)) {
      k.x = T.x; k.z = T.z; k.y = T.y; k.ppu = rig.ppu; k.az = rig.azimuth; k.w = engine.low.w; k.h = engine.low.h;
      const hw = view.HW + 2, hh = view.HH + 2;
      const n = Math.max(8, Math.ceil((2 * hw) / 2));
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i <= n; i++) {
        const sx = -hw + (2 * hw * i) / n;
        if (!rayLands(sx, hh) || !rayLands(sx, -hh)) {
          lo = Math.min(lo, sx);
          hi = sx;
        }
      }
      k.hidden = lo > hi;
      const st = (2 * hw) / n;
      k.lo = lo - st;
      k.hi = hi + st;
    }
    if (k.hidden) return true;
    const dx = (T.x - k.x) * view.right.x + (T.z - k.z) * view.right.z;
    const c = engine.low.w / 2;
    clip.set(c + (k.lo - dx - SEA_SLACK) * rig.ppu - 2, c + (k.hi - dx + SEA_SLACK) * rig.ppu + 2);
    return false;
  }

  // (look round 4, R4-S1) where the cloud bank's top lies on the screen (0..1 up from the bottom): the highest point of
  // the sea's billows along the view's forward line through the target (the sea is centred on the origin, its
  // billows top out about y -51.5 and sink 40 m between 0.7 and 0.98 of its radius, as its vertex shader does).
  // Recomputed only when the view changes
  // (the billows' tops thin out into holes and shrink towards the horizon, so the bank's visible top sits lower)
  const BANK_Y = -56;
  const bankKey = { x: NaN, z: NaN, y: NaN, ppu: 0, az: 0, h: 0, v: 0.6 };
  function bankTop() {
    const k = bankKey, T = rig.target;
    if (k.x === T.x && k.z === T.z && k.y === T.y && k.ppu === rig.ppu && k.az === rig.azimuth && k.h === engine.low.h) return k.v;
    k.x = T.x; k.z = T.z; k.y = T.y; k.ppu = rig.ppu; k.az = rig.azimuth; k.h = engine.low.h;
    const R = sea.R || 265;
    const { fg, sinE, cosE } = view;
    let best = -Infinity;
    for (let t = -R; t <= 2 * R; t += 4) {
      const x = T.x + fg.x * t, z = T.z + fg.z * t;
      const d = Math.hypot(x, z);
      if (d > R * 0.98) continue;
      const far = smoothstep(R * 0.7, R * 0.98, d);
      const u = t * sinE + (BANK_Y - 40 * far - T.y) * cosE;
      if (u > best) best = u;
    }
    k.v = Number.isFinite(best) ? 0.5 + (best * rig.ppu) / engine.low.h : 0.5;
    return k.v;
  }

  function readAir(dt) {
    AIR.time = env.time;
    AIR.area = (engine.low.w * engine.low.h) / (804 * 454);
    AIR.snow = W.snow;
    AIR.sleet = W.sleet;
    AIR.storm = W.storm;
    AIR.heavy = W.heavy;
    // spindrift off the crests on windy days (not in the cloud layer's still air, less off wet sleet)
    const sHigh = wind.strength(G.lo + 0.8 * (G.hi - G.lo));
    AIR.drift = smoothstep(0.3, 0.8, sHigh) * (1 - 0.85 * W.fog) * (1 - 0.5 * W.sleet);
    // the summit's plume: comes and goes with the gusts on a clear day, streams in a strong wind; lost in a whiteout
    const sTop = wind.strength(G.hi);
    AIR.plume = smoothstep(0.36, 0.78, sTop) * clamp(W.clear + 0.85 * W.cloudy + 0.5 * W.snow + 0.3 * W.storm + 0.4 * W.sleet + 0.2 * W.fog + 0.15 * W.heavy);
    // diamond dust in clear sunshine, close up; flurries under a grey sky
    AIR.glint = W.clear * W.day * smoothstep(9, 13, rig.ppu) * U.uSunAmt.value * env.seasonWeight(3);
    AIR.flurry = clamp(W.cloudy + 0.3 * W.fog) * clamp(1 - W.snow - W.sleet - W.storm - W.heavy);
    // the blizzard's streaks crowd into the squalls (the composite's fronts, the same drift), and in the heavy
    // blizzard into its gust fronts as well
    AIR.squall = gustDrift;
    AIR.front = frontDrift;
    AIR.day = 1 - W.night;
  }

  const api = {
    wind,
    ground: G,
    clouds,
    cloudSea: sea,
    particles: air,
    state: W,
    /** the aurora: aurora(k, seconds = 4) eases it to k (0..1) at any hour (the finale opens it even at dusk; the sky
     *  behind it darkens with it); aurora() returns the strength now. sky.auroraAuto (true) also opens it on clear
     *  nights by itself; the stronger of the two shows */
    aurora(k, seconds = 4) {
      if (k === undefined) return aur.shown;
      aur.goal = clamp(k);
      aur.rate = seconds > 0 ? 1 / seconds : Infinity;
      return aur.shown;
    },
    auroraAuto: true,
    /** alpenglow now (0..1) and the line's height (world y), for whoever wants it (sound, the finale) */
    alpenglow: { k: 0, y: 0 },
    /** skip drawing the cloud sea while the peak covers the whole view (false draws it always, for A/B checks) */
    seaSkip: true,
    /** the storm thinning round the yeti in a blizzard (false turns it off, for A/B checks) */
    yetiClear: true,
    /** GPU-inclusive frame time (ms), averaged over n frames (each frame waits for the GPU) */
    perf(n = 60) {
      const gl = engine.renderer.getContext();
      const px = new Uint8Array(4);
      const app = ctx.app || globalThis.__app;
      const draw = () => globalThis.__isle?.render?.();
      draw();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const t = performance.now();
      for (let i = 0; i < n; i++) {
        draw();
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      }
      return { ms: (performance.now() - t) / n, calls: engine.stats.calls, tris: engine.stats.tris, particles: air.n, app: !!app };
    },
    update(dt) {
      readView();
      readWeather();
      // a jump of the camera (a cut, or a settle for a still) snaps the view fades instead of easing
      const moved = Math.hypot(rig.target.x - lastT.x, rig.target.z - lastT.z);
      const cut = moved > view.HW * 0.3 || Math.abs(Math.log(rig.ppu / lastPPU)) > 0.2 || Math.abs(rig.azimuth - lastAz) > 20;
      const hourJump = Math.abs(env.hour - lastHour) > 0.5 && Math.abs(env.hour - lastHour) < 23.5;
      lastT.copy(rig.target);
      lastPPU = rig.ppu;
      lastAz = rig.azimuth;
      lastHour = env.hour;

      // the wind
      wind.dir.set(env.wind.x, 0, env.wind.y);
      wind.base = env.windStrength;
      wind.storm = W.stormy;
      wind.heavy = W.heavy;
      const t = env.time;
      const swell = 0.5 + 0.5 * Math.sin(t * 0.41) * Math.sin(t * 0.173 + 1.3) + 0.18 * Math.sin(t * 1.13 + 0.4);
      wind.gust = smoothstep(0.5, 0.95, swell) * (0.35 + 0.65 * W.stormy);
      // the heavy blizzard: a gale that never drops below a strong gust, and each front sweeping over the view (the
      // camera target) slams it to full for a second or two, so flags, pines, the scarf and the cabin thrash together
      if (W.heavy > 0.001) {
        const T = rig.target;
        const fr = mountainFrontAir(T.x, T.y, T.z, T.y + 2, view.fg.x * view.cosE, view.fg.z * view.cosE, view.sinE, wind.dir.x, wind.dir.z, frontDrift, FRONT_SPACING);
        wind.gust = Math.max(wind.gust, W.heavy * (0.45 + 0.55 * smoothstep(0.15, 0.7, fr)));
      }
      // a strong gust in the blizzard: world.emit('gust', strength) (footprints blow away, the yaks turn their backs)
      if (world?.emit && W.stormy > 0.5 && wind.gust > 0.6 && gustWas <= 0.6) world.emit('gust', wind.gust);
      gustWas = wind.gust;
      // (the squalls' drift wraps with their own period, so the composite's sines never see a huge argument)
      gustDrift = (gustDrift + dt * (6 + 9 * wind.gust) * (0.4 + 0.6 * W.stormy) * (1 + 0.7 * W.heavy)) % SQUALL_WRAP;
      // (the gust fronts race downwind at about 17 to 23 m/s; their drift wraps with their spacing)
      frontDrift = (frontDrift + dt * (17 + 6 * wind.gust)) % FRONT_SPACING;
      cloudDrift += dt * (0.5 + 1.2 * wind.base);

      // the aurora eases (a still being set up snaps it)
      const autoK = api.auroraAuto ? W.clear * smoothstep(0.55, 0.95, W.night) * (1 - 0.6 * W.cloudy) : 0;
      const goal = Math.max(aur.goal, autoK);
      if (cut || hourJump || !Number.isFinite(aur.rate)) aur.k = goal;
      else aur.k += Math.sign(goal - aur.k) * Math.min(Math.abs(goal - aur.k), dt * aur.rate);
      aur.shown = aur.k;
      {
        // the hems lower for the finale's whole view (eased; a cut or a preview snaps it), only zoomed out
        const hg = hemGoal(dt, cut);
        if (cut || hem.scrub) hem.k = hg;
        else hem.k += Math.sign(hg - hem.k) * Math.min(Math.abs(hg - hem.k), dt * AUR_HEM.rate);
        const e = hem.k * hem.k * (3 - 2 * hem.k);
        hem.low = e * (1 - smoothstep(5.5, 8, rig.ppu));
      }

      {
        // the clearing round the yeti eases in and out (a cut snaps it, so a still sees it settled)
        const yg = api.yetiClear ? ctx.modules?.life?.yeti?.rig?.group : null;
        const goal = yg && yg.visible ? smoothstep(0.3, 0.45, W.stormy) : 0;
        if (cut) yc.k = goal;
        else yc.k += Math.sign(goal - yc.k) * Math.min(Math.abs(goal - yc.k), dt * YETI_CLEAR.rate);
      }

      clouds.update(dt, { wind: env.wind, windStrength: env.windStrength, view, cut, scale: W.scale, land: W.land, viewOn: smoothstep(0.08, 0.2, W.land) });
      sea.update(dt, { wind: env.wind, windStrength: env.windStrength });
      readAir(dt);
      air.update(dt, AIR);
      // (look round 3, R3-S2) the gust fronts' sheets of streaks travel along the snow's direction on screen at its speed
      sheetDrift = (sheetDrift + dt * (air.speed || 0)) % 65536;
      // cloud shadows on the snow drift with the wind at the clouds' speed
      const cs = (0.35 + 1.15 * env.windStrength) * U.uCloudScale.value;
      shadowDrift.x -= env.wind.x * cs * dt;
      shadowDrift.y -= env.wind.y * cs * dt;
    },
    post(post) {
      readView();
      readWeather();
      const h = env.hour;
      const night = W.night;
      const st = U.uSunTint.value, sh = U.uShadeTint.value;
      CLOUD_U.uNight.value = night;
      CLOUD_U.uNightLift.value = 0.7 * U.uSnow.value;
      CLOUD_U.uSunset.value = Math.max(smoothstep(16.9, 18.3, h) * (1 - smoothstep(19.0, 19.9, h)), smoothstep(5.0, 5.9, h) * (1 - smoothstep(6.8, 7.8, h)));
      CLOUD_U.uFlash.value = 0;
      // (storm: any blizzard, the heavy one included; hv blends the blizzard's numbers towards the heavy one's)
      const storm = W.stormy, sleet = W.sleet, fog = W.fog, hv = W.hv;
      const dim = 1 - 0.06 * storm - 0.05 * sleet;
      // (look round 3, R3-S1) at dusk and at night the clouds were the brightest mass in a play frame. At dusk the sea
      // lies under the alpenglow's line, so it takes the blue shade the composite lays on the island below the line
      // (the ring clouds, up at the island's level, a little less of it); at night the moonlit cloud sits about a tone
      // under where it was, so its body is about the night's lit snow and only its caps a tone over it
      const kDu = smoothstep(16.8, 17.5, h) * (1 - smoothstep(19.2, 19.9, h)) * clamp(1 - 2.0 * U.uWeatherGrey.value);
      const nd = 1 - CLOUD_NIGHT_DIM * night;
      CLOUD_U.uGain.value.set(dim * nd, dim * nd, dim * 1.02 * nd);
      clouds.gain.set(dim * (1 - 0.1 * sleet) * nd, dim * (1 - 0.1 * sleet) * nd, dim * 1.02 * (1 - 0.09 * sleet) * nd);
      const dawn = smoothstep(4.7, 5.7, h) * (1 - smoothstep(7.4, 8.8, h));
      CLOUD_U.uSeaGain.value.setScalar(1 - 0.25 * dawn).lerp(CLOUD_DUSK, kDu);
      clouds.gain.multiply(tmpV2.setScalar(1).lerp(CLOUD_DUSK, 0.7 * kDu));
      clouds.material.uniforms.uShade.value.y = 0.16 + 0.12 * clamp(sleet + storm + 0.5 * W.cloudy) * (1 - night);
      clouds.material.uniforms.uShade.value.w = 0.1 + 0.08 * clamp(sleet + storm + 0.5 * W.cloudy) * (1 - night);
      U.uCloudOffset.value.copy(shadowDrift);

      // the cloud sea is skipped where the peak covers the whole view, and drawn only in the columns it can show in
      const seaClip = sea.material.uniforms.uSeaClip.value;
      sea.mesh.visible = !(api.seaSkip && seaHidden(seaClip));
      if (!api.seaSkip) seaClip.set(-1e9, 1e9);
      // (look round 3, R3-S1) the sea's big lobes split into heaps of smaller billows as the view zooms in (none in the
      // whole-peak view, fully from about ppu 10), so no lobe is wider than about a fifth of a play frame
      sea.material.uniforms.uSplit.value = smoothstep(6, 10, rig.ppu);
      clouds.sync({ view, coverage: W.coverage, land: W.land, grey: W.grey, scale: W.scale, viewOn: smoothstep(0.08, 0.2, W.land) });
      sea.setGrey(W.grey * 0.85);

      // ---- the blizzard: a whiteout (the fog colour and the sky go pale, a flat veil over everything, the distance fog
      // thickens so the far terraces fade), squalls drifting downwind on top (the composite's gusts), no stars ----
      // (look round 1) By day at play zoom the flat veil is thin and the whiteout grows with distance from the camera
      // target instead (the composite's uMtWhite): the 10 m round the mountaineer stay readable, the far terraces still
      // fade. The whole-peak view and the night keep the flat veil (the night blizzard already read right)
      const playK = smoothstep(6.5, 10, rig.ppu) * (1 - night);
      // (the heavy blizzard keeps its whiteout by distance at night as well: the murk swallows the distance at any hour)
      const playH = smoothstep(6.5, 10, rig.ppu);
      const playX = lerp(playK, playH, hv);
      if (storm > 0.001 && post.fogColor) {
        const wf = tmpV.copy(WHITE_DAY.fog).lerp(WHITE_NIGHT.fog, night);
        if (hv > 0) wf.lerp(tmpV2.copy(HEAVY_DAY.fog).lerp(HEAVY_NIGHT.fog, night), hv);
        post.fogColor.lerp(wf, lerp(0.85, 0.95, hv) * storm);
        // (look round 3, R3-S3) the Blizzard's whole-peak view by day was one flat grey wash (p10 0.43, no darks): its
        // flat veil and distance fog thin out there (0.2 and 0.85 were the night's, kept for the night and the play
        // view), so the cliffs keep their darks and the windows read; the squalls drifting across carry the storm
        const farV = lerp(FAR_STORM.veil, 0.14, night), farF = lerp(FAR_STORM.fog, 0.85, night);
        const veil = lerp(lerp(farV, 0.045, playK), lerp(0.3 - 0.08 * night, 0.07 + 0.03 * night, playH), hv);
        post.veil = (post.veil ?? 0) + (veil - (post.veil ?? 0)) * storm + 0.05 * wind.gust * storm * (1 - 0.7 * playX);
        post.fog = Math.max(post.fog ?? 0, lerp(lerp(farF, 0.4, playK), lerp(0.95, 0.55, playH), hv) * storm);
        if (post.skyTop) {
          const sk = 0.9 * storm + 0.08 * hv * storm;
          post.skyTop.lerp(skyMix(WHITE_DAY.top, WHITE_NIGHT.top, HEAVY_DAY.top, HEAVY_NIGHT.top, night, hv), sk);
          post.skyMid.lerp(skyMix(WHITE_DAY.mid, WHITE_NIGHT.mid, HEAVY_DAY.mid, HEAVY_NIGHT.mid, night, hv), sk);
          post.skyBottom.lerp(skyMix(WHITE_DAY.bot, WHITE_NIGHT.bot, HEAVY_DAY.bot, HEAVY_NIGHT.bot, night, hv), sk);
        }
        post.stars = (post.stars ?? 0) * (1 - storm);
        post.moon = (post.moon ?? 0) * (1 - storm);
      }
      // (the squalls: up to two levels in their cores, a tenth of the fog colour each at play zoom by day, so the fronts
      // read as pale bands drifting through without veiling the mountaineer; the heavy blizzard's run to two and a half)
      MOUNTAIN_U.uMtGust.value.set(storm * lerp(0.55 + 0.45 * wind.gust, 1.0 + 0.25 * wind.gust, hv), wind.dir.x, wind.dir.z, gustDrift);
      MOUNTAIN_U.uMtWhiteF.value.w = lerp(lerp(lerp(FAR_STORM.squall, 0.15, night), 0.1, playK), lerp(0.17, 0.12, playH), hv);
      // the heavy blizzard's gust fronts (three levels at a front's head) and the clearing round the mountaineer's lamp
      MOUNTAIN_U.uMtHeavy.value.set(W.heavy, W.heavy * 2.4, frontDrift, FRONT_SPACING);
      MOUNTAIN_U.uMtFrontC.value.copy(HEAVY_DAY.front).lerp(HEAVY_NIGHT.front, night);
      // (look round 3, R3-S2) the fronts' sheets of streaks: the snow's direction on screen (y up), their travel, and
      // their strength (a quarter less at night, so the court's warm windows keep the night)
      MOUNTAIN_U.uMtFrontS.value.set(air.dir.x, -air.dir.y, sheetDrift, 1 - 0.25 * night);
      {
        const lamp = ctx.modules?.characters?.mountaineer?.light?.('lamp');
        const on = lamp && lamp.on !== false && W.heavy > 0.001;
        if (on) MOUNTAIN_U.uMtLamp.value.set(lamp.pos.x, lamp.pos.y, lamp.pos.z, (lamp.radius || 4.5) * 1.25);
        else MOUNTAIN_U.uMtLamp.value.w = 0;
        // (look round 3, R3-S4) by day the clearing reads neutral beyond a small warm pool at his feet (at night the
        // lamp's warm pool is the point)
        MOUNTAIN_U.uMtLampN.value = on ? W.heavy * (1 - night) : 0;
      }
      {
        // the clearing round the yeti (his live state, read without allocating: life.yeti.st)
        const ys = api.yetiClear && yc.k > 0.001 && storm > 0.001 ? ctx.modules?.life?.yeti?.st : null;
        if (ys && Number.isFinite(ys.x)) {
          MOUNTAIN_U.uMtYeti.value.set(ys.x, ys.y + YETI_CLEAR.up, ys.z, YETI_CLEAR.r);
          MOUNTAIN_U.uMtYetiK.value = YETI_CLEAR.depth * yc.k;
        } else {
          MOUNTAIN_U.uMtYeti.value.w = 0;
          MOUNTAIN_U.uMtYetiK.value = 0;
        }
      }
      {
        // the whiteout by distance: clear for about 10 m round the target, full (72 % of the fog colour) by 52 m, a
        // metre behind the target counting 1.3 (the far terraces up the screen go first). The heavy blizzard's closes
        // in: clear for about 7 m, full (85 %, 76 % at night) by 36 m
        const T = rig.target;
        MOUNTAIN_U.uMtWhite.value.set(storm * playX, lerp(10, 7, hv), lerp(52, 36, hv), lerp(0.72, 0.85 - 0.09 * night, hv));
        MOUNTAIN_U.uMtWhiteT.value.set(T.x, T.y, T.z, 0.3);
        MOUNTAIN_U.uMtWhiteF.value.set(view.fg.x * view.cosE, -view.sinE, view.fg.z * view.cosE, MOUNTAIN_U.uMtWhiteF.value.w);
      }

      // ---- fog ("Cloud"): the cloud layer on the slopes carries it; above it the air is clearer, so the summit stands
      // out of the cloud. Snowfall, sleet and an overcast sky keep a thin low layer; dawn lays one in the hollows ----
      let cs = 0, ct = 0, cf = 0;
      const add = (s, top, floor) => { cs += s; ct += s * top; cf += s * floor; };
      const swellY = 3.5 * Math.sin(env.time * 0.021) + 1.5 * Math.sin(env.time * 0.057 + 1.1);
      // (fog's layer runs down into the cloud sea; the thin ones lie in the hollows with a floor 5 m under their top)
      // (a thin layer's floor is just under the landing's level: it lies on the island's top, never down the rim's
      // outer cliffs; fog's runs down into the cloud sea)
      const floor = G.lo - 0.3;
      add(fog * 1.0, G.lo + 10 + swellY, -200);
      add(W.snow * 0.3, G.lo + 3, floor);
      // (look round 1: thinner in sleet, so its streaks are not under a grey sheet)
      add(sleet * 0.22, G.lo + 3.5, floor);
      add(W.cloudy * 0.22, G.lo + 1.5, floor);
      add(dawn * (1 - storm) * 0.45 * (1 - fog), G.lo + 2.5, floor);
      const cloudK = Math.min(1, cs);
      MOUNTAIN_U.uMtCloud.value.set(cloudK, cs > 1e-4 ? ct / cs : 0, 7, cloudDrift);
      // a level's share of the cloud colour: thinner at play zoom, so the mountaineer stays readable in it
      MOUNTAIN_U.uMtCloudD.value.set(wind.dir.x, wind.dir.z, 0.035, 0.26 - 0.08 * smoothstep(8, 12, rig.ppu));
      MOUNTAIN_U.uMtCloudT.value.set(fog > 0.02 ? -200 : cs > 1e-4 ? cf / cs : -200, 0.06, 0.8, 0);
      {
        // a lit cloud body by day (in the hour's light, a little greyer in grey weather), moonlit at night
        const c = MOUNTAIN_U.uMtCloudCol.value;
        const lit = 0.55 + 0.45 * U.uSunAmt.value;
        c.set(CL_DAY.x * (0.4 + 0.6 * st.x) * lit, CL_DAY.y * (0.4 + 0.6 * st.y) * lit, CL_DAY.z * (0.4 + 0.6 * st.z) * lit);
        c.lerp(CL_NIGHT, night);
      }
      if (fog > 0.001 && post.fogColor) {
        post.veil = (post.veil ?? 0) + (0.035 - (post.veil ?? 0)) * fog;
        post.fog = (post.fog ?? 0) + (0.28 - (post.fog ?? 0)) * fog;
        post.mist = (post.mist ?? 0) * (1 - 0.6 * fog);
      }

      // ---- alpenglow: at dusk the line climbs from below the landing to over the summit as the sun sets; at dawn it
      // sinks from the summit down. Above it gold-pink on what faces the light, below it blue shade. Sunny skies only ----
      const kDusk = smoothstep(16.8, 17.5, h) * (1 - smoothstep(19.2, 19.9, h));
      // (look round 1, S4) the dawn line sinks slowly: at 6.2 h only the summit's top fifth is warm, at 6.5 h the upper
      // third, by 7 h it has reached the monastery's roofs and fades; below it the terraces sit in crisp blue shade
      const kDawn = smoothstep(4.9, 5.4, h) * (1 - smoothstep(6.9, 7.6, h));
      const span = G.hi - G.lo;
      const yDusk = G.lo - 0.35 * span + 1.5 * span * smoothstep(17.3, 19.25, h);
      const yDawn = G.hi + 0.1 * span - 0.75 * span * smoothstep(5.3, 7.4, h);
      const sunny = clamp(1 - 2.0 * U.uWeatherGrey.value);
      const ak = Math.max(kDusk, kDawn) * sunny;
      const ay = kDusk >= kDawn ? yDusk : yDawn;
      api.alpenglow.k = ak;
      api.alpenglow.y = ay;
      MOUNTAIN_U.uMtAlp.value.set(ak, ay, 0.5, 1.6);
      MOUNTAIN_U.uMtAlpW.value.copy(ALP_WARM);
      MOUNTAIN_U.uMtAlpC.value.copy(kDusk >= kDawn ? ALP_COOL : ALP_COOL_DAWN);
      if (kDawn > kDusk && post.fogColor) post.fogColor.lerp(DAWN_FOG, 0.55 * ak);

      // ---- the aurora ----
      const k = aur.shown;
      const kv = k * clamp(1 - 0.75 * clamp(W.grey));
      const azOff = (rig.azimuth / 90) * 310;
      MOUNTAIN_U.uMtAur.value.set(kv, env.time, azOff, kv * (0.1 + 0.9 * night) * 0.9);
      MOUNTAIN_U.uMtAurA.value.copy(AUR_A);
      MOUNTAIN_U.uMtAurB.value.copy(AUR_B);
      MOUNTAIN_U.uMtAurC.value.copy(AUR_C);
      MOUNTAIN_U.uMtAurH.value.set(lerp(AUR_HEM.base, AUR_HEM.low, hem.low), 0);
      {
        // (look round 2, R2-S3) its light on the ground: in close views (where no sky shows) narrower bands that drift
        // faster and stand further apart, and a stronger top light (about a tone on the moonlit snow), so a close shot
        // still sees green and violet light moving over the snow; the whole-peak view keeps its broad slow bands
        const zk = smoothstep(6, 14, rig.ppu);
        MOUNTAIN_U.uMtAurG.value.set(lerp(1, 3.4, zk), lerp(0.03, 0.075, zk), lerp(0.35, 0.12, zk), lerp(1, 0.45, zk));
        MOUNTAIN_U.uMtAurT.value.copy(AUR_T).lerp(AUR_T_CLOSE, zk);
      }
      if (kv > 0.001 && post.skyTop) {
        // opened before nightfall (the finale): the sky behind it darkens with it, and a few stars come out
        const dusk = kv * (1 - night) * 0.85;
        if (dusk > 0.001) {
          post.skyTop.lerp(AUR_SKY.top, dusk);
          post.skyMid.lerp(AUR_SKY.mid, dusk);
          post.skyBottom.lerp(AUR_SKY.bot, dusk);
          post.stars = Math.max(post.stars ?? 0, 0.6 * dusk);
        }
      }

      {
        // (look round 4, R4-S1) the clear daytime sky: a muted steel in flat tones from a lilac haze at the bank's top,
        // a few long thin streaks high up. Only between the morning and the afternoon light (dawn and dusk keep their
        // gradients), only in clear weather (grey skies are already grey; the blizzards set their own), never under an
        // aurora (the finale's dusk)
        const noon = smoothstep(7.3, 8.8, h) * (1 - smoothstep(15.6, 17.0, h));
        const ks = noon * clamp(1 - 1.6 * U.uWeatherGrey.value) * (1 - storm) * (1 - fog) * (1 - kv);
        const S = MOUNTAIN_U.uMtSky.value;
        S.x = ks;
        if (ks > 0.001) {
          const span = clamp(DAY_SKY_SPAN.perPPU * rig.ppu, DAY_SKY_SPAN.min, DAY_SKY_SPAN.max) / engine.low.h;
          S.set(ks, bankTop(), span, 1);
          MOUNTAIN_U.uMtSkyA.value.copy(DAY_SKY.top);
          MOUNTAIN_U.uMtSkyB.value.copy(DAY_SKY.mid);
          MOUNTAIN_U.uMtSkyC.value.copy(DAY_SKY.low);
          MOUNTAIN_U.uMtSkyH.value.copy(DAY_SKY.haze);
          MOUNTAIN_U.uMtSkyS.value.copy(DAY_SKY.streak);
        }
      }

      // particles take the light, but snow never vanishes at night (in the heavy blizzard's dark the floor sinks, so
      // the dense streaks drive through the murk instead of glittering over it)
      const fk = 1 - W.heavy * (0.13 + 0.29 * night);
      air.material.uniforms.uTint.value.set(Math.max(0.52 * fk, (st.x + sh.x) * 0.5), Math.max(0.58 * fk, (st.y + sh.y) * 0.5), Math.max(0.7 * fk, (st.z + sh.z) * 0.5));
    },
  };
  console.info(`[sky] built in ${Math.round(performance.now() - t0)} ms (${sea.count} sea puffs, ${G.crests.length} crests)`);
  return api;
}
