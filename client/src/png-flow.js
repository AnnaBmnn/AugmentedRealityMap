// Camera feed with a sequence of PNGs on top (mock-up flows).
// Tap → next image, double tap → previous image.

/** @param {string[]} images  URLs in display order */
export function startPngFlow(images) {
  document.body.insertAdjacentHTML('beforeend', `
    <video id="cam" autoplay muted playsinline></video>
    <img id="overlay" alt="" />
    <a id="home" href="/" aria-label="Accueil">✕</a>
    <div id="counter"></div>
    <div id="msg"></div>`)

  const video = document.getElementById('cam')
  const overlay = document.getElementById('overlay')
  const counter = document.getElementById('counter')
  const msg = document.getElementById('msg')
  const home = document.getElementById('home')

  let index = 0
  const show = (i) => {
    if (!images.length) return
    index = (i + images.length) % images.length // wraps around
    overlay.src = images[index]
    counter.textContent = `${index + 1} / ${images.length}`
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

  window.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || home.contains(e.target)) return
    down = {x: e.clientX, y: e.clientY}
  })
  window.addEventListener('pointerup', (e) => {
    if (!e.isPrimary || !down) return
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y) > MAX_MOVE_PX
    down = null
    if (moved) return
    if (pendingTap) {
      clearTimeout(pendingTap)
      pendingTap = null
      show(index - 1) // double tap → previous
    } else {
      pendingTap = setTimeout(() => {
        pendingTap = null
        show(index + 1) // single tap → next
      }, DOUBLE_TAP_MS)
    }
  })

  // iOS Safari: block double-tap / pinch zoom
  document.addEventListener('dblclick', (e) => e.preventDefault())
  document.addEventListener('gesturestart', (e) => e.preventDefault())
}

/** Sort a Vite glob result by file name, numerically (1, 2, … 10). */
export const sortedUrls = (glob) => Object.entries(glob)
  .sort(([a], [b]) => a.localeCompare(b, undefined, {numeric: true}))
  .map(([, url]) => url)
