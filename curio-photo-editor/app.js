import { applied, BUILT_IN } from './js/presets.js'
import { curve, slider, wheel } from './js/controls.js'
import { Cropper, fitsInside, largest, make, nearest, RATIOS, ratioOf, Stage } from './js/stage.js'
import { Engine, fillUnseen } from './js/engine.js'
import { Histogram } from './js/histogram.js'
import { icon } from './js/icons.js'
import { readMetadata, typeOf } from './js/metadata.js'
import { isAnimated, LONGEST_SIDE, pixels, seeThrough, TURNS, turnsItself } from './js/picture.js'
import { changedIn, CHANNELS, clean, COLORS, copy, defaults, neutral, resetPart, same, SLIDERS, untouched, WHEELS, WHOLE } from './js/settings.js'
import { startWorker } from './js/start-worker.js'

const curio = Curio.connect()
const $ = (id) => document.getElementById(id)

const PREVIEW_SIDE = 8192
const LOOK_SIDE = 220
const STEPS_KEPT = 200
/** What the file is saved as when it keeps its format, by the extension it has. Anything else becomes a JPG. */
const KEEPS = { jpg: 'jpg', jpeg: 'jpg', jfif: 'jpg', jpe: 'jpg', png: 'png', apng: 'png', gif: 'png', bmp: 'png', webp: 'webp', avif: 'avif' }
/** Read here but saved as a PNG, so such a file gets another extension. */
const READ_ONLY = ['gif', 'bmp']
/** The type a file with this extension can be saved as without getting another one, or nothing. */
const writes = ({ ext }) => (READ_ONLY.includes(ext.toLowerCase()) ? null : KEEPS[ext.toLowerCase()])
const FORMATS = [['same', 'Same as original'], ['jpg', 'JPG'], ['png', 'PNG'], ['webp', 'WebP'], ['avif', 'AVIF']]
const SAVES = [['version', 'New version'], ['beside', 'New asset'], ['replace', 'Over the original']]
const VERSION_SAVES = [['update', 'This version'], ['version', 'New version'], ['beside', 'New asset']]
const options = { save: 'version', versionSave: 'update', format: 'same', quality: 92, metadata: true, mode: 'edited', histogram: 'rgb' }
let ownLooks = []

/** The pictures the window was opened with, and which of them is shown. */
let ids = []
let current = 0
/** The open picture: `{ id, ext, bytes, from, alpha, width, height, full }` of the file its pixels come from, where `full` is the size it has when it is too large to be edited in it, then the asset's `main` file, its `original` and the other `versions`, and `version` with the settings it was `saved` with when one of those is open. */
let open = null
let settings = defaults()
let steps = [copy(settings)]
let step = 0
let histogram = null

/** The name of a file or asset without its extension, which most of Curio's names end in. */
const stem = ({ name, ext }) => (name.toLowerCase().endsWith(`.${ext.toLowerCase()}`) ? name.slice(0, -ext.length - 1) : name)
const complain = (e) => curio.ui.notify({ text: e.message || String(e), kind: 'error' }).catch(() => {})
const sized = (w, h) => `${w} × ${h}`

const stage = new Stage($('stage'))
let engine
try {
  engine = new Engine(stage.canvas)
} catch (e) {
  complain(e)
  throw e
}

// ---------------------------------------------------------------- reading

// the last picture asked for, and the last that opened: nothing is saved between the two
let opening = 0
let opened = 0
/** Opens an asset, or one of the versions grouped into it. A version made here opens as the picture it was made from, with its settings. */
async function show(id, wanted = null, afresh = true) {
  const mine = ++opening
  saveButton.disabled = true
  // a file is made from the picture that is open
  await saving
  await keep()
  if (mine !== opening) return
  stage.say('')
  const slow = setTimeout(() => mine === opening && stage.say('Opening'), 250)
  try {
    const group = await groupOf(id)
    const { files, original } = group
    const file = files.find((f) => f.id === (wanted ?? group.main)) ?? original
    const source = file.of ? files.find((f) => f.id === file.of) : file
    const picture = !afresh && open?.id === source.id ? null : await read(source)
    if (mine !== opening) return
    opened = mine
    if (picture) {
      engine.load(picture.image)
      delete picture.image
      lookPictures.clear()
    }
    open = { ...(picture ? { id: source.id, ...picture } : open), ...grouped(group), version: file === original ? null : file, file: file.name, saved: file.of ? clean(file.settings) : defaults() }
    settings = file.draft ? clean(file.draft) : copy(open.saved)
    if (!fitsInside(settings.crop, open.width, open.height)) settings.crop = { ...WHOLE }
    steps = [copy(settings)]
    step = 0
    stage.open(engine, open)
    named()
    refresh()
  } catch (e) {
    if (mine !== opening) return
    open = null
    engine.unload()
    stage.close()
    $('name').textContent = ''
    histogramView.show((histogram = null))
    pages[page].show()
    complain(e)
  } finally {
    clearTimeout(slow)
    if (mine === opening) stage.say('')
  }
}
const named = () => ($('name').textContent = ids.length > 1 ? `${open.file}, ${current + 1} of ${ids.length}` : open.file)

