// Screen reader (VoiceOver) helpers: a polite live region for short messages,
// and moving the VoiceOver cursor to a screen that just appeared.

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

/**
 * Have the screen reader read `text`, without moving its cursor.
 * The same text twice within `dedupeMs` is read once.
 */
export function announce(text, {dedupeMs = 2000} = {}) {
  if (!text) return
  const now = performance.now()
  if (text === lastText && now - lastAt < dedupeMs) return
  lastText = text
  lastAt = now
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
