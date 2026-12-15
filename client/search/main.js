import {sortedUrls, startPngFlow} from '../src/png-flow.js'

// PNGs in ./images/ are picked up automatically, sorted by name (1.png, 2.png, … 10.png).
// ALTS: what each image shows, read by VoiceOver. Keep it in step with the images.
const ALTS = [
  'Recherche : une barre de recherche avec un bouton micro, et trois lieux enregistrés : Registrariat, Métro Berri-UQAM, Bibliothèque. En bas, les onglets Favoris, Recherche (sélectionné) et Réglages.',
]
startPngFlow(sortedUrls(import.meta.glob('./images/*.png', {eager: true, query: '?url', import: 'default'})), {alts: ALTS})
