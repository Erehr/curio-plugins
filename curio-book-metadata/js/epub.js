// Reading an EPUB: where its package document is, the metadata it holds, its cover and whether it is encrypted.
import { curio } from './net.js'
import { checkAsin, checkIsbn, cleanDescription, decodeEntities, normalizeLanguage } from './matching.js'
import { parseFilename } from './naming.js'
import { describeImage } from './covers.js'

export const NS = {
  opf: 'http://www.idpf.org/2007/opf',
  dc: 'http://purl.org/dc/elements/1.1/',
  xhtml: 'http://www.w3.org/1999/xhtml',
  epub: 'http://www.idpf.org/2007/ops',
  container: 'urn:oasis:names:tc:opendocument:xmlns:container',
}
const MAX_OPF = 4 << 20
const MAX_COVER = 25 << 20
const FONT_OBFUSCATION = new Set(['http://www.idpf.org/2008/embedding', 'http://ns.adobe.com/pdf/enc#RC'])

/** A local name without its prefix, lowercased: `dc:title` and `title` are both "title". */
export const ln = (el) => (el?.localName || '').split(':').pop().toLowerCase()

/** An attribute by local name, whatever prefix it was written with. */
export function attr(el, name) {
  for (const a of el?.attributes || []) if (a.localName.split(':').pop().toLowerCase() === name) return a.value
  return null
}

export const kids = (el, name) => [...(el?.children || [])].filter((c) => !name || ln(c) === name)

/** An XML document, or null when the text isn't well-formed. */
export function xmlDoc(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  return doc.getElementsByTagNameNS('*', 'parsererror').length ? null : doc
}

/** The path inside the archive that `href`, written in the file `base`, points at. */
export function zipPath(base, href) {
  let raw = String(href ?? '').split('#')[0].split('?')[0]
  try {
    raw = decodeURIComponent(raw)
  } catch {}
  const dir = base.includes('/') ? base.slice(0, base.lastIndexOf('/')) : ''
  const parts = []
  for (const seg of (raw.startsWith('/') ? raw : `${dir}/${raw}`).split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') parts.pop()
    else parts.push(seg)
  }
  return parts.join('/')
}

/** `to` as an address relative to the file `from`, both archive paths. */
export function relPath(from, to) {
  const f = from.split('/').slice(0, -1).filter(Boolean)
  const t = to.split('/').filter(Boolean)
  let i = 0
  while (i < f.length && i < t.length - 1 && f[i] === t[i]) i++
  return [...f.slice(i).map(() => '..'), ...t.slice(i)].map((s) => (s === '..' ? s : encodeURIComponent(s).replace(/%2F/g, '/'))).join('/')
}

/** The name `name` has among `files`: books made on Windows mix upper and lower case. */
export function findName(files, name) {
  if (files.has(name)) return name
  const low = name.toLowerCase()
  for (const k of files.keys()) if (k.toLowerCase() === low) return k
  return null
}

/** Whether a dc:date is the book's own: Sigil notes each edit as a `modification`, Project Gutenberg its `conversion`. */
export const isBookDate = (el) => !/^(?:modification|creation|conversion)$/i.test(attr(el, 'event') || '')

const isImage = (item) => /^image\//i.test(item.mediaType)

