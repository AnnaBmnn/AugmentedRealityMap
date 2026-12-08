// Copies the self-hosted 8th Wall engine binary (xr.js + slam chunk + resources)
// into client/public so Vite serves it at /external/xr/xr.js.
import {cpSync, existsSync, mkdirSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const src = join(root, 'node_modules/@8thwall/engine-binary/dist')
const dest = join(root, 'client/public/external/xr')
if (!existsSync(src)) {
  console.warn('[copy-xr] @8thwall/engine-binary not installed yet, skipping')
  process.exit(0)
}
mkdirSync(dest, {recursive: true})
cpSync(src, dest, {recursive: true})
console.log('[copy-xr] 8th Wall engine copied to client/public/external/xr')
