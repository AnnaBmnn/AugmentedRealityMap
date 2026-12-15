import {sortedUrls, startPngFlow} from '../src/png-flow.js'

// PNGs in ./images/ are picked up automatically, sorted by name (1.png, 2.png, … 10.png).
// ALTS: what each image shows, read by VoiceOver. Keep it in step with the images.
const ALTS = [
  'Instruction : à gauche, escalier, dans 5 mètres. Bouton repère et bouton son.',
  'Instruction : escalier dans 3 mètres, flèche en diagonale vers la droite. Devant, un ascenseur signalé « Ascenseur en panne ». Destination DS-R110, 380 mètres restants, environ 5 minutes 30.',
  'Instruction : escalier dans 5 mètres, puis à droite. Destination DS-R110, 380 mètres restants, environ 5 minutes 30.',
  'Instruction : escalier, tout droit. Un chemin vert est tracé au centre de l’escalier qui descend. Destination DS-R110, 380 mètres restants, environ 5 minutes 30.',
]
startPngFlow(sortedUrls(import.meta.glob('./images/*.png', {eager: true, query: '?url', import: 'default'})), {alts: ALTS})
