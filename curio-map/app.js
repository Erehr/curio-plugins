// The Map view: Curio finds the photos and says how they look, this draws them on a map kept on this computer.
import { Map as WorldMap, LngLatBounds, ScaleControl, AttributionControl, addProtocol, setWorkerUrl } from './lib/maplibre-gl.mjs'
import { mapIn } from './js/archive.js'
import { CARD_LEAST, Pins, pinSize } from './js/pins.js'
import { Streets } from './js/streets.js'
import { styleOf } from './js/style.js'

const curio = Curio.connect()
const $ = (id) => document.getElementById(id)
const VIEW = 'view:curio.map/map'
// the view's own query, without a search or filters
const LOCATED = 'gps_lat IS NOT EMPTY'
const ZOOM_MOST = 19
// what Curio lists at once
const LISTED_MOST = 5000

const notify = (text, kind = 'info') => curio.ui.notify({ text, kind }).catch(() => {})
const failed = (e) => notify(e?.message || String(e), 'error')

let map = null
let pins = null
/** Those Curio finds now, `[{ id, lat, lon }]`, newest first. */
let photos = []

// ------------------------------------------------------------------ the map

// from memory and not as a module: a page shown on another device has no origin of its own, so it can start no other
const worker = (await (await fetch('lib/maplibre-gl-worker.mjs')).text()).replace(/export\s*\{[^}]*\};?\s*$/, '')
// the ending is how the library knows
setWorkerUrl(`${URL.createObjectURL(new Blob([worker], { type: 'text/javascript' }))}#.cjs`)
const world = fetch('lib/world.pmtiles').then((r) => r.blob()).then((b) => mapIn(b, 'world'))
const streets = new Streets(curio)
// a new one each time, as the map's worker takes it over
const nothing = () => ({ data: new Uint8Array() })
const tileAsked = (url) => url.split('?')[0].split('/').slice(-3).map(Number)
addProtocol('world', async ({ url }, { signal }) => (await (await world).getZxy(...tileAsked(url), signal)) ?? nothing())
addProtocol('streets', async ({ url }, { signal }) => (await streets.tile(...tileAsked(url), signal)) ?? nothing())
const streetTiles = () => `streets://{z}/{x}/{y}?${streets.version}`

const LANGUAGES = { 'zh-CN': 'zh-Hans', 'zh-TW': 'zh-Hant' }
const language = () => LANGUAGES[document.documentElement.lang] ?? document.documentElement.lang.split('-')[0]
const style = () => styleOf({ dark: document.documentElement.classList.contains('app-dark'), lang: language(), world: 'world://{z}/{x}/{y}', streets: streetTiles() })
const restyle = () => map.setStyle(style())

function makeMap(at) {
  map = new WorldMap({ container: 'map', style: style(), center: [10, 25], zoom: 1.4, ...at, maxZoom: ZOOM_MOST, keyboard: false, dragRotate: false, pitchWithRotate: false, maxPitch: 0, attributionControl: false, fadeDuration: 120 })
  map.touchZoomRotate.disableRotation()
  map.addControl(new ScaleControl({ maxWidth: 110 }), 'bottom-left')
  map.addControl(new AttributionControl({ compact: false }), 'bottom-right')
  map.on('error', ({ error }) => curio.plugin.log({ message: String(error?.message ?? error), level: 'error' }).catch(() => {}))
  map.on('click', () => curio.selection.set({ ids: [] }).catch(() => {}))
  map.on('move', () => (drawing ??= requestAnimationFrame(() => ((drawing = null), pins.draw()))))
  map.on('moveend', keepPlace)
}
let drawing = null
// the credit would open in place of the map
$('map').addEventListener('click', (e) => {
  const link = e.target.closest('a')
  if (!link) return
  e.preventDefault()
  curio.app.openUrl({ url: link.href }).catch(failed)
})

let keeping = null
function keepPlace() {
  clearTimeout(keeping)
  keeping = setTimeout(() => curio.plugin.state.set({ key: 'place', value: { center: map.getCenter().toArray(), zoom: map.getZoom() } }).catch(() => {}), 800)
}

