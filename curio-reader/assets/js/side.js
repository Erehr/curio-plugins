// The floating panel beside the pages: contents, bookmarks, page thumbnails or in-book search, one pane at a time with a unified search bar and close button.
// Places are told by key (a page for pictures, an href or CFI for books), with a label and the number shown beside it.
import { Grid } from './grid.js'
import { t } from './text.js'

const PANES = ['contents', 'bookmarks', 'pages', 'search']
export const SIDE_MIN = 180
export const SIDE_MAX = 560
// a search stops listing past this many results
const FOUND_MAX = 1000

const ICONS = {
  search: '<circle cx="10" cy="10" r="7"/><path d="M21 21l-6-6"/>',
  'bookmark-plus': '<path d="M12 17l-6 4v-14a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v5"/><path d="M16 19h6"/><path d="M19 16v6"/>',
  'bookmark-off': '<path d="M7.708 3.721a3.982 3.982 0 0 1 2.292-.721h4a4 4 0 0 1 4 4v7m0 4v3l-6-4-6 4v-14c0-.308.035-.609.1-.897"/><path d="M3 3l18 18"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M5 6v.01M5 12v.01M5 18v.01"/>',
  'layout-grid': '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>',
  x: '<path d="M18 6l-12 12"/><path d="M6 6l12 12"/>',
}
const svg = (name, cls = '') => `<svg${cls ? ` class="${cls}"` : ''} viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`
const el = (tag, cls, text) => Object.assign(document.createElement(tag), cls ? { className: cls } : {}, text != null ? { textContent: text } : {})

export class Side {
  /** `pictures` gives the Pages pane its pages; `on` hears go(key), menu(page, pages), toggle(), close(), rename(key, label), remove(key), tab(name), resized(width), resizing(width), search(query) (an async iterable), stopSearch(). */
  constructor(host, { pictures, on }) {
    this.host = host
    this.on = on
    this.tab = 'contents'
    this.has = ['contents', 'bookmarks', 'pages']
    this.contents = []
    this.marks = []
    this.markRows = []
    this.queries = { contents: '', bookmarks: '', pages: '', search: '' }
    this.place = { contentsAt: -1, shown: new Set(), markText: '', pages: [] }

    // single compact header bar matching Curio's floating list popovers: search input + context action + close
    this.searchBar = el('div', 'side-search')
    this.searchBar.insertAdjacentHTML('beforeend', svg('search', 's-ico'))
    this.query = el('input')
    this.query.type = 'search'
    this.query.spellcheck = false
    this.query.addEventListener('input', () => this.onQueryInput())
    this.query.addEventListener('keydown', (e) => this.onQueryKey(e))
    this.markButton = el('button', 'icon-btn')
    this.markButton.hidden = true
    this.markButton.addEventListener('click', () => this.on.toggle())
    this.switchButton = el('button', 'icon-btn')
    this.switchButton.hidden = true
    this.switchButton.addEventListener('click', () => this.show(this.tab === 'pages' ? 'contents' : 'pages', true))
    this.closeButton = el('button', 'icon-btn')
    this.closeButton.innerHTML = svg('x')
    this.closeButton.addEventListener('click', () => this.on.close())
    this.searchBar.append(this.query, this.markButton, this.switchButton, this.closeButton)

    this.panes = {}
    for (const id of PANES) {
      this.panes[id] = el('div', 'pane')
      this.panes[id].dataset.pane = id
    }
    this.contentsList = el('div', 'places')
    this.panes.contents.append(this.contentsList)
    this.marksList = el('div', 'places')
    this.panes.bookmarks.append(this.marksList)
    this.grid = new Grid(this.panes.pages, { pictures, onOpen: (p) => this.on.go(p), onMenu: (p, pages) => this.on.menu(p, pages), onSelect: () => {} })
    this.found = el('div', 'places found')
    this.foundNote = el('p', 'faint empty')
    this.panes.search.append(this.foundNote, this.found)
    this.handle = el('div', 'resize')
    this.handle.addEventListener('pointerdown', (e) => this.drag(e))
    host.append(this.searchBar, ...Object.values(this.panes), this.handle)
    host.addEventListener('contextmenu', (e) => e.target.closest('input') || e.preventDefault())
    this.words()
  }

