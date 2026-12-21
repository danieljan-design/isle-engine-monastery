#!/usr/bin/env node
// The Snow Monastery's walk test: walks every route of the plan (layout.js ROUTES: landing-gate, landing-springs,
// springs-monastery, courtyard, monastery-spur, spur-hollow, hollow-summit) start to end, then each one back, and
// reports where the walker snagged (stuck for over a second and a half), fell (dropped more than a riser in one
// step), stepped up too far (over 0.45 m), climbed too steeply (over 34 degrees measured over a metre), or stood far
// off the route's planned level.
//
// The walker is the hero when the scene has one (characters.js: app.controls.player, driven with real WASD key
// events, screen-relative, in simulated time), else a plain mover of radius 0.3 on world.move, world.walkable and
// world.standHeight (the ground plus the stairs, the bridge and any surface the modules add).
//
//   node scenes/monastery/walk-test.mjs                       every route, both ways
//   node scenes/monastery/walk-test.mjs --routes landing-gate,hollow-summit --mover plain --one-way
//   node scenes/monastery/walk-test.mjs --port 5187           another dev server
//
// Needs a dev server. Writes exports/review/monastery/walk-test.json.
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../../tools/cdp.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const flag = (n) => args.includes(`--${n}`);
const PORT = opt('port', '5197');
const ONLY = opt('routes', '');
const MOVER = opt('mover', 'auto'); // auto | hero | plain
const BOTH = !flag('one-way');
const Q = opt('q', '');

