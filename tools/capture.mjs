#!/usr/bin/env node
// X capture: pixel-perfect stills and deterministic videos of the island, from shot scripts in tools/capture/shots/.
// How to write a shot and every option: docs/CAPTURE.md.
//
//   node tools/capture.mjs farm-morning-pan              # a shot file -> exports/x/videos/<name>.mp4 (or stills/<name>.png)
//   node tools/capture.mjs farm-morning-pan --frames 30  # a quick test of the first second
//   node tools/capture.mjs farm-morning-pan --still --at 4 --size wide-4k   # a 3840x2160 PNG of second 4
//   node tools/capture.mjs --all                         # every shot file
//   node tools/capture.mjs --check exports/x/videos/<name>.mp4   # play it back in Chrome: duration, size, frames
//   node tools/capture.mjs --sheet                       # contact sheet of exports/x/stills -> exports/x/stills-sheet.png
//   node tools/capture.mjs --list                        # shots and sizes
//   node tools/capture.mjs 'monastery-*'                 # the Snow Monastery's promo clips -> exports/x/monastery/
//   node tools/capture.mjs crypt-06-snow-oculus --draft  # a cheap full-length test of one, with its contact sheet
//   node tools/capture.mjs --contact <file.mp4>          # a contact sheet of any MP4, its brightness and sudden changes
//
// Needs the dev server (python3 tools/serve.py, port 5197). Headless Chrome does everything: the island renders
// frame by frame on a virtual clock (tools/capture/boot.js + runtime.js), H.264 comes from WebCodecs and the MP4 from a
// pinned mp4-muxer on cdn.jsdelivr.net. Nothing to install.
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launch } from './cdp.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = path.join(ROOT, 'tools', 'capture', 'shots');
const OUT = path.join(ROOT, 'exports', 'x');
const REVIEW = path.join(ROOT, 'exports', 'review');
const BASE = `http://localhost:${process.env.ISLE_PORT || 5197}`; // ISLE_PORT picks another dev server

/** X-friendly sizes. px = output pixels per art pixel (the art pixel is 2 CSS px, so the device scale is px / 2). */
export const SIZES = {
  square: { w: 2160, h: 2160, px: 4 }, // stills: art 540 x 540
  'square-1080': { w: 1080, h: 1080, px: 2 }, // videos and stills: art 540 x 540
  'wide-4k': { w: 3840, h: 2160, px: 4 }, // stills: art 960 x 540
  wide: { w: 1920, h: 1080, px: 2 }, // videos and stills: art 960 x 540
  portrait: { w: 1080, h: 1350, px: 2 }, // stills: art 540 x 675
  'x-4x5': { w: 1080, h: 1350, px: 2 }, // videos and stills, X's 4:5 (the Crypt's promo clips): art 540 x 675
};

// ---- arguments ----------------------------------------------------------------------------------------
const args = process.argv.slice(2);
const VALUED = new Set(['size', 'px', 'fps', 'duration', 'mbps', 'name', 'at', 'frames', 'hud', 'path', 'check', 'seed', 'warmup', 'hw', 'qp', 'trace', 'keep', 'only', 'outdir', 'date', 'contact', 'to', 'lead']);
const opts = {};
const names = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a.startsWith('--')) {
    const k = a.slice(2);
    if (VALUED.has(k)) opts[k] = args[++i];
    else opts[k] = true;
  } else names.push(a);
}

const log = (...m) => console.log(...m);
const rel = (p) => path.relative(ROOT, p);

// ---- shots --------------------------------------------------------------------------------------------
function shotFile(name) {
  const cands = [name, path.join(SHOTS, name), path.join(SHOTS, `${name}.mjs`), path.join(SHOTS, `${name}.js`), path.join(SHOTS, `${name}.json`)];
  for (const c of cands) {
    const p = path.resolve(ROOT, c);
    if (existsSync(p) && statSync(p).isFile()) return p;
  }
  throw new Error(`no shot "${name}" (looked in ${rel(SHOTS)})`);
}
async function loadShots(file) {
  let data;
  if (file.endsWith('.json')) data = JSON.parse(readFileSync(file, 'utf8'));
  else data = (await import(pathToFileURL(file).href + `?t=${Date.now()}`)).default;
  const list = Array.isArray(data) ? data : [data];
  const base = path.basename(file).replace(/\.(mjs|js|json)$/, '');
  let shots = list.map((s, i) => ({ ...s, name: s.name || (list.length > 1 ? `${base}-${i + 1}` : base) }));
  if (opts.only) {
    const want = String(opts.only).split(',');
    shots = shots.filter((s) => want.includes(s.name));
    if (!shots.length) throw new Error(`no shot named ${opts.only} in ${rel(file)}`);
  }
  return shots.map((s, i) => Object.defineProperties(s, { index: { value: i }, count: { value: shots.length } }));
}

/** H.264 High profile at the lowest level that fits the size, frame rate and bitrate */
function avcCodec(w, h, fps, bitrate) {
  const LEVELS = [
    [0x1f, 3600, 108000, 14000],
    [0x20, 5120, 216000, 20000],
    [0x28, 8192, 245760, 20000],
    [0x29, 8192, 245760, 50000],
    [0x2a, 8704, 522240, 50000],
    [0x32, 22080, 589824, 135000],
    [0x33, 36864, 983040, 240000],
    [0x34, 36864, 2073600, 240000],
  ];
  const fs = Math.ceil(w / 16) * Math.ceil(h / 16);
  for (const [lv, maxFs, maxMbps, maxBr] of LEVELS) {
    if (fs <= maxFs && fs * fps <= maxMbps && bitrate <= maxBr * 1250) return `avc1.6400${lv.toString(16).padStart(2, '0')}`;
  }
  return 'avc1.640034';
}

