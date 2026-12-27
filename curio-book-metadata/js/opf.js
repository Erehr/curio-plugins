// Editing a package document in place: only what changed is touched, so contributors, rights and anything this plugin doesn't know stay as the book had them.
import { NS, attr, isBookDate, kids, ln, xmlDoc } from './epub.js'
import { checkAsin, checkIsbn, normalizeLanguage } from './matching.js'
import { authorSortOne, formatSeriesIndex, normalizeAuthor } from './naming.js'

const XML_DECL = '<?xml version="1.0" encoding="utf-8"?>\n'

export function freshId(doc, base) {
  const used = new Set([...doc.getElementsByTagName('*')].map((e) => e.getAttribute('id')).filter(Boolean))
  let id = base
  for (let n = 1; used.has(id); n++) id = `${base}-${n}`
  return id
}

/** A new element in `ns`, written with the prefix the document already uses for it. */
function make(context, ns, local, fallbackPrefix) {
  const doc = context.ownerDocument
  if (context.isDefaultNamespace(ns)) return doc.createElementNS(ns, local)
  const p = context.lookupPrefix(ns) || fallbackPrefix
  return doc.createElementNS(ns, p ? `${p}:${local}` : local)
}

const dcEl = (md, local, text) => {
  const el = make(md, NS.dc, local, 'dc')
  el.textContent = text
  return el
}

const metaEl = (md, attrs, text) => {
  const el = make(md, NS.opf, 'meta', 'opf')
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
  if (text != null) el.textContent = text
  return el
}

/** `node` placed before `before` (or at the end), indented like its siblings. */
function place(parent, node, before = null) {
  const doc = parent.ownerDocument
  if (before) {
    parent.insertBefore(node, before)
    parent.insertBefore(doc.createTextNode('\n    '), before)
    return
  }
  const ref = parent.lastChild?.nodeType === 3 && !parent.lastChild.data.trim() ? parent.lastChild : null
  parent.insertBefore(doc.createTextNode('\n    '), ref)
  parent.insertBefore(node, ref)
}

function drop(el) {
  const prev = el.previousSibling
  if (prev?.nodeType === 3 && !prev.data.trim()) prev.remove()
  el.remove()
}

/** The first element after `el` that isn't in `doomed`, where new elements take the place of those removed. */
function nextKept(el, doomed) {
  let n = el.nextElementSibling
  while (n && doomed.has(n)) n = n.nextElementSibling
  return n
}

const refinesOf = (md, id) => (id ? kids(md, 'meta').filter((m) => attr(m, 'refines') === `#${id}`) : [])

function roleOf(md, el) {
  const own = attr(el, 'role')
  if (own) return own.toLowerCase()
  const m = refinesOf(md, attr(el, 'id')).find((x) => (attr(x, 'property') || '').toLowerCase() === 'role')
  return (m?.textContent.trim() || '').toLowerCase()
}

function identifierKind(el) {
  const scheme = (attr(el, 'scheme') || '').toLowerCase()
  const v = el.textContent.trim()
  const pre = /^(?:urn:)?([a-z][a-z0-9_-]*):/i.exec(v)
  const kind = scheme || (pre ? pre[1].toLowerCase() : checkIsbn(v) ? 'isbn' : '')
  if (['amazon', 'asin'].includes(kind) || kind.startsWith('amazon_')) return 'amazon'
  return kind
}

const opfAttr = (el, local) => [...el.attributes].find((a) => (a.namespaceURI === NS.opf || a.name.startsWith('opf:')) && a.localName.split(':').pop() === local)

/** A random UUID; crypto.randomUUID is missing from pages of a network library read over plain http. */
const uuid = () => '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16))

const sameList = (a, b) => (a || []).join('\u0001') === (b || []).join('\u0001')

/**
 * Writes the fields of `draft` that differ from what the book said (`original`) into its metadata; answers whether anything changed.
 * When `keepUniqueId` is true (obfuscated fonts still depend on it), the unique identifier element is left untouched.
 */
