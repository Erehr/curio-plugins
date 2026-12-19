// Applying a reviewed book: its file rewritten when Polish is on, then Curio's fields, notes, thumbnail and name.
import { curio } from './net.js'
import { unzip, zip } from './zip.js'
import { attr, findCoverItem, kids, ln, opfPathFrom, readEncryption, readPackage, relPath, xmlDoc, zipPath } from './epub.js'
import { addItem, embedMetadata, freshId, removeItems, serializeOpf, setCoverMeta, setGuideCover, setProperty, spineFirst, touchModified, upgradeToEpub3 } from './opf.js'
import { FONT_EXT, bytesOf, cleanChapters, collectUsed, coverDocument, isCalibreJacket, isCoverPage, navDocument, ncxPoints, parseChapter, pruneCss, serializeChapter, stripJpeg, stripPng, textOf } from './clean.js'
import { fetchCover, scaledJpeg } from './covers.js'
import { checkAsin, checkIsbn, normalizeLanguage } from './matching.js'
import { formatTemplate, normalizeAuthor } from './naming.js'

const isHtml = (it) => ['application/xhtml+xml', 'text/html'].includes(it.mediaType) || /\.x?html?$/i.test(it.href)
const isCss = (it) => it.mediaType === 'text/css' || /\.css$/i.test(it.href)
const isFont = (it) => it.mediaType.startsWith('font/') || it.mediaType.includes('font') || FONT_EXT.test(it.href)
const isNav = (it) => it.properties.includes('nav')
const yieldNow = () => new Promise((r) => setTimeout(r, 0))

export function polishTouchesFile(polish) {
  return !!(polish?.enabled && (polish.embed_metadata || polish.embed_cover || polish.normalize_html || polish.remove_jacket || polish.remove_unused_css || polish.compress_images || polish.upgrade_epub3))
}

function findName(files, name) {
  if (files.has(name)) return name
  const low = name.toLowerCase()
  for (const k of files.keys()) if (k.toLowerCase() === low) return k
  return null
}

function freshPath(files, path) {
  if (!files.has(path)) return path
  const dot = path.lastIndexOf('.')
  for (let n = 1; ; n++) {
    const p = `${path.slice(0, dot)}-${n}${path.slice(dot)}`
    if (!files.has(p)) return p
  }
}

/** encryption.xml without the entries of files that are gone; removed when none is left. */
function pruneEncryption(files, removed) {
  const name = findName(files, 'META-INF/encryption.xml')
  if (!name || !removed.size) return
  const doc = xmlDoc(textOf(files.get(name)))
  if (!doc) return
  for (const ed of [...doc.getElementsByTagNameNS('*', 'EncryptedData')]) {
    const uri = ed.getElementsByTagNameNS('*', 'CipherReference')[0]?.getAttribute('URI') || ''
    if (removed.has(zipPath('', uri))) ed.remove()
  }
  if (!doc.getElementsByTagNameNS('*', 'EncryptedData').length) files.delete(name)
  else files.set(name, bytesOf('<?xml version="1.0" encoding="utf-8"?>\n' + new XMLSerializer().serializeToString(doc.documentElement)))
}

/** A page cleaning left alone (the cover page, the table of contents) without links to stylesheets that are gone. */
function dropDeadLinks(files, path) {
  if (!files.has(path)) return
  const text = textOf(files.get(path))
  if (!/stylesheet/i.test(text)) return
  const d = parseChapter(text)
  const dead = [...d.getElementsByTagName('*')].filter((el) => ln(el) === 'link' && /stylesheet/i.test(el.getAttribute('rel') || '') && !files.has(zipPath(path, el.getAttribute('href') || '')))
  if (!dead.length) return
  for (const el of dead) el.remove()
  const out = serializeChapter(d)
  if (out) files.set(path, bytesOf(out))
}

/**
 * The book's new file and what polishing did to it.
 * `draft` is null for a clean-only run, which leaves the metadata as it is.
 */
