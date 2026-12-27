import { authorSort, formatSeriesIndex, formatTemplate, normalizeAuthor, splitAuthors } from './js/naming.js'
import { curio, run } from './js/net.js'
import { inspectBook } from './js/epub.js'
import { allSources, fetchBook } from './js/fetch.js'
import { applyBook, polishTouchesFile as touchesFile } from './js/apply.js'
import { fitCover } from './js/covers.js'
import { DRM_WARNING, titleSimilarity } from './js/matching.js'

const DEFAULT_SETTINGS = {
  sources: { goodreads: true, kindle_covers: true, openlibrary: true, apple_books: true, google_books: false },
  polish: {
    enabled: false,
    embed_metadata: true,
    embed_cover: true,
    normalize_html: true,
    preserve_layout: true,
    strip_fonts: true,
    remove_jacket: true,
    remove_unused_css: true,
    compress_images: true,
    upgrade_epub3: true,
  },
  google_api_key: '',
  prefer_kindle: true,
  date_mode: 'earliest',
  resolve_series_page: true,
  strip_noise_genres: true,
  strip_boilerplate: true,
  ignore_existing_isbn: true,
  max_genres: 8,
  strictness: 'strict',
  concurrency: 3,
  cover_max_width: 1600,
  cover_max_height: 2560,
  cover_upscale: true,
  cover_keep_aspect: true,
  rename_enabled: false,
  rename_template: '{author_sort} - {series:|[|}{series_index:0>2s| |] - }{title}',
}

const state = {
  settings: structuredClone(DEFAULT_SETTINGS),
  books: [],
  activeId: null,
  filter: 'all',
  busy: null,
  searchBusy: false,
  // the open book's search box, kept while the detail view is drawn again; the source stays from book to book
  searchQuery: null,
  searchSource: 'goodreads',
  searchedFor: '',
  showSeriesDrawer: false,
  showOrigDesc: false,
}

const $ = (id) => document.getElementById(id)
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const notify = (text, kind = 'info') => curio.ui.notify({ text, kind }).catch(() => {})

// ------------------------------------------------------------------ Running work over many books

/** Runs `task` over `items`, `width` at a time, until done or stopped. */
async function pool(items, width, task) {
  let next = 0
  const lane = async () => {
    while (next < items.length && !run.stopped) await task(items[next++])
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(width, items.length)) }, lane))
}

function revokeCovers(b) {
  for (const c of b.covers || []) if (c.preview?.startsWith('blob:')) URL.revokeObjectURL(c.preview)
  b.covers = []
}

function forget(b) {
  revokeCovers(b)
  if (b.epub?.cover_preview?.startsWith('blob:')) URL.revokeObjectURL(b.epub.cover_preview)
}

// ------------------------------------------------------------------ Settings persistence

let saveTimer = 0
function saveSettings() {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    curio.plugin.settings.set({ values: { config: state.settings } }).catch(() => {})
  }, 180)
}

async function loadSettings() {
  try {
    const saved = await curio.plugin.settings.get()
    if (saved?.config && typeof saved.config === 'object') {
      state.settings = {
        ...DEFAULT_SETTINGS,
        ...saved.config,
        sources: { ...DEFAULT_SETTINGS.sources, ...(saved.config.sources || {}) },
        polish: { ...DEFAULT_SETTINGS.polish, ...(saved.config.polish || {}) },
      }
    }
  } catch {}
  syncSidebarFromSettings()
}

function syncSidebarFromSettings() {
  const s = state.settings
  $('src-goodreads').checked = !!s.sources.goodreads
  $('src-kindle-covers').checked = !!s.sources.kindle_covers
  $('src-apple-books').checked = !!s.sources.apple_books
  $('src-openlibrary').checked = !!s.sources.openlibrary
  $('src-google-books').checked = !!s.sources.google_books
  $('opt-google-key').value = s.google_api_key || ''
  $('opt-prefer-kindle').checked = !!s.prefer_kindle
  $('opt-resolve-series').checked = !!s.resolve_series_page
  $('opt-date-mode').value = s.date_mode || 'earliest'
  $('opt-strip-noise').checked = !!s.strip_noise_genres
  $('opt-max-genres').value = s.max_genres || 8
  $('opt-cover-w').value = s.cover_max_width || 1600
  $('opt-cover-h').value = s.cover_max_height || 2560
  $('opt-cover-upscale').checked = !!s.cover_upscale
  $('opt-cover-aspect').checked = !!s.cover_keep_aspect
  $('opt-strictness').value = s.strictness || 'strict'
  $('opt-strip-boilerplate').checked = !!s.strip_boilerplate
  $('opt-ignore-isbn').checked = !!s.ignore_existing_isbn
  $('opt-concurrency').value = String(s.concurrency || 3)
  $('opt-rename-enabled').checked = !!s.rename_enabled
  $('opt-rename-template').value = s.rename_template || DEFAULT_SETTINGS.rename_template
  $('rename-template-wrap').hidden = !s.rename_enabled
  const p = s.polish || DEFAULT_SETTINGS.polish
  $('opt-polish-enabled').checked = !!p.enabled
  $('opt-polish-embed-meta').checked = !!p.embed_metadata
  $('opt-polish-embed-cover').checked = !!p.embed_cover
  $('opt-polish-normalize').checked = !!p.normalize_html
  $('opt-polish-layout').checked = !!p.preserve_layout
  $('opt-polish-fonts').checked = !!p.strip_fonts
  $('opt-polish-jacket').checked = !!p.remove_jacket
  $('opt-polish-css').checked = !!p.remove_unused_css
  $('opt-polish-images').checked = !!p.compress_images
  $('opt-polish-epub3').checked = !!p.upgrade_epub3
  updateSidebarSummaries()
}

function polishTouchesFile() {
  return touchesFile(state.settings.polish || DEFAULT_SETTINGS.polish)
}

function updateSidebarSummaries() {
  const s = state.settings
  for (const [key, elId] of [
    ['goodreads', 'src-goodreads'],
    ['kindle_covers', 'src-kindle-covers'],
    ['apple_books', 'src-apple-books'],
    ['openlibrary', 'src-openlibrary'],
    ['google_books', 'src-google-books'],
    ['polish', 'opt-polish-enabled'],
  ]) {
    const card = document.querySelector(`.method[data-method="${key}"]`)
    if (card) card.classList.toggle('on', !!$(elId).checked)
  }
  const p = s.polish || DEFAULT_SETTINGS.polish
  $('polish-norm-sub').classList.toggle('disabled', !p.normalize_html)
  if (!p.enabled) {
    $('sum-polish').textContent = 'Off'
  } else {
    const tags = []
    if (p.embed_metadata || p.embed_cover) tags.push('Embed')
    if (p.normalize_html) tags.push('Clean')
    if (p.upgrade_epub3) tags.push('EPUB 3')
    if (!tags.length) tags.push('On')
    $('sum-polish').textContent = tags.slice(0, 2).join(' · ')
  }
  $('sum-covers').textContent = `${s.cover_max_width}×${s.cover_max_height}`
  $('sum-google').textContent = s.google_api_key ? 'Key set' : 'No key'
  $('sum-matching').textContent = s.rename_enabled ? `${s.strictness === 'strict' ? 'Strict' : 'Balanced'} · Rename` : (s.strictness === 'strict' ? 'Strict' : 'Balanced')
  const sample = currentBook()?.draft || {
    title: 'We Are Legion (We Are Bob)',
    authors: ['Dennis E. Taylor'],
    series: 'Bobiverse',
    series_index: 1,
  }
  $('rename-side-preview').textContent = s.rename_enabled ? `Preview: ${formatTemplate(s.rename_template, sample)}.epub` : ''
}

