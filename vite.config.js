import basicSsl from '@vitejs/plugin-basic-ssl'
import {resolve} from 'node:path'
import {defineConfig} from 'vite'

const api = `http://localhost:${process.env.API_PORT || 3001}`

export default defineConfig({
  root: 'client',
  plugins: [basicSsl()], // self-signed HTTPS: phones need HTTPS for camera access
  server: {
    host: true, // expose on the LAN
    port: 5173,
    proxy: {'/api': api, '/splats': api},
  },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        home: resolve('client/index.html'),
        tests: resolve('client/tests.html'),
        ar: resolve('client/ar.html'),
        editor: resolve('client/editor.html'),
        scan: resolve('client/scan.html'),
        onboarding: resolve('client/onboarding/index.html'),
        directions: resolve('client/directions/index.html'),
        search: resolve('client/search/index.html'),
        settings: resolve('client/settings/index.html'),
      },
    },
  },
})
