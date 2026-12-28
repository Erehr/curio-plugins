# AI search (`curio.ai-search`)

Finds assets by what they show and by what their own text means: `blue car` finds pictures of blue cars, whatever they are named, and `invoice` finds a file tagged `faktura`. The model, [EmbeddingGemma 2](https://huggingface.co/google/embeddinggemma-2), runs on the computer. The only connection the plugin makes is the download of the model, and that can be done by hand as well.

## Install

1. Download `curio-ai-search-<version>.zip` from the [latest release](https://github.com/Erehr/curio-plugins/releases/latest).
2. In Curio open **Settings › Plugins**, choose **Add plugin › From ZIP file** and select it.
3. Open **AI search** in the sidebar and choose **Download**, about 290 MB, or 316 MB where the graphics card has no half precision (`shader-f16`). Or get the files named in `js/models.js` from huggingface.co at the revision given there, and choose **Use a folder with the files**.

## How it works

- Every image, video, document, archive, song and 3D model with a thumbnail is indexed by that thumbnail while Curio is open, once the view has been opened. Progress shows in Curio's notices, and cancelling it there turns **Indexing** off.
- The names, notes, tags, folders and links of all assets are indexed too, also of those without a thumbnail. Folders count with those above them, and in a location those on the disk do. Of a link the site and what is written out in the address are read, as in `/blue-car-at-night`. File extensions, numbers and codes in a name, as in `IMG_1234`, are left out, and of `beach12` only `beach` is read. Of a note the first 5,000 characters are read.
- An asset is placed by its picture or by its best matching tag, name, folder, link or sentence, whichever is closer to the search. A search needn't be in the language of the text. A single word that exists in several languages, such as `pies`, is found less surely than a sentence.
- Changed text is indexed again within seconds, without the picture. So is a new thumbnail. An index made before texts were included keeps its pictures and gets only the texts.
- Fields, those of plugins too, such as a title or a prompt, aren't used. The library's own search finds those.
- The index is in the library's cache folder: it moves with the library and isn't in backups. Each **Detail** has an index of its own for pictures, texts are shared.
- The search box in the toolbar belongs to the view while it shows. Up to 5,000 of the closest assets are listed in Curio's own grid, best match first, where the Filter bar, selection and menus work as anywhere else.
- **Find similar** in an asset's menu lists what looks most like it, whatever its text. **AI search** in the sidebar, chosen once more, goes back to the start.
- The model is in `plugin-data/curio.ai-search/embeddinggemma-2-daa72c5/` in Curio's app data directory (`%APPDATA%\Curio` on Windows), under its own file names, and serves every library. Removing the plugin in Curio deletes it. It is loaded while the view shows, taking about 320 MB of the graphics card's memory, and unloaded five minutes after the last use elsewhere.
- The options are in **Settings › Plugins › AI search**.

## Limits

- The plugin is made for Curio on a computer. `curio-server` has no web view to run the model in.
- Without WebGPU, as on Linux, everything runs on one processor thread and is slow.

## Files

| File | Holds |
|---|---|
| `js/models.js` | The models to choose from: a new one of a known kind is one entry |
| `js/files.js` | The model's files: download, folder, removal |
| `js/embedder.js` | Runs a model. A new kind of model needs an adapter in `KINDS` |
| `js/texts.js` | Which texts of an asset are indexed, and in what parts |
| `js/vectors.js` | The index: its files, its scores |
| `js/indexer.js` | What is left to index |
| `js/search.js` | The order of the results from pictures and texts |
| `app.js` | The view |
| `settings.js` | The options |

## Development

`lib/` holds transformers.js and ONNX Runtime, as `node get-lib.mjs` downloads them at fixed versions and checks them by their hashes. The script is only needed to change a version.

## Licenses

EmbeddingGemma 2 and transformers.js are under the Apache License 2.0, ONNX Runtime under the MIT License. The texts are in `lib/`.