function bindSidebarEvents() {
  document.querySelectorAll('[data-toggle-open]').forEach((head) => {
    head.addEventListener('click', (e) => {
      if (e.target.closest('[data-stop]')) return
      const card = head.closest('.method')
      card.classList.toggle('open')
    })
  })

  const bindCheck = (id, apply) => {
    $(id).addEventListener('change', (e) => {
      apply(e.target.checked)
      updateSidebarSummaries()
      saveSettings()
      renderDetail()
    })
  }
  const bindVal = (id, apply) => {
    $(id).addEventListener('input', (e) => {
      apply(e.target.value)
      updateSidebarSummaries()
      saveSettings()
      renderDetail()
    })
  }

  bindCheck('src-goodreads', (v) => (state.settings.sources.goodreads = v))
  bindCheck('src-kindle-covers', (v) => (state.settings.sources.kindle_covers = v))
  bindCheck('src-apple-books', (v) => (state.settings.sources.apple_books = v))
  bindCheck('src-openlibrary', (v) => (state.settings.sources.openlibrary = v))
  bindCheck('src-google-books', (v) => (state.settings.sources.google_books = v))
  bindVal('opt-google-key', (v) => {
    state.settings.google_api_key = v.trim()
    if (v.trim() && !state.settings.sources.google_books) {
      state.settings.sources.google_books = true
      $('src-google-books').checked = true
    }
  })
  bindCheck('opt-prefer-kindle', (v) => (state.settings.prefer_kindle = v))
  bindCheck('opt-resolve-series', (v) => (state.settings.resolve_series_page = v))
  bindVal('opt-date-mode', (v) => (state.settings.date_mode = v))
  bindCheck('opt-strip-noise', (v) => (state.settings.strip_noise_genres = v))
  bindVal('opt-max-genres', (v) => (state.settings.max_genres = Math.max(1, Math.min(20, parseInt(v, 10) || 8))))
  bindVal('opt-cover-w', (v) => (state.settings.cover_max_width = Math.max(400, Math.min(4000, parseInt(v, 10) || 1600))))
  bindVal('opt-cover-h', (v) => (state.settings.cover_max_height = Math.max(400, Math.min(4000, parseInt(v, 10) || 2560))))
  bindCheck('opt-cover-upscale', (v) => (state.settings.cover_upscale = v))
  bindCheck('opt-cover-aspect', (v) => (state.settings.cover_keep_aspect = v))
  bindVal('opt-strictness', (v) => (state.settings.strictness = v))
  bindCheck('opt-strip-boilerplate', (v) => (state.settings.strip_boilerplate = v))
  bindCheck('opt-ignore-isbn', (v) => (state.settings.ignore_existing_isbn = v))
  bindVal('opt-concurrency', (v) => (state.settings.concurrency = parseInt(v, 10) || 3))
  bindCheck('opt-rename-enabled', (v) => {
    state.settings.rename_enabled = v
    $('rename-template-wrap').hidden = !v
  })
  bindVal('opt-rename-template', (v) => (state.settings.rename_template = v))
  bindCheck('opt-polish-enabled', (v) => { state.settings.polish.enabled = v; updateControls() })
  bindCheck('opt-polish-embed-meta', (v) => { state.settings.polish.embed_metadata = v; updateControls() })
  bindCheck('opt-polish-embed-cover', (v) => { state.settings.polish.embed_cover = v; updateControls() })
  bindCheck('opt-polish-normalize', (v) => { state.settings.polish.normalize_html = v; updateControls() })
  bindCheck('opt-polish-layout', (v) => (state.settings.polish.preserve_layout = v))
  bindCheck('opt-polish-fonts', (v) => (state.settings.polish.strip_fonts = v))
  bindCheck('opt-polish-jacket', (v) => { state.settings.polish.remove_jacket = v; updateControls() })
  bindCheck('opt-polish-css', (v) => { state.settings.polish.remove_unused_css = v; updateControls() })
  bindCheck('opt-polish-images', (v) => { state.settings.polish.compress_images = v; updateControls() })
  bindCheck('opt-polish-epub3', (v) => { state.settings.polish.upgrade_epub3 = v; updateControls() })
}

// ------------------------------------------------------------------ Book queue & inspection

function currentBook() {
  return state.books.find((b) => b.id === state.activeId) || null
}

function draftFromCandidate(c, ep) {
  if (!c) return null
  // a search can also find that the file says it is another book, whose series and identifiers go then
  const own = ep && titleSimilarity(ep.title, c.title, ep.series) >= 0.55 ? ep : null
  return {
    title: c.title || '',
    // what the source doesn't know stays as the book has it; a field emptied in the review is taken out
    authors: c.authors?.length ? [...c.authors] : (ep?.authors || []).map(normalizeAuthor),
    // only Goodreads knows series, so without one there the book has none
    series: c.source === 'goodreads' ? c.series || '' : own?.series || '',
    series_index: (c.source === 'goodreads' ? c.series_index : own?.series_index) ?? null,
    published: c.published || ep?.published || '',
    publisher: c.publisher || ep?.publisher || '',
    language: c.language || ep?.language || '',
    description: c.description || ep?.description || '',
    genres: [...(c.genres?.length ? c.genres : own?.genres || [])],
    identifiers: {
      goodreads: c.identifiers?.goodreads || own?.identifiers?.goodreads || '',
      amazon: c.identifiers?.amazon || own?.identifiers?.amazon || '',
      isbn: c.identifiers?.isbn || own?.identifiers?.isbn || '',
    },
  }
}

function draftFromEpub(ep) {
  if (!ep) return null
  return {
    title: ep.title || '',
    authors: (ep.authors || []).map(normalizeAuthor),
    series: ep.series || '',
    series_index: ep.series_index ?? null,
    published: ep.published || '',
    publisher: ep.publisher || '',
    language: ep.language || '',
    description: ep.description || '',
    genres: [...(ep.genres || [])],
    identifiers: {
      goodreads: ep.identifiers?.goodreads || '',
      amazon: ep.identifiers?.amazon || '',
      isbn: ep.identifiers?.isbn || '',
    },
  }
}

async function addItemIds(ids) {
  const unique = [...new Set((ids || []).map(String))].filter((id) => !state.books.some((b) => b.id === id))
  if (!unique.length) return
  const fetched = await curio.item.getMany({ ids: unique }).catch(() => [])
  const list = Array.isArray(fetched) ? fetched : (fetched?.items || [])
  const epubs = list.filter((it) => String(it.ext || '').toLowerCase() === 'epub')
  if (!epubs.length) {
    if (list.length) notify('Only .epub books are supported.')
    return
  }

  const added = epubs.map((it) => ({
    id: String(it.id),
    name: it.fileName || it.name || `${it.id}.epub`,
    annotation: it.annotation || '',
    status: 'inspecting',
    include: false,
    epub: null,
    fnHint: null,
    query: null,
    primarySource: null,
    activeSource: null,
    activeCandidateIdx: 0,
    bySource: {},
    covers: [],
    selectedCoverUrl: '',
    keepCover: false,
    warnings: [],
    draft: null,
    error: null,
  }))
  state.books.push(...added)
  renderAll()
  await inspectBooks(added)
}

