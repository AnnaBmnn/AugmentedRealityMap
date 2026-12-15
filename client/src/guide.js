// Wayfinding UI (?ui=guide): instruction pill, destination card, voice guidance.
// ar.js computes the navigation (target, distances, bearing); this only displays it.

import {announce} from './a11y.js'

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

  // Spoken guidance uses the browser's voice. Muted (e.g. by a VoiceOver user who
  // would rather hear VoiceOver's own voice), it goes to VoiceOver instead.
  function say(text) {
    last.spoken = text
    if (muted || !window.speechSynthesis) return announce(text)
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
      const status = !nav ? 'Aucune destination' : nav.state === 'arrived' ? 'Vous êtes arrivé' : 'Localisation…'
      $('gDist').textContent = status
      $('gArrow').style.visibility = 'hidden'
      $('gRemaining').textContent = nav?.state === 'arrived' ? '0 m' : '—'
      $('gTime').textContent = '—'
      setText('gSr', status.replace('…', ' en cours'))
      setText('gStatsSr', nav?.state === 'arrived' ? 'Distance restante : 0 mètre.' : 'Distance restante et temps estimé inconnus.')
      return
    }
    pill.classList.remove('wait')
    $('gArrow').style.visibility = 'visible'
    $('gArrow').style.transform = `rotate(${nav.angle}rad)`
    $('gDist').textContent = `${Math.max(0, Math.round(nav.dist))}m`
    $('gRemaining').textContent = `${Math.round(nav.remaining)}m`
    $('gTime').textContent = formatTime(nav.remaining / WALK_SPEED)
    // VoiceOver reads these when the user touches the pill or the card (not live:
    // they change every frame).
    setText('gSr', `${meters(nav.dist)}, ${direction(nav.angle)}`)
    setText('gStatsSr', `Distance restante : ${meters(nav.remaining)}. Temps estimé : ${formatTime(nav.remaining / WALK_SPEED)}.`)
  }

  return {update, say}
}

const setText = (id, text) => {
  if ($(id).textContent !== text) $(id).textContent = text
}

const meters = (m) => {
  const n = Math.max(0, Math.round(m))
  return `${n} mètre${n > 1 ? 's' : ''}`
}

/** Bearing (rad, 0 = ahead, positive = to the right) in words. */
function direction(angle) {
  const deg = (angle * 180) / Math.PI
  const a = Math.abs(deg)
  const side = deg > 0 ? 'droite' : 'gauche'
  if (a < 20) return 'tout droit'
  if (a < 60) return `légèrement à ${side}`
  if (a < 135) return `à ${side}`
  return 'derrière vous'
}

function formatTime(s) {
  s = Math.max(0, Math.round(s))
  if (s < 60) return `${s} s`
  s = Math.round(s / 10) * 10 // to 10 s, like "5 min 30"
  const m = Math.floor(s / 60)
  const r = s % 60
  return r ? `${m} min ${String(r).padStart(2, '0')}` : `${m} min`
}