/** What is kept for a file: for one made here the settings it was saved with, the file it was made from and the asset's original, and for each the changes that were not saved. */
const stateOf = ({ of, first, draft }, settings) => (of ? { settings, of, first, ...(draft && { draft }) } : draft ? { settings: draft } : null)

/** The files of an asset that are versions of one picture: the main one and those grouped into it as versions. `of` is the file one was made from here, missing for the original and for a version from elsewhere. `draft` are changes that were not saved. */
async function groupOf(id) {
  let it = await curio.item.get({ id })
  if (it.partOf) it = await curio.item.get({ id: it.partOf })
  if (it.kind !== 'image') throw new Error('Only pictures can be edited')
  const all = [{ id: it.id, name: it.fileName ?? it.name, ext: it.ext }, ...(Array.isArray(it.parts) ? it.parts : []).filter((p) => p.role === 'version' && p.status === 'Available')]
  const kept = await curio.plugin.itemState.getMany({ ids: all.map((f) => f.id) }).catch(() => ({}))
  const made = (f) => {
    const of = kept[f.id]?.of
    return of && of !== f.id && all.some((x) => x.id === of && !kept[x.id]?.of) ? of : undefined
  }
  const files = all.map((f) => {
    const { of, first, settings, draft } = kept[f.id] ?? {}
    return made(f) ? { ...f, of, first, settings, draft } : { ...f, draft: of ? undefined : settings }
  })
  const original = files.find((f) => files.some((x) => x.first === f.id)) ?? files.find((f) => files.some((x) => x.of === f.id)) ?? files.find((f) => !f.of)
  return { main: it.id, files, original }
}
const grouped = ({ main, files, original }) => ({ main, original, versions: files.filter((f) => f !== original).sort((a, b) => stem(a).localeCompare(stem(b), undefined, { numeric: true })) })

const fileAt = async (url) => {
  const res = await fetch(url)
  if (!res.ok) throw new Error('The file could not be read')
  return new Uint8Array(await res.arrayBuffer())
}

/** The pixels of a picture. What the web view can't read comes from Curio's preview of it. */
async function read(it) {
  let from = null
  let bytes = null
  // a HEIC is only read for its metadata, which it keeps as an AVIF does
  const heic = /^hei[cf]$/i.test(it.ext)
  if (it.ext.toLowerCase() in KEEPS || heic) {
    bytes = await fileAt((await curio.item.fileUrl({ id: it.id })).url)
    from = typeOf(bytes)
    if (from && isAnimated(bytes, from)) throw new Error('Animated pictures can\'t be edited')
  }
  const limited = !from
  const shown = limited ? await fileAt((await curio.item.previewUrl({ id: it.id, size: PREVIEW_SIDE })).url) : bytes
  const type = limited ? typeOf(shown) : from
  if (!type) throw new Error('This picture can\'t be read')
  const { orientation } = await readMetadata(shown, type)
  const turn = orientation in TURNS && !(await turnsItself(type)) ? orientation : 0
  const { image, scaled } = await pixels(shown, type, engine.longest, turn)
  const alpha = type !== 'jpg' && seeThrough(image) !== 'none'
  if (alpha) fillUnseen(image)
  const { width, height } = image
  const real = limited || scaled ? await curio.item.get({ id: it.id }) : image
  // the preview of a RAW lacks a few pixels at the edges
  const full = Math.max(real.width, real.height) > 1.05 * Math.max(width, height) ? sized(real.width, real.height) : null
  return { image, ext: it.ext, bytes: limited && !heic ? null : bytes, from: from ?? 'avif', width, height, full, alpha }
}

// ---------------------------------------------------------------- settings

/** Changes the settings. A step that can be undone is made at the end of a drag. */
function change(edit, done = true, { keepsLook = false } = {}) {
  if (!open) return
  edit(settings)
  if (!keepsLook) settings.look = null
  if (done) {
    if (!same(settings, steps[step])) {
      steps = [...steps.slice(Math.max(0, step + 1 - STEPS_KEPT), step + 1), copy(settings)]
      step = steps.length - 1
    }
    keepSoon()
    refresh()
  } else redraw()
}

function go(to) {
  if (!open || to < 0 || to >= steps.length) return
  step = to
  settings = copy(steps[step])
  keepSoon()
  refresh()
}

/** The settings of the picture as it was, cropped the same so both can be compared. */
const untreated = () => ({ ...defaults(), crop: settings.crop })

let counting = null
function redraw() {
  if (!open) return
  stage.set(settings, untreated())
  cropper.draw()
  counting ??= setTimeout(() => {
    counting = null
    if (!engine.picture) return
    histogram = engine.histogram(settings)
    histogramView.show(histogram)
    if (tab === 'curve') pages.adjust.show()
  }, 80)
}

function refresh() {
  redraw()
  $('undo').disabled = !open || step === 0
  $('redo').disabled = !open || step === steps.length - 1
  for (const [k, b] of Object.entries(tabs)) b.classList.toggle('changed', changedIn(settings, k))
  rail.crop.classList.toggle('changed', changedIn(settings, 'crop'))
  rail.adjust.classList.toggle('changed', !untouched({ ...settings, crop: { ...WHOLE } }))
  pages[page].show()
}