async function inspectBooks(books) {
  if (!books.length) return
  // added during a run, they are read after it
  while (state.busy) await new Promise((r) => idle.push(r))
  run.stopped = false
  let done = 0
  setBusy('inspect', `Reading ${books.length} EPUB${books.length === 1 ? '' : 's'}…`, 0, books.length)
  try {
    await pool(books, 3, async (b) => {
      try {
        const { epub, fnHint } = await inspectBook(b)
        b.epub = epub
        b.fnHint = fnHint
        b.status = 'pending'
        b.draft = draftFromEpub(epub)
        if (epub.encryption === 'drm') b.warnings = [DRM_WARNING]
      } catch (e) {
        b.status = 'error'
        b.error = e?.message || String(e)
      }
      setBusy('inspect', `Reading ${b.name}`, ++done, books.length)
      renderList()
      if (b.id === state.activeId) renderDetail()
    })
  } finally {
    for (const b of books) if (b.status === 'inspecting') b.status = 'error', (b.error ||= 'Stopped before it was read')
    setBusy(null)
    renderAll()
  }
}

// ------------------------------------------------------------------ Fetching metadata

function applyFetchedResult(b, r) {
  revokeCovers(b)
  b.error = null
  b.query = r.query
  b.bySource = r.bySource
  b.primarySource = r.primarySource
  b.activeSource = r.primarySource || 'original'
  b.activeCandidateIdx = 0
  b.covers = r.covers
  b.selectedCoverUrl = b.covers[0]?.url || ''
  b.keepCover = !b.selectedCoverUrl
  b.warnings = r.warnings
  if (r.primary) {
    b.draft = draftFromCandidate(r.primary, b.epub)
    b.primaryRecord = r.primary
    b.status = 'ready'
  } else {
    b.draft = draftFromEpub(b.epub)
    b.primaryRecord = null
    b.status = 'unmatched'
  }
}

async function fetchBooks(targetBooks) {
  const list = targetBooks.filter((b) => b.epub && b.status !== 'inspecting')
  if (!list.length || state.busy) return
  run.stopped = false
  for (const b of list) b.status = 'fetching'
  renderAll()
  let done = 0
  setBusy('fetch', `Fetching metadata for ${list.length} book${list.length === 1 ? '' : 's'}…`, 0, list.length)
  try {
    await pool(list, Math.max(1, Math.min(4, state.settings.concurrency || 3)), async (b) => {
      try {
        applyFetchedResult(b, await fetchBook(b, state.settings))
      } catch (e) {
        if (run.stopped) return
        b.status = 'error'
        b.error = e?.message || String(e)
      }
      setBusy('fetch', `Fetched ${b.draft?.title || b.name} (${++done}/${list.length})`, done, list.length)
      renderList()
      updateControls()
      if (b.id === state.activeId) renderDetail()
    })
  } finally {
    for (const b of list) if (b.status === 'fetching') b.status = 'pending'
    setBusy(null)
    renderAll()
  }
}

/** What the search box holds for a book until the user types: its title and first author. */
function defaultQuery(b) {
  const d = b.draft || {}
  const ep = b.epub || {}
  return [d.title || ep.title || b.fnHint?.title || '', d.authors?.[0] || ep.authors?.[0] || b.fnHint?.author || ''].filter(Boolean).join(' ')
}

/** Only Goodreads knows its ids and Kindle's: those it gave stay when another source has the same book. */
function keepFoundIds(b) {
  const p = b.primaryRecord
  if (!p || titleSimilarity(p.title, b.draft.title, p.series) < 0.85) return
  for (const k of ['goodreads', 'amazon']) b.draft.identifiers[k] ||= p.identifiers[k]
  b.draft.publisher ||= p.publisher
}

/** A search's results taken into the book as a fetch's are: its sources' tabs, its covers first, and its best match in the form. */
function mergeResult(b, r) {
  for (const [s, list] of Object.entries(r.bySource)) b.bySource[s] = list
  const fresh = new Set(r.covers.map((c) => c.url))
  for (const c of b.covers) if (fresh.has(c.url)) URL.revokeObjectURL(c.preview)
  b.covers = [...r.covers, ...b.covers.filter((c) => !fresh.has(c.url))]
  if (r.covers[0]) {
    b.selectedCoverUrl = r.covers[0].url
    b.keepCover = false
  }
  if (r.primary) {
    if (r.primarySource === 'goodreads' || !b.primaryRecord) b.primaryRecord = r.primary
    b.activeSource = r.primarySource
    b.activeCandidateIdx = 0
    b.draft = draftFromCandidate(r.primary, b.epub)
    keepFoundIds(b)
    b.status = 'ready'
    b.error = null
    b.warnings = r.warnings
  } else b.warnings = [...r.warnings.filter((w) => w.code === 'source_failed'), ...(b.warnings || []).filter((w) => w.code !== 'source_failed')]
}

/** The open book fetched again from one source or all, for the book's own title and author, or for what the user typed instead. */
async function searchBook(b, text, source) {
  if (state.searchBusy || state.busy) return
  run.stopped = false
  state.searchBusy = true
  state.searchQuery = text
  state.searchSource = source
  state.searchedFor = ''
  const typed = text.trim()
  // the row and the bar at the top show the search as they show Fetch all
  const was = b.status
  b.status = 'fetching'
  setBusy('fetch', `Searching for ${typed || b.draft?.title || b.name}…`)
  renderAll()
  try {
    const r = await fetchBook(b, state.settings, { sources: source === 'all' ? allSources(state.settings) : [source], text: typed || null })
    if (b.status === 'fetching') b.status = was
    mergeResult(b, r)
    if (!r.primary && !r.problems.length) state.searchedFor = typed || defaultQuery(b)
  } catch (e) {
    if (!run.stopped) b.warnings = [{ field: 'source', level: 'error', code: 'source_failed', message: `The search failed: ${e?.message || e}` }, ...(b.warnings || [])]
  } finally {
    if (b.status === 'fetching') b.status = was
    state.searchBusy = false
    setBusy(null)
    renderAll()
  }
}

// ------------------------------------------------------------------ Apply to EPUBs

/** What Apply does with a book: its draft is written when `ready`, only its file cleaned when `pending`. One that failed is tried again as it was. */
const stage = (b) => (b.status === 'error' ? b.failed : b.status)

/** A book applied before, or that failed, can be applied again once something about it changed. */
function reopen(b) {
  if (!b.epub || !['applied', 'error'].includes(b.status)) return
  b.status = 'ready'
  updateControls()
}

function applicableBooks() {
  const touches = polishTouchesFile()
  return state.books.filter((b) => b.draft && (stage(b) === 'ready' || (touches && stage(b) === 'pending')))
}