export function embedMetadata(pkg, draft, original, epub3, keepUniqueId = false) {
  const md = pkg.metadata
  if (!md) return false
  let changed = false
  const first = (local) => kids(md, local)[0] || null
  const setDc = (local, text) => {
    const el = first(local)
    if (el) el.textContent = text
    else place(md, dcEl(md, local, text))
    changed = true
  }

  const title = (draft.title || '').trim()
  const rawTitle = (first('title')?.textContent || '').trim()
  if (title && title !== rawTitle) {
    setDc('title', title)
    // calibre's sort form of the old title would sort the book by it; calibre makes it again when it is missing
    for (const m of kids(md, 'meta')) if ((attr(m, 'name') || '').toLowerCase() === 'calibre:title_sort') drop(m)
    for (const m of refinesOf(md, attr(first('title'), 'id'))) if (attr(m, 'property') === 'file-as') drop(m)
  }

  const authors = (draft.authors || []).map(normalizeAuthor).filter(Boolean)
  const oldCreators = kids(md, 'creator').filter((c) => ['', 'aut'].includes(roleOf(md, c)))
  const rawAuthors = oldCreators.map((c) => c.textContent.trim()).filter(Boolean)
  if (!sameList(authors, rawAuthors)) {
    const doomed = new Set(oldCreators.flatMap((c) => [c, ...refinesOf(md, attr(c, 'id'))]))
    const anchor = oldCreators.length ? nextKept(oldCreators[0], doomed) : first('title')?.nextElementSibling || null
    for (const d of doomed) drop(d)
    for (const m of kids(md, 'meta')) if ((attr(m, 'name') || '').toLowerCase() === 'calibre:author_link_map') drop(m)
    for (const name of authors) {
      const el = dcEl(md, 'creator', name)
      if (epub3) {
        const id = freshId(md.ownerDocument, 'creator')
        el.setAttribute('id', id)
        place(md, el, anchor)
        place(md, metaEl(md, { refines: `#${id}`, property: 'role', scheme: 'marc:relators' }, 'aut'), anchor)
        place(md, metaEl(md, { refines: `#${id}`, property: 'file-as' }, authorSortOne(name)), anchor)
      } else {
        el.setAttributeNS(NS.opf, 'opf:role', 'aut')
        el.setAttributeNS(NS.opf, 'opf:file-as', authorSortOne(name))
        place(md, el, anchor)
      }
    }
    changed = true
  }

  const refined = (el) => [el, ...refinesOf(md, attr(el, 'id'))]
  /** Writes the element's text, or takes the element out when it was emptied. */
  const setOptional = (local, text, was) => {
    if (text === was) return
    if (text) return setDc(local, text)
    for (const el of kids(md, local).flatMap(refined)) drop(el)
    changed = true
  }

  setOptional('description', (draft.description || '').trim(), (original.description || '').trim())

  setOptional('publisher', (draft.publisher || '').trim(), (first('publisher')?.textContent || '').trim())

  const published = (draft.published || '').trim()
  if (!published && original.published) {
    for (const el of kids(md, 'date').filter((d) => ['', 'publication'].includes((attr(d, 'event') || '').toLowerCase())).flatMap(refined)) drop(el)
    changed = true
  } else if (published && published !== (original.published || '')) {
    const dates = kids(md, 'date')
    const el = dates.find((d) => (attr(d, 'event') || '').toLowerCase() === 'publication') || dates.find((d) => !attr(d, 'event'))
    if (el) el.textContent = published
    else {
      const d = dcEl(md, 'date', published)
      if (!epub3) d.setAttributeNS(NS.opf, 'opf:event', 'publication')
      place(md, d)
    }
    changed = true
  }

  const language = normalizeLanguage(draft.language)
  if (language && language !== normalizeLanguage(original.language)) setDc('language', language)

  const genres = (draft.genres || []).map((g) => g.trim()).filter(Boolean)
  const oldSubjects = kids(md, 'subject')
  const rawGenres = oldSubjects.map((s) => s.textContent.trim()).filter(Boolean)
  if (!sameList(genres, rawGenres)) {
    const doomed = new Set(oldSubjects.flatMap(refined))
    const anchor = oldSubjects.length ? nextKept(oldSubjects[0], doomed) : null
    for (const d of doomed) drop(d)
    for (const g of genres) place(md, dcEl(md, 'subject', g), anchor)
    changed = true
  }

  const ids = draft.identifiers || {}
  const was = original.identifiers || {}
  const wanted = { isbn: checkIsbn(ids.isbn) || '', amazon: checkAsin(ids.amazon) || '', goodreads: String(ids.goodreads || '').replace(/\D/g, '') }
  for (const kind of ['isbn', 'amazon', 'goodreads']) {
    const matching = kids(md, 'identifier').filter((el) => identifierKind(el) === kind || (kind === 'amazon' && identifierKind(el) === 'mobi-asin'))
    if (wanted[kind] === (was[kind] || '') && matching.length <= 1) continue
    const uniqueEl = matching.find((el) => attr(el, 'id') === pkg.uniqueId) || null
    for (const el of matching.filter((x) => x !== uniqueEl).flatMap(refined)) drop(el)
    const value = wanted[kind] ? (epub3 ? (kind === 'isbn' ? `urn:isbn:${wanted[kind]}` : `${kind}:${wanted[kind]}`) : wanted[kind]) : ''
    if (uniqueEl && !keepUniqueId) {
      const oldScheme = opfAttr(uniqueEl, 'scheme')
      if (oldScheme) uniqueEl.removeAttributeNode(oldScheme)
      uniqueEl.removeAttribute('scheme')
      if (value) {
        uniqueEl.textContent = value
        if (!epub3) uniqueEl.setAttributeNS(NS.opf, 'opf:scheme', kind.toUpperCase())
      } else {
        // <package unique-identifier> must keep pointing at an existing <dc:identifier>; swap cleared ids to a UUID
        for (const r of refinesOf(md, pkg.uniqueId)) drop(r)
        uniqueEl.textContent = `urn:uuid:${uuid()}`
        if (!epub3) uniqueEl.setAttributeNS(NS.opf, 'opf:scheme', 'UUID')
      }
    } else if (value) {
      const uniqueValue = uniqueEl ? uniqueEl.textContent.trim() : ''
      const sameAsUnique = uniqueEl && (kind === 'isbn' ? checkIsbn(uniqueValue) === wanted[kind] : kind === 'amazon' ? checkAsin(uniqueValue.replace(/^[^:]+:/, '')) === wanted[kind] : uniqueValue.replace(/\D/g, '') === wanted[kind])
      if (!sameAsUnique) {
        const el = dcEl(md, 'identifier', value)
        if (!epub3) el.setAttributeNS(NS.opf, 'opf:scheme', kind.toUpperCase())
        place(md, el)
      }
    }
    changed = true
  }

  const series = (draft.series || '').trim()
  const index = formatSeriesIndex(series ? draft.series_index : null)
  if (series !== (original.series || '') || index !== formatSeriesIndex(original.series_index)) {
    setSeries(pkg, series, index, epub3)
    changed = true
  }
  return changed
}

