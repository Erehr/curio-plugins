// The plugin's options in Settings. The view may be open in any window and hears of changes by plugin.settingsChanged and, for what isn't a setting, by the channel.
import { MODELS, detailOf, fitted } from './js/models.js'
import { missingFiles, onComputer, removeFiles } from './js/files.js'

const curio = Curio.connect()
const $ = (id) => document.getElementById(id)
const channel = new BroadcastChannel('ai-search')
const DETAILS = { fast: 'Fast', standard: 'Standard', precise: 'Precise' }
let [model, settings] = await Promise.all([fitted(MODELS[0]), curio.plugin.settings.get()])

const act = (id, event, work) => $(id).addEventListener(event, () => work().catch((e) => curio.ui.notify({ text: e.message, kind: 'error' })))
const save = (values) => curio.plugin.settings.set({ values: Object.assign(settings, values) })

function draw() {
  $('indexing').checked = !settings.paused
  $('detail').replaceChildren(...model.details.map((d) => {
    const on = d.id === detailOf(model, settings.detail).id
    const b = document.createElement('button')
    b.type = 'button'
    b.className = `seg-btn${on ? ' active' : ''}`
    b.textContent = DETAILS[d.id]
    b.setAttribute('aria-pressed', String(on))
    b.onclick = () => save({ detail: d.id }).then(draw)
    return b
  }))
}

async function drawIndex() {
  const bytes = (await curio.plugin.cache.list()).reduce((n, f) => n + f.size, 0)
  const large = bytes >= 1024 * 1024
  $('index-info').textContent = bytes ? `${(bytes / (large ? 1024 * 1024 : 1024)).toLocaleString(undefined, { maximumFractionDigits: large ? 1 : 0 })} ${large ? 'MB' : 'KB'}` : 'Empty'
  $('clear').disabled = !bytes
}

async function drawModel() {
  const missing = (await onComputer()) ? (await missingFiles(model)).length : model.files.length
  $('model-info').textContent = missing ? `${model.name}, not downloaded. AI search in the sidebar offers the download.` : `${model.name}, ${model.megabytes} MB on this computer`
  $('remove').hidden = missing === model.files.length
}

act('indexing', 'change', () => save({ paused: !$('indexing').checked }))
act('clear', 'click', async () => {
  // it would be made again at once
  await save({ paused: true })
  draw()
  await curio.plugin.cache.clear()
  channel.postMessage({ cleared: (await curio.library.info()).id })
  await drawIndex()
})
act('remove', 'click', async () => {
  await removeFiles(model)
  channel.postMessage({ model: true })
  await drawModel()
})
channel.onmessage = ({ data }) => data.model && drawModel()
curio.on('plugin.settingsChanged', ({ data }) => {
  settings = data
  draw()
})

draw()
// shown once filled in, as Curio unfolds it at the height it has then
await Promise.all([drawIndex(), drawModel()]).finally(() => (document.body.hidden = false))
setInterval(() => drawIndex().catch(() => {}), 5000)
