// Thin server-side client for the Immersal REST API (https://developers.immersal.com/docs/rest-api/).
// The developer token stays here; the browser only talks to our /api.
import {PNG} from 'pngjs'

const BASE = 'https://api.immersal.com'
const token = () => {
  const t = process.env.IMMERSAL_TOKEN
  if (!t) throw new Error('IMMERSAL_TOKEN missing in .env')
  return t
}

async function postJson(path, body) {
  const res = await fetch(`${BASE}/${path}`, {method: 'POST', body: JSON.stringify({token: token(), ...body})})
  if (!res.ok) throw new Error(`Immersal /${path} HTTP ${res.status}`)
  const data = await res.json()
  if (data.error && data.error !== 'none') throw new Error(`Immersal /${path}: ${data.error}`)
  return data
}

export async function listMaps() {
  const data = await postJson('list', {})
  return data.jobs ?? []
}

export const mapMetadata = (id) => postJson('metadataget', {id: Number(id)})

// Map IDs to localize against: from .env, or every finished map (max 8 per request).
let cachedIds = null
let cachedAt = 0
export async function activeMapIds() {
  const fromEnv = (process.env.IMMERSAL_MAP_IDS || '').split(',').map((s) => Number(s.trim())).filter(Boolean)
  if (fromEnv.length) return fromEnv.slice(0, 8)
  if (cachedIds && Date.now() - cachedAt < 60_000) return cachedIds
  const maps = await listMaps()
  cachedIds = maps.filter((m) => m.status === 'done').map((m) => m.id).slice(0, 8)
  cachedAt = Date.now()
  return cachedIds
}

export async function fetchSparsePly(id) {
  const res = await fetch(`${BASE}/sparse?token=${encodeURIComponent(token())}&id=${Number(id)}`)
  if (!res.ok) throw new Error(`Immersal /sparse HTTP ${res.status}`)
  return Buffer.from(await res.arrayBuffer())
}

// Encode an 8-bit grayscale frame as PNG (Immersal accepts 8-bit gray or 24-bit RGB).
function grayToPng(pixels, width, height, rowBytes, flipY) {
  const png = new PNG({width, height, colorType: 0, inputColorType: 0, inputHasAlpha: false, bitDepth: 8})
  const out = Buffer.alloc(width * height)
  for (let y = 0; y < height; y++) {
    const srcRow = flipY ? height - 1 - y : y
    pixels.copy(out, y * width, srcRow * rowBytes, srcRow * rowBytes + width)
  }
  png.data = out
  return PNG.sync.write(png, {colorType: 0, inputColorType: 0, inputHasAlpha: false})
}

/**
 * On-server localization via the binary /localize endpoint (JSON + \0 + PNG bytes).
 * Returns the camera pose in map space: position [x,y,z] and a row-major 3x3 rotation.
 */
export async function localize({pixels, width, height, rowBytes, fx, fy, ox, oy, flipY = false}) {
  const mapIds = await activeMapIds()
  if (!mapIds.length) return {success: false, error: 'no maps (scan one with Immersal Mapper)'}
  const png = grayToPng(pixels, width, height, rowBytes ?? width, flipY)
  const json = JSON.stringify({token: token(), fx, fy, ox, oy, mapIds: mapIds.map((id) => ({id}))})
  const body = Buffer.concat([Buffer.from(json), Buffer.from([0]), png])
  const t0 = Date.now()
  const res = await fetch(`${BASE}/localize`, {method: 'POST', body})
  const data = await res.json()
  const ms = Date.now() - t0
  if (data.error !== 'none' || !data.success) {
    return {success: false, error: data.error === 'none' ? 'not found' : data.error, ms, mapIds}
  }
  return {
    success: true,
    map: data.map,
    position: [data.px, data.py, data.pz],
    rotation: [data.r00, data.r01, data.r02, data.r10, data.r11, data.r12, data.r20, data.r21, data.r22],
    ms,
  }
}
