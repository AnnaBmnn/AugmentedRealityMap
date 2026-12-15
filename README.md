# AR Indoor Map

A web-based indoor AR map: **8th Wall SLAM** (self-hosted engine) for tracking and **Immersal VPS** to localize in a scanned space. The browser draws points of interest (POIs) and a navigation arrow with three.js.

```
Phone browser (HTTPS)                     Node backend (holds the Immersal token)       Immersal cloud
8th Wall SLAM ── grayscale frame ──▶  /api/localize → PNG → /localize  ─────────▶  pose in map
three.js POIs ◀── camera pose in map ──
              T_world_map = T_world_cam · T_map_cam⁻¹   (applied to the map's POI group, smoothed)
```

## Setup

```bash
npm install          # also copies the 8th Wall engine into client/public/external/xr
npm run dev          # API on :3001 + Vite HTTPS on :5173 (LAN-exposed)
npm run maps         # list the maps on your Immersal account
```

`.env` holds `IMMERSAL_TOKEN`. It is git-ignored and only used by the server. `IMMERSAL_MAP_IDS` is optional: leave it empty to use every finished map (max 8).

## Workflow

1. **Scan.** Use the *Immersal Mapper* app (iOS/Android), logged into the same account. Walk slowly, overlap views, and favor textured areas. The free tier allows ≤100 images per map, so split a large floor into several maps.
2. **Author.** Open `https://localhost:5173/editor.html` on your Mac.
   - Pick the map. Its sparse point cloud shows in cyan.
   - *Optional:* drop your Gaussian splat (`.ply`, `.spz`, `.splat`) into `data/splats/`, select it, then align it to the point cloud with the gizmo (W/E/R keys, plus **Flip X** if it is upside down). Click **Save alignment**.
   - **Shift + click** to add POIs. Rename them, recolor them, move them with the gizmo, then click **Save POIs**. They are stored in `data/pois.json`, in map coordinates.
3. **Onboarding (optional).** `https://<mac-LAN-IP>:5173/scan.html` (or `/ar.html?scan=1`) opens the AR page with a guided scan on top. A ring of dots is anchored around the user. Holding a dot in the reticle while keeping still turns it grey → amber → cyan and sends that frame to Immersal. It runs while metric SLAM is still initializing (~10 s), so the wait is spent scanning. Once there is a fix and tracking is ready, the dots turn green and the map with its POIs takes over in the same session. `?dots=N` changes the number of dots. `?fake=N` skips Immersal and reports a fix once N ring dots are scanned (the home page's Scan link uses `?fake=5`; no POIs are shown since nothing is anchored). The violet step dots are off (`CFG.stepDots` in `onboarding.js`). The steps screen stays until the user taps **Commencer**. Start-up timings are printed in the server log as `[client] onboarding …`.
4. **Test on the phone** (same Wi-Fi). Open `https://<mac-LAN-IP>:5173/ar.html`; Vite prints the IP as `Network:`. Accept the self-signed certificate warning, then tap **Start AR**.
   - Hold the phone still facing a textured area. Auto-localization runs every 0.8 s until the first fix, then every 2–5 s to correct SLAM drift.
   - **Points** overlays the Immersal point cloud, the quickest way to see whether alignment is right.
   - **Go to…** shows an arrow and the distance to a POI.
   - **Debug** shows tracking state, intrinsics, the last result and the exact frame sent to Immersal.

## VoiceOver

- **Mock-up flows** (`onboarding/`, `directions/`, `search/`): each image has a description, the `ALTS` list in the page's `main.js`. Keep it in step with `images/`. Hidden **Écran suivant** / **Écran précédent** buttons replace the taps, which VoiceOver intercepts.
- **Scan:** VoiceOver can't see the dots, so it reads the hint once the hint has held for `CFG.speakStableMs`, which way to turn or tilt toward the nearest dot, each scanned dot, and the fix. Messages go through the live region in `src/a11y.js`.
- **Guidance (`?ui=guide`):** the pill and the card have text versions (distance plus "à droite", "tout droit", and so on). They are not live regions because they change every frame.
- **Voice guide** (Réglages, or the guide's speaker button; on by default): the scan steps, scan cues and route directions are read aloud with `speechSynthesis`, no VoiceOver needed. Each message goes down one channel only (`announce()` in `src/a11y.js`): aloud when the voice guide is on, to VoiceOver when it is off. VoiceOver users should turn it off.

## URL flags (AR page)

| Flag | Effect |
|---|---|
| `?debug=1` | Open the debug panel on start |
| `?flip=1` | Flip frames vertically before sending (use if the debug thumbnail is upside down) |
| `?yaw=1` | Use only the heading from VPS and trust SLAM gravity; can steady a noisy fix |
| `?scale=responsive` | Fallback if `absolute` (metric) SLAM won't start on a device. POIs will be off in scale. |
| `?res=1280` | Frame resolution sent to VPS (default 960) |

## Troubleshooting

- **Localizes, but POIs are offset or rotated by a constant amount:** check the debug thumbnail orientation (`?flip=1`), then `?yaw=1`. The camera-axis conversion (180° about X) follows Immersal's `vps-for-web` sample.
- **"Not found":** aim at the same features you scanned, keep still, and avoid blank walls and windows. Remap with more overlap if it keeps failing.
- **SLAM: limited:** move the phone gently side to side so absolute scale can initialize.
- **iOS:** use Safari. Camera and motion permissions are requested when you tap Start.

## Layout

```
server/index.mjs       Express API: maps, sparse.ply proxy, localize, POIs, config, splats
server/immersal.mjs    Immersal REST client (list, metadataget, sparse, binary /localize)
client/index.html      Home: redirects to the full route (/ar.html?scan=1&ui=guide&route=Classe → Ascenseur)
client/tests.html      Test pages: mock-ups, scan, full AR page
client/settings/       Settings: text size (client/src/text-size.js), linked from the route's top bar
client/ar.html         AR page   → client/src/ar.js
client/onboarding/     PNG mock-up flow over the camera (images/*.png)
client/directions/     PNG mock-up flow over the camera (images/*.png)
client/search/         PNG mock-up flow over the camera (images/*.png) — all three use client/src/png-flow.js
client/scan.html       Redirects to /ar.html?scan=1: AR page with the scan onboarding (client/src/onboarding.js)
client/src/xr-shared.js  8th Wall pipeline helpers + VPS call shared by both pages
client/editor.html     Editor    → client/src/editor.js (three.js + Spark splat renderer)
data/                  pois.json, config.json (splat alignment per map), splats/
```

## Licenses

- **8th Wall Engine:** distributed binary under Niantic Spatial's XR Engine License, kept in `node_modules/@8thwall/engine-binary/LICENSE`. Keep the attribution on the AR page.
- **Immersal:** governed by its terms; check its commercial-use rules before any public launch.
