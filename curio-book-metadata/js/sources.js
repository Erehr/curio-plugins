// The backup sources: Open Library, Apple Books and Google Books, all JSON.
import { getJson } from './net.js'
import { ENGLISH_ISBN, checkIsbn, cleanDescription, filterGenres, normalizeLanguage, scoreCandidate, stripSubtitle, stripTitleNoise } from './matching.js'
import { normalizeAuthor, splitAuthors } from './naming.js'

const str = (v) => (typeof v === 'string' ? v : '')

function isoDate(raw) {
  const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/.exec(String(raw ?? '').trim())
  return m ? `${m[1]}-${m[2] || '01'}-${m[3] || '01'}` : ''
}

/** Candidates sorted by score, best first; a manual search keeps every result. */
function ranked(list, query, settings, manual, maxResults) {
  const strict = settings.strictness === 'strict'
  const out = []
  for (const rec of list) {
    if (manual) {
      rec.match_score = 800
      rec.match_reasons = ['manual']
    } else {
      const s = scoreCandidate(query, rec, strict)
      if (!s) continue
      rec.match_score = s.score
      rec.match_reasons = s.reasons
    }
    out.push(rec)
  }
  return out.sort((a, b) => b.match_score - a.match_score).slice(0, maxResults)
}

const titleQuery = (query) => stripSubtitle(stripTitleNoise(query.title, query.series))

export async function searchOpenLibrary(query, settings, manual, maxResults) {
  const params = new URLSearchParams({ limit: '6', fields: 'key,title,author_name,first_publish_year,isbn,publisher,language,subject,cover_i' })
  if (manual?.trim()) params.set('q', manual.trim())
  else {
    const title = titleQuery(query)
    if (!title) return []
    params.set('title', title)
    if (query.authors[0]?.trim()) params.set('author', query.authors[0])
  }
  const data = await getJson(`https://openlibrary.org/search.json?${params}`)
  const docs = Array.isArray(data?.docs) ? data.docs : []
  const list = []
  for (const doc of docs) {
    const title = str(doc.title).trim()
    if (!title) continue
    // the work's publishers, languages and ISBNs are those of all its editions, in no order
    const languages = (doc.language || []).map(normalizeLanguage)
    const language = languages.includes(query.language) ? query.language : languages.length === 1 ? languages[0] : ''
    const isbns = (doc.isbn || []).map(checkIsbn).filter((x) => x && (language !== 'en' || ENGLISH_ISBN.test(x)))
    const year = Number(doc.first_publish_year)
    const pub = year >= 1000 && year <= 2100 ? `${year}-01-01` : ''
    const cover = Number.isInteger(doc.cover_i) ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg` : ''
    const key = /^\/works\/OL\d+W$/.test(str(doc.key)) ? doc.key : ''
    list.push({
      source: 'openlibrary',
      source_label: 'Open Library',
      url: key ? `https://openlibrary.org${key}` : '',
      work_id: key,
      title,
      authors: (doc.author_name || []).map(normalizeAuthor).filter(Boolean),
      series: '',
      series_index: null,
      published: pub,
      first_published: pub,
      edition_published: '',
      publisher: doc.publisher?.length === 1 ? str(doc.publisher[0]).trim() : '',
      language,
      description: '',
      genres: filterGenres(doc.subject || [], settings.strip_noise_genres, settings.max_genres),
      identifiers: { goodreads: '', amazon: '', isbn: isbns.find((x) => x.length === 13) || isbns[0] || '' },
      cover_url: cover,
      cover_candidates: cover ? [{ source: 'openlibrary', label: 'Open Library', url: cover }] : [],
    })
  }
  const results = ranked(list, query, settings, manual, maxResults)
  const top = results[0]
  if (top?.work_id) {
    const work = await getJson(`https://openlibrary.org${top.work_id}.json`).catch(() => null)
    const d = work?.description
    const text = typeof d === 'string' ? d : str(d?.value)
    if (text) top.description = cleanDescription(text, settings.strip_boilerplate)
  }
  return results
}

