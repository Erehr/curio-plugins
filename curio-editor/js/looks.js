// The panel under Presets.
import { slider } from './controls.js'
import { chooseParts } from './dialog.js'
import { applied, BUILT_IN, isOn, without } from './presets.js'
import { changedIn, clean, copy, defaults, partsOf, SECTIONS, untouched, WHOLE } from './settings.js'
import { make } from './stage.js'

const LOOK_SIDE = 220
/** How many small pictures are made before the window gets to do something else. */
const AT_ONCE = 4

export class Looks {
  constructor(sheet, editor) {
    this.editor = editor
    const page = make('div', 'page-of', sheet)
    const head = make('div', 'head', page)
    make('span', '', head, { textContent: 'Presets' })
    this.add = editor.button(page, 'btn', 'plus', 'Save as preset', () => this.#save())
    const strength = make('div', '', page)
    this.strength = slider(strength, { name: 'Strength', min: 0, max: 100, step: 1, start: 100 }, () => editor.settings.look?.strength ?? 100, (v, done) => {
      const look = this.find(editor.settings.look?.id)
      if (look) editor.change((s) => Object.assign(s, applied(look, v, s, this.find)), done)
    })
    this.strengthBox = strength
    this.groups = make('div', 'look-groups', page)
    this.tiles = []
    this.drawn = null
  }

  find = (id) => [...BUILT_IN.flatMap(([, list]) => list), ...this.editor.looks].find((l) => l.id === id)

  /** Builds the tiles, again when own presets changed. */
  lay() {
    this.groups.replaceChildren()
    this.tiles = []
    this.drawn = null
    this.#group('', [{ id: null, name: 'Original' }])
    if (this.editor.looks.length) this.#group('My presets', this.editor.looks)
    for (const [name, list] of BUILT_IN) this.#group(name, list)
  }

  #group(name, list) {
    const { editor } = this
    if (name) make('div', 'look-group', this.groups, { textContent: name })
    const box = make('div', 'looks', this.groups)
    for (const l of list) {
      const el = make('div', 'look', box, { role: 'button', tabIndex: 0 })
      const canvas = make('canvas', '', el)
      make('span', '', el, { textContent: l.name })
      const result = (s) => (l.id ? applied(l, 100, s, this.find) : { ...defaults(), crop: copy(s.crop) })
      const choose = () => {
        editor.stage.peek(null)
        editor.change((s) => Object.assign(s, result(s)))
      }
      el.addEventListener('click', choose)
      el.addEventListener('keydown', (e) => e.target === el && (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), choose()))
      // the picture shows it while the pointer is over it
      el.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && editor.open && editor.stage.peek(result(editor.settings)))
      el.addEventListener('pointerleave', () => editor.stage.peek(null))
      if (editor.looks.includes(l)) editor.button(el, 'icon-btn', 'menu', 'More', (e) => {
        e.stopPropagation()
        this.#menu(l)
      })
      this.tiles.push({ l, el, canvas, result })
    }
  }

  async #menu(l) {
    const { editor } = this
    const { ui } = editor.curio
    const { id } = await ui.menu({ items: [{ id: 'rename', label: 'Rename', icon: 'pencil' }, { id: 'update', label: 'Update with current settings', icon: 'refresh', disabled: !editor.open || untouched(editor.settings) }, { separator: true }, { id: 'remove', label: 'Remove', icon: 'trash' }] }).catch(() => ({}))
    if (id === 'rename') {
      const { value } = await ui.prompt({ title: 'Rename preset', value: l.name }).catch(() => ({}))
      if (!value?.trim()) return
      l.name = value.trim().slice(0, 60)
    } else if (id === 'update') {
      const known = clean({})
      const parts = SECTIONS.map(([k]) => k).filter((k) => k !== 'crop' && Object.keys(partsOf(known, [k])).some((key) => key in l.settings))
      l.settings = partsOf(editor.settings, parts)
      this.#choose(l)
    } else if (id === 'remove') editor.looks = editor.looks.filter((x) => x !== l)
    else return
    editor.saveOptions()
    this.lay()
    this.show()
  }

  /** The settings are those of the preset, so it is the one that is chosen. */
  #choose(l) {
    this.editor.change((s) => (s.look = { id: l.id, strength: 100, before: Object.fromEntries(Object.keys(l.settings).map((k) => [k, defaults()[k]])) }))
  }

  async #save() {
    const { editor } = this
    const parts = SECTIONS.filter(([k]) => k !== 'crop' && changedIn(editor.settings, k)).map(([k, name]) => [k, name, k !== 'masks'])
    const answer = await chooseParts({ title: 'New preset', ok: 'Save', parts, name: '' })
    if (!answer) return
    const l = { id: `own-${Date.now()}`, name: answer.name.slice(0, 60), settings: partsOf(editor.settings, answer.parts) }
    editor.looks = [...editor.looks, l]
    editor.saveOptions()
    this.lay()
    this.#choose(l)
  }

  show() {
    const { editor } = this
    const { settings, open } = editor
    if (!this.tiles.length) this.lay()
    const on = isOn(settings, this.find) ? settings.look.id : null
    this.strengthBox.hidden = !on
    this.strength.show()
    this.add.disabled = !open || untouched({ ...settings, crop: { ...WHOLE } })
    this.groups.hidden = !open
    const plain = untouched({ ...settings, crop: { ...WHOLE } })
    for (const { l, el } of this.tiles) el.classList.toggle('on', l.id ? l.id === on : plain)
    if (!open) return
    // each is shown on the picture as it is without the preset in use
    const base = without(settings, this.find)
    const key = `${open.id} ${JSON.stringify(base)}`
    if (this.drawn === key) return
    this.drawn = key
    const { engine } = editor
    const next = (i) => {
      if (this.drawn !== key || !engine.picture) return
      for (const { canvas, result } of this.tiles.slice(i, i + AT_ONCE)) {
        const image = engine.thumb(result(base), LOOK_SIDE)
        Object.assign(canvas, { width: image.width, height: image.height })
        canvas.getContext('2d').putImageData(image, 0, 0)
      }
      if (i + AT_ONCE < this.tiles.length) requestAnimationFrame(() => next(i + AT_ONCE))
    }
    next(0)
  }
}