async function applySelected() {
  const list = applicableBooks()
  if (!list.length || state.busy) return

  const touches = polishTouchesFile()
  const onlyPending = list.every((b) => stage(b) === 'pending')
  const warnCount = list.filter((b) => b.warnings.some((w) => w.level === 'warn' || w.level === 'error')).length
  const warnNote = warnCount ? ` (${warnCount} with warnings)` : ''
  const body = !touches
    ? `Update Curio's metadata and thumbnails for ${list.length} book${list.length === 1 ? '' : 's'}${warnNote}? The EPUB files stay as they are.`
    : (onlyPending
        ? `Clean ${list.length} EPUB${list.length === 1 ? '' : 's'}? Each original file goes to the Recycle Bin.`
        : `Update Curio's metadata and rewrite ${list.length} EPUB${list.length === 1 ? '' : 's'}${warnNote}? Each original file goes to the Recycle Bin.`)
  const title = onlyPending
    ? `Clean ${list.length} book${list.length === 1 ? '' : 's'}`
    : (touches ? `Apply and polish ${list.length} book${list.length === 1 ? '' : 's'}` : `Apply to ${list.length} book${list.length === 1 ? '' : 's'}`)
  const res = await curio.ui.confirm({ title, body, okLabel: 'Apply' }).catch(() => ({ ok: false }))
  if (!res?.ok) return

  run.stopped = false
  setBusy('apply', `${touches ? 'Updating and polishing' : 'Updating'} ${list.length} book${list.length === 1 ? '' : 's'}…`, 0, list.length)
  const totals = { ok: 0, failed: 0, saved: 0, upgraded: 0, fonts: 0, jackets: 0, notes: 0 }
  const settings = structuredClone(state.settings)
  let done = 0
  try {
    for (const b of list) {
      if (run.stopped) break
      if (!state.books.includes(b)) continue
      setBusy('apply', `${touches ? 'Polishing' : 'Updating'} ${b.draft?.title || b.name} (${done + 1}/${list.length})`, done, list.length)
      const was = stage(b)
      const coverUrl = was === 'pending' || b.keepCover ? '' : b.selectedCoverUrl || ''
      const r = await applyBook(b, { draft: was === 'pending' ? null : b.draft, coverUrl }, settings)
      done++
      b.applyNotes = r.notes
      if (r.notes.length) totals.notes++
      if (r.ok) {
        totals.ok++
        b.status = 'applied'
        b.polishReport = r.report
        b.error = null
        if (r.report) {
          totals.saved += r.report.bytes_saved
          totals.upgraded += r.report.upgraded_epub3 ? 1 : 0
          totals.fonts += r.report.fonts_removed
          totals.jackets += r.report.jackets_removed
        }
      } else {
        totals.failed++
        b.status = 'error'
        b.failed = was
        b.error = r.error
      }
      setBusy('apply', `Applied ${done}/${list.length}`, done, list.length)
      renderList()
      updateControls()
      if (b.id === state.activeId) renderDetail()
    }
    const extras = []
    if (totals.upgraded) extras.push(`${totals.upgraded} upgraded to EPUB 3`)
    if (totals.fonts) extras.push(`${totals.fonts} font${totals.fonts === 1 ? '' : 's'} removed`)
    if (totals.jackets) extras.push(`${totals.jackets} jacket${totals.jackets === 1 ? '' : 's'} removed`)
    if (totals.saved >= 1024) extras.push(`${Math.round(totals.saved / 1024)} KB saved`)
    if (totals.notes) extras.push(`${totals.notes} with notes`)
    const extraText = extras.length ? ` (${extras.join(', ')})` : ''
    notify(totals.failed ? `Updated ${totals.ok} book${totals.ok === 1 ? '' : 's'}, ${totals.failed} failed${extraText}.` : `Updated ${totals.ok} book${totals.ok === 1 ? '' : 's'}${extraText}.`, totals.failed ? 'error' : 'info')
  } catch (e) {
    notify(e?.message || 'Apply failed', 'error')
  } finally {
    setBusy(null)
    renderAll()
  }
}

// ------------------------------------------------------------------ UI state & rendering

// what waits for the run at work to end
const idle = []

function setBusy(kind, text = '', done = 0, total = 0) {
  state.busy = kind
  const bar = $('working-bar')
  if (!kind) {
    bar.hidden = true
    updateControls()
    for (const go of idle.splice(0)) go()
    return
  }
  bar.hidden = false
  $('working-text').textContent = text
  const fill = $('working-fill')
  if (total > 0) {
    fill.classList.remove('indet')
    fill.style.width = `${Math.min(100, Math.round((done / total) * 100))}%`
  } else {
    fill.classList.add('indet')
    fill.style.width = '35%'
  }
  updateControls()
}

/** A cover's size, and the size it is written at when that differs. */
function coverSizeText(c) {
  const s = state.settings
  const [w, h] = fitCover(c.width, c.height, s.cover_max_width, s.cover_max_height, s.cover_upscale, s.cover_keep_aspect)
  return w === c.width && h === c.height ? `${c.width} × ${c.height}` : `${c.width} × ${c.height} → ${w} × ${h}`
}

function hasWarn(b) {
  return (b.warnings || []).some((w) => w.level === 'warn' || w.level === 'error')
}

function filteredBooks() {
  if (state.filter === 'ready') return state.books.filter((b) => b.status === 'ready')
  if (state.filter === 'warnings') return state.books.filter((b) => hasWarn(b) || b.status === 'error')
  if (state.filter === 'unmatched') return state.books.filter((b) => b.status === 'unmatched' || b.status === 'error')
  if (state.filter === 'applied') return state.books.filter((b) => b.status === 'applied')
  return state.books
}

const ICON_X_SM = '<svg class="ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6l-12 12"/><path d="M6 6l12 12"/></svg>'
const ICON_X_CHIP = '<svg class="ico" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6l-12 12"/><path d="M6 6l12 12"/></svg>'
const ICON_EXT = '<svg class="ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 6h-6a2 2 0 0 0 -2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-6"/><path d="M11 13l9 -9"/><path d="M15 4h5v5"/></svg>'

function updateControls() {
  const n = state.books.length
  const ready = state.books.filter((b) => b.status === 'ready' && b.draft).length
  const warns = state.books.filter((b) => hasWarn(b)).length
  const unmatched = state.books.filter((b) => b.status === 'unmatched' || b.status === 'error').length
  const applied = state.books.filter((b) => b.status === 'applied').length

  $('scope-count').textContent = `${n} EPUB${n === 1 ? '' : 's'}`
  // where the options come over the page, they are what there is to see until there are books
  if ($('empty-state').hidden !== n > 0) $('app').classList.toggle('side-open', !n)
  $('empty-state').hidden = n > 0
  $('split-view').hidden = n === 0
  $('results-bar').hidden = n === 0

  const fetchBtn = $('btn-fetch')
  fetchBtn.disabled = !n || (!!state.busy && state.busy !== 'fetch')
  fetchBtn.textContent = state.busy === 'fetch' ? 'Fetching…' : (ready || unmatched ? 'Re-fetch all' : 'Fetch metadata')

  $('btn-clear-foot').disabled = !n || !!state.busy
  $('btn-add-folder').disabled = !!state.busy

  const eligible = applicableBooks()
  const touches = polishTouchesFile()
  const onlyPending = eligible.length > 0 && eligible.every((b) => stage(b) === 'pending')
  const applyBtn = $('btn-apply')
  applyBtn.disabled = !eligible.length || !!state.busy
  applyBtn.textContent = eligible.length
    ? (onlyPending ? `Clean ${eligible.length} book${eligible.length === 1 ? '' : 's'}` : (touches ? `Apply & polish ${eligible.length} book${eligible.length === 1 ? '' : 's'}` : `Apply to ${eligible.length} book${eligible.length === 1 ? '' : 's'}`))
    : 'Apply metadata'

  const active = currentBook()
  const refOne = $('btn-refetch-one')
  refOne.hidden = !active
  refOne.disabled = !active || !!state.busy

  const counts = { all: n, ready, warnings: warns, unmatched, applied }
  const labels = { all: 'All', ready: 'Ready', warnings: 'Warnings', unmatched: 'No match', applied: 'Applied' }
  $('filter-seg').querySelectorAll('button').forEach((btn) => {
    const k = btn.dataset.filter
    btn.classList.toggle('active', state.filter === k)
    btn.innerHTML = counts[k] ? `<span>${labels[k]}</span><span class="count">${counts[k]}</span>` : `<span>${labels[k]}</span>`
  })

  const parts = []
  if (n) parts.push(`${n} book${n === 1 ? '' : 's'}`)
  if (ready) parts.push(`${ready} ready`)
  if (warns) parts.push(`${warns} with warnings`)
  if (applied) parts.push(`${applied} applied`)
  $('foot-summary').textContent = parts.join(' · ')
}

