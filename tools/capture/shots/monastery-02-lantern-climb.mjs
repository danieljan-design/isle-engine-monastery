// Snow Monastery promo 2, the lantern climb (docs/monastery/PROMO-SHOTS.md; framing from LOOK-round-2.md shot 2,
// re-framed for the square: closer, ppu 30).
// Night, clear. The mountaineer comes off the Landing's snow, lifts his lamp and walks up the gate stair, the lamp's
// warm pool sliding over the treads, the snow banks and the cliff beside him; three flights, in at the gate, and he
// stops in the lit courtyard and lets the lamp down.
// Real play: he is the played hero, walked along the route with the controls' own scripted walk (the stick held in a
// direction, controls.debugWalk, re-aimed every step at the next point of the way), at his walking pace (2.6 m/s).
// The lamp is Q held (window.__monastery.lamp): lowered, its pool does not show on the moonlit snow or the treads;
// raised it does (the game's own 1.5 times and 6.6 m). He sets off on the open snow south of the stair `lead` seconds
// before frame 0, so he is mid-stride with his prints behind him when the clip opens. The game's own follow camera
// carries the view (zoom and turn held by the capture).
// Length: the climb from the snow to the courtyard is 15.6 s at his walking pace, so the clip is 16.2 s, not 12.
// A 12 s cut of the same take: --lead 6.3 --duration 12.4 (it opens on the last treads of the first flight, lamp up,
// and ends the same way; the walk and the lamp follow where he is, not the clock).
//   node tools/capture.mjs monastery-02-lantern-climb            final -> exports/x/monastery/02-lantern-climb.mp4
//   node tools/capture.mjs monastery-02-lantern-climb --still    its poster -> exports/x/monastery/02-lantern-climb.png
//   node tools/capture.mjs monastery-02-lantern-climb --draft    a 6 Mbps test -> exports/review/monastery-promo/drafts/
import { monastery } from '../monastery.mjs';

export default monastery({
  name: '02-lantern-climb',
  duration: 16.2,
  poster: 3.2,
  warmup: 2,
  lead: 2.5,
  url: { save: '0' },
  start: {
    hour: 22.5,
    weather: 'clear',
    call: (api) => {
      const M = window.__monastery;
      M.play('mountaineer');
      // the way: over the Landing's snow (west of the cairn, so its post never hides him) to the stair's foot, the three flights and their landings, in at the gate
      api.state.path = [[26.5, 25.6], [27.3, 20.7], [26.9, 18.5], [21.0, 13.4], [19.6, 11.6], [26.6, 4.6], [27.2, 2.8], [26.0, 2.95], [17.2, 4.0], [14.6, 4.0], [11.4, 4.4], [9.6, 4.5]];
      api.state.i = 1;
      const p = api.state.path;
      M.teleport(p[0][0], p[0][1], (Math.atan2(p[1][0] - p[0][0], p[1][1] - p[0][1]) * 180) / Math.PI);
    },
    camera: { ppu: 30, az: 45 },
  },
  timeline: [
    {
      // (from well before any lead to well after any length, so --lead and --duration can move the clip's window)
      at: -30,
      dur: 90,
      call: (api) => {
        const M = window.__monastery, S = api.state, P = S.path;
        const h = M.hero();
        const x = h.pos.x, z = h.pos.z;
        // Q held: he lifts the lamp as he comes to the dark stair (the pool widens over the treads and the banks) and
        // lets it down again once he is in at the gate, in the courtyard's own light
        const up = S.i >= 2 ? x > 10.9 : z < 21.4;
        if (up !== !!S.up) M.lamp((S.up = up));
        // the next point of the way: reached within 0.45 m, or once he is past it along the next leg
        while (S.i < P.length) {
          const d = Math.hypot(P[S.i][0] - x, P[S.i][1] - z);
          let past = false;
          if (S.i + 1 < P.length && d < 1.0) past = (x - P[S.i][0]) * (P[S.i + 1][0] - P[S.i][0]) + (z - P[S.i][1]) * (P[S.i + 1][1] - P[S.i][1]) > 0;
          if (d < 0.45 || past) S.i++;
          else break;
        }
        if (S.i >= P.length) return; // there: the stick is let go and he stops
        const [tx, tz] = P[S.i];
        const d = Math.hypot(tx - x, tz - z) || 1;
        let ax = (tx - x) / d, az = (tz - z) / d;
        // round the corners a little, as a player would
        if (d < 1.0 && S.i + 1 < P.length) {
          const nx = P[S.i + 1][0] - tx, nz = P[S.i + 1][1] - tz, nl = Math.hypot(nx, nz) || 1;
          const k = (1 - d) * 0.45;
          ax = ax * (1 - k) + (nx / nl) * k;
          az = az * (1 - k) + (nz / nl) * k;
        }
        M.controls.debugWalk(ax, az, 0.05, false);
      },
    },
  ],
});