async function rewrite(book, draft, coverBlob, settings) {
  const polish = settings.polish
  const report = { jackets_removed: 0, fonts_removed: 0, docs_normalized: 0, css_rules_removed: 0, images_compressed: 0, bytes_saved: 0, upgraded_epub3: false, cover_embedded: false, metadata_embedded: false }
  const source = new Uint8Array(await (await curio.item.file({ id: book.id })).arrayBuffer())
  const files = await unzip(source)
  const encName = findName(files, 'META-INF/encryption.xml')
  const enc = readEncryption(encName ? textOf(files.get(encName)) : '')
  if (enc.kind === 'drm') throw new Error('The book is DRM-protected, so its file was left as it is')
  const containerName = findName(files, 'META-INF/container.xml')
  const opfPath = opfPathFrom(containerName ? textOf(files.get(containerName)) : '', [...files.keys()])
  if (!opfPath || !files.has(opfPath)) throw new Error('No package document (.opf) in the book')
  const doc = xmlDoc(textOf(files.get(opfPath)))
  if (!doc) throw new Error('The book\'s package document is damaged, so its file was left as it is')
  const pkg = readPackage(doc)
  const wasEpub3 = pkg.version.startsWith('3')
  const upgrade = !wasEpub3 && polish.upgrade_epub3
  const epub3 = wasEpub3 || upgrade
  const pathOf = (it) => zipPath(opfPath, it.href)
  const obfuscated = new Set(enc.paths)
  const coverItem = findCoverItem(pkg)
  const coverPath = coverItem && pathOf(coverItem)
  const firstItem = pkg.manifest.find((m) => m.id === pkg.spine[0])
  let coverPage = firstItem && isHtml(firstItem) && files.has(pathOf(firstItem)) && isCoverPage(textOf(files.get(pathOf(firstItem))), pathOf(firstItem), coverPath) ? pathOf(firstItem) : null
  const removeIds = new Set()
  const removed = new Set()
  const remove = (it) => {
    removeIds.add(it.id)
    removed.add(pathOf(it))
    files.delete(pathOf(it))
  }

  if (polish.remove_jacket) {
    for (const it of pkg.manifest) {
      if (!isHtml(it) || isNav(it) || pathOf(it) === coverPage || !files.has(pathOf(it))) continue
      if (isCalibreJacket(textOf(files.get(pathOf(it))))) {
        remove(it)
        report.jackets_removed++
      }
    }
  }

  if (polish.normalize_html) {
    const sheets = pkg.manifest.filter((it) => !removeIds.has(it.id) && isCss(it))
    // skip re-normalizing books Book Metadata already normalized so preserved classes (.noindent, .space-before) stay intact
    const alreadyNormalized = sheets.length === 1 && /^normalized-css(?:-\d+)?$/.test(sheets[0].id)
    if (polish.strip_fonts) {
      for (const it of pkg.manifest) {
        if (removeIds.has(it.id) || !isFont(it)) continue
        remove(it)
        report.fonts_removed++
      }
    }
    if (!alreadyNormalized) {
      const docs = new Map()
      for (const it of pkg.manifest) {
        if (removeIds.has(it.id)) continue
        const path = pathOf(it)
        if (isHtml(it) && !isNav(it) && path !== coverPage && files.has(path)) docs.set(path, parseChapter(textOf(files.get(path))))
      }
      const nonCss = new Set([...files.keys()].filter((n) => !/\.css$/i.test(n)))
      const cssPath = freshPath(nonCss, zipPath(opfPath, 'style.css'))
      const css = await cleanChapters(docs, files, cssPath, polish.preserve_layout, yieldNow)
      for (const [path, d] of docs) {
        const text = serializeChapter(d)
        if (text == null) throw new Error(`${path} couldn't be cleaned into valid XHTML, so the file was left as it is`)
        files.set(path, bytesOf(text))
        report.docs_normalized++
      }
      for (const it of sheets) remove(it)
      for (const name of [...files.keys()]) if (/\.css$/i.test(name)) files.delete(name)
      files.set(cssPath, bytesOf(css))
      for (const it of pkg.manifest) if (isHtml(it) && !docs.has(pathOf(it))) dropDeadLinks(files, pathOf(it))
      addItem(pkg, { id: freshId(doc, 'normalized-css'), href: relPath(opfPath, cssPath), mediaType: 'text/css' })
    }
    if (polish.strip_fonts) {
      for (const name of [...files.keys()]) {
        if (FONT_EXT.test(name)) {
          files.delete(name)
          removed.add(name)
        }
      }
    }
  } else if (polish.remove_unused_css) {
    const used = { tags: new Set(), classes: new Set(), ids: new Set() }
    for (const it of pkg.manifest) if (isHtml(it) && files.has(pathOf(it))) collectUsed(parseChapter(textOf(files.get(pathOf(it)))), used)
    for (const it of pkg.manifest) {
      if (!isCss(it) || !files.has(pathOf(it))) continue
      const { text, removed: n } = pruneCss(textOf(files.get(pathOf(it))), used)
      if (n) {
        files.set(pathOf(it), bytesOf(text))
        report.css_rules_removed += n
      }
    }
  }
  pruneEncryption(files, new Set([...removed].filter((p) => obfuscated.has(p))))
  const keepUniqueId = [...obfuscated].some((p) => !removed.has(p))

  if (coverBlob && polish.embed_cover) {
    const { blob, width, height } = await scaledJpeg(coverBlob, settings.cover_max_width, settings.cover_max_height, 0.92, settings.cover_upscale, settings.cover_keep_aspect)
    const jpg = new Uint8Array(await blob.arrayBuffer())
    let imgPath
    let imgEl
    let imgId
    // a JPEG cover is replaced where it is; another kind stays for any page that shows it, and a new item becomes the cover
    if (coverItem && /^image\/jpe?g$/.test(coverItem.mediaType) && files.has(coverPath)) {
      imgPath = coverPath
      imgEl = coverItem.el
      imgId = coverItem.id
    } else {
      imgPath = freshPath(files, zipPath(opfPath, 'cover.jpg'))
      imgId = freshId(doc, 'cover-image')
      imgEl = addItem(pkg, { id: imgId, href: relPath(opfPath, imgPath), mediaType: 'image/jpeg' })
      if (coverItem) setProperty(coverItem.el, 'cover-image', false)
    }
    files.set(imgPath, jpg)
    if (epub3) setProperty(imgEl, 'cover-image', true)
    setCoverMeta(pkg, imgId)
    if (coverPage) {
      files.set(coverPage, bytesOf(coverDocument(relPath(coverPage, imgPath), width, height, draft?.title || pkg.info.title)))
      if (epub3) setProperty(firstItem.el, 'svg', true)
    } else {
      coverPage = freshPath(files, zipPath(opfPath, 'cover.xhtml'))
      files.set(coverPage, bytesOf(coverDocument(relPath(coverPage, imgPath), width, height, draft?.title || pkg.info.title)))
      const pageId = freshId(doc, 'cover-page')
      addItem(pkg, { id: pageId, href: relPath(opfPath, coverPage), mediaType: 'application/xhtml+xml', properties: epub3 ? 'svg' : '' })
      spineFirst(pkg, pageId)
    }
    setGuideCover(pkg, relPath(opfPath, coverPage))
    report.cover_embedded = true
  }

  if (polish.compress_images) {
    for (const [name, data] of files) {
      if (obfuscated.has(name)) continue
      const smaller = /\.jpe?g$/i.test(name) ? stripJpeg(data) : /\.png$/i.test(name) ? stripPng(data) : null
      if (smaller) {
        report.bytes_saved += data.length - smaller.length
        report.images_compressed++
        files.set(name, smaller)
      }
    }
  }

  if (draft && polish.embed_metadata) report.metadata_embedded = embedMetadata(pkg, draft, pkg.info, epub3, keepUniqueId)

  if (upgrade) {
    upgradeToEpub3(pkg, keepUniqueId)
    for (const it of pkg.manifest) {
      if (!removeIds.has(it.id) && isHtml(it) && files.has(pathOf(it)) && /<(?:\w+:)?svg[\s>]/.test(textOf(files.get(pathOf(it))))) setProperty(it.el, 'svg', true)
    }
    if (!pkg.manifest.some((m) => isNav(m) && !removeIds.has(m.id))) {
      const navPath = freshPath(files, zipPath(opfPath, 'nav.xhtml'))
      const ncx = pkg.manifest.find((m) => m.mediaType === 'application/x-dtbncx+xml' || /\.ncx$/i.test(m.href))
      let points = ncx && files.has(pathOf(ncx)) ? ncxPoints(textOf(files.get(pathOf(ncx))), pathOf(ncx), navPath) : []
      points = points.filter((p) => !p.path || files.has(p.path))
      if (!points.length) {
        pkg.spine.forEach((idref, i) => {
          const it = pkg.manifest.find((m) => m.id === idref)
          if (it && !removeIds.has(idref) && pathOf(it) !== coverPage) points.push({ label: `Section ${i + 1}`, src: relPath(navPath, pathOf(it)), children: [] })
        })
      }
      files.set(navPath, bytesOf(navDocument(draft?.title || pkg.info.title, points, coverPage && relPath(navPath, coverPage), points[0]?.src)))
      addItem(pkg, { id: freshId(doc, 'nav'), href: relPath(opfPath, navPath), mediaType: 'application/xhtml+xml', properties: 'nav' })
    }
    report.upgraded_epub3 = true
  }

  removeItems(pkg, removeIds)
  for (const ref of kids(kids(doc.documentElement, 'guide')[0], 'reference')) {
    if (!files.has(zipPath(opfPath, attr(ref, 'href') || ''))) ref.remove()
  }
  if (epub3) touchModified(pkg)
  const opf = serializeOpf(doc)
  files.set(opfPath, bytesOf(opf))

  const mimetype = files.get('mimetype') || bytesOf('application/epub+zip')
  files.delete('mimetype')
  const bytes = await zip([['mimetype', mimetype, { store: true }], ...[...files].map(([n, b]) => [n, b])])
  return { bytes, report, info: readPackage(xmlDoc(opf)).info }
}

