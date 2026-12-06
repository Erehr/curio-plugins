// The Book widget: what the selected book's or comic's file says of it as the rows of Properties (title, authors, series, length, date, publisher, language, ISBN, identifiers as links). Its file name, cover, description, genres and reading progress are separate widgets.
import { language as shownLanguage, onLanguage, ready, t } from './text.js'

const curio = Curio.connect()
const $ = (id) => document.getElementById(id)

// identifiers as calibre keeps them, to the pages calibre links them to; the value goes into a fixed address, encoded
const AMAZON_SITES = { uk: 'co.uk', jp: 'co.jp', au: 'com.au', br: 'com.br', mx: 'com.mx', de: 'de', fr: 'fr', it: 'it', es: 'es', ca: 'ca', in: 'in', nl: 'nl' }
const LINKS = {
  amazon: ['Amazon', (v) => `https://www.amazon.com/dp/${v}`],
  goodreads: ['Goodreads', (v) => `https://www.goodreads.com/book/show/${v}`],
  google: ['Google Books', (v) => `https://books.google.com/books?id=${v}`],
  openlibrary: ['Open Library', (v) => `https://openlibrary.org/books/${v}`],
  isfdb: ['ISFDB', (v) => `https://www.isfdb.org/cgi-bin/pl.cgi?${v}`],
  oclc: ['WorldCat', (v) => `https://www.worldcat.org/oclc/${v}`],
  lccn: ['Library of Congress', (v) => `https://lccn.loc.gov/${v}`],
  doi: ['DOI', (v) => `https://doi.org/${v}`],
}

/** An identifier as a row: the site's name and the id, linked to its page where there is one. */
function rowOf(scheme, value) {
  const amazon = /^amazon_([a-z]{2})$/.exec(scheme)
  if (amazon && AMAZON_SITES[amazon[1]]) return { label: `${LINKS.amazon[0]} ${amazon[1].toUpperCase()}`, value, href: `https://www.amazon.${AMAZON_SITES[amazon[1]]}/dp/${encodeURIComponent(value)}` }
  if (scheme === 'uri' || scheme === 'url') {
    if (!/^https?:\/\//i.test(value)) return { label: t('reader.book.link'), value }
    try {
      return { label: t('reader.book.link'), value: new URL(value).hostname, href: value }
    } catch {
      return { label: t('reader.book.link'), value }
    }
  }
  const known = LINKS[scheme]
  return known ? { label: known[0], value, href: known[1](encodeURIComponent(value)) } : { label: scheme, value }
}

/** `isbn:…, amazon:…` as pairs. */
const identifiers = (text) => String(text || '').split(',').map((s) => s.trim()).filter(Boolean).map((s) => [s.slice(0, s.indexOf(':')).toLowerCase(), s.slice(s.indexOf(':') + 1)]).filter(([k, v]) => k && v)

const number = (n) => (n == null || n === '' ? '' : Number(n).toLocaleString())

/** A day, or the year alone for a book that names only its year (kept as its first of January). */
function day(text) {
  if (!text) return ''
  if (/-01-01$/.test(text)) return text.slice(0, 4)
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(text)
  return m ? `${m[1]}/${m[2]}/${m[3]}` : text
}

function language(code) {
  try {
    return (code && new Intl.DisplayNames(shownLanguage(), { type: 'language' }).of(code)) || code || ''
  } catch {
    return code || ''
  }
}

function renderProps(el, rows) {
  const shown = rows.filter((r) => r.value != null && r.value !== '')
  el.replaceChildren(...shown.map((r) => {
    const row = document.createElement('div')
    row.className = 'kv'
    const label = Object.assign(document.createElement('span'), { textContent: r.label })
    let val
    if (r.href) {
      val = Object.assign(document.createElement('a'), { href: r.href, textContent: r.value, title: r.value })
      val.addEventListener('click', (e) => {
        e.preventDefault()
        curio.app.openUrl({ url: r.href }).catch(() => {})
      })
    } else {
      val = Object.assign(document.createElement('span'), { textContent: r.value, title: r.value })
    }
    if (r.mono) val.className = 'mono'
    row.append(label, val)
    return row
  }))
  return shown.length
}

let current = null

async function show(id) {
  current = id
  const it = await curio.item.get({ id }).catch(() => null)
  if (current !== id || !it) return
  const f = it.fields || {}
  const series = f.series ? `${f.series}${f.series_index != null ? ` #${Number(f.series_index)}` : ''}` : ''
  const rows = [{ label: t('reader.book.title'), value: f.title }, { label: t('reader.book.author'), value: f.author }, { label: t('reader.book.series'), value: series }, { label: t('reader.book.pages'), value: number(f.pages), mono: true }, { label: t('reader.book.words'), value: number(f.words), mono: true }, { label: t('reader.book.published'), value: day(f.published), mono: true }, { label: t('reader.book.publisher'), value: f.publisher }, { label: t('reader.book.language'), value: language(f.language) }]
  // the ISBN to WorldCat, as calibre links it, then the rest of the identifiers
  if (f.isbn) rows.push({ label: 'ISBN', value: f.isbn, href: `https://www.worldcat.org/isbn/${encodeURIComponent(f.isbn)}`, mono: true })
  for (const [scheme, value] of identifiers(f.identifiers)) if (scheme !== 'isbn') rows.push({ ...rowOf(scheme, value), mono: true })
  document.body.hidden = !renderProps($('facts'), rows)
}

onLanguage(() => {
  if (current) show(current)
})

curio.on('plugin.selection', ({ data }) => data.item && ready.then(() => show(data.item.id)))
curio.on('items.changed', ({ data }) => current && data.ids?.some((i) => String(i) === String(current)) && show(current))
