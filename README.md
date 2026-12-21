# Isle Engine: Snow Monastery

**[Play it in your browser](https://monastery.noxestudio.com/)**. Best in Chrome or Edge on a computer.

A pixel-art 3D world that runs in the browser. The Snow Monastery is a floating peak above a sea of cloud, with a
monastery on its terraces, hot springs, pines, a cable lift and a shy yeti in a cave near the top. You climb it as a
mountaineer with a lamp on his staff and a big pack on his back. Ring the five small bells and the great bell on the
summit answers, the lanterns light up and the aurora opens. It has day and night, seven weathers (a Heavy blizzard
among them), the four seasons, and a looping soundtrack and sound effects made entirely in code.

It is built on the Isle Engine, a small renderer on top of [three.js](https://threejs.org) that draws real 3D at a low
resolution with banded light, dithering and a fixed palette, so every frame reads as pixel art.

![The peak at dawn](screenshots/01-peak-at-dawn.png)
![The lantern climb](screenshots/02-lantern-climb.png)
![The Heavy blizzard](screenshots/03-heavy-blizzard.png)

## Run it

There is no build step and nothing to install. You need Python 3 and a recent Chrome, Edge or Safari. three.js and
the interface fonts load from a CDN, so you need to be online the first time.

```bash
python3 tools/serve.py
```

Then open http://localhost:5197 and click or press a key to start the sound. To use another port, pass it:
`python3 tools/serve.py 8080`.

Use the included server instead of `python3 -m http.server`. It turns off browser caching, so edits to the code show
up on reload, and it keeps up with the hundred or so modules the page loads at once.

## Controls

Press **H** in the game for the full list.

| Keys | What they do |
| --- | --- |
| W A S D or arrows | Walk, or pan in free camera |
| Shift | Run |
| E | Ring a bell or use things |
| Space | Toboggan down a snowy slope on the pack, or hop on the flat |
| Q (hold) | Raise the lamp |
| 1 2 | Mountaineer, free camera |
| Tab | Switch between them |
| [ and ] | Turn the view |
| + and - or the mouse wheel | Zoom |
| O | See the whole mountain |
| Drag or click | Pan the camera, use things |
| T, F, Y | Next hour, weather and season (Shift goes back) |
| , and . | An hour back or forward |
| L | Let the hours run |
| M | Sound on or off |
| P | Save a PNG |
| U | Hide the interface |

The bells you ring are remembered in the browser. Useful URL options: `?save=0` to start fresh and remember nothing,
`?sound=0` for silence, `?hour=21` and `?weather=whiteout` to start at night in the Heavy blizzard, `?season=0` to
`3` for spring to winter (winter is the default), `?pace=1` for a slower walk.

## What is in here

| Path | What it is |
| --- | --- |
| `index.html`, `app.js` | The page and the frame loop |
| `engine/` | The renderer: materials, shaders, light, palette, water, particles, camera |
| `scenes/monastery/` | The world: layout, terrain, water, flora, buildings, lift, props, creatures, sky, the mountaineer, bells, sound |
| `scenes/homestead/`, `scenes/crypt/` | A few shared kits the Monastery builds on (clouds, water, plants, props, the creature and hero rigs), from the engine's first two worlds |
| `ui/` | The on-screen interface |
| `tools/` | Optional tools, see below |
| `screenshots/` | The images in this README |

## Tools

All optional. They need Node 22 or newer and Google Chrome, and the server above running in another terminal.

- `node tools/shot.mjs --q "scene=monastery&hour=6.5" --out exports/review/shot.png` saves a still from headless
  Chrome.
- `node tools/capture.mjs 'monastery-*'` renders the scripted promo clips in `tools/capture/shots/` to
  `exports/x/monastery/` (1080 x 1080 MP4). Add `--still` to a single clip for its poster frame.
- `node scenes/monastery/walk-test.mjs` walks the mountaineer around the mountain and reports snags and falls.
- `node tools/audio/monastery-music.mjs --wav` rebuilds the clips' scores from code as WAV files, and
  `node tools/audio/monastery-music.mjs theme` rebuilds the game's soundtrack. Encoding to AAC and laying music under
  the clips use `afconvert` and Swift, so those steps are macOS only.

If Chrome is somewhere other than the default macOS path, set `CHROME=/path/to/chrome`. Everything the tools write goes
to `exports/`, which is git-ignored.

## Credits

Made by Daniel Jankulovski, [Noxe Studio](https://noxestudio.com).

Built with [three.js](https://threejs.org) (MIT).

## Licence

MIT. See `LICENSE`.