let keeping = null
function keepSoon() {
  clearTimeout(keeping)
  // hardly later, as nothing can be kept once the window closes
  keeping = setTimeout(keep, 50)
}
/** Keeps the settings with the picture, so they are there when it is opened again. While it is saved this waits, as they may belong to another file then. */
async function keep() {
  if (!keeping || !open || saving) return
  clearTimeout(keeping)
  keeping = null
  const { version, original, saved } = open
  const file = version ?? original
  file.draft = same(settings, saved) ? undefined : copy(settings)
  await curio.plugin.itemState.set({ id: file.id, value: stateOf(file, saved) }).catch(() => {})
}
window.addEventListener('pagehide', keep)

const saveOptions = () => curio.plugin.settings.set({ values: { ...options, looks: ownLooks } }).catch(() => {})

// ---------------------------------------------------------------- panels

const pages = {}
const rail = {}
const tabs = {}
let page = 'adjust'
let tab = 'light'
const button = (parent, cls, name, text, click) => {
  const b = make('button', cls, parent, { type: 'button', innerHTML: name ? icon(name) : '' })
  if (text && cls !== 'icon-btn') b.append(text)
  else if (text) Object.assign(b, { title: text, ariaLabel: text })
  b.addEventListener('click', click)
  return b
}

for (const [k, name] of [['adjust', 'Adjust'], ['crop', 'Crop'], ['presets', 'Presets'], ['versions', 'Versions'], ['save', 'Save']]) {
  rail[k] = make('button', '', $('rail'), { type: 'button', role: 'tab', innerHTML: `${icon(k, 22)}<span>${name}</span>` })
  rail[k].addEventListener('click', () => turnTo(k))
  const el = make('div', 'sheet', $('panel'), { hidden: true, role: 'tabpanel' })
  pages[k] = { el, show() {} }
}
function turnTo(to) {
  page = to
  for (const k of Object.keys(pages)) {
    pages[k].el.hidden = k !== to
    rail[k].setAttribute('aria-selected', k === to)
  }
  picking(false)
  stage.setCropping(to === 'crop')
  cropper.draw()
  pages[to].show()
}

// adjust: the histogram, then a tab for each kind of setting
const fixed = make('div', 'fixed', pages.adjust.el)
const histogramHead = make('div', 'head', fixed)
make('span', '', histogramHead, { textContent: 'Histogram' })
const histogramButton = button(histogramHead, 'icon-btn', 'presets', 'Show luminance', () => {
  options.histogram = options.histogram === 'luma' ? 'rgb' : 'luma'
  histogramMode()
  saveOptions()
})
const histogramView = new Histogram(fixed, options.histogram)
function histogramMode() {
  const luma = options.histogram === 'luma'
  Object.assign(histogramButton, { title: luma ? 'Show RGB' : 'Show luminance', ariaLabel: luma ? 'Show RGB' : 'Show luminance' })
  histogramView.setMode(options.histogram)
}
const tabRow = make('div', 'tabs', fixed, { role: 'tablist' })
const sheets = {}
const TABS = [['light', 'Light'], ['color', 'Color'], ['curve', 'Curve'], ['mixer', 'Color mixer'], ['grading', 'Color grading'], ['detail', 'Detail'], ['effects', 'Effects']]
for (const [k, name] of TABS) {
  tabs[k] = make('button', '', tabRow, { type: 'button', role: 'tab', title: name, ariaLabel: name, innerHTML: icon(k, 20) })
  tabs[k].addEventListener('click', () => turnTab(k))
  const el = make('div', 'page-of', pages.adjust.el, { hidden: true })
  const head = make('div', 'head', el)
  make('span', '', head, { textContent: name })
  sheets[k] = { el, head, parts: [] }
  if (k === 'light') button(head, 'btn small', 'auto', 'Auto', auto)
  sheets[k].reset = button(head, 'icon-btn', 'reset', 'Reset', () => change((s) => resetPart(s, k)))
}
function turnTab(to) {
  tab = to
  picking(false)
  for (const k of Object.keys(tabs)) {
    sheets[k].el.hidden = k !== to
    tabs[k].setAttribute('aria-selected', k === to)
  }
  pages.adjust.show()
}
pages.adjust.show = () => {
  for (const p of sheets[tab].parts) p.show()
  sheets[tab].reset.disabled = !changedIn(settings, tab)
}

const TRACKS = {
  temperature: 'linear-gradient(to right, #4a7fd6, var(--surface-3), #d9a53c)',
  tint: 'linear-gradient(to right, #4c9c55, var(--surface-3), #b957a8)',
  saturation: 'linear-gradient(to right, #888, #c0564e, #c9a43e, #58a45c, #4b86c9)',
}
for (const [k, list] of Object.entries(SLIDERS)) {
  if (k === 'color') {
    const row = make('div', 'buttons', sheets.color.el)
    const pickButton = button(row, 'btn', 'picker', 'Pick a grey', () => picking(!stage.pick))
    const greyButton = button(row, 'btn', null, 'Black and white', () => change((s) => (s.grey = !s.grey)))
    sheets.color.parts.push({ show: () => {
      pickButton.classList.toggle('primary', !!stage.pick)
      greyButton.classList.toggle('primary', settings.grey)
    } })
  }
  for (const s of list) sheets[k].parts.push(slider(sheets[k].el, { ...s, track: TRACKS[s.key] }, () => settings[s.key], (v, done) => change((all) => (all[s.key] = v), done)))
}

