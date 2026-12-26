// Maps in one file each (PMTiles): read a tile at a time, and cut out of a larger one. Used by the page and, for the world map that comes with the plugin, by get-lib.mjs.
import { PMTiles, findTile, zxyToTileId } from '../lib/pmtiles.mjs'

/** The whole world down to every street, as open data anyone may take parts of. */
export const PLANET = 'https://data.source.coop/protomaps/openstreetmap/v4.pmtiles'
/** The zoom the plugin's own world map ends at, and the one street maps end at. */
export const WORLD_ZOOM = 5
export const STREET_ZOOM = 14

const LATITUDE_MOST = 85.0511
/** Where a place is on a map of 2^z × 2^z tiles. */
export function tileOf(lat, lon, z) {
  const n = 2 ** z
  const s = Math.sin((Math.max(-LATITUDE_MOST, Math.min(LATITUDE_MOST, lat)) * Math.PI) / 180)
  const at = (v) => Math.max(0, Math.min(n - 1, Math.floor(v * n)))
  return [at((lon + 180) / 360), at(0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI))]
}

const add = (to, z, x0, y0, x1, y1) => {
  const n = 2 ** z
  for (let x = x0; x <= x1; x++) for (let y = Math.max(0, y0); y <= Math.min(n - 1, y1); y++) to.add(zxyToTileId(z, ((x % n) + n) % n, y))
}

/** The street tiles around these places, `[lat, lon]` each: a few kilometres to every side, and more of the zooms above. */
export function tilesAround(places) {
  const ids = new Set()
  for (let z = WORLD_ZOOM + 1; z <= STREET_ZOOM; z++) {
    const reach = z === STREET_ZOOM ? 3 : 2
    for (const key of new Set(places.map(([lat, lon]) => tileOf(lat, lon, z).join()))) {
      const [x, y] = key.split(',').map(Number)
      add(ids, z, x - reach, y - reach, x + reach, y + reach)
    }
  }
  return ids
}

const TILES_MOST = 400000
/** The street tiles of an area, null for one too large to be asked for. */
export function tilesIn({ west, south, east, north }) {
  const ids = new Set()
  for (let z = WORLD_ZOOM + 1; z <= STREET_ZOOM; z++) {
    const [x0, y0] = tileOf(north, west, z)
    const [x1, y1] = tileOf(south, east, z)
    if (ids.size + (x1 - x0 + 1) * (y1 - y0 + 1) > TILES_MOST) return null
    add(ids, z, x0, y0, x1, y1)
  }
  return ids
}

/** Runs `work` for each of `list`, a few at once. */
async function atOnce(n, list, work) {
  const left = [...list]
  await Promise.all(Array.from({ length: Math.min(n, left.length) }, async () => {
    while (left.length) await work(left.shift())
  }))
}

const REQUESTS = 12
/** Where the tiles `ids` are in a map: `[{ id, offset, length }]`, without those it doesn't have. */
async function whereabouts(map, ids, signal) {
  const header = await map.getHeader()
  const found = []
  const look = async (offset, length, wanted) => {
    const entries = await map.cache.getDirectory(map.source, offset, length, header, signal)
    const under = new Map()
    for (const id of wanted) {
      const e = findTile(entries, id)
      if (!e) continue
      if (e.runLength) found.push({ id, offset: e.offset, length: e.length })
      else if (under.has(e)) under.get(e).push(id)
      else under.set(e, [id])
    }
    await atOnce(REQUESTS, under, ([e, some]) => look(header.leafDirectoryOffset + e.offset, e.length, some))
  }
  await look(header.rootDirectoryOffset, header.rootDirectoryLength, ids)
  return found
}

// tiles this near each other are asked for together, as a request takes longer than the bytes between
const GAP = 48 * 1024
const RANGE_MOST = 4 << 20
const FILE_MOST = 64 << 20
/** What has to be fetched for `ids`, in files of a size that can be kept. */
export async function plan(map, ids, signal) {
  const tiles = await whereabouts(map, ids, signal)
  tiles.sort((a, b) => a.offset - b.offset)
  const files = []
  let file = null
  let range = null
  for (const t of tiles) {
    const end = t.offset + t.length
    if (range && t.offset <= range.end + GAP && end - range.start <= RANGE_MOST) {
      file.bytes += Math.max(0, end - range.end)
      range.end = Math.max(range.end, end)
    } else {
      if (!file || file.bytes + t.length > FILE_MOST) files.push((file = { ranges: [], tiles: [], bytes: 0 }))
      range = { start: t.offset, end, at: file.bytes }
      file.ranges.push(range)
      file.bytes += t.length
    }
    file.tiles.push({ id: t.id, offset: range.at + t.offset - range.start, length: t.length })
  }
  return { files, bytes: files.reduce((n, f) => n + f.bytes, 0), tiles: tiles.length }
}

