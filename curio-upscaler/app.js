import { Compare } from './js/compare.js'
import { readMetadata, typeOf } from './js/metadata.js'
import { FOLDER, modelOf, ownModels } from './js/models.js'
import { isAnimated, LONGEST_SIDE, pixels, seeThrough, TURNS, turnsItself } from './js/picture.js'
import { startWorker } from './js/start-worker.js'
import { Enlarged, isSlow, onSlow, stepOf } from './js/tiles.js'

const curio = Curio.connect()
const $ = (id) => document.getElementById(id)

const DEFAULTS = { scale: 2, model: 'photo', format: 'same', quality: 90, metadata: true, save: 'beside', mode: 'slider' }
const ENDINGS = { jpg: ['jpg', 'jpeg', 'jfif', 'jpe'], png: ['png', 'apng', 'gif', 'bmp'], webp: ['webp'], avif: ['avif'] }
const READABLE = Object.values(ENDINGS).flat()
/** What a picture may become, in pixels: four times a photo of 12 megapixels. More takes gigabytes of memory. */
const MOST_PIXELS = 200e6
/** Its encoder runs out of memory somewhere above 72 megapixels, and the web view has none of its own. */
const MOST_IN_AVIF = 64e6
const LONGEST = 16384
/** Up to this many tiles are enlarged for the view. With more in it the difference couldn't be seen anyway. */
const TILES_SHOWN = 96
const SKIPPED = { type: 'Not supported', animated: 'Animated, not supported', large: 'Too large for this size' }

const options = { ...DEFAULTS }
/** `{ id, name, ext, size, width, height, state, out, why }`: `state` is `waiting`, `working`, `done`, `skipped` or `failed`. */
let items = []
let current = null
let stopping = null
/** The chosen picture as read from its file: `{ id, bytes, from, image, alpha }`. */
let open = null
/** The same enlarged for the view, tile by tile. */
let enlarged = null
/** The models in the plugin's folder, those that turned out not to work, and how many times each one enlarges once that is known. */
let own = []
const useless = new Set()
const steps = new Map()

const compare = new Compare($('view'))
const sides = document.createElement('div')
sides.className = 'sides'
sides.innerHTML = '<span class="old"></span><span class="new"></span>'
$('view').append(sides)

const nameOf = (type) => (type === 'webp' ? 'WebP' : type.toUpperCase())
const local = (n, digits) => n.toLocaleString(document.documentElement.lang || undefined, digits)
const fmtSize = (n) => (n < 1024 * 1024 ? `${local(Math.max(1, Math.round(n / 1024)))} KB` : `${local(n / 1024 / 1024, { maximumFractionDigits: 1, minimumFractionDigits: 1 })} MB`)
const count = (n, one, many) => `${local(n)} ${n === 1 ? one : many}`
const typeFor = (it) => (options.format === 'same' ? Object.keys(ENDINGS).find((t) => ENDINGS[t].includes(it.ext)) : options.format)
/** Another file of the same name counts as another model. */
const idOf = (model) => `${model.key} ${model.size}`
/** The most the chosen model enlarges. */
const most = () => Math.min(4, steps.get(options.model) ?? 4)
/** The size chosen, or the largest the model can do. */
const scaleNow = () => Math.min(options.scale, most())
const tooLarge = ({ width, height }, type) => width * height * scaleNow() ** 2 > (type === 'avif' ? MOST_IN_AVIF : MOST_PIXELS) || Math.max(width, height) * scaleNow() > Math.min(LONGEST, LONGEST_SIDE[type])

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

const dims = (w, h) => `${local(w, { useGrouping: false })} × ${local(h, { useGrouping: false })}`

function line(it) {
  if (it.state === 'failed') return ['err', it.why]
  if (it.state === 'skipped') return ['', it.why]
  if (it.state === 'working') return ['', 'Working']
  if (it.state === 'done') return ['', `${nameOf(it.out.type)}, ${dims(it.out.width, it.out.height)}, ${fmtSize(it.out.size)}`]
  return ['', `${nameOf(it.ext)}, ${it.width ? `${dims(it.width, it.height)}, ` : ''}${fmtSize(it.size)}`]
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
  const [cls, text] = line(it)
  const sub = it.row.querySelector('.sub')
  sub.className = `ellipsis sub ${cls}`
  sub.textContent = sub.title = text
}

