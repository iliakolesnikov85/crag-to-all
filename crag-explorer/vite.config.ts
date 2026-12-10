import './vite-crypto-polyfill'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

const rootDir = path.dirname(fileURLToPath(import.meta.url))

// https://vitejs.dev/config/
export default defineConfig({
  resolve: {
    // CJS dist breaks named ESM imports when Vite serves the linked package via /@fs/.
    alias: {
      '@crag-to-all/shared-crag': path.resolve(
        rootDir,
        '../packages/shared-crag/src/index.ts',
      ),
    },
  },
  plugins: [
    react(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      manifest: false,
      devOptions: {
        enabled: true,
        type: 'module',
      },
      injectManifest: {
        globPatterns: [
          '**/*.{js,css,html,ico,svg,webp,jpg,jpeg,png,woff2}',
        ],
        // Keep Workbox's default skips, and do not precache country flags.
        // header-bg.png is only the link preview image (og:image): no page
        // shows it, and it would add 700 KB to every first visit. Remove it
        // from this list if a page starts to show it, or it will be missing
        // offline.
        globIgnores: [
          '**/node_modules/**/*',
          'sw.js',
          'workbox-*.js',
          'worker-*.js',
          '**/*.map',
          '**/*.{map,LICENSE.txt}',
          'flags/**',
          'header-bg.png',
        ],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
      },
    }),
  ],
  build: {
    // Maps for decoding error report stacks by hand. Hosting does not serve
    // them (firebase.json ignores *.map); the deploy workflow keeps them as an
    // artifact named by commit.
    sourcemap: 'hidden',
  },
  css: {
    preprocessorOptions: {
      scss: {
        quietDeps: true,
      },
    },
  },
  server: {
    port: 3005,
    proxy: {
      '/api': {
        target: 'http://localhost:3010',
        changeOrigin: true,
        secure: false,
      },
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
  },
})