/** What a package document lists: manifest, spine, guide and the book's metadata. */
export function readPackage(doc) {
  const pkg = doc.documentElement
  const metadata = kids(pkg, 'metadata')[0] || null
  const manifest = kids(kids(pkg, 'manifest')[0], 'item').map((el) => ({ el, id: attr(el, 'id') || '', href: attr(el, 'href') || '', mediaType: (attr(el, 'media-type') || '').toLowerCase(), properties: (attr(el, 'properties') || '').split(/\s+/).filter(Boolean) }))
  const spine = kids(kids(pkg, 'spine')[0], 'itemref').map((el) => attr(el, 'idref') || '')
  const guide = kids(kids(pkg, 'guide')[0], 'reference').map((el) => ({ el, type: (attr(el, 'type') || '').toLowerCase(), href: attr(el, 'href') || '' }))
  const version = attr(pkg, 'version') || '2.0'
  const uniqueId = attr(pkg, 'unique-identifier') || ''
  const info = { epub_version: version, title: '', authors: [], series: '', series_index: null, published: '', publisher: '', language: '', description: '', genres: [], identifiers: { goodreads: '', amazon: '', isbn: '' }, raw_identifiers: [] }
  let coverMeta = ''
  const metas = kids(metadata, 'meta')
  const refined = (id, prop) => {
    if (!id) return ''
    const m = metas.find((x) => attr(x, 'refines') === `#${id}` && (attr(x, 'property') || '').toLowerCase() === prop)
    return m ? m.textContent.trim() : ''
  }
  for (const el of kids(metadata)) {
    const t = el.textContent.trim()
    switch (ln(el)) {
      case 'title':
        if (t && !info.title) info.title = decodeEntities(t)
        break
      case 'creator': {
        const role = (attr(el, 'role') || refined(attr(el, 'id'), 'role')).toLowerCase()
        const n = decodeEntities(t)
        if ((!role || role === 'aut') && n && !info.authors.includes(n)) info.authors.push(n)
        break
      }
      case 'description': {
        // calibre keeps HTML here; the review form and Curio's notes want text
        const d = decodeEntities(t)
        if (d && !info.description) info.description = /<[a-z][^>]*>/i.test(d) ? cleanDescription(t, false) : d
        break
      }
      case 'publisher':
        if (t && !info.publisher) info.publisher = decodeEntities(t)
        break
      case 'date': {
        const ev = (attr(el, 'event') || '').toLowerCase()
        const m = /^(\d{4}(?:-\d{2}(?:-\d{2})?)?)/.exec(t)
        if (m && isBookDate(el) && !t.startsWith('0101') && (ev === 'publication' || !info.published)) info.published = m[1]
        break
      }
      case 'language':
        if (t && !info.language) info.language = normalizeLanguage(t)
        break
      case 'subject':
        for (const part of decodeEntities(t).split(';').map((s) => s.trim()).filter(Boolean)) if (!info.genres.some((g) => g.toLowerCase() === part.toLowerCase())) info.genres.push(part)
        break
      case 'identifier':
        if (t) readIdentifier(info, (attr(el, 'scheme') || '').trim().toLowerCase(), t)
        break
      case 'meta': {
        const name = (attr(el, 'name') || '').trim().toLowerCase()
        const prop = (attr(el, 'property') || '').trim().toLowerCase()
        const content = (attr(el, 'content') || '').trim()
        if (name === 'cover' && content) coverMeta = content
        else if (name === 'calibre:series' && content && !info.series) info.series = decodeEntities(content)
        else if (name === 'calibre:series_index' && content && info.series_index == null && Number.isFinite(parseFloat(content))) info.series_index = parseFloat(content)
        else if (prop === 'belongs-to-collection' && t && !info.series) {
          info.series = decodeEntities(t)
          const pos = parseFloat(refined(attr(el, 'id'), 'group-position'))
          if (info.series_index == null && Number.isFinite(pos)) info.series_index = pos
        }
        break
      }
    }
  }
  return { doc, metadata, manifest, spine, guide, version, uniqueId, coverMeta, info }
}

function readIdentifier(info, scheme, value) {
  const v = value.trim()
  const pre = !scheme && /^(?:urn:)?([a-z][a-z0-9_-]*):(?!\/\/)(.+)$/i.exec(v)
  const kind = scheme || (pre ? pre[1].toLowerCase() : /^https?:/i.test(v) ? 'uri' : '')
  const body = pre ? pre[2] : v
  info.raw_identifiers.push({ scheme: kind, value: body })
  if (['uuid', 'calibre', 'uid'].includes(kind)) return
  if (kind === 'goodreads') {
    const d = body.replace(/\D/g, '')
    if (d) info.identifiers.goodreads = d
  } else if (['amazon', 'asin', 'mobi-asin'].includes(kind) || kind.startsWith('amazon_')) {
    info.identifiers.amazon ||= checkAsin(body) || ''
  } else if (kind === 'isbn') {
    info.identifiers.isbn = checkIsbn(body) || info.identifiers.isbn
  } else if (!kind) {
    info.identifiers.isbn ||= checkIsbn(v) || ''
  }
}