function render() {
  $('empty').hidden = !!items.length
  $('split').hidden = !items.length
  items.forEach(renderRow)
  const waiting = items.filter((it) => it.state === 'waiting')
  const done = items.filter((it) => it.state === 'done')
  const parts = []
  if (waiting.length) parts.push(count(waiting.length, 'picture', 'pictures'))
  if (done.length) parts.push(`${local(done.length)} done, ${fmtSize(done.reduce((n, it) => n + it.out.size, 0))}`)
  $('summary').textContent = parts.join('. ')
  $('clear').disabled = !items.length || !!stopping
  $('upscale').disabled = !waiting.length || !!stopping
  // what is being enlarged is saved as it was asked for
  document.querySelector('.tool-page-side').inert = !!stopping
  renderOptions()
}

// ---------------------------------------------------------------- reading

/** The picture of `it` as pixels, or `{ skipped }` with the reason. */
async function read(it, signal) {
  const { url } = await curio.item.fileUrl({ id: it.id })
  const res = await fetch(url, { signal })
  if (!res.ok) throw new Error('The file could not be read')
  const bytes = new Uint8Array(await res.arrayBuffer())
  const from = typeOf(bytes)
  if (!from) return { skipped: 'type' }
  if (isAnimated(bytes, from)) return { skipped: 'animated' }
  const { orientation } = await readMetadata(bytes, from)
  const turn = orientation in TURNS && !(await turnsItself(from)) ? orientation : 0
  const { image } = await pixels(bytes, from, 0, turn)
  return { id: it.id, url, bytes, from, image, turned: !!turn, alpha: from !== 'jpg' && seeThrough(image) !== 'none' }
}

/** The chosen model, ready to run. */
async function chosen() {
  const { model: key } = options
  try {
    const model = await modelOf(curio, key, stepOf)
    steps.set(key, model.step)
    return model
  } catch (e) {
    const it = own.find((m) => m.key === key)
    if (it) {
      if (!useless.has(idOf(it))) curio.ui.notify({ text: `${it.name}: ${e.message}`, kind: 'error' }).catch(() => {})
      useless.add(idOf(it))
      listModels()
    }
    throw e
  }
}
const enlarge = ({ image, alpha }, model) => new Enlarged(image, { model, scale: scaleNow(), alpha })

// ---------------------------------------------------------------- comparison

const newSide = (text) => (sides.querySelector('.new').textContent = text)
let choosing = null

async function select(it) {
  current = it || null
  items.forEach(renderRow)
  choosing?.abort()
  const mine = (choosing = new AbortController())
  drop()
  open = null
  if (!it) return
  it.row?.scrollIntoView({ block: 'nearest' })
  sides.querySelector('.old').textContent = `${nameOf(it.ext)}, ${it.width ? `${dims(it.width, it.height)}, ` : ''}${fmtSize(it.size)}`
  newSide('')
  compare.say('')
  compare.factor = scaleNow()
  const readable = READABLE.includes(it.ext)
  try {
    const { url } = readable ? await curio.item.fileUrl({ id: it.id }) : await curio.item.previewUrl({ id: it.id, size: 2048 })
    if (mine.signal.aborted) return
    await compare.showBefore(url)
    if (mine.signal.aborted || !readable || it.replaced) return
    const picture = await read(it, mine.signal)
    if (mine.signal.aborted) return
    if (picture.skipped) return newSide(SKIPPED[picture.skipped])
    if (picture.turned) {
      // Curio's own preview is upright, but may be smaller
      await compare.showBefore((await curio.item.previewUrl({ id: it.id, size: 4096 })).url)
      if (mine.signal.aborted) return
      compare.size = { w: picture.image.width, h: picture.image.height }
      compare.fit()
    }
    open = picture
    await preview()
  } catch (e) {
    if (!mine.signal.aborted) newSide(e.message)
  }
}

let showing = null
function drop() {
  showing?.abort()
  showing = null
  enlarged?.close()
  enlarged = null
  compare.clearAfter()
}

