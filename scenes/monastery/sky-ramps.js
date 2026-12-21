import { defineRamp } from '../../engine/palette.js';

// The monastery sky's colour ramps (dark + cool to light + warm). The clouds keep Homestead's six-tone layout (0-1
// underside and rim, 2 shade, 3 body, 4 lit dots, 5 sunlit tops) so they blend between day, grey, blizzard and night
// without their shading moving, recoloured colder and bluer: the cloud sea is a blue-lilac backdrop a little under
// the snow (which tops out at #d8dde5), so the white peak still reads against it.

defineRamp('mon.sky.cloud', ['#4f5c82', '#67769d', '#8393b9', '#a5b3d4', '#c9d4ea', '#e1e8f5']);
// the clouds that drift past at the island's level and over it: about a tone and a half under the far ones
defineRamp('mon.sky.cloudLow', ['#4a5675', '#566388', '#6c7a9c', '#8693b2', '#a0abc6', '#b6bfd6']);
defineRamp('mon.sky.cloudGrey', ['#384157', '#4b546b', '#626b82', '#7c859a', '#98a0b3', '#b3b9c9']);
// the blizzard's clouds: a pale storm, grey-blue, never the dark slate of a thunderstorm
defineRamp('mon.sky.cloudStorm', ['#4a5469', '#5c667b', '#717b90', '#8a94a8', '#a3acbe', '#b9c1d0']);
// moonlit: bluer than Homestead's teal night
defineRamp('mon.sky.cloudNight', ['#0f1724', '#16212f', '#1e2c3c', '#273849', '#3a4d62', '#4e6479']);

// falling snow: soft flakes, wet sleet, spindrift off the ridges and the summit plume (never pure white)
defineRamp('mon.sky.flake', ['#9eabc2', '#c2cddf', '#dfe6f1', '#eef2f8']);
defineRamp('mon.sky.sleet', ['#6d7a91', '#8794a8', '#c3ccd8', '#dbe1ea']);
defineRamp('mon.sky.drift', ['#a8b5cb', '#c6d0e0', '#dee5f0', '#ebf0f7']);
// diamond dust: ice in the air catching the sun on clear cold days
defineRamp('mon.sky.glint', ['#c8d6e8', '#e4ecf6', '#f6f8fc', '#fffdf4']);