/** Picks a place that should be grey, for the balance of the colors. */
function picking(on) {
  stage.pick = on ? (place) => {
    const [temperature, tint] = neutral(engine.colorAt(place))
    picking(false)
    change((s) => Object.assign(s, { temperature, tint }))
  } : null
  $('stage').classList.toggle('picking', on)
  for (const p of sheets.color.parts) p.show()
}

const rounded = (v, steps) => Math.round(v * steps) / steps
let channel = 'all'
const segments = (parent, list, read, choose) => {
  const seg = make('div', 'seg wide', parent, { role: 'group' })
  const all = list.map(([k, name]) => {
    const b = make('button', 'seg-btn', seg, { type: 'button', textContent: name })
    b.addEventListener('click', () => choose(k))
    return [k, b]
  })
  return { show: () => all.forEach(([k, b]) => {
    b.classList.toggle('active', k === read())
    b.setAttribute('aria-pressed', k === read())
  }) }
}
sheets.curve.parts.push(segments(sheets.curve.el, CHANNELS, () => channel, (k) => {
  channel = k
  pages.adjust.show()
}))
sheets.curve.parts.push(curve(sheets.curve.el, () => ({ points: settings.curve[channel], color: { red: '#d8574c', green: '#4fae62', blue: '#5b8def' }[channel], histogram }), (points, done) => change((s) => (s.curve[channel] = points.map((p) => p.map((v) => rounded(v, 1e3)))), done)))

let quality = 0
const QUALITIES = [[0, 'Hue'], [1, 'Saturation'], [2, 'Lightness']]
sheets.mixer.parts.push(segments(sheets.mixer.el, QUALITIES, () => quality, (k) => {
  quality = k
  pages.adjust.show()
}))
for (const [k, name, hue] of COLORS) {
  const el = make('div', '', sheets.mixer.el)
  const row = slider(el, { name, min: -100, max: 100, step: 1 }, () => settings.mixer[k][quality], (v, done) => change((s) => (s.mixer[k][quality] = v), done))
  sheets.mixer.parts.push({ show: () => {
    const c = (h, s, l) => `hsl(${h} ${s}% ${l}%)`
    const track = [[c(hue - 35, 60, 50), c(hue, 60, 50), c(hue + 35, 60, 50)], [c(hue, 5, 50), c(hue, 45, 50), c(hue, 85, 50)], [c(hue, 55, 18), c(hue, 55, 48), c(hue, 55, 80)]][quality]
    el.querySelector('[type=range]').style.setProperty('--track', `linear-gradient(to right, ${track})`)
    row.show()
  } })
}

const wheelsBox = make('div', 'wheels', sheets.grading.el)
for (const [k, name] of [WHEELS[1], WHEELS[0], WHEELS[2]]) {
  const el = make('div', '', wheelsBox)
  sheets.grading.parts.push(wheel(el, name, () => settings.grading[k], ([hue, strength], done) => change((s) => (s.grading[k] = [hue, strength, s.grading[k][2]]), done)))
  make('span', '', el, { textContent: name })
}
for (const [k, name] of WHEELS) sheets.grading.parts.push(slider(sheets.grading.el, { name: `${name}, lightness`, min: -100, max: 100, step: 1 }, () => settings.grading[k][2], (v, done) => change((s) => (s.grading[k][2] = v), done)))
sheets.grading.parts.push(slider(sheets.grading.el, { name: 'Balance', min: -100, max: 100, step: 1 }, () => settings.gradingBalance, (v, done) => change((s) => (s.gradingBalance = v), done)))

/** Sets light from how it is spread in the picture: an even middle, and white and black near the ends. */
function auto() {
  if (!open) return
  const c = engine.histogram(untreated())
  const at = (part) => {
    let sum = 0
    for (let i = 0; i < 256; i++) if ((sum += c.luma[i]) >= c.total * part) return i / 255
    return 1
  }
  const [low, dark, middle, bright, high] = [at(0.005), at(0.15), at(0.5), at(0.85), at(0.995)]
  const keepIn = (v, a, b) => Math.round(Math.min(b, Math.max(a, v)))
  const exposure = Math.min(1.5, Math.max(-1, Math.log2((0.45 / Math.max(middle, 0.05)) ** 2.2) * 0.4))
  change((s) => Object.assign(s, {
    exposure: Math.round(exposure * 20) / 20,
    whites: keepIn(((0.97 - high) / 0.2) * 100, -20, 60),
    blacks: keepIn(((0.02 - low) / 0.15) * 100, -60, 20),
    highlights: keepIn((0.72 - bright) * 130, -50, 0),
    shadows: keepIn((0.2 - dark) * 160, 0, 40),
    contrast: keepIn((0.5 - (bright - dark)) * 60, 0, 25),
    vibrance: 12,
  }))
}