let previews = 0
/** Starts the enlarged side for the options as they are now. */
async function preview() {
  drop()
  const turn = ++previews
  if (!open || stopping || current?.replaced) return
  const { image } = open
  const slow = setTimeout(() => compare.say('Loading the model'), 300)
  let model
  try {
    model = await chosen()
  } catch (e) {
    if (turn === previews) newSide(e.message)
    return
  } finally {
    clearTimeout(slow)
    if (turn === previews) compare.say('')
  }
  if (turn !== previews || stopping || open?.image !== image) return
  renderOptions()
  if (compare.factor !== scaleNow()) {
    compare.factor = scaleNow()
    if (compare.fitted) compare.fit()
  }
  if (tooLarge(image, typeFor(current))) return newSide(SKIPPED.large)
  enlarged = enlarge(open, model)
  const mine = enlarged
  showSize()
  const { img } = compare.before
  compare.showPainted((ctx, { x, y, scale }) => {
    ctx.imageSmoothingQuality = 'high'
    // the original where nothing is enlarged yet
    ctx.drawImage(img, x, y, image.width * scale, image.height * scale)
    for (const n of [...mine.shown.keys()].sort((a, b) => a - b)) {
      const { bitmap } = mine.shown.get(n)
      const p = mine.piece(n)
      const [left, top, right, bottom] = [x + p.x * scale, y + p.y * scale, x + (p.x + p.w) * scale, y + (p.y + p.h) * scale].map(Math.round)
      if (right < 0 || bottom < 0 || left > ctx.canvas.width || top > ctx.canvas.height) continue
      if (mine.alpha) ctx.clearRect(left, top, right - left, bottom - top)
      ctx.drawImage(bitmap, left, top, right - left, bottom - top)
    }
  })
  look()
}

/** The size of the enlarged side, and the processor when it does the work, as that takes about 25 times as long. */
async function showSize() {
  const mine = enlarged
  if (!mine) return
  const slow = await isSlow(mine.model)
  if (mine === enlarged) newSide(dims(mine.width, mine.height) + (slow ? ', on the processor' : ''))
}
onSlow(showSize)

/** The tiles in view, those in the middle first. */
function inView() {
  const { w, h } = compare.room
  const { x, y, scale } = compare
  const away = (p) => Math.hypot(x + (p.x + p.w / 2) * scale - w / 2, y + (p.y + p.h / 2) * scale - h / 2)
  const seen = []
  for (let n = 0; n < enlarged.count; n++) {
    const p = enlarged.piece(n)
    if (x + (p.x + p.w) * scale > 0 && y + (p.y + p.h) * scale > 0 && x + p.x * scale < w && y + p.y * scale < h) seen.push({ n, away: away(p) })
  }
  return seen.sort((a, b) => a.away - b.away).map((t) => t.n)
}

/** Enlarges what is in view and isn't yet. */
async function look() {
  if (!enlarged || stopping) return
  const mine = enlarged
  const seen = inView()
  const missing = seen.filter((n) => !mine.shown.has(n))
  showing?.abort()
  showing = null
  if (!missing.length) return compare.say('')
  if (seen.length > TILES_SHOWN) return compare.say('Zoom in to compare')
  const { signal } = (showing = new AbortController())
  const shown = new Set(seen)
  for (const [n, { bitmap }] of mine.shown) if (mine.shown.size + missing.length > 1.5 * TILES_SHOWN && !shown.has(n)) {
    bitmap.close()
    mine.shown.delete(n)
  }
  const slow = setTimeout(() => compare.say('Working'), 300)
  try {
    await Promise.all(missing.map(async (n) => {
      await mine.show(n, signal)
      if (mine === enlarged) compare.draw()
      else mine.close()
    }))
    if (!signal.aborted) compare.say('')
  } catch (e) {
    if (signal.aborted) return
    compare.say('')
    newSide(e.message)
  } finally {
    clearTimeout(slow)
  }
}

// ---------------------------------------------------------------- enlarging

/** The worker that makes the files, or nothing where a worker can't start. */
const startWriter = () => new Promise((resolve) => {
  try {
    const worker = startWorker(new URL('./js/file-worker.js', import.meta.url))
    worker.onmessage = () => resolve(worker)
    worker.onerror = () => resolve(null)
  } catch {
    resolve(null)
  }
})
let writer = null
async function fileOf(task) {
  const worker = await (writer ??= startWriter())
  if (!worker) return (await import('./js/file.js')).fileOf(task)
  const out = await new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) => resolve(data)
    worker.onerror = (e) => {
      worker.terminate()
      writer = null
      reject(new Error(e.message || 'The file could not be made'))
    }
    worker.postMessage(task, [task.image.data.buffer])
  })
  if (out.error) throw new Error(out.error)
  return out
}