// the in-page walker: one route, one way, returns its findings
const WALKER = `(() => {
  const app = __isle.app, world = app.world, L = app.sceneApi.layout, rig = app.rig;
  const DT = 1 / 30;
  function keyFor(code, down) { window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code, key: code, bubbles: true })); }
  function hero() {
    const c = app.controls;
    return c && c.player && c.player.pos ? c : null;
  }
  window.__mwalk = (name, back, useHero) => {
    const R = L.ROUTES.find((r) => r.name === name);
    if (!R) return { route: name, error: 'no such route' };
    const pts = back ? R.pts.slice().reverse() : R.pts.slice();
    const out = { route: name + (back ? ' (back)' : ''), mover: useHero ? 'hero' : 'plain', points: pts.length, reached: 0, metres: 0, time: 0, snags: [], falls: [], stepUp: 0, stepDown: 0, ups: [], steep: [], off: [], done: false };
    const place = (x, z) => L.placeAt(x, z);
    let x = pts[0][0], z = pts[0][1];
    const c = hero();
    if (useHero && c) {
      c.setMode && c.setMode(c.list ? c.list[0] : (c.mode === 'camera' ? (c.modes ? c.modes[0] : 'mountaineer') : c.mode));
      const p = c.player;
      if (c.teleport) c.teleport(x, z); else { p.pos.x = x; p.pos.z = z; p.pos.y = world.standHeight(x, z); }
      __isle.tick(0.2);
    }
    let y = world.standHeight(x, z, world.heightAt(x, z) + 0.3);
    let target = 1, stall = 0, best = Infinity, held = new Set();
    const hist = []; // [x, z, y] each step, for the slope over a metre
    const o = { x: 0, z: 0 };
    let t = 0;
    while (target < pts.length && t < 400) {
      const [tx, tz] = pts[target];
      const dx = tx - x, dz = tz - z, d = Math.hypot(dx, dz);
      // a waypoint counts as reached within 0.5 m, or once the walker is past it along the next leg
      let past = false;
      if (target + 1 < pts.length && d < 1.0) {
        const nx = pts[target + 1][0] - tx, nz = pts[target + 1][1] - tz;
        past = (x - tx) * nx + (z - tz) * nz > 0;
      }
      if (d < 0.5 || past) { target++; out.reached = target - 1; best = Infinity; stall = 0; continue; }
      // look a little ahead along the route so corners are rounded a little, as a walker would
      let ax = dx / d, az = dz / d;
      if (d < 1.0 && target + 1 < pts.length) {
        const nx = pts[target + 1][0] - tx, nz = pts[target + 1][1] - tz, nl = Math.hypot(nx, nz) || 1;
        const k = (1 - d / 1.0) * 0.45;
        ax = ax * (1 - k) + (nx / nl) * k; az = az * (1 - k) + (nz / nl) * k;
        const al = Math.hypot(ax, az) || 1; ax /= al; az /= al;
      }
      let nxp, nzp, ny;
      if (useHero && c) {
        const { fwd, right } = rig.groundAxes();
        const f = ax * fwd.x + az * fwd.z, r = ax * right.x + az * right.z;
        const want = new Set();
        if (f > 0.38) want.add('KeyW'); else if (f < -0.38) want.add('KeyS');
        if (r > 0.38) want.add('KeyD'); else if (r < -0.38) want.add('KeyA');
        for (const k of held) if (!want.has(k)) keyFor(k, false);
        for (const k of want) if (!held.has(k)) keyFor(k, true);
        held = want;
        __isle.tick(DT);
        nxp = c.player.pos.x; nzp = c.player.pos.z; ny = c.player.pos.y;
      } else {
        const sp = 1.6 * DT;
        world.move(x, z, x + ax * sp, z + az * sp, 0.3, o);
        nxp = o.x; nzp = o.z;
        ny = world.standHeight(nxp, nzp, y);
      }
      const step = ny - y;
      if (step > out.stepUp) out.stepUp = step;
      if (step < out.stepDown) out.stepDown = step;
      if (step > 0.45) out.ups.push({ x: +nxp.toFixed(2), z: +nzp.toFixed(2), up: +step.toFixed(2), place: place(nxp, nzp) });
      if (step < -0.6) out.falls.push({ x: +nxp.toFixed(2), z: +nzp.toFixed(2), drop: +(-step).toFixed(2), place: place(nxp, nzp) });
      out.metres += Math.hypot(nxp - x, nzp - z);
      x = nxp; z = nzp; y = ny;
      hist.push([x, z, y]);
      // the climb over the last metre walked
      for (let i = hist.length - 2; i >= 0; i--) {
        const h = hist[i], run = Math.hypot(x - h[0], z - h[1]);
        if (run >= 1.0) {
          const deg = Math.atan2(Math.abs(y - h[2]), run) * 180 / Math.PI;
          if (deg > 34 && (!out.steep.length || Math.hypot(out.steep[out.steep.length - 1].x - x, out.steep[out.steep.length - 1].z - z) > 2)) out.steep.push({ x: +x.toFixed(2), z: +z.toFixed(2), deg: +deg.toFixed(1), place: place(x, z) });
          break;
        }
      }
      if (hist.length > 90) hist.shift();
      // off the planned level (on a route, the walker stands within 0.5 m of the route's profile)
      const p = L.pathAt(x, z);
      if (p.d < p.w * 0.6 && !p.onBridge && Math.abs(y - p.y) > 0.55 && out.off.length < 12) out.off.push({ x: +x.toFixed(2), z: +z.toFixed(2), y: +y.toFixed(2), plan: +p.y.toFixed(2), path: p.name });
      // stuck?
      const dn = Math.hypot(tx - x, tz - z);
      if (dn < best - 0.05) { best = dn; stall = 0; } else stall += DT;
      if (stall > 1.5) {
        out.snags.push({ at: target, x: +x.toFixed(2), z: +z.toFixed(2), y: +y.toFixed(2), to: [tx, tz], place: place(x, z) });
        // put the walker on the waypoint and go on
        x = tx; z = tz; y = world.standHeight(x, z, world.heightAt(x, z) + 0.3);
        if (useHero && c) { if (c.teleport) c.teleport(x, z); else { c.player.pos.x = x; c.player.pos.z = z; c.player.pos.y = y; } }
        target++; best = Infinity; stall = 0;
      }
      t += DT;
    }
    for (const k of held) keyFor(k, false);
    out.time = +t.toFixed(1);
    out.metres = +out.metres.toFixed(1);
    out.stepUp = +out.stepUp.toFixed(2);
    out.stepDown = +out.stepDown.toFixed(2);
    out.done = target >= pts.length;
    out.reached = Math.min(target, pts.length - 1);
    return out;
  };
  return 'ok';
})()`;

