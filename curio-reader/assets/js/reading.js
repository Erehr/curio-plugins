// The Reading widget: reading status, reset and add-date buttons, progress, and completion dates (including re-reads) stored in the indexed read_date field.
import { addDate, dateFieldValue, parseDates, today } from './readstate.js'
import { onLanguage, ready, t } from './text.js'

const curio = Curio.connect()
const $ = (id) => document.getElementById(id)
const STATES = ['unread', 'want', 'reading', 'finished', 'dropped']
const VALID_DAY = /^\d{4}-\d{2}-\d{2}$/
const X_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M18 6L6 18M6 6l12 12"/></svg>'

let current = null
let currentState = 'unread'
let currentDates = []
// null, { kind: 'add' }, or { kind: 'edit', index }
let editing = null
let renderedKey = ''

const isValidDay = (v) => VALID_DAY.test(v) && Number(v.slice(0, 4)) >= 1000
const formatDay = (iso) => iso.replaceAll('-', '/')

async function saveDates(next) {
  const id = current
  if (!id) return
  const clean = parseDates(next)
  currentDates = clean
  editing = null
  renderDates()
  await curio.item.update({ ids: [id], fields: { read_date: dateFieldValue(clean) } }).catch(() => {})
}

function editorRow(value, onCommit, onCancel) {
  const row = document.createElement('div')
  row.className = 'date-row'
  const input = document.createElement('input')
  input.type = 'date'
  input.className = 'date-in'
  input.value = value
  input.setAttribute('aria-label', t('reader.reading.dateRead'))
  input.addEventListener('change', () => onCommit(input.value))
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      onCancel()
    } else if (e.key === 'Enter' && input.value) {
      e.preventDefault()
      onCommit(input.value)
    }
  })
  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.className = 'addon-btn date-cancel'
  cancel.innerHTML = X_SVG
  cancel.title = t('reader.reading.cancel')
  cancel.setAttribute('aria-label', t('reader.reading.cancel'))
  cancel.addEventListener('click', onCancel)
  row.append(input, cancel)
  return { row, input }
}

async function dateMenu(e, index) {
  e.preventDefault()
  const { id } = await curio.ui.menu({
    items: [
      { id: 'edit', label: t('reader.reading.editDate'), icon: 'pencil' },
      { id: 'remove', label: t('reader.reading.removeDate'), icon: 'trash' },
    ],
  }).catch(() => ({ id: null }))
  if (id === 'edit') {
    editing = { kind: 'edit', index }
    renderDates()?.focus()
  } else if (id === 'remove') {
    saveDates(currentDates.filter((_, j) => j !== index))
  }
}

function renderDates(force = false) {
  const show = currentDates.length > 0 || !!editing
  $('dates').hidden = !show
  const editKey = editing ? `${editing.kind}:${editing.index ?? ''}` : ''
  const key = `${show ? 1 : 0}|${currentDates.join(',')}|${editKey}`
  if (!force && key === renderedKey) return null
  renderedKey = key
  if (!show) {
    $('dates').replaceChildren()
    return null
  }
  const rows = []
  let activeInput = null
  const cancel = () => {
    editing = null
    renderDates()
  }
  currentDates.forEach((d, i) => {
    if (editing?.kind === 'edit' && editing.index === i) {
      const { row, input } = editorRow(d, (val) => {
        if (!val) saveDates(currentDates.filter((_, j) => j !== i))
        else if (isValidDay(val)) saveDates(currentDates.map((x, j) => (j === i ? val : x)))
      }, cancel)
      activeInput = input
      rows.push(row)
      return
    }
    const row = document.createElement('div')
    row.className = 'kv date-kv'
    const label = Object.assign(document.createElement('span'), { textContent: i === 0 ? t('reader.reading.dateRead') : '' })
    const val = Object.assign(document.createElement('span'), { className: 'mono', textContent: formatDay(d), title: formatDay(d) })
    row.append(label, val)
    row.addEventListener('contextmenu', (e) => dateMenu(e, i))
    row.addEventListener('dblclick', () => {
      editing = { kind: 'edit', index: i }
      renderDates()?.focus()
    })
    rows.push(row)
  })
  if (editing?.kind === 'add') {
    const { row, input } = editorRow('', (val) => {
      if (isValidDay(val)) saveDates(addDate(currentDates, val))
    }, cancel)
    activeInput = input
    rows.push(row)
  }
  $('dates').replaceChildren(...rows)
  return activeInput
}

