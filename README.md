<div align="center">
  <img src=".github/logo.svg" alt="Curio logo" width="76" height="76" />
  <h1>Curio Plugins</h1>
  <p><strong>Official optional plugins for Curio.</strong><br />AI search, a photo map, a photo editor, converter and upscaler, details of AI-generated files and books, and media downloads.</p>

  <p>
    <img src="https://img.shields.io/badge/license-GPL--3.0-3B9160?style=flat-square" alt="License: GNU GPL v3" />
    <img src="https://img.shields.io/badge/plugins-8%20official-2b2f36?style=flat-square" alt="8 official plugins" />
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

Each folder of this repository is a plugin for [**Curio**](https://github.com/Erehr/curio), made only with its public [plugin API](https://erehr.github.io/curio/plugins/).

Everything runs on the computer, without online AI services. A plugin connects only to the sites listed under [Permissions](#permissions).

---

## Included Plugins

<table>
  <tr>
    <td width="50%" valign="top"><img src=".github/images/ai-search.webp" alt="AI search showing boats and lakes for the search a boat on calm water" /><br /><strong><a href="#ai-search">AI search</a></strong>: Finds assets by what they show and by the meaning of their names, notes and tags.</td>
    <td width="50%" valign="top"><img src=".github/images/map.webp" alt="Photos on the map of Europe, grouped by place" /><br /><strong><a href="#map">Map</a></strong>: Shows photos with a location on a world map that works offline.</td>
  </tr>
  <tr>
    <td width="50%" valign="top"><img src=".github/images/editor.webp" alt="Editor with a photo of balloons behind a comparison line, and the light sliders" /><br /><strong><a href="#editor">Editor</a></strong>: Adjusts light, color and crop of a picture, with masks, presets and versions.</td>
    <td width="50%" valign="top"><img src=".github/images/converter.webp" alt="Converter comparing a JPG with its WebP, which is 13% smaller" /><br /><strong><a href="#converter">Converter</a></strong>: Converts pictures between JPG, PNG, WebP and AVIF, or makes the files smaller.</td>
  </tr>
  <tr>
    <td width="50%" valign="top"><img src=".github/images/upscaler.webp" alt="Upscaler comparing a photo of cable cars with one twice as large" /><br /><strong><a href="#upscaler">Upscaler</a></strong>: Enlarges photos, illustrations and anime 2 to 4 times with local models.</td>
    <td width="50%" valign="top"><img src=".github/images/book-metadata.webp" alt="Book Metadata with the details and covers found for Moby-Dick beside those of the book" /><br /><strong><a href="#book-metadata">Book Metadata</a></strong>: Finds details and large covers for EPUB books, and cleans up the files.</td>
  </tr>
  <tr>
    <td width="50%" valign="top"><img src=".github/images/ai-generation.webp" alt="AI-generated picture in the viewer, with its prompt, model, sampler and steps in the Inspector" /><br /><strong><a href="#ai-generation">AI generation</a></strong>: Reads prompts and settings of AI-generated pictures and videos, and manages model files.</td>
    <td width="50%" valign="top"><img src=".github/images/downloader.webp" alt="Downloads window with seven YouTube videos ready to download and the options for video and audio" /><br /><strong><a href="#downloader">Downloader</a></strong>: Downloads videos, music and galleries with yt-dlp and gallery-dl.</td>
  </tr>
</table>

### AI search

- **By picture and by meaning**: `blue car` finds a photo of one, whatever its file is named, and `invoice` finds a file tagged `faktura`. **Find similar** lists what looks most like an asset.
- **In Curio's own grid**: up to 5,000 results, best match first, narrowed with the Filter bar.
- **Local model**: EmbeddingGemma 2 is downloaded once, about 290 MB, and uses the graphics card where it can.

### Map

- **Offline**: the world map comes with the plugin. Street maps around the photos, or for the area on screen, can be downloaded once.
- **Works with search**: the search box and Filter bar narrow what is on the map, and photos of an area open in the grid.

### Editor

- **Adjustments**: light, color, curves, color grading, sharpening, noise reduction and effects, for the whole picture or a part of it.
- **Crop**: fixed ratios, straightening, perspective and lens distortion.
- **Versions**: a save adds a version grouped with the original by default. It opens again with its sliders.

### Converter

- **Current encoders**: JPEGLI and MozJPEG for JPG, OxiPNG and libimagequant for PNG, libwebp and libavif.
- **One picture or many**: with or without loss, compared with the original before anything is saved.
- **Details are kept**: tags, rating, notes and fields, and EXIF, XMP and the prompts of image generators. What won't fit in the new format is named before saving.

### Upscaler

- **Three models included**: small and fast, for photos, illustrations and anime. They also run without a graphics card, only slower.
- **Other models**: ONNX files put in the folder opened beside **Model** are listed too, also those that clean a picture without enlarging it. `to-onnx.py` in the plugin's folder converts `.pth` and `.safetensors` files.
- **Models to start with**: [NomosWebPhoto](https://github.com/Phhofm/models/releases/tag/4xNomosWebPhoto_RealPLKSR) and [Nomos2](https://github.com/Phhofm/models/releases/tag/4xNomos2_realplksr_dysample) for photos, [Adore](https://github.com/renarchi/Re-SISR/releases/tag/Adore) for anime, [Texel](https://huggingface.co/TheRizzlers/Texel-4.5) for game textures, [DeNoise](https://github.com/Phhofm/models/releases/tag/1xDeNoise_realplksr_otf) and [DeJPG](https://github.com/Phhofm/models/releases/tag/1xDeJPG_realplksr_otf) for cleaning.

### Book Metadata

- **Four sources**: Goodreads, Apple Books, Open Library and Google Books, with a manual search and Kindle covers. Everything found can be reviewed before it is applied.
- **EPUB files**: optionally, details and cover are written into the file, its code is cleaned, and EPUB 2 becomes EPUB 3. The original goes to the Recycle Bin.

### AI generation

- **Prompts and settings**: from ComfyUI, Stable Diffusion WebUI (A1111, Forge), Fooocus, SwarmUI, InvokeAI and NovelAI pictures, and from ComfyUI videos. Each is a field to search and filter by. The [documentation](https://erehr.github.io/curio/features/viewer/ai/) lists them.
- **Model files**: checkpoints and LoRAs are grouped with their previews and Civitai details. Opening one shows every picture made with it.
- **Civitai downloads**: images, posts, user profiles and models, with their artist, settings and tags.

### Downloader

- **yt-dlp**: YouTube, Vimeo, Twitch, TikTok, SoundCloud, Bandcamp and more, with channels and playlists split into entries of their own.
- **gallery-dl**: Pixiv, X, Instagram, ArtStation, DeviantArt, Danbooru, Bluesky, Reddit and more.
- **Installed programs or separate copies**: installed ones are used by default. The plugin's settings can download, update and remove copies. FFmpeg is needed to join separate video and sound in the best quality.

---

## Installation

1. Download the ZIP file of a plugin from the [latest release](https://github.com/Erehr/curio-plugins/releases/latest). It doesn't need to be unpacked.
2. In Curio open **Settings › Plugins**, choose **Add plugin › From ZIP file** and select it. The plugin is then on in every library, with the permissions it asks for.
3. After adding **AI generation**, expand it there and choose **Rescan missing** to read files that were in the library before. The other plugins don't need this.

To update a plugin, add its newer ZIP file. Settings and data stay.

- **On Android**: tap **Add from ZIP file** in **Settings › Plugins** with a library of the phone open. Downloader doesn't load there, because Android doesn't let an app add programs. AI search, Converter, Editor and Upscaler are made for a computer.
- **On `curio-server`**: copy the unpacked folder into `plugins` in the data folder and restart. See [Plugins on a server](https://erehr.github.io/curio/features/libraries/server/#plugins). AI search needs Curio on a computer.
- **From a checkout of this repository**: choose **Add plugin › From folder** and one of the folders. Curio uses it where it is.

A plugin needs the version of Curio it was released with, or a newer one. An older Curio keeps it off and names the version needed.

---

## Permissions

Every plugin runs inside Curio's sandboxed `plugin://` runtime with only the permissions it declares:

| Plugin | Permissions requested in `plugin.json` | Connections and programs |
|---|---|---|
| AI search | `metadata.read`, `files.read`, `ui`, `network` | `huggingface.co`, once for the model |
| Map | `metadata.read`, `files.read`, `ui`, `network` | `data.source.coop`, only for street maps |
| Editor | `library.read`, `metadata.read`, `metadata.write`, `files.read`, `files.write`, `ui` | None |
| Converter | `metadata.read`, `files.read`, `files.write`, `ui` | None |
| Upscaler | `metadata.read`, `files.read`, `files.write`, `ui` | None |
| AI generation | `library.read`, `metadata.read`, `metadata.write`, `files.read`, `files.write`, `ui`, `network`, `cookies` | `civitai.com`, `civitai.red`, `civitai.green`, for downloads |
| Book Metadata | `metadata.read`, `metadata.write`, `files.read`, `files.write`, `ui`, `network` | Goodreads, Apple Books, Open Library, Internet Archive, Google Books, Amazon covers |
| Downloader | `library.read`, `files.write`, `exec`, `cookies` | Runs yt-dlp and gallery-dl, and gets them from GitHub and Codeberg when asked |

Review or restrict any permission per library by expanding the plugin row in **Settings › Plugins**.

---

## Building Plugins

These plugins also serve as examples for Curio's plugin platform: views with their own search or display, windows, actions, grouped files, paired fields, metadata readers and downloaders. See Curio's [Plugins documentation](https://erehr.github.io/curio/plugins/) for the complete manifest, hooks, and plugin page reference.

## Related Repositories

- [**Erehr/curio**](https://github.com/Erehr/curio) - Curio, its Android app and server, and [documentation](https://erehr.github.io/curio/).
- [**Erehr/curio-extension**](https://github.com/Erehr/curio-extension) - **Send to Curio** browser extension for Chromium browsers and Firefox.

---

## Credits and License

All plugins in this repository are free software under the **GNU General Public License v3.0** ([LICENSE](LICENSE)), matching Curio itself. Libraries, models and map data that come with a plugin keep their own licenses, which are in its `lib/` folder.

- **Map**: map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, ODbL, drawn with MapLibre GL JS, PMTiles and the Protomaps styles.
- **Upscaler**: [LocalSR models](https://github.com/HerRei/localsr-models) by Hermes Reisner, CC BY 4.0, unchanged.
- **Editor**: the order of the steps and much of their math follow [LightCraft](https://github.com/storytold/lightcraft), Apache License 2.0. Icons by [Tabler](https://tabler.io/icons), MIT.
- **Converter, Editor and Upscaler**: encoders from [jSquash](https://github.com/jamsinclair/jSquash) and [jpegli-wasm](https://www.npmjs.com/package/@winrisef/jpegli-wasm).
