import { step, tile } from './engine.js'

self.onmessage = async ({ data: { id, task } }) => {
  try {
    const out = await (task.pixels ? tile(task) : step(task))
    self.postMessage({ id, out }, out.buffer ? [out.buffer] : [])
  } catch (e) {
    self.postMessage({ id, error: String(e?.message || e) })
  }
}
