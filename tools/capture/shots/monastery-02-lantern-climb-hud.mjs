// Monastery promo 2 with the HUD, the light version (Daniel, Nov 15: "can we add the hud to the other videos in some
// fashion", "give a mix"). The same take as monastery-02-lantern-climb.mjs, frame for frame, with the interface on and
// the bar tucked away: the place card (the place's name changes and the height counts up as he climbs) and the five
// bells. px 3 like clip 8, so the HUD is at 1.5x and reads on a phone (art 360 x 360). The clean clip stays as it is.
//   node tools/capture.mjs monastery-02-lantern-climb-hud            final -> exports/x/monastery/02-lantern-climb-hud.mp4
//   node tools/capture.mjs monastery-02-lantern-climb-hud --still    its poster
//   node tools/capture.mjs monastery-02-lantern-climb-hud --draft    a 6 Mbps test -> exports/review/monastery-promo/drafts/
import base from './monastery-02-lantern-climb.mjs';

const name = '02-lantern-climb-hud';

export default {
  ...base,
  name,
  hud: true,
  px: 3,
  sheet: `exports/x/monastery/sheets/${name}-sheet.png`,
  draftSheet: 'exports/review/monastery-promo/02-hud-sheet.png',
  start: { ...base.start, hudAway: true },
};
