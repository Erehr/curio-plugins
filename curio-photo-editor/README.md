# Photo editor

Adjusts the light, color and crop of one picture at a time. The original stays as it is unless saving over it is chosen. The plugin makes no connections.

## Install

1. Run `node get-lib.mjs` in this folder. It fetches the encoders into `lib/`, about 4 MB, which isn't in Git.
2. In Curio go to **Settings › Plugins › Add plugin folder** and choose this folder. It needs a build after 1.5.0, whose `item.writeUrl` can change an asset's type and save a file into a group, and which has `item.setMain`. Set `min_curio` to that version once it is released.
3. Choose **Edit photo** in the menu of a picture or in the viewer, or open **Photo editor** from the Plugins menu and drag a picture onto it.

## Use

- **Adjust** has a tab each for light, color, curve, color mixer, color grading, detail and effects. A dot marks what was changed. Double-clicking a slider resets it.
- **Crop** also straightens, turns and flips. **Presets** can be made weaker, and the current settings saved as one.
- The comparison is behind a line or side by side. The eye button or `\` shows the original while held, and the warning sign or `J` marks clipped shadows in blue and highlights in red.
- With several pictures selected, the left and right arrow keys go through them.

| Shortcut | Action |
|---|---|
| Ctrl+Z, Ctrl+Y | Undo, redo |
| Ctrl+S | Save |
| Wheel, right-drag | Zoom |
| Double-click | Actual size or fit |

## Saving

| Choice | Result |
|---|---|
| New version | A file beside the original, grouped into the asset with the role `version` and made its main file, so the library shows it. Not possible in a read-only location |
| This version | The open version is replaced |
| New asset | A file beside the original |
| Over the original | The same asset with the new file. The old one goes to the Recycle Bin. A GIF or BMP that keeps its format becomes a PNG |

**Versions** lists the original and every version in the asset's group. One made here opens with its sliders on the pixels of the original, so nothing is lost by saving it many times. One from elsewhere opens as the picture it is. The arrow on a picture makes it the main one, as **Set as main** does in the Inspector.

Settings are kept for each picture in the library, also when nothing was saved. A dot in **Versions** marks one with changes that were not saved.

After saving over the original, versions made from it earlier stay as files, without their sliders.

## Limits

- Pictures are edited in 8 bits per channel. RAW, HEIC, TIFF and PSD come from Curio's preview, up to 8192 pixels on the longer side, so there is less to recover in highlights than in a program for RAW, and only a HEIC's metadata is carried over. **Save** says so when a picture had to be made smaller.
- Animated pictures can't be edited.
- WebGL 2 is needed.

## How it works

`js/engine.js` draws with the graphics card, `js/shaders.js` holds what it runs and `js/settings.js` turns the sliders into numbers for it. Exposure and balance are computed in linear light. Highlights, shadows, clarity and dehaze use a small blurred copy that keeps edges, made once for each picture. The view and the saved file come from the same code, and without any change the result is the original pixel for pixel. On an RTX 2070 a picture of 12 megapixels takes 4 ms for the view and up to 240 ms for the file.

## Credits

- The order of the steps and much of their math follow [LightCraft](https://github.com/storytold/lightcraft), Apache License 2.0, rewritten in GLSL and simplified.
- Encoders: [jpegli-wasm](https://www.npmjs.com/package/@winrisef/jpegli-wasm) and [jSquash](https://github.com/jamsinclair/jSquash). Their licenses are in `lib/`.
- Icons: [Tabler Icons](https://tabler.io/icons), MIT.