  /** Its own words, again in another language. */
  words() {
    this.closeButton.title = t('reader.side.close')
    this.closeButton.setAttribute('aria-label', t('reader.side.close'))
    this.handle.title = t('reader.side.resize')
    this.syncHeader()
    if (this.open) this.show()
  }

  get open() {
    return !this.host.hidden
  }

  /** The panes this engine supports. */
  setTabs(ids) {
    this.has = ids
  }

  placeholderOf(tab) {
    if (tab === 'contents') return t('reader.side.filterContents')
    if (tab === 'bookmarks') return t('reader.side.filterBookmarks')
    if (tab === 'pages') return t('reader.side.goToPage')
    return t('reader.search.placeholder')
  }

  syncHeader() {
    const ph = this.placeholderOf(this.tab)
    this.query.placeholder = ph
    this.query.setAttribute('aria-label', ph)
    const next = this.queries[this.tab] || ''
    if (this.query.value !== next) this.query.value = next
    const isBookmarks = this.tab === 'bookmarks'
    this.markButton.hidden = !isBookmarks
    if (isBookmarks) {
      const marked = this.place.shown.size > 0
      this.markButton.innerHTML = svg(marked ? 'bookmark-off' : 'bookmark-plus')
      this.markButton.title = this.place.markText || (marked ? t('reader.marks.remove') : t('reader.marks.add'))
      this.markButton.setAttribute('aria-label', this.markButton.title)
    }
    const canSwitch = (this.tab === 'contents' || this.tab === 'pages') && this.contents.length > 0 && this.has.includes('pages')
    this.switchButton.hidden = !canSwitch
    if (canSwitch) {
      const toPages = this.tab === 'contents'
      this.switchButton.innerHTML = svg(toPages ? 'layout-grid' : 'list')
      this.switchButton.title = t(toPages ? 'reader.side.pages' : 'reader.side.contents')
      this.switchButton.setAttribute('aria-label', this.switchButton.title)
    }
  }

  onQueryInput() {
    this.queries[this.tab] = this.query.value
    if (this.tab === 'contents') this.drawContents()
    else if (this.tab === 'bookmarks') this.drawMarks()
    else if (this.tab === 'pages') {
      const n = parseInt(this.query.value.trim(), 10)
      const count = this.grid.pictures?.pages?.length || 0
      if (Number.isInteger(n) && n >= 1 && n <= count) this.grid.show({ gridStyle: 'masonry', gridSize: this.panes.pages.clientWidth }, n - 1)
    } else if (this.tab === 'search' && !this.query.value.trim()) {
      this.search('')
    }
  }

  onQueryKey(e) {
    if (e.key === 'Enter') {
      e.preventDefault()
      if (this.tab === 'search') this.search(this.query.value)
      else if (this.tab === 'pages') {
        const n = parseInt(this.query.value.trim(), 10)
        const count = this.grid.pictures?.pages?.length || 0
        if (Number.isInteger(n) && count) this.on.go(Math.max(0, Math.min(count - 1, n - 1)))
      } else if (this.tab === 'contents') this.contentsList.querySelector('.place')?.click()
      else if (this.tab === 'bookmarks') this.marksList.querySelector('.place')?.click()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      if (this.query.value) {
        this.query.value = ''
        this.onQueryInput()
      } else {
        this.on.close()
      }
    }
  }

  /** Opens the floating panel at a pane; falls back to Pages when a comic/PDF has no contents. */
  show(tab = this.tab, chosen = false) {
    if (tab === 'contents' && !this.contents.length && this.has.includes('pages')) tab = 'pages'
    if (!this.has.includes(tab)) tab = this.has[0] || 'bookmarks'
    this.tab = tab
    this.host.hidden = false
    for (const [id, p] of Object.entries(this.panes)) p.hidden = id !== tab
    this.syncHeader()
    if (tab === 'pages') this.grid.show({ gridStyle: 'masonry', gridSize: this.panes.pages.clientWidth }, this.place.pages[0] ?? 0)
    else this.grid.hide()
    this.grid.showCurrent(this.place.pages)
    this.drawContents()
    this.drawMarks()
    if (chosen) {
      this.focusQuery()
      this.on.tab(tab)
    }
  }

  focusQuery() {
    this.query.focus()
    this.query.select()
  }