// crop
const cropPage = make('div', 'page-of', pages.crop.el)
const cropHead = make('div', 'head', cropPage)
make('span', '', cropHead, { textContent: 'Crop' })
const cropReset = button(cropHead, 'icon-btn', 'reset', 'Reset', () => change((s) => (s.crop = { ...WHOLE })))
const ratioField = make('label', 'setting', cropPage)
make('span', '', ratioField, { textContent: 'Ratio' })
const ratioSelect = make('select', 'select', ratioField)
for (const [k, name] of RATIOS) ratioSelect.add(new Option(name, k))
const cropped = (edit) => (s) => {
  const next = { ...s.crop }
  edit(next)
  s.crop = tidy(next)
}
const tidy = (c) => ({ ...c, ...Object.fromEntries(['x', 'y', 'w', 'h'].map((k) => [k, rounded(c[k], 1e5)])) })
ratioSelect.addEventListener('change', () => change(cropped((c) => {
  c.ratio = ratioSelect.value
  if (ratioOf(c, open.width, open.height)) Object.assign(c, largest(c, open.width, open.height))
}), true, { keepsLook: true }))
let straightening = null
const angleSlider = slider(cropPage, { name: 'Straighten', min: -45, max: 45, step: 0.1 }, () => settings.crop.angle, (v, done) => {
  // from the crop as it was before the drag, so that going back gives back what was cut off
  straightening ??= { ...settings.crop }
  const from = straightening
  const inside = (c) => fitsInside(c, open.width, open.height)
  const middle = { x: from.x + from.w / 2, y: from.y + from.h / 2 }
  const centered = Math.hypot(middle.x - 0.5, middle.y - 0.5) < 0.001
  change(cropped((c) => {
    Object.assign(c, from, { angle: v })
    // a part chosen elsewhere in the picture stays there and gets smaller
    const smaller = inside(c) ? c : nearest({ ...c, ...middle, w: 0, h: 0 }, c, inside)
    if (smaller.w < 0.01 || (centered && from.angle && !inside({ ...from, w: from.w * 1.01, h: from.h * 1.01 }))) Object.assign(c, largest({ ...c, x: 0.5 - c.w / 2, y: 0.5 - c.h / 2 }, open.width, open.height))
    else Object.assign(c, smaller)
  }), done, { keepsLook: true })
  if (done) straightening = null
})
const turned = (by) => change(cropped((c) => {
  // the part kept turns with the picture, which is turned before it is flipped
  const { x, y, w, h } = c
  Object.assign(c, by > 0 ? { x: 1 - y - h, y: x } : { x: y, y: 1 - x - w }, { w: h, h: w, turns: (c.turns + (c.mirrored ? -by : by) + 4) % 4 })
  if (c.ratio.includes(':')) {
    const other = c.ratio.split(':').reverse().join(':')
    c.ratio = RATIOS.some(([k]) => k === other) ? other : 'free'
  }
}), true, { keepsLook: true })
const turnRow = make('div', 'buttons', cropPage)
button(turnRow, 'btn', 'turnLeft', 'Left', () => turned(-1)).title = 'Turn left'
button(turnRow, 'btn', 'turnRight', 'Right', () => turned(1)).title = 'Turn right'
button(turnRow, 'btn', 'mirror', 'Flip', () => change(cropped((c) => Object.assign(c, { x: 1 - c.x - c.w, angle: -c.angle, mirrored: !c.mirrored })), true, { keepsLook: true }))
const cropSize = make('span', 'faint', cropPage)
const cropper = new Cropper(stage, (crop, done) => change((s) => (s.crop = tidy(crop)), done, { keepsLook: true }))
stage.onDraw = () => {
  cropper.draw()
  zoomButton()
}
pages.crop.show = () => {
  ratioSelect.value = settings.crop.ratio
  angleSlider.show()
  cropReset.disabled = !changedIn(settings, 'crop')
  cropSize.textContent = open ? sized(...engine.sizeOf(settings)) : ''
}

