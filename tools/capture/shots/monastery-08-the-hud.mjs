// Monastery promo 8, the HUD (docs/monastery/PROMO-SHOTS.md). The one clip with the interface on: a drawn cursor
// clicks the HUD's own buttons (real mouse clicks) and the courtyard changes live behind it. Held play view, 15 s.
// 1080 x 1080 at px 3 (the page runs 720 x 720 at 1.5x: art 360 x 360, the HUD at 1.5x). At px 2 the bar fits but the
// HUD is 1x on a 1080 px page: the place card's second line, the panel's labels and the five bells are too small to
// read on a phone. At 1.5x everything reads and nothing is cut off; the open panel covers the lower half of the
// square, so the view sits south of the courtyard: the monastery, the bell and the mountaineer are in the upper half,
// over the panel, with the place card and the bells' pill in the top corners.
// Beats: the Weather and time panel opens (1.0 s); the Sky picker's next arrow steps Clear to Overcast (2.0 s), Sleet
// (2.7 s), Blizzard (3.7 s) and Heavy blizzard (6.0 s), in the HUD's own order; the Time picker's next arrow steps Day
// to Dusk and Night (9.0 and 9.5 s; the HUD eases the clock itself); the panel is closed (11.6 s) and the view eases
// down onto the courtyard; the mountaineer, played, standing at the courtyard's small bell, rings it with a real E key
// press (12.6 s): the bell swings, its lantern lights and the first of the five bells in the pill fills.
// ?save=0: the bells start unrung and nothing is written to the browser's storage.
//   node tools/capture.mjs monastery-08-the-hud            final -> exports/x/monastery/08-the-hud.mp4
//   node tools/capture.mjs monastery-08-the-hud --still    its poster -> exports/x/monastery/08-the-hud.png
//   node tools/capture.mjs monastery-08-the-hud --draft    a 6 Mbps test -> exports/review/monastery-promo/drafts/
import { monastery } from '../monastery.mjs';

export default monastery({
  name: '08-the-hud',
  duration: 15,
  poster: 8.2, // the panel open on Heavy blizzard, the storm over the monastery behind it
  hud: true,
  px: 3,
  warmup: 2,
  lead: 0.3,
  url: { save: 0 },
  start: {
    hour: 11,
    weather: 'clear',
    mode: 'mountaineer',
    call: (api) => {
      // at the courtyard's bell frame, on the view's side of it, turned to the bell
      window.__monastery.teleport(3.1, -0.5, 215);
      window.__monastery.controls.camHold = true;
    },
    camera: { x: 10.7, y: 16, z: 6.9, ppu: 10, az: 45 },
    cursor: [0.72, 0.52],
  },
  timeline: [
    // one unseen draw, then a few steps, before frame 0: the E prompt is placed from the camera as of the last draw,
    // and the page's last draw was the follow view (without this the pill sat in the top left corner in frame 0)
    { at: -0.2, call: (api) => api.isle.render() },
    // the panel
    { at: 0.25, move: 'hud:sky', dur: 0.7 },
    { at: 1.0, click: 'hud:sky' },
    // the sky: four steps of the next arrow; the Blizzard and the Heavy blizzard are held long enough to see the
    // world follow (env eases into each over about 2 s)
    { at: 1.4, move: 'hud:weather+', dur: 0.55 },
    { at: 2.0, click: 'hud:weather+' }, // Clear -> Overcast
    { at: 2.7, click: 'hud:weather+' }, // -> Sleet
    { at: 3.7, click: 'hud:weather+' }, // -> Blizzard
    { at: 6.0, click: 'hud:weather+' }, // -> Heavy blizzard
    // the clock: Day -> Dusk -> Night
    { at: 8.4, move: 'hud:time+', dur: 0.55 },
    { at: 9.0, click: 'hud:time+' },
    { at: 9.5, click: 'hud:time+' },
    // close the panel, the hand leaves
    { at: 10.9, move: 'hud:close', dur: 0.6 },
    { at: 11.6, click: 'hud:close' },
    { at: 11.9, move: [0.84, 0.66], dur: 0.7 },
    { at: 12.7, cursor: 'hide' },
    // with the panel away the view settles down onto the courtyard (the mountaineer a little over the middle)
    { at: 11.8, dur: 1.5, camera: { x: 6.6, z: 3.0 }, ease: 'inOutSine' },
    // the bell: E, as a player presses it
    { at: 12.6, key: 'KeyE' },
  ],
});