const boundsOf = (list) => list.reduce((b, p) => b.extend([p.lon, p.lat]), new LngLatBounds())
/** Room for the pins themselves, which stand above their places. */
const room = () => ({ top: pins.size + 30, bottom: 50, left: pins.size / 2 + 60, right: pins.size / 2 + 20 })
/** Moves so that all of `list` is in view, no closer than `closest`. */
function show(list, { closest = 13, still = false } = {}) {
  if (!list.length) return
  const to = map.cameraForBounds(boundsOf(list), { padding: room(), maxZoom: closest })
  if (to) map[still ? 'jumpTo' : 'easeTo']({ center: to.center, zoom: to.zoom })
}
const inView = (list) => {
  const b = map.getBounds()
  const all = b.getEast() - b.getWest() >= 360
  return list.filter((p) => p.lat >= b.getSouth() && p.lat <= b.getNorth() && (all || [p.lon, p.lon - 360, p.lon + 360].some((x) => x >= b.getWest() && x <= b.getEast())))
}

// ------------------------------------------------------------------ the photos

let shown = { query: null, looks: null, size: 200 }
/** Longitudes run past 180° up to here, the sea between Alaska and Siberia, so that places on both sides of 180° are near each other. */
const SEAM = -169
let reading = 0
/** Reads what Curio finds for `query`. A new search moves the map to its photos when none would be in view. */
async function read(anew) {
  const mine = ++reading
  const { query } = shown
  const { ids, values: [lats, lons] } = await curio.item.values({ query, keys: ['gps_lat', 'gps_lon'] })
  if (mine !== reading) return
  photos = ids.map((id, i) => ({ id, lat: lats[i], lon: lons[i] < SEAM ? lons[i] + 360 : lons[i] })).filter((p) => p.lat != null && p.lon != null)
  pins.set(photos)
  $('none').hidden = photos.length > 0
  $('none').textContent = query === LOCATED ? 'No photos with a location' : 'No matches'
  if (anew && photos.length && !inView(photos).length) show(photos)
}

/** Takes over what Curio's window shows now, when that is this view. */
async function follow(view) {
  if (view.view !== VIEW) return
  const { query, display } = view
  const { size, ...said } = display
  const looks = JSON.stringify(said)
  const anew = query !== shown.query
  const relook = looks !== shown.looks
  shown = { query, looks, size }
  if (sizing == null) pins.look(pinSize(size))
  if (relook) pins.forget()
  if (anew) await read(true)
}

const SIZE_STEP = 0.0012
const SIZING_MS = 400
/** The size while Ctrl and the wheel change it, ahead of what Curio's window has. */
let sizing = null
let sized = null
let telling = false
async function resize(by) {
  sizing = Math.max(CARD_LEAST, (sizing ?? shown.size) * by)
  pins.look(pinSize(sizing))
  clearTimeout(sized)
  sized = setTimeout(() => (sizing = null), SIZING_MS)
  if (telling) return
  telling = true
  try {
    let told = null
    while (sizing != null && sizing !== told) {
      told = sizing
      const { display } = await curio.view.setDisplay({ size: Math.round(told) })
      shown.size = display.size
      // no larger than the window has room for
      if (sizing === told && display.size < Math.round(told)) pins.look(pinSize((sizing = told = display.size)))
    }
  } finally {
    telling = false
  }
}
/** A pinch on a touchpad, which the browser tells as a whole turn of the wheel by a few pixels, with a Ctrl nobody pressed. */
const pinched = (e) => Math.abs(e.deltaY) < 15 && e.wheelDeltaY % 120 === 0
// as over Curio's grid, where the map would take it for coming closer
window.addEventListener('wheel', (e) => {
  if (!e.ctrlKey || pinched(e)) return
  e.preventDefault()
  e.stopPropagation()
  if (pins) resize(Math.exp(-e.deltaY * SIZE_STEP)).catch(failed)
}, { capture: true, passive: false })

let again = null
/** Reads the photos again shortly after the last of several changes. */
function readSoon() {
  clearTimeout(again)
  again = setTimeout(() => shown.query != null && read(false).catch(failed), 600)
}

// ------------------------------------------------------------------ what is done on it

let chosen = new Set()
async function choose(ids) {
  chosen = new Set(ids)
  pins.select(ids)
  await curio.selection.set({ ids: [...ids] }).catch(failed)
}

