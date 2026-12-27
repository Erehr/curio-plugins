// Fetches the libraries and the world map into lib/, at the versions the plugin was tested with: node get-lib.mjs
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const PACKAGES = [
  { name: 'maplibre-gl', version: '6.23.1', files: { 'dist/maplibre-gl.mjs': 'maplibre-gl.mjs', 'dist/maplibre-gl-worker.mjs': 'maplibre-gl-worker.mjs', 'dist/maplibre-gl.css': 'maplibre-gl.css', 'LICENSE.txt': 'LICENSE-maplibre-gl.txt' } },
  { name: 'pmtiles', version: '4.5.0', files: { 'dist/esm/index.js': 'pmtiles.mjs' } },
  { name: 'fflate', version: '0.8.4', files: { 'esm/browser.js': 'fflate.mjs', LICENSE: 'LICENSE-fflate.txt' } },
  { name: '@protomaps/basemaps', version: '5.7.2', files: { 'dist/esm/index.js': 'basemaps.mjs' } },
]
// their packages leave these out
const LICENSES = { 'LICENSE-pmtiles.txt': 'https://raw.githubusercontent.com/protomaps/PMTiles/main/LICENSE', 'LICENSE-basemaps.txt': 'https://raw.githubusercontent.com/protomaps/basemaps/main/LICENSE.md' }
// what they import by name is beside them
const IMPORTS = /(from\s*)["'](fflate)["']/g

const lib = path.join(import.meta.dirname, 'lib')
fs.mkdirSync(lib, { recursive: true })
await Promise.all(PACKAGES.map(async (p) => {
  const { dist } = await fetch(`https://registry.npmjs.org/${p.name}/${p.version}`).then((r) => r.json())
  const bytes = Buffer.from(await fetch(dist.tarball).then((r) => r.arrayBuffer()))
  const [kind, sum] = dist.integrity.split('-')
  if (createHash(kind).update(bytes).digest('base64') !== sum) throw new Error(`${p.name} arrived damaged`)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'curio-map-'))
  fs.writeFileSync(path.join(tmp, 'package.tgz'), bytes)
  execFileSync('tar', ['-xzf', 'package.tgz'], { cwd: tmp })
  for (const [from, to] of Object.entries(p.files)) {
    const text = fs.readFileSync(path.join(tmp, 'package', from), 'utf8')
    fs.writeFileSync(path.join(lib, to), to.endsWith('.mjs') ? text.replace(IMPORTS, '$1"./$2.mjs"').replace(/^\/\/# sourceMappingURL=.*$/m, '') : text)
  }
  fs.rmSync(tmp, { recursive: true })
  console.log(`${p.name} ${p.version}`)
}))
for (const [to, url] of Object.entries(LICENSES)) {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`${to}: ${r.status}`)
  fs.writeFileSync(path.join(lib, to), await r.text())
}

const { PLANET, WORLD_ZOOM, cut, mapAt, plan } = await import('./js/archive.js')
const planet = mapAt(PLANET)
const { files: [world] } = await plan(planet, Array.from({ length: (4 ** (WORLD_ZOOM + 1) - 1) / 3 }, (_, id) => id))
fs.writeFileSync(path.join(lib, 'world.pmtiles'), Buffer.from(await (await cut(planet, world)).arrayBuffer()))
console.log(`the world in ${Math.round(world.bytes / 1e6)} MB`)