function statusPill(b) {
  if (b.status === 'inspecting') return '<span class="tag">Reading…</span>'
  if (b.status === 'fetching') return '<span class="tag info">Fetching…</span>'
  if (b.status === 'applied') return '<span class="tag ok">Applied</span>'
  if (b.status === 'error') return '<span class="tag err">Error</span>'
  if (b.status === 'unmatched') return '<span class="tag err">No match</span>'
  if (b.status === 'ready') {
    const wc = (b.warnings || []).filter((w) => w.level === 'warn' || w.level === 'error').length
    return wc ? `<span class="tag warn">${wc} warning${wc === 1 ? '' : 's'}</span>` : '<span class="tag ok">Ready</span>'
  }
  return '<span class="tag">Pending</span>'
}

const seriesText = (m) => (m?.series ? `${m.series}${m.series_index != null ? ` #${formatSeriesIndex(m.series_index)}` : ''}` : '')
const yearOf = (d) => (/^\d{4}/.test(d || '') ? d.slice(0, 4) : '')
const fetched = (b) => b.status === 'ready' || b.status === 'applied'

/** A value of the new metadata, marked when it differs from the book's. */
const diff = (now, was) => (now ? `<span class="${now !== was ? 'chg' : ''}">${esc(now)}</span>` : '')

function currentCell(b) {
  const ep = b.epub || {}
  const title = ep.title || b.name
  const sub = [(ep.authors || []).join(', '), seriesText(ep), yearOf(ep.published)].filter(Boolean).join(' · ')
  return `
    <div class="book-cell col-cur">
      <div class="book-row-title ellipsis" title="${esc(title)}">${esc(title)}</div>
      <div class="book-row-sub ellipsis" title="${esc(sub)}">${esc(sub || b.name)}</div>
      <div class="book-row-meta">${statusPill(b)}</div>
    </div>`
}

function newCell(b) {
  if (!fetched(b)) {
    const failed = (b.warnings || []).find((w) => w.code === 'source_failed')?.message
    const text = { inspecting: 'Reading…', fetching: 'Fetching…', unmatched: failed || 'No match', error: b.error || 'Error' }[b.status] || 'Not fetched yet'
    return `<div class="book-cell col-new"><span class="${b.status === 'error' || b.status === 'unmatched' ? 'err-text' : 'faint'} ellipsis" title="${esc(text)}">${esc(text)}</span></div>`
  }
  const ep = b.epub || {}
  const d = b.draft
  const cover = !b.keepCover && b.covers.find((c) => c.url === b.selectedCoverUrl)?.preview
  const sub = [diff(d.authors.join(', '), (ep.authors || []).join(', ')), diff(seriesText(d), seriesText(ep)), diff(yearOf(d.published), yearOf(ep.published))].filter(Boolean).join(' · ')
  return `
    <div class="book-cell col-new">
      ${cover ? `<div class="book-row-thumb small"><img src="${esc(cover)}" alt=""></div>` : ''}
      <div class="book-cell">
        <div class="book-row-title ellipsis" title="${esc(d.title)}">${diff(d.title, ep.title || '')}</div>
        <div class="book-row-sub ellipsis">${sub}</div>
        <div class="book-row-meta">${b.activeSource ? `<span class="tag">${esc(sourceDisplayName(b.activeSource))}</span>` : ''}${d.genres.length ? `<span class="faint small ellipsis">${esc(d.genres.slice(0, 3).join(', '))}</span>` : ''}</div>
      </div>
    </div>`
}

/** Opens a book's details beside the list, or closes them when it is the one open. */
function openBook(id) {
  state.activeId = state.activeId === id ? null : id
  state.searchQuery = null
  state.searchedFor = ''
  state.showSeriesDrawer = false
  state.showOrigDesc = false
  renderList()
  renderDetail()
  updateControls()
}

function renderList() {
  const listEl = $('book-list')
  const shown = filteredBooks()
  const active = currentBook()
  $('list-pane').classList.toggle('wide', !active)
  $('detail-pane').hidden = !active
  $('list-head').innerHTML = `<span></span><span>Book (${shown.length})</span><span class="col-new">Found</span><span></span>`

  if (!shown.length) {
    listEl.innerHTML = `<div class="empty"><p class="faint">No books in this filter.</p></div>`
    return
  }

  listEl.innerHTML = shown.map((b) => {
    const coverSrc = b.epub?.cover_preview || ''
    return `
      <div class="book-row ${b.id === state.activeId ? 'selected' : ''}" data-id="${esc(b.id)}">
        <div class="book-row-thumb">${coverSrc ? `<img src="${esc(coverSrc)}" alt="">` : '<span>EPUB</span>'}</div>
        ${currentCell(b)}
        ${newCell(b)}
        <div class="book-row-right">
          <button type="button" class="icon-btn row-remove" data-remove="${esc(b.id)}" title="Remove from the list" aria-label="Remove from the list">${ICON_X_SM}</button>
        </div>
      </div>`
  }).join('')

  listEl.querySelectorAll('.book-row').forEach((row) => {
    row.addEventListener('click', (e) => {
      if (!e.target.closest('[data-remove]')) openBook(row.dataset.id)
    })
  })
  listEl.querySelectorAll('[data-remove]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.remove
      const idx = state.books.findIndex((x) => x.id === id)
      if (idx < 0) return
      forget(state.books[idx])
      state.books.splice(idx, 1)
      if (state.activeId === id) state.activeId = null
      renderAll()
    })
  })
}

function sourceDisplayName(key) {
  return ({ goodreads: 'Goodreads', apple_books: 'Apple Books', openlibrary: 'Open Library', google_books: 'Google Books', original: 'Original EPUB', manual: 'Manual match' })[key] || key
}

function activeCandidateOf(b) {
  if (!b.activeSource || b.activeSource === 'original') return null
  const list = b.bySource?.[b.activeSource] || []
  return list[b.activeCandidateIdx] || list[0] || null
}

function switchSource(b, sourceKey, candIdx = 0) {
  b.activeSource = sourceKey
  b.activeCandidateIdx = candIdx
  if (sourceKey === 'original') {
    b.draft = draftFromEpub(b.epub)
  } else {
    const c = (b.bySource?.[sourceKey] || [])[candIdx]
    if (c) {
      b.draft = draftFromCandidate(c, b.epub)
      keepFoundIds(b)
    }
  }
  reopen(b)
  renderList()
  renderDetail()
}

