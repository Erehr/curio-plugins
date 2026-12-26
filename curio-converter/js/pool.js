// Pictures converted side by side, each in a worker of its own, as many as the processor and memory take.
import { convert } from './convert.js'

const WORKERS = Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 4) - 2))
/** Megapixels worked on at once; a larger picture goes alone. */
const MEGAPIXELS = 90

const queue = []
const free = []
let running = 0
let loaded = 0
let inPage = false

function start(worker, { url, options }) {
  return new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) => resolve(data)
    worker.onerror = (e) => reject(new Error(e.message || 'worker'))
    worker.postMessage({ url, options })
  })
}

async function work(task) {
  if (!inPage) {
    let worker = free.pop()
    const fresh = !worker
    try {
      worker ??= new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
      const out = await start(worker, task)
      free.push(worker)
      return out
    } catch (e) {
      worker?.terminate()
      if (!fresh) throw e
      // a page on another device has no origin, so its workers don't start
      inPage = true
    }
  }
  const res = await fetch(task.url)
  if (!res.ok) throw new Error('The file could not be read')
  return convert(new Uint8Array(await res.arrayBuffer()), task.options)
}

function next() {
  while (queue.length && running < (inPage ? 1 : WORKERS) && (!running || loaded + queue[0].weight <= MEGAPIXELS)) {
    const task = queue.shift()
    running++
    loaded += task.weight
    work(task).then((out) => (out.error ? task.reject(new Error(out.error)) : task.resolve(out)), task.reject).finally(() => {
      running--
      loaded -= task.weight
      next()
    })
  }
}

/** Converts the file at `url`, a picture of `weight` megapixels. `first` puts it before those waiting, `signal` takes it off the list while it waits. */
export function run({ url, options, weight = 1, first = false, signal }) {
  return new Promise((resolve, reject) => {
    const task = { url, options, weight, resolve, reject }
    if (first) queue.unshift(task)
    else queue.push(task)
    signal?.addEventListener('abort', () => {
      const i = queue.indexOf(task)
      if (i >= 0) queue.splice(i, 1)
      reject(new DOMException('Stopped', 'AbortError'))
    })
    next()
  })
}
