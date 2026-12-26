# AI search

Finds assets by what they show: `blue car` finds pictures of blue cars, whatever they are named. The model, EmbeddingGemma 2, runs on this computer. The only connection the plugin makes is the download of the model, and that can be done by hand as well.

## Install

1. Run `node get-lib.mjs` in this folder. It fetches transformers.js and ONNX Runtime into `lib/`, which isn't in Git.
2. In Curio go to **Settings › Plugins › Add plugin folder** and choose this folder. It needs a build after 1.5.0, with `plugin.cache`, `plugin.data`, `plugin.search` and `view.showItems`. Set `min_curio` to that version once it is released.
3. Open **AI search** in the sidebar and choose **Download**, about 290 MB, or 316 MB where the graphics card has no half precision (`shader-f16`). Or get the files named in `js/models.js` from huggingface.co at the revision given there, and choose **Use a folder with the files**.

## How it works

- Every image, video, document, archive, song and 3D model with a thumbnail is indexed by that thumbnail while Curio is open, once the view has been opened. Progress shows in Curio's notices, and cancelling it there turns **Indexing** off.
- The index is in the library's cache folder: it moves with the library and isn't in backups. Each **Detail** has an index of its own.
- The search box in the toolbar belongs to the view while it shows. Up to 5,000 of the closest assets are listed in Curio's own grid, best match first, where the Filter bar, selection and menus work as anywhere else.
- **Find similar** in an asset's menu lists what looks most like it. **AI search** in the sidebar, chosen once more, goes back to the start.
- The model is in `plugin-data/curio.ai-search/embeddinggemma-2-daa72c5/` in Curio's app data directory (`%APPDATA%\Curio` on Windows), under its own file names, and serves every library. Removing the plugin in Curio deletes it. It is loaded while the view shows, taking about 320 MB of the graphics card's memory, and unloaded five minutes after the last use elsewhere.
- The options are in **Settings › Plugins › AI search**.
- `curio-server` has no web view to run the model in, so the plugin needs Curio on a computer.
- Without WebGPU, as on Linux, everything runs on one processor thread and is slow.

## Files

| File | Holds |
|---|---|
| `js/models.js` | The models to choose from: a new one of a known kind is one entry |
| `js/files.js` | The model's files: download, folder, removal |
| `js/embedder.js` | Runs a model. A new kind of model needs an adapter in `KINDS` |
| `js/vectors.js` | The index: its files, its search |
| `js/indexer.js` | What is left to index |
| `app.js` | The view |
| `settings.js` | The options |
