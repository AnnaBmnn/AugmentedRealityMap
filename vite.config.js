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
      input: {ar: resolve('client/index.html'), editor: resolve('client/editor.html'), scan: resolve('client/scan.html'), test: resolve('client/test/index.html')},
    },
  },
})
