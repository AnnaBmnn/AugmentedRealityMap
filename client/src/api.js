const json = async (res) => {
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
  return data
}

export const api = {
  maps: () => fetch('/api/maps').then(json),
  pois: () => fetch('/api/pois').then(json),
  savePois: (pois) => fetch('/api/pois', {method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(pois)}).then(json),
  config: () => fetch('/api/config').then(json),
  saveConfig: (cfg) => fetch('/api/config', {method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(cfg)}).then(json),
  splats: () => fetch('/api/splats').then(json),
  sparseUrl: (id) => `/api/maps/${id}/sparse.ply`,

  /** Send a luminance frame + intrinsics; server forwards to Immersal. */
  localize(meta, pixels) {
    const body = new Blob([JSON.stringify(meta), new Uint8Array([0]), pixels], {type: 'application/octet-stream'})
    return fetch('/api/localize', {method: 'POST', headers: {'Content-Type': 'application/octet-stream'}, body}).then(json)
  },
}