// presets
const lookPage = make('div', 'page-of', pages.presets.el)
const lookHead = make('div', 'head', lookPage)
make('span', '', lookHead, { textContent: 'Presets' })
const addLook = button(lookHead, 'icon-btn', 'plus', 'Save the current settings as a preset', async () => {
  const { value } = await curio.ui.prompt({ title: 'New preset', placeholder: 'Name' }).catch(() => ({}))
  if (!value?.trim()) return
  const made = copy(settings)
  delete made.crop
  ownLooks.push({ id: `own-${Date.now()}`, name: value.trim().slice(0, 60), settings: made })
  change((s) => (s.look = { id: ownLooks.at(-1).id, strength: 100 }), true, { keepsLook: true })
  saveOptions()
})
const strength = make('div', '', lookPage)
const looks = make('div', 'looks', lookPage)
const lookPictures = new Map()
const chosenLook = () => [...BUILT_IN, ...ownLooks].find((l) => l.id === settings.look?.id)
const strengthSlider = slider(strength, { name: 'Strength', min: 0, max: 100, step: 1, start: 100 }, () => settings.look?.strength ?? 100, (v, done) => {
  const look = chosenLook()
  if (look) change((s) => Object.assign(s, applied(look, v, s.crop)), done, { keepsLook: true })
})
pages.presets.show = () => {
  const look = chosenLook()
  strength.hidden = !look
  strengthSlider.show()
  addLook.disabled = !open || untouched(settings)
  looks.replaceChildren()
  if (!open) return
  for (const l of [{ id: null, name: 'Original' }, ...ownLooks, ...BUILT_IN]) {
    const b = make('div', 'look', looks, { role: 'button', tabIndex: 0 })
    b.classList.toggle('on', l.id ? l.id === look?.id : untouched({ ...settings, crop: { ...WHOLE } }))
    const key = `${l.id} ${JSON.stringify(settings.crop)}`
    if (!lookPictures.has(key)) lookPictures.set(key, engine.thumb(l.id ? applied(l, 100, settings.crop) : untreated(), LOOK_SIDE))
    const image = lookPictures.get(key)
    make('canvas', '', b, { width: image.width, height: image.height }).getContext('2d').putImageData(image, 0, 0)
    make('span', '', b, { textContent: l.name })
    const choose = () => change((s) => Object.assign(s, l.id ? applied(l, 100, s.crop) : untreated()), true, { keepsLook: true })
    b.addEventListener('click', choose)
    b.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), choose()))
    if (ownLooks.includes(l)) button(b, 'icon-btn', 'remove', 'Remove preset', (e) => {
      e.stopPropagation()
      ownLooks = ownLooks.filter((x) => x !== l)
      saveOptions()
      pages.presets.show()
    })
  }
}

// versions
const versionPage = make('div', 'page-of', pages.versions.el)
make('span', '', make('div', 'head', versionPage), { textContent: 'Versions' })
const versionList = make('div', 'looks versions', versionPage)
pages.versions.show = () => {
  versionList.replaceChildren()
  if (!open) return
  for (const v of [open.original, ...open.versions]) {
    const b = make('div', 'look', versionList, { role: 'button', tabIndex: 0 })
    const on = v.id === (open.version ?? open.original).id
    b.classList.toggle('on', on)
    b.classList.toggle('changed', on ? !same(settings, open.saved) : !!v.draft)
    if ((v.of ?? v.id) === open.id) {
      const image = engine.thumb(v.of ? clean(v.settings) : defaults(), LOOK_SIDE)
      make('canvas', '', b, { width: image.width, height: image.height }).getContext('2d').putImageData(image, 0, 0)
    } else {
      const img = make('img', '', b, { alt: '', onload: () => URL.revokeObjectURL(img.src) })
      curio.item.thumbnail({ id: v.id }).then((blob) => (img.src = URL.createObjectURL(blob))).catch(() => {})
    }
    make('span', '', b, { textContent: v === open.original ? 'Original' : stem(v), title: v.name })
    const choose = () => v.id === (open.version ?? open.original).id || show(open.main, v.id, false)
    b.addEventListener('click', choose)
    b.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), choose()))
    if (!open.versions.length) continue
    const main = v.id === open.main
    const mainButton = button(b, 'icon-btn', 'main', main ? 'Main, shown in the library' : 'Set as main', (e) => {
      e.stopPropagation()
      if (!main) makeMain(v.id)
    })
    mainButton.setAttribute('aria-pressed', main)
  }
}
/** Makes a version the one the library shows for the asset. */
async function makeMain(id) {
  const it = open
  try {
    await curio.item.setMain({ id })
    if (ids[current] === it.main) ids[current] = id
    it.main = id
    if (page === 'versions') pages.versions.show()
  } catch (e) {
    complain(e)
  }
}
/** Reads which versions there are again, as files can be grouped and split off in Curio's own window. */
async function recount() {
  const was = open
  if (!was || saving) return
  await keep()
  const file = was.version ?? was.original
  const group = await groupOf(file.id).catch(() => null)
  if (!group || open !== was || saving) return
  const now = group.files.find((f) => f.id === file.id)
  if (now?.of !== file.of || (group.original === now) !== !was.version) return show(group.main, file.id)
  if (ids[current] === was.main) ids[current] = group.main
  Object.assign(was, grouped(group), { version: now === group.original ? null : now })
  if (page === 'versions') pages.versions.show()
}
window.addEventListener('focus', recount)

