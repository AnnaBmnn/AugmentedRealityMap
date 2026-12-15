// Scan onboarding, shown on top of the AR page (?scan=1, or via /scan.html).
//
// A ring of dots is anchored in the SLAM world around the user. Holding a dot in
// the reticle while keeping still "charges" it (grey → amber), marks it scanned
// (cyan) and sends that frame to Immersal. Two violet "step" dots come first and
// are validated by walking toward them. They keep the user busy during SLAM's
// metric init; in testing they did NOT make it faster (~10–15 s either way).
// The whole scan runs while metric SLAM is still initializing, so the wait is
// spent scanning. SLAM re-frames its world when init ends (measured: 6.3 m / 80°),
// so the map is only shown after a fix taken once tracking is metric. Then the
// AR map takes over in the same session — no page change, no second init.

import * as THREE from 'three'
import {announce, focus, speak, voiceOn} from './a11y.js'

const query = new URLSearchParams(location.search)
const CFG = {
  dots: Number(query.get('dots') || 12),
  // ?fake=N (test flow): no Immersal call; localization "succeeds" once N ring dots are scanned.
  fakeAfter: Number(query.get('fake') || 0),
  stepDots: false, // violet "walk toward me" dots before the ring (removed from the flow)
  radius: 2, // m from the user
  aimAngle: THREE.MathUtils.degToRad(11), // a dot is "in the reticle" inside this cone
  chargeTime: 0.7, // s of steady aiming to scan a dot
  maxAngularSpeed: 0.8, // rad/s; above this the phone moves too fast (blur)
  // "Step" dots: two violet dots ahead-left/right, validated by walking toward
  // them. They occupy the user while metric SLAM initializes (not a speed-up).
  stepAngle: THREE.MathUtils.degToRad(35), // either side of the initial heading
  stepDist: 1.6, // m from the start position
  stepReach: 1.0, // m; validated once the user is this close (≈ one step forward)
  waveMs: 1400, // green wave duration before handing over to the map
  speakStableMs: 900, // VoiceOver: a hint is read once it has stayed this long (no chatter)
}

const COLORS = {
  idle: new THREE.Color('#c9d1d9'),
  charge: new THREE.Color('#f2b705'),
  scanned: new THREE.Color('#00e5ff'),
  found: new THREE.Color('#3fd16b'),
  step: new THREE.Color('#a371f7'),
}

const $ = (id) => document.getElementById(id)
const coreGeo = new THREE.SphereGeometry(0.06, 24, 16)
const haloGeo = new THREE.SphereGeometry(0.13, 24, 16)
const stepRingGeo = new THREE.TorusGeometry(0.22, 0.012, 8, 48)
const tmp = new THREE.Vector3()
const fwd = new THREE.Vector3()
const col = new THREE.Color()

/**
 * @param {object} o
 * @param {object} o.tracker   frame tracker from xr-shared (pose, angularSpeed, tracking)
 * @param {Function} o.localize  request a VPS attempt now (no-op if one is in flight)
 * @param {Function} o.busy      true while a VPS request is in flight
 * @param {Function} o.fails     number of failed VPS attempts so far
 * @param {Function} o.mapName   id -> human name
 * @param {Function} o.settled   false until the map is anchored with a metric (post-init) pose
 * @param {Function} o.onDone    called when the map takes over
 */
