// AR client: 8th Wall SLAM for continuous tracking + Immersal VPS (via our backend)
// for absolute localization in the scanned map.
//
// Coordinate frames
//   world : 8th Wall SLAM frame (three.js scene), arbitrary origin, Y up, metric with scale 'absolute'
//   map   : Immersal map frame (POIs and point cloud live here)
//   cam   : three.js camera (X right, Y up, looks down -Z)
//   cv    : Immersal/OpenCV camera (X right, Y down, looks down +Z) = cam rotated 180° about X
//
// Each successful localization gives T_map_cam. With the SLAM pose T_world_cam taken
// at the same frame:  T_world_map = T_world_cam · T_map_cam⁻¹
// That transform is applied to a per-map Group holding the POIs.

import * as THREE from 'three'
import {api} from './api.js'
import {loadPointCloud, makePoiMarker} from './scene-helpers.js'
import {bootXr, createFrameTracker, fullWindowCanvas, installErrorHandlers, localizeFrame, showError} from './xr-shared.js'
import {createOnboarding} from './onboarding.js'
import {createGuide} from './guide.js'
import {announce, focus} from './a11y.js'
import {getTextScale} from './text-size.js'

const params = new URLSearchParams(location.search)
const CFG = {
  scale: params.get('scale') || 'absolute', // 'absolute' = metric SLAM (matches Immersal maps)
  flipY: params.get('flip') === '1', // flip the camera image vertically before sending
  yawOnly: params.get('yaw') === '1', // keep only heading from VPS (trust SLAM gravity)
  maxDimension: Number(params.get('res') || 960), // longest side of frames sent to VPS
  maxAngularSpeed: 0.8, // rad/s; skip auto-localize while the phone moves fast (motion blur)
  arriveRadius: Number(params.get('arrive') || 1.2), // m; a route step counts as reached inside this
  route: params.get('route'), // route name from data/config.json (default: first route)
  fill: params.get('fill') === '1', // fill the screen (crops camera sides) instead of full camera view
}

const $ = (id) => document.getElementById(id)
// Wayfinding UI from the UQAM mock-ups (?ui=guide): replaces the debug HUD.
const guide = params.get('ui') === 'guide' ? createGuide() : null
const ONE = new THREE.Vector3(1, 1, 1)
const CV_TO_CAM = new THREE.Matrix4().makeRotationX(Math.PI)

const state = {
  auto: true,
  inFlight: false,
  lastAttempt: 0,
  fixes: 0,
  fails: 0,
  lastFixAt: 0,
  frame: null, // latest camera frame paired with the SLAM pose it was captured at
  angularSpeed: 0,
  tracking: 'starting',
  maps: new Map(), // mapId -> {root, target, fixed, cloud}
  pois: [],
  selected: null,
  showCloud: false,
  debug: params.get('debug') === '1',
  debugInfo: {},
}

let scene, camera, renderer
const tracker = createFrameTracker()
let lastTick = performance.now()

// ---------------------------------------------------------------------------
// Map roots, POIs, point clouds
// ---------------------------------------------------------------------------
function mapEntry(id) {
  if (!state.maps.has(id)) {
    const root = new THREE.Group()
    root.name = `map:${id}`
    root.visible = false
    scene.add(root)
    state.maps.set(id, {root, target: null, fixed: false, cloud: null})
  }
  return state.maps.get(id)
}