  hide() {
    this.host.hidden = true
    this.grid.hide()
  }

  /** What the Pages pane shows: the comic's pictures or a PDF's pages. */
  setPictures(pictures) {
    if (this.grid.pictures === pictures) return
    this.grid.pictures = pictures
    this.grid.clear()
  }

  /** Another item: its contents and bookmarks, nothing of the last. */
  load(contents, marks) {
    this.contents = contents
    this.marks = marks
    this.queries = { contents: '', bookmarks: '', pages: '', search: '' }
    this.query.value = ''
    this.grid.clear()
    this.stopSearch()
    this.found.replaceChildren()
    this.foundNote.textContent = ''
    if (this.open) this.show()
  }

  setMarks(marks) {
    this.marks = marks
    this.grid.marked()
    if (this.open) this.drawMarks()
  }

  /** Where the reader is: the place in the contents, the bookmarks it shows, the bookmark button's words and, for pictures, the pages. */
  setPlace(place) {
    this.place = { contentsAt: -1, shown: new Set(), markText: '', pages: [], ...place }
    if (!this.open) return
    this.grid.showCurrent(this.place.pages)
    this.updateContentsPlace()
    this.updateMarksPlace()
  }

  updateContentsPlace() {
    if (this.tab !== 'contents') return
    const at = this.place.contentsAt
    let active = null
    for (const row of this.contentsList.children) {
      const hit = row.dataset.index != null && Number(row.dataset.index) === at
      row.classList.toggle('current', hit)
      if (hit) active = row
    }
    active?.scrollIntoView({ block: 'nearest' })
  }

  updateMarksPlace() {
    if (this.tab !== 'bookmarks' || this.renaming) return
    this.syncHeader()
    for (const { key, el: row } of this.markRows) row.classList.toggle('current', this.place.shown.has(key))
  }

  /** The width changed (the window, or the handle): the pages pane lays its pictures out again. */
  resized() {
    if (this.open && this.tab === 'pages') this.grid.set({ gridStyle: 'masonry', gridSize: this.panes.pages.clientWidth })
  }

  row(label, key, num, current) {
    const r = el('div', 'place')
    r.classList.toggle('current', current)
    r.append(el('span', 'label grow ellipsis', label), el('span', 'num faint', num ?? ''))
    r.title = label
    r.addEventListener('click', (e) => !e.target.closest('input, .x') && this.on.go(key))
    return r
  }

  drawContents() {
    if (this.tab !== 'contents') return
    if (!this.contents.length) {
      this.contentsList.replaceChildren(el('p', 'faint empty', t('reader.side.noContents')))
      return
    }
    const q = (this.queries.contents || '').trim().toLowerCase()
    const at = this.place.contentsAt
    const rows = []
    let active = null
    this.contents.forEach((c, i) => {
      if (q && !c.label.toLowerCase().includes(q) && !String(c.num ?? '').includes(q)) return
      const r = this.row(c.label, c.key, c.num, i === at)
      r.dataset.index = String(i)
      if (c.depth) r.style.paddingInlineStart = `calc(${10 + c.depth * 14}px * var(--g))`
      if (i === at) active = r
      rows.push(r)
    })
    if (!rows.length) this.contentsList.replaceChildren(el('p', 'faint empty', t('reader.side.noMatches')))
    else {
      this.contentsList.replaceChildren(...rows)
      if (!q) active?.scrollIntoView({ block: 'nearest' })
    }
  }

  drawMarks() {
    if (this.tab !== 'bookmarks' || this.renaming) return
    this.syncHeader()
    this.markRows = []
    if (!this.marks.length) {
      const k = this.on.keyOf
      this.marksList.replaceChildren(el('p', 'faint empty', k('bookmark') ? t('reader.marks.noneKey', { key: k('bookmark') }) : t('reader.marks.noneYet')))
      return
    }
    const q = (this.queries.bookmarks || '').trim().toLowerCase()
    const rows = []
    for (const b of this.marks) {
      if (q && !b.text.toLowerCase().includes(q) && !String(b.num ?? '').toLowerCase().includes(q)) continue
      const r = this.row(b.text, b.key, b.num, this.place.shown.has(b.key))
      const x = el('button', 'x', '×')
      x.setAttribute('aria-label', t('reader.marks.remove'))
      x.title = t('reader.marks.remove')
      x.addEventListener('click', () => this.on.remove(b.key))
      r.append(x)
      r.querySelector('.label').addEventListener('dblclick', (e) => this.rename(e.target, b))
      this.markRows.push({ key: b.key, el: r })
      rows.push(r)
    }
    if (!rows.length) this.marksList.replaceChildren(el('p', 'faint empty', t('reader.side.noMatches')))
    else this.marksList.replaceChildren(...rows)
  }