export function createOnboarding({tracker, localize, busy, fails, mapName, settled, onDone}) {
  const s = {
    active: true,
    dots: [],
    laps: 0,
    found: null, // {map, at}
    startedAt: 0,
    loadingDone: false,
    finishing: false,
    fakeScanned: 0,
  }
  let scene, camera
  const trackingReady = () => !!tracker.prev && tracker.tracking !== 'LIMITED'

  // Phase timings, sent to the server log (see /api/log) to see where start-up time goes.
  const t0 = {}
  const mark = (name) => {
    if (t0[name]) return
    t0[name] = performance.now()
    if (name === 'click') return
    const msg = `onboarding ${name} +${Math.round(t0[name] - t0.click)}ms (tracking=${tracker.tracking}${tracker.trackingReason ? '/' + tracker.trackingReason : ''})`
    fetch('/api/log', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({msg})}).catch(() => {})
  }

  document.body.classList.add('onboarding')
  $('start').classList.add('hidden')
  $('intro').classList.remove('hidden')

  /** Start button pressed: show the steps + loader while the engine boots. */
  function begin() {
    s.startedAt = performance.now()
    mark('click')
    $('intro').classList.add('hidden')
    $('loading').classList.remove('hidden')
    $('loadingText').textContent = 'Chargement du moteur AR…'
    focus($('loading').querySelector('h1')) // VoiceOver reads the steps while the engine loads
    // Voice guide: say the steps aloud too (VoiceOver reads them from the focus).
    if (voiceOn()) speak("Trouvons où vous êtes. Des points vont apparaître autour de vous. Visez un point avec le cercle et gardez le téléphone immobile. Tournez-vous lentement jusqu'à ce que tout devienne vert.")
  }

  // The steps screen stays until the user taps "Commencer" (shown once the camera runs).
  $('loadingGoBtn').onclick = () => {
    s.loadingDone = true
    $('loading').classList.add('hidden')
    $('scanHud').inert = false
    focus($('hint'))
    mark('loading-hidden')
  }

  function engineLoaded() {
    mark('engine-loaded')
    $('loadingText').textContent = 'Démarrage de la caméra…'
    $('scanHud').classList.remove('hidden')
    $('scanHud').inert = !s.loadingDone // under the steps screen until "Commencer"
  }

  function failedToStart() {
    $('loading').classList.add('hidden')
    $('intro').classList.remove('hidden')
    focus($('scanStartBtn'))
  }

  /** SLAM starts with the camera exactly at its configured origin, so the ring can
   *  be anchored right away instead of waiting for the first tracked pose. */
  function attach(sc, cam) {
    scene = sc
    camera = cam
    mark('engine-started')
    camera.getWorldDirection(fwd)
    const heading = Math.atan2(fwd.x, -fwd.z)
    for (let i = 0; i < CFG.dots; i++) {
      const a = heading + (i / CFG.dots) * Math.PI * 2
      // Alternate slightly above / below eye level so the user also tilts a little.
      const y = camera.position.y + (i % 2 ? -0.25 : 0.1)
      const core = new THREE.Mesh(coreGeo, new THREE.MeshBasicMaterial({color: COLORS.idle.clone()}))
      const halo = new THREE.Mesh(
        haloGeo,
        new THREE.MeshBasicMaterial({color: COLORS.idle.clone(), transparent: true, opacity: 0.25, depthWrite: false}),
      )
      const group = new THREE.Group()
      group.add(halo, core)
      group.position.set(camera.position.x + Math.sin(a) * CFG.radius, y, camera.position.z - Math.cos(a) * CFG.radius)
      scene.add(group)
      s.dots.push({group, core, halo, charge: 0, scanned: false, foundAt: 0, phase: Math.random() * 6, yOffset: y - camera.position.y})
    }
    for (const side of CFG.stepDots ? [-1, 1] : []) {
      const a = heading + side * CFG.stepAngle
      const d = makeDot(COLORS.step)
      d.step = true
      d.ring = new THREE.Mesh(stepRingGeo, new THREE.MeshBasicMaterial({color: COLORS.step.clone(), transparent: true, opacity: 0.9}))
      d.group.add(d.ring)
      d.group.position.set(camera.position.x + Math.sin(a) * CFG.stepDist, camera.position.y - 0.15, camera.position.z - Math.cos(a) * CFG.stepDist)
      d.startDist = CFG.stepDist
      d.yOffset = -0.15
      scene.add(d.group)
      s.dots.push(d)
    }
    updateProgress()
  }

  function makeDot(color) {
    const core = new THREE.Mesh(coreGeo, new THREE.MeshBasicMaterial({color: color.clone()}))
    const halo = new THREE.Mesh(
      haloGeo,
      new THREE.MeshBasicMaterial({color: color.clone(), transparent: true, opacity: 0.25, depthWrite: false}),
    )
    const group = new THREE.Group()
    group.add(halo, core)
    return {group, core, halo, charge: 0, scanned: false, foundAt: 0, phase: Math.random() * 6}
  }

  /** Phase 1 shows only the violet step dots, while SLAM still initializes and
   *  until both are reached. Phase 2 shows only the ring. */
  const stepPhase = () => !trackingReady() && s.dots.some((d) => d.step && !d.scanned)
  const ringDots = () => s.dots.filter((d) => !d.step)
  const stepDots = () => s.dots.filter((d) => d.step)
  /** Keep the dots at eye level. With metric SLAM the engine puts the floor at
   *  y=0 and the camera at its real height, which it only knows once tracking
   *  runs (and may refine while initializing) — so follow the camera's height:
   *  snap on the first pose, then ease toward it. */
  function followHeight(dt, posed) {
    if (!posed) return
    const k = s.heightSet ? 1 - Math.exp(-dt * 1.5) : 1
    s.heightSet = true
    for (const d of s.dots) {
      const y = camera.position.y + d.yOffset
      d.group.position.y += (y - d.group.position.y) * k
    }
  }
  const horizDist = (d) => Math.hypot(d.group.position.x - camera.position.x, d.group.position.z - camera.position.z)

  function update(dt, now) {
    if (!s.active || !camera) return
    updateLoading(now)
    camera.getWorldDirection(fwd)
    // Rotation is valid while SLAM is still initializing, so aiming works from the first pose.
    const posed = !!tracker.prev
    followHeight(dt, posed)
    if (!s.loadingDone) return // dots only start once the steps screen is dismissed
    const steady = posed && tracker.angularSpeed < CFG.maxAngularSpeed

    // Two phases: violet step dots alone while SLAM initializes, then the ring —
    // only if we still need it: after a fix during phase 1 there's nothing left to scan.
    const phase1 = stepPhase()
    if (!phase1 && !s.found) s.ringShown = true
    if (s.phase1 !== phase1) {
      s.phase1 = phase1
      updateProgress()
    }
    for (const d of s.dots) d.group.visible = d.step ? phase1 : !!s.ringShown && !phase1

    let aimed = null
    let bestAngle = Infinity
    let nearestIdle = null // relative yaw to the closest unscanned visible dot
    for (const d of s.dots) {
      if (d.scanned || !d.group.visible) continue
      tmp.copy(d.group.position).sub(camera.position)
      const angle = fwd.angleTo(tmp)
      if (!d.step && angle < CFG.aimAngle && angle < bestAngle) {
        aimed = d
        bestAngle = angle
      }
      const rel = Math.atan2(tmp.x, -tmp.z) - Math.atan2(fwd.x, -fwd.z)
      const wrapped = Math.atan2(Math.sin(rel), Math.cos(rel))
      // pitch: how far above (+) or below (−) the aim the dot is, for VoiceOver cues
      const pitch = Math.atan2(tmp.y, Math.hypot(tmp.x, tmp.z)) - Math.asin(THREE.MathUtils.clamp(fwd.y, -1, 1))
      if (!nearestIdle || Math.abs(wrapped) < Math.abs(nearestIdle.rel)) nearestIdle = {rel: wrapped, angle, pitch}
    }

    for (const d of s.dots) {
      if (!d.group.visible) continue
      const celebrating = s.found && !d.step
      if (celebrating) {
        col.copy(now >= d.foundAt ? COLORS.found : d.scanned ? COLORS.scanned : COLORS.idle)
      } else if (d.scanned) {
        col.copy(COLORS.scanned)
      } else if (d.step) {
        // Charge follows how far the user has walked toward the dot.
        const approach = (d.startDist - horizDist(d)) / (d.startDist - CFG.stepReach)
        d.charge = THREE.MathUtils.clamp(Math.max(approach, d.charge - dt / 3), 0, 1)
        col.copy(COLORS.step).lerp(COLORS.charge, d.charge)
        if (d.charge >= 1) scanDot(d)
      } else {
        if (d === aimed && steady) d.charge = Math.min(1, d.charge + dt / CFG.chargeTime)
        else d.charge = Math.max(0, d.charge - dt / 1.5)
        col.copy(COLORS.idle).lerp(COLORS.charge, d.charge)
        if (d.charge >= 1) scanDot(d)
      }
      d.core.material.color.copy(col)
      d.halo.material.color.copy(col)
      if (d.ring) {
        // The ring tightens around the dot as the user walks toward it.
        d.ring.visible = !d.scanned
        d.ring.material.color.copy(col)
        d.ring.scale.setScalar(1.6 - d.charge)
        d.ring.lookAt(camera.position)
      }

      // Idle dots breathe to draw the eye; the aimed one swells as it charges;
      // a freshly found one pops.
      let k = 1
      if (celebrating) {
        const t = (now - d.foundAt) / 1000
        k = t > 0 ? 1.2 + 0.6 * Math.exp(-t * 4) * Math.sin(t * 14 + 1.6) : 1
      } else if (!d.scanned) {
        k = 1 + 0.12 * Math.sin(now / 350 + d.phase) + d.charge * 0.5
      }
      d.group.scale.setScalar(k)
      d.halo.material.opacity = celebrating ? 0.35 : d.scanned ? 0.3 : 0.18 + d.charge * 0.3
    }

    // Reticle feedback (step dots are reached by walking, not aiming).
    const won = s.found && !phase1
    const cls = won ? 'found' : !posed ? 'aim waiting' : phase1 ? 'aim' : !steady ? 'fast' : aimed?.charge > 0 ? 'charging' : 'aim'
    if ($('reticle').className !== cls) $('reticle').className = cls
    // Violet dots are reached by walking, so no reticle during phase 1.
    $('reticle').classList.toggle('hidden', phase1 && posed)
    const C = 2 * Math.PI * 40 // ring circumference (r=40 in the SVG)
    const fill = won ? 1 : aimed ? aimed.charge : 0
    $('ringFill').style.strokeDasharray = `${fill * C} ${C}`

    // Edge chevron toward the closest unscanned dot when none is on screen.
    const showEdge = !won && nearestIdle && nearestIdle.angle > 0.6
    $('edgeLeft').classList.toggle('hidden', !showEdge || nearestIdle.rel > 0)
    $('edgeRight').classList.toggle('hidden', !showEdge || nearestIdle.rel <= 0)

    updateHint(posed, steady, aimed, now, phase1)
    speakHint(now, won ? null : spokenCue(posed, steady, aimed, phase1, showEdge, nearestIdle))

    // Hand over once localized, the wave has played, and metric tracking is ready.
    const waved = !s.ringShown || now - s.found?.at > CFG.waveMs // let the ring's green wave play
    if (s.found && !s.finishing && !phase1 && (CFG.fakeAfter || (trackingReady() && settled())) && waved) finish()
  }

  /** Swap the loader for the "Commencer" button once the camera runs. */
  function updateLoading() {
    if (tracker.prev) mark('first-pose')
    if (trackingReady()) mark('tracking-ready')
    if (s.loadingDone || !tracker.prev || s.goShown) return
    s.goShown = true
    $('loadingLoader').classList.add('hidden')
    $('loadingGoBtn').classList.remove('hidden')
    focus($('loadingGoBtn'))
  }

  function scanDot(d) {
    if (d.step) mark('step-dot-reached')
    d.scanned = true
    d.charge = 0
    navigator.vibrate?.(30)
    updateProgress()
    if (!d.step) {
      const n = ringDots().length
      announce(`Point scanné, ${ringDots().filter((x) => x.scanned).length} sur ${n}`, {dedupeMs: 0})
    }
    if (!CFG.fakeAfter) localize()
    else if (!d.step && ++s.fakeScanned >= CFG.fakeAfter) onFix({map: null})
    // Full lap of the ring without a fix: start another one.
    if (!d.step && ringDots().every((x) => x.scanned) && !s.found) {
      setTimeout(() => {
        if (s.found) return
        s.laps++
        for (const x of ringDots()) x.scanned = false
        updateProgress()
      }, 1200)
    }
  }

  function updateProgress() {
    const dots = s.phase1 ? stepDots() : ringDots()
    const n = dots.length
    const won = s.found && !s.phase1
    const done = won ? n : dots.filter((d) => d.scanned).length
    $('progressCount').textContent = won ? 'Trouvé ✓' : `${done} / ${n}`
    $('progressBar').style.width = `${n ? (done / n) * 100 : 0}%`
    $('progressBar').classList.toggle('found', won)
    $('progressBar').classList.toggle('step', !!s.phase1)
    const bar = $('progress')
    bar.setAttribute('aria-valuemax', n)
    bar.setAttribute('aria-valuenow', done)
    bar.setAttribute('aria-valuetext', won ? 'Localisation trouvée' : `${done} point${done > 1 ? 's' : ''} sur ${n}`)
  }

  function updateHint(posed, steady, aimed, now, phase1) {
    let text
    let loading = false
    if (!posed) {
      loading = true
      text = 'Chargement en cours, veuillez patienter…'
    } else if (phase1) {
      const best = Math.max(...stepDots().filter((x) => !x.scanned).map((x) => x.charge))
      text = best > 0.05 ? 'Encore un peu…' : 'Faites un pas vers un point violet'
      if (s.found) text = `Localisation trouvée ! ${text}`
    } else if (s.found) {
      if (trackingReady() && settled()) text = 'Localisation trouvée !'
      else {
        loading = true
        text = now - s.found.at > 5000 ? 'Finalisation… faites un petit pas de côté' : 'Localisation trouvée · finalisation…'
      }
    } else if (aimed && steady) text = 'Ne bougez plus…'
    else if (!steady) text = 'Plus lentement…'
    else if (s.laps > 0) text = 'Pas encore trouvé : visez les affiches, portes et objets, pas les murs blancs'
    else if (fails() >= 4) text = 'Visez des zones avec des détails (affiches, portes, meubles)'
    else text = 'Visez un point avec le cercle'
    if (busy() && !s.found) text += ' · analyse…'
    const el = $('hint')
    if (el.textContent !== text) el.textContent = text
    el.classList.toggle('loading', loading)
  }

  /** VoiceOver can't see the dots: read the hint, plus which way to turn when no
   *  dot is on screen. A message is read once it has held for speakStableMs, so the
   *  quick flips ("Plus lentement…" / "Ne bougez plus…") don't flood VoiceOver. */
  function speakHint(now, cue) {
    if (!tracker.prev) return // the loader already says it is loading
    let text = cue || $('hint').textContent.replace(' · analyse…', '')
    if (/^Localisation trouvée ?!?$/.test(text)) return // onFix and finish() announce it
    if (text !== s.sr?.text) s.sr = {text, since: now}
    else if (!s.sr.spoken && now - s.sr.since > CFG.speakStableMs) {
      s.sr.spoken = true
      if (text !== s.srLast) announce(text, {dedupeMs: 0})
      s.srLast = text
    }
  }

  /** Where the nearest dot is, in words, for someone who can't see it. */
  function spokenCue(posed, steady, aimed, phase1, showEdge, near) {
    if (!posed || phase1 || s.found || !near) return null
    if (showEdge) return `Tournez-vous lentement vers la ${near.rel > 0 ? 'droite' : 'gauche'}`
    if (aimed || !steady) return null // "Ne bougez plus…" / "Plus lentement…" say it already
    const tol = CFG.aimAngle * 0.8
    if (Math.abs(near.rel) > tol) return `Un point un peu à ${near.rel > 0 ? 'droite' : 'gauche'}`
    if (Math.abs(near.pitch) > tol) return `Un point un peu plus ${near.pitch > 0 ? 'haut' : 'bas'}`
    return null
  }

  /** First VPS fix: green wave over the ring (if it is showing). */
  function onFix(res) {
    if (s.found || !camera) return
    const now = performance.now()
    s.found = {map: res.map, at: now}
    mark('found')
    announce('Localisation trouvée', {dedupeMs: 0})
    replayWave(now)
    navigator.vibrate?.([60, 40, 120])
  }

  /** Green wave over the ring, spreading out from where the user is looking. */
  function replayWave(now) {
    s.found.at = now
    camera.getWorldDirection(fwd)
    const heading = Math.atan2(fwd.x, -fwd.z)
    for (const d of s.dots) {
      tmp.copy(d.group.position).sub(camera.position)
      const rel = Math.atan2(tmp.x, -tmp.z) - heading
      d.foundAt = now + Math.abs(Math.atan2(Math.sin(rel), Math.cos(rel))) * 220
    }
    updateProgress()
  }

  function finish() {
    s.finishing = true
    mark('done')
    const name = mapName(s.found.map)
    $('successText').textContent = name ? `Vous êtes dans « ${name} ».` : 'Vous êtes localisé.'
    $('scanHud').classList.add('hidden')
    $('success').classList.remove('hidden')
    announce(`Localisation trouvée. ${$('successText').textContent}`, {dedupeMs: 0})
    for (const d of s.dots) {
      scene.remove(d.group)
      d.core.material.dispose()
      d.halo.material.dispose()
    }
    s.dots = []
    setTimeout(() => {
      $('success').classList.add('hidden')
      document.body.classList.remove('onboarding')
      s.active = false
      onDone()
    }, 1600)
  }

  return {
    get active() {
      return s.active
    },
    begin,
    engineLoaded,
    failedToStart,
    attach,
    update,
    onFix,
  }
}
