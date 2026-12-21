// Snow Monastery promo 1, the peak at dawn (docs/monastery/PROMO-SHOTS.md; framing from LOOK-round-2.md shot 1,
// re-framed for the square).
// The whole floating peak over the cloud sea while the sun comes up: it opens in the blue hour (stars, the hall's
// windows still lit, the pink band on the horizon), then the alpenglow catches the summit, the pavilion and the roofs
// and creeps down the Spur while the lower terraces and the Landing stay blue. A slow push in on one point (ppu 4.2
// to 4.9, already moving at frame 0 and coming to rest at the end), 12 s, the hour running from 6.15 to 6.9 under it.
// In the square the peak is 213 m across on screen: it fills 83% of the frame's width at the start and 97% at the
// end, so the whole peak, its hanging underside and the Fall's thread stay in frame (ppu 5.6 cropped both rims).
// Nothing is scripted but the hour and the push: the choughs, the Fall's thread, the flags, the spindrift off the
// summit and the cloud sea are the scene's own, already moving at frame 0 (the warm-up).
// The art pixel grid is counted from the point the push closes in on (start.grid), so the picture opens up round it
// and nothing hops (CAPTURE.md, the Crypt's clip 1).
//   node tools/capture.mjs monastery-01-peak-at-dawn            final -> exports/x/monastery/01-peak-at-dawn.mp4
//   node tools/capture.mjs monastery-01-peak-at-dawn --still    its poster -> exports/x/monastery/01-peak-at-dawn.png
//   node tools/capture.mjs monastery-01-peak-at-dawn --draft    a 6 Mbps test -> exports/review/monastery-promo/drafts/
import { monastery } from '../monastery.mjs';

export default monastery({
  name: '01-peak-at-dawn',
  duration: 12,
  poster: 10.3, // the alpenglow on the summit, the roofs and the Spur, the Landing still blue
  warmup: 8, // the cloud sea, the Fall and the birds are under way before frame 0
  url: { save: '0' },
  start: {
    hour: 6.15,
    weather: 'clear',
    call: () => {
      window.__monastery?.play?.('camera');
    },
    camera: { x: -2, y: 10, z: -8, ppu: 4.2, az: 45 },
    grid: 'camera',
  },
  timeline: [
    { at: 0, dur: 12, ease: 'outSine', camera: { ppu: 4.9 } },
    { at: 0, dur: 12, ease: 'linear', hour: 6.9 },
  ],
});
