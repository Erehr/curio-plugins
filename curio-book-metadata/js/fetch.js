// Finding a book's metadata: every source that is on, asked at once, the best match as primary and the others to switch to.
import { run } from './net.js'
import { ENGLISH_ISBN, analyzeWarnings, normalizeLanguage, pickBestQueryFields, titleSimilarity } from './matching.js'
import { searchGoodreads } from './goodreads.js'
import { searchAppleBooks, searchGoogleBooks, searchOpenLibrary } from './sources.js'
import { resolveCovers } from './covers.js'

const ORDER = ['goodreads', 'apple_books', 'openlibrary', 'google_books']

const LABELS = { goodreads: 'Goodreads', openlibrary: 'Open Library', apple_books: 'Apple Books', google_books: 'Google Books' }

/** A source's candidates, or none when it failed; the failure goes into `problems` so it isn't taken for "no match". */
const quietly = (source, p, problems) =>
  p.catch((e) => {
    if (run.stopped) throw e
    problems.push(`${LABELS[source]} couldn't be searched: ${e?.message || e}`)
    return []
  })

const SEARCH = { goodreads: searchGoodreads, openlibrary: searchOpenLibrary, apple_books: searchAppleBooks, google_books: searchGoogleBooks }
const LIMIT = { goodreads: 4, openlibrary: 3, apple_books: 3, google_books: 3 }

/** The sources a search of every source asks: those that are on, and Google Books when it has a key. */
export const allSources = (settings) => ORDER.filter((s) => settings.sources[s] || (s === 'google_books' && !!settings.google_api_key?.trim()))

/**
 * Candidates by source, the primary match, verified covers and warnings for one inspected book.
 * `sources` limits the sources asked; `text` searches for what the user typed instead of the book's own title, author and identifiers (a Goodreads address or id included).
 */
export async function fetchBook(book, settings, { sources, text } = {}) {
  const { epub, fnHint } = book
  const query = pickBestQueryFields(epub, fnHint)
  const asked = sources || ORDER.filter((s) => settings.sources[s])
  const typed = text?.trim() || null
  const problems = []
  const lists = await Promise.all(asked.map((s) => quietly(s, SEARCH[s](query, settings, typed, LIMIT[s]), problems)))
  const bySource = Object.fromEntries(asked.map((s, i) => [s, lists[i]]).filter(([, l]) => l.length))
  const primarySource = ORDER.find((s) => bySource[s]?.length) || null
  const primary = primarySource ? structuredClone(bySource[primarySource][0]) : null
  if (primary) {
    const lang = normalizeLanguage(primary.language || epub.language)
    const sameLang = (c) => !c.language || !lang || normalizeLanguage(c.language) === lang
    const others = ORDER.flatMap((s) => bySource[s] || []).filter(sameLang)
    // what was typed may be another book than the file says
    const own = typed ? {} : epub.identifiers
    if (!primary.identifiers.isbn) {
      // an English book shouldn't take, say, a German edition's ISBN (978-3)
      const isbn = own.isbn || others.map((c) => c.identifiers?.isbn).find((i) => i && (lang !== 'en' || ENGLISH_ISBN.test(i)))
      if (isbn) primary.identifiers.isbn = isbn
    }
    primary.identifiers.amazon ||= own.amazon || ''
    if (!primary.publisher) primary.publisher = others.find((c) => c.publisher)?.publisher || ''
    if (!primary.description) primary.description = others.find((c) => c.description)?.description || ''
  }
  const pool = primary
    ? [primary, ...ORDER.flatMap((s) => (bySource[s] || []).filter((c) => titleSimilarity(primary.title, c.title, primary.series || query.series) >= 0.85).slice(0, 2))]
    : []
  const covers = await resolveCovers(pool, epub.cover_dhash, settings.sources.kindle_covers, 5)
  const failed = problems.map((message) => ({ field: 'source', level: primary ? 'info' : 'error', code: 'source_failed', message }))
  return { query, bySource, primarySource, primary, covers, problems, warnings: [...failed, ...analyzeWarnings(epub, fnHint, primary, covers[0])] }
}
