#!/usr/bin/env node
// Render check: open the engine in headless Chrome, wait until the scene is ready, optionally run
// some JS (set the hour, move the camera...), and save a PNG. Prints console errors and stats.
//
//   node tools/shot.mjs --out exports/review/day.png
//   node tools/shot.mjs --q "scene=homestead&hour=21" --eval "__isle.set({ x: 4, z: 2, ppu: 24 })" --out exports/review/night.png
//   node tools/shot.mjs --multi '[{"eval":"__isle.set({hour:7})","out":"exports/review/a.png"},{"eval":"__isle.set({hour:19})","out":"exports/review/b.png"}]'
//
// Repeatable stills (Crypt look round 2). With the world held from the page's first frame (window.__isleCapture, as
// tools/capture.mjs sets it) and a seeded Math.random, nothing steps but this tool's own advances, so the same URL,
// the same calls and the same seconds advanced give the same frame, run after run. This is the default for
// ?scene=crypt (the island keeps its live loop, as before); --hold forces it for any scene, --live turns it off.
// While held, a shot's "wait" moves nothing: step with --advance (once, after the page is ready; 0.5 s by default
// when held, so the first flames and the camera have settled) and with a shot's own "advance".
//
//   --file shots.json     the --multi list from a file (no shell quoting)
//   --stat                print each frame's luminance (mean, p10, p90; Rec. 709 on sRGB, every pixel)
//   a shot may carry "w" and "h" (the window, for a 4:5 frame in the same run) and "advance" (seconds)
//
// Needs the dev server: python3 tools/serve.py (port 5197).
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from './cdp.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const flag = (name) => args.includes(`--${name}`);

const w = parseInt(opt('w', '1600'), 10);
const h = parseInt(opt('h', '900'), 10);
const scale = parseFloat(opt('scale', '1'));
const q = opt('q', 'scene=homestead');
// ISLE_PORT picks another dev server port
const url0 = opt('url', `http://localhost:${process.env.ISLE_PORT || 5197}/?shot=1&${q}`);
// the crypt's stills were framed with the heroes at their design speeds (pace 1); play runs at pace 2. Ask for
// another with pace=N in the query.
const url = /(^|[?&])scene=crypt(&|$)/.test(url0.split('?').pop()) && !/[?&]pace=/.test(url0) ? `${url0}&pace=1` : url0;
const waitMs = parseInt(opt('wait', '400'), 10);
// held from the first frame: the default for the crypt, never for the island unless asked
const hold = flag('live') ? false : flag('hold') || /(^|[?&])scene=crypt(&|$)/.test(url.split('?').pop());
const advance = parseFloat(opt('advance', hold ? '0.5' : '0'));
const shots = opt('file') ? JSON.parse(readFileSync(opt('file'), 'utf8')) : opt('multi') ? JSON.parse(opt('multi')) : [{ eval: opt('eval', ''), out: opt('out', 'exports/review/shot.png') }];

// what runs in the page before any of its own scripts when held: the capture flag app.js reads at boot (the live loop
// idles from the first frame) and a seeded Math.random (mulberry32, as tools/capture/boot.js)
const HOLD_BOOT = `(() => {
  window.__isleCapture = true;
  let a = ${parseInt(opt('seed', '1'), 10) >>> 0 || 1};
  Math.random = function random() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
})();`;
// luminance of a PNG (base64), measured in the page on a canvas of its own (the world is not touched)
const STAT_JS = (b64) => `(async () => {
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = 'data:image/png;base64,${b64}'; });
  const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height;
  const g = cv.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, img.width, img.height).data;
  const hist = new Uint32Array(1001); let sum = 0; const n = d.length / 4;
  for (let i = 0; i < d.length; i += 4) { const l = (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255; sum += l; hist[Math.round(l * 1000)]++; }
  const pct = (p) => { let c = 0; for (let k = 0; k <= 1000; k++) { c += hist[k]; if (c >= p * n) return k / 1000; } return 1; };
  return JSON.stringify({ mean: +(sum / n).toFixed(3), p10: pct(0.1), p90: pct(0.9) });
})()`;

const c = await launch({ width: w, height: h, scale });
let failed = false;
try {
  const t0 = Date.now();
  if (hold) await c.send('Page.addScriptToEvaluateOnNewDocument', { source: HOLD_BOOT });
  await c.goto(url, 200);
  await c.evaluate(`new Promise((res, rej) => {
    const t = Date.now();
    (function poll() {
      if (window.__isle) return window.__isle.ready().then(res);
      if (Date.now() - t > 60000) return rej(new Error('no __isle after 60 s'));
      setTimeout(poll, 50);
    })();
  })`, 90000);
  const tReady = Date.now() - t0;
  if (advance > 0) await c.evaluate(`__isle.advance(${advance})`);
  let cw = w, ch = h;
  for (const s of shots) {
    const sw = s.w ?? w, sh = s.h ?? h;
    if (sw !== cw || sh !== ch) {
      // another window for this shot (a 4:5 frame beside a 16:9 one): the page's resize handler refits the canvas
      await c.send('Emulation.setDeviceMetricsOverride', { width: sw, height: sh, deviceScaleFactor: scale, mobile: false });
      await c.evaluate(`new Promise((r) => { window.dispatchEvent(new Event('resize')); setTimeout(r, 60); })`);
      cw = sw;
      ch = sh;
    }
    if (s.eval) await c.evaluate(`(async () => { ${s.eval} })()`, s.timeout ?? 120000);
    if (!hold) await c.sleep(s.wait ?? waitMs);
    if (s.advance) await c.evaluate(`__isle.advance(${s.advance})`);
    if (!s.out) continue; // a step with no picture (set-up between frames)
    await c.evaluate(`__isle.render()`);
    const data = await c.screenshot();
    const out = path.resolve(ROOT, s.out);
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, Buffer.from(data, 'base64'));
    const st = flag('stat') ? ' ' + (await c.evaluate(STAT_JS(data))) : '';
    console.log(`saved ${path.relative(ROOT, out)}${st}`);
  }
  const stats = await c.evaluate(`JSON.stringify(__isle.stats())`);
  console.log(`ready in ${tReady} ms; stats ${stats}`);
} catch (e) {
  failed = true;
  console.error('SHOT FAILED:', e.message);
} finally {
  const bad = c.logs.filter((l) => /error|exception|warn/i.test(l) && !/favicon|DevTools|GPU stall|Automatic fallback/i.test(l));
  if (bad.length) console.log('console:\n  ' + bad.slice(0, 40).join('\n  '));
  if (flag('logs')) console.log('all logs:\n  ' + c.logs.join('\n  '));
  await c.close();
  if (failed) process.exitCode = 1;
}
