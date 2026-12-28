# Book Metadata (`curio.book-metadata`)

A companion to Curio's built-in Books format: finds metadata and large covers for EPUB books, shows them side by side with what the book says, and applies them to Curio, and optionally to the EPUB files, with Calibre-style cleanup.

Needs the version of Curio it is released with, or a newer one. Pure JavaScript: no programs ship with it, and it doesn't need the `exec` permission.

## What it does

- **Sources**: Goodreads first (titles, series order checked against the series page, genres, first publication date, description, Kindle ASIN), with Apple Books, Open Library and Google Books (needs an API key) to switch to, and a manual search by title, author, Goodreads address or id.
- **Covers**: Kindle covers by ASIN, Goodreads, Apple Books and Open Library, compared with the book's own cover by a perceptual hash; duplicates keep the largest.
- **Curio only, by default**: Apply writes only the fields that differ from what the book says, so values typed in Curio for the others stay. The description goes into the item's notes only when it has none. The new cover becomes the item's thumbnail.
- **Polish & Clean** (off by default) rewrites each EPUB through `item.writeUrl`; the original goes to the Recycle Bin:
  - Embed metadata: only the fields that changed are edited in place, so publisher, translators, rights and the book's unique identifier stay.
  - Embed cover: a JPEG cover is replaced where it is; any other cover picture stays for the pages that show it.
  - Normalize HTML and CSS (a port of epubclean.py): the publisher's styling goes, what it meant stays as a few fixed classes; fonts can go too.
  - Remove Calibre book jackets, remove unused CSS rules, remove image metadata (JPEG comments and XMP, PNG text; EXIF orientation and colour profiles stay), upgrade EPUB 2 to EPUB 3.
  - Books with a fixed layout or read-aloud audio keep their own styles. DRM-protected and damaged books are never rewritten. Fonts obfuscated with the book's identifier are kept readable.
- **Rename** (off by default): a Calibre-style template, by default `{author_sort} - {series:|[|}{series_index:0>2s| |] - }{title}`.

## Network

The plugin contacts only the hosts in `plugin.json`'s `network` list, through Curio, which refuses addresses on this computer or the local network. Requests are spaced per host so a large batch isn't rate-limited.

## Files

- `app.js`: the window.
- `js/net.js`: requests through `net.request`, spaced per host.
- `js/goodreads.js`, `js/sources.js`: the sources. `js/fetch.js`: one book's search across them.
- `js/matching.js`: comparing titles and authors, identifiers, warnings. `js/naming.js`: author names, the rename template, file name hints.
- `js/covers.js`: decoding, hashing and scaling covers.
- `js/epub.js`: reading an EPUB's package document. `js/opf.js`: editing it in place.
- `js/clean.js`: the chapter cleanup. `js/apply.js`: the rewrite and Curio's updates.
- `js/zip.js`: zip reading and writing on the browser's own deflate.

## Install

Download `curio-book-metadata-<version>.zip` from the [latest release](https://github.com/Erehr/curio-plugins/releases/latest). In Curio open **Settings › Plugins**, choose **Add plugin › From ZIP file** and select it. Select EPUBs and choose **Fetch book metadata**, or open the window and drag EPUBs in or choose **Add from folder…**.
