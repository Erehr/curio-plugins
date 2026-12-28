// The little of WebGL2 the editor needs.
export function context(canvas) {
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false, premultipliedAlpha: false, powerPreference: 'high-performance' })
  if (!gl || !gl.getExtension('EXT_color_buffer_float')) throw new Error('The graphics card can\'t be used here')
  return gl
}

const VERTEX = '#version 300 es\nvoid main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0, 0.0, 1.0); }'

export function program(gl, fragment) {
  const made = gl.createProgram()
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type)
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(made, shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader))
  }
  gl.linkProgram(made)
  if (!gl.getProgramParameter(made, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(made))
  const at = {}
  for (let i = 0; i < gl.getProgramParameter(made, gl.ACTIVE_UNIFORMS); i++) {
    const { name, type } = gl.getActiveUniform(made, i)
    at[name.replace('[0]', '')] = { type, place: gl.getUniformLocation(made, name) }
  }
  return { made, at }
}

/** Gives a program its values by name. Textures are put in units of their own. */
export function set(gl, { made, at }, values) {
  gl.useProgram(made)
  let unit = 0
  for (const [name, value] of Object.entries(values)) {
    const u = at[name]
    if (!u) continue
    if (u.type === gl.SAMPLER_2D) {
      gl.activeTexture(gl.TEXTURE0 + unit)
      gl.bindTexture(gl.TEXTURE_2D, value.texture)
      gl.uniform1i(u.place, unit++)
    } else if (u.type === gl.FLOAT) gl[value.length ? 'uniform1fv' : 'uniform1f'](u.place, value)
    else if (u.type === gl.INT || u.type === gl.BOOL) gl[value.length ? 'uniform1iv' : 'uniform1i'](u.place, value)
    else if (u.type === gl.FLOAT_VEC2) gl.uniform2fv(u.place, value)
    else if (u.type === gl.FLOAT_VEC3) gl.uniform3fv(u.place, value)
    else if (u.type === gl.FLOAT_VEC4) gl.uniform4fv(u.place, value)
    else if (u.type === gl.FLOAT_MAT3) gl.uniformMatrix3fv(u.place, false, value)
  }
}

export function texture(gl, format, width, height, { smooth = false, data = null } = {}) {
  const made = { texture: gl.createTexture(), width, height }
  const [layout, type] = { [gl.RGBA8]: [gl.RGBA, gl.UNSIGNED_BYTE], [gl.SRGB8_ALPHA8]: [gl.RGBA, gl.UNSIGNED_BYTE], [gl.RGBA16F]: [gl.RGBA, gl.HALF_FLOAT], [gl.RGBA32F]: [gl.RGBA, gl.FLOAT] }[format]
  gl.bindTexture(gl.TEXTURE_2D, made.texture)
  gl.texImage2D(gl.TEXTURE_2D, 0, format, width, height, 0, layout, type, data)
  for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, smooth ? gl.LINEAR : gl.NEAREST], [gl.TEXTURE_MAG_FILTER, smooth ? gl.LINEAR : gl.NEAREST]]) gl.texParameteri(gl.TEXTURE_2D, k, v)
  return made
}

/** A texture that can be drawn into. */
export function target(gl, format, width, height, options) {
  const made = texture(gl, format, width, height, options)
  made.frame = gl.createFramebuffer()
  gl.bindFramebuffer(gl.FRAMEBUFFER, made.frame)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, made.texture, 0)
  return made
}

export function free(gl, ...textures) {
  for (const t of textures) {
    if (!t) continue
    gl.deleteTexture(t.texture)
    if (t.frame) gl.deleteFramebuffer(t.frame)
  }
}

export function draw(gl, into, width = into?.width, height = into?.height) {
  gl.bindFramebuffer(gl.FRAMEBUFFER, into?.frame ?? null)
  gl.viewport(0, 0, width, height)
  gl.drawArrays(gl.TRIANGLES, 0, 3)
}