async function loadContent() {
  const [{active, maps}, pois, config] = await Promise.all([api.maps(), api.pois(), api.config()])
  state.mapNames = Object.fromEntries((maps || []).map((m) => [m.id, m.name]))
  if (!active.length) setLoc('err', 'No Immersal maps yet — scan one with Immersal Mapper')
  active.forEach((id) => mapEntry(id))
  state.pois = pois
  const select = $('poiSelect')
  for (const poi of pois) {
    const mapId = poi.mapId ?? active[0]
    if (!state.maps.has(mapId)) continue
    const marker = makePoiMarker(poi, {labelScale: getTextScale()}) // labels follow the text size setting
    mapEntry(mapId).root.add(marker)
    poi._marker = marker
    poi._mapId = mapId
    select.add(new Option(poi.name || poi.id, poi.id))
  }
  // Routes appear in the menu; one starts automatically (?route=Name, or the route
  // of the first map we localize in — see applyFix).
  state.routes = (config.routes || []).filter((r) => !r.mapId || state.maps.has(r.mapId))
  const group = document.createElement('optgroup')
  group.label = 'Parcours'
  state.routes.forEach((r, i) => group.append(new Option(`▶ ${r.name}`, `route:${i}`)))
  if (state.routes.length) select.options[0].after(group) // keep "Go to…" as the default
  if (CFG.route) {
    const def = state.routes.find((r) => r.name === CFG.route)
    if (def) startRoute(def)
  }
}

// ---------------------------------------------------------------------------
// Route: ordered waypoints; the arrow points at the current one and advances
// when the user gets within CFG.arriveRadius of it.
// ---------------------------------------------------------------------------
function startRoute(def) {
  if (!def) return
  state.routeChosen = true
  const steps = def.steps
    .map((ref) => state.pois.find((p) => (p.id === ref || p.name === ref) && (!def.mapId || p.mapId === def.mapId)))
    .filter((p) => p?._marker)
  if (!steps.length) return
  state.route = {name: def.name, steps, index: 0}
  setTarget(steps[state.route.index])
  if (!guide) toast(`Parcours « ${def.name} »`)
}

function setTarget(poi) {
  state.selected = poi
  $('poiSelect').value = poi?.id ?? ''
  for (const p of state.pois) p._marker?.scale.setScalar(p === poi ? 1.6 : 1)
}

function onArrived(poi) {
  const r = state.route
  navigator.vibrate?.(200)
  if (!r || r.steps[r.index] !== poi) {
    toast(`Arrivé à ${poi.name} ✓`)
    guide?.say(`Vous êtes arrivé : ${poi.name}`)
    state.arrivedAt = poi
    setTarget(null)
    return
  }
  r.index++
  const next = r.steps[r.index]
  if (next) {
    toast(`${poi.name} atteint ✓ — direction ${next.name}`)
    guide?.say(`${poi.name} atteint. Direction ${next.name}.`)
    setTarget(next)
  } else {
    toast(`Parcours « ${r.name} » terminé ✓`)
    guide?.say(`Vous êtes arrivé : ${poi.name}`)
    state.arrivedAt = poi
    state.route = null
    setTarget(null)
  }
}

function toast(text) {
  const el = $('toast')
  el.textContent = text
  el.classList.remove('hidden')
  // The toast itself is aria-hidden (it vanishes before VoiceOver gets to it).
  // Aloud only without the guide: with it, guide.say() already speaks these events.
  announce(text, {voice: !guide})
  clearTimeout(toast.t)
  toast.t = setTimeout(() => el.classList.add('hidden'), 3000)
}

/** Load a map's sparse point cloud once (used by the 3D overlay and the 2D plan). */
async function ensureCloud(id) {
  const entry = state.maps.get(id)
  if (!entry.cloud) {
    entry.cloud = loadPointCloud(api.sparseUrl(id), {size: 0.02}).then((points) => {
      points.visible = state.showCloud
      entry.root.add(points)
      return points
    })
  }
  return entry.cloud
}

async function toggleCloud() {
  state.showCloud = !state.showCloud
  $('cloudBtn').classList.toggle('on', state.showCloud)
  $('cloudBtn').setAttribute('aria-pressed', state.showCloud)
  for (const id of state.maps.keys()) (await ensureCloud(id)).visible = state.showCloud
}

// ---------------------------------------------------------------------------
// 2D plan popup: top-down view in the SLAM world frame (gravity-aligned), so it
// works whatever the Immersal map's own axes are. Heading-up: the direction you
// face is always "up" on the plan.
// ---------------------------------------------------------------------------
const plan = {open: false, mapId: null, points: null}

