import {sortedUrls, startPngFlow} from '../src/png-flow.js'

// PNGs in ./images/ are picked up automatically, sorted by name (1.png, 2.png, … 10.png).
// ALTS: what each image shows, read by VoiceOver. Keep it in step with the images.
const ALTS = [
  "Bienvenue ! Une application qui permet de s'orienter dans l'UQAM par la réalité augmentée. Un trajet en pointillés relie un point de départ bleu à une destination rouge. Boutons Passer et Suivant.",
  'Étape 1 : faire une recherche. Une flèche pointe vers la barre de recherche, avec un bouton micro pour la recherche vocale.',
  'Étape 1, suite : ou sélectionner un lieu enregistré, sous la barre de recherche : Registrariat, Métro Berri-UQAM, Bibliothèque.',
  "Étape 2 : autoriser l'accès à la caméra, puis autoriser l'accès à la localisation. Les deux sont cochés.",
  'Étape 3 : scanner son environnement.',
  'Actions possibles sur le trajet : signaler une panne, avec le bouton rouge au triangle d’alerte, et ajouter un repère sur le trajet, avec le bouton vert à l’épingle. Bouton Commencer.',
]
startPngFlow(sortedUrls(import.meta.glob('./images/*.png', {eager: true, query: '?url', import: 'default'})), {alts: ALTS})