/** Fetches what `file` of a plan needs and gives the map file made of it. `progress` hears the bytes of each part. */
export async function cut(map, file, progress = () => {}, signal) {
  const header = await map.getHeader()
  const parts = new Array(file.ranges.length)
  await atOnce(REQUESTS, file.ranges.entries(), async ([i, r]) => {
    const { data } = await map.source.getBytes(header.tileDataOffset + r.start, r.end - r.start, signal)
    // a Blob each, which the web view may keep on disk
    parts[i] = new Blob([data])
    progress(r.end - r.start)
  })
  return written(file.tiles, parts, file.bytes, header, (await map.getMetadata()) ?? {})
}

// ------------------------------------------------------------------ writing

const zipped = (bytes) => new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer().then((b) => new Uint8Array(b))

function varints(numbers) {
  const out = []
  for (let n of numbers) {
    for (; n > 0x7f; n = Math.floor(n / 128)) out.push((n % 128) | 0x80)
    out.push(n)
  }
  return new Uint8Array(out)
}

/** A directory as PMTiles has it: its columns one after another. */
function directory(entries) {
  const rows = [entries.length]
  entries.forEach((e, i) => rows.push(e.id - (i ? entries[i - 1].id : 0)))
  entries.forEach((e) => rows.push(e.run))
  entries.forEach((e) => rows.push(e.length))
  entries.forEach((e, i) => rows.push(i && e.offset === entries[i - 1].offset + entries[i - 1].length ? 0 : e.offset + 1))
  return zipped(varints(rows))
}

const HEADER = 127
const LEAF = 4096
async function written(tiles, parts, bytes, { tileType, tileCompression }, metadata) {
  const entries = tiles.map((t) => ({ ...t, run: 1 })).sort((a, b) => a.id - b.id)
  const leaves = []
  const root = []
  let at = 0
  for (let i = 0; i < entries.length; i += LEAF) {
    const leaf = await directory(entries.slice(i, i + LEAF))
    root.push({ id: entries[i].id, offset: at, length: leaf.length, run: 0 })
    leaves.push(leaf)
    at += leaf.length
  }
  const top = await directory(root)
  const about = await zipped(new TextEncoder().encode(JSON.stringify({ name: metadata.name, attribution: metadata.attribution, version: metadata.version, vector_layers: metadata.vector_layers })))
  const head = new DataView(new ArrayBuffer(HEADER))
  ;[...'PMTiles'].forEach((c, i) => head.setUint8(i, c.charCodeAt(0)))
  head.setUint8(7, 3)
  const sections = [top.length, about.length, at, bytes]
  let offset = HEADER
  sections.forEach((length, i) => {
    head.setBigUint64(8 + i * 16, BigInt(offset), true)
    head.setBigUint64(16 + i * 16, BigInt(length), true)
    offset += length
  })
  const contents = new Set(entries.map((e) => e.offset)).size
  ;[entries.length, entries.length, contents].forEach((n, i) => head.setBigUint64(72 + i * 8, BigInt(n), true))
  // not in the order of its tiles, packed with gzip, the tiles as they were
  head.setUint8(96, 0)
  head.setUint8(97, 2)
  head.setUint8(98, tileCompression)
  head.setUint8(99, tileType)
  const zooms = [entries[0], entries.at(-1)].map((e) => zoomOf(e.id))
  head.setUint8(100, zooms[0])
  head.setUint8(101, zooms[1])
  // where a viewer opens it
  head.setUint8(118, zooms[0])
  ;[-180, -LATITUDE_MOST, 180, LATITUDE_MOST].forEach((v, i) => head.setInt32(102 + i * 4, Math.round(v * 1e7), true))
  return new Blob([head.buffer, top, about, ...leaves, ...parts], { type: 'application/octet-stream' })
}
function zoomOf(id) {
  let z = 0
  for (let before = 1; id >= before; before += 4 ** ++z);
  return z
}

// ------------------------------------------------------------------ reading

/** Reads a map from a blob. */
class BlobSource {
  constructor(blob, key) {
    Object.assign(this, { blob, key })
  }
  getKey() {
    return this.key
  }
  async getBytes(offset, length) {
    return { data: await this.blob.slice(offset, offset + length).arrayBuffer() }
  }
}

/** Reads a map from an address, a part at a time. */
class RangeSource {
  constructor(url, key = url) {
    Object.assign(this, { url, key })
  }
  getKey() {
    return this.key
  }
  async getBytes(offset, length, signal) {
    const r = await fetch(this.url, { signal, headers: { range: `bytes=${offset}-${offset + length - 1}` } })
    if (r.status !== 206) throw new Error(r.ok ? 'The map can only be read whole there' : `The map can't be read (${r.status})`)
    return { data: await r.arrayBuffer() }
  }
}

export const mapAt = (url, key) => new PMTiles(new RangeSource(url, key))
export const mapIn = (blob, key) => new PMTiles(new BlobSource(blob, key))