// save
const savePage = make('div', 'page-of', pages.save.el)
make('span', '', make('div', 'head', savePage), { textContent: 'Save' })
const select = (name, list, choose) => {
  const el = make('label', 'setting', savePage)
  make('span', '', el, { textContent: name })
  const s = make('select', 'select', el)
  for (const [k, text] of list) s.add(new Option(text, k))
  s.addEventListener('change', () => {
    choose(s.value)
    saveOptions()
    pages.save.show()
  })
  return s
}
const saveKey = () => (open?.version ? 'versionSave' : 'save')
/** How it is saved. A version Curio can't write in its own format can only become another one. */
const saveAs = () => (open?.version && options.versionSave === 'update' && !writes(open.version) ? 'version' : options[saveKey()])
const saveSelect = select('Save as', [], (v) => (options[saveKey()] = v))
const formatSelect = select('Format', FORMATS, (v) => (options.format = v))
const qualityBox = make('div', '', savePage)
const qualitySlider = slider(qualityBox, { name: 'Quality', min: 30, max: 100, step: 1, start: 92 }, () => options.quality, (v, done) => {
  options.quality = v
  if (done) saveOptions()
})
const metadataRow = make('label', 'tool-check', savePage)
const metadataBox = make('input', '', metadataRow, { type: 'checkbox' })
make('span', '', metadataRow, { textContent: 'Keep metadata' })
metadataBox.addEventListener('change', () => {
  options.metadata = metadataBox.checked
  saveOptions()
})
const saveNote = make('span', 'faint', savePage)
const saveFoot = make('footer', 'foot', pages.save.el)
const saveSize = make('span', 'faint', saveFoot)
const saveButton = button(saveFoot, 'btn primary', null, 'Save', save)
const typeNow = () => (saveAs() === 'update' ? writes(open.version) : options.format === 'same' ? KEEPS[open?.ext.toLowerCase()] ?? 'jpg' : options.format)
const savable = () => open && opened === opening && !saving && !(saveAs() === 'update' ? same(settings, open.saved) : untouched(settings))
pages.save.show = () => {
  const list = open?.version ? VERSION_SAVES : SAVES
  saveSelect.replaceChildren(...list.map(([k, text]) => new Option(text, k)))
  saveSelect.value = saveAs()
  formatSelect.value = options.format
  formatSelect.parentElement.hidden = saveAs() === 'update'
  qualityBox.hidden = typeNow() === 'png'
  qualitySlider.show()
  metadataBox.disabled = !!open && !open.bytes
  metadataBox.checked = options.metadata && !metadataBox.disabled
  metadataRow.title = metadataBox.disabled ? `Not possible for ${open.ext.toUpperCase()}` : ''
  saveNote.textContent = open?.full ? `Edited at ${sized(open.width, open.height)}, the original is ${open.full}` : ''
  saveSize.textContent = open ? `${typeNow() === 'webp' ? 'WebP' : typeNow().toUpperCase()}, ${sized(...engine.sizeOf(settings))}` : ''
  saveButton.disabled = !savable()
}

// ---------------------------------------------------------------- saving

/** Settled when the file being made is saved, or nothing. */
let saving = null
/** The worker that makes the files, or nothing where a worker can't start. */
let writer = null
const startWriter = () => new Promise((resolve) => {
  try {
    const worker = startWorker(new URL('./js/file-worker.js', import.meta.url))
    worker.onmessage = () => resolve(worker)
    worker.onerror = () => resolve(null)
  } catch {
    resolve(null)
  }
})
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

async function save() {
  if (!savable()) return
  const [it, used, type, as] = [open, copy(settings), typeNow(), saveAs()]
  // over a file whose pixels were the start, not one made from another
  const over = as === 'replace' || (as === 'update' && !it.version.of)
  if (over && !(await curio.ui.confirm({ title: 'Replace the picture?', body: `The original file goes to the Recycle Bin.${it.full ? ` It is ${it.full}, the edited picture at most ${sized(it.width, it.height)}.` : ''}`, okLabel: 'Replace' }).catch(() => ({}))).ok) return
  if (open !== it || !savable()) return
  keep()
  let ended
  saving = new Promise((r) => (ended = r))
  saveButton.disabled = true
  stage.say('Saving')
  const target = as === 'update' ? it.version.id : as === 'replace' ? it.original.id : it.main
  let replaced = false
  try {
    const size = engine.sizeOf(used)
    if (Math.max(...size) > LONGEST_SIDE[type]) throw new Error('The picture is too large for this format')
    const inPlace = over || as === 'update'
    const ext = as === 'update' ? it.version.ext : as === 'replace' && writes(it) === type ? it.ext : type
    // asked for before the work, as it is refused where nothing can be written
    const { url } = await curio.item.writeUrl({ id: target, mode: inPlace ? 'replace' : as === 'version' ? 'member' : 'beside', role: 'version', name: `${stem(it.original)}${inPlace ? '' : ' edited'}.${ext}` })
    const image = await engine.develop(used)
    const { bytes, left } = await fileOf({ image, type, quality: options.quality, alpha: it.alpha, original: options.metadata ? it.bytes : null, from: it.from })
    const res = await fetch(url, { method: 'PUT', body: new Blob([bytes]) })
    const reply = await res.json().catch(() => null)
    const made = inPlace ? target : reply?.ok?.ids?.[0]
    if (!res.ok || reply?.error || !made) throw new Error(reply?.error?.message ?? reply?.ok?.errors?.[0] ?? 'The file could not be saved')
    if (over) {
      replaced = true
      // the settings are in the pixels now, and versions made from the old ones stay as the files they are
      for (const id of [target, ...it.versions.filter((v) => v.of === target).map((v) => v.id)]) await curio.plugin.itemState.set({ id, value: null })
    } else if (as !== 'beside') {
      await curio.plugin.itemState.set({ id: made, value: { settings: used, of: it.id, first: it.original.id } })
      // the changes belong to the version now, so what they were made on is as it was before
      if (as === 'version') {
        const { of, first, id } = it.version ?? it.original
        await curio.plugin.itemState.set({ id, value: stateOf({ of, first }, it.saved) })
        await curio.item.setMain({ id: made })
        if (ids[current] === it.main) ids[current] = made
      }
      Object.assign(it, grouped(await groupOf(made)), { saved: clean(used) })
      it.version = it.versions.find((v) => v.id === made)
      it.file = it.version.name
      named()
    }
    curio.ui.notify({ text: { version: 'Saved as a new version', update: 'Version saved', beside: 'Saved as a new asset', replace: 'Saved over the original' }[as], kind: 'info' }).catch(() => {})
    if (left.length) curio.ui.notify({ text: `Some metadata was too large for the format and was left out: ${left.join(', ')}`, kind: 'info' }).catch(() => {})
  } catch (e) {
    complain(e)
  } finally {
    saving = null
    stage.say('')
    if (replaced) {
      clearTimeout(keeping)
      keeping = null
      // its pixels are others now
      it.id = null
      if (opened === opening) show(it.main, target)
    } else keep()
    ended()
    pages[page].show()
  }
}