/** The manifest item that is the cover picture, only on real evidence: the cover-image property, a cover meta or an item named cover. */
export function findCoverItem(pkg) {
  const images = pkg.manifest.filter(isImage)
  return (
    images.find((it) => it.properties.includes('cover-image')) ||
    (pkg.coverMeta && images.find((it) => it.id === pkg.coverMeta)) ||
    (pkg.coverMeta && images.find((it) => it.href === pkg.coverMeta)) ||
    images.find((it) => /^cover(?:[-_]?image)?$/i.test(it.id) || /^cover(?:[-_]?image)?\.[a-z]+$/i.test(it.href.split('/').pop() || '')) ||
    null
  )
}

/**
 * What META-INF/encryption.xml says: `none`, `fonts` (fonts obfuscated with the book's identifier, which a rewrite must keep) or `drm`.
 * `paths` are the obfuscated files.
 */
export function readEncryption(text) {
  if (!text) return { kind: 'none', paths: [] }
  const doc = xmlDoc(text)
  if (!doc) return { kind: 'drm', paths: [] }
  const paths = []
  let drm = false
  for (const ed of doc.getElementsByTagNameNS('*', 'EncryptedData')) {
    const alg = ed.getElementsByTagNameNS('*', 'EncryptionMethod')[0]?.getAttribute('Algorithm') || ''
    const uri = ed.getElementsByTagNameNS('*', 'CipherReference')[0]?.getAttribute('URI') || ''
    if (FONT_OBFUSCATION.has(alg)) paths.push(zipPath('', uri))
    else drm = true
  }
  if (!drm && doc.getElementsByTagNameNS('*', 'EncryptedKey').length) drm = true
  return { kind: drm ? 'drm' : paths.length ? 'fonts' : 'none', paths }
}

/** The package document's path from META-INF/container.xml, else the first .opf in the archive. */
export function opfPathFrom(containerText, names) {
  const doc = containerText && xmlDoc(containerText)
  const root = doc && [...doc.getElementsByTagNameNS('*', 'rootfile')].find((r) => /oebps-package/i.test(r.getAttribute('media-type') || 'application/oebps-package+xml'))
  const path = root?.getAttribute('full-path')
  if (path) return zipPath('', path)
  return names.find((n) => /\.opf$/i.test(n)) || null
}

/** What the window shows of a book before any search: its metadata, cover and file name hints. */
export async function inspectBook(item) {
  const { entries } = await curio.archive.list({ id: item.id, sizes: false })
  const byLower = new Map(entries.map((e) => [e.name.toLowerCase(), e]))
  const entry = (name) => byLower.get(String(name).toLowerCase()) || null
  const text = async (name, max) => {
    const e = entry(name)
    if (!e) return null
    if (e.size > max) throw new Error(`${e.name} is too large`)
    return (await curio.archive.entry({ id: item.id, name: e.name })).text()
  }
  const opfPath = opfPathFrom(await text('META-INF/container.xml', 1 << 20), entries.map((e) => e.name))
  if (!opfPath) throw new Error('No package document (.opf) in the book')
  const opfText = await text(opfPath, MAX_OPF)
  if (opfText == null) throw new Error(`The book lists ${opfPath}, which is missing`)
  const doc = xmlDoc(opfText) || new DOMParser().parseFromString(opfText, 'text/html')
  const pkg = readPackage(doc)
  const enc = readEncryption(await text('META-INF/encryption.xml', 1 << 20))
  const epub = { ...pkg.info, cover_preview: '', cover_width: 0, cover_height: 0, cover_dhash: null, encryption: enc.kind }
  const cover = findCoverItem(pkg)
  const ce = cover && entry(zipPath(opfPath, cover.href))
  if (ce && ce.size <= MAX_COVER && enc.kind !== 'drm') {
    const d = await describeImage(await curio.archive.entry({ id: item.id, name: ce.name })).catch(() => null)
    if (d) Object.assign(epub, { cover_preview: d.preview, cover_width: d.width, cover_height: d.height, cover_dhash: d.dhash })
  }
  return { epub, fnHint: parseFilename(item.name) }
}