async function openPlan() {
  plan.open = true
  $('planModal').classList.remove('hidden')
  focus($('planClose'))
  const id = currentMapId()
  if (id != null && plan.mapId !== id) {
    plan.mapId = id
    plan.points = null
    const cloud = await ensureCloud(id)
    plan.points = cloud.geometry.attributes.position
  }
}
const closePlan = () => {
  plan.open = false
  $('planModal').classList.add('hidden')
  focus($('planBtn'))
}

/** The map we're navigating in: the current target's map, else the last localized one. */
function currentMapId() {
  if (state.selected && state.maps.get(state.selected._mapId)?.fixed) return state.selected._mapId
  return state.lastFixMap ?? null
}

const pv = new THREE.Vector3()
function drawPlan() {
  const canvas = $('planCanvas')
  const dpr = Math.min(devicePixelRatio || 1, 2)
  const size = canvas.clientWidth
  if (canvas.width !== Math.round(size * dpr)) canvas.width = canvas.height = Math.round(size * dpr)
  const ctx = canvas.getContext('2d')
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, size, size)
  ctx.fillStyle = '#0e1117'
  ctx.fillRect(0, 0, size, size)

  const id = currentMapId()
  const entry = id != null && state.maps.get(id)
  if (!entry?.fixed) {
    ctx.fillStyle = '#9aa3b2'
    ctx.font = `${14 * getTextScale()}px system-ui`
    ctx.textAlign = 'center'
    ctx.fillText('Pas encore localisé…', size / 2, size / 2)
    return
  }
  if (plan.mapId !== id) openPlan() // switched maps: load the new cloud

  // Heading-up frame centred on the user.
  camera.getWorldDirection(fwd)
  const heading = Math.atan2(fwd.x, -fwd.z) // 0 when facing world -Z
  const cos = Math.cos(-heading)
  const sin = Math.sin(-heading)
  const cx = camera.position.x
  const cz = camera.position.z
  const camY = camera.position.y
  const ppm = size / 2 / (plan.radius || 8) // pixels per metre
  const toScreen = (x, z) => {
    const dx = x - cx
    const dz = z - cz
    // rotate so the user's heading points up the screen
    const rx = dx * cos - dz * sin
    const rz = dx * sin + dz * cos
    return [size / 2 + rx * ppm, size / 2 + rz * ppm]
  }

  // Walls & furniture: cloud points around person height (drops floor and ceiling).
  let farthest = 4
  if (plan.points) {
    ctx.fillStyle = 'rgba(0,229,255,0.55)'
    const m = entry.root.matrixWorld
    for (let i = 0; i < plan.points.count; i++) {
      pv.fromBufferAttribute(plan.points, i).applyMatrix4(m)
      if (pv.y < camY - 1.3 || pv.y > camY + 0.6) continue
      farthest = Math.max(farthest, Math.hypot(pv.x - cx, pv.z - cz))
      const [sx, sy] = toScreen(pv.x, pv.z)
      ctx.fillRect(sx - 1, sy - 1, 2, 2)
    }
  }
  // Auto-zoom so the whole map fits (smoothed), between 4 and 30 m radius.
  plan.radius = THREE.MathUtils.lerp(plan.radius || 8, Math.min(Math.max(farthest * 1.05, 4), 30), 0.1)

  // Remaining route as a dashed line from the user.
  const poiXY = (p) => {
    p._marker.getWorldPosition(pv)
    return toScreen(pv.x, pv.z)
  }
  const r = state.route
  if (r && r.steps[0]._mapId === id) {
    ctx.strokeStyle = '#1f6feb'
    ctx.lineWidth = 3
    ctx.setLineDash([6, 6])
    ctx.beginPath()
    ctx.moveTo(size / 2, size / 2)
    for (const p of r.steps.slice(r.index)) ctx.lineTo(...poiXY(p))
    ctx.stroke()
    ctx.setLineDash([])
  }

  // POIs of this map.
  ctx.font = `600 ${12 * getTextScale()}px system-ui`
  ctx.textAlign = 'center'
  for (const p of state.pois) {
    if (p._mapId !== id || !p._marker) continue
    const [x, y] = poiXY(p)
    const isTarget = p === state.selected
    ctx.fillStyle = p.color || '#1f6feb'
    ctx.beginPath()
    ctx.arc(x, y, isTarget ? 8 : 6, 0, Math.PI * 2)
    ctx.fill()
    if (isTarget) {
      ctx.strokeStyle = '#fff'
      ctx.lineWidth = 2
      ctx.stroke()
    }
    ctx.fillStyle = '#f2f4f8'
    ctx.fillText(p.name, x, y - 12)
  }

  // The user: dot + view cone pointing up.
  const c = size / 2
  const grad = ctx.createRadialGradient(c, c, 0, c, c, 46)
  grad.addColorStop(0, 'rgba(255,255,255,0.35)')
  grad.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = grad
  ctx.beginPath()
  ctx.moveTo(c, c)
  ctx.arc(c, c, 46, -Math.PI / 2 - 0.5, -Math.PI / 2 + 0.5)
  ctx.closePath()
  ctx.fill()
  ctx.fillStyle = '#ffffff'
  ctx.beginPath()
  ctx.arc(c, c, 7, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#1f6feb'
  ctx.beginPath()
  ctx.arc(c, c, 5, 0, Math.PI * 2)
  ctx.fill()

  // Scale bar (1 m / 5 m).
  const metres = plan.radius > 10 ? 5 : 1
  ctx.strokeStyle = '#9aa3b2'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(12, size - 14)
  ctx.lineTo(12 + metres * ppm, size - 14)
  ctx.stroke()
  ctx.fillStyle = '#9aa3b2'
  ctx.textAlign = 'left'
  ctx.font = `${11 * getTextScale()}px system-ui`
  ctx.fillText(`${metres} m`, 12, size - 20)
}