const dataUrl = (blob) =>
  new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result)
    r.onerror = () => reject(r.error)
    r.readAsDataURL(blob)
  })

function curioDate(raw) {
  const m = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/.exec(String(raw ?? '').trim())
  if (!m || m[1] < '1000') return ''
  return `${m[1]}-${m[2] || '01'}-${m[3] || '01'}`
}

/** Curio's fields as Reader would read them from a book with this metadata. */
export function fieldsOf(meta, normalize = true) {
  const ids = meta.identifiers || {}
  const isbn = checkIsbn(ids.isbn) || ''
  const asin = checkAsin(ids.amazon) || ''
  const gr = String(ids.goodreads || '').replace(/\D/g, '')
  const series = String(meta.series || '').trim()
  const extra = (meta.raw_identifiers || [])
    .filter((r) => r.scheme && !['uuid', 'calibre', 'uid', 'isbn', 'amazon', 'asin', 'mobi-asin', 'goodreads'].includes(r.scheme) && !r.scheme.startsWith('amazon_'))
    .map((r) => `${r.scheme}:${r.value.trim()}`)
  return {
    title: String(meta.title || '').trim(),
    author: (meta.authors || []).map((a) => (normalize ? normalizeAuthor(a) : String(a || '').trim())).filter(Boolean),
    series,
    series_index: series && Number.isFinite(meta.series_index) ? meta.series_index : null,
    published: curioDate(meta.published),
    publisher: String(meta.publisher || '').trim(),
    language: normalizeLanguage(meta.language),
    isbn,
    identifiers: [isbn && `isbn:${isbn}`, asin && `amazon:${asin}`, gr && `goodreads:${gr}`, ...extra].filter(Boolean).join(', '),
    genre: (meta.genres || []).map((g) => g.trim()).filter(Boolean),
  }
}

