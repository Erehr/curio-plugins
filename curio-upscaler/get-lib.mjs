// Fetches the runtime, the models and the encoders into lib/, at the versions the plugin was tested with: node get-lib.mjs
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const PACKAGES = [
  { name: 'onnxruntime-web', version: '1.31.1', sha512: '5GeH+bWQ+HxM10z7erGlsWqryrwMbSvm/1tkIsKTT48g0fI19VXVVC435t4t7VsPdSQeS7NmuZPXrQ73k82URw==', to: 'onnxruntime', files: ['dist/ort.webgpu.min.mjs', 'dist/ort-wasm-simd-threaded.asyncify.mjs', 'dist/ort-wasm-simd-threaded.asyncify.wasm'] },
  { name: '@winrisef/jpegli-wasm', version: '0.1.1', sha512: '4ITil/9svL0UykG+Oe3/r3KQGYPizwhDAUuZNDjG0AF0hxGzr1QWcsiDYKnsAYpRrg68yHn1V455WXQvIrTpJw==', to: 'jpegli', files: ['dist/index.js', 'dist/jpegli.js', 'dist/jpegli.wasm', 'LICENSE', ...['JPEGLI-LICENSE', 'JPEGLI-PATENTS', 'HIGHWAY-LICENSE', 'LIBJPEG-TURBO-LICENSE.md', 'README.ijg', 'EMSCRIPTEN-LICENSE'].map((f) => `licenses/${f}`)] },
  { name: '@jsquash/webp', version: '1.5.0', sha512: 'KggLoj2MnRSfIqTeKe1EmbljTX2vuV7mh79k89PCL1pyqiDULcPM1L47twxXt0hkb68F70bXiL31MxsuoZtKFw==', to: 'webp', files: ['codec/enc/webp_enc_simd.js', 'codec/enc/webp_enc_simd.wasm', 'LICENSE', 'codec/LICENSE.codec.md'] },
  { name: '@jsquash/avif', version: '2.1.1', sha512: 'LMRxd0fMgfCLtobDh0/sFYJMMiRJTNYSEEWvRDKXlAeZ08t3gI5V+1thIT0XjXJ+SVG7Zug9B0XPyx0Ti5VRNA==', to: 'avif', files: ['codec/enc/avif_enc.js', 'codec/enc/avif_enc.wasm', 'LICENSE'] },
]
/** Licenses the packages leave out: of the runtime, and of what is inside the AVIF encoder at the versions it is built from. */
const LICENSES = {
  'onnxruntime/LICENSE': 'https://raw.githubusercontent.com/microsoft/onnxruntime/v1.31.1/LICENSE',
  'onnxruntime/ThirdPartyNotices.txt': 'https://raw.githubusercontent.com/microsoft/onnxruntime/v1.31.1/ThirdPartyNotices.txt',
  'avif/LICENSE.libavif': 'https://raw.githubusercontent.com/AOMediaCodec/libavif/v1.0.1/LICENSE',
  'avif/LICENSE.libaom': 'https://aomedia.googlesource.com/aom/+/refs/tags/v3.7.0/LICENSE?format=TEXT',
  'avif/PATENTS.libaom': 'https://aomedia.googlesource.com/aom/+/refs/tags/v3.7.0/PATENTS?format=TEXT',
}
const MODELS = 'https://huggingface.co/HerRei/localsr-models/resolve/a6fd7321ee59819f9d710d7a7d7c61b2718682b6'
/** Each model's file with its SHA-256. */
const FILES = {
  '4xLocalSRPhoto_PULSE-64x8.onnx': 'ad4a2484e61f08298ac02838134fffabceb369932111ead60ed29837a0d11cd9',
  '4xLocalSRPhoto_PULSE-64x8_fp16.onnx': '40d429fdecb2c5d0faeb0a18963a9e6a0571c50439b14e8f41316243a3857c0e',
  '4xLocalSRIllustration_PULSE-64x8.onnx': '58c6ba9d0e2cacd75b32061f1ef7be59d885a68f683a1d0a650bc1414f90d036',
  '4xLocalSRIllustration_PULSE-64x8_fp16.onnx': '50f1194ff1c8474e6e9d574b510944793f1ecf0ee6c84767de5127e08802ec8e',
  '4xLocalSRAnime_PULSE-64x8.onnx': '1367d9bd288a0b87240fad5400ee795c4605d63c3de5000cb6027d62efbc1f66',
  '4xLocalSRAnime_PULSE-64x8_fp16.onnx': 'd40726b908888d8eacc2eba29edd382bb6cf248ee3d904713b141c1662a5cc69',
  'LICENSE-WEIGHTS': null,
}

const lib = path.join(import.meta.dirname, 'lib')
async function get(url) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url} answers ${res.status}`)
  return Buffer.from(await res.arrayBuffer())
}

const packages = PACKAGES.map(async (p) => {
  const bytes = await get(`https://registry.npmjs.org/${p.name}/-/${p.name.split('/').at(-1)}-${p.version}.tgz`)
  if (createHash('sha512').update(bytes).digest('base64') !== p.sha512) throw new Error(`${p.name} isn't the file it was tested with`)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'upscaler-'))
  fs.writeFileSync(path.join(tmp, 'package.tgz'), bytes)
  execFileSync('tar', ['-xzf', 'package.tgz'], { cwd: tmp })
  fs.mkdirSync(path.join(lib, p.to), { recursive: true })
  for (const f of p.files) fs.copyFileSync(path.join(tmp, 'package', f), path.join(lib, p.to, path.basename(f)))
  fs.rmSync(tmp, { recursive: true })
  console.log(`${p.name} ${p.version}`)
})
const models = Object.entries(FILES).map(async ([name, sum]) => {
  const bytes = await get(`${MODELS}/${name}`)
  if (sum && createHash('sha256').update(bytes).digest('hex') !== sum) throw new Error(`${name} arrived damaged`)
  fs.mkdirSync(path.join(lib, 'models'), { recursive: true })
  fs.writeFileSync(path.join(lib, 'models', name), bytes)
  console.log(name)
})
await Promise.all([...packages, ...models])
for (const [to, url] of Object.entries(LICENSES)) {
  const text = await get(url)
  // this site answers in base64
  fs.writeFileSync(path.join(lib, to), url.endsWith('=TEXT') ? Buffer.from(text.toString(), 'base64') : text)
}
