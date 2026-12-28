import { Compare } from './js/compare.js'
import { MIME } from './js/picture.js'
import { run } from './js/pool.js'

const curio = Curio.connect()
const $ = (id) => document.getElementById(id)

const DEFAULTS = {
  format: 'same',
  lossless: false,
  transparent: 'white',
  settings: { jpg: { encoder: 'jpegli', quality: 90, chroma: '420' }, png: { encoder: 'oxipng', colors: 256 }, webp: { quality: 85 }, avif: { quality: 65 } },
  side: 0,
  metadata: true,
  save: 'beside',
  mode: 'slider',
}
const ENDINGS = { jpg: ['jpg', 'jpeg', 'jfif', 'jpe'], png: ['png', 'apng'], webp: ['webp'], avif: ['avif'] }
const READABLE = [...Object.values(ENDINGS).flat(), 'gif', 'bmp']
const SKIPPED = { type: 'Not supported', format: 'Choose another format', animated: 'Animated, not supported', small: 'Already small', seeThrough: 'Transparent, left as it is', large: 'Too large for this format', damaged: 'Damaged or of a rare kind' }

const options = structuredClone(DEFAULTS)
/** `{ id, name, ext, size, width, height, state, out, why }`: `state` is `waiting`, `working`, `done`, `skipped` or `failed`. */
let items = []
let current = null
let stopping = null
/** The last picture converted for the view, so that saving it doesn't convert it again. */
let shown = null

const compare = new Compare($('view'))
const sides = document.createElement('div')
sides.className = 'sides'
sides.innerHTML = '<span class="old"></span><span class="new"></span>'
$('view').append(sides)

const nameOf = (type) => (type === 'webp' ? 'WebP' : type.toUpperCase())
const local = (n, digits) => n.toLocaleString(document.documentElement.lang || undefined, digits)
const fmtSize = (n) => (n < 1024 * 1024 ? `${local(Math.max(1, Math.round(n / 1024)))} KB` : `${local(n / 1024 / 1024, { maximumFractionDigits: 1, minimumFractionDigits: 1 })} MB`)
const change = (from, to) => {
  const p = Math.round((1 - to / from) * 100)
  return !p ? 'same size' : p > 0 ? `${p}% smaller` : `${-p}% larger`
}
const megapixels = (it) => ((it.width || 4000) * (it.height || 3000)) / 1e6
/** From another format there is no JPG without loss. */
const isLossless = () => options.lossless && options.format !== 'jpg'
const optionsNow = () => ({ format: options.format, lossless: isLossless(), settings: structuredClone(options.settings), side: options.side, metadata: options.metadata, transparent: options.transparent })
const count = (n, one, many) => `${local(n)} ${n === 1 ? one : many}`

// ---------------------------------------------------------------- list

async function add(ids) {
  const fresh = ids.filter((id) => !items.some((it) => it.id === id))
  for (let i = 0; i < fresh.length; i += 200) {
    const rows = await curio.item.getMany({ ids: fresh.slice(i, i + 200) })
    items.push(...rows.filter((r) => r.kind === 'image').map((r) => ({ id: r.id, name: r.fileName, ext: r.ext, size: r.size, width: r.width, height: r.height, ...(READABLE.includes(r.ext) ? { state: 'waiting' } : { state: 'skipped', why: SKIPPED.type }) })))
  }
  if (!current || !items.includes(current)) select(items.find((it) => it.state === 'waiting') || items[0])
  render()
}

function line(it) {
  if (it.state === 'failed') return ['err', it.why]
  if (it.state === 'skipped') return ['', it.why]
  if (it.state === 'working') return ['', 'Converting']
  if (it.state === 'done') return ['', `${fmtSize(it.out.from)} → ${fmtSize(it.out.size)} `, change(it.out.from, it.out.size)]
  return ['', `${nameOf(it.ext)}, ${it.width ? `${it.width} × ${it.height}, ` : ''}${fmtSize(it.size)}`]
}