function normalize(raw) {
  const s = { ...raw };
  const kind = opts.still ? 'still' : s.kind || (s.duration ? 'video' : 'still');
  const sizeKey = opts.size || s.size || (kind === 'video' ? 'wide' : 'wide-4k');
  let size = SIZES[sizeKey];
  if (!size) {
    const m = /^(\d+)x(\d+)$/.exec(String(sizeKey));
    if (!m) throw new Error(`${s.name}: unknown size "${sizeKey}" (presets: ${Object.keys(SIZES).join(', ')}, or WxH)`);
    const w = +m[1];
    const h = +m[2];
    size = { w, h, px: h >= 2160 ? 4 : 2 };
  }
  const w = size.w;
  const h = size.h;
  const px = parseInt(opts.px ?? s.px ?? size.px, 10);
  if (!(px >= 2) || w % px || h % px)
    throw new Error(`${s.name}: ${w}x${h} does not divide into whole ${px} px art pixels; pick px so it divides both sides (2, 3, 4...)`);
  const dpr = px / 2;
  const fps = parseFloat(opts.fps ?? s.fps ?? 30);
  const duration = parseFloat(opts.duration ?? s.duration ?? 6);
  // --still on a video shot takes its poster frame (the shot's `poster`, seconds) unless --at names another moment
  const at = parseFloat(opts.at ?? (opts.still && s.poster !== undefined ? s.poster : s.at) ?? 0);
  const hud = opts.hud !== undefined ? opts.hud === 'on' || opts.hud === true : !!s.hud;
  const tl = s.timeline || [];
  const usesCursor = !!s.start?.cursor || tl.some((e) => e && ('cursor' in e || 'move' in e || 'click' in e));
  const capPath = opts.path || (hud || usesCursor ? 'screen' : 'canvas');
  // --draft: a cheap full-length test render (6 Mbps unless --mbps says otherwise), kept apart from the finals
  const mbps = parseFloat(opts.mbps ?? (opts.draft ? 6 : s.mbps) ?? 0);
  // as high as X takes (25 Mbps): dithered pixel art is hard on H.264 (1080p30 lands at 25 Mbps, a square 1080 at 14)
  const bitrate = Math.round(mbps > 0 ? mbps * 1e6 : Math.min(25e6, Math.max(8e6, w * h * fps * 0.4)));
  const frames = kind === 'video' ? Math.round(duration * fps) : Math.round(at * fps) + 1;
  const q = new URLSearchParams({ scene: 'homestead', skip: 'sound' });
  for (const [k, v] of Object.entries(s.url || {})) {
    if (v === null || v === false || v === '') q.delete(k);
    else q.set(k, String(v));
  }
  if (!hud) q.set('shot', '1');
  const name = opts.name ? (raw.count > 1 ? `${opts.name}-${raw.index + 1}` : opts.name) : s.name;
  // where the file goes: --outdir, else a draft's folder, else the shot's own `outDir` (the Crypt's clips land in
  // exports/x/crypt), else exports/x/videos or exports/x/stills as before
  const dir = opts.outdir ? opts.outdir : opts.draft ? s.draftDir || 'exports/review/drafts' : s.outDir || null;
  return {
    ...s,
    name,
    kind,
    size: sizeKey,
    w,
    h,
    px,
    dpr,
    cssW: (w * 2) / px,
    cssH: (h * 2) / px,
    fps,
    duration,
    at,
    frames: opts.frames ? Math.min(frames, parseInt(opts.frames, 10)) : frames,
    hud,
    path: capPath,
    bitrate,
    codec: avcCodec(w, h, fps, bitrate),
    hw: opts.hw ? `prefer-${opts.hw}` : s.hw,
    qp: opts.qp !== undefined ? parseInt(opts.qp, 10) : s.qp,
    seed: opts.seed !== undefined ? parseInt(opts.seed, 10) : s.seed === undefined ? 1 : s.seed,
    date: opts.date ? Date.parse(opts.date) : s.date ? Date.parse(s.date) : null, // pinned calendar day (boot.js)
    warmup: opts.warmup !== undefined ? parseFloat(opts.warmup) : s.warmup,
    url: `${BASE}/?${q.toString()}`,
    encode: kind === 'video',
    // --outdir sends the files somewhere else (the island pixel check uses it, so its renders stay out of exports/x)
    out: dir
      ? path.join(path.resolve(ROOT, dir), `${name}.${kind === 'video' ? 'mp4' : 'png'}`)
      : kind === 'video' ? path.join(OUT, 'videos', `${name}.mp4`) : path.join(OUT, 'stills', `${name}.png`),
    ownDir: !!dir,
    // seconds the timeline runs before frame 0 (entries with a negative `at` play in it; nothing is drawn or encoded)
    lead: Math.max(0, parseFloat(opts.lead ?? s.lead ?? 0) || 0),
    // where the check frames go (default exports/review)
    review: s.reviewDir ? path.resolve(ROOT, s.reviewDir) : REVIEW,
  };
}

