// Fetches transformers.js and ONNX Runtime into lib/, at the versions the plugin was tested with: node get-lib.mjs
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const PACKAGES = [
  { name: '@huggingface/transformers', version: '4.3.2', files: ['dist/transformers.min.js', 'LICENSE'] },
  { name: 'onnxruntime-web', version: '1.31.0-dev.20260914-8d85527a0', files: ['dist/ort-wasm-simd-threaded.asyncify.mjs', 'dist/ort-wasm-simd-threaded.asyncify.wasm'] },
]
// its package leaves this out
const LICENSES = { 'LICENSE-onnxruntime.txt': 'https://raw.githubusercontent.com/microsoft/onnxruntime/main/LICENSE' }

const lib = path.join(import.meta.dirname, 'lib')
fs.mkdirSync(lib, { recursive: true })
for (const p of PACKAGES) {
  const { dist } = await fetch(`https://registry.npmjs.org/${p.name}/${p.version}`).then((r) => r.json())
  const bytes = Buffer.from(await fetch(dist.tarball).then((r) => r.arrayBuffer()))
  const [kind, sum] = dist.integrity.split('-')
  if (createHash(kind).update(bytes).digest('base64') !== sum) throw new Error(`${p.name} arrived damaged`)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-search-'))
  fs.writeFileSync(path.join(tmp, 'package.tgz'), bytes)
  execFileSync('tar', ['-xzf', 'package.tgz'], { cwd: tmp })
  for (const f of p.files) fs.copyFileSync(path.join(tmp, 'package', f), path.join(lib, f === 'LICENSE' ? 'LICENSE-transformers.txt' : path.basename(f)))
  fs.rmSync(tmp, { recursive: true })
  console.log(`${p.name} ${p.version}`)
}
for (const [to, url] of Object.entries(LICENSES)) {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`${to}: ${r.status}`)
  fs.writeFileSync(path.join(lib, to), await r.text())
}
