// Wayfinding UI (?ui=guide): instruction pill, destination card, voice guidance.
// ar.js computes the navigation (target, distances, bearing); this only displays it.

const WALK_SPEED = 1.0 // m/s, a calm indoor pace, for "Temps estimé"

const $ = (id) => document.getElementById(id)

export function createGuide() {
  document.body.classList.add('guide')
  $('guide').classList.remove('hidden')

  let muted = localStorage.getItem('guide-muted') === '1'
  const soundBtn = $('gSound')
  const syncSound = () => {
    soundBtn.classList.toggle('muted', muted)
    soundBtn.setAttribute('aria-label', muted ? 'Activer le guidage vocal' : 'Couper le guidage vocal')
  }
  syncSound()
  soundBtn.onclick = () => {
    muted = !muted
    localStorage.setItem('guide-muted', muted ? '1' : '0')
    syncSound()
    if (muted) speechSynthesis?.cancel()
    else say(last.spoken || 'Guidage vocal activé')
  }
  // iOS only lets speech start from a user gesture: unlock it on the first tap.
  addEventListener('pointerdown', () => {
    if (window.speechSynthesis) speechSynthesis.speak(new SpeechSynthesisUtterance(''))
  }, {once: true})

  const soon = (what) => () => window.dispatchEvent(new CustomEvent('guide-toast', {detail: `${what} : bientôt disponible`}))
  $('gAdd').onclick = soon('Ajouter un repère')
  $('gReport').onclick = soon('Signaler un obstacle')

  const last = {}

  function say(text) {
    last.spoken = text
    if (muted || !window.speechSynthesis) return
    speechSynthesis.cancel()
    const u = new SpeechSynthesisUtterance(text)
    u.lang = 'fr-CA'
    speechSynthesis.speak(u)
  }

  /**
   * @param {object|null} nav  null = nothing to guide to
   * @param {string} nav.state  'locating' | 'go' | 'arrived'
   * @param {string} nav.destination  final destination name
   * @param {number} nav.dist   m to the next waypoint
   * @param {number} nav.remaining  m to the destination through the remaining waypoints
   * @param {number} nav.angle  rad, bearing of the next waypoint relative to the phone (0 = ahead)
   */
  function update(nav) {
    const pill = $('gPill')
    $('gDest').textContent = nav?.destination ?? '—'
    if (!nav || nav.state !== 'go') {
      pill.classList.add('wait')
      $('gDist').textContent = !nav ? 'Aucune destination' : nav.state === 'arrived' ? 'Vous êtes arrivé' : 'Localisation…'
      $('gArrow').style.visibility = 'hidden'
      $('gRemaining').textContent = nav?.state === 'arrived' ? '0 m' : '—'
      $('gTime').textContent = '—'
      return
    }
    pill.classList.remove('wait')
    $('gArrow').style.visibility = 'visible'
    $('gArrow').style.transform = `rotate(${nav.angle}rad)`
    $('gDist').textContent = `${Math.max(0, Math.round(nav.dist))}m`
    $('gRemaining').textContent = `${Math.round(nav.remaining)}m`
    $('gTime').textContent = formatTime(nav.remaining / WALK_SPEED)
  }

  return {update, say}
}

function formatTime(s) {
  s = Math.max(0, Math.round(s))
  if (s < 60) return `${s} s`
  s = Math.round(s / 10) * 10 // to 10 s, like "5 min 30"
  const m = Math.floor(s / 60)
  const r = s % 60
  return r ? `${m} min ${String(r).padStart(2, '0')}` : `${m} min`
}
