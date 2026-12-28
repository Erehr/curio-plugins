// Develops a picture on the graphics card. The view and the saved file come from the same shader, so they match.
// What needs a pixel's surroundings (highlights, shadows, clarity, haze) comes from small maps made once for each picture. No setting changes them.
import { context, draw, free, program, set, target, texture } from './gl.js'
import { canvasOf } from './picture.js'
import { linear, toLab } from './color.js'
import { BLUR, BOTH, BRIGHT, COPY, DEVELOP, FIT, JOIN, LOWEST, MEASURE } from './shaders.js'
import { beforeGlow, defaults, forShader, geometry, WHOLE } from './settings.js'

const MAP_SIDE = 1024
/** The surroundings highlights and shadows look at, and those of clarity: how wide in parts of the map's side, and how strong an edge has to be to be kept. */
const AROUND = { tone: { reach: 0.015, even: 0.16 }, clarity: { reach: 0.02, even: 1.2 } }
const HAZE_REACH = 7
const HISTOGRAM_SIDE = 320
const TILE = 2048
const GLOW_SIDE = 360

/** Gives the pixels of a picture that can't be seen the colors next to them. What looks around a pixel would take them for black, which leaves a rim along the edges. */
export function fillUnseen({ data, width, height }) {
  const levels = [canvasOf(width, height)]
  levels[0].putImageData(new ImageData(data, width, height), 0, 0)
  for (let [w, h] = [width, height]; w > 1 || h > 1;) {
    [w, h] = [Math.ceil(w / 2), Math.ceil(h / 2)]
    const small = canvasOf(w, h)
    small.drawImage(levels.at(-1).canvas, 0, 0, w, h)
    levels.push(small)
  }
  // each is laid under the next larger one, from the smallest up
  for (let i = levels.length - 1; i > 0; i--) {
    const { canvas } = levels[i - 1]
    levels[i - 1].globalCompositeOperation = 'destination-over'
    levels[i - 1].drawImage(levels[i].canvas, 0, 0, canvas.width, canvas.height)
  }
  const filled = levels[0].getImageData(0, 0, width, height).data
  for (let i = 0; i < data.length; i += 4) if (!data[i + 3]) for (let c = 0; c < 3; c++) data[i + c] = filled[i + c]
}

