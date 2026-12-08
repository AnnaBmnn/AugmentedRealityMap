// Usage: npm run maps — lists the maps on your Immersal account.
import {listMaps} from '../server/immersal.mjs'

const maps = await listMaps()
if (!maps.length) {
  console.log('No maps yet. Scan your space with the Immersal Mapper app (same account) and upload it.')
}
for (const m of maps) {
  console.log(`${String(m.id).padEnd(8)} ${m.status.padEnd(10)} ${m.name}  (${m.size} images, ${m.created})`)
}
