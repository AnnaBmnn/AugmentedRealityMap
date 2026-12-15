// Spoken messages and screen reader (VoiceOver) helpers.
//
// announce() sends a message down ONE channel, so nobody hears two voices:
//   - voice guide on (default): the phone reads it aloud (speechSynthesis), no VoiceOver needed;
//   - voice guide off: it goes to VoiceOver only, through a polite live region.
// The voice guide is switched in Réglages or with the guide's speaker button
// (localStorage 'guide-muted'). VoiceOver users turn it off to hear only VoiceOver.

let region = null

function liveRegion() {
  if (region) return region
  region = document.createElement('div')
  region.className = 'sr-only'
  region.setAttribute('role', 'status')
  region.setAttribute('aria-live', 'polite')
  region.setAttribute('aria-atomic', 'true')
  document.body.append(region)
  return region
}

let lastText = ''
let lastAt = 0
let pending = 0

const VOICE_KEY = 'guide-muted'
export const voiceOn = () => localStorage.getItem(VOICE_KEY) !== '1' && 'speechSynthesis' in window

export function setVoice(on) {
  localStorage.setItem(VOICE_KEY, on ? '0' : '1')
  if (!on) speechSynthesis?.cancel()
}

/** Read `text` aloud now, cutting off whatever was being said. */
export function speak(text) {
  if (!('speechSynthesis' in window)) return
  speechSynthesis.cancel()
  const u = new SpeechSynthesisUtterance(text)
  u.lang = 'fr-CA'
  u.rate = 1.05
  speechSynthesis.speak(u)
}

// iOS only lets speech start from a user gesture: unlock it on the first one.
// (VoiceOver taps send a click but not always a pointerdown.)
function unlockSpeech() {
  if ('speechSynthesis' in window) speechSynthesis.speak(new SpeechSynthesisUtterance(''))
  for (const t of ['pointerdown', 'click', 'keydown']) removeEventListener(t, unlockSpeech, true)
}
for (const t of ['pointerdown', 'click', 'keydown']) addEventListener(t, unlockSpeech, true)

/**
 * Tell the user `text`: aloud if the voice guide is on, else through VoiceOver
 * (without moving its cursor). The same text twice within `dedupeMs` is said once.
 * `voice: false` sends it to VoiceOver only (e.g. mock-up descriptions).
 */
export function announce(text, {dedupeMs = 2000, voice = true} = {}) {
  if (!text) return
  const now = performance.now()
  if (text === lastText && now - lastAt < dedupeMs) return
  lastText = text
  lastAt = now
  if (voice && voiceOn()) return speak(text)
  const el = liveRegion()
  // Empty, then fill on the next tick: VoiceOver only reads a change it sees.
  el.textContent = ''
  clearTimeout(pending)
  pending = setTimeout(() => (el.textContent = text), 60)
}

/** Move keyboard focus, and so the VoiceOver cursor, to `el`. */
export function focus(el) {
  if (!el) return
  if (!el.matches('a[href], button, input, select, textarea, [tabindex]')) el.setAttribute('tabindex', '-1')
  // Wait one frame: an element that was display:none a moment ago can't take focus yet.
  requestAnimationFrame(() => el.focus({preventScroll: true}))
}

// Create the region at load: VoiceOver ignores live regions added just before a message.
if (document.body) liveRegion()
else addEventListener('DOMContentLoaded', liveRegion, {once: true})