// ---------------------------------------------------------------------------
// Localization
// ---------------------------------------------------------------------------

async function localizeNow() {
  const f = state.frame
  if (state.inFlight || !f) return
  state.inFlight = true
  state.lastAttempt = performance.now()
  setLoc('warn', state.fixes ? `Localized · refining…` : 'Localizing… hold still')
  try {
    const {res, intr} = await localizeFrame(f, {flipY: CFG.flipY})
    state.debugInfo = {
      frame: `${f.cols}x${f.rows}`,
      intr: Object.fromEntries(Object.entries(intr).map(([k, v]) => [k, v.toFixed(1)])),
      result: res.success ? `ok map ${res.map} (${res.ms} ms)` : `fail: ${res.error}`,
      pos: res.position?.map((v) => v.toFixed(2)).join(', '),
    }
    if (state.debug) showDebugImage(f)
    if (res.success) {
      applyFix(res, f.pose)
      state.fails = 0
    } else {
      state.fails++
      if (!state.fixes) setLoc('err', `Not found (${state.fails}) — aim at textured areas`)
    }
  } catch (e) {
    setLoc('err', e.message)
  } finally {
    state.inFlight = false
  }
}

function applyFix(res, pose) {
  const r = res.rotation
  const p = res.position
  const mapCam = new THREE.Matrix4()
    .set(r[0], r[1], r[2], p[0], r[3], r[4], r[5], p[1], r[6], r[7], r[8], p[2], 0, 0, 0, 1)
    .multiply(CV_TO_CAM)
  const worldCam = new THREE.Matrix4().compose(pose.position, pose.quaternion, ONE)
  const worldMap = worldCam.multiply(mapCam.invert())

  if (CFG.yawOnly) {
    const pos = new THREE.Vector3()
    const q = new THREE.Quaternion()
    worldMap.decompose(pos, q, new THREE.Vector3())
    const e = new THREE.Euler().setFromQuaternion(q, 'YXZ')
    q.setFromEuler(new THREE.Euler(0, e.y, 0, 'YXZ'))
    worldMap.compose(pos, q, ONE)
  }

  const entry = mapEntry(res.map)
  const verdict = checkOutlier(entry, worldMap)
  logAnchorDelta(res.map, entry.target, worldMap, verdict)
  if (verdict === 'reject') {
    state.debugInfo.result += ' — rejected (outlier)'
    return
  }
  entry.target = worldMap
  if (entry.fixed && state.snapNext) {
    // First fix since metric SLAM finished initializing: earlier fixes used a
    // not-yet-scaled pose, so jump straight to this one instead of blending.
    worldMap.decompose(entry.root.position, entry.root.quaternion, entry.root.scale)
    entry.root.scale.set(1, 1, 1)
  }
  state.snapNext = false
  if (!entry.fixed) {
    worldMap.decompose(entry.root.position, entry.root.quaternion, entry.root.scale)
    entry.root.scale.set(1, 1, 1)
    entry.fixed = true
    entry.root.visible = true
    // First time in this map: auto-start its route unless the user already picked something.
    if (!state.routeChosen && !state.selected) startRoute(state.routes?.find((r) => r.mapId === res.map))
  }
  state.fixes++
  state.lastFixAt = performance.now()
  state.lastFixMap = res.map
  setLoc('ok', `Localized · map ${res.map}`)
  onb?.onFix(res)
}