const pictures = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue
    pictures.unobserve(e.target)
    curio.item.thumbnail({ id: e.target.dataset.id }).then((b) => {
      e.target.onload = () => URL.revokeObjectURL(e.target.src)
      e.target.src = URL.createObjectURL(b)
    }).catch(() => {})
  }
}, { root: $('list'), rootMargin: '300px' })

function rowOf(it) {
  const row = document.createElement('div')
  row.className = 'item'
  row.setAttribute('role', 'option')
  row.innerHTML = '<img class="pic" alt=""><div class="text"><span class="ellipsis name"></span><span class="ellipsis sub"></span></div><button type="button" class="icon-btn" aria-label="Remove from list" title="Remove from list"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg></button>'
  row.querySelector('.pic').dataset.id = it.id
  row.addEventListener('click', () => select(it))
  row.querySelector('button').addEventListener('click', (e) => {
    e.stopPropagation()
    remove(it)
  })
  pictures.observe(row.querySelector('.pic'))
  return row
}

function remove(it) {
  if (it.state === 'working') return
  const at = items.indexOf(it)
  items.splice(at, 1)
  it.row?.remove()
  if (current === it) select(items[Math.min(at, items.length - 1)])
  render()
}

function renderRow(it) {
  if (!it.row) $('list').append((it.row = rowOf(it)))
  it.row.classList.toggle('selected', it === current)
  it.row.setAttribute('aria-selected', it === current)
  const name = it.row.querySelector('.name')
  name.textContent = name.title = it.name
  const [cls, text, saved] = line(it)
  const sub = it.row.querySelector('.sub')
  sub.className = `ellipsis sub ${cls}`
  sub.textContent = sub.title = text
  if (saved) sub.append(Object.assign(document.createElement('span'), { className: it.out.size < it.out.from ? 'saved' : '', textContent: saved }))
}

function render() {
  $('empty').hidden = !!items.length
  $('split').hidden = !items.length
  items.forEach(renderRow)
  const waiting = items.filter((it) => it.state === 'waiting')
  const done = items.filter((it) => it.state === 'done')
  const all = (list, of) => list.reduce((n, it) => n + of(it), 0)
  const parts = []
  if (waiting.length) parts.push(`${count(waiting.length, 'picture', 'pictures')}, ${fmtSize(all(waiting, (it) => it.size))}`)
  if (done.length) parts.push(`${count(done.length, 'converted', 'converted')}: ${fmtSize(all(done, (it) => it.out.from))} → ${fmtSize(all(done, (it) => it.out.size))}, ${change(all(done, (it) => it.out.from), all(done, (it) => it.out.size))}`)
  $('summary').textContent = parts.join('. ')
  $('clear').disabled = !items.length || !!stopping
  $('convert').disabled = !waiting.length || !!stopping
  // what is being converted is saved as it was asked for
  document.querySelector('.tool-page-side').inert = !!stopping
  renderOptions()
}

// ---------------------------------------------------------------- comparison

async function select(it) {
  previewing?.abort()
  if (shown) URL.revokeObjectURL(shown.url)
  shown = null
  current = it || null
  items.forEach(renderRow)
  if (!it) return
  it.row?.scrollIntoView({ block: 'nearest' })
  sides.querySelector('.old').textContent = `${nameOf(it.ext)}, ${fmtSize(it.size)}`
  sides.querySelector('.new').textContent = ''
  compare.say('')
  const readable = READABLE.includes(it.ext)
  try {
    const { url } = await (readable ? curio.item.fileUrl({ id: it.id }) : curio.item.previewUrl({ id: it.id, size: 2048 }))
    if (it !== current) return
    if (readable) it.url = url
    await compare.showBefore(url)
    if (it === current && readable) preview()
  } catch (e) {
    if (it !== current) return
    compare.showBefore('')
    compare.say(e.message)
  }
}