// ---------------------------------------------------------------- the bar and keys

for (const [id, name, text] of [['undo', 'undo', 'Undo'], ['redo', 'redo', 'Redo'], ['original', 'original', 'Hold to see the original'], ['clip', 'clip', 'Show clipped shadows and highlights']]) Object.assign($(id), { innerHTML: icon(name), title: text, ariaLabel: text })
$('undo').addEventListener('click', () => go(step - 1))
$('redo').addEventListener('click', () => go(step + 1))
const hold = (on) => {
  if (stage.holding === on) return
  stage.holding = on
  $('original').setAttribute('aria-pressed', on)
  stage.draw()
}
$('original').addEventListener('pointerdown', (e) => {
  $('original').setPointerCapture(e.pointerId)
  hold(true)
})
for (const k of ['pointerup', 'pointercancel', 'blur']) $('original').addEventListener(k, () => hold(false))
function clip() {
  stage.clipping = !stage.clipping
  $('clip').setAttribute('aria-pressed', stage.clipping)
  stage.draw()
}
$('clip').addEventListener('click', clip)
let zoomShows = ''
function zoomButton() {
  const next = stage.fitted ? 'full' : 'fit'
  if (next === zoomShows) return
  zoomShows = next
  const text = stage.fitted ? 'Actual size' : 'Fit to window'
  Object.assign($('zoom'), { innerHTML: icon(next), title: text, ariaLabel: text })
}
zoomButton()
$('zoom').addEventListener('click', () => (stage.fitted ? stage.full() : stage.fit()))
function setMode(mode) {
  options.mode = mode
  stage.setMode(mode)
  for (const b of $('mode').children) {
    b.classList.toggle('active', b.dataset.mode === mode)
    b.setAttribute('aria-pressed', b.dataset.mode === mode)
  }
}
$('mode').addEventListener('click', ({ target }) => {
  if (!target.dataset.mode) return
  setMode(target.dataset.mode)
  saveOptions()
})

function neighbor(by) {
  const to = current + by
  if (to < 0 || to >= ids.length) return
  current = to
  show(ids[to])
}
window.addEventListener('keydown', (e) => {
  const typing = e.target.matches('input, select, textarea')
  const key = e.key.toLowerCase()
  if (e.ctrlKey || e.metaKey) {
    if (key === 'z') go(step + (e.shiftKey ? 1 : -1))
    else if (key === 'y') go(step + 1)
    else if (key === 's') save()
    else return
  } else if (key === '\\') hold(true)
  else if (key === 'escape' && stage.pick) picking(false)
  else if (!typing && key === 'j') clip()
  else if (!typing && key === 'arrowleft') neighbor(-1)
  else if (!typing && key === 'arrowright') neighbor(1)
  else return
  e.preventDefault()
})
window.addEventListener('keyup', (e) => e.key === '\\' && hold(false))
window.addEventListener('blur', () => hold(false))

engine.canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault()
  stage.say('The graphics card was reset')
})
engine.canvas.addEventListener('webglcontextrestored', async () => {
  engine.restart()
  const it = open
  if (!it) return
  const picture = await read(it).catch(complain)
  // another picture may have come in meanwhile
  if (!picture || open !== it || engine.picture) return
  engine.load(picture.image)
  lookPictures.clear()
  stage.say('')
  refresh()
})

function use(list) {
  ids = list
  current = 0
  show(ids[0])
}
curio.on('plugin.dragOver', ({ data }) => ($('drop').hidden = data?.x == null))
curio.on('plugin.drop', ({ data }) => {
  $('drop').hidden = true
  if (data.items?.length) use(data.items)
})

const saved = await curio.plugin.settings.get().catch(() => ({}))
const CHOICES = { save: SAVES, versionSave: VERSION_SAVES, format: FORMATS, mode: [['edited'], ['slider'], ['side']], histogram: [['rgb'], ['luma']] }
for (const [k, v] of Object.entries(saved || {})) if (k in options && typeof v === typeof options[k] && (!CHOICES[k] || CHOICES[k].some(([c]) => c === v))) options[k] = v
if (Array.isArray(saved?.looks)) ownLooks = saved.looks
setMode(options.mode)
histogramMode()
turnTab('light')
turnTo('adjust')
refresh()
curio.on('plugin.run', ({ data }) => data?.items?.length && use(data.items))
