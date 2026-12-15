// Shared 8th Wall + Immersal plumbing for the AR page and the scan onboarding.
import * as THREE from 'three'
import {api} from './api.js'

window.THREE = THREE // 8th Wall's XR8.Threejs module reads the global

const $ = (id) => document.getElementById(id)

/** Pixel intrinsics of the camera frame, derived from 8th Wall's projection matrix.
 *  The projection matches the canvas, which shows a center "cover" crop of the frame. */
export function intrinsicsFor(f) {
  const P = f.proj // column-major 4x4
  const {canvasW: Cw, canvasH: Ch, cols: W, rows: H} = f
  const s = Math.max(Cw / W, Ch / H) // frame px -> canvas px
  return {
    fx: (P[0] * Cw) / 2 / s,
    fy: (P[5] * Ch) / 2 / s,
    ox: W / 2 - (P[8] * Cw) / 2 / s,
    oy: H / 2 + (P[9] * Ch) / 2 / s,
  }
}

/** Send a captured frame to Immersal through our backend. */
export async function localizeFrame(f, {flipY = false} = {}) {
  const intr = intrinsicsFor(f)
  const meta = {width: f.cols, height: f.rows, rowBytes: f.rowBytes, flipY, ...intr}
  return {res: await api.localize(meta, f.pixels), intr}
}

/** Tracks SLAM poses and pairs each camera pixel readback with the pose it was captured at. */
export function createFrameTracker() {
  const t = {frame: null, prev: null, angularSpeed: 0, tracking: 'starting', trackingReason: ''}
  t.update = ({processCpuResult, processGpuResult}, canvas) => {
    const reality = processCpuResult?.reality
    if (!reality) return null
    const pose = {
      position: new THREE.Vector3(reality.position.x, reality.position.y, reality.position.z),
      quaternion: new THREE.Quaternion(reality.rotation.x, reality.rotation.y, reality.rotation.z, reality.rotation.w),
      proj: reality.intrinsics,
      t: performance.now(),
    }
    if (t.prev) {
      const dt = Math.max((pose.t - t.prev.t) / 1000, 1e-3)
      t.angularSpeed = pose.quaternion.angleTo(t.prev.quaternion) / dt
    }
    // CameraPixelArray reads back the *previous* frame -> pair it with the previous pose.
    const px = processGpuResult?.camerapixelarray
    if (px?.pixels && t.prev) {
      t.frame = {
        pixels: px.pixels,
        cols: px.cols,
        rows: px.rows,
        rowBytes: px.rowBytes,
        pose: t.prev,
        proj: t.prev.proj,
        canvasW: canvas.width,
        canvasH: canvas.height,
      }
    }
    t.prev = pose
    if (reality.trackingStatus) t.tracking = reality.trackingStatus
    t.trackingReason = reality.trackingReason && reality.trackingReason !== 'UNSPECIFIED' ? reality.trackingReason : ''
    return reality
  }
  return t
}

/** Size the canvas (the default 300x150 made the feed tiny). Capped at 2x DPR.
 *  Default "wide" mode matches the camera's aspect ratio (letterboxed, like the
 *  native camera app) so nothing is cropped; fill=true fills the screen instead,
 *  which crops the sides of the camera image on tall phones. */
export const fullWindowCanvas = ({fill = false} = {}) => {
  let canvas = null
  let videoAspect = 3 / 4 // width/height in portrait until the engine tells us
  const resize = () => {
    if (!canvas) return
    const W = window.innerWidth
    const H = window.innerHeight
    let w = W
    let h = H
    if (!fill) {
      // Camera aspect in the current screen orientation.
      const a = W < H ? Math.min(videoAspect, 1 / videoAspect) : Math.max(videoAspect, 1 / videoAspect)
      if (W / H < a) h = W / a // screen narrower than the camera image: bars top/bottom
      else w = H * a // wider: bars left/right
    }
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
    Object.assign(canvas.style, {
      width: `${w}px`,
      height: `${h}px`,
      left: `${(W - w) / 2}px`,
      top: `${(H - h) / 2}px`,
    })
  }
  const setVideo = ({videoWidth, videoHeight}) => {
    if (videoWidth && videoHeight) videoAspect = videoWidth / videoHeight
    resizeSoon()
  }
  // Orientation events fire before innerWidth/innerHeight update; resize on the next frames too.
  const resizeSoon = () => [0, 100, 300].forEach((ms) => setTimeout(resize, ms))
  return {
    name: 'fullwindowcanvas',
    onAttach: ({canvas: c, videoWidth, videoHeight}) => {
      canvas = c
      setVideo({videoWidth, videoHeight})
      window.addEventListener('resize', resizeSoon)
    },
    onVideoSizeChange: setVideo,
    onDeviceOrientationChange: setVideo,
    onDetach: () => {
      window.removeEventListener('resize', resizeSoon)
      canvas = null
    },
  }
}

const whenXr = () => new Promise((resolve) => (window.XR8 ? resolve() : window.addEventListener('xrloaded', resolve, {once: true})))

/** Ask for motion permission (iOS, needs a user gesture), then wait for the engine + SLAM chunk. */
export async function bootXr() {
  for (const Ev of [window.DeviceMotionEvent, window.DeviceOrientationEvent]) {
    if (Ev?.requestPermission) await Ev.requestPermission().catch(() => {})
  }
  await whenXr()
  await XR8.loadChunk?.('slam')
}

// On-screen error panel (no devtools on a phone): message + file:line + stack.
export function showError(err, where) {
  console.error(`[${where}]`, err)
  let el = $('errorPanel')
  if (!el) {
    el = document.createElement('pre')
    el.id = 'errorPanel'
    el.setAttribute('role', 'alert') // read by VoiceOver as soon as it appears
    el.style.cssText =
      'position:fixed;left:8px;right:8px;top:56px;z-index:50;max-height:50vh;overflow:auto;margin:0;padding:10px;' +
      'background:rgba(60,8,8,.92);color:#ffd7d5;font:11px/1.4 ui-monospace,monospace;white-space:pre-wrap;border-radius:8px'
    el.onclick = () => el.remove()
    document.body.append(el)
  }
  const msg = err?.message ?? String(err)
  const stack = (err?.stack || '').split('\n').slice(0, 8).join('\n')
  el.textContent += `[${where}] ${msg}\n${stack}\n(tap to dismiss)\n\n`
}

export function installErrorHandlers() {
  window.addEventListener('error', (e) =>
    showError(e.error ?? {message: e.message, stack: `${e.filename}:${e.lineno}:${e.colno}`}, 'window'),
  )
  window.addEventListener('unhandledrejection', (e) => showError(e.reason, 'promise'))
}