let previewing = null
async function preview() {
  const it = current
  previewing?.abort()
  if (!it?.url || it.replaced || stopping) return
  const mine = (previewing = new AbortController())
  const using = optionsNow()
  const slow = setTimeout(() => compare.say('Converting'), 300)
  try {
    const out = await run({ open: () => it.url, options: using, weight: megapixels(it), first: true, signal: mine.signal })
    if (mine.signal.aborted || it !== current) return
    if (shown) URL.revokeObjectURL(shown.url)
    shown = null
    if (out.skipped) {
      compare.clearAfter()
      sides.querySelector('.new').textContent = SKIPPED[out.skipped]
      return compare.say('')
    }
    const blob = new Blob([out.bytes], { type: MIME[out.type] })
    shown = { id: it.id, key: JSON.stringify(using), out, url: URL.createObjectURL(blob) }
    // Curio's own preview is upright
    const upright = out.turned && (await curio.item.previewUrl({ id: it.id, size: 4096 })).url
    if (mine.signal.aborted) return
    if (upright && compare.before.img.src !== upright) await compare.showBefore(upright)
    if (mine.signal.aborted) return
    await compare.showAfter(shown.url)
    if (mine.signal.aborted) return
    compare.say('')
    sides.querySelector('.new').textContent = `${nameOf(out.type)}, ${out.width !== it.width ? `${out.width} × ${out.height}, ` : ''}${fmtSize(blob.size)}, ${change(it.size, blob.size)}${out.left.length ? `, without ${out.left.join(', ')}` : ''}`
  } catch (e) {
    if (!mine.signal.aborted) sides.querySelector('.new').textContent = e.message
  } finally {
    clearTimeout(slow)
  }
}

// ---------------------------------------------------------------- converting

async function save(it, out) {
  const ending = ENDINGS[out.type].includes(it.ext) ? it.ext : out.type
  const name = `${it.name.toLowerCase().endsWith(`.${it.ext}`) ? it.name.slice(0, -it.ext.length - 1) : it.name}.${ending}`
  const { url } = await curio.item.writeUrl({ id: it.id, mode: options.save, name })
  const res = await fetch(url, { method: 'PUT', body: new Blob([out.bytes]) })
  const reply = await res.json().catch(() => null)
  if (!res.ok || reply?.error) throw new Error(reply?.error?.message ?? 'The file could not be saved')
  const size = out.bytes.length
  Object.assign(it, { state: 'done', out: { from: it.size, size } })
  if (options.save === 'replace') Object.assign(it, { replaced: true, url: null, name, ext: ending, size, width: out.width, height: out.height })
}

async function convertAll() {
  const list = items.filter((it) => it.state === 'waiting')
  const { signal } = (stopping = new AbortController())
  render()
  if (options.save === 'replace') {
    const { ok } = await curio.ui.confirm({ title: `Replace ${count(list.length, 'picture', 'pictures')}?`, body: 'The original files go to the Recycle Bin.', okLabel: 'Replace' }).catch(() => ({}))
    if (!ok) {
      stopping = null
      return render()
    }
  }
  previewing?.abort()
  const using = optionsNow()
  const key = JSON.stringify(using)
  let ended = 0
  const progress = () => {
    $('working-text').textContent = `${local(ended)} of ${local(list.length)}`
    $('working-fill').style.width = `${(ended / list.length) * 100}%`
  }
  progress()
  $('working').hidden = false
  const left = new Set()
  await Promise.all(list.map(async (it) => {
    const open = async () => {
      if (!items.includes(it)) throw new Error('Removed')
      it.state = 'working'
      renderRow(it)
      return (await curio.item.fileUrl({ id: it.id })).url
    }
    try {
      const out = shown?.id === it.id && shown.key === key ? shown.out : await run({ open, options: using, weight: megapixels(it), signal })
      if (out.skipped) Object.assign(it, { state: 'skipped', why: SKIPPED[out.skipped] })
      else {
        it.state = 'working'
        renderRow(it)
        await save(it, out)
        out.left.forEach((x) => left.add(x))
      }
    } catch (e) {
      if (signal.aborted && e.name === 'AbortError') return (it.state = 'waiting')
      Object.assign(it, { state: 'failed', why: e.message })
    }
    ended++
    progress()
    renderRow(it)
  }))
  stopping = null
  $('working').hidden = true
  render()
  if (left.size) curio.ui.notify({ text: `Some metadata was too large for the format and was left out: ${[...left].join(', ')}`, kind: 'info' }).catch(() => {})
}

