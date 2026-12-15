// Camera feed with a sequence of PNGs on top (mock-up flows).
// Tap → next image, double tap → previous image.
// VoiceOver: each image has a text description, and "Écran suivant" / "Écran
// précédent" buttons (invisible) replace the taps, which VoiceOver intercepts.

import {announce} from './a11y.js'

/**
 * @param {string[]} images  URLs in display order
 * @param {object} [o]
 * @param {string[]} [o.alts]  description of each image, read by VoiceOver (same order)
 */
export function startPngFlow(images, {alts = []} = {}) {
  document.body.insertAdjacentHTML('beforeend', `
    <video id="cam" autoplay muted playsinline aria-hidden="true"></video>
    <a id="home" href="/tests.html" aria-label="Retour aux pages de test">✕</a>
    <img id="overlay" alt="" />
    <div id="counter" aria-hidden="true"></div>
    <div id="srNav">
      <button id="nextBtn" class="sr-only" type="button">Écran suivant</button>
      <button id="prevBtn" class="sr-only" type="button">Écran précédent</button>
    </div>
    <div id="msg" role="status"></div>`)

  const video = document.getElementById('cam')
  const overlay = document.getElementById('overlay')
  const counter = document.getElementById('counter')
  const msg = document.getElementById('msg')
  const home = document.getElementById('home')
  const srNav = document.getElementById('srNav')

  let index = 0
  const describe = (i) => `Écran ${i + 1} sur ${images.length}. ${alts[i] || ''}`.trim()
  const show = (i, {speak = false} = {}) => {
    if (!images.length) return
    index = (i + images.length) % images.length // wraps around
    overlay.src = images[index]
    overlay.alt = describe(index)
    counter.textContent = `${index + 1} / ${images.length}`
    if (speak) announce(describe(index), {dedupeMs: 0, voice: false}) // VoiceOver only
  }

  images.forEach((src) => { new Image().src = src }) // preload: instant switching
  if (images.length) show(0)
  else msg.textContent = 'Aucune image dans le dossier images/ de cette page'

  navigator.mediaDevices.getUserMedia({
    video: {facingMode: {ideal: 'environment'}, width: {ideal: 1920}, height: {ideal: 1080}},
    audio: false,
  }).then((stream) => {
    video.srcObject = stream
    return video.play()
  }).catch((err) => { msg.textContent = `Caméra indisponible : ${err.message}` })

  // A single tap waits DOUBLE_TAP_MS to make sure no second tap follows,
  // so next and previous never both fire.
  const DOUBLE_TAP_MS = 300
  const MAX_MOVE_PX = 20
  let pendingTap = null
  let down = null
  const cancelTap = () => {
    clearTimeout(pendingTap)
    pendingTap = null
  }

  window.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || home.contains(e.target) || srNav.contains(e.target)) return
    down = {x: e.clientX, y: e.clientY}
  })
  window.addEventListener('pointerup', (e) => {
    if (!e.isPrimary || !down) return
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y) > MAX_MOVE_PX
    down = null
    if (moved) return
    if (pendingTap) {
      cancelTap()
      show(index - 1) // double tap → previous
    } else {
      pendingTap = setTimeout(() => {
        pendingTap = null
        show(index + 1) // single tap → next
      }, DOUBLE_TAP_MS)
    }
  })

  // VoiceOver activates a button with synthetic pointer events too: drop any tap
  // they started, so a button press moves exactly one screen.
  document.getElementById('nextBtn').onclick = () => { cancelTap(); show(index + 1, {speak: true}) }
  document.getElementById('prevBtn').onclick = () => { cancelTap(); show(index - 1, {speak: true}) }
  window.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') show(index + 1, {speak: true})
    else if (e.key === 'ArrowLeft') show(index - 1, {speak: true})
  })

  // iOS Safari: block double-tap / pinch zoom
  document.addEventListener('dblclick', (e) => e.preventDefault())
  document.addEventListener('gesturestart', (e) => e.preventDefault())
}

/** Sort a Vite glob result by file name, numerically (1, 2, … 10). */
export const sortedUrls = (glob) => Object.entries(glob)
  .sort(([a], [b]) => a.localeCompare(b, undefined, {numeric: true}))
  .map(([, url]) => url)
