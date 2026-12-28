# Editor (`curio.editor`)

Adjusts the light, color and crop of one picture at a time. The original stays as it is unless saving over it is chosen. The plugin makes no connections.

## Install

1. Download `curio-editor-<version>.zip` from the [latest release](https://github.com/Erehr/curio-plugins/releases/latest).
2. In Curio open **Settings › Plugins**, choose **Add plugin › From ZIP file** and select it.
3. Choose **Edit** in the menu of a picture or in the viewer, or open **Editor** from the Plugins menu and drag a picture onto it.

## Use

- **Adjust** has a tab each for light, color, curve, color mixer, color grading, detail and effects. A dot marks what was changed. A middle click resets a slider or color wheel and removes a point of the curve, and an arrow beside one opens the sliders that refine it. The eye at the top of a tab shows the picture without that tab while held.
- **Curve** and **Color mixer** can also be changed in the picture: turn on the button with the up and down arrows, then drag up or down on a tone or a color. **Point color** changes one picked color wherever it is.
- In black and white, **Color mixer** sets how light each color becomes, with the filters of black and white film to start from.
- **Effects** has a vignette, grain, glow, fade, light leak, gradient map and color accent.
- **Masks** change only a part of the picture: a linear or radial gradient, a color or a range of lightness. Up to 8, each limited further by lightness or color. After adding a gradient, drag in the picture to draw it. Shift keeps it straight or round.
- **Crop** also straightens, by a slider or along a line drawn in the picture, turns, flips and corrects perspective and lens distortion.
- **Presets** show in the picture while the pointer is over them. One only sets what it is made of, so light and masks set before stay, and choosing another takes it back. **Save as preset** keeps the chosen tabs of the current settings.
- **Copy settings** and **Paste settings** in the menu at the top right carry them to another picture.
- The comparison is behind a line or side by side. The eye button or `\` shows the original while held, and the warning sign or `J` marks clipped shadows in blue and highlights in red.
- With several pictures selected, the left and right arrow keys go through them.

| Shortcut | Action |
|---|---|
| Ctrl+Z, Ctrl+Y | Undo, redo |
| Ctrl+S | Save |
| Ctrl+Shift+C, Ctrl+Shift+V | Copy settings, paste settings |
| Alt while dragging **Edges only** | Shows what is sharpened |
| Shift, Ctrl on a color wheel | Keeps the hue, keeps the strength |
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

`js/engine.js` draws with the graphics card, `js/shaders.js` holds what it runs and `js/settings.js` turns the sliders into numbers for it. `js/adjust.js`, `js/masks.js`, `js/crop.js` and `js/looks.js` are the panels. Exposure and balance are computed in linear light. Highlights, shadows, clarity and dehaze use a small blurred copy that keeps edges, made once for each picture. The view and the saved file come from the same code, and without any change the result is the original pixel for pixel. A glow is made from the edited picture in small. On an RTX 2070 a picture of 12 megapixels takes up to 15 ms for the view and 90 ms for the pixels of the file.

## Development

`lib/` holds the encoders, as `node get-lib.mjs` downloads them at fixed versions and checks them by their hashes. The script is only needed to change a version.

## Credits

- The order of the steps and much of their math follow [LightCraft](https://github.com/storytold/lightcraft), Apache License 2.0, rewritten in GLSL and simplified.
- Encoders: [jpegli-wasm](https://www.npmjs.com/package/@winrisef/jpegli-wasm) and [jSquash](https://github.com/jamsinclair/jSquash). Their licenses are in `lib/`.
- Icons: [Tabler Icons](https://tabler.io/icons), MIT.