// ---------------------------------------------------------------- options

/** What the row of a format says while it is closed. */
const SUMS = {
  jpg: (s) => `${s.encoder === 'jpegli' ? 'JPEGLI' : 'MozJPEG'}, ${s.quality}`,
  png: (s) => (s.encoder === 'oxipng' ? 'All colors' : `${s.colors} colors`),
  webp: (s) => String(s.quality),
  avif: (s) => String(s.quality),
}
/** The formats whose options are open. One alone always is. */
const opened = new Set()

function renderOptions() {
  const types = options.format === 'same' ? Object.keys(ENDINGS).filter((t) => items.some((it) => ENDINGS[t].includes(it.ext))) : [options.format]
  for (const g of document.querySelectorAll('[data-type]')) {
    const type = g.dataset.type
    const set = options.settings[type]
    g.hidden = !types.includes(type)
    const alone = types.length === 1
    const open = alone || opened.has(type)
    g.classList.toggle('open', open)
    g.classList.toggle('alone', alone)
    const head = g.firstElementChild
    for (const [k, v] of [['role', 'button'], ['tabindex', 0], ['aria-expanded', open]]) alone ? head.removeAttribute(k) : head.setAttribute(k, v)
    g.querySelector('.method-sum').textContent = open ? '' : SUMS[type](set)
    for (const x of g.querySelectorAll('[data-for]')) x.hidden = x.dataset.for !== set.encoder
  }
  $('see-through').hidden = options.format !== 'jpg'
  $('lossless-row').hidden = options.format === 'jpg'
  $('side-row').hidden = document.querySelector('.methods').hidden = isLossless()
  for (const x of document.querySelectorAll('[data-set]')) {
    const [type, key] = x.dataset.set.split('.')
    x.value = options.settings[type][key]
    if (x.type !== 'range') continue
    x.nextElementSibling.textContent = x.value
    x.style.setProperty('--at', `${((x.value - x.min) / (x.max - x.min)) * 100}%`)
  }
  for (const id of ['format', 'transparent', 'save']) $(id).value = options[id]
  for (const id of ['lossless', 'metadata']) $(id).checked = options[id]
  if (document.activeElement !== $('side')) $('side').value = options.side || ''
}

let timer = null
/** With other options every picture can be converted again, a replaced one from the file it has now. */
function requeue() {
  const again = current?.replaced
  for (const it of items) if (READABLE.includes(it.ext)) Object.assign(it, { state: 'waiting', replaced: false })
  if (again) select(current)
}

function changed(slow) {
  requeue()
  render()
  clearTimeout(timer)
  timer = setTimeout(() => {
    curio.plugin.settings.set({ values: options }).catch(() => {})
    preview()
  }, slow ? 250 : 0)
}
for (const id of ['format', 'transparent']) $(id).addEventListener('change', (e) => {
  options[id] = e.target.value
  changed()
})
$('save').addEventListener('change', (e) => {
  options.save = e.target.value
  curio.plugin.settings.set({ values: { save: options.save } }).catch(() => {})
})
for (const id of ['lossless', 'metadata']) $(id).addEventListener('change', (e) => {
  options[id] = e.target.checked
  changed()
})
$('side').addEventListener('input', (e) => {
  options.side = e.target.value ? Math.min(65500, Math.max(16, Math.round(Number(e.target.value)))) : 0
  changed(true)
})
for (const x of document.querySelectorAll('[data-set]')) x.addEventListener(x.type === 'range' ? 'input' : 'change', () => {
  const [type, key] = x.dataset.set.split('.')
  options.settings[type][key] = x.type === 'range' ? Number(x.value) : x.value
  changed(x.type === 'range')
})

