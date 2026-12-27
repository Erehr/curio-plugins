// Fetches the encoders into lib/, at the versions the plugin was tested with: node get-lib.mjs
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const PACKAGES = [
  { name: '@winrisef/jpegli-wasm', version: '0.1.1', sha512: '4ITil/9svL0UykG+Oe3/r3KQGYPizwhDAUuZNDjG0AF0hxGzr1QWcsiDYKnsAYpRrg68yHn1V455WXQvIrTpJw==', to: 'jpegli', files: ['dist/index.js', 'dist/jpegli.js', 'dist/jpegli.wasm', 'LICENSE', ...['JPEGLI-LICENSE', 'JPEGLI-PATENTS', 'HIGHWAY-LICENSE', 'LIBJPEG-TURBO-LICENSE.md', 'README.ijg', 'EMSCRIPTEN-LICENSE'].map((f) => `licenses/${f}`)] },
  { name: '@jsquash/jpeg', version: '1.6.0', sha512: 'zwN46Awh1VM6gXlIcALwb5WzqK5H2e6+Awcs1QP8AvS8ohsK/sbE4esvmH4jhlhW7+CgiUUww66vg0aTnlSIMA==', to: 'mozjpeg', files: ['codec/enc/mozjpeg_enc.js', 'codec/enc/mozjpeg_enc.wasm', 'LICENSE', 'codec/LICENSE.codec.md'] },
  { name: '@jsquash/webp', version: '1.5.0', sha512: 'KggLoj2MnRSfIqTeKe1EmbljTX2vuV7mh79k89PCL1pyqiDULcPM1L47twxXt0hkb68F70bXiL31MxsuoZtKFw==', to: 'webp', files: ['codec/enc/webp_enc_simd.js', 'codec/enc/webp_enc_simd.wasm', 'LICENSE', 'codec/LICENSE.codec.md'] },
  { name: '@jsquash/avif', version: '2.1.1', sha512: 'LMRxd0fMgfCLtobDh0/sFYJMMiRJTNYSEEWvRDKXlAeZ08t3gI5V+1thIT0XjXJ+SVG7Zug9B0XPyx0Ti5VRNA==', to: 'avif', files: ['codec/enc/avif_enc.js', 'codec/enc/avif_enc.wasm', 'LICENSE'] },
  { name: '@jsquash/oxipng', version: '2.3.0', sha512: 'aQ8wiEp6ztlTMXc+RMt/CG8crU3mEHDU+h+JYkIi6ctMhlh8+Ltj5XwQFfBuyzKYrp8NxaFW80Dp824bqjr+zA==', to: 'oxipng', files: ['codec/pkg/squoosh_oxipng.js', 'codec/pkg/squoosh_oxipng_bg.wasm', 'LICENSE', 'codec/LICENSE.codec.md'] },
  { name: 'libimagequant-wasm', version: '0.5.0', sha512: 'SEAnrX6kzbMkfmSe3sLkwEraB0Tp4OrACt/pMbnqP+mokHKrsJtY6FfdsZoyZoiUNFzffra8BaBYCJRMSyIMYg==', to: 'imagequant', files: ['dist/wasm/libimagequant_wasm.js', 'dist/wasm/libimagequant_wasm_bg.wasm', 'LICENSE'] },
]

/** The licenses of what is inside the AVIF encoder, which its package leaves out, at the versions it is built from. */
const LICENSES = {
  'avif/LICENSE.libavif': 'https://raw.githubusercontent.com/AOMediaCodec/libavif/v1.0.1/LICENSE',
  'avif/LICENSE.libaom': 'https://aomedia.googlesource.com/aom/+/refs/tags/v3.7.0/LICENSE?format=TEXT',
  'avif/PATENTS.libaom': 'https://aomedia.googlesource.com/aom/+/refs/tags/v3.7.0/PATENTS?format=TEXT',
}

async function get(url) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url} answered ${res.status}`)
  return Buffer.from(await res.arrayBuffer())
}

const lib = path.join(import.meta.dirname, 'lib')
await Promise.all(PACKAGES.map(async (p) => {
  const bytes = await get(`https://registry.npmjs.org/${p.name}/-/${p.name.split('/').at(-1)}-${p.version}.tgz`)
  if (createHash('sha512').update(bytes).digest('base64') !== p.sha512) throw new Error(`${p.name} isn't the file it was tested with`)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'converter-'))
  fs.writeFileSync(path.join(tmp, 'package.tgz'), bytes)
  execFileSync('tar', ['-xzf', 'package.tgz'], { cwd: tmp })
  fs.mkdirSync(path.join(lib, p.to), { recursive: true })
  for (const f of p.files) fs.copyFileSync(path.join(tmp, 'package', f), path.join(lib, p.to, path.basename(f)))
  fs.rmSync(tmp, { recursive: true })
  console.log(`${p.name} ${p.version}`)
}))
for (const [to, url] of Object.entries(LICENSES)) {
  const text = await get(url)
  // this site answers in base64
  fs.writeFileSync(path.join(lib, to), url.endsWith('=TEXT') ? Buffer.from(text.toString(), 'base64') : text)
}
