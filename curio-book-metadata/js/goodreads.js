// Goodreads: search by its autocomplete, a book's details from its page's Next.js data, the Kindle edition from the work's editions and the main order from the series page.
import { getText, nap } from './net.js'
import { checkAsin, checkIsbn, cleanDescription, decodeEntities, filterGenres, fold, normalizeLanguage, scoreCandidate, stripSubtitle, stripTitleNoise } from './matching.js'
import { normalizeAuthor } from './naming.js'

const BASE = 'https://www.goodreads.com'
const seriesCache = new Map()
const bookCache = new Map()
const str = (v) => (v == null ? '' : typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')

function isoFromMs(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return ''
  const d = new Date(ms)
  const y = d.getUTCFullYear()
  return y >= 1000 && y <= 2100 ? d.toISOString().slice(0, 10) : ''
}

function seriesPosition(raw) {
  const s = String(raw ?? '').trim()
  if (!s) return [null, '']
  const m = /^#?\s*(\d+(?:\.\d+)?)\s*(?:-\s*\d+(?:\.\d+)?)?$/.exec(s) || /(\d+(?:\.\d+)?)/.exec(s)
  return [m ? parseFloat(m[1]) : null, s]
}

/** Goodreads cover addresses without their size suffix, which is the full-size picture. */
export function fullSizeCover(url) {
  const u = String(url ?? '').trim()
  if (!u || /nophoto/i.test(u)) return ''
  return u.replace(/\._(?:SX|SY|UX|UY|CR)\d+(?:,\d+)*_\./g, '.').replace(/\._(?:SX|SY|UX|UY|CR)\d+(?:,\d+)*_(\.[a-zA-Z]+)$/, '$1')
}

async function autocomplete(query) {
  const q = query.trim()
  if (!q) return []
  const url = `${BASE}/book/auto_complete?format=json&q=${encodeURIComponent(q)}`
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await getText(url)
    if (!r) {
      await nap(400)
      continue
    }
    if (r.status === 200 && Array.isArray(r.json)) return r.json.filter((x) => x && x.bookId != null)
    if ([429, 500, 502, 503].includes(r.status)) {
      await nap(800 * (attempt + 1))
      continue
    }
    return []
  }
  return []
}

/** A series page's books, asked once even when several books of the series are fetched at the same time. */
function seriesPage(seriesUrl) {
  if (!seriesUrl) return null
  const url = seriesUrl.startsWith('http') ? seriesUrl : `${BASE}${seriesUrl}`
  if (!url.startsWith(`${BASE}/`)) return null
  if (!seriesCache.has(url)) seriesCache.set(url, readSeriesPage(url).catch(() => null))
  return seriesCache.get(url)
}

async function readSeriesPage(url) {
  const r = await getText(url)
  if (!r || r.status !== 200) return null
  const doc = new DOMParser().parseFromString(r.body, 'text/html')
  const raw = doc.querySelector('[data-react-class="ReactComponents.SeriesList"]')?.getAttribute('data-react-props')
  let props
  try {
    props = JSON.parse(raw || '')
  } catch {
    return null
  }
  const headers = Array.isArray(props.seriesHeaders) ? props.seriesHeaders : []
  const page = { byBook: new Map(), byWork: new Map(), items: [] }
  ;(Array.isArray(props.series) ? props.series : []).forEach((entry, i) => {
    const book = entry?.book || {}
    const header = str(headers[i]).trim()
    const num = /(\d+(?:\.\d+)?)/.exec(header)
    const info = {
      book_id: str(book.bookId),
      title: str(book.bookTitleBare || book.title).trim(),
      header,
      header_num: num ? parseFloat(num[1]) : null,
      is_primary: /^book\s+\d+$/i.test(header),
      is_fractional: /\d+\.\d+/.test(header),
    }
    if (info.book_id) page.byBook.set(info.book_id, info)
    if (book.workId != null) page.byWork.set(str(book.workId), info)
    page.items.push(info)
  })
  return page
}

