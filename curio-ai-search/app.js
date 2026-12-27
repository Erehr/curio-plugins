// The view: hands what a search finds to Curio's grid. It shows nothing itself but how to get the model.
import { MODELS, detailOf, fitted, keyOf, textKeyOf } from './js/models.js'
import { downloadFiles, missingFiles, onComputer, takeFiles } from './js/files.js'
import { Embedder } from './js/embedder.js'
import { Vectors } from './js/vectors.js'
import { Indexer } from './js/indexer.js'
import { ranked } from './js/search.js'

const curio = Curio.connect()
const $ = (id) => document.getElementById(id)
// with settings.js, for what isn't a setting
const channel = new BroadcastChannel('ai-search')
// as many as Curio takes, as its filters pick from these
const SHOWN = 5000

const model = await fitted(MODELS[0])
const embedder = new Embedder(model)
let settings = { detail: 'standard', paused: false }
let vectors = null
let texts = null
let indexer = null
// whether the model is there, and whether the index is read
let ready = false
let opened = false
let words = ''
let like = null
let viewed = true
const onShow = () => viewed && !document.hidden

const notify = (text, kind = 'info') => curio.ui.notify({ text, kind }).catch(() => {})
const failed = (e) => notify(e?.message || String(e), 'error')
// one after another, as each leaves the index in a state the next starts from
let turn = Promise.resolve()
const inTurn = (work) => (turn = turn.then(work).catch(failed))

// ------------------------------------------------------------------ results

let search = 0
const list = (ids, title) => curio.view.showItems({ ids, title })

async function find() {
  const mine = ++search
  if (!ready) return
  // which searches by itself once it is read, and may have failed before
  if (!opened) return inTurn(() => opened || openIndex())
  if (!like && !words) return list(null)
  try {
    if (like) {
      const vector = vectors.of(like)
      if (vector) return await list(vectors.nearest(vector, SHOWN).map((f) => f.id).filter((id) => indexer.items.has(id)), `Similar to ${indexer.items.get(like).name}`)
      notify('This asset has no indexed picture to compare.')
      return await list(null)
    }
    const { items } = indexer
    const wanted = await embedder.search(words)
    if (mine !== search) return
    const found = ranked(wanted, { model, pictures: vectors, texts, items, limit: SHOWN })
    await list(found.length ? found : null)
  } catch (e) {
    if (mine !== search) return
    failed(new Error(`The search failed: ${e.message}`))
    await list(null)
  }
}

// ------------------------------------------------------------------ the index

// work done sooner than this shows no progress
const QUIET_MS = 3000
const TELL_MS = 1000

/** Progress in Curio's own notices, whose Cancel calls `cancelled`. */
class Progress {
  constructor(title, cancelled) {
    Object.assign(this, { title, cancelled, job: null, since: 0, told: 0 })
  }

  async tell(done, total, text) {
    const now = Date.now()
    this.since ||= now
    if (now - this.since < QUIET_MS || now - this.told < TELL_MS) return
    this.told = now
    // it ends by itself once the page is gone, and one update after a slow picture brings it back
    this.job ??= curio.job.start({ title: this.title, total, timeout: 30 })
    const mine = this.job
    const { cancelled } = await curio.job.update({ job: (await mine).job, done, total, text })
    if (!cancelled || this.job !== mine) return
    this.job = null
    this.since = 0
    this.cancelled()
  }

  async end(error) {
    const mine = this.job
    this.job = null
    this.since = this.told = 0
    if (mine) await curio.job.finish({ job: (await mine).job, error })
  }
}

const indexing = new Progress('Indexing for AI search', () => {
  save({ paused: true })
  indexer.stop()
  notify('Indexing is off. Turn it on again in Settings › Plugins › AI search.')
})

function told({ done, total, texts, running, error }) {
  if (running) return indexing.tell(done, Math.max(total, done), texts ? 'Names, notes and tags' : '').catch(() => {})
  indexing.end(error?.message).catch(() => {})
  if (error) failed(new Error(`Indexing stopped: ${error.message}`))
}

let looking = null
// the items to read again, null when it may be any
let changed = []
/** Reads the items `ids` again, or all with null, shortly after the last of several changes. */
function lookSoon(ids) {
  changed = changed && ids && [...changed, ...ids]
  clearTimeout(looking)
  looking = setTimeout(() => inTurn(() => opened && look()), 2000)
}

async function look(all) {
  const ids = all ? null : changed
  changed = []
  try {
    await indexer.look(ids && [...new Set(ids)])
  } catch (e) {
    changed = null
    throw e
  }
  if (settings.paused) await indexer.save()
  else indexer.start()
}

