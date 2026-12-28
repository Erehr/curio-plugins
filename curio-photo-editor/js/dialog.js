// Asks which sections to take, for a new preset and for copying settings.
import { check } from './controls.js'
import { make } from './stage.js'

/** `parts` are `[key, name, ticked]`. Answers `{ name, parts }`, or nothing when it is closed. */
export function chooseParts({ title, ok, parts, name = null }) {
  const box = make('dialog', 'ask', document.body)
  // no form: the page is not allowed to submit one
  const form = make('div', 'ask-body', box)
  make('h2', '', form, { textContent: title })
  const input = name === null ? null : make('input', 'field', form, { type: 'text', placeholder: 'Name', value: name, maxLength: 60, ariaLabel: 'Name' })
  const list = make('div', 'parts', form)
  const taken = new Set(parts.filter(([, , on]) => on).map(([k]) => k))
  const foot = make('div', 'answers', form)
  make('button', 'btn', foot, { type: 'button', textContent: 'Cancel' }).addEventListener('click', () => box.close())
  const okButton = make('button', 'btn primary', foot, { type: 'button', textContent: ok })
  const enough = () => (okButton.disabled = !taken.size || (input && !input.value.trim()))
  for (const [k, text] of parts) check(list, text, () => taken.has(k), (on) => {
    taken[on ? 'add' : 'delete'](k)
    enough()
  }).show()
  input?.addEventListener('input', enough)
  enough()
  // the keys of the editor are for the picture
  box.addEventListener('keydown', (e) => {
    e.stopPropagation()
    if (e.key === 'Enter' && e.target === input) okButton.click()
  })
  box.addEventListener('pointerdown', (e) => e.target === box && box.close())
  return new Promise((resolve) => {
    let answer = null
    okButton.addEventListener('click', () => {
      answer = { name: input?.value.trim(), parts: parts.map(([k]) => k).filter((k) => taken.has(k)) }
      box.close()
    })
    box.addEventListener('close', () => {
      box.remove()
      resolve(answer)
    })
    box.showModal()
    input?.focus()
  })
}
