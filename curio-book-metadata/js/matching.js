// Comparing titles and authors, checking identifiers, cleaning what sources say, and the warnings a match earns.
import { formatSeriesIndex, normalizeAuthor } from './naming.js'

const STOP_WORDS = new Set(['a', 'an', 'and', 'book', 'edition', 'ebook', 'for', 'in', 'novel', 'of', 'on', 'revised', 'series', 'the', 'to', 'vol', 'volume', 'with'])
const NOISE_GENRES = new Set([
  'audiobook', 'audiobooks', 'audible', 'ebook', 'ebooks', 'kindle', 'fiction', 'novels', 'novel', 'books', 'literature', 'read', 'to read', 'to-read',
  'currently reading', 'owned', 'favorites', 'favourites', 'adult', 'general', 'unfinished', 'default', 'my books', 'ebook edition',
])
const PUNCT = { 'ł': 'l', 'đ': 'd', 'ø': 'o', 'ß': 'ss', '’': "'", '‘': "'", '“': '"', '”': '"', '–': '-', '—': '-' }

/** Lowercase, without accents, curly quotes or long dashes, whitespace collapsed. */
export function fold(text) {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[łđøß’‘“”–—]/g, (c) => PUNCT[c])
    .replace(/\s+/g, ' ')
    .trim()
}

export const words = (text) => fold(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean)

const LANGUAGES = {
  en: ['english', 'eng', 'en-us', 'en-gb', 'en'],
  fr: ['french', 'fra', 'fre', 'fr', 'français'],
  de: ['german', 'deu', 'ger', 'de', 'deutsch'],
  es: ['spanish', 'spa', 'es', 'español'],
  it: ['italian', 'ita', 'it', 'italiano'],
  pl: ['polish', 'pol', 'pl', 'polski'],
  pt: ['portuguese', 'por', 'pt', 'português'],
  nl: ['dutch', 'nld', 'dut', 'nl'],
  ru: ['russian', 'rus', 'ru'],
  ja: ['japanese', 'jpn', 'ja', '日本語'],
  zh: ['chinese', 'zho', 'chi', 'zh'],
  ko: ['korean', 'kor', 'ko'],
}
const LANGUAGE_OF = new Map(Object.entries(LANGUAGES).flatMap(([code, names]) => names.map((n) => [n, code])))

/** A two-letter code where one is known ("English", "eng" and "en-US" are all "en"); empty for nothing. */
export function normalizeLanguage(raw) {
  const k = String(raw ?? '').trim().toLowerCase()
  if (!k) return ''
  if (LANGUAGE_OF.has(k)) return LANGUAGE_OF.get(k)
  const base = k.split(/[-_]/)[0]
  return /^[a-z]{2}$/.test(base) ? base : k
}

/** An ISBN of the groups given to books in English. */
export const ENGLISH_ISBN = /^(?:(?:978)?[01]\d{8}[\dX]|9798\d{9})$/

/** A valid ISBN-10 or ISBN-13 (digits only), or null. */
export function checkIsbn(raw) {
  const stripped = String(raw ?? '').trim().replace(/^(?:urn:)?(?:isbn:)?/i, '')
  const digits = stripped.replace(/[^0-9xX]/g, '').toUpperCase()
  if (digits.length === 10) {
    if (!/^\d{9}[\dX]$/.test(digits)) return null
    let sum = 0
    for (let i = 0; i < 10; i++) sum += (10 - i) * (digits[i] === 'X' ? 10 : +digits[i])
    return sum % 11 === 0 ? digits : null
  }
  if (/^97[89]\d{10}$/.test(digits)) {
    let sum = 0
    for (let i = 0; i < 13; i++) sum += +digits[i] * (i % 2 ? 3 : 1)
    return sum % 10 === 0 ? digits : null
  }
  return null
}

export function isbn10to13(raw) {
  const v = checkIsbn(raw)
  if (!v || v.length === 13) return v
  const core = '978' + v.slice(0, 9)
  let sum = 0
  for (let i = 0; i < 12; i++) sum += +core[i] * (i % 2 ? 3 : 1)
  return core + ((10 - (sum % 10)) % 10)
}

/** A Kindle ASIN (B and nine letters or digits), or null. */
export function checkAsin(raw) {
  const s = String(raw ?? '').trim().replace(/^(?:urn:)?(?:amazon:|asin:|mobi-asin:)?/i, '').toUpperCase()
  return /^B[0-9A-Z]{9}$/.test(s) ? s : null
}

