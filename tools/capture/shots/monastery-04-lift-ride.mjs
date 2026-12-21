// Monastery promo 4, the lift ride (docs/monastery/PROMO-SHOTS.md; framing from LOOK-round-2.md shot 4, re-framed 1:1).
// The cabin glides up over the East Shoulder with the cloud sea behind it and three choughs riding the wind beside it;
// the mountaineer is aboard. The camera travels with the cabin. 12 s, az 315, ppu 14, 11 h, clear.
// A real ride: before frame 0 (the lead) he boards at the Landing's station (`__monasteryLift.ride('lower')`: he steps
// in, the cabin leaves), the choughs fly over by themselves as it comes out on the span (life-choughs.js, the escort),
// and frame 0 falls once all three are beside it. The camera follows the cabin's grip on the rope through a short
// ease (so the rope's kink at a pylon and the cabin's own sway do not shake the view).
//   node tools/capture.mjs monastery-04-lift-ride            final -> exports/x/monastery/04-lift-ride.mp4
//   node tools/capture.mjs monastery-04-lift-ride --still    its poster -> exports/x/monastery/04-lift-ride.png
//   node tools/capture.mjs monastery-04-lift-ride --draft    a 6 Mbps test -> exports/review/monastery-promo/drafts/
import { monastery } from '../monastery.mjs';

export default monastery({
  name: '04-lift-ride',
  duration: 12,
  poster: 8.5, // the cabin against the cloud sea with the three choughs, the summit station coming into view
  warmup: 1,
  // boarding (2.05 s), out onto the span, the choughs over (all three beside it from about 10.5 s). The lead (the
  // lead's change, Nov 15): 2.5 s later than the first draft, so more of the clip has the cabin and its choughs
  // against the cloud sea (below the upper pylon the East Shoulder's pines are behind them and the birds do not read)
  lead: 14.6,
  url: { save: 0 },
  start: {
    hour: 11,
    weather: 'clear',
    mode: 'mountaineer',
    call: (api) => {
      window.__monastery.controls.camHold = true;
      window.__monasteryLift.go(0); // docked at the Landing, whatever its own shuttle was doing
      window.__monasteryLift.release();
    },
    // where the view sits at frame 0 (the follow below takes over from the first step)
    camera: { x: 31.6, y: 10, z: 8.5, ppu: 18, az: 315 },
  },
  timeline: [
    { at: -14.6, call: (api) => window.__monasteryLift.ride('lower') },
    {
      // the view rides with the cabin: its grip on the rope, less the hanger and a little more, eased over about 0.6 s
      at: -14.6,
      dur: 26.6,
      ease: 'linear',
      call: (api) => {
        const g = window.__monasteryLift.lift.cabin.grip;
        const st = api.state;
        const want = { x: g.x - 2.1, y: g.y - 2.4, z: g.z - 2.1 };
        if (!st.cam) st.cam = { ...want };
        const k = 1 - Math.exp(-(1 / 60) / 0.6);
        st.cam.x += (want.x - st.cam.x) * k;
        st.cam.y += (want.y - st.cam.y) * k;
        st.cam.z += (want.z - st.cam.z) * k;
        api.camera(st.cam);
      },
    },
    // one unseen draw before frame 0: the choughs' glyphs are laid out on the camera's axes as of the last draw, and
    // the page's last draw was at az 45, so without this the first frame (and every still) drew them edge-on, as ticks
    { at: -0.1, call: (api) => api.isle.render() },
  ],
});
