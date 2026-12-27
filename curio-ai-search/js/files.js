// The files of a model, kept in the plugin's folder on this computer (`plugin-data/curio.ai-search` beside Curio's settings) as `<model>-<revision>/<file>`.

const curio = Curio.connect()

const addressOf = (model, file) => `https://huggingface.co/${model.repo}/resolve/${model.revision}/${file}`
const nameOf = (model, file) => `${model.id}-${model.revision.slice(0, 7)}/${file}`

/** Whether the page shows on the computer with the library, whose files and graphics card it needs: on another device it has no storage of its own. */
export const onComputer = () => (typeof caches === 'undefined' ? Promise.resolve(false) : caches.keys().then(() => true, () => false))

/** The files of `model` that aren't on this computer yet. */
export async function missingFiles(model) {
  const there = new Set((await curio.plugin.data.list()).map((f) => f.name))
  return model.files.filter((f) => !there.has(nameOf(model, f)))
}

/** The file of `model` as a blob, null when it isn't on this computer. */
export const readFile = (model, file) => curio.plugin.data.get({ name: nameOf(model, file) }).catch((e) => {
  if (e.code === 'not_found') return null
  throw e
})

async function keep(model, file, blob) {
  const { url } = await curio.plugin.data.writeUrl({ name: nameOf(model, file) })
  const res = await fetch(url, { method: 'PUT', body: blob })
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error?.message ?? `The model can't be saved (${res.status})`)
}

/** Gets what is missing of the model, telling `progress` the percentage. Only this uses the network. */
export async function downloadFiles(model, progress, signal) {
  const sizes = new Map()
  const files = await missingFiles(model)
  const answers = await Promise.all(files.map((f) => fetch(addressOf(model, f), { signal })))
  const bad = answers.find((r) => !r.ok)
  if (bad) throw new Error(`The model can't be downloaded (${bad.status})`)
  const total = answers.reduce((n, r) => n + Number(r.headers.get('content-length') || 0), 0)
  await Promise.all(answers.map(async (r, i) => {
    const count = new TransformStream({
      transform(chunk, out) {
        sizes.set(i, (sizes.get(i) || 0) + chunk.length)
        if (total) progress(Math.min(100, Math.round(([...sizes.values()].reduce((a, b) => a + b, 0) / total) * 100)))
        out.enqueue(chunk)
      },
    })
    await keep(model, files[i], await new Response(r.body.pipeThrough(count)).blob())
  }))
  await remove(model, model.builds.flatMap((b) => b.files).filter((f) => !model.files.includes(f)))
}

/** Keeps the files of `model` among `files` (chosen from a folder) as if they had been downloaded. */
export async function takeFiles(model, files) {
  for (const name of model.files) {
    const file = [...files].find((f) => f.name === name.split('/').pop())
    if (file) await keep(model, name, file)
  }
}

const remove = (model, files) => Promise.all([...new Set(files)].map((f) => curio.plugin.data.set({ name: nameOf(model, f), data: null })))

export const removeFiles = (model) => remove(model, model.builds.flatMap((b) => b.files))
