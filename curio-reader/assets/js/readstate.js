// Reading status, progress and completion dates, as fields everyone can sort and filter by: reading once the reader moved on from where it opened, finished at the end.
// Finished and dropped are the reader's own word on a book: reading in one again changes neither, nor how far it was read; the Reading widget is where they are taken back.
// Progress is written in steps, so reading doesn't keep every window busy, and at once on leaving.

const PROGRESS_STEP = 5
const SETTLED = ['finished', 'dropped']
const ISO_DAY = /^(\d{4}-\d{2}-\d{2})/

/** Local calendar day as YYYY-MM-DD. */
export function today() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Stored read_date value(s) normalized into unique YYYY-MM-DD strings, newest first so idx 0 sorts and groups by the latest read. */
export function parseDates(raw) {
  const list = Array.isArray(raw) ? raw : raw != null && raw !== '' ? [raw] : []
  const out = []
  for (const v of list) {
    const m = ISO_DAY.exec(String(v || '').trim())
    if (m && !out.includes(m[1])) out.push(m[1])
  }
  return out.sort((a, b) => b.localeCompare(a))
}

/** Adds an ISO date to the list, deduplicated and newest first. */
export function addDate(dates, iso) {
  return parseDates([iso, ...(dates || [])])
}

/** Value shape for item.update: null clears, one date writes a string, several write a list. */
export function dateFieldValue(dates) {
  const clean = parseDates(dates)
  return !clean.length ? null : clean.length === 1 ? clean[0] : clean
}

export class ReadState {
  /** `enabled()` answers whether the user wants the fields written. */
  constructor(curio, enabled) {
    this.curio = curio
    this.enabled = enabled
    this.r = null
  }

  /** A new item, with the fields it has now. */
  start(id, fields = {}) {
    const state = fields.read_state || ''
    const progress = fields.read_progress ?? null
    const dates = parseDates(fields.read_date)
    this.r = { id, moved: false, state, progress, dates, written: { state, progress, dates } }
  }

  stop() {
    this.r = null
  }

  /** Where the reader is now, in percent, and whether that is the start or end; `moved` once it left the place it opened at. */
  note(id, { moved, atStart = false, progress, finished }) {
    const r = this.r
    if (!r || r.id !== id) return
    if (moved) r.moved = true
    if (!r.moved || SETTLED.includes(r.state)) return
    if (atStart) {
      if (r.state !== 'reading' && r.progress == null) return
      r.state = ''
      r.progress = null
      this.write(true)
      return
    }
    r.state = finished ? 'finished' : 'reading'
    r.progress = finished ? 100 : Math.max(1, Math.min(99, Math.round(progress)))
    if (finished) r.dates = addDate(r.dates, today())
    this.write(false)
  }

  write(leaving) {
    const r = this.r
    if (!r?.moved || !this.enabled()) return
    const fields = {}
    if (r.state !== r.written.state) fields.read_state = r.state || null
    if (r.state === '') {
      if (r.written.progress != null) fields.read_progress = null
    } else if (r.state === 'finished') {
      if (r.written.progress !== 100) fields.read_progress = 100
      if (r.dates.join(',') !== r.written.dates.join(',')) fields.read_date = dateFieldValue(r.dates)
    } else if (r.progress !== r.written.progress && (leaving || Math.abs(r.progress - (r.written.progress ?? 0)) >= PROGRESS_STEP)) {
      fields.read_progress = r.progress
    }
    if (!Object.keys(fields).length) return
    Object.assign(r.written, {
      state: 'read_state' in fields ? r.state : r.written.state,
      progress: 'read_progress' in fields ? r.progress : r.written.progress,
      dates: 'read_date' in fields ? r.dates : r.written.dates,
    })
    this.curio.item.update({ ids: [r.id], fields }).catch(() => {})
  }
}
