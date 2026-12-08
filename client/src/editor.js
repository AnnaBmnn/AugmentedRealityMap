// Desktop editor: view an Immersal map's sparse point cloud, align your Gaussian splat
// to it, and place POIs in map coordinates (the same frame the AR client localizes in).
import {SparkRenderer, SplatMesh} from '@sparkjsdev/spark'
import * as THREE from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import {TransformControls} from 'three/addons/controls/TransformControls.js'
import {api} from './api.js'
import {loadPointCloud, makePoiMarker} from './scene-helpers.js'

const $ = (id) => document.getElementById(id)
const view = $('view')
const status = (t) => ($('status').textContent = t)

// ---- three.js setup ---------------------------------------------------------
const renderer = new THREE.WebGLRenderer({antialias: true})
renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
view.prepend(renderer.domElement)
const scene = new THREE.Scene()
scene.background = new THREE.Color(0x0b0d12)
const camera = new THREE.PerspectiveCamera(60, 1, 0.01, 500)
camera.position.set(4, 4, 6)
scene.add(new SparkRenderer({renderer}))
scene.add(new THREE.GridHelper(20, 20, 0x334155, 0x1e2532), new THREE.AxesHelper(1))

const orbit = new OrbitControls(camera, renderer.domElement)
orbit.enableDamping = true
const gizmo = new TransformControls(camera, renderer.domElement)
gizmo.addEventListener('dragging-changed', (e) => (orbit.enabled = !e.value))
gizmo.addEventListener('objectChange', () => {
  const poi = gizmo.object?.userData.poi
  if (poi) poi.position = gizmo.object.position.toArray().map((v) => +v.toFixed(3))
})
scene.add(gizmo.getHelper())

function resize() {
  const {clientWidth: w, clientHeight: h} = view
  renderer.setSize(w, h, false)
  camera.aspect = w / h
  camera.updateProjectionMatrix()
}
new ResizeObserver(resize).observe(view)
renderer.setAnimationLoop(() => {
  orbit.update()
  renderer.render(scene, camera)
})

// ---- state ----------------------------------------------------------------
const state = {mapId: null, cloud: null, splat: null, config: {splats: {}}, pois: [], markers: new Map(), selected: null}

// ---- map ------------------------------------------------------------------
async function loadMap(id) {
  state.mapId = id
  if (state.cloud) scene.remove(state.cloud)
  gizmo.detach()
  status(`Loading map ${id}…`)
  state.cloud = await loadPointCloud(api.sparseUrl(id), {size: 0.025})
  scene.add(state.cloud)
  const box = new THREE.Box3().setFromObject(state.cloud)
  const center = box.getCenter(new THREE.Vector3())
  const size = box.getSize(new THREE.Vector3()).length()
  orbit.target.copy(center)
  camera.position.copy(center).add(new THREE.Vector3(0.6, 0.5, 0.6).multiplyScalar(size || 5))
  status(`Map ${id} · ${state.cloud.geometry.attributes.position.count} points`)
  await loadSplatFor(id)
  renderPois()
}

// ---- splat ------------------------------------------------------------------
async function loadSplatFor(mapId) {
  if (state.splat) {
    scene.remove(state.splat)
    state.splat.dispose?.()
    state.splat = null
  }
  const cfg = state.config.splats?.[mapId]
  $('splatSelect').value = cfg?.file || ''
  if (!cfg?.file) return
  const splat = new SplatMesh({url: `/splats/${encodeURIComponent(cfg.file)}`})
  if (cfg.position) splat.position.fromArray(cfg.position)
  if (cfg.quaternion) splat.quaternion.fromArray(cfg.quaternion)
  if (cfg.scale) splat.scale.fromArray(cfg.scale)
  splat.userData.file = cfg.file
  scene.add(splat)
  state.splat = splat
  gizmo.attach(splat)
}

$('splatSelect').onchange = async (e) => {
  const file = e.target.value
  state.config.splats ??= {}
  state.config.splats[state.mapId] = file ? {file, ...(state.config.splats[state.mapId]?.file === file ? state.config.splats[state.mapId] : {})} : null
  await loadSplatFor(state.mapId)
}
$('flipBtn').onclick = () => {
  if (!state.splat) return
  state.splat.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI))
}
$('saveSplat').onclick = async () => {
  const s = state.splat
  state.config.splats[state.mapId] = s
    ? {file: s.userData.file, position: s.position.toArray(), quaternion: s.quaternion.toArray(), scale: s.scale.toArray()}
    : null
  await api.saveConfig(state.config)
  status('Splat alignment saved')
}
document.querySelectorAll('[data-mode]').forEach((b) => (b.onclick = () => gizmo.setMode(b.dataset.mode)))
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return
  const mode = {w: 'translate', e: 'rotate', r: 'scale'}[e.key.toLowerCase()]
  if (mode) gizmo.setMode(mode)
  if (e.key === 'Escape') {
    gizmo.detach()
    setAddMode(false)
  }
})

// ---- POIs -------------------------------------------------------------------
const raycaster = new THREE.Raycaster()
let addMode = false
const setAddMode = (on) => {
  addMode = on
  $('addPoi').classList.toggle('on', on)
  renderer.domElement.style.cursor = on ? 'crosshair' : ''
  if (on) status('Click on the point cloud to place the POI (Esc to cancel)')
}
$('addPoi').onclick = () => setAddMode(!addMode)

/** Immersal clouds are sparse, so snap to the cloud point nearest the cursor on
 *  screen (within PICK_PX), preferring the closest to the camera among near ties. */
