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

Each folder of this repository is a plugin of its own for [**Curio**](https://github.com/Erehr/curio). They use only Curio's public API, a `plugin.json` manifest and sandboxed plugin pages, and nothing inside Curio depends on them.

Everything runs on the computer, without online AI services. A plugin connects only to the sites listed under [Permissions](#permissions).

---

## Included Plugins

| | Plugin | For | What it does |
|---|---|---|---|
| **Find** | [AI search](#ai-search) | All assets | Finds assets by what they show and by the meaning of their names, notes and tags |
| | [Map](#map) | Photos with a location | Shows photos on a world map that works without internet |
| **Edit** | [Editor](#editor) | Pictures | Adjusts light, color and crop without changing the original |
| | [Converter](#converter) | Pictures | Converts between JPG, PNG, WebP and AVIF, or makes files smaller |
| | [Upscaler](#upscaler) | Pictures | Enlarges pictures 2 to 4 times with local models |
| **Details** | [AI generation](#ai-generation) | AI-generated pictures and videos, models | Reads prompts and settings, manages model files, downloads from Civitai |
| | [Book Metadata](#book-metadata) | EPUB books | Finds details and covers, and cleans up EPUB files |
| **Download** | [Downloader](#downloader) | Links | Downloads videos, music and galleries with yt-dlp and gallery-dl |

### AI search

<details>
<summary>Finds a blue car by typing <code>blue car</code>, whatever its file is named</summary>

- **By picture**: images, videos, documents, archives, songs and 3D models are found by what their thumbnail shows.
- **By meaning**: names, notes, tags, folders and links count too, so `invoice` finds a file tagged `faktura`. A search needn't be in the language of the text.
- **Find similar**: lists what looks most like an asset, from its menu.
- **In Curio's own grid**: up to 5,000 results, best match first, with the toolbar's search box, the Filter bar, selection and menus.
- **Local model**: EmbeddingGemma 2 is downloaded once, about 290 MB, and uses the graphics card where it can. Three levels of detail trade speed for precision.

<img src=".github/images/ai-search.webp" alt="AI search showing boats and lakes for the search a boat on calm water" width="800">

Folder and details: [`curio-ai-search`](curio-ai-search/)

</details>

### Map

<details>
<summary>Photos on a world map, grouped where they are close to each other</summary>

- **Offline**: the world map comes with the plugin. Street maps around the photos, or for the area on screen, can be downloaded once.
- **Works with search**: the search box and Filter bar narrow what is on the map, and photos of an area open in the grid.
- **Looks like Curio**: the map follows the theme and the language, and **Display** sets the size of the thumbnails and what they show.

<img src=".github/images/map.webp" alt="Photos on the map of Europe, grouped by place" width="800">

Folder and details: [`curio-map`](curio-map/)

</details>

### Editor

<details>
<summary>Light, color, crop, masks and presets for one picture at a time</summary>

- **Adjust**: light, color, curves, color mixer, color grading, sharpening, noise reduction and effects such as grain, vignette and glow.
- **Masks**: gradients, a color or a range of lightness change only a part of the picture.
- **Crop**: fixed ratios, straightening, turning, perspective and lens distortion.
- **Presets**: built-in looks shown in the picture before they are chosen, and own ones.
- **Versions**: a save adds a version grouped with the original by default. It opens again with its sliders, on the pixels of the original.
- **Compare**: behind a line, side by side, or the original while a button is held.

<img src=".github/images/editor.webp" alt="Editor with a photo of balloons behind a comparison line, and the light sliders" width="800">

Folder and details: [`curio-editor`](curio-editor/)

</details>

### Converter

<details>
<summary>JPG, PNG, WebP and AVIF, one picture or many, compared before saving</summary>

- **Current encoders**: JPEGLI and MozJPEG for JPG, OxiPNG and libimagequant for PNG, libwebp and libavif.
- **Smaller files**: pictures can keep their format and only get smaller, with or without loss.
- **Nothing left behind**: tags, rating, notes and fields stay, and so do EXIF, XMP and the prompts of image generators. What won't fit in the new format is named before saving.
- **Compare**: with the original in four ways, before anything is saved.

<img src=".github/images/converter.webp" alt="Converter comparing a JPG with its WebP, which is 13% smaller" width="800">

Folder and details: [`curio-converter`](curio-converter/)

</details>

### Upscaler

<details>
<summary>Models for photos, illustrations and anime, and others added by hand</summary>

- **Three models included**: small and fast. A photo of 0.3 megapixels takes under a second on an RTX 2070, one of 12 megapixels about 19 seconds.
- **Other models**: ONNX files put in the plugin's folder are listed too, also those that clean a picture without enlarging it. The plugin's page names some to start with.
- **Compare**: with the original, and only what is in view is worked out for it.
- **Without a graphics card**: the processor does the work, about 25 times slower.

<img src=".github/images/upscaler.webp" alt="Upscaler comparing a photo of cable cars with one twice as large" width="800">

Folder and details: [`curio-upscaler`](curio-upscaler/)

</details>

### AI generation

<details>
<summary>Prompts, models and LoRAs of AI-generated pictures and videos, and the model files</summary>

- **Reads** pictures of ComfyUI, Stable Diffusion WebUI (A1111, Forge), Fooocus, SwarmUI, InvokeAI and NovelAI, and videos saved by ComfyUI: prompts, model, LoRAs with their strengths, VAE, sampler, scheduler, steps, CFG and more, each a field to search and filter by.
- **Model files**: `.safetensors`, `.sft`, `.ckpt` and `.gguf` are grouped with their preview pictures and Civitai details, and show their type, base model, version, creator and trigger words.
- **From model to pictures**: opening a checkpoint or LoRA shows every picture made with it.
- **Civitai downloads**: images, posts, user profiles (up to 5,000 at a time) and models, with their artist, settings, tags and page address, through Curio's **Downloads** window.

Folder: [`curio-ai-generated`](curio-ai-generated/). Details: [AI metadata](https://erehr.github.io/curio/features/viewer/ai/)

</details>

### Book Metadata

<details>
<summary>Details and large covers for EPUB books from four sources</summary>

- **Sources**: Goodreads, Apple Books, Open Library and Google Books, with a manual search and Kindle covers.
- **Review first**: found values and covers are shown beside those of the book before anything is applied.
- **EPUB files**: optionally, details and cover are written into the file, its code is cleaned, and EPUB 2 becomes EPUB 3. The original goes to the Recycle Bin.
- **Rename**: files get their names from a template.

Folder and details: [`curio-book-metadata`](curio-book-metadata/)

</details>

### Downloader

<details>
<summary>Videos, music and galleries in Curio's Downloads window</summary>

- **yt-dlp**: YouTube, Vimeo, Twitch, TikTok, SoundCloud, Bandcamp and more, with channels and playlists split into entries of their own.
- **gallery-dl**: Pixiv, X, Instagram, ArtStation, DeviantArt, Danbooru, Bluesky, Reddit and more.
- **The computer's own programs, or copies of its own**: installed ones are used by default. The plugin's settings can download, update and remove copies, only when a button is pressed.
- **Options**: quality, format, video and audio codec, subtitles, speed limit, cookies and extra flags.

Folder and details: [`curio-downloader`](curio-downloader/)

</details>

---

## Installation

1. Download the ZIP file of a plugin from the [latest release](https://github.com/Erehr/curio-plugins/releases/latest). It doesn't need to be unpacked.
2. In Curio open **Settings › Plugins**, choose **Add plugin › From ZIP file** and select it. The plugin is then on in every library, with the permissions it asks for.
3. For files that are in a library already, expand **AI generation** there and choose **Rescan missing**. The other plugins need no rescan.

To update a plugin, add its newer ZIP file. Settings and data stay.

- **On Android**: tap **Add from ZIP file** in **Settings › Plugins** with a library of the phone open. Downloader doesn't load there, as Android lets apps add no programs. AI search, Converter, Editor and Upscaler are made for a computer.
- **On `curio-server`**: copy the unpacked folder into `plugins` in the data folder and restart. See [Plugins on a server](https://erehr.github.io/curio/features/libraries/server/#plugins). AI search needs Curio on a computer.
- **From a checkout of this repository**: choose **Add plugin › From folder** and one of the folders. Curio uses it where it is.

Plugins released together have the version of Curio they need. Curio names the version when its own is older.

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

All plugins in this repository are free software under the **GNU General Public License v3.0** ([LICENSE](LICENSE)), matching Curio itself. Libraries, models and map data that come with a plugin have licenses of their own, named in its README and in its `lib/` folder.