const LABELS = { title: 'title', author: 'authors', series: 'series', series_index: 'number in series', published: 'publication date', publisher: 'publisher', language: 'language', isbn: 'ISBN', identifiers: 'identifiers', genre: 'genres' }
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const blank = (v) => v == null || v === '' || (Array.isArray(v) && !v.length)

/**
 * The item.update fields for what changed from the book's own metadata, so the rest keeps what Reader read or the user typed.
 * `file` is the metadata of the rewritten file, if there is one: a field it holds as wanted is cleared instead (null), and Reader reads it from the new file.
 */
export function curioChanges(draft, epub, file) {
  const want = fieldsOf(draft, true)
  const had = fieldsOf(epub, false)
  const now = file && fieldsOf(file, false)
  const fields = {}
  const kept = []
  for (const k of Object.keys(want)) {
    if (same(want[k], had[k])) continue
    if (now && same(want[k], now[k])) fields[k] = null
    else if (!blank(want[k])) fields[k] = want[k]
    // a cleared value would come back from the file, which still has it
    else kept.push(LABELS[k])
  }
  return { fields, kept }
}

/**
 * Applies one book. `draft` is null for a clean-only run; `coverUrl` is the chosen new cover, if any.
 * Answers `{ ok, error, report, notes }`; a file already replaced when a later step fails is reported in `error` as such.
 */
