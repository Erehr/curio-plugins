import { fileOf } from './file.js'

self.onmessage = async ({ data }) => {
  try {
    const out = await fileOf(data)
    self.postMessage(out, [out.bytes.buffer])
  } catch (e) {
    self.postMessage({ error: String(e?.message || e) })
  }
}
self.postMessage('ready')
