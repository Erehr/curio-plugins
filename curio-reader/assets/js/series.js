// The Series widget: the other books and comics of the selected one's series, in order, each with its reading status; a click selects it (or switches to it when the viewer is open), a double-click opens it.
import { onLanguage, ready, t } from './text.js'

const curio = Curio.connect()
const $ = (id) => document.getElementById(id)
const LIMIT = 500
const THUMB_CONCURRENCY = 6
const STATE_ICONS = {
  finished: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="m5 12l5 5L20 7"/></svg>',
  dropped: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0m2.7-6.3l12.6 12.6"/></svg>',
  want: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M18 7v14l-6-4l-6 4V7a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4"/></svg>',
}

let current = null
let shownIds = ''
let urls = []
let drawSeq = 0
let thumbActive = 0
const thumbQueue = []
const rowsById = new Map()
let thumbObserver = null

function clearUrls() {
  for (const u of urls) URL.revokeObjectURL(u)
  urls = []
}

function resetList() {
  drawSeq++
  thumbObserver?.disconnect()
  thumbObserver = null
  thumbQueue.length = 0
  clearUrls()
  rowsById.clear()
  shownIds = ''
  $('list').replaceChildren()
}
window.addEventListener('pagehide', resetList)

function pumpThumbs() {
  while (thumbActive < THUMB_CONCURRENCY && thumbQueue.length) {
    const job = thumbQueue.shift()
    if (job.seq !== drawSeq) continue
    thumbActive++
    curio.item.thumbnail({ id: job.id }).then((blob) => {
      if (job.seq !== drawSeq || !blob) return
      const url = URL.createObjectURL(blob)
      urls.push(url)
      job.box.replaceChildren(Object.assign(document.createElement('img'), { src: url, alt: '' }))
    }, () => {}).finally(() => {
      thumbActive--
      pumpThumbs()
    })
  }
}

function thumbEl(id, seq, pending) {
  const fig = Object.assign(document.createElement('figure'), { className: 'curio-thumb' })
  fig.style.width = '40px'
  const box = Object.assign(document.createElement('div'), { className: 'curio-thumb-box' })
  box.style.height = '40px'
  fig.append(box)
  pending.set(box, { id, box, seq })
  thumbObserver.observe(box)
  return fig
}

const quote = (s) => `"${String(s).replace(/["\\]/g, '\\$&')}"`

function renderState(el, f) {
  if (f.read_state === 'finished' || f.read_state === 'dropped' || f.read_state === 'want') {
    const s = f.read_state
    const label = t(`reader.states.${s}`)
    el.className = `state ${s}`
    el.innerHTML = STATE_ICONS[s]
    el.title = label
    el.setAttribute('aria-label', label)
    return
  }
  const p = Number(f.read_progress) || 0
  el.removeAttribute('aria-label')
  el.title = ''
  if (f.read_state === 'reading' || p > 0) {
    el.className = 'state reading'
    el.textContent = `${p}%`
  } else {
    el.className = 'state'
    el.textContent = ''
  }
}

async function pickRow(id) {
  const open = await curio.viewer.current().catch(() => null)
  if (open?.id) {
    if (String(open.id) !== String(id)) curio.viewer.open({ id }).catch(() => {})
  } else {
    curio.selection.set({ ids: [id] }).catch(() => {})
  }
}

async function openRow(id) {
  const open = await curio.viewer.current().catch(() => null)
  if (String(open?.id) !== String(id)) curio.viewer.open({ id }).catch(() => {})
}

async function show(id) {
  current = id
  const it = await curio.item.get({ id }).catch(() => null)
  if (current !== id || !it) return
  const series = it.fields?.series
  document.title = series ? `${t('reader.book.series')} · ${series}` : ''
  // nothing to show without a series, so the widget hides
  if (!series) {
    document.body.hidden = true
    resetList()
    return
  }
  const found = await curio.item.query({ query: `series = ${quote(series)}`, sort: 'field:series_index', descending: false, limit: LIMIT }).catch(() => ({ items: [] }))
  if (current !== id) return
  // a query answers without the fields, which the numbers and how far each was read come from
  const r = { items: found.items.length ? await curio.item.getMany({ ids: found.items.map((i) => i.id) }).catch(() => found.items) : [] }
  if (current !== id) return
  // a series of one, the book itself, has nothing more to show
  document.body.hidden = r.items.length < 2
  if (r.items.length < 2) {
    resetList()
    return
  }
  const listKey = `${series}|${r.items.map((i) => i.id).join(',')}`
  if (listKey === shownIds) {
    for (const i of r.items) {
      const cells = rowsById.get(String(i.id))
      if (!cells) continue
      const f = i.fields || {}
      cells.num.textContent = f.series_index != null ? String(Number(f.series_index)) : ''
      cells.title.textContent = f.title || i.name.replace(/\.[^.]+$/, '')
      cells.title.title = i.name
      renderState(cells.state, f)
    }
    return mark()
  }
  resetList()
  shownIds = listKey
  const seq = drawSeq
  const pending = new WeakMap()
  thumbObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue
      const job = pending.get(entry.target)
      if (!job) continue
      pending.delete(entry.target)
      thumbObserver?.unobserve(entry.target)
      thumbQueue.push(job)
    }
    pumpThumbs()
  }, { rootMargin: '120px' })
  $('list').replaceChildren(...r.items.map((i) => {
    const f = i.fields || {}
    const row = document.createElement('div')
    row.className = 'row'
    row.dataset.id = i.id
    const img = thumbEl(i.id, seq, pending)
    const num = Object.assign(document.createElement('span'), { className: 'num', textContent: f.series_index != null ? String(Number(f.series_index)) : '' })
    const title = Object.assign(document.createElement('span'), { className: 'title', textContent: f.title || i.name.replace(/\.[^.]+$/, '') })
    title.title = i.name
    const state = document.createElement('span')
    renderState(state, f)
    row.append(img, num, title, state)
    row.addEventListener('click', () => pickRow(i.id))
    row.addEventListener('dblclick', () => openRow(i.id))
    rowsById.set(String(i.id), { num, title, state })
    return row
  }))
  mark()
}

function mark() {
  for (const row of $('list').children) row.classList.toggle('current', row.dataset.id === String(current))
}

// its text in the window's language before it first draws, and drawn again in another
onLanguage(() => {
  if (current) show(current)
})

curio.on('plugin.selection', ({ data }) => data.item && ready.then(() => show(data.item.id)))
curio.on('items.changed', ({ data }) => {
  const listed = new Set([...$('list').children].map((r) => r.dataset.id).concat(String(current)))
  if (current && data.ids?.some((i) => listed.has(String(i)))) show(current)
})
