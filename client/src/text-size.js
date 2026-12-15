// Text size setting (Réglages page). Stored in localStorage and applied as the
// CSS variable --ts: every font size in the CSS is `calc(Npx * var(--ts, 1))`.
// Each page's <head> also sets --ts with a tiny inline script, so text never
// flashes at the default size before this module loads.

export const STEPS = [1, 1.25, 1.5, 1.75, 2]
const KEY = 'text-scale'

/** The current scale (1 = default). Canvas text (AR labels, plan) multiplies its px by it. */
export function getTextScale() {
  const v = Number(localStorage.getItem(KEY))
  return STEPS.includes(v) ? v : 1
}

export function setTextScale(v) {
  localStorage.setItem(KEY, String(v))
  document.documentElement.style.setProperty('--ts', v)
}

/** One step up (+1) or down (−1); returns the new scale. */
export function stepTextScale(dir) {
  const i = STEPS.indexOf(getTextScale()) + dir
  const v = STEPS[Math.max(0, Math.min(STEPS.length - 1, i))]
  setTextScale(v)
  return v
}
