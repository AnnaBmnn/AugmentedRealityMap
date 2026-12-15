import * as THREE from 'three'
import {PLYLoader} from 'three/addons/loaders/PLYLoader.js'

/** Text label sprite that always faces the camera. */
export function makeLabel(text, {color = '#1f6feb', height = 0.14} = {}) {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  const fontPx = 56
  const font = `600 ${fontPx}px system-ui, -apple-system, sans-serif`
  ctx.font = font
  canvas.width = Math.ceil(ctx.measureText(text).width + fontPx)
  canvas.height = Math.ceil(fontPx * 1.6)
  ctx.font = font
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.roundRect(0, 0, canvas.width, canvas.height, canvas.height / 2)
  ctx.fill()
  ctx.fillStyle = '#fff'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 2)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({map: tex, depthTest: false, transparent: true}))
  sprite.scale.set((height * canvas.width) / canvas.height, height, 1)
  sprite.renderOrder = 10
  return sprite
}

/** A POI marker: pin + label. Position is in map coordinates. */
export function makePoiMarker(poi, {labelScale = 1} = {}) {
  const color = poi.color || '#1f6feb'
  const group = new THREE.Group()
  group.name = `poi:${poi.id}`
  group.userData.poi = poi
  const pin = new THREE.Mesh(
    new THREE.SphereGeometry(0.05, 24, 16),
    new THREE.MeshBasicMaterial({color, depthTest: false, transparent: true}),
  )
  pin.renderOrder = 9
  const stem = new THREE.Mesh(
    new THREE.CylinderGeometry(0.006, 0.006, 0.25, 8),
    new THREE.MeshBasicMaterial({color, depthTest: false, transparent: true, opacity: 0.7}),
  )
  stem.position.y = 0.125
  const labelHeight = 0.14 * labelScale
  const label = makeLabel(poi.name || 'POI', {color, height: labelHeight})
  label.position.y = 0.29 + labelHeight / 2 // bottom edge just above the stem
  group.add(pin, stem, label)
  group.position.fromArray(poi.position)
  return group
}

/** Load an Immersal sparse point cloud as THREE.Points. */
export async function loadPointCloud(url, {size = 0.03, color = 0x00e5ff} = {}) {
  const geom = await new PLYLoader().loadAsync(url)
  const hasColor = !!geom.getAttribute('color')
  const points = new THREE.Points(
    geom,
    new THREE.PointsMaterial({size, sizeAttenuation: true, vertexColors: hasColor, color: hasColor ? 0xffffff : color}),
  )
  points.name = 'sparse'
  return points
}
