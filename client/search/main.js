import {sortedUrls, startPngFlow} from '../src/png-flow.js'

// PNGs in ./images/ are picked up automatically, sorted by name (1.png, 2.png, … 10.png).
startPngFlow(sortedUrls(import.meta.glob('./images/*.png', {eager: true, query: '?url', import: 'default'})))
