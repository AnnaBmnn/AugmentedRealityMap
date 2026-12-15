import {STEPS, getTextScale, setTextScale, stepTextScale} from '../src/text-size.js'

const $ = (id) => document.getElementById(id)

function render(v) {
  // The value is read by VoiceOver (aria-live) after each press.
  $('value').textContent = `${Math.round(v * 100)} %`
  $('smaller').disabled = v <= STEPS[0]
  $('larger').disabled = v >= STEPS.at(-1)
  $('reset').hidden = v === 1
}

$('smaller').onclick = () => render(stepTextScale(-1))
$('larger').onclick = () => render(stepTextScale(1))
$('reset').onclick = () => {
  setTextScale(1)
  render(1)
  $('larger').focus() // the reset button hides itself: keep the focus on the page
}
render(getTextScale())

// "Retour": back to the page we came from (the route, the test pages…), else home.
$('back').onclick = (e) => {
  if (document.referrer.startsWith(location.origin) && history.length > 1) {
    e.preventDefault()
    history.back()
  }
}