const on = {
  pick(ids, e) {
    const next = new Set(e.ctrlKey || e.metaKey ? chosen : [])
    const off = ids.every((id) => next.has(id))
    for (const id of ids) off ? next.delete(id) : next.add(id)
    choose(next)
  },
  menu: async (ids) => {
    if (!ids.some((id) => chosen.has(id))) await choose(ids)
    await curio.selection.menu().catch(failed)
  },
  /** A photo opens; a group comes closer until its photos part, and those taken at one place are listed. */
  open(pin) {
    if (pin.count === 1) return curio.viewer.open({ id: pin.id }).catch(failed)
    const parts = pins.groups.parting(pin, map.getZoom())
    const list = pins.photosOf(pin)
    if (parts == null) return showInGrid(list, nameNear(pin.place))
    const to = map.cameraForBounds(boundsOf(list), { padding: room(), maxZoom: ZOOM_MOST })
    map.easeTo({ center: to?.center ?? pin.place, zoom: Math.max(parts, to?.zoom ?? 0) })
  },
}

function showInGrid(list, title) {
  if (!list.length) return
  if (list.length > LISTED_MOST) notify(`Showing the first ${LISTED_MOST.toLocaleString()} of ${list.length.toLocaleString()}.`)
  curio.view.showItems({ ids: list.slice(0, LISTED_MOST).map((p) => p.id), title }).catch(failed)
}

const NEAR_KM = 40
/** The name of the town nearest to a place, as far as the map has one there. */
function nameNear([lon, lat]) {
  const towns = ['streets', 'world'].flatMap((source) => map.querySourceFeatures(source, { sourceLayer: 'places', filter: ['==', 'kind', 'locality'] }))
  const far = ([x, y]) => Math.hypot((((x - lon + 540) % 360) - 180) * Math.cos((lat * Math.PI) / 180), y - lat) * 111
  const near = towns.map((f) => ({ name: f.properties[`name:${language()}`] ?? f.properties['name:en'] ?? f.properties.name, km: far(f.geometry.coordinates) })).filter((t) => t.name && t.km < NEAR_KM).sort((a, b) => a.km - b.km)[0]
  return near?.name ?? 'Photos taken here'
}

$('in').onclick = () => map.zoomIn()
$('out').onclick = () => map.zoomOut()
$('fit').onclick = () => show(photos)
$('list').onclick = () => showInGrid(inView(photos), 'Photos in this area')

$('get').onclick = async () => {
  $('get').disabled = true
  try {
    const { id } = await curio.ui.menu({ items: [{ id: 'photos', label: 'Around all photos', icon: 'photo', disabled: !photos.length }, { id: 'area', label: 'This area', icon: 'map-2' }] })
    if (!id) return
    const b = map.getBounds()
    await streets.get(id === 'photos' ? { places: photos.map((p) => [p.lat, p.lon]) } : { area: { west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() } })
  } catch (e) {
    if (e.name !== 'AbortError') failed(e)
  } finally {
    $('get').disabled = false
  }
}
streets.onChanged = () => map?.getSource('streets')?.setTiles([streetTiles()])

// ------------------------------------------------------------------ what comes from Curio

const [place] = await Promise.all([curio.plugin.state.get({ key: 'place' }), streets.load()])
makeMap(place.value)
pins = new Pins(map, curio, on)

curio.on('view.changed', ({ data }) => follow(data).catch(failed))
curio.on('selection.changed', ({ data }) => {
  const mine = data.count === chosen.size && data.ids.every((id) => chosen.has(id))
  if (mine) return
  chosen = new Set(data.ids)
  pins.select(chosen)
  // stepped to elsewhere, as in the viewer or with the arrow keys
  const at = data.count === 1 && photos.find((p) => p.id === data.ids[0])
  if (at && !inView([at]).length) map.easeTo({ center: [at.lon, at.lat] })
})
for (const event of ['items.added', 'items.removed']) curio.on(event, readSoon)
const reread = () => {
  pins.forget()
  readSoon()
}
curio.on('items.changed', ({ data }) => (data.what === 'thumbnail' ? pins.forget(data.ids) : reread()))
curio.on('tags.changed', reread)
curio.on('plugin.show', () => map.resize())
window.addEventListener('curio-theme', () => map && restyle())
window.addEventListener('curio-language', () => map && restyle())

await follow(await curio.view.get())
if (!place.value) show(photos, { still: true, closest: 9 })
