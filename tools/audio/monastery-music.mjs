// Renders the Snow Monastery scores (tools/audio/monastery-scores.mjs) and lays each under a copy of its video. The silent videos are never touched.
//   node tools/audio/monastery-music.mjs                 all nine
//   node tools/audio/monastery-music.mjs 04 08           some of them (any part of the name)
//   node tools/audio/monastery-music.mjs 04 --stems      print each instrument's level
//   node tools/audio/monastery-music.mjs --wav           the WAVs only, no video
//   node tools/audio/monastery-music.mjs theme           the game's looping soundtrack -> scenes/monastery/audio/monastery-theme.m4a
// In:  exports/x/monastery/<name>.mp4 (silent, as approved)
// Out: exports/x/monastery/with-music/<name>-music.mp4 and exports/x/monastery/with-music/wav/<name>.wav
// The picture is copied, not re-encoded (tools/audio/mux.swift); the sound is AAC at 256 kbps (afconvert).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { session } from './crypt-kit.mjs';
import { SCORES } from './monastery-scores.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const wanted = args.filter((a) => !a.startsWith('--'));
const names = Object.keys(SCORES).filter((n) => !wanted.length || wanted.some((w) => n.includes(w)));
const src = join(root, 'exports/x/monastery');
const out = join(src, 'with-music');
mkdirSync(join(out, 'wav'), { recursive: true });

let mux = null;
if (!flags.has('--wav')) {
  mux = join(tmpdir(), 'crypt-mux');
  execFileSync('swiftc', ['-O', join(root, 'tools/audio/mux.swift'), '-o', mux], { stdio: ['ignore', 'ignore', 'ignore'] });
}

for (const name of names) {
  const s = SCORES[name];
  const t0 = Date.now();
  const k = session({ duration: s.duration, seed: s.seed });
  s.score(k);
  const wav = s.loop ? join(tmpdir(), `${name}.wav`) : join(out, 'wav', `${name}.wav`);
  const stat = k.render(wav, { trim: s.trim ?? 0, fadeOut: s.fadeOut ?? 0.8, stems: flags.has('--stems') });
  console.log(`${name}  ${s.duration} s  rms ${stat.rms} dBFS  (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  console.log(`    per second: ${stat.perSecond.join(' ')}`);
  if (s.loop) {
    // the game's soundtrack: sound only, into the scene's own folder (192 kbps AAC)
    const dest = join(root, 'scenes/monastery/audio', `${name}.m4a`);
    mkdirSync(dirname(dest), { recursive: true });
    execFileSync('afconvert', ['-f', 'm4af', '-d', 'aac', '-b', '192000', '-q', '127', wav, dest]);
    rmSync(wav);
    console.log(`    -> scenes/monastery/audio/${name}.m4a`);
    continue;
  }
  if (!mux) continue;
  const video = join(src, `${name}.mp4`);
  if (!existsSync(video)) { console.log(`    no video at ${video}, skipped`); continue; }
  const m4a = join(tmpdir(), `${name}.m4a`);
  execFileSync('afconvert', ['-f', 'm4af', '-d', 'aac', '-b', '256000', '-q', '127', wav, m4a]);
  const res = execFileSync(mux, [video, m4a, join(out, `${name}-music.mp4`)]).toString().trim().split('\n');
  rmSync(m4a);
  console.log(`    ${res.slice(0, -1).join(', ')} -> with-music/${name}-music.mp4`);
}
