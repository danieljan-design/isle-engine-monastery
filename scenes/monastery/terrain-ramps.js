import { defineRamp } from '../../engine/palette.js';

// Colour ramps for the Snow Monastery's ground, cliffs, rim, underside, stairs and rocks (terrain module).
// Named `mterrain.*` so they never clash with Homestead's `terrain.*` ramps if a module imports from there.
//
// The ground layers have eight tones laid out by light level like Homestead's (light level x 7; day figures for flat
// ground at about 10 h): tones 6-7 sunlit, tone 5 the penumbra and slopes turned from the sun, tones 3-4 full shade,
// tones 2-3 moonlit ground at night. Snow is not pure white (it tops out at #d8dde5 like the engine's snow cover on
// roofs and rocks) and its shade is blue-lilac. The ground carries its own snow (snow: 0 on the ground material), so
// the paths can be packed, the courtyard stone and the tarn ice; everything else (rocks, stairs, roofs) takes the
// engine's snow cover on its upward faces.

// ---- ground (top surface splat) ----------------------------------------------------------------
// deep snow: the lit pair a lilac white and the snow cover's top, the shade a blue-lilac pair, night a calm step under
defineRamp('mterrain.snow', ['#3d4664', '#4d5777', '#646e8f', '#7d87a8', '#8a94b4', '#a3adc8', '#c1c8dc', '#d4d9e4']);
// wind crust and the shaded sides of ripples and drifts: a touch bluer and darker than the deep snow
defineRamp('mterrain.crust', ['#3b4462', '#4a5473', '#606a8a', '#7882a2', '#848eae', '#9aa4c1', '#b5bdd4', '#c6cddc']);
// packed snow on the paths: trodden, greyer and warmer, a calm field with a fine grain
defineRamp('mterrain.packed', ['#3a3e52', '#484d62', '#5a6077', '#6f758e', '#7a809a', '#8e94ab', '#a5aabd', '#b2b6c5']);
// stone paving (the courtyard, stair landings, building pads): warm grey slabs under a dusting of snow
defineRamp('mterrain.stone', ['#2b2d37', '#363945', '#444756', '#545868', '#5d6171', '#6e7282', '#7e8291', '#888c99']);
// bare granite on the cliffs (look round 1, T1): well under the snow's shade in value and away from its blue-lilac in
// hue, so a cliff never reads as a cast shadow. The hue turns with the light: a warm olive-grey in the sun (tones 5-6),
// a violet-grey in the shade (2-3), the gullies and crevices (darkened per vertex) on 0-1, nearly black violet
defineRamp('mterrain.rock', ['#1c1a23', '#29262f', '#36323b', '#413d44', '#4a4549', '#534e4d', '#5d5852', '#68625a']);
// scree at the cliff feet: grey grit a step lighter than the granite
defineRamp('mterrain.scree', ['#2c2d3a', '#373948', '#454757', '#555869', '#5e6173', '#717486', '#838698', '#8d90a1']);
// ice: the tarn and the Frozen Fall's runnel (look round 1, T7): bluer and greyer, towards the Fall's ice (#9ab9c4 and
// under), never mint; the low tones stay at the moonlit snow's value so the runnel never glows at night
defineRamp('mterrain.ice', ['#2c3850', '#36445c', '#43526b', '#53637c', '#617189', '#76879d', '#8fa1b5', '#a3b3c4']);
// wind-scoured snow on the pasture, dry straw showing through (flora grows the tufts on it)
defineRamp('mterrain.scoured', ['#404659', '#4e5468', '#60667b', '#757b91', '#80869b', '#9399ad', '#a7acbd', '#b4b8c6']);

// ---- the rim's cross-section and the underside --------------------------------------------------
// firn: the packed snow and ice band under the cornice
defineRamp('mterrain.firn', ['#3a4560', '#4b5776', '#5f6c8c', '#7684a2', '#8e9bb6', '#a6b1c8']);
// granite strata: a dark band and a paler band of the cliffs' warm grey-brown granite, with blue ice seams between
defineRamp('mterrain.granite', ['#211f27', '#2a2731', '#34313b', '#3f3b45', '#4a4650', '#57525b']);
defineRamp('mterrain.granitePale', ['#28252b', '#322e35', '#3d3940', '#49444b', '#565057', '#645d63']);
defineRamp('mterrain.iceSeam', ['#23394a', '#2c4859', '#37596b', '#456b7d', '#557e90', '#6a92a2']);
defineRamp('mterrain.under', ['#1c1a22', '#23202a', '#2a2732', '#322e3a', '#3b3743', '#45404c']);

// ---- rocks, crags, stairs ------------------------------------------------------------------------
// crags and boulders: the cliffs' granite (a step lighter on the boulders, which sit in the open)
defineRamp('mterrain.crag', ['#1d1b22', '#28252c', '#343037', '#3f3b40', '#4a4645', '#56514d', '#625d56']);
// lichen (look round 1, T8): small speckled patches, a muted grey-green going ochre in the light, never gold
defineRamp('mterrain.lichen', ['#24261f', '#2e3127', '#393c2f', '#454737', '#52523e', '#5f5d45', '#6c674c']);
defineRamp('mterrain.boulder', ['#211f26', '#2c2930', '#38343a', '#433f43', '#4f4b49', '#5c5751', '#69645c']);
// the cave's inside (look round 1, T3): deep blue-violet, well under the cliff, so a pale yeti reads in a dark mouth
defineRamp('mterrain.cave', ['#0d0c16', '#12111e', '#181627', '#1f1c31', '#27233c', '#302b48']);
// cut stone stairs and their low walls: a warmer grey granite with darker joints
defineRamp('mterrain.stair', ['#25232a', '#302d34', '#3c383f', '#4a454b', '#585258', '#666065']);

export const MTERRAIN_RAMPS = true;
