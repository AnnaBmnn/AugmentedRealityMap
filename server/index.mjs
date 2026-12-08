import express from 'express'
import {readFile, writeFile} from 'node:fs/promises'
import {dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {activeMapIds, fetchSparsePly, listMaps, localize, mapMetadata} from './immersal.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dataDir = join(root, 'data')
const app = express()

const readJson = async (f, fallback) => {
  try { return JSON.parse(await readFile(join(dataDir, f), 'utf8')) } catch { return fallback }
}
const writeJson = (f, v) => writeFile(join(dataDir, f), JSON.stringify(v, null, 2))
const wrap = (fn) => (req, res) => fn(req, res).catch((e) => {
  console.error(e)
  res.status(500).json({error: e.message})
})

// ---- Maps -------------------------------------------------------------
app.get('/api/maps', wrap(async (_req, res) => {
  const [maps, active] = await Promise.all([listMaps(), activeMapIds()])
  res.json({active, maps: maps.map(({id, name, status, size, created}) => ({id, name, status, size, created}))})
}))
app.get('/api/maps/:id/metadata', wrap(async (req, res) => res.json(await mapMetadata(req.params.id))))

const plyCache = new Map()
app.get('/api/maps/:id/sparse.ply', wrap(async (req, res) => {
  const id = Number(req.params.id)
  if (!plyCache.has(id)) plyCache.set(id, await fetchSparsePly(id))
  res.type('application/octet-stream').send(plyCache.get(id))
}))

// ---- Localization -----------------------------------------------------
// Body: UTF-8 JSON header, a \0 byte, then raw 8-bit luminance pixels.
// type: () => true — parse the body whatever the Content-Type (Blobs may arrive without one).
app.post('/api/localize', express.raw({type: () => true, limit: '8mb'}), wrap(async (req, res) => {
  const buf = req.body
  const sep = Buffer.isBuffer(buf) ? buf.indexOf(0) : -1
  if (sep < 0) return res.status(400).json({error: 'bad payload (expected JSON + \\0 + pixels)'})
  const meta = JSON.parse(buf.subarray(0, sep).toString('utf8'))
  const pixels = buf.subarray(sep + 1)
  if (pixels.length < meta.rowBytes * meta.height) return res.status(400).json({error: 'short image'})
  const result = await localize({...meta, pixels})
  console.log(`[localize] ${result.success ? `ok map=${result.map}` : `fail (${result.error})`} ${result.ms ?? '-'}ms`)
  res.json(result)
}))

// ---- POIs + config (stored as JSON files in /data) ----------------------
// Client timing/diagnostic lines (phones have no console): printed in the server log.
app.post('/api/log', express.json({limit: '16kb'}), (req, res) => {
  console.log(`[client] ${String(req.body?.msg ?? '').slice(0, 500)}`)
  res.json({ok: true})
})

app.get('/api/pois', wrap(async (_req, res) => res.json(await readJson('pois.json', []))))
app.put('/api/pois', express.json({limit: '1mb'}), wrap(async (req, res) => {
  if (!Array.isArray(req.body)) return res.status(400).json({error: 'expected array'})
  await writeJson('pois.json', req.body)
  res.json({ok: true})
}))
app.get('/api/config', wrap(async (_req, res) => res.json(await readJson('config.json', {splat: null}))))
app.put('/api/config', express.json(), wrap(async (req, res) => {
  await writeJson('config.json', req.body)
  res.json({ok: true})
}))

// Splat files dropped into data/splats/ are served at /splats/<name>
app.get('/api/splats', wrap(async (_req, res) => {
  const {readdir} = await import('node:fs/promises')
  const files = (await readdir(join(dataDir, 'splats'))).filter((f) => /\.(ply|spz|splat|ksplat|sog)$/i.test(f))
  res.json(files)
}))
app.use('/splats', express.static(join(dataDir, 'splats')))

// Production: serve the built client
app.use(express.static(join(root, 'dist')))

const port = Number(process.env.API_PORT || 3001)
app.listen(port, () => console.log(`[api] http://localhost:${port}`))
