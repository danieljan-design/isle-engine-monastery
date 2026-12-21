import { defineRamp } from '../../engine/palette.js';

// The Snow Monastery's water and ice colours (docs/monastery/water.md). Every ramp runs dark and cool to light and
// warm, and nothing reaches pure white (the snow tops out at #d8dde5): ice is a step bluer than the snow, the hot
// springs are the one milky turquoise in a white and blue world, muted like the island's water, never candy.

// the hot springs (look round 1): deep teal-blue at the dark end (the middle of a pool), a milky, greyed turquoise at
// the light end (the shallow sinter shelves round the rim); less saturated than before, so it sits with the palette
defineRamp('mwater.spring', ['#1b2d3f', '#21384d', '#29455a', '#335365', '#426370', '#56767d', '#6c8a8b', '#86a19c']);
// the milk: the springs' second tone in slow drifting patches, paler and greyer (the mineral cloud in the water)
defineRamp('mwater.milk', ['#2a3e49', '#344d57', '#405d66', '#4f6e76', '#628087', '#779396', '#8ea7a6', '#a6bab5']);
// the springs by night: a deep teal sheet a little lighter than the moonlit snow round it (the warm water's faint
// glow), its rings and drifts a step up, lamp light warmer
defineRamp('mwater.night', ['#172b36', '#1c3542', '#22414e', '#2a505b', '#356069', '#447278', '#58878a']);
// the ice and slush crust round the pools (a pale blue grey a step under the snow); in summer wet sinter stone
defineRamp('mwater.crust', {
  winter: ['#414a68', '#535d7c', '#6a7493', '#828cac', '#9ba5c2', '#b6bed4', '#cbd1e0'],
  spring: ['#4a5463', '#5d6877', '#737d89', '#8a929b', '#9fa6ac', '#b2b7b9', '#c3c6c4'],
  summer: ['#3d4140', '#4e524f', '#62655f', '#777870', '#8b8b81', '#9d9c90', '#adab9e'],
  autumn: ['#454a52', '#575c63', '#6c7076', '#82858a', '#97989b', '#a9a9a9', '#b9b8b5'],
});
// the sinter (look round 1): the cream travertine the warm water has built into the pools' scalloped lips and the
// terraced walls between them, a warm stone among the cool snow (muted, never yellow)
defineRamp('mwater.sinter', ['#3e3a3b', '#534c4a', '#6a625b', '#81786c', '#988f80', '#aca393', '#bcb4a5', '#c9c2b4']);
// ...and by night (water.js swaps them in after dusk): a cool and a warm grey, so under the teal moonlight the lips
// read as pale stone a step under the snow instead of an olive-yellow ring
defineRamp('mwater.sinterN', ['#3a3b44', '#4b4c57', '#5e5f6b', '#727380', '#868795', '#9a9ba8', '#acadb8', '#bbbcc5']);
defineRamp('mwater.ochreN', ['#34353a', '#45464b', '#57585c', '#6a6a6c', '#7b7b7b', '#8b8a88', '#9a9894']);
// mineral stain down the overflow lips and in streaks down the terrace faces (a muted orange-brown rust)
defineRamp('mwater.stain', ['#3f2e2d', '#553a31', '#6b4834', '#81583a', '#946945', '#a47b55', '#b18d68']);
// the warm mat at the waterline (algae and minerals where the hot water laps the sinter): a muted ochre
defineRamp('mwater.ochre', ['#38352f', '#4b4535', '#5f573f', '#72684a', '#847956', '#948964', '#a29874']);
// the Frozen Fall and the frozen spill: blue ice, blue-white streaks, frost; never brighter than the snow's top
defineRamp('mwater.ice', ['#24344d', '#2d425e', '#3a5373', '#4b6788', '#607d9c', '#7a95b1', '#99afc6', '#bac8d9']);
// the live trickle over the ice (and the spill): pale grey cyan streaks
defineRamp('mwater.fall', ['#33495e', '#4b6679', '#668395', '#809baa', '#9cb3c0', '#b4c6d0', '#c9d5dc']);
// icicles: glassy blue at the root, pale towards the tip
defineRamp('mwater.icicle', ['#36536a', '#46677f', '#5a7d94', '#7194a9', '#8eabbd', '#adc3d1', '#c6d5df']);
// the frozen tarn: dark polished ice (clear patches), its frosted milky body, the cracks
defineRamp('mwater.tarn', {
  winter: ['#1d2c3d', '#25384c', '#30475c', '#3e586e', '#516c81', '#678296', '#8099ab', '#9ab0bf'],
  summer: ['#1c2a33', '#243541', '#2d4250', '#38505e', '#465f6c', '#566f7a', '#6a828a', '#7f949a'],
});
// the tarn's frost and the snow dusted on it (the ground's snow ramp's lit half, a touch bluer)
defineRamp('mwater.frost', ['#6c7895', '#7f8ba7', '#939fb8', '#a8b2c8', '#bcc5d6', '#cdd3e0']);
// steam and spray glints are plain colours in their own files (they are drawn by the hour, not lit)
