// How the map looks: Protomaps' own style in the colours of Curio's theme, drawn once from the world map and once more from the street maps on top.
import { layers, namedFlavor } from '../lib/basemaps.mjs'
import { STREET_ZOOM, WORLD_ZOOM } from './archive.js'

const pixel = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })
function rgbOf(color) {
  pixel.fillStyle = '#000'
  pixel.fillStyle = color
  pixel.fillRect(0, 0, 1, 1)
  return [...pixel.getImageData(0, 0, 1, 1).data.slice(0, 3)]
}
const token = (name) => rgbOf(getComputedStyle(document.documentElement).getPropertyValue(name).trim())
/** `share` of `b` in `a`. */
const mix = (a, b, share) => `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * share)).join(',')})`

function flavor(dark) {
  const [bg, text] = [token('--bg'), token('--text')]
  const land = (share) => mix(bg, text, dark ? share : share * 0.6)
  const water = dark ? mix(bg, [0, 0, 0], 0.35) : mix(bg, [70, 120, 180], 0.28)
  const road = (share) => (dark ? land(share) : mix(bg, [255, 255, 255], 0.9))
  const casing = land(dark ? 0.02 : 0.16)
  const green = (share) => mix(rgbOf(land(0.07)), [60, 150, 90], share)
  const label = (share) => mix(bg, text, share)
  const halo = land(0.05)
  const all = (names, value) => Object.fromEntries(names.split(' ').map((n) => [n, value]))
  return {
    ...namedFlavor(dark ? 'dark' : 'light'),
    ...all('background water', water),
    ...all('earth pedestrian', land(0.07)),
    ...all('hospital industrial school military aerodrome zoo glacier sand beach', land(0.09)),
    ...all('park_a park_b wood_a wood_b scrub_a scrub_b', green(0.12)),
    buildings: land(0.12),
    ...all('runway pier', land(0.14)),
    ...all('tunnel_other_casing tunnel_minor_casing tunnel_link_casing tunnel_major_casing tunnel_highway_casing minor_service_casing minor_casing link_casing major_casing_late highway_casing_late major_casing_early highway_casing_early bridges_other_casing bridges_minor_casing bridges_link_casing bridges_major_casing bridges_highway_casing', casing),
    ...all('tunnel_other tunnel_minor tunnel_link tunnel_major tunnel_highway', road(0.11)),
    ...all('other minor_service minor_a minor_b bridges_other bridges_minor', road(0.16)),
    ...all('link major bridges_link bridges_major', road(0.21)),
    ...all('highway bridges_highway', road(0.28)),
    railway: land(0.2),
    boundaries: land(0.34),
    ...all('roads_label_minor subplace_label address_label state_label', label(0.5)),
    ...all('roads_label_major ocean_label', label(0.55)),
    city_label: label(0.78),
    country_label: label(0.62),
    ...all('roads_label_minor_halo roads_label_major_halo subplace_label_halo city_label_halo state_label_halo address_label_halo', halo),
    landcover: { ...Object.fromEntries(['grassland', 'farmland', 'scrub'].map((k) => [k, green(0.05)])), forest: green(0.1), barren: land(0.08), urban_area: land(0.1), glacier: land(0.12) },
  }
}

// signs and symbols, which need pictures of their own and say little about where a photo was taken
const LEFT_OUT = new Set(['pois', 'roads_shields', 'roads_oneway', 'address_label'])

/** The names on the map in the language Curio shows where it knows them, drawn with the fonts of this computer. */
function named(layer, lang, font) {
  const { 'icon-image': _, 'icon-size': __, 'text-field': text, ...layout } = layer.layout
  if (!text) return null
  const own = JSON.stringify(text).includes('"name')
  const name = ['coalesce', ['get', `name:${lang}`], ['get', 'name:en'], ['get', 'name']]
  return { ...layer, layout: { ...layout, 'text-font': [font], 'text-field': own ? ['case', ['is-supported-script', name], name, ''] : text } }
}

export function styleOf({ dark, lang, world, streets }) {
  const colors = flavor(dark)
  const font = getComputedStyle(document.body).fontFamily
  const from = (source) => layers(source, colors, { lang: 'en' })
    .filter((l) => !LEFT_OUT.has(l.id) && (source === 'world' || l.type !== 'background'))
    .map((l) => ({ ...(l.type === 'symbol' ? named(l, lang, font) : l), id: `${source}-${l.id}` }))
    .filter((l) => l.type)
  return {
    version: 8,
    sources: {
      world: { type: 'vector', tiles: [world], maxzoom: WORLD_ZOOM, attribution: '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a>' },
      streets: { type: 'vector', tiles: [streets], minzoom: WORLD_ZOOM + 1, maxzoom: STREET_ZOOM },
    },
    layers: [...from('world'), ...from('streets')],
  }
}