async function show(id) {
  const switched = current !== id
  current = id
  if (switched) {
    editing = null
    renderedKey = ''
  }
  const it = await curio.item.get({ id }).catch(() => null)
  if (current !== id || !it) return
  const f = it.fields || {}
  const state = STATES.includes(f.read_state) ? f.read_state : f.read_progress ? 'reading' : 'unread'
  currentState = state
  currentDates = parseDates(f.read_date)
  const known = f.read_progress != null && f.read_progress !== ''
  const progress = state === 'finished' ? 100 : Math.max(0, Math.min(100, Number(f.read_progress) || 0))
  $('progress-bar').style.width = `${progress}%`
  $('progress').hidden = progress === 0
  $('status').textContent = t(`reader.states.${state}`)
  const kept = (await curio.plugin.itemState.get({ id }).catch(() => ({}))).value || {}
  if (current !== id) return
  const page = Number.isInteger(kept.page) && f.pages ? t('reader.reading.pageOf', { page: kept.page + 1, pages: f.pages }) : ''
  const where = state === 'finished' ? '' : known || page ? [known ? `${progress}%` : '', page].filter(Boolean).join(' \u00b7 ') : ''
  $('where').textContent = where
  $('where').hidden = !where
  $('reset').disabled = !(progress > 0 || kept.page > 0 || kept.cfi || state === 'reading' || state === 'finished')
  renderDates()
}

/** Back to the start: clears the place, progress and active/finished status while keeping past read dates. */
async function startOver(id) {
  const kept = (await curio.plugin.itemState.get({ id }).catch(() => ({}))).value || {}
  const { page, cfi, fraction, ...rest } = kept
  await curio.plugin.itemState.set({ id, value: rest }).catch(() => {})
  const fields = { read_progress: null }
  if (currentState !== 'want' && currentState !== 'unread') fields.read_state = null
  await curio.item.update({ ids: [id], fields }).catch(() => {})
}

$('status').addEventListener('click', async () => {
  if (!current) return
  const r = $('status').getBoundingClientRect()
  const res = await curio.ui.choose({
    options: STATES.map((value) => ({ value, label: t(`reader.states.${value}`) })),
    value: currentState,
    at: { x: r.left, y: r.top, w: r.width, h: r.height },
  }).catch(() => ({ chosen: false }))
  if (!res?.chosen || !current) return
  const to = res.value
  const fields = { read_state: to === 'unread' ? null : to }
  if (to === 'finished') {
    fields.read_progress = 100
    const nextDates = addDate(currentDates, today())
    if (nextDates.join(',') !== currentDates.join(',')) fields.read_date = dateFieldValue(nextDates)
  }
  curio.item.update({ ids: [current], fields }).catch(() => {})
})

$('reset').addEventListener('click', () => current && startOver(current))

$('add-date').addEventListener('click', () => {
  if (!current) return
  editing = { kind: 'add' }
  const input = renderDates()
  if (input) {
    input.focus()
    try { input.showPicker?.() } catch {}
  }
})

/** Its own words, and the item's again, in the window's language. */
function words() {
  $('status').textContent = t(`reader.states.${currentState}`)
  $('reset').title = t('reader.reading.startOver')
  $('reset').setAttribute('aria-label', t('reader.reading.startOver'))
  $('add-date').title = t('reader.reading.addDate')
  $('add-date').setAttribute('aria-label', t('reader.reading.addDate'))
  renderDates(true)
  if (current) show(current)
}
ready.then(words)
onLanguage(words)

curio.on('plugin.selection', ({ data }) => data.item && ready.then(() => show(data.item.id)))
curio.on('items.changed', ({ data }) => current && data.ids?.some((i) => String(i) === String(current)) && show(current))
