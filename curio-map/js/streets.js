// The street maps downloaded to this computer, in the plugin's folder as `streets/<when>-<n>.pmtiles`: which tiles they have, and getting more.
import { PLANET, cut, mapAt, plan, tilesAround, tilesIn } from './archive.js'

const FOLDER = 'streets/'
const TELL_MS = 700
const megabytes = (n) => Math.max(1, Math.round(n / 1e6))

export class Streets {
  constructor(curio) {
    Object.assign(this, { curio, maps: [], version: 0, onChanged: () => {} })
    // the settings page removes them
    this.channel = new BroadcastChannel('curio-map')
    this.channel.onmessage = () => this.load()
  }

  async load() {
    const files = (await this.curio.plugin.data.list()).filter((f) => f.name.startsWith(FOLDER))
    this.maps = await Promise.all(files.map(async ({ name }) => mapAt((await this.curio.plugin.data.fileUrl({ name })).url)))
    this.version++
    this.onChanged()
  }

  async tile(z, x, y, signal) {
    for (const map of this.maps) {
      const tile = await map.getZxy(z, x, y, signal)
      if (tile) return tile
    }
    return null
  }

  /** Downloads the streets around `places` or of an `area`, once the person agrees to the site being asked, which has the size, and then to that. */
  async get({ places, area }) {
    const { ui } = this.curio
    const wanted = places ? tilesAround(places) : tilesIn(area)
    if (!wanted) return ui.notify({ text: 'This area is too large. Zoom in to a region or a city.' })
    for (const map of this.maps) for (const { id } of (await plan(map, wanted)).files.flatMap((f) => f.tiles)) wanted.delete(id)
    if (wanted.size && !(await ui.confirm({ title: 'Download street maps?', body: 'The size is looked up at source.coop first. The site can tell which areas are asked for. No photos are sent.', okLabel: 'Continue' })).ok) return
    const planet = mapAt(PLANET)
    const { files, bytes } = wanted.size ? await plan(planet, wanted) : { files: [], bytes: 0 }
    if (!files.length) return ui.notify({ text: 'These street maps are already on this computer.' })
    const { ok } = await ui.confirm({ title: `Download ${megabytes(bytes).toLocaleString()} MB of street maps?`, okLabel: 'Download' })
    if (ok) await this.#download(planet, files, bytes)
  }

  async #download(planet, files, bytes) {
    const stop = new AbortController()
    const { job } = await this.curio.job.start({ title: 'Downloading street maps', total: megabytes(bytes), timeout: 30 })
    let done = 0
    let told = 0
    const tell = (n) => {
      done += n
      if (Date.now() - told < TELL_MS) return
      told = Date.now()
      this.curio.job.update({ job, done: Math.floor(done / 1e6) }).then(({ cancelled }) => cancelled && stop.abort(), () => {})
    }
    // a slow connection can bring nothing for longer than a job may be silent
    const beat = setInterval(tell, 5000, 0)
    try {
      const when = Date.now().toString(36)
      for (const [i, file] of files.entries()) {
        const map = await cut(planet, file, tell, stop.signal)
        const { url } = await this.curio.plugin.data.writeUrl({ name: `${FOLDER}${when}-${i}.pmtiles` })
        const r = await fetch(url, { method: 'PUT', body: map, signal: stop.signal })
        if (!r.ok) throw new Error((await r.json().catch(() => null))?.error?.message ?? `The street maps can't be saved (${r.status})`)
      }
      await this.curio.job.finish({ job })
    } catch (e) {
      if (stop.signal.aborted) throw new DOMException('', 'AbortError')
      await this.curio.job.finish({ job, error: e.message })
      throw e
    } finally {
      clearInterval(beat)
      // what arrived before it was stopped stays
      await this.load()
      this.channel.postMessage({})
    }
  }
}