// ---------------------------------------------------------------------------
// Outlier rejection: Immersal sometimes matches the wrong place (e.g. a similar
// stretch of corridor), which moved the anchor by ~3 m / 36° in testing while
// normal fix-to-fix noise was ~9 cm / 1.6°. A fix far from the current anchor is
// ignored, unless the next fix lands in the same place: two agreeing fixes mean
// the anchor really needs to move (e.g. SLAM drift), so it is accepted.
// ---------------------------------------------------------------------------
const OUTLIER = {pos: 0.5, rotDeg: 10}

function anchorDelta(a, b) {
  const [p0, q0, p1, q1] = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3(), new THREE.Quaternion()]
  a.decompose(p0, q0, new THREE.Vector3())
  b.decompose(p1, q1, new THREE.Vector3())
  return {pos: p0.distanceTo(p1), rot: THREE.MathUtils.radToDeg(q0.angleTo(q1))}
}
const isClose = (d) => d.pos <= OUTLIER.pos && d.rot <= OUTLIER.rotDeg

/** 'accept' | 'confirm' (second agreeing far fix) | 'reject' */
function checkOutlier(entry, worldMap) {
  // No reference yet, or re-anchoring right after SLAM's metric init (a big
  // change is expected there): take it as is.
  if (!entry.fixed || !entry.target || state.snapNext) return 'accept'
  if (isClose(anchorDelta(entry.target, worldMap))) {
    entry.pending = null
    return 'accept'
  }
  if (entry.pending && isClose(anchorDelta(entry.pending, worldMap))) {
    entry.pending = null
    return 'confirm'
  }
  entry.pending = worldMap.clone()
  return 'reject'
}

/** Diagnostic: how far each fix moves the map anchor compared with the previous one,
 *  tagged with whether SLAM was still initializing (init) or metric for each. If
 *  init→metric jumps are no bigger than metric→metric ones, the post-init
 *  re-anchoring ("finalisation…") isn't needed. Printed in the server log. */
const anchorLog = {count: 0, prevPhase: null, t0: performance.now()}
function logAnchorDelta(mapId, prev, next, verdict) {
  const phase = state.tracking === 'LIMITED' ? 'init' : 'metric'
  if (prev && anchorLog.count < 30) {
    anchorLog.count++
    const d = anchorDelta(prev, next)
    const msg =
      `anchor ${anchorLog.prevPhase}→${phase} map=${mapId} Δpos=${d.pos.toFixed(3)}m Δrot=${d.rot.toFixed(1)}° ${verdict}` +
      ` cam=(${camera.position.toArray().map((v) => v.toFixed(2)).join(',')}) +${((performance.now() - anchorLog.t0) / 1000).toFixed(1)}s`
    fetch('/api/log', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({msg})}).catch(() => {})
  }
  if (verdict !== 'reject') anchorLog.prevPhase = phase
}

