// Monastery promo 3 with the HUD, the version with the bar (Daniel, Nov 15: "can we add the hud to the other videos in
// some fashion", "give a mix"). The same take as monastery-03-heavy-blizzard.mjs, frame for frame, with the interface
// on: the place card, the five bells and the bar kept awake over the courtyard (its sky button follows the weather);
// at the cut to the rim the bar is tucked away, so the yeti's walk is held under the card and the bells alone.
// px 3 like clip 8, so the HUD is at 1.5x and reads on a phone (art 360 x 360). The clean clip stays as it is.
//   node tools/capture.mjs monastery-03-heavy-blizzard-hud            final -> exports/x/monastery/03-heavy-blizzard-hud.mp4
//   node tools/capture.mjs monastery-03-heavy-blizzard-hud --still    its poster
//   node tools/capture.mjs monastery-03-heavy-blizzard-hud --draft    a 6 Mbps test -> exports/review/monastery-promo/drafts/
import base from './monastery-03-heavy-blizzard.mjs';

const name = '03-heavy-blizzard-hud';

export default {
  ...base,
  name,
  hud: true,
  px: 3,
  sheet: `exports/x/monastery/sheets/${name}-sheet.png`,
  draftSheet: 'exports/review/monastery-promo/03-hud-sheet.png',
  timeline: [
    ...base.timeline,
    // the bar tucks itself away after 4.2 s without the mouse: woken again before that, up to the cut
    { at: 0, hud: 'wake' },
    { at: 3.5, hud: 'wake' },
    { at: 7, hud: 'wake' },
    { at: 8.5, hud: 'away' },
    // at the cut the view leaves the mountaineer: the free camera, so the place card names where the view is, not
    // the courtyard he stands in (ui/hud.js placePos: the played hero, else the camera's target). After the base's
    // own cut call: its walk(0, 0, 0) plays the mountaineer again, and its unseen run stays the clean take's
    // The HUD's "Playing as the free camera" note for the switch is kept out of the frame (it would sit over the card).
    {
      at: 8.5,
      call: () => {
        const st = document.createElement('style');
        st.textContent = '.hud-toast{display:none!important}';
        document.head.appendChild(st);
        window.__monastery.controls.setMode('camera');
      },
    },
  ],
};
