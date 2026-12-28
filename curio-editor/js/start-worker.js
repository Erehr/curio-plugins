/** Starts the module at `url` as a worker. A page on another device has no origin and may only start one from text of its own, which loads the module and keeps what is sent to it until then. */
export function startWorker(url) {
  try {
    // where there is none most browsers refuse at once, but in Firefox the worker fails later
    if (self.origin !== 'null') return new Worker(url, { type: 'module' })
  } catch {}
  const text = `const kept = [], hold = (e) => kept.push(e)
addEventListener('message', hold)
import(${JSON.stringify(String(url))}).then(() => {
  removeEventListener('message', hold)
  for (const e of kept) dispatchEvent(new MessageEvent('message', { data: e.data }))
}, (e) => setTimeout(() => { throw e }))`
  return new Worker(URL.createObjectURL(new Blob([text], { type: 'text/javascript' })))
}
