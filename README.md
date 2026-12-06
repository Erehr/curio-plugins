<div align="center">
  <img src=".github/logo.svg" alt="Curio logo" width="76" height="76" />
  <h1>Curio Plugins</h1>
  <p><strong>Official optional plugins for Curio.</strong><br />Ebooks, PDFs &amp; comics reader, EPUB metadata fetcher &amp; polisher, interactive 3D model viewer, AI generation metadata &amp; model manager, and yt-dlp / gallery-dl media downloader — built on Curio's public API and plugin pages.</p>

  <p>
    <img src="https://img.shields.io/badge/license-GPL--3.0-3B9160?style=flat-square" alt="License: GNU GPL v3" />
    <img src="https://img.shields.io/badge/plugins-5%20official-2b2f36?style=flat-square" alt="5 official plugins" />
    <img src="https://img.shields.io/badge/Curio-Plugin%20API%20v1-2b2f36?style=flat-square" alt="Curio Plugin API v1" />
  </p>

  <p>
    <a href="#included-plugins">Included Plugins</a> &middot;
    <a href="#installation">Installation</a> &middot;
    <a href="#permissions">Permissions</a> &middot;
    <a href="#building-plugins">Building Plugins</a> &middot;
    <a href="#credits-and-license">License</a>
  </p>
</div>

---

## Overview

