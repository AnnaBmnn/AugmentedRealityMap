// Camera feed with a PNG overlay. Tap → next image, double tap → previous image.
// Drop PNGs into client/test/images/ — they are picked up automatically, sorted by name.

const images = Object.entries(import.meta.glob('./images/*.png', {eager: true, query: '?url', import: 'default'}))
  .sort(([a], [b]) => a.localeCompare(b, undefined, {numeric: true}))
  .map(([, url]) => url)

const video = document.getElementById('cam')
const overlay = document.getElementById('overlay')
const counter = document.getElementById('counter')
const msg = document.getElementById('msg')

let index = 0

function show(i) {
  if (!images.length) return
  index = (i + images.length) % images.length // wraps around
  overlay.src = images[index]
  counter.textContent = `${index + 1} / ${images.length}`
}

// Preload so switching is instant
images.forEach((src) => { new Image().src = src })

if (images.length) show(0)
else msg.textContent = 'Aucune image : ajoutez des PNG dans client/test/images/'

async function startCamera() {
  try {
    video.srcObject = await navigator.mediaDevices.getUserMedia({
      video: {facingMode: {ideal: 'environment'}, width: {ideal: 1920}, height: {ideal: 1080}},
      audio: false,
    })
    await video.play()
  } catch (err) {
    msg.textContent = `Caméra indisponible : ${err.message}`
  }
}
startCamera()

// Tap / double-tap detection. A single tap waits DOUBLE_TAP_MS to make sure no
// second tap follows, so next and previous never both fire.
const DOUBLE_TAP_MS = 300
const MAX_MOVE_PX = 20
let pendingTap = null
let down = null

window.addEventListener('pointerdown', (e) => {
  if (!e.isPrimary) return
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

// iOS Safari still fires dblclick-zoom / gesture events in some cases
document.addEventListener('dblclick', (e) => e.preventDefault())
document.addEventListener('gesturestart', (e) => e.preventDefault())
