// The five small bells' notes (docs/monastery/DESIGN.md section 7), in the order of L.BELLS (Landing cairn, bathhouse
// eave, courtyard frame, hermit's hut, the Hollow): D5 E5 F#5 A5 B5, the pentatonic the music is built on
// (tools/audio/monastery-scores.mjs BELL_NOTES). The great bell is D2.
const hz = (m) => 440 * 2 ** ((m - 69) / 12);
export const BELL_NOTES = [74, 76, 78, 81, 83];
export const BELL_NOTES_HZ = BELL_NOTES.map(hz);
export const GREAT_BELL_HZ = hz(38);