export async function searchAppleBooks(query, settings, manual, maxResults) {
  const term = manual?.trim() || `${titleQuery(query)} ${query.authors[0] || ''}`.trim()
  if (!term) return []
  const data = await getJson(`https://itunes.apple.com/search?media=ebook&country=us&limit=8&term=${encodeURIComponent(term)}`)
  const list = []
  for (const item of Array.isArray(data?.results) ? data.results : []) {
    const raw = str(item.trackName).trim()
    if (!raw) continue
    const art = str(item.artworkUrl100 || item.artworkUrl60)
    const hi = art ? art.replace(/\/\d+x\d+bb\.(jpg|png)$/, '/1600x2560bb.jpg') : ''
    const pub = isoDate(item.releaseDate)
    list.push({
      source: 'apple_books',
      source_label: 'Apple Books',
      url: str(item.trackViewUrl),
      title: stripTitleNoise(raw, query.series) || raw,
      authors: splitAuthors(str(item.artistName), /[&,]/).map(normalizeAuthor).filter(Boolean),
      series: '',
      series_index: null,
      published: pub,
      first_published: '',
      edition_published: pub,
      publisher: '',
      language: '',
      description: cleanDescription(str(item.description), settings.strip_boilerplate),
      genres: filterGenres(item.genres || [], settings.strip_noise_genres, settings.max_genres),
      identifiers: { goodreads: '', amazon: '', isbn: '' },
      cover_url: hi,
      cover_candidates: hi ? [{ source: 'apple_books', label: 'Apple Books', url: hi }] : [],
    })
  }
  return ranked(list, query, settings, manual, maxResults)
}

export async function searchGoogleBooks(query, settings, manual, maxResults) {
  let q = manual?.trim()
  if (!q) {
    const title = titleQuery(query)
    if (!title) return []
    q = query.authors[0]?.trim() ? `intitle:${title} inauthor:${query.authors[0]}` : `intitle:${title}`
  }
  const params = new URLSearchParams({ maxResults: '5', printType: 'books', q })
  if (settings.google_api_key?.trim()) params.set('key', settings.google_api_key.trim())
  const data = await getJson(`https://www.googleapis.com/books/v1/volumes?${params}`)
  const list = []
  for (const item of Array.isArray(data?.items) ? data.items : []) {
    const vi = item?.volumeInfo
    const title = str(vi?.title).trim()
    if (!title) continue
    const ids = vi.industryIdentifiers || []
    const isbnOf = (type) => ids.filter((x) => x?.type === type).map((x) => checkIsbn(x.identifier)).find(Boolean)
    const links = vi.imageLinks || {}
    const raw = ['extraLarge', 'large', 'medium', 'thumbnail'].map((k) => str(links[k])).find(Boolean) || ''
    const cover = raw.replace(/^http:\/\//, 'https://').replace('&edge=curl', '')
    const pub = isoDate(vi.publishedDate)
    list.push({
      source: 'google_books',
      source_label: 'Google Books',
      url: str(vi.infoLink),
      title,
      authors: (vi.authors || []).map(normalizeAuthor).filter(Boolean),
      series: '',
      series_index: null,
      published: pub,
      first_published: '',
      edition_published: pub,
      publisher: str(vi.publisher).trim(),
      language: normalizeLanguage(str(vi.language)),
      description: cleanDescription(str(vi.description), settings.strip_boilerplate),
      genres: filterGenres(vi.categories || [], settings.strip_noise_genres, settings.max_genres),
      identifiers: { goodreads: '', amazon: '', isbn: isbnOf('ISBN_13') || isbnOf('ISBN_10') || '' },
      cover_url: cover,
      cover_candidates: cover ? [{ source: 'google_books', label: 'Google Books', url: cover }] : [],
    })
  }
  return ranked(list, query, settings, manual, maxResults)
}