export class Engine {
  constructor(canvas) {
    this.canvas = canvas
    this.gl = context(canvas)
    /** The longest side a picture can have here. */
    this.longest = Math.min(this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE), 16384)
    this.#start()
  }

  #start() {
    const { gl } = this
    gl.getExtension('EXT_color_buffer_float')
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
    gl.disable(gl.DITHER)
    this.programs = Object.fromEntries(Object.entries({ measure: MEASURE, lowest: LOWEST, blur: BLUR, fit: FIT, join: JOIN, copy: COPY, bright: BRIGHT, both: BOTH, develop: DEVELOP }).map(([k, source]) => [k, program(gl, source)]))
    this.curves = texture(gl, gl.RGBA32F, 1024, 1)
    this.uploaded = null
    this.dark = texture(gl, gl.RGBA8, 1, 1, { data: new Uint8Array(4) })
  }

  /** After the graphics card was reset. */
  restart() {
    this.picture = null
    this.small = null
    this.glow = null
    this.#start()
  }

  /** Takes over the pixels of a picture (ImageData). */
  load({ data, width, height }) {
    const { gl } = this
    this.unload()
    const source = texture(gl, gl.SRGB8_ALPHA8, width, height, { smooth: true, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) })
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    this.picture = { source, width, height, ...this.#maps(source, width, height) }
  }

  unload() {
    if (!this.picture) return
    free(this.gl, this.picture.source, this.picture.fits, this.picture.haze, this.glow?.made)
    this.glow = null
    this.picture = null
  }

  #blur(from, sigma) {
    const { gl } = this
    const [half, out] = [0, 1].map(() => target(gl, gl.RGBA32F, from.width, from.height))
    set(gl, this.programs.blur, { from, along: [1, 0], sigma })
    draw(gl, half)
    set(gl, this.programs.blur, { from: half, along: [0, 1], sigma })
    draw(gl, out)
    free(gl, half)
    return out
  }

  #maps(source, width, height) {
    const { gl } = this
    gl.disable(gl.SCISSOR_TEST)
    const scale = Math.min(1, MAP_SIDE / Math.max(width, height))
    const [w, h] = [width, height].map((n) => Math.max(1, Math.round(n * scale)))
    const side = Math.max(w, h)
    const make = () => target(gl, gl.RGBA32F, w, h)
    const measured = make()
    set(gl, this.programs.measure, { source, size: [w, h] })
    draw(gl, measured)
    const [across, lowest] = [make(), make()]
    set(gl, this.programs.lowest, { from: measured, along: [1, 0], reach: HAZE_REACH })
    draw(gl, across)
    set(gl, this.programs.lowest, { from: across, along: [0, 1], reach: HAZE_REACH })
    draw(gl, lowest)
    const fitOf = ({ reach, even }) => {
      const sigma = Math.max(1, reach * side)
      const means = this.#blur(lowest, sigma)
      const fit = make()
      set(gl, this.programs.fit, { means, even })
      draw(gl, fit)
      const smooth = this.#blur(fit, sigma)
      free(gl, means, fit)
      return smooth
    }
    const [tone, clarity] = [fitOf(AROUND.tone), fitOf(AROUND.clarity)]
    const fits = target(gl, gl.RGBA16F, w, h, { smooth: true })
    set(gl, this.programs.join, { one: tone, two: clarity })
    draw(gl, fits)
    // the haze over the picture, as a part of the light of the air
    const veil = new Float32Array(w * h * 4)
    gl.bindFramebuffer(gl.FRAMEBUFFER, tone.frame)
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.FLOAT, veil)
    const air = this.#air(source, veil, w, h)
    const brightest = Math.max(...air)
    for (let i = 0; i < veil.length; i += 4) veil[i + 2] /= brightest
    const haze = texture(gl, gl.RGBA16F, w, h, { smooth: true })
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.FLOAT, veil)
    free(gl, measured, across, lowest, tone, clarity)
    return { fits, haze, air }
  }

  /** The color of the air: that of the haziest places, or white where there is hardly any haze. */
  #air(source, veil, w, h) {
    const found = Float32Array.from({ length: w * h }, (_, i) => veil[i * 4 + 2]).sort()
    const from = found[Math.floor(found.length * 0.995)]
    const { gl } = this
    const small = target(gl, gl.RGBA32F, w, h)
    set(gl, this.programs.copy, { source, size: [w, h] })
    draw(gl, small)
    const light = new Float32Array(w * h * 4)
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.FLOAT, light)
    free(gl, small)
    const sum = [0, 0, 0]
    let n = 0
    for (let i = 0; i < w * h; i++) {
      if (veil[i * 4 + 2] < from) continue
      n++
      for (let c = 0; c < 3; c++) sum[c] += light[i * 4 + c]
    }
    return sum.map((v) => Math.min(1, Math.max(0.35, v / Math.max(n, 1))))
  }

  /** The result's size with these settings. */
  sizeOf(settings) {
    return geometry(settings.crop, this.picture.width, this.picture.height).size
  }

  /** The light that spreads over a picture with these settings, in small, or a dark pixel without any. */
  #glowOf(settings) {
    if (!settings.glow) return this.dark
    const { gl } = this
    const from = beforeGlow(settings)
    const { glowKind: kind, glowSize, glowFrom } = settings
    const key = JSON.stringify([from, kind, glowSize, glowFrom])
    if (this.glow?.key === key) return this.glow.made
    const [w, h] = this.sizeOf(settings)
    const zoom = Math.min(1, GLOW_SIDE / Math.max(w, h))
    const [tw, th] = [w, h].map((n) => Math.max(1, Math.round(n * zoom)))
    gl.disable(gl.SCISSOR_TEST)
    const [small, bright] = [0, 1].map(() => target(gl, gl.RGBA16F, tw, th))
    this.#develop(from, small, { origin: [0, 0], zoom, height: th, upsideDown: false })
    set(gl, this.programs.bright, { from: small, above: 0.3 + (0.68 * glowFrom) / 100, all: kind === 'mist' })
    draw(gl, bright)
    const sigma = (1.2 + 10 * (glowSize / 100) ** 1.4) * (kind === 'halo' ? 0.6 : 1)
    const [near, far] = [this.#blur(bright, sigma), this.#blur(bright, sigma * 3)]
    const made = target(gl, gl.RGBA16F, tw, th, { smooth: true })
    set(gl, this.programs.both, { one: near, two: far })
    draw(gl, made)
    free(gl, small, bright, near, far, this.glow?.made)
    this.glow = { key, made }
    return made
  }

  #develop(settings, into, { origin, zoom, height, upsideDown, clipping = false, edges = false, only = null, flat = false }) {
    const { gl, picture } = this
    const longest = Math.max(picture.width, picture.height)
    const scissored = gl.isEnabled(gl.SCISSOR_TEST)
    const glowing = this.#glowOf(settings)
    if (scissored) gl.enable(gl.SCISSOR_TEST)
    const { curveData, values } = forShader(settings, longest, only)
    if (this.uploaded !== curveData.key) {
      gl.bindTexture(gl.TEXTURE_2D, this.curves.texture)
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1024, 1, gl.RGBA, gl.FLOAT, curveData.data)
      this.uploaded = curveData.key
    }
    const { size, matrix } = geometry(settings.crop, picture.width, picture.height)
    set(gl, this.programs.develop, { ...values, ...(flat ? { grain: 0 } : {}), source: picture.source, fits: picture.fits, haze: picture.haze, air: picture.air, curves: this.curves, glowing, sourceSize: [picture.width, picture.height], origin, zoom, resultSize: size, toSource: matrix, height, upsideDown, step1: 1 / zoom, clipping, edges })
    draw(gl, into, into?.width ?? this.canvas.width, into?.height ?? this.canvas.height)
  }

  /** Draws on the canvas. Each of `parts` is `{ settings, x, y, zoom, box }`: where the result's corner is and how large it is, in the canvas's pixels, and the part of the canvas it may use. `clipping` marks clipped pixels, `edges` shows what is sharpened and `only` which mask is in red. */
  show(parts) {
    const { gl, canvas } = this
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.disable(gl.SCISSOR_TEST)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    if (!this.picture) return
    gl.enable(gl.SCISSOR_TEST)
    for (const { settings, x, y, zoom, box, clipping, edges, only } of parts) {
      gl.scissor(box[0], canvas.height - box[1] - box[3], box[2], box[3])
      this.#develop(settings, null, { origin: [x, y], zoom, height: canvas.height, upsideDown: true, clipping, edges, only })
    }
    gl.disable(gl.SCISSOR_TEST)
  }

  /** The result in small, no longer than `side`. */
  thumb(settings, side, flat) {
    const { gl } = this
    const [w, h] = this.sizeOf(settings)
    const zoom = Math.min(1, side / Math.max(w, h))
    const [tw, th] = [w, h].map((n) => Math.max(1, Math.round(n * zoom)))
    if (this.small?.width !== tw || this.small?.height !== th) {
      free(gl, this.small)
      this.small = target(gl, gl.RGBA8, tw, th)
    }
    gl.disable(gl.SCISSOR_TEST)
    this.#develop(settings, this.small, { origin: [0, 0], zoom, height: th, upsideDown: false, flat })
    const data = new Uint8ClampedArray(tw * th * 4)
    gl.readPixels(0, 0, tw, th, gl.RGBA, gl.UNSIGNED_BYTE, data)
    return new ImageData(data, tw, th)
  }

  /** How often each of 256 steps comes up in red, green, blue and light, of `total` pixels. */
  histogram(settings) {
    const { data } = this.thumb(settings, HISTOGRAM_SIDE, true)
    const [red, green, blue, luma] = [0, 1, 2, 3].map(() => new Uint32Array(256))
    let total = 0
    for (let i = 0; i < data.length; i += 4) {
      if (!data[i + 3]) continue
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]]
      red[r]++
      green[g]++
      blue[b]++
      luma[Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)]++
      total++
    }
    return { red, green, blue, luma, total: Math.max(total, 1) }
  }

  /** The color in linear light at a place of the source, before any setting: an average of the pixels around it. */
  colorAt([x, y]) {
    const { gl, picture } = this
    const reader = gl.createFramebuffer()
    const side = Math.max(3, Math.round(Math.max(picture.width, picture.height) / 400))
    const [w, h] = [Math.min(side, picture.width), Math.min(side, picture.height)]
    const [left, top] = [Math.min(picture.width - w, Math.max(0, Math.round(x - w / 2))), Math.min(picture.height - h, Math.max(0, Math.round(y - h / 2)))]
    const data = new Uint8Array(w * h * 4)
    gl.bindFramebuffer(gl.FRAMEBUFFER, reader)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, picture.source.texture, 0)
    gl.readPixels(left, top, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data)
    gl.deleteFramebuffer(reader)
    const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    const sum = [0, 0, 0]
    for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) sum[c] += linear(data[i + c] / 255)
    return sum.map((v) => v / (w * h))
  }

  /** The color at a place of the source with these settings, as the screen shows it. */
  toneAt(settings, [x, y]) {
    const { gl } = this
    const side = 9
    const tile = target(gl, gl.RGBA8, side, side)
    gl.disable(gl.SCISSOR_TEST)
    this.#develop({ ...settings, crop: WHOLE }, tile, { origin: [side / 2 - x, side / 2 - y], zoom: 1, height: side, upsideDown: false })
    const data = new Uint8Array(side * side * 4)
    gl.readPixels(0, 0, side, side, gl.RGBA, gl.UNSIGNED_BYTE, data)
    free(gl, tile)
    const sum = [0, 0, 0]
    let n = 0
    for (let i = 0; i < data.length; i += 4) {
      if (!data[i + 3]) continue
      n++
      for (let c = 0; c < 3; c++) sum[c] += data[i + c]
    }
    return sum.map((v) => v / Math.max(n, 1))
  }

  /** The color of what is likely grey in the picture, in linear light: the less color a pixel has, the more it counts. */
  greyest() {
    const { data } = this.thumb(defaults(), HISTOGRAM_SIDE, true)
    const sum = [0, 0, 0]
    let total = 0
    for (let i = 0; i < data.length; i += 4) {
      const rgb = [data[i], data[i + 1], data[i + 2]]
      if (!data[i + 3] || Math.max(...rgb) > 250 || Math.max(...rgb) < 25) continue
      const c = linear(rgb)
      const [, a, b] = toLab(c)
      const w = 1 / (0.0004 + a * a + b * b)
      total += w
      for (let k = 0; k < 3; k++) sum[k] += c[k] * w
    }
    return total ? sum.map((v) => v / total) : [1, 1, 1]
  }

  /** The whole result as ImageData, in full size. */
  async develop(settings) {
    const { gl, picture } = this
    const [w, h] = this.sizeOf(settings)
    const out = new Uint8ClampedArray(w * h * 4)
    const tile = target(gl, gl.RGBA8, Math.min(TILE, w), Math.min(TILE, h))
    try {
      for (let y = 0; y < h; y += TILE) for (let x = 0; x < w; x += TILE) {
        const [tw, th] = [Math.min(TILE, w - x), Math.min(TILE, h - y)]
        gl.disable(gl.SCISSOR_TEST)
        this.#develop(settings, tile, { origin: [-x, -y], zoom: 1, height: tile.height, upsideDown: false })
        const part = new Uint8Array(tw * th * 4)
        gl.readPixels(0, 0, tw, th, gl.RGBA, gl.UNSIGNED_BYTE, part)
        for (let row = 0; row < th; row++) out.set(part.subarray(row * tw * 4, (row + 1) * tw * 4), ((y + row) * w + x) * 4)
        await new Promise((r) => setTimeout(r))
        if (gl.isContextLost() || this.picture !== picture) throw new Error('The graphics card was reset. Try again.')
      }
    } finally {
      free(gl, tile)
    }
    return new ImageData(out, w, h)
  }
}