function setSeries(pkg, series, index, epub3) {
  const md = pkg.metadata
  const named = (name) => kids(md, 'meta').find((m) => (attr(m, 'name') || '').toLowerCase() === name) || null
  const setNamed = (name, value) => {
    const el = named(name)
    if (!value) return el && drop(el)
    if (el) el.setAttribute('content', value)
    else place(md, metaEl(md, { name, content: value }))
  }
  setNamed('calibre:series', series)
  setNamed('calibre:series_index', series ? index : '')
  const coll = kids(md, 'meta').find((m) => (attr(m, 'property') || '').toLowerCase() === 'belongs-to-collection')
  if (!series) {
    if (coll) {
      for (const r of refinesOf(md, attr(coll, 'id'))) drop(r)
      drop(coll)
    }
    return
  }
  if (!epub3 && !coll) return
  let el = coll
  if (el) el.textContent = series
  else {
    el = metaEl(md, { property: 'belongs-to-collection' }, series)
    place(md, el)
  }
  let id = attr(el, 'id')
  if (!id) {
    id = freshId(md.ownerDocument, 'series')
    el.setAttribute('id', id)
  }
  const refine = (prop, value) => {
    const r = refinesOf(md, id).find((m) => (attr(m, 'property') || '').toLowerCase() === prop)
    if (!value) return r && drop(r)
    if (r) r.textContent = value
    else place(md, metaEl(md, { refines: `#${id}`, property: prop }, value), el.nextSibling)
  }
  refine('collection-type', 'series')
  refine('group-position', index)
}

export function addItem(pkg, { id, href, mediaType, properties }) {
  const manifest = kids(pkg.doc.documentElement, 'manifest')[0]
  const el = make(manifest, NS.opf, 'item', 'opf')
  el.setAttribute('id', id)
  el.setAttribute('href', href)
  el.setAttribute('media-type', mediaType)
  if (properties) el.setAttribute('properties', properties)
  place(manifest, el)
  return el
}

/** Manifest items, their spine entries and guide references to them, gone. */
export function removeItems(pkg, idSet, hrefSet = new Set()) {
  const root = pkg.doc.documentElement
  for (const el of kids(kids(root, 'manifest')[0], 'item')) if (idSet.has(attr(el, 'id'))) drop(el)
  for (const el of kids(kids(root, 'spine')[0], 'itemref')) if (idSet.has(attr(el, 'idref'))) drop(el)
  for (const el of kids(kids(root, 'guide')[0], 'reference')) if (hrefSet.has((attr(el, 'href') || '').split('#')[0])) drop(el)
}

