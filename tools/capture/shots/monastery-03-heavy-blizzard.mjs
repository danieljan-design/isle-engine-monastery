// Monastery promo 3, the Heavy blizzard (docs/monastery/PROMO-SHOTS.md; the weather is env 'whiteout', sky.md).
// The storm swallows the monastery: the courtyard in Snowfall for a moment, the Heavy blizzard arrives (the light
// drops, the windows come on, the gust fronts sweep through), the mountaineer walks down the courtyard in his lamp's
// clearing while the view closes in on it (one slow push, ppu 13 to 21); one cut; the yeti's hunched shape walks the
// West Spur's south rim over the pines (held). 14 s.
// By day (14 h): the storm's own dusk lights the windows and his lamp at any hour, the arrival darkens far more than
// at night, and the yeti reads on the rim (sky.md: 0.30 against 0.41 by day, 0.19 against 0.24 at night).
// How it is driven:
//   0 s          the HUD's own change, Snowfall to Heavy blizzard (env eases into it over about 2 s)
//   2 to 8 s     the mountaineer is played: a steered walk (controls.debugWalk through __monastery.walk) from the
//                hall's steps south down the courtyard; the follow camera is off (controls.camHold), the capture's
//                push runs about one point (start.grid, so nothing hops)
//   the cut      at 8.5 s the view goes to the rim, and the world is run on unseen until the yeti (who went up to the
//                rim by himself when the storm came: life-yeti.js) is on a walking leg of his rim walk with room to go
//   8.5 to 14 s  his walk, the game's own (0.5 m/s, hunched), held view
//   node tools/capture.mjs monastery-03-heavy-blizzard            final -> exports/x/monastery/03-heavy-blizzard.mp4
//   node tools/capture.mjs monastery-03-heavy-blizzard --still    its poster -> exports/x/monastery/03-heavy-blizzard.png
//   node tools/capture.mjs monastery-03-heavy-blizzard --draft    a 6 Mbps test -> exports/review/monastery-promo/drafts/
import { monastery } from '../monastery.mjs';

export default monastery({
  name: '03-heavy-blizzard',
  duration: 14,
  mbps: 22, // the storm's streaks change every frame: at the default 14 Mbps the last third came out soft (luma 30 dB)
  poster: 7.9, // the courtyard in the storm, every window lit, the mountaineer mid-stride in his lamp's pool
  warmup: 3,
  url: { save: 0 },
  start: {
    hour: 14,
    weather: 'snow',
    mode: 'mountaineer',
    call: (api) => {
      window.__monastery.teleport(-0.6, -5.6, 0);
      window.__monastery.controls.camHold = true;
    },
    // the whole monastery on its terrace; the push closes in on the courtyard about this same point
    camera: { x: -0.8, y: 16.4, z: -0.4, ppu: 13, az: 45 },
    grid: 'camera',
  },
  timeline: [
    { at: 0, weather: 'whiteout' },
    { at: 0.8, dur: 7.4, camera: { ppu: 21 }, ease: 'inOutSine' },
    {
      // the walk: from the hall's steps down the courtyard towards the view, round the bell frame's west side and
      // on along the south wall (2.6 m/s, his own walk; he is still walking at the cut)
      at: 4.0,
      dur: 4.5,
      call: (api) => {
        const h = window.__monastery.hero();
        const st = api.state;
        if (st.there) return;
        const pts = [[-0.6, -2.5], [1.2, 1.2], [5.5, 4.2]];
        st.leg = st.leg || 0;
        let p = pts[st.leg];
        let d = Math.hypot(p[0] - h.pos.x, p[1] - h.pos.z);
        if (d < 0.4 && st.leg < pts.length - 1) {
          p = pts[++st.leg];
          d = Math.hypot(p[0] - h.pos.x, p[1] - h.pos.z);
        }
        if (st.leg === pts.length - 1 && d < 0.15) {
          st.there = true;
          window.__monastery.walk(0, 0, 0);
          return;
        }
        window.__monastery.walk(p[0] - h.pos.x, p[1] - h.pos.z, 0.05, false);
      },
    },
    {
      // the cut to the rim; the world runs on unseen until the yeti is walking with at least 3 m to his next stop
      at: 8.5,
      call: (api) => {
        window.__monastery.walk(0, 0, 0);
        const cam = { x: -34.5, y: 15.5, z: 10.5, ppu: 21 };
        api.camera(cam);
        api.rig.goal.target.set(cam.x, cam.y, cam.z);
        api.rig.target.set(cam.x, cam.y, cam.z);
        api.rig.goal.ppu = api.rig.ppu = cam.ppu;
        api.rig.cut();
        const y = window.__monasteryLife.yeti.st;
        for (let i = 0; i < 7200; i++) {
          const room = Math.abs(y.ridgeNext - y.ridgeS);
          if (i > 30 && y.state === 'ridge' && !(y.ridgeStopT > 0) && room > 3 && y.x > -43 && y.x < -36.5) break;
          api.isle.tick(1 / 60);
        }
      },
    },
  ],
});