const PICK_PX = 30
function pickPoint(clientX, clientY) {
  const rect = renderer.domElement.getBoundingClientRect()
  const mx = clientX - rect.left
  const my = clientY - rect.top
  // A splat surface under the cursor wins if Spark supports raycasting it.
  if (state.splat) {
    raycaster.setFromCamera(new THREE.Vector2((mx / rect.width) * 2 - 1, -(my / rect.height) * 2 + 1), camera)
    try {
      const hit = raycaster.intersectObject(state.splat, false)[0]
      if (hit?.point) return hit.point.clone()
    } catch {}
  }
  const pos = state.cloud.geometry.attributes.position
  const v = new THREE.Vector3()
  let best = null
  let bestScore = Infinity
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(state.cloud.matrixWorld)
    const depth = v.distanceTo(camera.position)
    v.project(camera)
    if (v.z < -1 || v.z > 1) continue // behind camera / clipped
    const d = Math.hypot(((v.x + 1) / 2) * rect.width - mx, ((1 - v.y) / 2) * rect.height - my)
    if (d > PICK_PX) continue
    const score = d + depth * 2 // pixels + slight preference for nearer points
    if (score < bestScore) {
      bestScore = score
      best = i
    }
  }
  return best === null ? null : new THREE.Vector3().fromBufferAttribute(pos, best).applyMatrix4(state.cloud.matrixWorld)
}

renderer.domElement.addEventListener('pointerdown', (e) => {
  if (!(e.shiftKey || addMode) || !state.cloud || e.button !== 0) return
  const p = pickPoint(e.clientX, e.clientY)
  if (!p) return status('No points near the cursor, click closer to the cyan points')
  setAddMode(false)
  const poi = {
    id: Date.now().toString(36),
    mapId: state.mapId,
    name: `POI ${state.pois.filter((x) => x.mapId === state.mapId).length + 1}`,
    color: '#1f6feb',
    position: [p.x, p.y + 0.1, p.z].map((v) => +v.toFixed(3)),
  }
  state.pois.push(poi)
  renderPois()
  select(poi)
  savePois()
})

// Autosave: every change is persisted (debounced); errors are shown, not swallowed.
let saveTimer = null
function savePois({now = false} = {}) {
  clearTimeout(saveTimer)
  status('Saving…')
  const run = () =>
    api
      .savePois(state.pois)
      .then(() => status(`Saved ${state.pois.length} POI${state.pois.length === 1 ? '' : 's'}`))
      .catch((e) => status(`Save failed: ${e.message}`))
  if (now) return run()
  saveTimer = setTimeout(run, 400)
}
gizmo.addEventListener('mouseUp', () => gizmo.object?.userData.poi && savePois())

function select(poi) {
  state.selected = poi
  const marker = poi && state.markers.get(poi.id)
  if (marker) {
    gizmo.setMode('translate')
    gizmo.attach(marker)
  }
  document.querySelectorAll('.poi').forEach((el) => el.classList.toggle('sel', el.dataset.id === poi?.id))
}

function renderPois() {
  for (const m of state.markers.values()) scene.remove(m)
  state.markers.clear()
  const list = $('poiList')
  list.innerHTML = ''
  for (const poi of state.pois.filter((p) => p.mapId === state.mapId)) {
    const marker = makePoiMarker(poi)
    scene.add(marker)
    state.markers.set(poi.id, marker)

    const el = document.createElement('div')
    el.className = 'poi'
    el.dataset.id = poi.id
    el.innerHTML = `
      <input value="${poi.name.replace(/"/g, '&quot;')}" aria-label="Name">
      <div class="row">
        <input type="color" value="${poi.color}" style="width:44px;padding:2px" aria-label="Color">
        <button data-act="select">Move</button>
        <button data-act="delete">Delete</button>
      </div>`
    const [nameInput, colorInput] = el.querySelectorAll('input')
    nameInput.onchange = () => {
      poi.name = nameInput.value
      renderPois()
      savePois()
    }
    colorInput.onchange = () => {
      poi.color = colorInput.value
      renderPois()
      savePois()
    }
    el.querySelector('[data-act=select]').onclick = () => select(poi)
    el.querySelector('[data-act=delete]').onclick = () => {
      state.pois = state.pois.filter((p) => p !== poi)
      gizmo.detach()
      renderPois()
      savePois()
    }
    list.append(el)
  }
  if (state.selected) select(state.pois.includes(state.selected) ? state.selected : null)
}

$('savePois').onclick = () => savePois({now: true})

// ---- boot -------------------------------------------------------------------
async function boot() {
  const [{maps, active}, pois, config, splats] = await Promise.all([api.maps(), api.pois(), api.config(), api.splats()])
  state.pois = pois
  state.config = {splats: {}, ...config}
  for (const f of splats) $('splatSelect').add(new Option(f, f))
  const done = maps.filter((m) => m.status === 'done')
  const sel = $('mapSelect')
  for (const m of done) sel.add(new Option(`${m.name} (#${m.id})${active.includes(m.id) ? '' : ' — inactive'}`, m.id))
  sel.onchange = () => loadMap(Number(sel.value)).catch((e) => status(e.message))
  if (!done.length) {
    $('mapHint').textContent = 'No finished maps on your Immersal account yet. Scan your space with the Immersal Mapper app, upload it, then reload.'
    status('No maps')
    return
  }
  await loadMap(done[0].id)
}
boot().catch((e) => status(`Error: ${e.message}`))
