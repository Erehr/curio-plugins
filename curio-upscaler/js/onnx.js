// What an ONNX file says goes into its model and comes out, read without running it.

const text = new TextDecoder()

/** The fields of a protobuf message in `b` between two places, as `[number, value]` or `[number, from, to]`. */
function* fields(b, from, to) {
  let i = from
  // a file still being copied ends too soon
  to = Math.min(to, b.length)
  const number = () => {
    let n = 0
    let times = 1
    let x
    do {
      x = b[i++]
      n += (x & 127) * times
      times *= 128
    } while (x > 127)
    return n
  }
  while (i < to) {
    const key = number()
    const field = Math.floor(key / 8)
    const kind = key % 8
    if (kind === 0) yield [field, number()]
    else if (kind === 2) {
      const length = number()
      yield [field, i, i + length]
      i += length
    } else if (kind === 1 || kind === 5) i += kind === 1 ? 8 : 4
    else throw new Error('This is not an ONNX file')
  }
}
const all = (b, from, to, field) => [...fields(b, from, to)].filter((f) => f[0] === field)

/** The inputs a model needs, as `{ name, type, dims }`: `type` is ONNX's number for it, a dimension its size, its name where it varies, or null where nothing is known. */
export function inputsOf(b) {
  const [graph] = all(b, 0, b.length, 7)
  if (!graph) throw new Error('This is not an ONNX file')
  const string = ([, from, to]) => text.decode(b.subarray(from, to))
  const inputs = all(b, graph[1], graph[2], 11).map(([, from, to]) => {
    const [tensor] = all(b, from, to, 2).flatMap(([, x, y]) => all(b, x, y, 1))
    const [type] = tensor ? all(b, tensor[1], tensor[2], 1) : []
    const [shape] = tensor ? all(b, tensor[1], tensor[2], 2) : []
    const dims = shape ? all(b, shape[1], shape[2], 1).map(([, x, y]) => {
      const [dim] = fields(b, x, y)
      // some programs write -1 for a size that varies, which reads as a huge number here
      return !dim ? null : dim[0] !== 1 ? string(dim) : dim[1] > 0 && dim[1] < 2 ** 31 ? dim[1] : null
    }) : []
    return { name: string(all(b, from, to, 1)[0]), type: type?.[1], dims }
  })
  if (inputs.length < 2) return inputs
  // older files list the weights as inputs too
  const weights = new Set(all(b, graph[1], graph[2], 5).map(([, from, to]) => all(b, from, to, 8)[0]).filter(Boolean).map(string))
  return inputs.filter((i) => !weights.has(i.name))
}
