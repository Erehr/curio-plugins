# Curio Downloader (`curio.downloader`)

Official downloader plugin for [Curio](https://github.com/Erehr/curio). Routes supported video, audio and image gallery links directly into Curio's **Downloads** window, with the `yt-dlp` and `gallery-dl` installed on the computer or with copies of its own.

## Requirements

These programs do the work. Curio finds installed ones by itself, and they can be located by hand in **Settings › Plugins › Tools**:

- **yt-dlp** for video and audio sites (YouTube, Vimeo, Twitch, TikTok, Facebook, RedNote, SoundCloud, Bandcamp, Bilibili, Streamable and more).
- **FFmpeg** (optional, recommended for `yt-dlp` when merging high-resolution video and audio streams or converting audio formats).
- **gallery-dl** 1.30 or later for image galleries and social sites (Pixiv, X/Twitter, Instagram, ArtStation, DeviantArt, Danbooru, Gelbooru, Tumblr, Pinterest, Bluesky, Reddit and more).

Without an installation, **Download** in the plugin's settings (**Settings › Plugins › Downloader**) or in the **Downloads** window gets yt-dlp or gallery-dl from its own project, checked by its published hash. yt-dlp comes with QuickJS, which YouTube needs. **Update** and **Remove** are beside it. Nothing is downloaded or checked for updates until a button is pressed, and an installed program stays the default.

No programs are bundled with the plugin, which is HTML and JavaScript on Windows, macOS and Linux. Android can't run it. On [`curio-server`](https://erehr.github.io/curio/features/libraries/server/#programs-for-plugins) the programs go in the `tools` folder.

## Installation

1. Download `curio-downloader-<version>.zip` from the [latest release](https://github.com/Erehr/curio-plugins/releases/latest).
2. In Curio open **Settings › Plugins**, choose **Add plugin › From ZIP file** and select it.
3. Open **Menu › Downloads** (or **+ › Import from links**) to configure `yt-dlp` and `gallery-dl` options, adjust speed limits or toggle either downloader on and off.

## Usage

- Paste or drop links into the **Downloads** window, drop links onto Curio or send links from **Send to Curio**.
- **Plugin** under **Download with** routes popular video, audio and gallery domains, including short links such as `redd.it` and `pin.it`, automatically while leaving regular web pages as bookmarks.
- **Playlists and mixes:** real playlists split into separate rows in the **Downloads** window with individual progress, immediate per-video import and per-item retry. YouTube auto-generated Mix/Radio links (`list=RD...` / `start_radio=1`) stay single-video downloads.
- **Audio cover art:** selecting `Audio only` or an audio format (`MP3`, `M4A`, `Opus`) embeds the video cover image directly into the audio file when FFmpeg is installed.
- **Audio codec:** `Auto` keeps the best track a site offers, mostly Opus. `Prefer AAC` takes the one that also plays on Apple devices and older players. `M4A` and `Opus` files get a track of that kind where there is one, so nothing is converted.
- **Artist metadata:** downloaded videos, audio and gallery items populate Curio's **Artist** field from the channel, uploader or gallery creator, and `yt-dlp` also embeds container metadata into downloaded video and audio files when FFmpeg is installed.
- Pick **URL** under **Download with** to keep a link as a `.url` bookmark instead of downloading it.
- **Authenticated sites:** turn on *Send the site's cookies with a download* in **Send to Curio** (and keep the plugin's `cookies` permission granted in **Settings › Plugins**) to pass the current browser session directly to `yt-dlp` or `gallery-dl` via a temporary cookie jar, or select a browser under **Browser cookies** for URLs pasted manually.
- Closing the **Downloads** window keeps active downloads running in the background.