/** Where the new file of `it` goes, asked for before the work, as not every one may be replaced. */
async function placeFor(it, type) {
  const stem = it.name.toLowerCase().endsWith(`.${it.ext}`) ? it.name.slice(0, -it.ext.length - 1) : it.name
  const ending = type === typeFor({ ext: it.ext }) && ENDINGS[type].includes(it.ext) && !['gif', 'bmp', 'apng'].includes(it.ext) ? it.ext : type
  const name = `${stem}${options.save === 'beside' ? ` ${scaleNow()}x` : ''}.${ending}`
  return { name, ext: ending, url: (await curio.item.writeUrl({ id: it.id, mode: options.save, name })).url }
}

async function save(it, { url, name, ext }, { bytes, type, width, height }) {
  const res = await fetch(url, { method: 'PUT', body: new Blob([bytes]) })
  const reply = await res.json().catch(() => null)
  if (!res.ok || reply?.error) throw new Error(reply?.error?.message ?? 'The file could not be saved')
  const size = bytes.length
  Object.assign(it, { state: 'done', out: { size, type, width, height } })
  if (options.save === 'replace') Object.assign(it, { replaced: true, name, ext, size, width, height })
}

/** Back to the comparison after a batch, or when there is none after all. */
function backToView() {
  stopping = null
  $('working').hidden = true
  render()
  if (enlarged) look()
  else preview()
}

async function upscaleAll() {
  const list = items.filter((it) => it.state === 'waiting')
  const { signal } = (stopping = new AbortController())
  previews++
  showing?.abort()
  compare.say('')
  render()
  if (options.save === 'replace') {
    const { ok } = await curio.ui.confirm({ title: `Replace ${count(list.length, 'picture', 'pictures')}?`, body: 'The original files go to the Recycle Bin.', okLabel: 'Replace' }).catch(() => ({}))
    if (!ok) return backToView()
  }
  let ended = 0
  const progress = (part = 0) => {
    $('working-text').textContent = `${local(ended)} of ${local(list.length)}`
    $('working-fill').style.width = `${((ended + part) / list.length) * 100}%`
  }
  $('working').hidden = false
  const left = new Set()
  for (const it of list) {
    progress()
    if (signal.aborted) break
    // taken off the list meanwhile
    if (!items.includes(it)) {
      ended++
      continue
    }
    it.state = 'working'
    renderRow(it)
    let mine = null
    try {
      const model = await chosen()
      const picture = open?.id === it.id ? open : await read(it, signal)
      const type = typeFor(it)
      const skipped = picture.skipped || (tooLarge(picture.image, type) && 'large')
      if (skipped) Object.assign(it, { state: 'skipped', why: SKIPPED[skipped] })
      else {
        const place = await placeFor(it, type)
        mine = open?.id === it.id && enlarged ? enlarged : enlarge(picture, model)
        const { width, height } = mine
        const data = await mine.all((part) => progress(part * 0.95), signal)
        const out = await fileOf({ image: { data, width, height }, type, quality: options.quality, alpha: picture.alpha, original: options.metadata ? picture.bytes : null, from: picture.from })
        signal.throwIfAborted()
        await save(it, place, { ...out, type, width, height })
        out.left.forEach((x) => left.add(x))
      }
    } catch (e) {
      Object.assign(it, signal.aborted ? { state: 'waiting' } : { state: 'failed', why: e.message })
    }
    if (mine !== enlarged) mine?.close()
    if (it.state !== 'waiting') ended++
    renderRow(it)
  }
  // it keeps the memory of the largest picture
  writer?.then((worker) => worker?.terminate())
  writer = null
  backToView()
  if (current?.state === 'done') newSide(line(current)[1])
  if (left.size) curio.ui.notify({ text: `Some metadata was too large for the format and was left out: ${[...left].join(', ')}`, kind: 'info' }).catch(() => {})
}

// ---------------------------------------------------------------- options