for (const head of document.querySelectorAll('.method-head')) {
  const toggle = () => {
    const { type } = head.parentElement.dataset
    if (head.parentElement.classList.contains('alone')) return
    if (!opened.delete(type)) opened.add(type)
    renderOptions()
  }
  head.addEventListener('click', toggle)
  head.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    toggle()
  })
}

function setMode(mode) {
  options.mode = mode
  compare.setMode(mode)
  for (const b of $('mode').children) {
    b.classList.toggle('active', b.dataset.mode === mode)
    b.setAttribute('aria-pressed', b.dataset.mode === mode)
  }
}
$('mode').addEventListener('click', ({ target }) => {
  if (!target.dataset.mode) return
  setMode(target.dataset.mode)
  curio.plugin.settings.set({ values: { mode: options.mode } }).catch(() => {})
})

const ZOOMS = {
  full: { label: 'Actual size', icon: '<svg width="19" height="19" viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8.56 3.69a9 9 0 0 0-2.92 1.95M3.69 8.56A9 9 0 0 0 3 12m.69 3.44a9 9 0 0 0 1.95 2.92m2.92 1.95A9 9 0 0 0 12 21m3.44-.69a9 9 0 0 0 2.92-1.95m1.95-2.92A9 9 0 0 0 21 12m-.69-3.44a9 9 0 0 0-1.95-2.92m-2.92-1.95A9 9 0 0 0 12 3m-2 7l2-2v8"/></svg>' },
  fit: { label: 'Fit', icon: '<svg width="19" height="19" viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M16 4h4v4m-6 2l6-6M8 20H4v-4m0 4l6-6m6 6h4v-4m-6-2l6 6M8 4H4v4m0-4l6 6"/></svg>' },
}
compare.onDraw = () => {
  const next = compare.fitted ? 'full' : 'fit'
  if ($('zoom').dataset.to === next) return
  $('zoom').dataset.to = next
  $('zoom').innerHTML = ZOOMS[next].icon
  $('zoom').title = ZOOMS[next].label
  $('zoom').setAttribute('aria-label', ZOOMS[next].label)
}
$('zoom').addEventListener('click', () => compare[$('zoom').dataset.to]())
$('convert').addEventListener('click', convertAll)
$('stop').addEventListener('click', () => stopping?.abort())
$('clear').addEventListener('click', () => {
  items.forEach((it) => it.row?.remove())
  items = []
  select(null)
  render()
})
$('list').addEventListener('keydown', (e) => {
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
  if (step) select(items[Math.min(items.length - 1, Math.max(0, items.indexOf(current) + step))])
  else if (e.key === 'Delete' && current) remove(current)
  else return
  e.preventDefault()
})

curio.on('plugin.dragOver', ({ data }) => ($('drop').hidden = data?.x == null))
curio.on('plugin.drop', ({ data }) => {
  $('drop').hidden = true
  if (data.items?.length) add(data.items)
})

const saved = await curio.plugin.settings.get().catch(() => ({}))
for (const [k, v] of Object.entries(saved || {})) if (k in DEFAULTS) options[k] = k === 'settings' ? Object.fromEntries(Object.entries(DEFAULTS.settings).map(([t, d]) => [t, Object.fromEntries(Object.entries(d).map(([key, x]) => [key, v[t]?.[key] ?? x]))])) : v
setMode(options.mode)
render()
curio.on('plugin.run', ({ data }) => data?.items?.length && add(data.items))
