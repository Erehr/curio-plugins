# Converter (`curio.converter`)

Converts pictures between JPG, PNG, WebP and AVIF, or makes them smaller in the format they have. The result is compared with the original before anything is saved, in the same four ways as in **Duplicates**. The plugin makes no connections.

## Install

1. Download `curio-converter-<version>.zip` from the [latest release](https://github.com/Erehr/curio-plugins/releases/latest).
2. In Curio open **Settings › Plugins**, choose **Add plugin › From ZIP file** and select it.
3. Select pictures and choose **Convert** in their menu, or open **Converter** from the Plugins menu and drag pictures onto it.

## How it works

| Format | Encoders |
|---|---|
| JPG | JPEGLI, whose files are ordinary JPGs, and MozJPEG. The same quality number gives other sizes in each |
| PNG | OxiPNG with all colors, without loss, or with fewer (libimagequant, then OxiPNG) |
| WebP | libwebp |
| AVIF | libavif |

- **Same as original** keeps each picture's format, so a mixed selection is made smaller at once.
- **Lossless** keeps every pixel, so there is no quality or size to choose. A JPG stays one by having its data packed better, about 6% smaller, and is read again to compare it before it is saved. From another format there is no lossless JPG, so the option isn't shown for it. A lossless WebP or AVIF of a JPG is several times larger than the JPG.
- JPG, PNG, WebP, AVIF, BMP and still GIF can be converted. Animations are left as they are.
- JPG has no transparency, so transparent pictures are put on white. **Leave as they are** skips them, except those with only a few clear pixels, such as rounded corners.
- A picture kept in its format is only saved when it gets at least 3% smaller, or when it has metadata to leave out. Then its picture stays as it is, except in an AVIF, which is coded again.
- **As new assets** puts the new file beside the original with its folders, tags, rating, note, link and fields. **In place of the originals** keeps the asset and gives it the new file. The old one goes to the Recycle Bin. Another format than the original's needs **Full** access in a location.
- **Keep metadata** carries over EXIF, XMP and the texts of PNG files. Prompts of image generators are written where their tools and Curio look in the new format: those of AUTOMATIC1111 in the EXIF comment, those of ComfyUI in its text tags. JPG and AVIF hold 64 KB of EXIF, so a large ComfyUI workflow is left out there and the prompt kept. The line below the picture names what won't fit before anything is saved. Turned photos are saved upright, unless **Lossless** keeps their format.
- Colors are converted to sRGB with 8 bits, also by **Lossless** when the format changes. Only a JPG or PNG made smaller without loss keeps its color profile, and a PNG its 16 bits.
- What phones put behind a JPG, such as the video of a motion photo or the bright parts for HDR, stays only with **Lossless** and **Keep metadata**, in the same format.
- **Difference** shows how far each color moved, eight times stronger than it is.
- After other options are chosen, pictures already converted can be converted again.
- Up to six pictures are converted at once, each in a worker of its own. The options can't be changed meanwhile, and a picture taken off the list before its turn is left alone.

## Files

| File | Holds |
|---|---|
| `js/encoders.js` | The encoders, loaded when first used |
| `js/convert.js` | One picture from file to file, and when it is left alone |
| `js/jpeg.js` | A JPG packed better without a change to its picture |
| `js/picture.js` | A picture's file as pixels, upright |
| `js/metadata.js`, `js/tiff.js` | EXIF, XMP and PNG texts read from and written to each format |
| `js/pool.js`, `js/worker.js`, `js/start-worker.js` | Several pictures at once |
| `js/compare.js` | The comparison |

`encoders.js`, `metadata.js`, `picture.js`, `start-worker.js` and `tiff.js` are the same in `curio-upscaler` and `curio-editor`, `compare.js` in `curio-upscaler`. A change belongs in all of them.

## Development

`lib/` holds the encoders, as `node get-lib.mjs` downloads them at fixed versions and checks them by their hashes. The script is only needed to change a version.

## Licenses

Encoders: [jpegli-wasm](https://www.npmjs.com/package/@winrisef/jpegli-wasm), [jSquash](https://github.com/jamsinclair/jSquash) for MozJPEG, OxiPNG, WebP and AVIF, and libimagequant. Their licenses are in `lib/`.
