// `npm run dev:phone`: serves over HTTPS on your Wi-Fi so a phone can use the
// camera (browsers only allow camera access on secure pages). Accept the
// self-signed certificate warning on the phone once.
import basicSsl from '@vitejs/plugin-basic-ssl'
import { defineConfig, mergeConfig } from 'vite'
import base from './vite.config.ts'

export default mergeConfig(
  base,
  defineConfig({
    plugins: [basicSsl()],
    // its own cache, so it can run at the same time as `npm run dev`
    cacheDir: 'node_modules/.vite-phone',
  }),
)
