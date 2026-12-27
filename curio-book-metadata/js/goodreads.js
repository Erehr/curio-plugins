// Goodreads: search by its autocomplete, a book's details from its page's Next.js data, the Kindle edition from the work's editions and the main order from the series page.
import { getText, nap, noAnswer } from './net.js'
import { authorSimilarity, checkAsin, checkIsbn, cleanDescription, decodeEntities, filterGenres, fold, normalizeLanguage, scoreCandidate, stripSubtitle, stripTitleNoise, titleSimilarity, words } from './matching.js'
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
  let r
  for (let attempt = 0; attempt < 2; attempt++) {
    r = await getText(url)
    if (r?.status === 200 && Array.isArray(r.json)) return r.json.filter((x) => x && x.bookId != null)
    if (r && ![429, 500, 502, 503].includes(r.status)) break
    await nap(r ? 800 * (attempt + 1) : 400)
  }
  throw noAnswer(r)
}

/** A series page's books, asked once even when several books of the series are fetched at the same time. */
function seriesPage(seriesUrl) {
  if (!seriesUrl) return null
  const url = seriesUrl.startsWith('http') ? seriesUrl : `${BASE}${seriesUrl}`
  if (!url.startsWith(`${BASE}/`)) return null
  if (!seriesCache.has(url)) seriesCache.set(url, readSeriesPage(url).catch(() => null).then((page) => page || (seriesCache.delete(url), null)))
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

function kindleAsinFromLinks(links, strictKindle = false) {
  if (!links || typeof links !== 'object') return null
  const list = [links.primaryAffiliateLink, ...(Array.isArray(links.secondaryAffiliateLinks) ? links.secondaryAffiliateLinks : [])].filter(Boolean)
  const extract = (u) => checkAsin((/(?:\/gp\/product\/|\/dp\/|\/asin\/)(B[0-9A-Z]{9})\b/i.exec(str(u)) || [])[1])
  for (const l of list) {
    if (l.__typename === 'KindleLink' || l.ref === 'x_gr_bb_kindle') {
      const a = extract(l.url)
      if (a) return a
    }
  }
  if (strictKindle) return null
  for (const l of list) {
    if (/audible/i.test(str(l.name)) || /audible/i.test(str(l.ref))) continue
    const a = extract(l.url)
    if (a) return a
  }
  return null
}

/** One Goodreads book as a candidate, or null. */
export async function bookDetails(bookId, settings, followed = false) {
  const bid = String(bookId).replace(/\D/g, '')
  if (!bid) return null
  const key = `${bid}:${JSON.stringify(settings)}`
  if (bookCache.has(key)) return structuredClone(bookCache.get(key))
  // the plain /book/show/<id> address can meet a firewall challenge; .xml answers the same Next.js page
  const url = `${BASE}/book/show/${bid}.xml`
  let apollo = null
  let r
  for (let attempt = 0; attempt < 3 && !apollo; attempt++) {
    r = await getText(url)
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
  if (!apollo) throw noAnswer(r)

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
  let publisher = decodeEntities(str(details.publisher).trim())
  let isKindle = /kindle/i.test(format)
  const isAudio = /audio/i.test(format) || /audible/i.test(publisher)
  const linkKindleAsin = settings.prefer_kindle ? kindleAsinFromLinks(bj.links, isAudio) : null
  // Audible-first books often make the audiobook Goodreads' canonical edition; follow its Kindle link to the actual Kindle edition.
  if (isAudio && linkKindleAsin && !followed) {
    const hits = await autocomplete(linkKindleAsin).catch(() => [])
    const match = hits.find((h) => {
      const id = String(h.bookId ?? '').replace(/\D/g, '')
      return id && id !== bid && (!workId || !h.workId || str(h.workId) === workId)
    })
    if (match) {
      const kindleRec = await bookDetails(match.bookId, settings, true).catch(() => null)
      if (kindleRec) {
        bookCache.set(key, kindleRec)
        return structuredClone(kindleRec)
      }
    }
  }
  let asin = isKindle ? checkAsin(details.asin) || linkKindleAsin : isAudio ? linkKindleAsin : linkKindleAsin || checkAsin(details.asin)
  if (isAudio && /audible/i.test(publisher)) publisher = ''
  let isbn = checkIsbn(details.isbn13) || checkIsbn(details.isbn)
  const language = normalizeLanguage(details.language?.name || '')
  const editionPub = isoFromMs(details.publicationTime)
  const firstPub = isoFromMs(workDetails.publicationTime)
  const published = settings.date_mode === 'edition' ? editionPub || firstPub : [firstPub, editionPub].filter(Boolean).sort()[0] || ''

  const coverUrl = fullSizeCover(bj.imageUrl)
  const coverCandidates = coverUrl ? [{ source: 'goodreads', label: 'Goodreads', url: coverUrl }] : []
  // the Kindle edition and the series page depend only on this page, so both are asked at once
  const [k, sp] = await Promise.all([
    settings.prefer_kindle && !asin && workId ? kindleEdition(workId, language) : null,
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

const JUNK_TITLE_RE = /\[\s*\{|\bby\s+[^)]+\(\s*author\s*\)|^study guide:|^\[\s*\(|gift wrapped slipcase|collection\s+vol\s*\(/i

function stripTrailingSeriesPrefix(title) {
  const m = /^(.+?)\s+(\d{1,2})\s*[:-]\s*(\S.+)$/.exec(String(title ?? '').trim())
  if (!m) return ''
  const rest = m[3].trim()
  return rest.length >= 3 && !/^a\s+.+\s+novel$/i.test(rest) ? rest : ''
}

function stripAuthorFromQuery(text, authors) {
  let out = text
  const qf = fold(text)
  for (const a of authors || []) {
    const af = fold(a)
    if (!af || !qf.includes(af)) continue
    const re = new RegExp(`(?:^|\\s)${a.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}(?:$|\\s)`, 'ig')
    out = out.replace(re, ' ').replace(/\s+/g, ' ').trim()
  }
  return out && fold(out) !== qf ? out : ''
}

function preRankHit(it, titles, authors, hint, preferKindle) {
  const candAuthor = str(it.author?.name ?? it.author).trim()
  if (candAuthor === 'NOT A BOOK') return null
  const candTitle = str(it.bookTitleBare || it.title).trim()
  if (!candTitle) return null
  let tSim = 0
  for (const t of titles) tSim = Math.max(tSim, titleSimilarity(t, candTitle, hint))
  const aSim = authors.length ? authorSimilarity(authors, candAuthor ? [candAuthor] : []) : 1
  const ratings = Number(it.ratingsCount) || 0
  const pop = Math.min(250, Math.round(Math.log10(ratings + 1) * 55))
  const junk = JUNK_TITLE_RE.test(candTitle) || JUNK_TITLE_RE.test(str(it.title)) ? -500 : 0
  const kindle = preferKindle && junk === 0 && (!!it.kcrPreviewUrl || /\bkindle\b/i.test(str(it.title))) ? 80 : 0
  return {
    id: String(it.bookId ?? '').replace(/\D/g, ''),
    workKey: str(it.workId) || String(it.bookId ?? '').replace(/\D/g, ''),
    rank: Math.trunc(tSim * 1000) + Math.trunc(aSim * 800) + pop + junk + kindle,
    good: tSim >= 0.45 && (!authors.length || aSim >= 0.45) && junk === 0,
    strong: tSim >= 0.8 && (!authors.length || aSim >= 0.6) && junk === 0,
  }
}

function preRankManual(it, rawQuery, preferKindle) {
  const candAuthor = str(it.author?.name ?? it.author).trim()
  if (candAuthor === 'NOT A BOOK') return null
  const candTitle = str(it.bookTitleBare || it.title).trim()
  if (!candTitle) return null
  const qWords = new Set(words(rawQuery))
  const cWords = new Set(words(`${candTitle} ${candAuthor}`))
  const cov = qWords.size ? [...qWords].filter((w) => cWords.has(w)).length / qWords.size : 0
  const ratings = Number(it.ratingsCount) || 0
  const pop = Math.min(250, Math.round(Math.log10(ratings + 1) * 55))
  const junk = JUNK_TITLE_RE.test(candTitle) || JUNK_TITLE_RE.test(str(it.title)) ? -500 : 0
  const kindle = preferKindle && junk === 0 && (!!it.kcrPreviewUrl || /\bkindle\b/i.test(str(it.title))) ? 80 : 0
  return {
    id: String(it.bookId ?? '').replace(/\D/g, ''),
    workKey: str(it.workId) || String(it.bookId ?? '').replace(/\D/g, ''),
    rank: Math.trunc(cov * 1000) + pop + junk + kindle,
    clean: junk === 0 && ratings >= 50 && cov >= 0.7,
  }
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
    // a short number is sooner a title ("1984", "2666"), and an ISBN is found by searching for it
    else if (/^\d{5,}$/.test(mq) && !checkIsbn(mq)) push(mq, 'manual_id')
    else {
      const byWork = new Map()
      const addManual = (list) => {
        for (const it of list) {
          const h = preRankManual(it, mq, !!settings.prefer_kindle)
          if (!h?.id) continue
          const prev = byWork.get(h.workKey)
          if (!prev || h.rank > prev.rank) byWork.set(h.workKey, h)
        }
      }
      addManual(await autocomplete(mq))
      // Goodreads autocomplete matches titles, so "Title Author" often returns only scraped listings whose title repeats the author; also search without the author name.
      const tried = new Set([fold(mq)])
      const tryExtra = async (q) => {
        const k = fold(q)
        if (!k || tried.has(k)) return
        tried.add(k)
        addManual(await autocomplete(q))
      }
      const hasClean = () => [...byWork.values()].some((h) => h.clean)
      const noAuthor = stripAuthorFromQuery(mq, query.all_authors)
      if (!hasClean() && noAuthor) await tryExtra(noAuthor)
      if (!hasClean()) {
        const parts = mq.split(/\s+/).filter(Boolean)
        if (parts.length >= 4) await tryExtra(parts.slice(0, -2).join(' '))
        if (!hasClean() && parts.length >= 3) await tryExtra(parts.slice(0, -1).join(' '))
      }
      for (const h of [...byWork.values()].sort((a, b) => b.rank - a.rank).slice(0, maxResults + 2)) push(h.id, 'manual_search')
    }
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
        const rec = await bookDetails(bid, settings).catch(() => null)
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
    const authors = query.all_authors?.length ? query.all_authors : author ? [author] : []
    const titleVariants = []
    const seenT = new Set()
    const addTitle = (t) => {
      const s = String(t ?? '').trim()
      if (s && !seenT.has(fold(s))) {
        seenT.add(fold(s))
        titleVariants.push(s)
      }
    }
    for (const raw of query.all_titles.length ? query.all_titles : [query.title]) {
      const clean = stripTitleNoise(raw, query.series)
      addTitle(clean)
      addTitle(stripSubtitle(clean))
      addTitle(stripTrailingSeriesPrefix(raw))
    }
    const byWork = new Map()
    const collect = (list) => {
      for (const it of list) {
        const h = preRankHit(it, titleVariants, authors, query.series, !!settings.prefer_kindle)
        if (!h?.id) continue
        const prev = byWork.get(h.workKey)
        if (!prev || h.rank > prev.rank) byWork.set(h.workKey, h)
      }
    }
    // Goodreads autocomplete searches titles and returns each book's author, so title-only queries find canonical editions while "Title Author" often hits scraped duplicates.
    for (const t of titleVariants.slice(0, 3)) {
      collect(await autocomplete(t))
      if ([...byWork.values()].some((h) => h.strong)) break
    }
    // Fall back to "Title Author" only when title-only did not yield an author-matching book (e.g. generic one-word titles).
    if (author && ![...byWork.values()].some((h) => h.good)) {
      const last = author.split(/\s+/).pop() || ''
      const authorForms = last && fold(last) !== fold(author) ? [author, last] : [author]
      const seenQ = new Set()
      const fallbacks = []
      for (const t of titleVariants.slice(0, 3)) {
        for (const a of authorForms) {
          const q = `${t} ${a}`
          if (!seenQ.has(fold(q))) {
            seenQ.add(fold(q))
            fallbacks.push(q)
          }
        }
      }
      for (const q of fallbacks) {
        collect(await autocomplete(q))
        if ([...byWork.values()].some((h) => h.good)) break
      }
    }
    for (const h of [...byWork.values()].sort((a, b) => b.rank - a.rank).slice(0, maxResults + 2)) push(h.id, 'search')
  }

  const limit = mq ? maxResults + 2 : Math.max(maxResults, 4)
  const bestByWork = new Map()
  let trouble = null
  for (const [bid, reason] of ids.slice(0, limit)) {
    const rec = await bookDetails(bid, settings).catch((e) => void (trouble = e))
    if (!rec) continue
    const wid = rec.work_id || bid
    if (mq) {
      const prev = bestByWork.get(wid)
      if (prev && !(settings.prefer_kindle && rec.is_kindle && !prev.is_kindle)) continue
      rec.match_score = 1000
      rec.match_reasons = [reason]
      bestByWork.set(wid, rec)
    } else {
      const s = scoreCandidate(query, rec, strict)
      if (!s) continue
      rec.match_score = s.score
      rec.match_reasons = s.reasons.length ? s.reasons : [reason]
      const prev = bestByWork.get(wid)
      if (!prev || rec.match_score > prev.match_score) bestByWork.set(wid, rec)
      if (s.score >= 1700) break
    }
    if (bestByWork.size >= maxResults) break
  }
  if (trouble && !bestByWork.size) throw trouble
  return [...bestByWork.values()].sort((a, b) => b.match_score - a.match_score)
}