/** functions in a shot travel to the page as source text */
function pack(v) {
  if (typeof v === 'function') return { __fn: v.toString() };
  if (Array.isArray(v)) return v.map(pack);
  if (v && typeof v === 'object') {
    const o = {};
    for (const k of Object.keys(v)) o[k] = pack(v[k]);
    return o;
  }
  return v;
}

// ---- input ----------------------------------------------------------------------------------------------
const KEYS = {
  Space: [' ', 32], Tab: ['Tab', 9], Escape: ['Escape', 27], Enter: ['Enter', 13], BracketLeft: ['[', 219], BracketRight: [']', 221],
  Comma: [',', 188], Period: ['.', 190], Equal: ['=', 187], Minus: ['-', 189], ArrowUp: ['ArrowUp', 38], ArrowDown: ['ArrowDown', 40],
  ArrowLeft: ['ArrowLeft', 37], ArrowRight: ['ArrowRight', 39], ShiftLeft: ['Shift', 16],
};
function keyOf(code, shift) {
  if (/^Key[A-Z]$/.test(code)) return { key: shift ? code[3] : code[3].toLowerCase(), vk: code.charCodeAt(3) };
  if (/^Digit[0-9]$/.test(code)) return { key: code[5], vk: 48 + Number(code[5]) };
  const k = KEYS[code];
  if (!k) throw new Error(`unknown key code ${code}`);
  return { key: k[0], vk: k[1] };
}
async function dispatch(c, a) {
  if (a.type === 'move') await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: a.x, y: a.y, button: 'none', buttons: 0 });
  else if (a.type === 'down') await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: a.x, y: a.y, button: 'left', buttons: 1, clickCount: 1 });
  else if (a.type === 'up') await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: a.x, y: a.y, button: 'left', buttons: 0, clickCount: 1 });
  else if (a.type === 'key') {
    const { key, vk } = keyOf(a.code, a.shift);
    const modifiers = a.shift ? 8 : 0;
    await c.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', code: a.code, key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers });
    await c.send('Input.dispatchKeyEvent', { type: 'keyUp', code: a.code, key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers });
  }
}

// ---- one shot -------------------------------------------------------------------------------------------
// Chrome sessions still open, closed on Ctrl+C, a kill or a closed pipe (no stray headless Chrome left behind)
const OPEN = new Set();
let quitting = false;
async function quit(code) {
  if (quitting) return;
  quitting = true;
  for (const c of OPEN) await c.close().catch(() => {});
  process.exit(code);
}
process.on('SIGINT', () => quit(130));
process.on('SIGTERM', () => quit(143));
process.on('SIGHUP', () => quit(129));
process.stdout.on('error', (e) => {
  if (e.code === 'EPIPE') quit(0);
});

async function openSession(s) {
  const boot = readFileSync(path.join(ROOT, 'tools', 'capture', 'boot.js'), 'utf8').replace('const CFG = {}; /*CFG*/', `const CFG = ${JSON.stringify({ seed: s.seed, date: s.date })};`);
  const c = await launch({ width: s.cssW, height: s.cssH, scale: s.dpr });
  OPEN.add(c);
  await c.send('Page.addScriptToEvaluateOnNewDocument', { source: boot });
  await c.goto(s.url, 100);
  await c.evaluate(
    `new Promise((res, rej) => { const t = Date.now(); (function poll() { if (window.__isle) return window.__isle.ready().then(res); if (Date.now() - t > 90000) return rej(new Error('no __isle after 90 s')); setTimeout(poll, 50); })(); })`,
    120000,
  );
  await c.evaluate(`import('/tools/capture/runtime.js').then((m) => m.install())`);
  return c;
}

function savePng(file, b64) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, Buffer.from(b64, 'base64'));
}

