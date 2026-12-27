// The photos on the map: those near each other share a pin, which says how many it stands for.
import { Marker } from '../lib/maplibre-gl.mjs'
import { Groups } from './groups.js'

const PICTURES_KEPT = 800
// what Curio answers at once
const CARDS_MOST = 500

// the smallest card in Curio's Display settings and the pin for it; from there one grows with the other
export const CARD_LEAST = 60
const PIN_LEAST = 36
/** How large a pin is for a card's size, the same at any zoom. */
export const pinSize = (card) => Math.round(PIN_LEAST + (card - CARD_LEAST) * 0.32)

export class Pins {
  /** `curio` for pictures and card texts; `on` hears `pick(ids, event)`, `open(pin)` and `menu(ids)`. */
  constructor(map, curio, on) {
    Object.assign(this, { map, curio, on, shown: new Map(), pictures: new Map(), cards: new Map(), selected: new Set(), photos: [], size: 72, groups: null })
    // the texts wait a moment, so moving over the map doesn't ask for those only passed by
    this.wanted = new Set()
  }

  /** The photos to show, `[{ id, lat, lon }]`, the first of several standing for them. */
  set(photos) {
    this.photos = photos
    this.groups = new Groups(photos, this.size, this.map.getMaxZoom())
    this.draw()
  }

  look(size) {
    if (size === this.size) return
    this.size = size
    document.documentElement.style.setProperty('--pin', `${size}px`)
    if (this.groups) this.set(this.photos)
  }

  /** Forgets what the pins said and, for `ids`, their pictures. */
  forget(ids) {
    this.cards.clear()
    for (const id of ids ?? []) {
      URL.revokeObjectURL(this.pictures.get(id))
      this.pictures.delete(id)
    }
    for (const pin of this.shown.values()) {
      this.#dress(pin)
      if (ids?.includes(pin.id)) this.#picture(pin)
    }
  }

  select(ids) {
    this.selected = new Set(ids)
    for (const pin of this.shown.values()) this.#mark(pin)
  }

  /** The photos a pin stands for, in the order given to `set`. */
  photosOf(pin) {
    return [...pin.photos].sort((a, b) => a - b).map((at) => this.photos[at])
  }