export async function applyBook(book, { draft, coverUrl }, settings) {
  const notes = []
  const rewriting = polishTouchesFile(settings.polish)
  let report = null
  let fileReplaced = false
  let fileInfo = null
  try {
    const coverBlob = coverUrl ? await fetchCover(coverUrl) : null
    if (coverUrl && !coverBlob) notes.push('The new cover could not be downloaded.')
    if (rewriting) {
      if (book.epub.encryption === 'drm') throw new Error('The book is DRM-protected, so its file was left as it is')
      const out = await rewrite(book, draft, coverBlob, settings)
      report = out.report
      const { url } = await curio.item.writeUrl({ id: book.id, mode: 'replace' })
      const res = await fetch(url, { method: 'PUT', body: new Blob([out.bytes], { type: 'application/epub+zip' }) })
      const answer = await res.json().catch(() => null)
      if (!res.ok || answer?.error) throw new Error(answer?.error?.message || `The file could not be replaced (${res.status})`)
      fileReplaced = true
      fileInfo = out.info
    }
    if (draft) {
      const fileHolds = fileReplaced && !!report?.metadata_embedded
      const { fields, kept } = curioChanges(draft, book.epub, fileInfo)
      const known = new Set(((await curio.field.list().catch(() => [])) || []).map((f) => f.key))
      const writable = Object.fromEntries(Object.entries(fields).filter(([k]) => known.has(k)))
      if (kept.length) notes.push(fileInfo && settings.polish.embed_metadata ? `An EPUB can't be without its ${kept.join(' and ')}, so the book keeps what it had.` : `Curio keeps the book's ${kept.join(', ')}: turn on Embed metadata to remove ${kept.length === 1 ? 'it' : 'them'} from the file too.`)
      const update = { id: book.id }
      if (Object.keys(writable).length) update.fields = writable
      // the description goes into notes only when there are none, as Reader does; they may have been written since the book was opened here
      if (!fileHolds && draft.description?.trim() && !book.annotation?.trim()) {
        const current = (await curio.item.get({ id: book.id })).annotation
        if (current?.trim()) notes.push('The item has notes now, so the description was left out.')
        else Object.assign(update, { annotation: draft.description.trim(), annotationIfEmpty: true })
      }
      if (update.fields || update.annotation) await curio.item.update(update)
    }
    // PUT replace already invalidates and regenerates the thumbnail from the embedded cover; only set a custom thumbnail otherwise
    if (coverBlob && !(fileReplaced && report?.cover_embedded)) {
      const { blob } = await scaledJpeg(coverBlob, settings.cover_max_width, settings.cover_max_height, 0.9, settings.cover_upscale, settings.cover_keep_aspect)
      await curio.item.setThumbnail({ ids: [book.id], data: await dataUrl(blob) })
    }
    if (draft && settings.rename_enabled) {
      const name = formatTemplate(settings.rename_template, draft)
      if (name) {
        try {
          await curio.item.rename({ items: [{ id: book.id, name }] })
        } catch (e) {
          notes.push(`Not renamed: ${e?.message || e}`)
        }
      }
    }
    return { ok: true, report, notes }
  } catch (e) {
    const msg = e?.message || String(e)
    return { ok: false, report, notes, fileReplaced, error: fileReplaced ? `The file was replaced, but Curio's metadata wasn't updated: ${msg}` : msg }
  }
}

