// The plugin's part of Settings: copies of yt-dlp and gallery-dl of its own, which nothing but a press of these buttons downloads or updates.
import { ready, t } from './text.js'

const curio = Curio.connect()
const NAMES = ['yt-dlp', 'gallery-dl']
// the program each job is about, how far it got, and what came of the last press by program
const jobs = new Map()
const progress = new Map()
const notes = new Map()

function button(label, act) {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = 'btn small'
  b.textContent = label
  b.onclick = act
  return b
}

function stateOf(tool) {
  // not known yet, with room for the line it gets
  if (tool.pending) return '\u00a0'
  if (tool.job) return t('downloader.tools.downloading', { size: progress.get(tool.job) ?? '' }).trim()
  const { error, newest } = notes.get(tool.name) ?? {}
  if (error) return error
  if (!tool.found) return t('downloader.tools.none')
  const what = tool.chosen ? 'chosen' : !tool.own ? 'computer' : newest ? 'newest' : 'own'
  return [tool.version, t(`downloader.tools.${what}`)].filter(Boolean).join(' · ')
}

async function press(tool, act) {
  notes.delete(tool.name)
  try {
    await act()
  } catch (e) {
    notes.set(tool.name, { error: e.message })
  }
  await draw()
}

const download = (tool) => press(tool, async () => jobs.set((await curio.tool.download({ name: tool.name })).job, tool.name))
const remove = (tool) => press(tool, () => curio.tool.remove({ name: tool.name }))
const cancel = (tool) => press(tool, () => curio.job.cancel({ job: tool.job }))

function row(tool) {
  const el = document.createElement('div')
  el.className = 'option'
  el.dataset.tool = tool.name
  const [text, buttons, name, state] = ['div', 'div', 'span', 'span'].map((tag) => document.createElement(tag))
  name.textContent = tool.title
  state.textContent = stateOf(tool)
  text.append(name, state)
  if (tool.job) buttons.append(button(t('downloader.tools.cancel'), () => cancel(tool)))
  else if (!tool.chosen && !tool.pending) {
    if (tool.downloadable) buttons.append(button(t(`downloader.tools.${tool.own ? 'update' : 'download'}`), () => download(tool)))
    if (tool.own) buttons.append(button(t('downloader.tools.remove'), () => remove(tool)))
  }
  el.append(text, buttons)
  return el
}

let drawn = 0
async function draw() {
  const turn = ++drawn
  const tools = await curio.tool.list()
  if (turn !== drawn) return
  for (const tool of tools) if (tool.job) jobs.set(tool.job, tool.name)
  document.body.replaceChildren(...NAMES.map((name) => row(tools.find((x) => x.name === name))))
}

curio.on('job.progress', ({ data }) => {
  if (!jobs.has(data.job)) return
  progress.set(data.job, `${data.done}/${data.total} MB`)
  draw()
})
curio.on('job.finished', ({ data }) => {
  const name = jobs.get(data.id)
  if (name && data.state === 'failed') notes.set(name, { error: data.error })
  else if (name && data.state === 'done') notes.set(name, { newest: !data.result.changed })
  draw()
})
// Downloads may have started one
curio.on('job.started', draw)
window.addEventListener('focus', draw)

await ready
// shown once filled in, but the first look for the programs runs each of them, which can take seconds
const first = draw()
await Promise.race([first, new Promise((ok) => setTimeout(ok, 200))]).catch(() => {})
if (!document.querySelector('.option')) document.body.replaceChildren(...NAMES.map((name) => row({ name, title: name, pending: true })))
document.body.hidden = false
await first