function renderOptions() {
  for (const b of $('scale').children) {
    const on = Number(b.dataset.scale) === scaleNow()
    b.classList.toggle('active', on)
    b.setAttribute('aria-pressed', on)
    b.disabled = Number(b.dataset.scale) > most()
  }
  for (const id of ['model', 'format', 'save']) $(id).value = options[id]
  $('model').title = $('model').selectedOptions[0]?.textContent ?? ''
  $('metadata').checked = options.metadata
  const x = $('quality')
  x.value = options.quality
  x.nextElementSibling.textContent = x.value
  x.style.setProperty('--at', `${((x.value - x.min) / (x.max - x.min)) * 100}%`)
  const types = options.format === 'same' ? items.map(typeFor) : [options.format]
  $('quality-row').hidden = types.length > 0 && types.every((t) => !t || t === 'png')
}

/** With other options every picture can be enlarged again, a replaced one from the file it has now. */
function requeue() {
  const again = current?.replaced
  for (const it of items) if (READABLE.includes(it.ext)) Object.assign(it, { state: 'waiting', replaced: false })
  if (again) select(current)
}

let timer = null
/** `seen` says that the enlarged picture looks different now. */
function changed(seen) {
  requeue()
  render()
  clearTimeout(timer)
  timer = setTimeout(() => curio.plugin.settings.set({ values: options }).catch(() => {}), 250)
  if (!seen || !current) return
  compare.factor = scaleNow()
  if (compare.fitted) compare.fit()
  preview()
}

/** Lists the models in the plugin's folder, where they may come and go while the window is open. */
async function listModels() {
  const now = (await ownModels(curio).catch(() => [])).filter((m) => !useless.has(idOf(m)))
  if (stopping || JSON.stringify(now) === JSON.stringify(own)) return
  own = now
  for (const x of $('model').querySelectorAll('hr, [value^="own:"]')) x.remove()
  if (own.length) $('model').append(document.createElement('hr'), ...own.map((m) => Object.assign(document.createElement('option'), { value: m.key, textContent: m.name })))
  if (options.model.startsWith('own:') && !own.some((m) => m.key === options.model)) {
    options.model = DEFAULTS.model
    changed(true)
  } else renderOptions()
}
let listing = null
// on another device the folder can't be opened, and its pages have no origin
if (self.origin === 'null') $('folder').parentElement.remove()
$('folder')?.addEventListener('click', async () => {
  try {
    await curio.plugin.data.reveal({ folder: FOLDER })
    listing ??= setInterval(listModels, 2000)
  } catch (e) {
    curio.ui.notify({ text: e.message, kind: 'error' }).catch(() => {})
  }
})
window.addEventListener('focus', listModels)
$('scale').addEventListener('click', ({ target }) => {
  if (!target.dataset.scale) return
  options.scale = Number(target.dataset.scale)
  changed(true)
})
for (const id of ['model', 'format']) $(id).addEventListener('change', (e) => {
  options[id] = e.target.value
  changed(id === 'model' || !enlarged)
})
$('save').addEventListener('change', (e) => {
  options.save = e.target.value
  curio.plugin.settings.set({ values: { save: options.save } }).catch(() => {})
})
$('metadata').addEventListener('change', (e) => {
  options.metadata = e.target.checked
  changed()
})
$('quality').addEventListener('input', (e) => {
  options.quality = Number(e.target.value)
  changed()
})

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
let settled = null
let seenAt = ''
compare.onDraw = () => {
  const at = [compare.x, compare.y, compare.scale, compare.room.w, compare.room.h].join()
  if (at !== seenAt) {
    seenAt = at
    clearTimeout(settled)
    settled = setTimeout(look, 150)
  }
  const next = compare.fitted ? 'full' : 'fit'
  if ($('zoom').dataset.to === next) return
  $('zoom').dataset.to = next
  $('zoom').innerHTML = ZOOMS[next].icon
  $('zoom').title = ZOOMS[next].label
  $('zoom').setAttribute('aria-label', ZOOMS[next].label)
}
$('zoom').addEventListener('click', () => compare[$('zoom').dataset.to]())
$('upscale').addEventListener('click', upscaleAll)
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
for (const [k, v] of Object.entries(saved || {})) if (k in DEFAULTS) options[k] = v
if (!options.model.startsWith('own:') && ![...$('model').options].some((o) => o.value === options.model)) options.model = DEFAULTS.model
setMode(options.mode)
await listModels()
render()
curio.on('plugin.run', ({ data }) => data?.items?.length && add(data.items))
