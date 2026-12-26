import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'

const serverPort = process.env.VITE_SERVER_PORT ?? process.env.SOCKET_PORT ?? '3001'
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))

export default defineConfig({
  define: {
    __FRONTEND_VERSION__: JSON.stringify(pkg.version ?? '0.1.0'),
    __FRONTEND_BUILD_DATE__: JSON.stringify(new Date().toISOString().slice(0, 10)),
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('socket.io-client') || id.includes('engine.io-client')) {
              return 'vendor-socket'
            }
            return 'vendor'
          }
          if (id.includes('/src/ui/')) {
            return 'ui-components'
          }
          if (
            id.includes('/src/features/spell-cast-')
            || id.includes('/src/features/ability-')
            || id.includes('/src/features/action-declaration-')
            || id.includes('/src/features/activated-ability-')
            || id.includes('/src/features/keyword-activation-')
            || id.includes('/src/features/land-ability-activation')
            || id.includes('/src/features/target-group-prompt')
          ) {
            return 'rules-casting-ui'
          }
          if (
            id.includes('/src/features/deck-importer')
            || id.includes('/src/features/saved-decks-')
            || id.includes('/src/features/card-lookup-')
            || id.includes('/src/features/library-')
          ) {
            return 'deck-and-library-ui'
          }
        },
      },
    },
  },
  server: {
    proxy: {
      '/api': {
        target: `http://localhost:${serverPort}`,
        changeOrigin: true,
      },
    },
  },
})