const c = await launch({ width: 1280, height: 720 });
const report = { when: new Date().toISOString(), port: PORT, runs: [] };
try {
  await c.goto(`http://localhost:${PORT}/?shot=1&scene=monastery${Q ? '&' + Q : ''}`, 200);
  await c.evaluate(`new Promise((res, rej) => { const t = Date.now(); (function poll() { if (window.__isle && window.__isle.app.sceneApi) return window.__isle.ready().then(res); if (Date.now() - t > 60000) return rej(new Error('no scene after 60 s')); setTimeout(poll, 50); })(); })`, 90000);
  await c.evaluate(`__isle.hold(true)`);
  await c.evaluate(WALKER);
  const hasHero = JSON.parse(await c.evaluate(`JSON.stringify(!!(__isle.app.controls && __isle.app.controls.player && __isle.app.controls.player.pos))`));
  const useHero = MOVER === 'hero' || (MOVER === 'auto' && hasHero);
  report.mover = useHero ? 'hero' : 'plain';
  const routes = JSON.parse(await c.evaluate(`JSON.stringify(__isle.app.sceneApi.layout.ROUTES.map((r) => r.name))`)).filter((r) => !ONLY || ONLY.split(',').includes(r));
  console.log(`walker: ${report.mover}${hasHero ? '' : ' (no hero in the scene)'}; routes: ${routes.join(', ')}`);
  for (const r of routes) {
    for (const back of BOTH ? [false, true] : [false]) {
      const res = JSON.parse(await c.evaluate(`JSON.stringify(__mwalk(${JSON.stringify(r)}, ${back}, ${useHero}))`, 300000));
      report.runs.push(res);
      console.log(
        `${res.route.padEnd(26)} ${res.done ? 'done    ' : 'NOT DONE'} ${res.reached}/${res.points - 1} pts, ${res.metres} m in ${res.time} s` +
          `, snags ${res.snags.length}, falls ${res.falls.length}, steps +${res.stepUp} ${res.stepDown}, too tall ${res.ups.length}, too steep ${res.steep.length}, off ${res.off.length}`,
      );
      for (const s of res.snags) console.log(`    snag at point ${s.at} (${s.x}, ${s.z}) y ${s.y} -> (${s.to}) ${s.place}`);
      for (const f of res.falls) console.log(`    fall ${f.drop} m at (${f.x}, ${f.z}) ${f.place}`);
      for (const u of res.ups.slice(0, 4)) console.log(`    step up ${u.up} m at (${u.x}, ${u.z}) ${u.place}`);
      for (const s of res.steep.slice(0, 4)) console.log(`    steep ${s.deg} deg at (${s.x}, ${s.z}) ${s.place}`);
      for (const o of res.off.slice(0, 3)) console.log(`    off the plan: y ${o.y} vs ${o.plan} at (${o.x}, ${o.z}) on ${o.path}`);
    }
  }
  const bad = report.runs.reduce((n, r) => n + r.snags.length + r.falls.length + r.ups.length + r.steep.length + (r.done ? 0 : 1), 0);
  console.log(bad ? `${bad} problems` : 'all routes walk clean');
  report.problems = bad;
} catch (e) {
  console.error('WALK TEST FAILED:', e.message);
  process.exitCode = 1;
} finally {
  const bad = c.logs.filter((l) => /error|exception/i.test(l) && !/favicon/i.test(l));
  report.console = bad;
  if (bad.length) console.log('console:\n  ' + bad.slice(0, 20).join('\n  '));
  else console.log('console clean');
  mkdirSync(path.join(ROOT, 'exports/review/monastery'), { recursive: true });
  writeFileSync(path.join(ROOT, 'exports/review/monastery/walk-test.json'), JSON.stringify(report, null, 1));
  await c.close();
}