const ROMAN = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10, xi: 11, xii: 12, xiii: 13, xiv: 14, xv: 15 }
const NUMBER_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 }
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A title without series or format markers: "(Bobiverse #1)", "Book 2: …", " - Volume Three", "Ebook" and the like. */
export function stripTitleNoise(title, seriesHint = '') {
  let s = String(title ?? '').replace(/\s+/g, ' ').trim()
  if (!s) return s
  const paren = /\s*[\[(][^\]()]*?(?:#\d+|book\s+\d+|vol(?:ume)?\.?\s*\d+|edition|series|trilogy|saga|chronicles|e-?book|kindle|epub|retail|unabridged|audiobook)\b[^\]()]*[\])]\s*$/i
  const hint = seriesHint.trim() ? new RegExp(`\\s*\\(\\s*(?:the\\s+)?${escapeRe(seriesHint.trim())}[^)]*\\)\\s*$`, 'i') : null
  for (;;) {
    const prev = s
    s = s.replace(paren, '').trim()
    if (hint) s = s.replace(hint, '').trim()
    const fmt = s.replace(/(?:\s*[:\-–—]\s*|\s+)(?:kindle\s+(?:e-?book|edition)|e-?book(?:\s+edition)?|epub(?:\s+edition)?|audiobook)\s*$/i, '').trim()
    if (fmt !== s && fmt.length >= 3 && !/^(?:a|an|the|my|our|your)$/i.test(fmt)) s = fmt
    if (s === prev) break
  }
  const lead = /^(.+?)\s+((?:book|vol(?:ume)?)\.?\s*|#)?(\d{1,3})\s*[:-]\s*(\S.+)$/i.exec(s)
  if (lead) {
    const rest = lead[4].trim()
    const matchesHint = seriesHint.trim() && fold(lead[1]) === fold(seriesHint)
    const zeroPadded = /^0\d+$/.test(lead[3])
    if (rest.length >= 3 && (lead[2] || matchesHint || zeroPadded) && !/^a\s+.+\s+novel$/i.test(rest)) s = rest
  }
  return s.replace(/\s*[:\-–—]\s*(?:book|vol(?:ume)?\.?)\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|i{1,3}|iv|vi{0,3}|ix|x)\b.*$/i, '').trim()
}

/** The title before a subtitle, when that part is at least three characters. */
export function stripSubtitle(title) {
  const t = String(title ?? '').trim()
  const m = /\s*(?::|\s+-\s+|\s+–\s+|\s+—\s+)/.exec(t)
  if (m) {
    const head = t.slice(0, m.index).trim()
    if (head.length >= 3) return head
  }
  return t
}

export function extractVolumeNumber(text) {
  const s = String(text ?? '').trim()
  if (!s) return null
  let m = /(?:volume|vol\.?|book|#)\s*[:#-]?\s*(\d{1,3}(?:\.\d+)?)\b/i.exec(s)
  if (m) return parseFloat(m[1])
  m = /(?:volume|vol\.?|book)\s+(i{1,3}|iv|vi{0,3}|ix|x{1,2})\b/i.exec(s)
  if (m) return ROMAN[m[1].toLowerCase()] ?? null
  m = /(?:volume|vol\.?|book)\s+(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/i.exec(s)
  if (m) return NUMBER_WORDS[m[1].toLowerCase()]
  m = /(?:^|\D)(\d{1,3})\s*(?:$|[:\-–—])/.exec(s)
  if (m) {
    const n = parseInt(m[1], 10)
    if (n >= 1 && n <= 50) return n
  }
  return null
}

function titleTokens(text) {
  const out = new Set()
  for (const w of words(text)) {
    if (w.length <= 3 && ROMAN[w]) out.add(String(ROMAN[w]))
    else if (w.length > 1 && !STOP_WORDS.has(w)) out.add(w)
  }
  return out.size ? out : new Set(words(text))
}

const overlap = (a, b) => [...a].filter((x) => b.has(x)).length

export function titleSimilarity(queryTitle, candidateTitle, seriesHint = '') {
  const qClean = stripTitleNoise(queryTitle, seriesHint)
  const cClean = stripTitleNoise(candidateTitle, seriesHint)
  const q = fold(qClean)
  const c = fold(cClean)
  if (!q || !c) return 0
  if (q === c) return 1
  const qBase = fold(stripSubtitle(qClean))
  const cBase = fold(stripSubtitle(cClean))
  if (qBase && qBase === cBase) return 0.96
  if (c.startsWith(q) && /^\s*[:,\-(]/.test(c.slice(q.length))) return 0.94
  if (q.startsWith(c) && /^\s*[:,\-(]/.test(q.slice(c.length))) return 0.92
  const qt = titleTokens(qClean)
  const ct = titleTokens(cClean)
  if (!qt.size || !ct.size) return 0
  const common = overlap(qt, ct)
  const qCov = common / qt.size
  const cCov = common / ct.size
  const f1 = qCov + cCov > 0 ? (2 * qCov * cCov) / (qCov + cCov) : 0
  const qb = titleTokens(qBase)
  const cb = titleTokens(cBase)
  const baseCommon = overlap(qb, cb)
  const base = qb.size && cb.size ? (2 * baseCommon) / (qb.size + cb.size) : 0
  // Spinoffs and companions like "Gunner Skale: An Eye of Minds Story" only overlap in the subtitle, not the main title.
  const mainMismatch = cBase !== c && qb.size > 0 && cb.size > 0 && baseCommon === 0
  return Math.max(mainMismatch ? f1 * 0.45 : f1, base * 0.95)
}

export function authorSimilarity(wanted, found) {
  const w = (wanted || []).map(normalizeAuthor).filter(Boolean)
  const f = (found || []).map(normalizeAuthor).filter(Boolean)
  if (!w.length) return 1
  if (!f.length) return 0
  let best = 0
  for (const a of w) {
    const aw = words(a)
    const aTok = aw.filter((t) => t.length > 1)
    const aSet = new Set(aTok.length ? aTok : aw)
    for (const b of f) {
      const bw = words(b)
      if (aw.length && aw.join('') === bw.join('')) return 1
      const bTok = bw.filter((t) => t.length > 1)
      const bSet = new Set(bTok.length ? bTok : bw)
      if (!aSet.size || !bSet.size) continue
      const shared = overlap(aSet, bSet)
      let ratio = shared / aSet.size
      const al = aTok[aTok.length - 1]
      if (al && al === bTok[bTok.length - 1] && al.length >= 3) ratio = Math.max(ratio, shared >= 2 ? 0.72 : 0.55)
      best = Math.max(best, ratio)
    }
  }
  return best
}

export function looksLikeGenericSeriesTitle(title, seriesHint) {
  const t = fold(title)
  if (!t) return true
  if (/^(?:book|vol(?:ume)?|part)\s*#?\d+$/.test(t)) return true
  const sf = fold(seriesHint)
  return !!sf && new RegExp(`^(?:the\\s+)?${escapeRe(sf)}\\s*[-:#]?\\s*0*\\d+$`).test(t)
}

/** What to search for: the book's own metadata, with the file name's title when the book's is only "Book 3". */
export function pickBestQueryFields(epub, fnHint) {
  const opfTitle = (epub.title || '').trim()
  const fnTitle = (fnHint.title || '').trim()
  const series = (epub.series || '').trim() || (fnHint.series || '').trim()
  const authors = (epub.authors || []).map(normalizeAuthor).filter(Boolean)
  if (!authors.length && fnHint.author?.trim()) authors.push(fnHint.author.trim())
  const allAuthors = [...authors]
  if (fnHint.author?.trim() && !allAuthors.some((a) => fold(a) === fold(fnHint.author))) allAuthors.push(fnHint.author.trim())
  const allTitles = []
  if (fnTitle && looksLikeGenericSeriesTitle(opfTitle, series)) {
    allTitles.push(fnTitle)
    if (opfTitle) allTitles.push(opfTitle)
  } else {
    if (opfTitle) allTitles.push(opfTitle)
    if (fnTitle && fold(fnTitle) !== fold(opfTitle)) allTitles.push(fnTitle)
  }
  const first = allTitles[0] || ''
  return {
    language: epub.language || '',
    title: stripTitleNoise(first, series) || first,
    all_titles: allTitles,
    authors,
    all_authors: allAuthors,
    series,
    series_index: epub.series_index ?? fnHint.series_index ?? null,
    fn_series_index: fnHint.series_index ?? null,
    opf_series_index: epub.series_index ?? null,
    identifiers: { ...(epub.identifiers || {}) },
  }
}

/** A candidate's score against the query, or null when it is not the same book. */
export function scoreCandidate(query, cand, strict) {
  if (!cand.title?.trim() || fold(cand.title) === 'not a book') return null
  const hint = query.series || cand.series || ''
  let bestT = 0
  for (const qt of query.all_titles) {
    bestT = Math.max(bestT, titleSimilarity(qt, cand.title, hint))
    if (cand.series) bestT = Math.max(bestT, titleSimilarity(qt, `${cand.series}: ${cand.title}`, cand.series) * 0.95)
  }
  if (!query.all_titles.length && query.title) bestT = titleSimilarity(query.title, cand.title, hint)
  const aSim = authorSimilarity(query.all_authors, cand.authors)
  const qi = query.identifiers || {}
  const ci = cand.identifiers || {}
  const grMatch = !!qi.goodreads && ci.goodreads === qi.goodreads
  const asinMatch = !!qi.amazon && !!ci.amazon && qi.amazon.toUpperCase() === ci.amazon.toUpperCase()
  const qIsbn = isbn10to13(qi.isbn)
  const isbnMatch = !!qIsbn && qIsbn === isbn10to13(ci.isbn)
  if (grMatch || asinMatch || isbnMatch) {
    if (query.all_authors.length && aSim < 0.4 && bestT < 0.4) return null
  } else {
    if (query.all_authors.length && aSim < (strict ? 0.6 : 0.45)) return null
    if (query.all_titles.length && bestT < (strict ? 0.55 : 0.4)) return null
  }
  if (!grMatch && !asinMatch) {
    const qv = extractVolumeNumber(query.title)
    const cv = extractVolumeNumber(cand.title) ?? cand.series_index
    if (qv != null && cv != null && Math.abs(qv - cv) > 0.01) return null
  }
  let score = Math.trunc(bestT * 1000) + Math.trunc(aSim * 800)
  const reasons = []
  if (grMatch) (score += 1200), reasons.push('goodreads_id')
  if (asinMatch) (score += 1100), reasons.push('asin')
  if (isbnMatch) (score += 900), reasons.push('isbn')
  if (cand.is_kindle) (score += 120), reasons.push('kindle')
  if (cand.description) score += 40
  if (cand.series) score += 30
  if (cand.cover_url) score += 30
  return { score, reasons }
}

const BOILERPLATE = [
  /^\s*\(?\s*this\s+(?:novel|book|volume)\s+is\s+the\s+e-?book\s+version\s+of\s+the\s+free\s+web\s+serial\.[^)\n]*\)?\s*/i,
  /^\s*\(?\s*you\s+may\s+read\s+the\s+entire\s+ongoing\s+story[^)\n]*free\s+of\s+charge\.?\s*\)?\s*/i,
  /^\s*originally\s+published\s+on\s+royal\s*road[^\n]*\n*/i,
  /^\s*\[?\s*alternate\s+cover\s+edition\s+(?:for|of)\s+[^\]\n]+\]?\s*/i,
  /^\s*librarian(?:'s)?\s+note\s*:[^\n]*\n*/i,
  /^\s*note\s*:\s*(?:this\s+edition|(?:an?\s+)?alternate\s+cover|for\s+an?\s+alternate)[^\n]*\n*/i,
]

const ENTITY_RE = /&(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]{1,31});/i

/** HTML entities decoded with the page's own parser, which knows every named and numeric one (up to two passes for double-escaped OPFs). */
export function decodeEntities(s) {
  let out = String(s ?? '')
  for (let i = 0; i < 2 && ENTITY_RE.test(out); i++) {
    const doc = new DOMParser().parseFromString(`<!doctype html><textarea>${out.replace(/</g, '&lt;')}</textarea>`, 'text/html')
    const next = doc.querySelector('textarea')?.value ?? out
    if (next === out) break
    out = next
  }
  return out
}

/** A description as plain text: paragraphs kept, tags and web-serial or librarian notes taken out. */
export function cleanDescription(raw, stripBoilerplate = true) {
  if (!String(raw ?? '').trim()) return ''
  // decoded first, as tags can be escaped too; a tag begins with a letter, unlike the "<" of "a < b"
  const s = decodeEntities(raw)
    .replace(/<\s*br\s*\/?\s*>/gi, '\n')
    .replace(/<\/\s*(?:p|div|li|blockquote)\s*>/gi, '\n\n')
    .replace(/<\/?[a-z!][^>]*>/gi, '')
    .replace(/\r\n?/g, '\n').replace(/ /g, ' ')
  let text = s.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim()
  if (stripBoilerplate) {
    for (;;) {
      const before = text
      for (const re of BOILERPLATE) text = text.replace(re, '').trim()
      if (text === before) break
    }
  }
  return text
}

export function filterGenres(genres, stripNoise, maxGenres) {
  const out = []
  const seen = new Set()
  for (const g of genres || []) {
    const name = String(g ?? '').replace(/\s+/g, ' ').trim()
    if (!name) continue
    const low = name.toLowerCase()
    if (stripNoise && NOISE_GENRES.has(low)) continue
    if (seen.has(low)) continue
    seen.add(low)
    out.push(name)
    if (maxGenres > 0 && out.length >= maxGenres) break
  }
  return out
}

export function dhashSimilarity(a, b) {
  let x = a ^ b
  let bits = 0
  while (x) {
    bits += Number(x & 1n)
    x >>= 1n
  }
  return Math.round((1 - bits / 64) * 1000) / 1000
}

export const DRM_WARNING = { field: 'source', level: 'warn', code: 'drm', message: 'DRM-protected: only Curio\'s metadata can be updated, not the file.' }

/** What the reviewer should look at before applying a match. */
export function analyzeWarnings(epub, fnHint, cand, bestCover) {
  const out = []
  const push = (field, level, code, message) => out.push({ field, level, code, message })
  if (epub.encryption === 'drm') out.push(DRM_WARNING)
  if (!cand) {
    push('source', 'error', 'no_match', 'No match found in the sources that are on.')
    return out
  }
  if (cand.source !== 'goodreads') push('source', 'info', 'fallback_source', `Matched on ${cand.source_label}, not Goodreads.`)
  if (!cand.description) push('description', 'warn', 'missing_description', 'No description found.')
  if (!cand.genres?.length) push('genres', 'warn', 'missing_genres', 'No genres found.')
  if (!cand.published) push('published', 'warn', 'missing_published', 'No publication date found.')
  if (!cand.identifiers?.goodreads) push('identifiers', 'warn', 'missing_goodreads', 'No Goodreads ID.')
  if (!cand.identifiers?.amazon) push('identifiers', 'info', 'missing_amazon', 'No Kindle ASIN.')
  if (cand.raw_series_position?.includes('-')) {
    push('series_index', 'warn', 'series_range', `Goodreads gives the series position as "${cand.raw_series_position}"; using ${formatSeriesIndex(cand.series_index)}.`)
  }
  if (cand.series_index != null && Math.abs(cand.series_index - Math.trunc(cand.series_index)) > 1e-6) {
    push('series_index', 'warn', 'series_fractional', `Number in series is ${cand.series_index}: possibly a novella or companion book.`)
  }
  if (cand.series_note) push('series_index', 'warn', 'series_order', cand.series_note)
  if (fnHint.series_index != null && cand.series_index != null && Math.abs(fnHint.series_index - cand.series_index) > 0.01) {
    push('series_index', 'warn', 'series_filename_diff', `The file name says #${fnHint.series_index}; the match says #${formatSeriesIndex(cand.series_index)}.`)
  }
  const y1 = parseInt((cand.first_published || '').slice(0, 4), 10)
  const y2 = parseInt((cand.edition_published || '').slice(0, 4), 10)
  if (y1 && y2 && Math.abs(y1 - y2) >= 2) push('published', 'info', 'date_diff', `First published ${cand.first_published}; this edition ${cand.edition_published}.`)
  const q = pickBestQueryFields(epub, fnHint)
  const tSim = Math.max(0, ...q.all_titles.map((t) => titleSimilarity(t, cand.title, cand.series || '')))
  const aSim = authorSimilarity(q.all_authors, cand.authors)
  if (q.all_titles.length && tSim < 0.7) push('title', 'warn', 'title_diff', `The title differs from the book's (${Math.round(tSim * 100)}% alike).`)
  if (q.all_authors.length && aSim < 0.75) push('authors', 'warn', 'author_diff', `The author differs from the book's (${Math.round(aSim * 100)}% alike).`)
  if (bestCover) {
    if (bestCover.width && bestCover.height && Math.max(bestCover.width, bestCover.height) < 600) push('cover', 'warn', 'low_res_cover', `The cover is small (${bestCover.width} × ${bestCover.height}).`)
    if (bestCover.similarity != null && bestCover.similarity < 0.55) push('cover', 'info', 'cover_differs', `The cover looks different from the book's (${Math.round(bestCover.similarity * 100)}% alike).`)
  } else push('cover', 'warn', 'missing_cover', 'No cover found.')
  if (epub.language && cand.language && normalizeLanguage(epub.language) !== normalizeLanguage(cand.language)) {
    push('language', 'warn', 'language_diff', `The match is in ${cand.language}; the book says ${epub.language}.`)
  }
  return out
}