async function openIndex() {
  opened = false
  await indexer?.stop()
  const detail = detailOf(model, settings.detail)
  vectors = new Vectors(curio, keyOf(model, detail), model.dim)
  texts = new Vectors(curio, textKeyOf(model), model.dim)
  indexer = new Indexer(curio, embedder, vectors, texts, detail, told)
  await Promise.all([vectors.load(), texts.load()])
  await look(true)
  opened = true
  await find()
}

// ------------------------------------------------------------------ the model

async function begin() {
  if (!(await onComputer())) {
    $('setup').hidden = false
    $('setup-title').textContent = 'AI search works on a computer'
    $('setup-text').textContent = 'Open this library in Curio on the computer that holds it.'
    document.querySelector('.setup-actions').hidden = true
    return
  }
  ready = !(await missingFiles(model)).length
  $('setup').hidden = ready
  embedder.hold(ready && onShow())
  if (ready) return openIndex()
  opened = false
  await indexer?.stop()
  await embedder.unload()
  await list(null)
  $('setup-title').textContent = `${model.name} is needed`
  $('setup-size').textContent = `It is downloaded once from huggingface.co, about ${model.megabytes} MB.`
  $('setup-note').textContent = model.card ? '' : 'No graphics card can be used here, so indexing is slow.'
}

/** Does `work`, which gets files of the model, and goes on with them. */
async function getting(work) {
  $('download').disabled = $('choose').disabled = true
  try {
    await work()
    channel.postMessage({ model: true })
    await inTurn(begin)
  } catch (e) {
    $('setup-note').textContent = e.name === 'AbortError' ? '' : e.message
  } finally {
    $('download').disabled = $('choose').disabled = false
  }
}

$('download').addEventListener('click', () => getting(async () => {
  const stop = new AbortController()
  const progress = new Progress(`Downloading ${model.name}`, () => stop.abort())
  try {
    await downloadFiles(model, (percent) => progress.tell(percent, 100, `${model.megabytes} MB`).catch(() => {}), stop.signal)
  } finally {
    progress.end().catch(() => {})
  }
}))
$('choose').addEventListener('click', () => $('folder').click())
$('folder').addEventListener('change', () => getting(async () => {
  await takeFiles(model, $('folder').files)
  $('folder').value = ''
  const missing = await missingFiles(model)
  if (missing.length) throw new Error(`Still missing: ${missing.join(', ')}`)
}))

// ------------------------------------------------------------------ what comes from Curio and Settings

const save = (values) => curio.plugin.settings.set({ values: Object.assign(settings, values) }).catch(failed)

curio.on('plugin.settingsChanged', ({ data }) => inTurn(async () => {
  const was = settings
  settings = { ...settings, ...data }
  if (!ready) return
  if (settings.detail !== was.detail || !opened) await openIndex()
  else if (settings.paused) await indexer.stop()
  else if (was.paused) await look()
}))
channel.onmessage = ({ data }) => inTurn(async () => {
  if (data.model) return begin()
  if (!ready || data.cleared !== (await curio.library.info()).id) return
  await indexer.stop()
  await vectors.clear()
  await texts.clear()
  await openIndex()
})

let typing = null
curio.on('plugin.search', ({ data }) => {
  words = data.text.trim()
  like = null
  indexer?.rest()
  clearTimeout(typing)
  typing = setTimeout(() => find().catch(failed), words ? 200 : 0)
})
// Find similar in an item's menu, which may come before the index is read
curio.on('plugin.run', ({ data }) => {
  if (!data.items?.length) return
  like = data.items[0]
  clearTimeout(typing)
  find().catch(failed)
})

// its page or its list in the grid
const VIEW = 'view:curio.ai-search/search'
curio.on('view.changed', ({ data }) => {
  viewed = data.view === VIEW || (data.show === 'listed' && data.path === VIEW)
  embedder.hold(ready && onShow())
})
document.addEventListener('visibilitychange', () => embedder.hold(ready && onShow()))

for (const event of ['items.added', 'items.removed', 'items.changed']) curio.on(event, ({ data }) => {
  if (data.what === 'palette') return
  if (data.what === 'thumbnail') indexer?.forget(data.ids)
  lookSoon(data.ids.length ? data.ids : null)
})
// also told of when a tag is given to an item, and without the items that a renamed or deleted one was on
for (const event of ['tags.changed', 'folders.changed']) curio.on(event, () => lookSoon([]))

settings = { ...settings, ...(await curio.plugin.settings.get()) }
inTurn(begin)
