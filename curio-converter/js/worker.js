import { convert } from './convert.js'

self.onmessage = async ({ data: { url, options } }) => {
  try {
    const res = await fetch(url)
    if (!res.ok) throw new Error('The file could not be read')
    const out = await convert(new Uint8Array(await res.arrayBuffer()), options)
    self.postMessage(out, out.bytes ? [out.bytes.buffer] : [])
  } catch (e) {
    self.postMessage({ error: String(e?.message || e) })
  }
}
