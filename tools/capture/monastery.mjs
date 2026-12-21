// The Snow Monastery's promo clips for X (docs/monastery/PROMO-SHOTS.md): what the eight shot files in
// tools/capture/shots/monastery-*.mjs share. Not a shot itself (it sits outside shots/, so --all and --list skip it).
//
// Every clip is 1:1, 1080 x 1080 at 2 output px per art pixel (art 540 x 540, the Crypt clips' art pixel), 30 fps,
// seeded, no HUD unless the shot says so. Finals land in exports/x/monastery/<nn>-<name>.mp4, the poster still
// (--still) beside it as <nn>-<name>.png, the final's contact sheet in exports/x/monastery/sheets/. A draft (--draft)
// goes to exports/review/monastery-promo/drafts/ with its sheet at exports/review/monastery-promo/<nn>-sheet.png.
// Run with the Monastery's server: node tools/capture.mjs monastery-01-peak-at-dawn --draft
//
// Shot functions travel to the page as text: they can only use what they are handed (api, t, k) and the page's own
// globals (window.__monastery, __monasteryBells, __monasteryLift, __monasteryLife, __monasteryProps, __monasteryWater),
// never a variable of the shot file. api.mod.<module> is each scene module's return value.

/** a Monastery clip: o is the shot (name '<nn>-<name>', duration, poster, start, timeline...) */
export function monastery(o) {
  const nn = o.name.slice(0, 2);
  return {
    kind: 'video',
    size: 'square-1080',
    px: 2,
    fps: 30,
    seed: 1,
    hud: false,
    warmup: 2,
    snapMoves: true, // the view lands on whole art pixels every frame, pans and pushes alike
    outDir: 'exports/x/monastery',
    sheet: `exports/x/monastery/sheets/${o.name}-sheet.png`,
    draftDir: 'exports/review/monastery-promo/drafts',
    draftSheet: `exports/review/monastery-promo/${nn}-sheet.png`,
    reviewDir: 'exports/review/monastery-promo/check',
    ...o,
    url: { scene: 'monastery', ...(o.url || {}) },
  };
}
