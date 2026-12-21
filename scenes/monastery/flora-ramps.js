import { defineRamp } from '../../engine/palette.js';

// Colour ramps for the Snow Monastery's plants (flora module), named `mflora.*` so they never clash with Homestead's
// `flora.*` ramps. Dark and cool to light and warm. The mountain is in winter by default; the plants keep the same
// colours in every season (the snow caps hide when the snow goes).

const R = (name, def) => defineRamp(`mflora.${name}`, def);

// ---- pines --------------------------------------------------------------------------------------------------
// needles: a dark blue-green, lighter and a touch warmer on the sun side, never near-black (the gaps between the
// tiers are the bottom tones, the sunlit shingle tops the top ones)
R('pine', ['#16202b', '#192832', '#1d3136', '#233b3b', '#2a4640', '#34524a', '#436154']);
// a deeper, bluer share of the clumps (leaf cells' ramp2): the tier undersides in deep blue shade
R('pineDeep', ['#151d2a', '#182432', '#1d2d38', '#24373e', '#2c4245', '#384f4e', '#475e5a']);
// the snow caps' sides and overhanging lips (their upward faces take the engine's snow cover): blue-lilac shade up
// to the lit snow, like the ground's deep snow (mterrain.snow)
R('snowCap', ['#3d4664', '#4d5777', '#646e8f', '#7d87a8', '#8a94b4', '#a3adc8', '#c1c8dc', '#d4d9e4']);
R('pineBark', ['#1f2128', '#28262a', '#322b29', '#3e322c', '#4c3a30', '#5a4535']);

// ---- shrubs -------------------------------------------------------------------------------------------------
// juniper: squat, a greyer blue-green than the pines, with a frosty bloom on the lit side
R('juniper', ['#151f28', '#19272d', '#1f3032', '#263a38', '#2f453d', '#3b5246', '#4b6050']);
R('juniperFrost', ['#1a2430', '#212e36', '#2a3a40', '#36484b', '#445656', '#566663', '#6b7a74']);
// dwarf rhododendron: dark leathery leaves (deep olive with a bronze cast), rust-felted undersides
R('rhodo', ['#19201d', '#202923', '#283229', '#313c2e', '#3b4633', '#48523b', '#576045']);
R('rhodoUnder', ['#271e1b', '#33251f', '#412e24', '#4f382a', '#5e4330', '#6d4e37']);
R('rhodoStem', ['#221c1c', '#2c2421', '#382d27', '#45362d', '#534033']);

// ---- dry grass (splat: straw, grey-olive, pale tips, rust) ----------------------------------------------------
// straw and grey-olive, never a green summer grass
// (darker than the snow they stand in, so a tuft reads as a stroke; the lit straw a muted khaki, not yellow)
// Look round 1 (F1): two dark grey-olive tones under each ramp, reached only at night (flora.js sinks the straw's
// light level on the engine's night curve and the material's lift keeps the day mapping as it was), so moonlit straw
// sits a tone or two under the moonlit snow instead of glowing lime
R('straw', ['#2b2a26', '#35332d', '#3f3a2e', '#4d4738', '#5d5643', '#6d654f', '#7c735b', '#8a8066']);
R('strawGrey', ['#282a27', '#31332f', '#34362f', '#40423a', '#4e5045', '#5d5e51', '#6b6b5d', '#797868']);
R('strawPale', ['#393a35', '#47473f', '#5c5849', '#6e695a', '#817b6a', '#928c7a', '#a19a88']);
R('strawRust', ['#2c2622', '#352d28', '#3e3028', '#4e3b30', '#5f4839', '#705542', '#80614b']);

// ---- dead wood ------------------------------------------------------------------------------------------------
// snags and the fallen log: silver-grey weathered wood, warmer in the cracks
R('deadwood', ['#2e2e35', '#3b3a40', '#4a4849', '#5a5754', '#6c6862', '#7f7a72', '#928c82']);
R('deadwoodWarm', ['#2a221f', '#352a24', '#43352c', '#524034', '#624c3d']);
R('logEnd', ['#3a2f2a', '#504036', '#695546', '#836b57', '#9b8169', '#ae947b']);

// ---- lichen and moss (only where the terrain exposes rocks) ----------------------------------------------------
R('lichen', ['#3a3a2c', '#4b4a34', '#5e5b3c', '#727044', '#86834f', '#98955c']);