function renderDetail() {
  const pane = $('detail-pane')
  const b = currentBook()
  if (!b) {
    pane.hidden = true
    return
  }
  pane.hidden = false
  const ep = b.epub || {}
  const d = b.draft || draftFromEpub(ep) || { title: '', authors: [], series: '', series_index: null, published: '', publisher: '', language: 'en', description: '', genres: [], identifiers: {} }
  const cand = activeCandidateOf(b)
  const fieldWarns = (f) => (b.warnings || []).filter((w) => w.field === f)
  const warnBadge = (f) => {
    const ws = fieldWarns(f)
    if (!ws.length) return ''
    return `<svg class="warn-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><title>${esc(ws.map((w) => w.message).join(' '))}</title><path d="M12 9v4"/><path d="M12 17h.01"/><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/></svg>`
  }
  const diffDot = (changed) => (changed ? '<span class="diff-dot" title="Changed from EPUB"></span>' : '')

  const availableSources = ['goodreads', 'apple_books', 'openlibrary', 'google_books'].filter((k) => (b.bySource?.[k] || []).length > 0)
  const curList = (b.activeSource && b.bySource?.[b.activeSource]) || []
  const selCover = !b.keepCover ? b.covers.find((c) => c.url === b.selectedCoverUrl) : null
  const renameOut = state.settings.rename_enabled ? formatTemplate(state.settings.rename_template, d) : ''
  const defaultSearchQ = defaultQuery(b)

  const warnBoxClass = (b.warnings || []).some((w) => w.level === 'error')
    ? 'err'
    : (b.warnings || []).every((w) => w.level === 'info')
      ? 'info'
      : 'warn'

  const grId = d.identifiers?.goodreads || ''
  const asinId = d.identifiers?.amazon || ''
  const isbnId = d.identifiers?.isbn || ''

  pane.innerHTML = `
    <div class="detail-head">
      <button type="button" class="icon-btn detail-close" id="btn-close-detail" title="Close (Esc)" aria-label="Close">${ICON_X_SM}</button>
      <div class="seg" role="group" aria-label="Metadata source">
        ${availableSources.map((sk) => `<button type="button" class="seg-btn ${b.activeSource === sk ? 'active' : ''}" data-pick-source="${sk}"><span>${esc(sourceDisplayName(sk))}</span><span class="count">${b.bySource[sk].length}</span></button>`).join('')}
        <button type="button" class="seg-btn ${b.activeSource === 'original' ? 'active' : ''}" data-pick-source="original"><span>Original EPUB</span></button>
      </div>
      ${curList.length > 1 ? `<select id="sel-candidate" class="select cand-select">${curList.map((c, i) => `<option value="${i}" ${i === b.activeCandidateIdx ? 'selected' : ''}>${esc(c.title)} — ${esc((c.authors || []).join(', '))}${c.published ? ` (${c.published.slice(0, 4)})` : ''}</option>`).join('')}</select>` : ''}
    </div>
    <div class="detail-scroll">
      ${b.error ? `<div class="message err"><div class="warn-line error"><span>${esc(b.error)}</span></div></div>` : ''}
      ${b.applyNotes?.length ? `<div class="message info">${b.applyNotes.map((n) => `<div class="warn-line info"><span>${esc(n)}</span></div>`).join('')}</div>` : ''}

      <div class="manual-search">
        <div class="input-group">
          <input type="text" id="manual-q" value="${esc(state.searchQuery ?? defaultSearchQ)}" placeholder="Search by title, author, Goodreads ID, or ASIN…">
          <select id="manual-src" class="select manual-src">
            ${[['goodreads', 'Goodreads'], ['all', 'All sources'], ['apple_books', 'Apple Books'], ['openlibrary', 'Open Library'], ['google_books', 'Google Books']].map(([v, l]) => `<option value="${v}" ${state.searchSource === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select>
        </div>
        <button type="button" class="btn" id="btn-manual-search" ${state.searchBusy ? 'disabled' : ''}>${state.searchBusy ? 'Searching…' : 'Search'}</button>
      </div>

      ${!state.searchBusy && state.searchedFor ? `<p class="faint search-none">Nothing found for “${esc(state.searchedFor)}”.</p>` : ''}

      ${(b.warnings || []).length ? `
        <div class="message ${warnBoxClass}">
          ${b.warnings.map((w) => `
            <div class="warn-line ${esc(w.level)}">
              <svg class="warn-dot" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 8v4"/><path d="M12 16h.01"/></svg>
              <span>${esc(w.message)}</span>
            </div>`).join('')}
        </div>` : ''}

      <div class="cover-compare">
        <div class="cover-slot">
          <div class="cover-frame">${ep.cover_preview ? `<img src="${esc(ep.cover_preview)}" alt="Original cover">` : 'No cover'}</div>
          <div class="cover-meta">Current<br>${ep.cover_width ? `${ep.cover_width} × ${ep.cover_height}` : 'None'}</div>
        </div>
        <div class="cover-arrow">→</div>
        <div class="cover-slot">
          <div class="cover-frame new-cover">
            ${b.keepCover ? (ep.cover_preview ? `<img src="${esc(ep.cover_preview)}" alt="Kept cover">` : 'Keep current') : (selCover ? `<img src="${esc(selCover.preview)}" alt="New cover">` : 'No cover')}
          </div>
          <div class="cover-meta">
            ${b.keepCover ? 'Keeping original' : selCover ? `${esc(selCover.label)}<br>${coverSizeText(selCover)}${selCover.similarity != null ? ` · ${Math.round(selCover.similarity * 100)}% alike` : ''}` : 'None selected'}
          </div>
        </div>
        <div class="cover-picker-col">
          <div class="field-head">
            <span class="field-label">Available covers ${warnBadge('cover')}</span>
            <label class="tool-check" style="font-size:0.86rem"><input type="checkbox" id="chk-keep-cover" ${b.keepCover ? 'checked' : ''}><span>Keep original cover</span></label>
          </div>
          <div class="cover-strip">
            ${b.covers.length ? b.covers.map((c, idx) => `
              <div class="cover-opt ${!b.keepCover && b.selectedCoverUrl === c.url ? 'active' : ''}" data-pick-cover="${idx}" title="${esc(`${c.label} (${c.width}×${c.height})`)}">
                <img src="${esc(c.preview)}" alt="">
                <span>${c.width}×${c.height}</span>
                <span>${esc(c.source.replace('_', ' '))}</span>
              </div>`).join('') : '<span class="faint" style="font-size:0.86rem">Fetch metadata to find high-resolution covers.</span>'}
          </div>
        </div>
      </div>

      <div class="form-grid">
        <div class="form-field span-2">
          <div class="field-head">
            <span class="field-label">Title ${diffDot(d.title !== (ep.title || ''))} ${warnBadge('title')}</span>
            ${ep.title && ep.title !== d.title ? `<span class="field-orig" title="${esc(ep.title)}">Was: ${esc(ep.title)}</span>` : ''}
          </div>
          <input type="text" id="ed-title" value="${esc(d.title)}">
        </div>

        <div class="form-field span-2">
          <div class="field-head">
            <span class="field-label">Authors ${diffDot(d.authors.join(', ') !== (ep.authors || []).join(', '))} ${warnBadge('authors')}</span>
            <span class="field-orig">${(ep.authors || []).length && (ep.authors || []).join(', ') !== d.authors.join(', ') ? `Was: ${esc((ep.authors || []).join(', '))} · ` : ''}Sort: ${esc(authorSort(d.authors))}</span>
          </div>
          <input type="text" id="ed-authors" value="${esc(d.authors.join(', '))}" placeholder="Author Name">
        </div>

        <div class="form-field">
          <div class="field-head">
            <span class="field-label">Series ${diffDot(d.series !== (ep.series || ''))}</span>
            ${cand?.series_entries?.length ? `<button type="button" class="inline-link-btn" id="btn-toggle-series">${state.showSeriesDrawer ? 'Hide order' : `Series list (${cand.series_entries.length})`}</button>` : ''}
          </div>
          <input type="text" id="ed-series" value="${esc(d.series)}" placeholder="Series name">
        </div>

        <div class="form-field">
          <div class="field-head">
            <span class="field-label">Number in series ${diffDot(formatSeriesIndex(d.series_index) !== formatSeriesIndex(ep.series_index))} ${warnBadge('series_index')}</span>
            ${b.fnHint?.series_index != null ? `<span class="field-orig">Filename: #${formatSeriesIndex(b.fnHint.series_index)}</span>` : ''}
          </div>
          <input type="text" id="ed-series-index" value="${esc(formatSeriesIndex(d.series_index))}" placeholder="e.g. 1 or 2.5">
        </div>

        ${state.showSeriesDrawer && cand?.series_entries?.length ? `
          <div class="form-field span-2">
            <div class="series-drawer">
              ${cand.series_entries.map((se) => `
                <div class="series-drawer-row ${se.book_id === grId ? 'current' : ''} ${se.is_primary ? '' : 'sub'}">
                  <span class="series-drawer-hdr">${esc(se.header || '—')}</span>
                  <span class="ellipsis">${esc(se.title)}</span>
                </div>`).join('')}
            </div>
          </div>` : ''}

        <div class="form-field">
          <div class="field-head">
            <span class="field-label">Published ${diffDot(d.published !== (ep.published || ''))} ${warnBadge('published')}</span>
            <div class="date-picks">
              ${cand?.first_published && cand.first_published !== d.published ? `<button type="button" class="inline-link-btn" data-set-date="${esc(cand.first_published)}">First: ${esc(cand.first_published)}</button>` : ''}
              ${cand?.edition_published && cand.edition_published !== d.published ? `<button type="button" class="inline-link-btn" data-set-date="${esc(cand.edition_published)}">Edition: ${esc(cand.edition_published)}</button>` : ''}
            </div>
          </div>
          <input type="text" id="ed-published" value="${esc(d.published)}" placeholder="YYYY-MM-DD">
        </div>

        <div class="form-field">
          <div class="field-head">
            <span class="field-label">Language ${diffDot(d.language !== (ep.language || ''))}</span>
          </div>
          <input type="text" id="ed-language" value="${esc(d.language)}" placeholder="en">
        </div>

        <div class="form-field span-2">
          <div class="field-head">
            <span class="field-label">Publisher ${diffDot((d.publisher || '') !== (ep.publisher || ''))}</span>
            ${ep.publisher && ep.publisher !== (d.publisher || '') ? `<span class="field-orig" title="${esc(ep.publisher)}">Was: ${esc(ep.publisher)}</span>` : ''}
          </div>
          <input type="text" id="ed-publisher" value="${esc(d.publisher || '')}" placeholder="Publisher">
        </div>

        <div class="form-field span-2">
          <div class="field-head">
            <span class="field-label">Identifiers ${warnBadge('identifiers')}</span>
            ${polishTouchesFile() && state.settings.polish.embed_metadata && (ep.raw_identifiers || []).some((x) => x.scheme === 'mobi-asin') && asinId !== (ep.identifiers?.amazon || '') ? '<span class="field-orig">Replaces mobi-asin in the file</span>' : ''}
          </div>
          <div class="id-grid">
            <div class="input-group">
              <span class="input-addon">Goodreads</span>
              <input type="text" id="ed-id-gr" class="mono" value="${esc(grId)}" placeholder="ID">
              <span class="input-addon addon-action" id="addon-gr" ${grId ? '' : 'hidden'}>
                <button type="button" class="addon-btn" id="open-gr" title="Open on Goodreads" aria-label="Open on Goodreads">${ICON_EXT}</button>
              </span>
            </div>
            <div class="input-group">
              <span class="input-addon">Amazon</span>
              <input type="text" id="ed-id-asin" class="mono" value="${esc(asinId)}" placeholder="ASIN">
              <span class="input-addon addon-action" id="addon-asin" ${asinId ? '' : 'hidden'}>
                <button type="button" class="addon-btn" id="open-asin" title="Open on Amazon" aria-label="Open on Amazon">${ICON_EXT}</button>
              </span>
            </div>
            <div class="input-group">
              <span class="input-addon">ISBN</span>
              <input type="text" id="ed-id-isbn" class="mono" value="${esc(isbnId)}" placeholder="Optional">
              <span class="input-addon addon-action" id="addon-isbn" ${isbnId ? '' : 'hidden'}>
                <button type="button" class="addon-btn" id="open-isbn" title="Open on Open Library" aria-label="Open on Open Library">${ICON_EXT}</button>
              </span>
            </div>
          </div>
        </div>

        <div class="form-field span-2">
          <div class="field-head">
            <span class="field-label">Genres ${warnBadge('genres')}</span>
            <span class="field-orig">Press Enter to add</span>
          </div>
          <div class="chips-box" id="genres-box">
            ${(d.genres || []).map((g, i) => `<span class="chip" data-genre-chip="${i}"><span>${esc(g)}</span><button type="button" class="chip-clear" data-del-genre="${i}" title="Remove" aria-label="Remove">${ICON_X_CHIP}</button></span>`).join('')}
            <input type="text" class="genre-input" id="ed-genre-add" placeholder="Add genre…">
          </div>
        </div>

        <div class="form-field span-2">
          <div class="field-head">
            <span class="field-label">Description ${diffDot(d.description !== (ep.description || ''))} ${warnBadge('description')}</span>
            ${ep.description ? `<button type="button" class="inline-link-btn" id="btn-toggle-orig-desc">${state.showOrigDesc ? 'Hide original' : 'Compare original'}</button>` : ''}
          </div>
          <textarea class="desc-area" id="ed-description">${esc(d.description)}</textarea>
          ${state.showOrigDesc && ep.description ? `<textarea class="desc-area" readonly style="opacity:0.7;min-height:4.5rem">${esc(ep.description)}</textarea>` : ''}
        </div>

        ${state.settings.rename_enabled ? `
          <div class="form-field span-2">
            <span class="field-label">File name on Apply</span>
            <div class="rename-preview">${esc(renameOut)}.epub</div>
          </div>` : ''}
      </div>
    </div>`

  // Bind detail panel controls
  pane.querySelector('#btn-close-detail')?.addEventListener('click', () => openBook(b.id))
  pane.querySelectorAll('[data-pick-source]').forEach((btn) => {
    btn.addEventListener('click', () => switchSource(b, btn.dataset.pickSource, 0))
  })
  pane.querySelector('#sel-candidate')?.addEventListener('change', (e) => {
    switchSource(b, b.activeSource, parseInt(e.target.value, 10) || 0)
  })
  const doSearch = () => searchBook(b, pane.querySelector('#manual-q').value, pane.querySelector('#manual-src').value)
  pane.querySelector('#manual-q')?.addEventListener('input', (e) => (state.searchQuery = e.target.value))
  pane.querySelector('#manual-src')?.addEventListener('change', (e) => (state.searchSource = e.target.value))
  pane.querySelector('#btn-manual-search')?.addEventListener('click', doSearch)
  pane.querySelector('#manual-q')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      doSearch()
    }
  })
  pane.querySelector('#chk-keep-cover')?.addEventListener('change', (e) => {
    b.keepCover = e.target.checked
    reopen(b)
    renderList()
    renderDetail()
  })
  pane.querySelectorAll('[data-pick-cover]').forEach((el) => {
    el.addEventListener('click', () => {
      const cov = b.covers[parseInt(el.dataset.pickCover, 10)]
      if (!cov) return
      b.keepCover = false
      b.selectedCoverUrl = cov.url
      reopen(b)
      renderList()
      renderDetail()
    })
  })
  pane.querySelector('#btn-toggle-series')?.addEventListener('click', () => {
    state.showSeriesDrawer = !state.showSeriesDrawer
    renderDetail()
  })
  pane.querySelector('#btn-toggle-orig-desc')?.addEventListener('click', () => {
    state.showOrigDesc = !state.showOrigDesc
    renderDetail()
  })
  pane.querySelectorAll('[data-set-date]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ensureDraft().published = btn.dataset.setDate
      renderDetail()
    })
  })
  pane.querySelector('#open-gr')?.addEventListener('click', () => {
    const v = b.draft?.identifiers?.goodreads
    if (v) curio.app.openUrl({ url: `https://www.goodreads.com/book/show/${encodeURIComponent(v)}` }).catch(() => {})
  })
  pane.querySelector('#open-asin')?.addEventListener('click', () => {
    const v = b.draft?.identifiers?.amazon
    if (v) curio.app.openUrl({ url: `https://www.amazon.com/dp/${encodeURIComponent(v)}` }).catch(() => {})
  })
  pane.querySelector('#open-isbn')?.addEventListener('click', () => {
    const v = b.draft?.identifiers?.isbn
    if (v) curio.app.openUrl({ url: `https://openlibrary.org/isbn/${encodeURIComponent(v)}` }).catch(() => {})
  })

  // Editable metadata bindings
  const ensureDraft = () => {
    if (!b.draft) b.draft = draftFromEpub(ep)
    reopen(b)
    if (b.status === 'pending' || b.status === 'unmatched') {
      b.status = 'ready'
      updateControls()
    }
    return b.draft
  }
  const onEdit = (id, fn) => {
    pane.querySelector(`#${id}`)?.addEventListener('input', (e) => {
      fn(ensureDraft(), e.target.value)
      if (state.settings.rename_enabled) {
        const rp = pane.querySelector('.rename-preview')
        if (rp) rp.textContent = `${formatTemplate(state.settings.rename_template, b.draft)}.epub`
        updateSidebarSummaries()
      }
    })
  }
  onEdit('ed-title', (dr, v) => { dr.title = v; renderList() })
  onEdit('ed-authors', (dr, v) => {
    dr.authors = splitAuthors(v)
    renderList()
  })
  onEdit('ed-series', (dr, v) => { dr.series = v; renderList() })
  onEdit('ed-series-index', (dr, v) => {
    const t = v.trim()
    dr.series_index = t === '' ? null : (Number.isFinite(Number(t)) ? Number(t) : null)
    renderList()
  })
  onEdit('ed-published', (dr, v) => { dr.published = v.trim() })
  onEdit('ed-publisher', (dr, v) => { dr.publisher = v.trim() })
  onEdit('ed-language', (dr, v) => { dr.language = v.trim() })
  onEdit('ed-id-gr', (dr, v) => {
    dr.identifiers.goodreads = v.replace(/\D/g, '')
    const addon = pane.querySelector('#addon-gr')
    if (addon) addon.hidden = !dr.identifiers.goodreads
  })
  onEdit('ed-id-asin', (dr, v) => {
    dr.identifiers.amazon = v.trim().toUpperCase()
    const addon = pane.querySelector('#addon-asin')
    if (addon) addon.hidden = !dr.identifiers.amazon
  })
  onEdit('ed-id-isbn', (dr, v) => {
    dr.identifiers.isbn = v.trim()
    const addon = pane.querySelector('#addon-isbn')
    if (addon) addon.hidden = !dr.identifiers.isbn
  })
  onEdit('ed-description', (dr, v) => { dr.description = v })

  pane.querySelectorAll('[data-del-genre]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation()
      ensureDraft().genres.splice(parseInt(btn.dataset.delGenre, 10), 1)
      renderDetail()
    })
  })
  pane.querySelectorAll('[data-genre-chip]').forEach((chip) => {
    chip.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault() })
    chip.addEventListener('auxclick', (e) => {
      if (e.button !== 1) return
      e.preventDefault()
      ensureDraft().genres.splice(parseInt(chip.dataset.genreChip, 10), 1)
      renderDetail()
    })
  })
  pane.querySelector('#ed-genre-add')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault()
      const val = e.target.value.trim().replace(/,$/, '')
      if (val && !ensureDraft().genres.some((g) => g.toLowerCase() === val.toLowerCase())) {
        ensureDraft().genres.push(val)
        renderDetail()
        pane.querySelector('#ed-genre-add')?.focus()
      } else {
        e.target.value = ''
      }
    }
  })
}

