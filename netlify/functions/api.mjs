// Netlify Function version of server/index.mjs, for the deployed site.
// Serves the read-only part of the API (scan + AR pages). Editing POIs/config
// (the editor page) still needs the local Express server: Netlify has no writable disk.
import pois from '../../data/pois.json' with {type: 'json'}
import appConfig from '../../data/config.json' with {type: 'json'}
import {activeMapIds, fetchSparsePly, listMaps, localize, mapMetadata} from '../../server/immersal.mjs'

const json = (data, status = 200) => Response.json(data, {status})
const plyCache = new Map()

async function handle(req, path) {
  const method = req.method

  if (method === 'GET' && path === '/api/maps') {
    const [maps, active] = await Promise.all([listMaps(), activeMapIds()])
    return json({active, maps: maps.map(({id, name, status, size, created}) => ({id, name, status, size, created}))})
  }

  let m
  if (method === 'GET' && (m = path.match(/^\/api\/maps\/(\d+)\/metadata$/))) return json(await mapMetadata(m[1]))

  if (method === 'GET' && (m = path.match(/^\/api\/maps\/(\d+)\/sparse\.ply$/))) {
    const id = Number(m[1])
    if (!plyCache.has(id)) plyCache.set(id, await fetchSparsePly(id))
    return new Response(plyCache.get(id), {headers: {'Content-Type': 'application/octet-stream', 'Cache-Control': 'public, max-age=3600'}})
  }

  if (method === 'POST' && path === '/api/localize') {
    const buf = Buffer.from(await req.arrayBuffer())
    const sep = buf.indexOf(0)
    if (sep < 0) return json({error: 'bad payload (expected JSON + \\0 + pixels)'}, 400)
    const meta = JSON.parse(buf.subarray(0, sep).toString('utf8'))
    const pixels = buf.subarray(sep + 1)
    if (pixels.length < meta.rowBytes * meta.height) return json({error: 'short image'}, 400)
    const result = await localize({...meta, pixels})
    console.log(`[localize] ${result.success ? `ok map=${result.map}` : `fail (${result.error})`} ${result.ms ?? '-'}ms`)
    return json(result)
  }

  if (method === 'POST' && path === '/api/log') {
    const body = await req.json().catch(() => ({}))
    console.log(`[client] ${String(body?.msg ?? '').slice(0, 500)}`) // visible in Netlify → Logs → Functions
    return json({ok: true})
  }

  if (method === 'GET' && path === '/api/pois') return json(pois)
  if (method === 'GET' && path === '/api/config') return json(appConfig)
  if (method === 'GET' && path === '/api/splats') return json([])

  if (method === 'PUT') return json({error: 'read-only on Netlify: edit POIs/config locally, then commit data/*.json'}, 405)
  return json({error: 'not found'}, 404)
}

export default async (req) => {
  try {
    return await handle(req, new URL(req.url).pathname)
  } catch (e) {
    console.error(e)
    return json({error: e.message}, 500)
  }
}

export const config = {path: '/api/*'}