async function runShot(s) {
  const t0 = Date.now();
  log(`\n${s.name}: ${s.kind} ${s.w}x${s.h}, ${s.px} px per art pixel (art ${s.w / s.px}x${s.h / s.px}), ${s.kind === 'video' ? `${s.frames} frames at ${s.fps} fps, ${(s.bitrate / 1e6).toFixed(1)} Mbps ${s.codec}, ` : ''}${s.path} path${s.hud ? ', HUD on' : ''}`);
  const c = await openSession(s);
  let ok = false;
  try {
    const shotData = pack({ ...s, out: undefined });
    const info = await c.evaluate(`__cap.setup(${JSON.stringify(shotData)})`, 180000);
    const tReady = Date.now() - t0;
    log(`  ready in ${(tReady / 1000).toFixed(1)} s (canvas ${info.w}x${info.h}, art ${info.w / info.ps}x${info.h / info.ps}, page ${info.css.join('x')} at ${info.dpr}x)`);
    if (info.errors?.length) log(`  setup notes:\n    ${info.errors.join('\n    ')}`);
    const capObj = (await c.send('Runtime.evaluate', { expression: 'window.__cap', returnByValue: false })).result.objectId;
    const call = async (decl, params) => {
      const r = await c.send('Runtime.callFunctionOn', { objectId: capObj, functionDeclaration: decl, arguments: params.map((value) => ({ value })), awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };

    const N = s.frames;
    // frames kept as PNGs (first, middle, last, or --keep 0,90,200) to compare with what the MP4 decodes to
    s.keepList = s.kind !== 'video' ? [] : opts.keep ? String(opts.keep).split(',').map((v) => Math.min(N - 1, Math.max(0, parseInt(v, 10)))) : [0, Math.floor(N / 2), N - 1];
    const keep = new Set(s.keepList);
    const tLoop = Date.now();
    let lastLog = tLoop;
    for (let k = 0; k < N; k++) {
      const inputs = await c.evaluate(`__cap.plan(${k})`);
      for (const a of inputs) await dispatch(c, a);
      const last = k === N - 1;
      const canvasKeep = keep.has(k) && s.path === 'canvas';
      const r = await c.evaluate(`__cap.frame(${k}, { keep: ${canvasKeep}, encode: ${s.encode} })`, 120000);
      if (canvasKeep && r.png) savePng(path.join(s.review, `capture-${s.name}-src-f${k}.png`), r.png.split(',')[1]);
      if (s.kind === 'still' && last) {
        const shot = await c.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
        savePng(s.out, shot.data);
      } else if (s.encode && s.path === 'screen') {
        const shot = await c.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true, captureBeyondViewport: false });
        if (keep.has(k)) savePng(path.join(s.review, `capture-${s.name}-src-f${k}.png`), shot.data);
        await call('function (b, k) { return this.addPng(b, k); }', [shot.data, k]);
      }
      if (opts.trace && k % parseInt(opts.trace, 10) === 0) {
        const st = await c.evaluate(`__cap.state()`);
        const p = (o) => (o ? `${o.x.toFixed(2)},${o.y.toFixed(2)},${o.z.toFixed(2)}${o.air ? ' air' : ''}` : '-');
        const who = st.heroes ? Object.entries(st.heroes).map(([n, o]) => `${n} ${p(o)}`).join('  ') : `cat ${p(st.cat)}  farmer ${p(st.farmer)}`;
        log(`  t ${(k / s.fps).toFixed(2)}  hour ${st.hour.toFixed(2)} ${st.weather} s${st.season}  mode ${st.mode}  cam ${st.cam.x.toFixed(2)},${st.cam.z.toFixed(2)} ppu ${st.cam.ppu.toFixed(1)} az ${st.cam.az.toFixed(0)}  ${who}${st.cursor ? `  cursor ${st.cursor.x.toFixed(0)},${st.cursor.y.toFixed(0)}` : ''}${st.hud ? `  hud ${st.hud.open || '-'}${st.hud.away ? ' away' : ''}` : ''}${st.panel ? ` (opacity ${st.panel.opacity.toFixed(3)} ${st.panel.transform})` : ''}`);
      }
      if (Date.now() - lastLog > 5000) {
        lastLog = Date.now();
        log(`  frame ${k + 1}/${N} (${((k + 1) / ((Date.now() - tLoop) / 1000)).toFixed(1)} fps)`);
      }
    }
    const loopS = (Date.now() - tLoop) / 1000;
    if (s.kind === 'video') {
      const fin = await c.evaluate(`__cap.finish()`, 180000);
      const parts = [];
      for (let i = 0; i < fin.chunks; i++) parts.push(Buffer.from(await c.evaluate(`__cap.chunk(${i})`), 'base64'));
      const buf = Buffer.concat(parts);
      mkdirSync(path.dirname(s.out), { recursive: true });
      writeFileSync(s.out, buf);
      log(`  saved ${rel(s.out)} (${(buf.length / 1e6).toFixed(2)} MB, ${fin.frames} frames) in ${loopS.toFixed(1)} s: ${(N / loopS).toFixed(1)} frames per second of wall time`);
      if (fin.errors?.length) log(`  notes:\n    ${fin.errors.join('\n    ')}`);
      s.speed = N / loopS;
    } else {
      const grid = await gridCheck(c, s, readFileSync(s.out).toString('base64'));
      log(`  saved ${rel(s.out)}${grid}`);
    }
    const errs = await c.evaluate(`__cap.errors`);
    if (errs?.length) log(`  timeline notes:\n    ${errs.join('\n    ')}`);
    ok = true;
  } finally {
    const bad = c.logs.filter((l) => /error|exception/i.test(l) && !/favicon|DevTools|GPU stall|Automatic fallback/i.test(l));
    if (bad.length) log('  console:\n    ' + bad.slice(0, 20).join('\n    '));
    if (opts.logs) log('  all logs:\n    ' + c.logs.join('\n    '));
    OPEN.delete(c);
    await c.close();
  }
  if (ok && s.kind === 'video' && !opts['no-check']) await checkVideo(s.out, { fps: s.fps, frames: s.frames, name: s.name, keep: true, ks: s.keepList, review: s.review });
  // a contact sheet of the finished video when the shot names one (`sheet`, a path): first, six evenly spaced, last.
  // A draft's sheet goes to the shot's `draftSheet` if it has one, an --outdir render's into that folder's sheets/;
  // --no-sheet skips it
  const sheetTo = opts.draft ? s.draftSheet || s.sheet : s.sheet && opts.outdir ? path.join(opts.outdir, 'sheets', `${s.name}-sheet.png`) : s.sheet;
  if (ok && s.kind === 'video' && s.frames > 8 && sheetTo && !opts['no-sheet'] && !opts.frames) await contactSheet(s.out, { fps: s.fps, to: path.resolve(ROOT, sheetTo) });
  log(`  done in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  return s;
}

/** a still's art pixels must land on whole px x px blocks of the saved image: count how many blocks are one flat colour */
async function gridCheck(c, s, b64) {
  if (s.hud) return ' (HUD on: grid check skipped)';
  const capObj = (await c.send('Runtime.evaluate', { expression: 'window.__cap', returnByValue: false })).result.objectId;
  const res = await c.send('Runtime.callFunctionOn', {
    objectId: capObj,
    awaitPromise: true,
    returnByValue: true,
    arguments: [{ value: b64 }, { value: s.px }],
    functionDeclaration: `async function (b64, P) {
      const blob = await (await fetch('data:image/png;base64,' + b64)).blob();
      const bmp = await createImageBitmap(blob);
      const W = bmp.width, H = bmp.height;
      const cv = new OffscreenCanvas(W, H);
      const g = cv.getContext('2d');
      g.drawImage(bmp, 0, 0);
      const d = g.getImageData(0, 0, W, H).data;
      let best = null;
      for (let oy = 0; oy < P; oy++) for (let ox = 0; ox < P; ox++) {
        let n = 0, flat = 0;
        for (let by = oy; by + P <= H; by += P) for (let bx = ox; bx + P <= W; bx += P) {
          n++;
          const i0 = (by * W + bx) * 4;
          let same = true;
          for (let y = 0; y < P && same; y++) for (let x = 0; x < P; x++) {
            const i = ((by + y) * W + bx + x) * 4;
            if (d[i] !== d[i0] || d[i + 1] !== d[i0 + 1] || d[i + 2] !== d[i0 + 2]) { same = false; break; }
          }
          if (same) flat++;
        }
        const k = flat / n;
        if (!best || k > best.k) best = { k, ox, oy, W, H };
        if (k === 1) return best;
      }
      return best;
    }`,
  });
  if (res.exceptionDetails) return ` (grid check failed: ${res.exceptionDetails.text})`;
  const r = res.result.value;
  return ` (${r.W}x${r.H}, pixel grid: ${(r.k * 100).toFixed(2)}% of ${s.px}x${s.px} blocks flat, offset ${r.ox},${r.oy})`;
}

// ---- playback check: the MP4 in a <video> element -----------------------------------------------------------
function mp4Frames(buf) {
  const i = buf.indexOf(Buffer.from('stsz'));
  return i > 0 ? buf.readUInt32BE(i + 12) : null;
}
async function checkVideo(file, { fps = 30, frames, name, keep = false, ks: want, review = REVIEW } = {}) {
  const abs = path.resolve(ROOT, file);
  const buf = readFileSync(abs);
  const n = mp4Frames(buf) ?? frames;
  const nm = name || path.basename(abs, '.mp4');
  const ks = want?.length ? want : [0, Math.floor(n / 2), n - 1];
  const c = await launch({ width: 640, height: 400 });
  OPEN.add(c);
  try {
    await c.goto(`${BASE}/tools/blank.html`, 50);
    const r = await c.evaluate(`(async () => {
      const blob = await (await fetch(${JSON.stringify('/' + path.relative(ROOT, abs).split(path.sep).join('/'))})).blob();
      const v = document.createElement('video');
      v.muted = true; v.playsInline = true; v.preload = 'auto';
      v.src = URL.createObjectURL(blob);
      document.body.appendChild(v);
      await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('the video does not load: ' + (v.error && v.error.message))); });
      const out = { duration: v.duration, w: v.videoWidth, h: v.videoHeight, frames: [] };
      const cv = document.createElement('canvas'); cv.width = v.videoWidth; cv.height = v.videoHeight;
      const g = cv.getContext('2d');
      for (const k of ${JSON.stringify(ks)}) {
        await new Promise((res) => { v.onseeked = res; v.currentTime = Math.min((k + 0.5) / ${fps}, v.duration - 0.0005); });
        g.drawImage(v, 0, 0);
        out.frames.push(cv.toDataURL('image/png'));
      }
      await new Promise((res) => { v.onseeked = res; v.currentTime = 0; });
      await v.play();
      await new Promise((r) => setTimeout(r, 800));
      v.pause();
      out.played = v.currentTime;
      return out;
    })()`, 120000);
    const files = [];
    r.frames.forEach((d, i) => {
      const f = path.join(review, `capture-${nm}-dec-f${ks[i]}.png`);
      savePng(f, d.split(',')[1]);
      files.push(f);
    });
    // how close the decoded frames are to what went in (PSNR over RGB), when the source frames were kept
    let psnr = '';
    if (keep) {
      const pairs = ks.map((k, i) => [path.join(review, `capture-${nm}-src-f${k}.png`), files[i]]).filter(([a]) => existsSync(a));
      if (pairs.length) {
        const vals = await c.evaluate(`(async () => {
          const load = (src) => new Promise((r) => { const i = new Image(); i.onload = () => r(i); i.src = src; });
          const px = (im) => { const cv = document.createElement('canvas'); cv.width = im.width; cv.height = im.height; const g = cv.getContext('2d'); g.drawImage(im, 0, 0); return g.getImageData(0, 0, im.width, im.height).data; };
          const out = [];
          for (const [a, b] of ${JSON.stringify(pairs.map(([a, b]) => ['data:image/png;base64,' + readFileSync(a).toString('base64'), 'data:image/png;base64,' + readFileSync(b).toString('base64')]))}) {
            const A = px(await load(a)), B = px(await load(b));
            // luma (what the eye reads as sharpness) and RGB (also counts H.264's 4:2:0 colour, where the hue speckle lives)
            let se = 0, sy = 0, n = 0;
            for (let i = 0; i < A.length && i < B.length; i += 4) {
              for (let j = 0; j < 3; j++) { const d = A[i + j] - B[i + j]; se += d * d; }
              const dy = 0.2126 * (A[i] - B[i]) + 0.7152 * (A[i + 1] - B[i + 1]) + 0.0722 * (A[i + 2] - B[i + 2]);
              sy += dy * dy; n++;
            }
            out.push([10 * Math.log10((255 * 255) / (sy / n || 1e-9)), 10 * Math.log10((255 * 255) / (se / (3 * n) || 1e-9))]);
          }
          return out;
        })()`, 120000);
        psnr = `, PSNR against the source frames: luma ${vals.map((v) => v[0].toFixed(1)).join(' / ')} dB, RGB ${vals.map((v) => v[1].toFixed(1)).join(' / ')} dB`;
      }
    }
    log(`  check ${rel(abs)}: plays (clock ${r.played.toFixed(2)} s after 0.8 s), ${r.duration.toFixed(3)} s, ${r.w}x${r.h}, ${n} frames (${(n / r.duration).toFixed(2)} fps)${psnr}; frames ${files.map((f) => rel(f)).join(', ')}`);
    return r;
  } finally {
    OPEN.delete(c);
    await c.close();
  }
}

// ---- contact sheet of a video: first, six evenly spaced, last; plus every frame's brightness and motion --------------
// node tools/capture.mjs --contact <file.mp4> [--to <sheet.png>]. The eight frames are also saved at full size in a
// folder beside the sheet (<sheet without -sheet.png>-frames/). Prints the mean luminance of every decoded frame
// (Rec. 709 on sRGB), any stretch darker than 0.13 for more than a second, and the frames where the picture changes far
// more than in the frames round it (a cut, a pop, a camera jump).
async function contactSheet(file, { fps = 30, to = null } = {}) {
  const abs = path.resolve(ROOT, file);
  const buf = readFileSync(abs);
  const n = mp4Frames(buf);
  if (!n) throw new Error(`${rel(abs)}: no frame table found`);
  const nm = path.basename(abs, '.mp4');
  const out = to || path.join(REVIEW, `${nm}-sheet.png`);
  const framesDir = out.replace(/-sheet\.png$|\.png$/, '') + '-frames';
  const ks = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => Math.round((i * (n - 1)) / 7));
  const c = await launch({ width: 800, height: 600 });
  OPEN.add(c);
  try {
    await c.goto(`${BASE}/tools/blank.html`, 50);
    const r = await c.evaluate(`(async () => {
      const l = document.createElement('link'); l.rel = 'stylesheet';
      l.href = 'https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@500&family=Nunito:wght@800&display=swap';
      document.head.appendChild(l);
      await new Promise((r) => { l.onload = r; l.onerror = r; setTimeout(r, 4000); });
      try { await document.fonts.load('500 15px "IBM Plex Mono"'); await document.fonts.load('800 28px Nunito'); } catch {}
      const blob = await (await fetch(${JSON.stringify('/' + path.relative(ROOT, abs).split(path.sep).join('/'))})).blob();
      const v = document.createElement('video');
      v.muted = true; v.playsInline = true; v.preload = 'auto';
      v.src = URL.createObjectURL(blob);
      document.body.appendChild(v);
      await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('the video does not load: ' + (v.error && v.error.message))); });
      const W = v.videoWidth, H = v.videoHeight, N = ${n}, FPS = ${fps};
      const ks = ${JSON.stringify(ks)};
      const full = document.createElement('canvas'); full.width = W; full.height = H;
      const g = full.getContext('2d', { willReadFrequently: true });
      const sw = Math.max(1, W >> 2), sh = Math.max(1, H >> 2);
      const small = document.createElement('canvas'); small.width = sw; small.height = sh;
      const gs = small.getContext('2d', { willReadFrequently: true });
      const lum = new Float32Array(N), motion = new Float32Array(N);
      let prev = null;
      const frames = {};
      for (let k = 0; k < N; k++) {
        await new Promise((res) => { v.onseeked = res; v.currentTime = Math.min((k + 0.5) / FPS, v.duration - 0.0005); });
        g.drawImage(v, 0, 0);
        const d = g.getImageData(0, 0, W, H).data;
        let s = 0;
        for (let i = 0; i < d.length; i += 4) s += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
        lum[k] = s / (d.length / 4) / 255;
        gs.drawImage(v, 0, 0, sw, sh);
        const e = gs.getImageData(0, 0, sw, sh).data;
        const y = new Float32Array(sw * sh);
        for (let i = 0, j = 0; i < e.length; i += 4, j++) y[j] = 0.2126 * e[i] + 0.7152 * e[i + 1] + 0.0722 * e[i + 2];
        if (prev) { let m = 0; for (let j = 0; j < y.length; j++) m += Math.abs(y[j] - prev[j]); motion[k] = m / y.length / 255; }
        prev = y;
        if (ks.includes(k)) frames[k] = full.toDataURL('image/png');
      }
      // the sheet: 4 x 2 at full size, the Noxe review look
      const pad = 24, lab = 40, top = 92;
      const cv = document.createElement('canvas');
      cv.width = pad + 4 * (W + pad); cv.height = top + 2 * (H + lab + pad);
      const c2 = cv.getContext('2d');
      c2.fillStyle = '#141823'; c2.fillRect(0, 0, cv.width, cv.height);
      c2.fillStyle = '#EDEFF2'; c2.font = '800 34px Nunito, sans-serif'; c2.fillText(${JSON.stringify(nm)}, pad, 56);
      c2.fillStyle = '#69707F'; c2.font = '500 17px "IBM Plex Mono", monospace';
      c2.fillText(W + ' x ' + H + ', ' + N + ' frames at ' + FPS + ' fps, ' + (N / FPS).toFixed(1) + ' s, decoded from the MP4, internal review sheet', pad + 520, 54);
      const load = (src) => new Promise((r) => { const i = new Image(); i.onload = () => r(i); i.src = src; });
      for (let i = 0; i < ks.length; i++) {
        const im = await load(frames[ks[i]]);
        const x = pad + (i % 4) * (W + pad), y = top + Math.floor(i / 4) * (H + lab + pad);
        c2.imageSmoothingEnabled = false;
        c2.drawImage(im, x, y);
        c2.fillStyle = '#B08CFF'; c2.font = '500 18px "IBM Plex Mono", monospace';
        c2.fillText((i === 0 ? 'first  ' : i === 7 ? 'last  ' : '') + 'frame ' + ks[i] + '  ' + (ks[i] / FPS).toFixed(2) + ' s  mean ' + lum[ks[i]].toFixed(3), x, y + H + 27);
      }
      return { W, H, lum: Array.from(lum), motion: Array.from(motion), frames, sheet: cv.toDataURL('image/png') };
    })()`, 600000);
    savePng(out, r.sheet.split(',')[1]);
    for (const k of ks) savePng(path.join(framesDir, `f${String(k).padStart(3, '0')}.png`), r.frames[k].split(',')[1]);
    const lum = r.lum;
    const mean = lum.reduce((a, b) => a + b, 0) / n;
    // stretches under 0.13 for more than a second
    const dark = [];
    for (let i = 0; i < n; ) {
      if (lum[i] >= 0.13) { i++; continue; }
      let j = i;
      while (j < n && lum[j] < 0.13) j++;
      if ((j - i) / fps > 1) dark.push(`${(i / fps).toFixed(2)} to ${(j / fps).toFixed(2)} s (lowest ${Math.min(...lum.slice(i, j)).toFixed(3)})`);
      i = j;
    }
    // frames that change far more than the frames round them
    const mo = r.motion;
    const spikes = [];
    for (let k = 1; k < n; k++) {
      const near = [];
      for (let j = Math.max(1, k - 8); j <= Math.min(n - 1, k + 8); j++) if (j !== k) near.push(mo[j]);
      near.sort((a, b) => a - b);
      const med = near[Math.floor(near.length / 2)] || 0;
      if (mo[k] > 0.004 && mo[k] > med * 3.5) spikes.push(`f${k} (${(k / fps).toFixed(2)} s: ${(mo[k] * 100).toFixed(2)}% against ${(med * 100).toFixed(2)}%)`);
    }
    log(`  sheet ${rel(out)} (frames ${ks.join(', ')} in ${rel(framesDir)}/): ${r.W}x${r.H}, ${n} frames`);
    log(`  brightness: mean ${mean.toFixed(3)}, lowest ${Math.min(...lum).toFixed(3)} at ${(lum.indexOf(Math.min(...lum)) / fps).toFixed(2)} s, highest ${Math.max(...lum).toFixed(3)}; per second ${Array.from({ length: Math.ceil(n / fps) }, (_, s) => { const a = lum.slice(Math.round(s * fps), Math.round((s + 1) * fps)); return (a.reduce((x, y) => x + y, 0) / a.length).toFixed(3); }).join(' ')}`);
    log(`  darker than 0.13 for more than a second: ${dark.length ? dark.join('; ') : 'never'}`);
    log(`  sudden changes: ${spikes.length ? spikes.slice(0, 24).join(', ') : 'none'}`);
    return { lum, motion: mo, out, framesDir };
  } finally {
    OPEN.delete(c);
    await c.close();
  }
}

// ---- contact sheet of the stills -------------------------------------------------------------------------------
async function sheet() {
  const dir = path.join(OUT, 'stills');
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.png')).sort() : [];
  if (!files.length) return log('no stills yet');
  const items = files.map((f) => ({ name: f.replace(/\.png$/, ''), src: 'data:image/png;base64,' + readFileSync(path.join(dir, f)).toString('base64') }));
  const c = await launch({ width: 800, height: 600 });
  OPEN.add(c);
  try {
    await c.goto(`${BASE}/tools/blank.html`, 50);
    const url = await c.evaluate(`(async () => {
      const l = document.createElement('link'); l.rel = 'stylesheet';
      l.href = 'https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@500&family=Nunito:wght@800&display=swap';
      document.head.appendChild(l);
      await new Promise((r) => { l.onload = r; l.onerror = r; setTimeout(r, 4000); });
      try { await document.fonts.load('500 15px "IBM Plex Mono"'); await document.fonts.load('800 28px Nunito'); } catch {}
      const items = ${JSON.stringify(items)};
      const load = (src) => new Promise((r) => { const i = new Image(); i.onload = () => r(i); i.src = src; });
      const imgs = await Promise.all(items.map((it) => load(it.src)));
      const TH = 300, pad = 20, lab = 34, top = 78, maxW = 2200;
      const rows = []; let row = [], rw = pad;
      imgs.forEach((im, i) => {
        const w = Math.round(TH * im.width / im.height);
        if (row.length && rw + w + pad > maxW) { rows.push(row); row = []; rw = pad; }
        row.push({ im, w, it: items[i] }); rw += w + pad;
      });
      if (row.length) rows.push(row);
      const W = Math.max(...rows.map((r) => r.reduce((s, x) => s + x.w + pad, pad)));
      const cv = document.createElement('canvas');
      cv.width = W; cv.height = top + rows.length * (TH + lab + pad);
      const g = cv.getContext('2d');
      g.fillStyle = '#141823'; g.fillRect(0, 0, cv.width, cv.height);
      g.fillStyle = '#EDEFF2'; g.font = '800 28px Nunito, sans-serif'; g.fillText('Isle Engine, X stills', pad, 46);
      g.fillStyle = '#69707F'; g.font = '500 14px "IBM Plex Mono", monospace'; g.fillText(items.length + ' stills, internal review sheet', pad + 330, 46);
      rows.forEach((r, ri) => {
        let x = pad; const y = top + ri * (TH + lab + pad);
        for (const t of r) {
          g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
          g.drawImage(t.im, x, y, t.w, TH);
          g.fillStyle = '#B08CFF'; g.font = '500 14px "IBM Plex Mono", monospace';
          g.fillText(t.it.name + '  ' + t.im.width + 'x' + t.im.height, x, y + TH + 22);
          x += t.w + pad;
        }
      });
      return cv.toDataURL('image/png');
    })()`, 180000);
    const out = path.join(OUT, 'stills-sheet.png');
    savePng(out, url.split(',')[1]);
    log(`saved ${rel(out)} (${files.length} stills)`);
  } finally {
    OPEN.delete(c);
    await c.close();
  }
}

// ---- main ---------------------------------------------------------------------------------------------------
async function main() {
  try {
    await fetch(BASE + '/');
  } catch {
    throw new Error('the dev server is not running: start it from the project root with  python3 tools/serve.py &');
  }
  if (opts.list) {
    log('sizes:');
    for (const [k, v] of Object.entries(SIZES)) log(`  ${k.padEnd(12)} ${v.w}x${v.h}, px ${v.px} (art ${v.w / v.px}x${v.h / v.px})`);
    log('shots:');
    for (const f of readdirSync(SHOTS).filter((x) => /\.(mjs|js|json)$/.test(x)).sort()) {
      for (const s of await loadShots(path.join(SHOTS, f))) log(`  ${f.padEnd(28)} ${s.name}: ${s.kind || (s.duration ? 'video' : 'still')} ${s.size || ''} ${s.duration ? s.duration + ' s' : ''}`);
    }
    return;
  }
  if (opts.check) {
    await checkVideo(opts.check, { fps: parseFloat(opts.fps || 30) });
    return;
  }
  if (typeof opts.contact === 'string') {
    await contactSheet(opts.contact, { fps: parseFloat(opts.fps || 30), to: opts.to ? path.resolve(ROOT, opts.to) : null });
    return;
  }
  if (opts.sheet && !names.length && !opts.all) return sheet();
  // a name ending in * is every shot file that starts that way, in order (crypt-* is the Crypt's nine clips)
  const starts = (n) => readdirSync(SHOTS).filter((x) => /\.(mjs|js|json)$/.test(x) && x.startsWith(n.slice(0, -1))).sort().map((x) => path.join(SHOTS, x));
  const files = opts.all ? readdirSync(SHOTS).filter((x) => /\.(mjs|js|json)$/.test(x)).sort().map((x) => path.join(SHOTS, x)) : names.flatMap((n) => (n.endsWith('*') ? starts(n) : [shotFile(n)]));
  if (!files.length) {
    log('usage: node tools/capture.mjs <shot> [--size wide|wide-4k|square|square-1080|portrait|x-4x5|WxH] [--px n] [--fps n] [--still --at s] [--frames n] [--draft] [--outdir dir]\n       node tools/capture.mjs --all | --list | --sheet | --check <file.mp4> | --contact <file.mp4> [--to sheet.png]');
    return;
  }
  const done = [];
  let stills = 0;
  for (const f of files) {
    for (const raw of await loadShots(f)) {
      const s = normalize(raw);
      done.push(await runShot(s));
      if (s.kind === 'still' && !s.ownDir) stills++;
    }
  }
  if (stills || opts.sheet) await sheet();
  const vids = done.filter((s) => s.speed);
  if (vids.length) log(`\ncapture speed: ${vids.map((s) => `${s.name} ${s.speed.toFixed(1)} fps`).join(', ')}`);
}

main().catch((e) => {
  console.error('CAPTURE FAILED:', e.message);
  process.exitCode = 1;
});