/** Smoothly move each map root toward its latest VPS estimate. */
const tmpP = new THREE.Vector3()
const tmpQ = new THREE.Quaternion()
const tmpS = new THREE.Vector3()
function blendMaps(dt) {
  const k = 1 - Math.exp(-dt * 3)
  for (const entry of state.maps.values()) {
    if (!entry.target) continue
    entry.target.decompose(tmpP, tmpQ, tmpS)
    entry.root.position.lerp(tmpP, k)
    entry.root.quaternion.slerp(tmpQ, k)
  }
}

function autoLocalize(now) {
  if (!state.auto || state.inFlight || !state.frame) return
  if (state.tracking === 'LIMITED' && !onb?.active) return // onboarding scans during SLAM init
  // Fast at first, then slower once we have fixes; SLAM handles the in-between.
  const interval = state.fixes === 0 ? 800 : state.fixes < 5 ? 2000 : 5000
  if (now - state.lastAttempt < interval) return
  if (state.angularSpeed > CFG.maxAngularSpeed) return
  localizeNow()
}

// ---------------------------------------------------------------------------
// Navigation arrow
// ---------------------------------------------------------------------------
// Screen-space arrow (HTML overlay): always visible, rotated by the bearing of the
// target relative to where the phone faces. Up = straight ahead, down = behind you.
const fwd = new THREE.Vector3()
const target = new THREE.Vector3()
let arrowAngle = 0
function updateNav() {
  const poi = state.selected
  const nav = $('nav')
  const hud = $('arrowHud')
  if (!poi) {
    hud.classList.add('hidden')
    nav.classList.add('hidden')
    guide?.update(state.arrivedAt ? {state: 'arrived', destination: state.arrivedAt.name} : null)
    return
  }
  const destination = (state.route ? state.route.steps.at(-1) : poi).name
  if (!state.maps.get(poi._mapId)?.fixed) {
    guide?.update({state: 'locating', destination})
    hud.classList.add('hidden')
    nav.textContent = `Localisation… pointez la caméra autour de vous (cible : ${poi.name})`
    nav.classList.remove('hidden')
    return
  }
  poi._marker.getWorldPosition(target)
  camera.getWorldDirection(fwd)
  const heading = Math.atan2(fwd.x, -fwd.z)
  const bearing = Math.atan2(target.x - camera.position.x, -(target.z - camera.position.z))
  let rel = bearing - heading
  rel = Math.atan2(Math.sin(rel), Math.cos(rel)) // wrap to [-π, π]
  // Smooth along the shortest path to avoid jitter.
  let delta = rel - arrowAngle
  delta = Math.atan2(Math.sin(delta), Math.cos(delta))
  arrowAngle += delta * 0.25
  hud.style.transform = `translate(-50%, -50%) rotate(${arrowAngle}rad)`
  hud.classList.remove('hidden')
  const dist = Math.hypot(target.x - camera.position.x, target.z - camera.position.z)
  const step = state.route && state.route.steps[state.route.index] === poi
    ? ` (${state.route.index + 1}/${state.route.steps.length})` : ''
  nav.textContent = `→ ${poi.name}${step} · ${dist.toFixed(1)} m`
  nav.classList.remove('hidden')
  if (guide) {
    // Remaining distance: to the next waypoint, then along the route's later waypoints.
    let remaining = dist
    const later = state.route ? state.route.steps.slice(state.route.index) : []
    for (let i = 1; i < later.length; i++) remaining += horizDist(later[i - 1], later[i])
    if (state.guideTarget !== poi) {
      state.guideTarget = poi
      guide.say(`Direction ${poi.name}, ${Math.round(dist)} mètres.`)
    }
    guide.update({state: 'go', destination, dist, remaining, angle: arrowAngle})
  }
  if (dist < CFG.arriveRadius) onArrived(poi)
}