  draw() {
    if (!this.groups) return
    const b = this.map.getBounds()
    // a little beyond the edge, so pins don't come up only once their middle is in view
    const [x, y] = [(b.getEast() - b.getWest()) * 0.1, (b.getNorth() - b.getSouth()) * 0.1]
    const [west, wide, south, north] = [b.getWest() - x, b.getEast() - b.getWest() + 2 * x, b.getSouth() - y, b.getNorth() + y]
    const now = new Set()
    for (const { lon, lat, at, photos } of this.groups.at(this.map.getZoom())) {
      if (lat < south || lat > north || (((lon - west) % 360) + 360) % 360 > wide) continue
      const { id } = this.photos[at]
      const key = `${id} ${photos.length} ${lon.toFixed(6)} ${lat.toFixed(6)}`
      now.add(key)
      const pin = this.shown.get(key)
      if (pin) Object.assign(pin, { at, photos })
      else this.shown.set(key, this.#pin({ id, at, photos, count: photos.length, place: [lon, lat] }))
    }
    for (const [key, pin] of this.shown) {
      if (now.has(key)) continue
      pin.marker.remove()
      this.shown.delete(key)
    }
  }

  #pin(pin) {
    const el = document.createElement('div')
    // until its card says whether the picture is to be blurred
    el.className = `pin unsaid${pin.count > 1 ? ' group' : ''}`
    el.innerHTML = '<div class="pic"><img alt="" draggable="false"></div><span class="count"></span><div class="said"></div>'
    el.querySelector('.count').textContent = pin.count > 1 ? pin.count.toLocaleString() : ''
    Object.assign(pin, { el, marker: new Marker({ element: el, anchor: 'bottom' }).setLngLat(pin.place).addTo(this.map) })
    let pressed = 0
    el.addEventListener('click', (e) => {
      e.stopPropagation()
      const touch = e.pointerType === 'touch'
      // what follows a held finger is the end of that, not a tap
      if (touch && e.timeStamp - pressed < 700) return
      if (touch) this.on.open(pin)
      else if (e.detail < 2) this.on.pick(this.photosOf(pin).map((p) => p.id), e)
    })
    el.addEventListener('dblclick', (e) => {
      e.stopPropagation()
      this.on.open(pin)
    })
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      e.stopPropagation()
      pressed = e.timeStamp
      this.on.menu(this.photosOf(pin).map((p) => p.id))
    })
    this.#mark(pin)
    this.#picture(pin)
    this.#dress(pin)
    return pin
  }

  #mark(pin) {
    const some = this.selected
    const on = some.size > 0 && pin.photos.some((at) => some.has(this.photos[at].id))
    pin.el.classList.toggle('sel', on)
    pin.el.style.zIndex = on ? 1 : ''
  }

  async #picture(pin) {
    let url = this.pictures.get(pin.id)
    if (!url) {
      const blob = await this.curio.item.thumbnail({ id: pin.id }).catch(() => null)
      if (!blob) return pin.el.classList.add('bare')
      url = this.pictures.get(pin.id) ?? URL.createObjectURL(blob)
      this.pictures.set(pin.id, url)
      const inUse = new Set([...this.shown.values()].map((p) => p.id))
      for (const [id, old] of this.pictures) {
        if (this.pictures.size <= PICTURES_KEPT) break
        if (inUse.has(id) || id === pin.id) continue
        URL.revokeObjectURL(old)
        this.pictures.delete(id)
      }
    }
    pin.el.classList.remove('bare')
    pin.el.querySelector('img').src = url
  }

  /** What Curio's cards say, below the pin. */
  #dress(pin) {
    const card = this.cards.get(pin.id)
    if (!card) {
      this.wanted.add(pin.id)
      this.asking ??= setTimeout(() => this.#ask(), 60)
      return
    }
    pin.el.classList.toggle('explicit', card.explicit)
    pin.el.classList.remove('unsaid')
    const said = pin.el.querySelector('.said')
    // several photos have no one name or value to say
    said.replaceChildren(...(pin.count > 1 ? [] : [card.name != null && line('name', card.name), ...card.lines.map(drawn)].filter(Boolean)))
    const badge = pin.count > 1 ? null : card.badge
    let corner = pin.el.querySelector('.badge')
    if (!badge) return corner?.remove()
    if (!corner) pin.el.querySelector('.pic').append((corner = line('badge', '')))
    corner.textContent = badge
  }

  async #ask() {
    this.asking = null
    const there = new Set([...this.shown.values()].map((p) => p.id))
    const ids = [...this.wanted].filter((id) => there.has(id)).slice(0, CARDS_MOST)
    if (!ids.length) return this.wanted.clear()
    for (const id of ids) this.wanted.delete(id)
    // none when one of them was just deleted
    const cards = await this.curio.view.cards({ ids }).catch(() => [])
    ids.forEach((id, i) => (cards[i] ? this.cards.set(id, cards[i]) : this.wanted.add(id)))
    for (const pin of this.shown.values()) if (this.cards.has(pin.id)) this.#dress(pin)
    if (this.wanted.size) this.asking ??= setTimeout(() => this.#ask(), cards.length ? 0 : 1000)
  }
}

function line(name, text) {
  const el = document.createElement('div')
  el.className = name
  el.textContent = text
  return el
}

/** One line of a card, as Curio draws it. */
function drawn(l) {
  if (l.text != null) return line('info', l.text)
  if (l.rating) return line('stars', '★'.repeat(l.rating))
  const row = line(l.colors ? 'dots' : 'tags', '')
  row.append(...(l.colors ?? l.tags).map((x) => {
    const el = document.createElement(l.colors ? 'i' : 'span')
    if (l.colors) el.style.background = x
    else {
      el.textContent = x.name
      if (x.color) el.style.setProperty('--tint', x.color)
    }
    return el
  }))
  return row
}