  /** A bookmark's name, edited in place: Enter keeps it, Escape doesn't, an empty one goes back to the place's own. */
  rename(span, b) {
    this.renaming = true
    const input = el('input', 'grow')
    input.value = b.label || b.text
    input.maxLength = 120
    span.replaceWith(input)
    input.focus()
    input.select()
    let done = false
    const finish = (keep) => {
      if (done) return
      done = true
      this.renaming = false
      if (keep && input.value.trim() !== (b.label || b.text)) this.on.rename(b.key, input.value.trim())
      else this.drawMarks()
    }
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === 'Escape') {
        e.preventDefault()
        finish(e.key === 'Enter')
      }
    })
    input.addEventListener('blur', () => finish(true))
  }

  /** Shows the search pane with `text` searched for. */
  find(text) {
    if (text != null) this.queries.search = text
    this.show('search', true)
    this.focusQuery()
    if (text) this.search(text)
  }

  stopSearch() {
    this.searching = (this.searching || 0) + 1
    this.on.stopSearch?.()
  }

  /** Results as they come, under the chapter they are in; a new search or an empty one ends the last. */
  async search(text) {
    this.stopSearch()
    const run = this.searching
    this.found.replaceChildren()
    text = text.trim()
    if (!text) {
      this.foundNote.textContent = ''
      return
    }
    this.foundNote.textContent = t('reader.search.searching')
    let count = 0
    try {
      for await (const r of this.on.search(text)) {
        if (run !== this.searching) return
        if (r.progress != null) {
          const percent = Math.round(r.progress * 100)
          this.foundNote.textContent = count ? t('reader.search.progressFound', { percent, count: count.toLocaleString() }, count) : t('reader.search.progress', { percent })
          continue
        }
        if (!r.items?.length) continue
        if (r.label) this.found.append(el('div', 'group faint', r.label))
        for (const it of r.items) {
          if (count >= FOUND_MAX) break
          const row = el('div', 'place hit')
          const ex = it.excerpt || {}
          row.append(document.createTextNode(ex.pre || ''), el('mark', '', ex.match || ''), document.createTextNode(ex.post || ''))
          row.addEventListener('click', () => {
            for (const x of this.found.querySelectorAll('.current')) x.classList.remove('current')
            row.classList.add('current')
            this.on.go(it.key)
          })
          this.found.append(row)
          count++
        }
      }
    } catch (e) {
      if (run === this.searching) this.foundNote.textContent = t('reader.search.failed', { error: e.message || e })
      return
    }
    if (run !== this.searching) return
    this.foundNote.textContent = !count ? t('reader.search.none') : count >= FOUND_MAX ? t('reader.search.foundMore', { count: count.toLocaleString() }) : t('reader.search.found', { count: count.toLocaleString() }, count)
  }

  /** Dragging the inner edge; the width is told as it changes and kept once it is let go. */
  drag(e) {
    e.preventDefault()
    const start = { x: e.clientX, w: this.host.offsetWidth }
    const flip = document.body.classList.contains('side-right') ? -1 : 1
    let w = start.w
    const move = (ev) => {
      w = Math.round(Math.min(SIDE_MAX, Math.max(SIDE_MIN, start.w + flip * (ev.clientX - start.x))))
      this.on.resizing(w)
    }
    const up = () => {
      this.handle.releasePointerCapture?.(e.pointerId)
      this.handle.removeEventListener('pointermove', move)
      this.handle.removeEventListener('pointerup', up)
      this.handle.removeEventListener('pointercancel', up)
      if (w !== start.w) this.on.resized(w)
    }
    this.handle.setPointerCapture?.(e.pointerId)
    this.handle.addEventListener('pointermove', move)
    this.handle.addEventListener('pointerup', up)
    this.handle.addEventListener('pointercancel', up)
  }
}