const pA = new THREE.Vector3()
const pB = new THREE.Vector3()
function horizDist(a, b) {
  a._marker.getWorldPosition(pA)
  b._marker.getWorldPosition(pB)
  return Math.hypot(pA.x - pB.x, pA.z - pB.z)
}

// ---------------------------------------------------------------------------
// UI
// ---------------------------------------------------------------------------
function setPill(el, level, text) {
  el.innerHTML = `<span class="dot ${level}" aria-hidden="true"></span>${text}`
}
const setLoc = (level, text) => setPill($('locPill'), level, text)

function showDebugImage(f) {
  const c = document.createElement('canvas')
  c.width = f.cols
  c.height = f.rows
  const ctx = c.getContext('2d')
  const img = ctx.createImageData(f.cols, f.rows)
  for (let y = 0; y < f.rows; y++) {
    const sy = CFG.flipY ? f.rows - 1 - y : y
    for (let x = 0; x < f.cols; x++) {
      const v = f.pixels[sy * f.rowBytes + x]
      const i = (y * f.cols + x) * 4
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v
      img.data[i + 3] = 255
    }
  }
  ctx.putImageData(img, 0, 0)
  state.debugImage = c.toDataURL('image/jpeg', 0.6)
}

function renderDebug() {
  const el = $('debug')
  el.style.display = state.debug ? 'block' : 'none'
  if (!state.debug) return
  const lines = [
    `tracking: ${state.tracking}`,
    `fixes: ${state.fixes}  fails: ${state.fails}`,
    `ang speed: ${state.angularSpeed.toFixed(2)} rad/s`,
    `scale: ${CFG.scale}  flipY: ${CFG.flipY}  yawOnly: ${CFG.yawOnly}`,
    ...Object.entries(state.debugInfo).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`),
  ]
  el.innerHTML = lines.join('\n') + (state.debugImage ? `<img src="${state.debugImage}" alt="Last frame sent">` : '')
}

function wireUi() {
  $('locBtn').onclick = () => localizeNow()
  $('autoBtn').onclick = () => {
    state.auto = !state.auto
    $('autoBtn').classList.toggle('on', state.auto)
    $('autoBtn').setAttribute('aria-pressed', state.auto)
  }
  $('cloudBtn').onclick = () => toggleCloud().catch((e) => setLoc('err', e.message))
  $('planBtn').onclick = () => (plan.open ? closePlan() : openPlan().catch((e) => showError(e, 'plan')))
  $('planClose').onclick = closePlan
  $('planModal').onclick = (e) => e.target === $('planModal') && closePlan()
  addEventListener('keydown', (e) => e.key === 'Escape' && plan.open && closePlan())
  $('debugBtn').onclick = () => {
    state.debug = !state.debug
    $('debugBtn').classList.toggle('on', state.debug)
    $('debugBtn').setAttribute('aria-pressed', state.debug)
  }
  $('poiSelect').onchange = (e) => {
    const v = e.target.value
    if (v.startsWith('route:')) return startRoute(state.routes[Number(v.slice(6))])
    state.route = null // manual choice overrides the route
    state.routeChosen = true
    setTarget(state.pois.find((p) => p.id === v) || null)
  }
}

// ---------------------------------------------------------------------------
// 8th Wall pipeline
// ---------------------------------------------------------------------------
const appModule = () => ({
  name: 'indoormap',
  onStart: () => {
    ;({scene, camera, renderer} = XR8.Threejs.xrScene())
    camera.position.set(0, 0, 0)
    XR8.XrController.updateCameraProjectionMatrix({origin: camera.position, facing: camera.quaternion})
    onb?.attach(scene, camera)
    loadContent().catch((e) => setLoc('err', e.message))
  },
  onException: (err) => showError(err, 'engine'),
  onCameraStatusChange: ({status}) => {
    if (status === 'failed') setPill($('trackPill'), 'err', 'Camera permission denied')
  },
  onUpdate: (args) => {
    if (!tracker.update(args, renderer.domElement)) return
    state.frame = tracker.frame
    state.angularSpeed = tracker.angularSpeed
    if (tracker.tracking !== state.tracking) {
      // Metric SLAM just came up after a fix taken while it was initializing:
      // re-localize now so the map is anchored with a properly scaled pose.
      if (state.tracking === 'LIMITED' && state.fixes > 0) {
        state.snapNext = true
        state.lastAttempt = 0
      }
      state.tracking = tracker.tracking
      const level = state.tracking === 'NORMAL' ? 'ok' : 'warn'
      const reason = tracker.trackingReason ? ` (${tracker.trackingReason})` : ''
      setPill($('trackPill'), level, `SLAM: ${state.tracking.toLowerCase()}${reason}`)
    }
  },
  onRender: () => {
    const now = performance.now()
    const dt = (now - lastTick) / 1000
    lastTick = now
    blendMaps(dt)
    autoLocalize(now)
    if (onb) {
      onb.update(Math.min(dt, 0.1), now)
      // Keep POIs hidden until the onboarding hands over.
      for (const e of state.maps.values()) e.root.visible = e.fixed && !onb.active
    }
    if (!onb?.active) updateNav()
    if (plan.open) drawPlan()
    renderDebug()
  },
})

function startXr() {
  XR8.XrController.configure({scale: CFG.scale, enableWorldPoints: false})
  XR8.addCameraPipelineModules([
    fullWindowCanvas({fill: CFG.fill}),
    XR8.GlTextureRenderer.pipelineModule(), // draws the camera feed
    XR8.Threejs.pipelineModule(), // three.js scene driven by SLAM
    XR8.XrController.pipelineModule(), // SLAM world tracking
    XR8.CameraPixelArray.pipelineModule({luminance: true, maxDimension: CFG.maxDimension}), // frames for VPS
    appModule(),
  ])
  XR8.run({canvas: $('camerafeed')})
}

async function start() {
  $('startBtn').textContent = 'Loading engine…'
  await bootXr()
  wireUi()
  startXr()
  $('start').classList.add('hidden')
  showHud()
}

/** The HUD sits under the start and scan screens: keep VoiceOver out of it until
 *  the AR runs, then put the VoiceOver cursor on the guidance. */
function showHud() {
  for (const el of document.querySelectorAll('.hud')) el.inert = false
  focus(guide ? $('gPill') : $('locPill'))
}

$('startBtn').onclick = () => start().catch((e) => showError(e, 'start'))

// Scan onboarding on top of this page (?scan=1, which /scan.html redirects to).
const onb =
  params.get('scan') === '1'
    ? createOnboarding({
        tracker,
        localize: () => localizeNow(),
        busy: () => state.inFlight,
        fails: () => state.fails,
        mapName: (id) => state.mapNames?.[id],
        // The map is only shown once it is anchored with a metric (post-init) pose.
        settled: () => state.tracking !== 'LIMITED' && !state.snapNext,
        onDone: showHud,
      })
    : null
if (onb && params.get('fake')) {
  state.auto = false // fake localization (test flow): never call Immersal
  $('autoBtn').classList.remove('on')
  $('autoBtn').setAttribute('aria-pressed', 'false')
}
if (onb) {
  $('scanStartBtn').onclick = async () => {
    onb.begin()
    try {
      await bootXr()
      onb.engineLoaded()
      wireUi()
      startXr()
    } catch (e) {
      onb.failedToStart()
      showError(e, 'start')
    }
  }
}

// Coming from the scan onboarding (?autostart=1): permissions were already granted
// there, so skip the start screen. If the browser still wants a tap, the button stays.
if (params.get('autostart') === '1') {
  start().catch(() => ($('startBtn').textContent = 'Start AR'))
}

installErrorHandlers()