/** The work's Kindle edition in the wanted language, else its first Kindle edition. */
async function kindleEdition(workId, wantedLang) {
  if (!workId) return null
  const r = await getText(`${BASE}/work/editions/${encodeURIComponent(workId)}?expanded=true&filter_by_format=Kindle+Edition&per_page=25`)
  if (!r || r.status !== 200) return null
  const doc = new DOMParser().parseFromString(r.body, 'text/html')
  let fallback = null
  for (const block of doc.querySelectorAll('.elementList')) {
    const rows = {}
    for (const t of block.querySelectorAll('.dataTitle')) {
      const v = t.nextElementSibling
      if (v?.classList.contains('dataValue')) rows[t.textContent.trim().replace(/:$/, '').toLowerCase()] = v.textContent.replace(/\s+/g, ' ').trim()
    }
    const asin = checkAsin((/B[0-9A-Z]{9}/.exec(rows.asin || '') || /\bB0[A-Z0-9]{8}\b/.exec(block.textContent) || [])[0])
    if (!asin) continue
    const lang = normalizeLanguage(rows['edition language'] || '')
    const isbn = checkIsbn((/97[89]\d{10}|\b\d{9}[\dX]\b/.exec(rows.isbn || '') || [])[0])
    const img = [...block.querySelectorAll('img')].map((i) => i.getAttribute('src') || '').find((s) => /^https:\/\/[^"]+goodreads\.com\/books\//.test(s))
    const found = { asin, isbn, cover_url: fullSizeCover(img) }
    if (!wantedLang || !lang || lang === wantedLang) return found
    fallback ||= found
  }
  return fallback
}

/** One Goodreads book as a candidate, or null. */
export async function bookDetails(bookId, settings) {
  const bid = String(bookId).replace(/\D/g, '')
  if (!bid) return null
  const key = `${bid}:${settings.prefer_kindle}:${settings.date_mode}:${settings.resolve_series_page}`
  if (bookCache.has(key)) return structuredClone(bookCache.get(key))
  // the plain /book/show/<id> address can meet a firewall challenge; .xml answers the same Next.js page
  const url = `${BASE}/book/show/${bid}.xml`
  let apollo = null
  for (let attempt = 0; attempt < 3 && !apollo; attempt++) {
    const r = await getText(url)
    if (!r) {
      await nap(500)
      continue
    }
    if (r.status === 404) return null
    if ([429, 500, 502, 503].includes(r.status)) {
      await nap(800 * (attempt + 1))
      continue
    }
    const m = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(r.body || '')
    try {
      const st = m && JSON.parse(m[1])?.props?.pageProps?.apolloState
      if (st && Object.keys(st).length) apollo = st
    } catch {}
    if (!apollo) await nap(450)
  }
  if (!apollo) return null

  let bj = null
  let work = null
  const series = new Map()
  const people = new Map()
  for (const [k, v] of Object.entries(apollo)) {
    if (k.startsWith('Book:') && v?.title != null) {
      if (!bj || str(v.webUrl).includes(`/${bid}`)) bj = v
    } else if (k.startsWith('Work:') && !work) work = v
    else if (k.startsWith('Series:')) series.set(k, v)
    else if (k.startsWith('Contributor:') && v?.name) people.set(k, v.name)
  }
  const title = str(bj?.title).trim()
  if (!title) return null
  const titleComplete = str(bj.titleComplete).trim()

  const authors = []
  const addAuthor = (ref) => {
    const n = normalizeAuthor(people.get(ref) || '')
    if (n && !authors.includes(n)) authors.push(n)
  }
  addAuthor(bj.primaryContributorEdge?.node?.__ref)
  for (const sec of bj.secondaryContributorEdges || []) {
    if (['author', 'pseudonym', ''].includes(str(sec.role).toLowerCase())) addAuthor(sec.node?.__ref)
  }

  let seriesName = ''
  let seriesIndex = null
  let rawPos = ''
  let seriesUrl = ''
  for (const bs of bj.bookSeries || []) {
    const s = series.get(bs.series?.__ref)
    if (s?.title) {
      seriesName = str(s.title).trim()
      seriesUrl = str(s.webUrl)
      ;[seriesIndex, rawPos] = seriesPosition(bs.userPosition)
      break
    }
  }
  if (!seriesName && titleComplete) {
    const m = /\(([^()]+),\s*#([^()]+)\)\s*$/.exec(titleComplete)
    if (m) {
      seriesName = m[1].trim()
      ;[seriesIndex, rawPos] = seriesPosition(m[2])
    }
  }

  const details = bj.details || {}
  const workDetails = work?.details || {}
  const workId = str(work?.legacyId)
  const format = str(details.format).trim()
  let isKindle = /kindle/i.test(format)
  let asin = checkAsin(details.asin)
  let isbn = checkIsbn(details.isbn13) || checkIsbn(details.isbn)
  let publisher = decodeEntities(str(details.publisher).trim())
  const language = normalizeLanguage(details.language?.name || '')
  const editionPub = isoFromMs(details.publicationTime)
  const firstPub = isoFromMs(workDetails.publicationTime)
  const published = settings.date_mode === 'edition' ? editionPub || firstPub : [firstPub, editionPub].filter(Boolean).sort()[0] || ''

  const coverUrl = fullSizeCover(bj.imageUrl)
  const coverCandidates = coverUrl ? [{ source: 'goodreads', label: 'Goodreads', url: coverUrl }] : []
  // the Kindle edition and the series page depend only on this page, so both are asked at once
  const [k, sp] = await Promise.all([
    settings.prefer_kindle && (!isKindle || !asin) && workId ? kindleEdition(workId, language) : null,
    settings.resolve_series_page && seriesUrl && seriesName ? seriesPage(seriesUrl) : null,
  ])
  if (k) {
    asin = k.asin
    isKindle = true
    isbn ||= k.isbn
    if (k.cover_url && k.cover_url !== coverUrl) coverCandidates.unshift({ source: 'goodreads_kindle', label: 'Goodreads (Kindle)', url: k.cover_url })
    if (/audible/i.test(publisher) || /audio/i.test(format)) publisher = ''
  }

  let seriesNote = ''
  let seriesEntries = []
  if (sp) {
    const e = sp.byBook.get(bid) || (workId ? sp.byWork.get(workId) : null)
    if (e) {
      if (seriesIndex == null && e.header_num != null) seriesIndex = e.header_num
      else if (e.is_primary && e.header_num != null && seriesIndex != null && Math.abs(e.header_num - seriesIndex) > 0.01) {
        seriesNote = `The series page lists this as "${e.header}" (the book's page says "${rawPos || seriesIndex}").`
        seriesIndex = e.header_num
      } else if (e.is_fractional && e.header) seriesNote = `The series page lists this as "${e.header}": a novella or side story.`
    }
    seriesEntries = sp.items.slice(0, 25).map(({ header, title: t, is_primary, book_id }) => ({ header, title: t, is_primary, book_id }))
  }

  const stats = work?.stats || {}
  const rec = {
    source: 'goodreads',
    source_label: 'Goodreads',
    url: str(bj.webUrl) || `${BASE}/book/show/${bid}`,
    work_id: workId,
    title,
    title_complete: titleComplete,
    authors,
    series: seriesName,
    series_index: seriesIndex,
    raw_series_position: rawPos,
    series_url: seriesUrl,
    series_note: seriesNote,
    series_entries: seriesEntries,
    published,
    first_published: firstPub,
    edition_published: editionPub,
    publisher,
    language,
    description: cleanDescription(str(bj.description), settings.strip_boilerplate),
    genres: filterGenres((bj.bookGenres || []).map((g) => g?.genre?.name).filter(Boolean), settings.strip_noise_genres, settings.max_genres),
    identifiers: { goodreads: bid, amazon: asin || '', isbn: isbn || '' },
    format,
    is_kindle: isKindle,
    rating: typeof stats.averageRating === 'number' ? stats.averageRating : null,
    ratings_count: typeof stats.ratingsCount === 'number' ? stats.ratingsCount : null,
    cover_url: coverUrl,
    cover_candidates: coverCandidates,
    match_score: 0,
    match_reasons: [],
  }
  bookCache.set(key, rec)
  return structuredClone(rec)
}

/** Goodreads candidates for a book's query, or for what the user typed (`manual`): a Goodreads address or id, or words. */
export async function searchGoodreads(query, settings, manual, maxResults) {
  const strict = settings.strictness === 'strict'
  const ids = []
  const seen = new Set()
  const push = (raw, reason) => {
    const d = String(raw ?? '').replace(/\D/g, '')
    if (d && !seen.has(d)) {
      seen.add(d)
      ids.push([d, reason])
    }
  }
  const mq = manual?.trim()
  if (mq) {
    const m = /goodreads\.com\/book\/show\/(\d+)/.exec(mq)
    if (m) push(m[1], 'manual_id')
    else if (/^\d{4,}$/.test(mq)) push(mq, 'manual_id')
    else for (const it of (await autocomplete(mq)).slice(0, maxResults + 2)) push(it.bookId, 'manual_search')
  } else {
    let strong = false
    if (query.identifiers.goodreads) {
      push(query.identifiers.goodreads, 'goodreads_id')
      strong = true
    }
    if (query.identifiers.amazon) {
      for (const it of (await autocomplete(query.identifiers.amazon)).slice(0, 2)) {
        push(it.bookId, 'asin')
        strong = true
      }
    }
    if (!settings.ignore_existing_isbn && query.identifiers.isbn) {
      for (const it of (await autocomplete(query.identifiers.isbn)).slice(0, 2)) push(it.bookId, 'isbn')
    }
    // an exact Goodreads id or ASIN usually settles it in one request
    if (strong) {
      const fast = []
      for (const [bid, reason] of ids.slice(0, 2)) {
        const rec = await bookDetails(bid, settings)
        const s = rec && scoreCandidate(query, rec, strict)
        if (s && s.score >= 1600) {
          rec.match_score = s.score
          rec.match_reasons = s.reasons.length ? s.reasons : [reason]
          fast.push(rec)
        }
      }
      if (fast.length) return fast.sort((a, b) => b.match_score - a.match_score)
    }
    const author = query.authors[0] || ''
    const queries = []
    const seenQ = new Set()
    for (const raw of query.all_titles.length ? query.all_titles : [query.title]) {
      const clean = stripTitleNoise(raw, query.series)
      for (const t of [clean, stripSubtitle(clean)]) {
        if (!t) continue
        for (const q of author ? [`${t} ${author}`, t] : [t]) {
          if (!seenQ.has(fold(q))) {
            seenQ.add(fold(q))
            queries.push(q)
          }
        }
      }
    }
    for (const q of queries.slice(0, 3)) {
      if (ids.length >= maxResults + 1) break
      for (const it of (await autocomplete(q)).slice(0, 4)) {
        if ((it.author?.name ?? it.author) === 'NOT A BOOK') continue
        push(it.bookId, 'search')
      }
      if (ids.length >= 3) break
    }
  }

  const limit = mq ? maxResults + 2 : Math.min(maxResults, 3)
  const scored = []
  const works = new Set()
  for (const [bid, reason] of ids.slice(0, limit)) {
    const rec = await bookDetails(bid, settings)
    if (!rec) continue
    if (mq) {
      rec.match_score = 1000
      rec.match_reasons = [reason]
      scored.push(rec)
    } else {
      const wid = rec.work_id || bid
      if (works.has(wid)) continue
      works.add(wid)
      const s = scoreCandidate(query, rec, strict)
      if (s) {
        rec.match_score = s.score
        rec.match_reasons = s.reasons.length ? s.reasons : [reason]
        scored.push(rec)
        if (s.score >= 1700) break
      }
    }
    if (scored.length >= maxResults) break
  }
  return scored.sort((a, b) => b.match_score - a.match_score)
}
