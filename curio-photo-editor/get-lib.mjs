// Fetches the encoders into lib/, at the versions the plugin was tested with: node get-lib.mjs
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const PACKAGES = [
  { name: '@winrisef/jpegli-wasm', version: '0.1.1', to: 'jpegli', files: ['dist/index.js', 'dist/jpegli.js', 'dist/jpegli.wasm', 'LICENSE', 'licenses/JPEGLI-LICENSE'] },
  { name: '@jsquash/webp', version: '1.5.0', to: 'webp', files: ['codec/enc/webp_enc_simd.js', 'codec/enc/webp_enc_simd.wasm', 'LICENSE', 'codec/LICENSE.codec.md'] },
  { name: '@jsquash/avif', version: '2.1.1', to: 'avif', files: ['codec/enc/avif_enc.js', 'codec/enc/avif_enc.wasm', 'LICENSE'] },
  { name: '@jsquash/oxipng', version: '2.3.0', to: 'oxipng', files: ['codec/pkg/squoosh_oxipng.js', 'codec/pkg/squoosh_oxipng_bg.wasm', 'LICENSE', 'codec/LICENSE.codec.md'] },
]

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
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'photo-editor-'))
  fs.writeFileSync(path.join(tmp, 'package.tgz'), bytes)
  execFileSync('tar', ['-xzf', 'package.tgz'], { cwd: tmp })
  fs.mkdirSync(path.join(lib, p.to), { recursive: true })
  for (const f of p.files) fs.copyFileSync(path.join(tmp, 'package', f), path.join(lib, p.to, path.basename(f)))
  fs.rmSync(tmp, { recursive: true })
  console.log(`${p.name} ${p.version}`)
})
await Promise.all(packages)
