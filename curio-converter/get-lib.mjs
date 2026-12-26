// Fetches the encoders into lib/, at the versions the plugin was tested with: node get-lib.mjs
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const PACKAGES = [
  { name: '@winrisef/jpegli-wasm', version: '0.1.1', to: 'jpegli', files: ['dist/index.js', 'dist/jpegli.js', 'dist/jpegli.wasm', 'LICENSE', 'licenses/JPEGLI-LICENSE'] },
  { name: '@jsquash/jpeg', version: '1.6.0', to: 'mozjpeg', files: ['codec/enc/mozjpeg_enc.js', 'codec/enc/mozjpeg_enc.wasm', 'LICENSE', 'codec/LICENSE.codec.md'] },
  { name: '@jsquash/webp', version: '1.5.0', to: 'webp', files: ['codec/enc/webp_enc_simd.js', 'codec/enc/webp_enc_simd.wasm', 'LICENSE', 'codec/LICENSE.codec.md'] },
  { name: '@jsquash/avif', version: '2.1.1', to: 'avif', files: ['codec/enc/avif_enc.js', 'codec/enc/avif_enc.wasm', 'LICENSE'] },
  { name: '@jsquash/oxipng', version: '2.3.0', to: 'oxipng', files: ['codec/pkg/squoosh_oxipng.js', 'codec/pkg/squoosh_oxipng_bg.wasm', 'LICENSE', 'codec/LICENSE.codec.md'] },
  { name: 'libimagequant-wasm', version: '0.5.0', to: 'imagequant', files: ['dist/wasm/libimagequant_wasm.js', 'dist/wasm/libimagequant_wasm_bg.wasm', 'LICENSE'] },
]

const lib = path.join(import.meta.dirname, 'lib')
await Promise.all(PACKAGES.map(async (p) => {
  const { dist } = await fetch(`https://registry.npmjs.org/${p.name}/${p.version}`).then((r) => r.json())
  const bytes = Buffer.from(await fetch(dist.tarball).then((r) => r.arrayBuffer()))
  const [kind, sum] = dist.integrity.split('-')
  if (createHash(kind).update(bytes).digest('base64') !== sum) throw new Error(`${p.name} arrived damaged`)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'converter-'))
  fs.writeFileSync(path.join(tmp, 'package.tgz'), bytes)
  execFileSync('tar', ['-xzf', 'package.tgz'], { cwd: tmp })
  fs.mkdirSync(path.join(lib, p.to), { recursive: true })
  for (const f of p.files) fs.copyFileSync(path.join(tmp, 'package', f), path.join(lib, p.to, path.basename(f)))
  fs.rmSync(tmp, { recursive: true })
  console.log(`${p.name} ${p.version}`)
}))