Each top-level directory in this repository is a standalone plugin for [**Curio**](https://github.com/Erehr/curio). All five are built solely on Curio's public API, declarative `plugin.json` manifest, and sandboxed plugin pages — nothing inside Curio depends on them. Without them, Curio still indexes these files normally with standard thumbnails and built-in properties; enabling a plugin adds rich viewers, custom thumbnailers, metadata extraction, Inspector widgets, search filters, or integrated media downloaders.

---

## Included Plugins

| Plugin | Folder | Formats | Highlights |
|---|---|---|---|
| **Reader** | [`curio-reader`](curio-reader/) | `epub`, `pdf`, `mobi`, `azw3`, `azw`, `prc`, `fb2`, `fbz`, `cbz`, `cb7` | Full book, PDF & comic viewer, layouts & RTL spreads, bookmarks, reading progress, 15 indexed fields, Reading/Book/Series/Genres Inspector widgets. |
| **Book Metadata** | [`curio-book-metadata`](curio-book-metadata/) | `epub` | Fetches book metadata and high-resolution covers from Goodreads, Apple Books, Open Library and Google Books with side-by-side diff review, optional EPUB polishing and template renaming. |
| **3D Models** | [`curio-models`](curio-models/) | `stl`, `3mf`, `obj` (`+ .mtl`), `gltf` (`+ .bin`), `glb`, `ply` | Interactive Three.js viewer & thumbnail renderer, orbit/grid/wireframe/texture controls, triangle/size/unit fields, grouped `Model size (mm)` filter. |
| **AI Generation** | [`curio-ai-generated`](curio-ai-generated/) | Images (`png`, `jpg`, `webp`, `heic`, `avif`, RAW…) & models (`safetensors`, `sft`, `ckpt`, `gguf`) | Extracts A1111/Forge, ComfyUI & NovelAI prompts/LoRAs, groups model previews & Civitai sidecars, downloads images, posts & models from Civitai, and reverse-searches matching images from a model file. |
| **Downloader** | [`curio-downloader`](curio-downloader/) | Video, audio & image galleries (`yt-dlp`, `gallery-dl`) | Integrates `yt-dlp` and `gallery-dl` into Curio's **Downloads** window with live progress, per-downloader toggles and embedded quality/format settings. |

### Reader (`curio-reader`)
- **Unified reading experience**: Read EPUB, MOBI, AZW3, FB2, PDF, and CBZ/CB7 comic archives inside Curio's viewer with single-page, double-page spread, continuous scroll, right-to-left (manga) mode, comic page grids, in-book search, table of contents, footnotes, and bookmarks.
- **Reading tracker & metadata**: Automatically extracts `title`, `author`, `series`, paired `series_index`, `pages`, `words`, `published`, `publisher`, `language`, `isbn`, `identifiers`, and `genre`, plus tracks `read_state`, `read_progress`, and `read_date` per file.
- **Inspector widgets**: Adds **Reading**, **Book**, **Series**, and **Genres** widgets alongside Curio's built-in metadata.

### Book Metadata (`curio-book-metadata`)
- **Multi-source lookup & cover picker**: Queries Goodreads, Apple Books, Open Library, Google Books and large Kindle covers for selected EPUBs, with strict/balanced match validation, series page resolution and manual source switching.
- **Review before applying**: Inspect every proposed field diff and alternate cover side-by-side before updating Curio's Reader fields (`write_fields`) and cover thumbnails.
- **Optional EPUB polish & rename**: Optionally embeds updated metadata and covers into the EPUB file, cleans Calibre jackets/unused CSS/embedded fonts, upgrades to EPUB 3, and renames files from a template. See [`curio-book-metadata/README.md`](curio-book-metadata/README.md).

### 3D Models (`curio-models`)
- **Interactive viewport & thumbnails**: Renders 3D thumbnails automatically and opens an interactive orbit viewer with floor grid, edge/wireframe overlay, texture toggling, lighting/shading presets, and fit-to-view controls.
- **Automatic companions**: Groups `.obj` files with sibling `.mtl` material files and `.gltf` files with sibling `.bin` buffers into a single asset.
- **Geometry metadata**: Indexes `model_triangles`, `model_width`, `model_depth`, `model_height` (grouped under **Model size (mm)** in the Filter bar), `model_unit`, `model_textured`, plus optional `model_vertices` and `model_objects`. See [`curio-models/README.md`](curio-models/README.md) for format details.

### AI Generation (`curio-ai-generated`)
- **Prompt & parameter extraction**: Reads generation parameters embedded by Stable Diffusion WebUI (A1111, Forge), ComfyUI, and NovelAI into `prompt`, `negative_prompt`, `model`, `model_hash`, `vae`, paired `lora` + `lora_strength`, `sampler`, `scheduler`, `steps`, `cfg`, `seed`, `denoise`, `clip_skip`, and `software`.
- **Model weight management**: Recognizes `.safetensors`, `.sft`, `.ckpt`, and `.gguf` files, groups sibling preview images (as cover) and Civitai JSON metadata sidecars, and indexes `model_type`, `base_model`, `model_version`, `creator`, and `trigger_words`.
- **Civitai downloader**: Downloads Civitai images, posts and model/LoRA files (with format/precision selection, cover preview and `.metadata.json` companions) directly through Curio's **Downloads** window.
- **Cross-lookup**: Opening a checkpoint or LoRA file jumps straight to all images in your library generated with that model (`open.show_with`).

### Downloader (`curio-downloader`)
- **Queue integration**: Registers `yt-dlp` (YouTube, Vimeo, Twitch, TikTok, SoundCloud, Bandcamp and more) and `gallery-dl` (Pixiv, X/Twitter, Instagram, ArtStation, DeviantArt, Danbooru, Bluesky, Reddit and more) directly inside Curio's **Downloads** window.
- **Cross-platform, no binaries bundled**: Pure HTML and JavaScript invoking your installed `yt-dlp`, `gallery-dl` and optional `ffmpeg` from **Settings › Plugins › Tools**.
- **Embedded controls**: Quality, format, video codec, subtitles, speed limit, request delay, browser cookies and extra-flag controls live directly inside the **Downloads** window. See [`curio-downloader/README.md`](curio-downloader/README.md).

---

## Installation

You can install individual plugins directly from a cloned checkout or downloaded release archive:

1. Open **Settings › Plugins** in Curio.
2. Click **Add plugin folder** and select one of the plugin directories containing `plugin.json` (`curio-reader`, `curio-book-metadata`, `curio-models`, `curio-ai-generated`, or `curio-downloader`).
3. Curio registers the folder, enables the plugin for the active library, and grants its declared permissions.
4. For existing libraries, expand the plugin row in **Settings › Plugins** and click **Read missing** to extract metadata and generate thumbnails for files already in the library.

Alternatively, copy any plugin directory (`curio-reader/`, `curio-book-metadata/`, `curio-models/`, `curio-ai-generated/`, `curio-downloader/`) into:
- **App plugins folder** (available to all libraries): `%APPDATA%\Curio\plugins` (Windows) or `~/.local/share/Curio/plugins` (Linux).
- **Library plugins folder** (travels with a library): `<Library>.curio/plugins/`.

---

## Permissions

Every plugin runs inside Curio's sandboxed `plugin://` runtime with only the permissions it declares:

| Plugin | Permissions requested in `plugin.json` | Network / Exec |
|---|---|---|
| `curio-reader` | `metadata.read`, `metadata.write`, `files.read`, `files.write`, `ui` | None |
| `curio-book-metadata` | `metadata.read`, `metadata.write`, `files.read`, `files.write`, `ui`, `network` | Goodreads, Apple Books, Open Library, Google Books, Amazon covers |
| `curio-models` | `metadata.read`, `metadata.write`, `files.read`, `ui` | None |
| `curio-ai-generated` | `library.read`, `files.read`, `files.write`, `metadata.write`, `network`, `cookies`, `ui` | `civitai.com`, `civitai.red`, `civitai.green` |
| `curio-downloader` | `library.read`, `files.write`, `metadata.write`, `exec`, `cookies` | Runs system `yt-dlp` / `gallery-dl` |

You can review or restrict any permission per library by expanding the plugin row in **Settings › Plugins**.

---

## Building Plugins

These five plugins also serve as real-world references for Curio's plugin platform — custom viewers, toolbar controls (`viewer_tools` / `viewer_keys`), page thumbnailers, page extractors, companion file grouping, paired custom fields, downloaders, and Inspector widgets. See Curio's [Plugins documentation](https://erehr.github.io/curio/plugins/) for the complete manifest, hooks, and plugin page reference.

## Related Repositories

- [**Erehr/curio**](https://github.com/Erehr/curio) — Curio desktop app and [documentation](https://erehr.github.io/curio/).
- [**Erehr/curio-extension**](https://github.com/Erehr/curio-extension) — **Send to Curio** browser extension for Chromium browsers.

---

## Credits and License

All plugins in this repository are free software under the **GNU General Public License v3.0** ([LICENSE](LICENSE)), matching Curio itself. Vendored third-party libraries retain their own licenses, included inside each plugin's `assets/vendor/` directory:

| Library | Used in | License |
|---|---|---|
| [pdf.js](https://mozilla.github.io/pdf.js/) | `curio-reader` | Apache-2.0 |
| [foliate-js](https://github.com/johnfactotum/foliate-js) | `curio-reader` | MIT |
| [three.js](https://threejs.org/) | `curio-models` | MIT |