export function setProperty(el, prop, on) {
  const props = (attr(el, 'properties') || '').split(/\s+/).filter((p) => p && p !== prop)
  if (on) props.push(prop)
  if (props.length) el.setAttribute('properties', props.join(' '))
  else el.removeAttribute('properties')
}

export function setCoverMeta(pkg, id) {
  const md = pkg.metadata
  if (!md) return
  const el = kids(md, 'meta').find((m) => (attr(m, 'name') || '').toLowerCase() === 'cover')
  if (el) el.setAttribute('content', id)
  else place(md, metaEl(md, { name: 'cover', content: id }))
}

export function spineFirst(pkg, idref) {
  const spine = kids(pkg.doc.documentElement, 'spine')[0]
  if (!spine) return
  const el = make(spine, NS.opf, 'itemref', 'opf')
  el.setAttribute('idref', idref)
  place(spine, el, spine.firstElementChild)
}

export function setGuideCover(pkg, href) {
  const guide = kids(pkg.doc.documentElement, 'guide')[0]
  if (!guide) return
  const ref = kids(guide, 'reference').find((r) => (attr(r, 'type') || '').toLowerCase() === 'cover')
  if (ref) ref.setAttribute('href', href)
  else {
    const el = make(guide, NS.opf, 'reference', 'opf')
    el.setAttribute('type', 'cover')
    el.setAttribute('title', 'Cover')
    el.setAttribute('href', href)
    place(guide, el, guide.firstElementChild)
  }
}

/** Version 3.0, with the EPUB 2 attributes EPUB 3 doesn't allow turned into refinements or prefixes. */
export function upgradeToEpub3(pkg, keepUniqueId = false) {
  const doc = pkg.doc
  doc.documentElement.setAttribute('version', '3.0')
  const md = pkg.metadata
  if (!md) return
  for (const el of [...kids(md, 'title'), ...kids(md, 'creator'), ...kids(md, 'contributor')]) {
    const role = opfAttr(el, 'role')
    const fileAs = opfAttr(el, 'file-as')
    if (!role && !fileAs) continue
    let id = attr(el, 'id')
    if (!id) {
      id = freshId(doc, ln(el))
      el.setAttribute('id', id)
    }
    let at = el
    const follow = (node) => {
      at.after(md.ownerDocument.createTextNode('\n    '), node)
      at = node
    }
    if (role) {
      follow(metaEl(md, { refines: `#${id}`, property: 'role', scheme: 'marc:relators' }, role.value))
      el.removeAttributeNode(role)
    }
    if (fileAs) {
      follow(metaEl(md, { refines: `#${id}`, property: 'file-as' }, fileAs.value))
      el.removeAttributeNode(fileAs)
    }
  }
  for (const el of kids(md, 'identifier')) {
    const scheme = opfAttr(el, 'scheme')
    if (!scheme) continue
    const s = scheme.value.trim().toLowerCase()
    const v = el.textContent.trim()
    el.removeAttributeNode(scheme)
    if ((keepUniqueId && attr(el, 'id') === pkg.uniqueId) || /^[a-z][a-z0-9_-]*:/i.test(v)) continue
    el.textContent = s === 'isbn' ? `urn:isbn:${v}` : s === 'uuid' ? `urn:uuid:${v}` : `${s}:${v}`
  }
  const dates = kids(md, 'date')
  const keep = dates.find((d) => (attr(d, 'event') || '').toLowerCase() === 'publication') || dates.find((d) => !attr(d, 'event')) || dates.find(isBookDate)
  for (const d of dates) {
    if (d !== keep) drop(d)
    else {
      const ev = opfAttr(d, 'event')
      if (ev) d.removeAttributeNode(ev)
    }
  }
}

/** EPUB 3's dcterms:modified set to now. */
export function touchModified(pkg) {
  const md = pkg.metadata
  if (!md) return
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z')
  const el = kids(md, 'meta').find((m) => (attr(m, 'property') || '').toLowerCase() === 'dcterms:modified' && !attr(m, 'refines'))
  if (el) el.textContent = now
  else place(md, metaEl(md, { property: 'dcterms:modified' }, now))
}

/** The package document as text, checked to be well-formed. */
export function serializeOpf(doc) {
  const text = XML_DECL + new XMLSerializer().serializeToString(doc.documentElement) + '\n'
  if (!xmlDoc(text)) throw new Error('The rewritten package document is not valid XML')
  return text
}
