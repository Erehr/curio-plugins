# Upscaler (`curio.upscaler`)

Enlarges pictures 2, 3 or 4 times with models that run on the computer. The result is compared with the original before anything is saved, in the same four ways as in **Duplicates**. The plugin makes no connections.

## Install

1. Download `curio-upscaler-<version>.zip` from the [latest release](https://github.com/Erehr/curio-plugins/releases/latest).
2. In Curio open **Settings › Plugins**, choose **Add plugin › From ZIP file** and select it.
3. Select pictures and choose **Upscale** in their menu, or open **Upscaler** from the Plugins menu and drag pictures onto it.

## Models

These come with the plugin, as they are small and fast and also run without a graphics card. They are the [LocalSR models](https://github.com/HerRei/localsr-models) by Hermes Reisner, CC BY 4.0, unchanged:

| Choice | Model | For | A tile of 256 px on an RTX 2070 |
|---|---|---|---:|
| Photo | `4xLocalSRPhoto_PULSE-64x8` | Photos | 40 ms |
| Illustration | `4xLocalSRIllustration_PULSE-64x8` | Drawings, prints and vector art | 40 ms |
| Anime | `4xLocalSRAnime_PULSE-64x8` | Anime and cartoons, also from old recordings | 40 ms |

A photo of 0.3 megapixels takes under a second, one of 12 megapixels at 4x about 19 seconds, saving included.

### Other models

The folder button beside **Model** opens `plugin-data/curio.upscaler/models/` in Curio's app data directory. ONNX files put there are listed below the others within a few seconds. They have to take a picture in RGB and enlarge it 2, 3, 4 or 8 times, or give it back at its own size, as those against noise do. The plugin finds out which by running them once. One that can't be used is taken off the list with a notice.

- A model saved as `.pth`, `.pt` or `.safetensors` has to be made into ONNX first: `python to-onnx.py <model>`. It needs the packages torch, spandrel and onnx. The Python of ComfyUI has the first two.
- Take the `fp16` file where there are several. `int8` ones are made for the processor: on the graphics card a tile wasn't done after a minute.
- Their tiles, of 256 px or the size a model is fixed to, up to 1,024 px, are blended where they meet, as some models judge a pixel by the whole tile.

Models to start with, ready as ONNX files:

| Model | For | A tile | License |
|---|---|---:|---|
| [4x NomosWebPhoto RealPLKSR](https://github.com/Phhofm/models/releases/tag/4xNomosWebPhoto_RealPLKSR) | Small and compressed photos, with more detail than **Photo** | 753 ms | CC BY 4.0 |
| [4x Nomos2 RealPLKSR](https://github.com/Phhofm/models/releases/tag/4xNomos2_realplksr_dysample) | The same, sharper | 833 ms | CC BY 4.0 |
| [1x DeNoise RealPLKSR](https://github.com/Phhofm/models/releases/tag/1xDeNoise_realplksr_otf) | Noise | 706 ms | CC BY 4.0 |
| [1x DeJPG RealPLKSR](https://github.com/Phhofm/models/releases/tag/1xDeJPG_realplksr_otf) | JPEG artifacts | 709 ms | CC BY 4.0 |
| [2x Texel 4.5](https://huggingface.co/TheRizzlers/Texel-4.5) | Game textures | 296 ms | CC0 |
| [2x Adore](https://github.com/renarchi/Re-SISR/releases/tag/Adore) | Anime | 35 ms | CC BY-NC-SA 4.0 |

Others tried:

| Model | Kind | A tile |
|---|---|---:|
| 2x AnimeJaNai HD V3.1 Balanced | SPANF3 | 23 ms |
| 2x HFA2k LUDVAE | SPAN | 48 ms |
| 2x Futsuu Anime | Compact | 62 ms |
| 2x AnimeSharpV4 Fast, fp16 | RCAN | 221 ms |
| 2x AnimeSharpV3 | ESRGAN | 350 ms |
| 4x UltraSharp, fp16 | ESRGAN | 910 ms |
| 4x Real-ESRGAN x4plus, fp16 | ESRGAN | 970 ms |
| 2x AnimeSharpV4 | RCAN | 978 ms |
| DAT x2 | DAT | 3,900 ms |

## How it works

- A model always enlarges as many times as it was made for. Smaller sizes are scaled down from that, larger ones can't be chosen. **1×** cleans a picture without enlarging it.
- A picture is enlarged in tiles, of which the comparison needs only those in view. Where too many are in view the difference couldn't be seen, so zooming in is asked for.
- **Actual size** shows each pixel of the enlarged picture on one of the screen's.
- The graphics card is used through WebGPU, in half precision where it can. Without WebGPU, as on Linux, the processor works on up to six tiles at once, about 25 times slower. The line below the picture then says so.
- JPG, PNG, WebP, AVIF, BMP and still GIF can be enlarged. GIF and BMP become PNG with **Same as original**. Animations are left as they are.
- See-through pictures stay so, except as a JPG, where they are put on white.
- The result can have 200 megapixels and 16,384 px on a side, as more takes gigabytes of memory. An AVIF can have 64 megapixels, since its encoder runs out of memory above that.
- The options can't be changed while pictures are enlarged. A picture taken off the list before its turn is left alone.
- **As new assets** puts the new file beside the original as `<name> 4x`, with its folders, tags, rating, note, link and fields. **In place of the originals** keeps the asset and gives it the new file. The old one goes to the Recycle Bin.
- **Keep metadata** carries over EXIF, XMP and prompts, as in Converter.
- Colors are converted to sRGB with 8 bits.

## Files

| File | Holds |
|---|---|
| `js/models.js`, `js/onnx.js` | The models to choose from, and what an added one takes |
| `to-onnx.py` | Makes an ONNX file of a model |
| `js/engine.js`, `js/tile-worker.js` | Runs a model on a tile |
| `js/tiles.js`, `js/start-worker.js` | A picture as tiles, and what they run on |
| `js/file.js`, `js/file-worker.js` | The result as a file |
| `js/compare.js` | The comparison |
| `js/encoders.js`, `js/metadata.js`, `js/picture.js`, `js/tiff.js` | Pictures and their metadata read and written |

`encoders.js`, `metadata.js`, `picture.js`, `start-worker.js` and `tiff.js` are the same in `curio-converter` and `curio-editor`, `compare.js` in `curio-converter`, `file.js` and `file-worker.js` in `curio-editor`. A change belongs in all of them.

## Development

`lib/` holds ONNX Runtime, the models and the encoders, as `node get-lib.mjs` downloads them at fixed versions and checks them by their hashes. The script is only needed to change a version.

## Licenses

The models are by Hermes Reisner under CC BY 4.0, ONNX Runtime is under the MIT License. These and the licenses of the encoders are in `lib/`.