function renderAll() {
  updateControls()
  renderList()
  renderDetail()
  updateSidebarSummaries()
}

// ------------------------------------------------------------------ Global actions & Curio hooks

function clearAll() {
  if (state.busy) return
  for (const b of state.books) forget(b)
  state.books = []
  state.activeId = null
  renderAll()
}

async function addFromFolder() {
  if (state.busy) return
  const picked = await curio.ui.pickFolders({ title: 'Add EPUBs from folder' }).catch(() => null)
  const folders = picked?.folders || []
  if (!folders.length) return

  const epubIds = []
  for (const fid of folders) {
    let offset = 0
    for (;;) {
      const page = await curio.folder.items({ id: fid, subfolders: true, limit: 1000, offset }).catch(() => null)
      const items = page?.items || []
      for (const it of items) {
        if (String(it.ext || '').toLowerCase() === 'epub' && it.id != null) epubIds.push(String(it.id))
      }
      if (items.length < 1000 || (page?.total != null && offset + items.length >= page.total)) break
      offset += items.length
    }
  }
  if (!epubIds.length) {
    notify('No EPUB books found in the selected folder.')
    return
  }
  await addItemIds(epubIds)
}

$('btn-add-folder').addEventListener('click', addFromFolder)
$('btn-clear-foot').addEventListener('click', clearAll)
$('btn-fetch').addEventListener('click', () => fetchBooks(state.books))
$('btn-refetch-one').addEventListener('click', () => {
  const b = currentBook()
  if (b) fetchBooks([b])
})
$('btn-apply').addEventListener('click', applySelected)
$('btn-stop').addEventListener('click', () => {
  run.stopped = true
  $('working-text').textContent = 'Stopping'
})

$('filter-seg').querySelectorAll('button').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.filter = btn.dataset.filter
    renderAll()
  })
})

// Keyboard navigation
addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.activeId && !e.target.closest?.('textarea')) {
    e.preventDefault()
    openBook(state.activeId)
    return
  }
  if (e.target.closest?.('input, textarea, select')) return
  const shown = filteredBooks()
  if (!shown.length) return
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    const idx = shown.findIndex((b) => b.id === state.activeId)
    const next = shown[idx < 0 ? 0 : idx + (e.key === 'ArrowDown' ? 1 : -1)]
    if (!next) return
    openBook(next.id)
    $('book-list').querySelector('.selected').scrollIntoView({ block: 'nearest' })
  }
})

// Curio lifecycle & drag-and-drop hooks
curio.on('plugin.run', async ({ data }) => {
  if (data?.items?.length) await addItemIds(data.items)
})
curio.on('plugin.dragOver', ({ data }) => {
  $('drop-overlay').hidden = data?.x == null
})
curio.on('plugin.drop', async ({ data }) => {
  $('drop-overlay').hidden = true
  if (data?.items?.length) await addItemIds(data.items)
})

bindSidebarEvents()
loadSettings().then(renderAll)
