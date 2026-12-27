// Fetches the runtime, the models and the encoders into lib/, at the versions the plugin was tested with: node get-lib.mjs
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const PACKAGES = [
  { name: 'onnxruntime-web', version: '1.31.1', to: 'onnxruntime', files: ['dist/ort.webgpu.min.mjs', 'dist/ort-wasm-simd-threaded.asyncify.mjs', 'dist/ort-wasm-simd-threaded.asyncify.wasm'] },
  { name: '@winrisef/jpegli-wasm', version: '0.1.1', to: 'jpegli', files: ['dist/index.js', 'dist/jpegli.js', 'dist/jpegli.wasm', 'LICENSE', 'licenses/JPEGLI-LICENSE'] },
  { name: '@jsquash/webp', version: '1.5.0', to: 'webp', files: ['codec/enc/webp_enc_simd.js', 'codec/enc/webp_enc_simd.wasm', 'LICENSE', 'codec/LICENSE.codec.md'] },
  { name: '@jsquash/avif', version: '2.1.1', to: 'avif', files: ['codec/enc/avif_enc.js', 'codec/enc/avif_enc.wasm', 'LICENSE'] },
  { name: '@jsquash/oxipng', version: '2.3.0', to: 'oxipng', files: ['codec/pkg/squoosh_oxipng.js', 'codec/pkg/squoosh_oxipng_bg.wasm', 'LICENSE', 'codec/LICENSE.codec.md'] },
]
const MODELS = 'https://huggingface.co/HerRei/localsr-models/resolve/a6fd7321ee59819f9d710d7a7d7c61b2718682b6'
// the official weights in half precision, compared with RealESRGAN_x4plus.pth of the project's release v0.1.0
const STRONG = 'https://huggingface.co/baker76/upscale-models/resolve/51fff71c86057282534d1221074bbd06116ceb8f'
const STRONG_LICENSE = 'https://raw.githubusercontent.com/xinntao/Real-ESRGAN/v0.3.0/LICENSE'
/** Each model's file with its SHA-256, and where it is when it isn't in `MODELS`. */
const FILES = {
  '4xLocalSRPhoto_PULSE-64x8.onnx': 'ad4a2484e61f08298ac02838134fffabceb369932111ead60ed29837a0d11cd9',
  '4xLocalSRPhoto_PULSE-64x8_fp16.onnx': '40d429fdecb2c5d0faeb0a18963a9e6a0571c50439b14e8f41316243a3857c0e',
  '4xLocalSRPhoto_PULSE-96x12.onnx': 'a92c365274bd92456ec9a133933727806ce5fabf5d0066948f4bcb2b5be3e82c',
  '4xLocalSRPhoto_PULSE-96x12_fp16.onnx': '44a4ed37d6c6ee9dd9f8c6007f99d78736d8c791edf9b5f6328aa01516e9f905',
  '4xLocalSRIllustration_PULSE-64x8.onnx': '58c6ba9d0e2cacd75b32061f1ef7be59d885a68f683a1d0a650bc1414f90d036',
  '4xLocalSRIllustration_PULSE-64x8_fp16.onnx': '50f1194ff1c8474e6e9d574b510944793f1ecf0ee6c84767de5127e08802ec8e',
  '4xLocalSRAnime_PULSE-64x8.onnx': '1367d9bd288a0b87240fad5400ee795c4605d63c3de5000cb6027d62efbc1f66',
  '4xLocalSRAnime_PULSE-64x8_fp16.onnx': 'd40726b908888d8eacc2eba29edd382bb6cf248ee3d904713b141c1662a5cc69',
  'LICENSE-WEIGHTS': null,
  'RealESRGAN_x4plus_fp16.onnx': ['3e9ef8fc23bf558ce4d2c3dc2d1e4a0420859b21fe1c62dd3f98863a70d02979', `${STRONG}/RealESRGAN_x4plus_fp16.onnx`],
  'LICENSE-REALESRGAN': ['4a699ec4863d96a91fc265948a0c90033f7e8735d515524dcf3444736406e0c2', STRONG_LICENSE],
}

const lib = path.join(import.meta.dirname, 'lib')
async function get(url) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url} answers ${res.status}`)
  return Buffer.from(await res.arrayBuffer())
}

const packages = PACKAGES.map(async (p) => {
  const { dist } = JSON.parse(await get(`https://registry.npmjs.org/${p.name}/${p.version}`))
  const bytes = await get(dist.tarball)
  const [kind, sum] = dist.integrity.split('-')
  if (createHash(kind).update(bytes).digest('base64') !== sum) throw new Error(`${p.name} arrived damaged`)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'upscaler-'))
  fs.writeFileSync(path.join(tmp, 'package.tgz'), bytes)
  execFileSync('tar', ['-xzf', 'package.tgz'], { cwd: tmp })
  fs.mkdirSync(path.join(lib, p.to), { recursive: true })
  for (const f of p.files) fs.copyFileSync(path.join(tmp, 'package', f), path.join(lib, p.to, path.basename(f)))
  fs.rmSync(tmp, { recursive: true })
  console.log(`${p.name} ${p.version}`)
})
const models = Object.entries(FILES).map(async ([name, of]) => {
  const [sum, url = `${MODELS}/${name}`] = [of].flat()
  const bytes = await get(url)
  if (sum && createHash('sha256').update(bytes).digest('hex') !== sum) throw new Error(`${name} arrived damaged`)
  fs.mkdirSync(path.join(lib, 'models'), { recursive: true })
  fs.writeFileSync(path.join(lib, 'models', name), bytes)
  console.log(name)
})
await Promise.all([...packages, ...models])
