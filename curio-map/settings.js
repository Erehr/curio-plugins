// The plugin's part of Settings: the street maps downloaded. The view hears of their removal by the channel.
const curio = Curio.connect()
const $ = (id) => document.getElementById(id)
const channel = new BroadcastChannel('curio-map')
const failed = (e) => curio.ui.notify({ text: e.message, kind: 'error' })

const streets = async () => (await curio.plugin.data.list()).filter((f) => f.name.startsWith('streets/'))
async function draw() {
  const bytes = (await streets()).reduce((n, f) => n + f.size, 0)
  $('streets').textContent = bytes ? `${Math.max(1, Math.round(bytes / 1e6)).toLocaleString()} MB on this device` : 'None downloaded. The Map view offers the download.'
  $('remove').hidden = !bytes
}

$('remove').onclick = async () => {
  try {
    for (const { name } of await streets()) await curio.plugin.data.set({ name, data: null })
    channel.postMessage({})
    await draw()
  } catch (e) {
    failed(e)
  }
}
channel.onmessage = () => draw().catch(() => {})

// shown once filled in, as Curio unfolds it at the height it has then
await draw().finally(() => (document.body.hidden = false))
